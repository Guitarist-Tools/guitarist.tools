//! Minimal, defensive stdlib HTTP/1.1 helpers shared by the Desktop LAN Sync server,
//! the Mobile Sync client, and the local Synced-Tracks loopback media server.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream, UdpSocket};
use std::path::Path;
use std::time::Duration;

const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_LINE_BYTES: usize = 8 * 1024;
const MAX_JSON_BODY_BYTES: usize = 32 * 1024 * 1024;
const MAX_DOWNLOAD_FILE_BYTES: u64 = 512 * 1024 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(6);
const IO_TIMEOUT: Duration = Duration::from_secs(60);

/// Reads a single `\n`-terminated line up to `max_bytes` to prevent unbounded OOM allocations.
fn read_line_bounded<R: BufRead>(reader: &mut R, max_bytes: usize) -> Result<String, String> {
    let mut buf = Vec::new();
    loop {
        let available = reader
            .fill_buf()
            .map_err(|e| format!("Failed reading HTTP line: {e}"))?;
        if available.is_empty() {
            break;
        }
        if let Some(pos) = available.iter().position(|&b| b == b'\n') {
            let take = pos + 1;
            if buf.len().saturating_add(take) > max_bytes {
                return Err("HTTP line exceeded maximum allowed length".to_string());
            }
            buf.extend_from_slice(&available[..take]);
            reader.consume(take);
            break;
        }
        let take = available.len();
        if buf.len().saturating_add(take) > max_bytes {
            return Err("HTTP line exceeded maximum allowed length".to_string());
        }
        buf.extend_from_slice(available);
        reader.consume(take);
    }
    String::from_utf8(buf).map_err(|_| "HTTP line contained invalid UTF-8".to_string())
}

fn contains_http_control(value: &str) -> bool {
    value
        .bytes()
        .any(|b| b == b'\r' || b == b'\n' || b == b'\0' || b < 0x20 || b == 0x7f)
}

fn contains_http_token_break(value: &str) -> bool {
    contains_http_control(value) || value.bytes().any(|b| b.is_ascii_whitespace())
}

pub(super) const fn is_allowed_lan_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback() || v4.is_private(),
        IpAddr::V6(v6) => {
            if v6.is_loopback() {
                return true;
            }
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return mapped.is_loopback() || mapped.is_private();
            }
            let seg0 = v6.segments()[0];
            // Unique Local Address (fc00::/7) or link-local (fe80::/10)
            (seg0 & 0xfe00) == 0xfc00 || (seg0 & 0xffc0) == 0xfe80
        }
    }
}

/// Parsed inbound HTTP/1.1 request headers without reading the body yet.
#[derive(Debug)]
pub struct HttpRequestHead {
    pub method: String,
    pub path: String,
    pub headers: HashMap<String, String>,
}

/// Parsed inbound HTTP/1.1 request.
#[derive(Debug)]
pub struct HttpRequest {
    pub method: String,
    pub path: String,
    pub headers: HashMap<String, String>,
    #[cfg_attr(
        not(test),
        expect(
            dead_code,
            reason = "Read by sync HTTP integration tests; production handlers stream via read_http_request_head"
        )
    )]
    pub body: Vec<u8>,
}

/// Parses only the HTTP/1.1 request line and headers, returning a buffered reader positioned at the body.
pub fn read_http_request_head(
    stream: &mut TcpStream,
) -> Result<(HttpRequestHead, BufReader<&mut TcpStream>), String> {
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));

    let mut reader = BufReader::new(stream);
    let request_line = read_line_bounded(&mut reader, MAX_LINE_BYTES)?;
    if request_line.is_empty() {
        return Err("Empty HTTP request".to_string());
    }

    let mut parts = request_line.split_whitespace();
    let method = parts
        .next()
        .ok_or_else(|| "Missing HTTP method".to_string())?
        .to_ascii_uppercase();
    let raw_target = parts
        .next()
        .ok_or_else(|| "Missing HTTP target".to_string())?;
    let path = raw_target
        .split('?')
        .next()
        .unwrap_or(raw_target)
        .to_string();

    let mut headers = HashMap::new();
    let mut header_bytes = request_line.len();
    loop {
        let line = read_line_bounded(&mut reader, MAX_LINE_BYTES)?;
        if line.is_empty() {
            break;
        }
        header_bytes += line.len();
        if header_bytes > MAX_HEADER_BYTES {
            return Err("HTTP headers exceeded maximum size".to_string());
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    Ok((
        HttpRequestHead {
            method,
            path,
            headers,
        },
        reader,
    ))
}

/// Reads a bounded JSON/control request body (<= 32 MB) after `read_http_request_head`.
pub fn read_bounded_body<R: Read>(
    reader: &mut R,
    headers: &HashMap<String, String>,
) -> Result<Vec<u8>, String> {
    let content_len: usize = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);
    if content_len > MAX_JSON_BODY_BYTES {
        return Err("HTTP request body exceeded 32 MB limit".to_string());
    }
    let mut body = vec![0u8; content_len];
    if content_len > 0 {
        reader
            .read_exact(&mut body)
            .map_err(|e| format!("Failed reading HTTP request body: {e}"))?;
    }
    Ok(body)
}

/// Streams a large inbound binary request body (<= 512 MB) directly to disk via atomic `.part` rename.
pub fn stream_body_to_file<R: Read>(
    reader: &mut R,
    headers: &HashMap<String, String>,
    dest_path: &Path,
) -> Result<u64, String> {
    let content_len = headers
        .get("content-length")
        .and_then(|v| v.parse::<u64>().ok())
        .ok_or_else(|| "Missing Content-Length header on binary upload".to_string())?;
    if content_len > MAX_DOWNLOAD_FILE_BYTES {
        return Err("Upload exceeded maximum allowed file size (512 MB).".to_string());
    }
    if let Some(parent) = dest_path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating {}: {e}", parent.display()))?;
    }
    let mut tmp_os = dest_path.as_os_str().to_os_string();
    tmp_os.push(".part");
    let tmp_guard = crate::temp_file::TempFileGuard::new(std::path::PathBuf::from(tmp_os));
    let mut out = File::create(tmp_guard.path())
        .map_err(|e| format!("Failed creating {}: {e}", tmp_guard.path().display()))?;
    let written = std::io::copy(&mut reader.take(content_len), &mut out)
        .map_err(|e| format!("Failed receiving upload stream: {e}"))?;
    if written != content_len {
        return Err(format!(
            "Incomplete upload: expected {content_len} bytes, received {written}"
        ));
    }
    out.flush().map_err(|e| format!("Flush failed: {e}"))?;
    drop(out);
    std::fs::rename(tmp_guard.path(), dest_path)
        .map_err(|e| format!("Failed committing {}: {e}", dest_path.display()))?;
    tmp_guard.defuse();
    Ok(written)
}

/// Parses a single HTTP/1.1 request from a connected stream with strict size limits.
pub fn read_http_request(stream: &mut TcpStream) -> Result<HttpRequest, String> {
    let (head, mut reader) = read_http_request_head(stream)?;
    let body = read_bounded_body(&mut reader, &head.headers)?;
    Ok(HttpRequest {
        method: head.method,
        path: head.path,
        headers: head.headers,
        body,
    })
}

/// Writes a JSON HTTP/1.1 response with CORS headers for local `WebView` access.
const ALLOWED_WEBVIEW_ORIGINS: &[&str] = &[
    "tauri://localhost",
    "https://tauri.localhost",
    "http://tauri.localhost",
    "capacitor://localhost",
    "http://localhost:5179",
    "http://127.0.0.1:5179",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
];

/// Returns true only for exact Tauri `WebView` or local dev origins allowed to query local loopback servers.
pub fn is_allowed_webview_origin(origin: &str) -> bool {
    ALLOWED_WEBVIEW_ORIGINS.contains(&origin.trim())
}

/// Validates a `Host` header against loopback addresses (`127.0.0.1`, `localhost`, `[::1]`) and optional port.
pub fn is_loopback_host(host: &str, expected_port: Option<u16>) -> bool {
    let trimmed = host.trim();
    if trimmed.is_empty() {
        return false;
    }
    let (hostname, port_part) = if let Some(rest) = trimmed.strip_prefix('[') {
        let Some((addr, after)) = rest.split_once(']') else {
            return false;
        };
        let port = match after {
            "" => None,
            s => s.strip_prefix(':'),
        };
        if !after.is_empty() && port.is_none() {
            return false;
        }
        (addr, port)
    } else if let Some((name, port)) = trimmed.rsplit_once(':') {
        (name, Some(port))
    } else {
        (trimmed, None)
    };

    if !matches!(hostname, "127.0.0.1" | "localhost" | "::1") {
        return false;
    }
    match (port_part, expected_port) {
        (None, _) => true,
        (Some(raw_port), Some(expected)) => raw_port.parse::<u16>().ok() == Some(expected),
        (Some(raw_port), None) => raw_port.parse::<u16>().is_ok(),
    }
}

fn cors_header_block(cors_origin: Option<&str>) -> String {
    cors_origin.map_or_else(String::new, |origin| {
        format!("Access-Control-Allow-Origin: {origin}\r\nVary: Origin\r\n")
    })
}

/// Writes an HTTP/1.1 JSON response without CORS headers (for native-to-native LAN sync).
pub fn write_json_response(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    payload: &impl serde::Serialize,
) {
    write_json_response_cors(stream, status, reason, payload, None);
}

/// Writes an HTTP/1.1 JSON response, optionally echoing an allowlisted CORS `Origin`.
pub fn write_json_response_cors(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    payload: &impl serde::Serialize,
    cors_origin: Option<&str>,
) {
    let body = serde_json::to_vec(payload).unwrap_or_else(|_| b"{}".to_vec());
    write_bytes_response_cors(
        stream,
        status,
        reason,
        "application/json; charset=utf-8",
        &body,
        cors_origin,
    );
}

/// Writes an empty `204 No Content` CORS preflight response for an explicitly allowlisted origin.
pub fn write_cors_preflight_for_origin(stream: &mut TcpStream, origin: &str) {
    let head = format!(
        "HTTP/1.1 204 No Content\r\n\
         Access-Control-Allow-Origin: {origin}\r\n\
         Vary: Origin\r\n\
         Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS\r\n\
         Access-Control-Allow-Headers: Authorization, Content-Type, Range\r\n\
         Content-Length: 0\r\n\
         Connection: close\r\n\r\n"
    );
    let _ = stream.write_all(head.as_bytes());
}

/// Writes a raw binary HTTP/1.1 response, optionally echoing an allowlisted CORS `Origin`.
pub fn write_bytes_response_cors(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    content_type: &str,
    body: &[u8],
    cors_origin: Option<&str>,
) {
    let cors = cors_header_block(cors_origin);
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Cache-Control: no-store, no-cache, must-revalidate\r\n\
         Pragma: no-cache\r\n\
         Accept-Ranges: bytes\r\n\
         {cors}\
         Connection: close\r\n\r\n",
        body.len()
    );
    if stream.write_all(head.as_bytes()).is_ok() {
        let _ = stream.write_all(body);
    }
}

/// Streams a file from disk without CORS headers (for native-to-native LAN sync).
pub fn stream_file_response(
    stream: &mut TcpStream,
    path: &Path,
    content_type: &str,
    range_header: Option<&str>,
) {
    stream_file_response_cors(stream, path, content_type, range_header, None);
}

/// Streams a file from disk with optional HTTP `Range: bytes=start-end` support and allowlisted CORS `Origin`.
pub fn stream_file_response_cors(
    stream: &mut TcpStream,
    path: &Path,
    content_type: &str,
    range_header: Option<&str>,
    cors_origin: Option<&str>,
) {
    let Ok(mut file) = File::open(path) else {
        write_json_response_cors(
            stream,
            404,
            "Not Found",
            &serde_json::json!({ "detail": "File not found" }),
            cors_origin,
        );
        return;
    };
    let Ok(meta) = file.metadata() else {
        write_json_response_cors(
            stream,
            500,
            "Internal Server Error",
            &serde_json::json!({ "detail": "Failed reading file metadata" }),
            cors_origin,
        );
        return;
    };
    let total_len = meta.len();

    let (status, reason, start, end) = match range_header.and_then(|h| parse_range(h, total_len)) {
        Some((s, e)) => (206u16, "Partial Content", s, e),
        None => (200u16, "OK", 0, total_len.saturating_sub(1)),
    };
    let send_len = if total_len == 0 {
        0
    } else {
        end.saturating_sub(start) + 1
    };

    let cors = cors_header_block(cors_origin);
    let mut head = format!(
        "HTTP/1.1 {status} {reason}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {send_len}\r\n\
         Cache-Control: no-store, no-cache, must-revalidate\r\n\
         Pragma: no-cache\r\n\
         Accept-Ranges: bytes\r\n\
         {cors}"
    );
    if status == 206 {
        use std::fmt::Write as _;
        let _ = write!(head, "Content-Range: bytes {start}-{end}/{total_len}\r\n");
    }
    head.push_str("Connection: close\r\n\r\n");

    if stream.write_all(head.as_bytes()).is_err() {
        return;
    }
    if send_len == 0 {
        return;
    }
    if start > 0 && std::io::Seek::seek(&mut file, std::io::SeekFrom::Start(start)).is_err() {
        return;
    }

    let mut limited = file.take(send_len);
    let _ = std::io::copy(&mut limited, stream);
}

fn parse_range(header: &str, total: u64) -> Option<(u64, u64)> {
    if total == 0 {
        return None;
    }
    let spec = header.trim().strip_prefix("bytes=")?;
    let first = spec.split(',').next()?.trim();
    let (s_str, e_str) = first.split_once('-')?;
    if s_str.is_empty() {
        let suffix = e_str.parse::<u64>().ok()?;
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }
    let start = s_str.parse::<u64>().ok()?;
    if start >= total {
        return None;
    }
    let end = if e_str.is_empty() {
        total - 1
    } else {
        e_str.parse::<u64>().ok()?.min(total - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

/// Validates a single URL path segment (job ID or filename) against path traversal and HTTP framing breaks.
pub fn is_safe_segment(seg: &str) -> bool {
    !seg.is_empty()
        && seg != "."
        && seg.len() <= 180
        && !seg.contains("..")
        && !seg.contains('/')
        && !seg.contains('\\')
        && !seg.contains('\0')
        && seg
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

/// Decodes basic `%XX` URL-encoded segments safely.
pub fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(h), Some(l)) = (hex_nibble(bytes[i + 1]), hex_nibble(bytes[i + 2]))
        {
            out.push((h << 4) | l);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

const fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Resolves the machine's primary local LAN IPv4 address without sending any network packets.
pub fn detect_local_lan_ip() -> String {
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0")
        && sock.connect("1.1.1.1:80").is_ok()
        && let Ok(SocketAddr::V4(v4)) = sock.local_addr()
        && !v4.ip().is_loopback()
    {
        return v4.ip().to_string();
    }
    Ipv4Addr::LOCALHOST.to_string()
}

/// Supported cover artwork filenames across desktop `tracks-engine` (`artwork.*`) and synced mobile tracks (`cover.*`).
pub const ARTWORK_FILENAMES: &[&str] = &[
    "artwork.jpg",
    "artwork.jpeg",
    "artwork.png",
    "artwork.webp",
    "cover.jpg",
    "cover.jpeg",
    "cover.png",
    "cover.webp",
];

/// Finds the first matching cover artwork file inside a song directory.
pub fn find_artwork_in_dir(dir: &Path) -> Option<std::path::PathBuf> {
    ARTWORK_FILENAMES
        .iter()
        .map(|name| dir.join(name))
        .find(|path| path.is_file())
}

/// Splits a base URL or `host:port` string into `(host_port, base_path)`.
///
/// For example, `"http://127.0.0.1:51234/api"` yields `("127.0.0.1:51234", "/api")`,
/// and `"192.168.1.10:54321"` yields `("192.168.1.10:54321", "")`.
pub fn split_host_and_base_path(host_or_url: &str) -> (String, String) {
    let stripped = host_or_url
        .trim()
        .trim_start_matches("http://")
        .trim_start_matches("https://");
    match stripped.split_once('/') {
        Some((host, rest)) => {
            let clean_rest = rest.trim_matches('/');
            if clean_rest.is_empty() {
                (host.to_string(), String::new())
            } else {
                (host.to_string(), format!("/{clean_rest}"))
            }
        }
        None => (stripped.to_string(), String::new()),
    }
}

/// Joins an optional base path (such as `"/api"`) with a request path (such as `"/jobs"`).
pub fn join_http_path(base_path: &str, request_path: &str) -> String {
    let clean_base = base_path.trim_end_matches('/');
    let req = if request_path.starts_with('/') {
        request_path.to_string()
    } else {
        format!("/{request_path}")
    };
    if clean_base.is_empty()
        || req == clean_base
        || req
            .strip_prefix(clean_base)
            .is_some_and(|tail| tail.starts_with('/'))
    {
        return req;
    }
    format!("{clean_base}{req}")
}

/// Connects a TCP stream to a LAN/loopback `host:port` (accepting optional `http://` prefix and base path).
pub fn connect_host_port(host_port: &str) -> Result<(TcpStream, String), String> {
    let (clean, _) = split_host_and_base_path(host_port);
    if clean.is_empty() || contains_http_token_break(&clean) || clean.contains('@') {
        return Err("Invalid host address format.".to_string());
    }
    let resolved: Vec<SocketAddr> = std::net::ToSocketAddrs::to_socket_addrs(clean.as_str())
        .map_err(|e| format!("Invalid host address '{clean}': {e}"))?
        .collect();
    if resolved.is_empty() {
        return Err(format!("Could not resolve host address '{clean}'"));
    }
    if resolved.iter().any(|addr| !is_allowed_lan_ip(addr.ip())) {
        return Err(
            "Wi-Fi Sync only allows local network (LAN) or loopback addresses.".to_string(),
        );
    }
    let addr = resolved
        .iter()
        .copied()
        .find(|a| matches!(a.ip(), IpAddr::V4(_)))
        .or_else(|| resolved.first().copied())
        .ok_or_else(|| format!("Could not resolve host address '{clean}'"))?;
    let stream = TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT)
        .map_err(|e| format!("Could not connect to {clean}: {e}"))?;
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    Ok((stream, clean))
}

/// Sends a JSON HTTP/1.1 request and parses the JSON response body.
pub fn http_json_request(
    host_port: &str,
    method: &str,
    path: &str,
    bearer_token: Option<&str>,
    body: Option<&serde_json::Value>,
) -> Result<(u16, serde_json::Value), String> {
    let (host_only, base_path) = split_host_and_base_path(host_port);
    let request_path = join_http_path(&base_path, path);
    if contains_http_token_break(method) || contains_http_token_break(&request_path) {
        return Err("Invalid HTTP method or request path.".to_string());
    }
    if let Some(tok) = bearer_token
        && contains_http_control(tok)
    {
        return Err("Invalid authorization token.".to_string());
    }
    let (mut stream, host_header) = connect_host_port(&host_only)?;
    let payload_bytes = match body {
        Some(v) => serde_json::to_vec(v).map_err(|e| format!("JSON serialize failed: {e}"))?,
        None => Vec::new(),
    };

    let mut req = format!(
        "{method} {request_path} HTTP/1.1\r\nHost: {host_header}\r\nConnection: close\r\nContent-Length: {}\r\n",
        payload_bytes.len()
    );
    if body.is_some() {
        req.push_str("Content-Type: application/json\r\n");
    }
    if let Some(tok) = bearer_token {
        use std::fmt::Write as _;
        let _ = write!(req, "Authorization: Bearer {tok}\r\n");
    }
    req.push_str("\r\n");

    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("HTTP request write failed: {e}"))?;
    if !payload_bytes.is_empty() {
        stream
            .write_all(&payload_bytes)
            .map_err(|e| format!("HTTP body write failed: {e}"))?;
    }

    let (status, _headers, resp_bytes) = read_http_response_bytes(&mut stream)?;
    let parsed: serde_json::Value = if resp_bytes.is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::from_slice(&resp_bytes)
            .map_err(|e| format!("Invalid JSON response (HTTP {status}): {e}"))?
    };
    Ok((status, parsed))
}

/// Streams a binary HTTP/1.1 GET response directly to a file on disk.
pub fn http_download_to_file(
    host_port: &str,
    path: &str,
    bearer_token: &str,
    dest_path: &Path,
) -> Result<u64, String> {
    let (host_only, base_path) = split_host_and_base_path(host_port);
    let request_path = join_http_path(&base_path, path);
    if contains_http_token_break(&request_path) {
        return Err("Invalid download request path.".to_string());
    }
    if contains_http_control(bearer_token) {
        return Err("Invalid authorization token.".to_string());
    }
    let (mut stream, host_header) = connect_host_port(&host_only)?;
    let req = format!(
        "GET {request_path} HTTP/1.1\r\nHost: {host_header}\r\nAuthorization: Bearer {bearer_token}\r\nConnection: close\r\n\r\n"
    );
    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("Download request failed: {e}"))?;

    let mut reader = BufReader::new(stream);
    let (status, headers) = read_response_head(&mut reader)?;
    if status != 200 {
        return Err(format!("Remote file download failed with HTTP {status}"));
    }

    let expected_len = headers
        .get("content-length")
        .and_then(|v| v.parse::<u64>().ok());
    if let Some(len) = expected_len
        && len > MAX_DOWNLOAD_FILE_BYTES
    {
        return Err("Remote file exceeded maximum allowed download size (512 MB).".to_string());
    }

    if let Some(parent) = dest_path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating {}: {e}", parent.display()))?;
    }
    let mut tmp_os = dest_path.as_os_str().to_os_string();
    tmp_os.push(".part");
    let tmp_guard = crate::temp_file::TempFileGuard::new(std::path::PathBuf::from(tmp_os));
    let mut out = File::create(tmp_guard.path())
        .map_err(|e| format!("Failed creating {}: {e}", tmp_guard.path().display()))?;

    let limit = expected_len.unwrap_or(MAX_DOWNLOAD_FILE_BYTES.saturating_add(1));
    let written = std::io::copy(&mut reader.take(limit), &mut out)
        .map_err(|e| format!("Failed streaming download: {e}"))?;

    if written > MAX_DOWNLOAD_FILE_BYTES {
        return Err("Remote file exceeded maximum allowed download size (512 MB).".to_string());
    }

    if let Some(len) = expected_len
        && written != len
    {
        return Err(format!(
            "Incomplete download: expected {len} bytes, received {written}"
        ));
    }

    out.flush().map_err(|e| format!("Flush failed: {e}"))?;
    drop(out);
    std::fs::rename(tmp_guard.path(), dest_path)
        .map_err(|e| format!("Failed committing {}: {e}", dest_path.display()))?;
    tmp_guard.defuse();
    Ok(written)
}

/// Streams a local file to the paired peer via HTTP/1.1 PUT with chunked progress callbacks.
pub fn http_upload_file_with_progress<F>(
    host_port: &str,
    path: &str,
    bearer_token: &str,
    src_path: &Path,
    mut on_progress: F,
) -> Result<(u16, serde_json::Value), String>
where
    F: FnMut(u64, u64),
{
    let (host_only, base_path) = split_host_and_base_path(host_port);
    let request_path = join_http_path(&base_path, path);
    if contains_http_token_break(&request_path) {
        return Err("Invalid upload request path.".to_string());
    }
    if contains_http_control(bearer_token) {
        return Err("Invalid authorization token.".to_string());
    }
    let mut file = File::open(src_path)
        .map_err(|e| format!("Failed opening {} for upload: {e}", src_path.display()))?;
    let total_bytes = file
        .metadata()
        .map_err(|e| format!("Failed reading file metadata: {e}"))?
        .len();
    if total_bytes > MAX_DOWNLOAD_FILE_BYTES {
        return Err("Recording file exceeded maximum allowed upload size (512 MB).".to_string());
    }

    let (mut stream, host_header) = connect_host_port(&host_only)?;
    let content_type = src_path
        .file_name()
        .and_then(|n| n.to_str())
        .map_or("application/octet-stream", content_type_for_name);
    let head = format!(
        "PUT {request_path} HTTP/1.1\r\n\
         Host: {host_header}\r\n\
         Authorization: Bearer {bearer_token}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {total_bytes}\r\n\
         Connection: close\r\n\r\n"
    );
    stream
        .write_all(head.as_bytes())
        .map_err(|e| format!("Upload header write failed: {e}"))?;

    let mut buf = vec![0u8; 64 * 1024];
    let mut sent = 0u64;
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("Upload file read failed: {e}"))?;
        if n == 0 {
            break;
        }
        stream
            .write_all(&buf[..n])
            .map_err(|e| format!("Upload stream write failed: {e}"))?;
        sent += n as u64;
        on_progress(sent, total_bytes);
    }
    stream
        .flush()
        .map_err(|e| format!("Upload flush failed: {e}"))?;

    let (status, _headers, resp_bytes) = read_http_response_bytes(&mut stream)?;
    let parsed: serde_json::Value = if resp_bytes.is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::from_slice(&resp_bytes)
            .map_err(|e| format!("Invalid JSON response (HTTP {status}): {e}"))?
    };
    Ok((status, parsed))
}

fn read_response_head<R: BufRead>(
    reader: &mut R,
) -> Result<(u16, HashMap<String, String>), String> {
    let status_line = read_line_bounded(reader, MAX_LINE_BYTES)?;
    if status_line.is_empty() {
        return Err("Remote peer closed connection unexpectedly".to_string());
    }
    let status = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u16>().ok())
        .ok_or_else(|| format!("Malformed HTTP status line: {status_line}"))?;

    let mut headers = HashMap::new();
    let mut header_bytes = status_line.len();
    loop {
        let line = read_line_bounded(reader, MAX_LINE_BYTES)?;
        if line.is_empty() {
            break;
        }
        header_bytes += line.len();
        if header_bytes > MAX_HEADER_BYTES {
            return Err("Remote HTTP headers exceeded maximum size".to_string());
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    Ok((status, headers))
}

type HttpResponseBytes = (u16, HashMap<String, String>, Vec<u8>);

fn read_http_response_bytes(stream: &mut TcpStream) -> Result<HttpResponseBytes, String> {
    let mut reader = BufReader::new(stream);
    let (status, headers) = read_response_head(&mut reader)?;
    let is_chunked = headers
        .get("transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"));
    let content_len = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok());

    let body = if is_chunked {
        read_chunked_body(&mut reader, MAX_JSON_BODY_BYTES)?
    } else {
        match content_len {
            Some(len) if len <= MAX_JSON_BODY_BYTES => {
                let mut buf = vec![0u8; len];
                reader
                    .read_exact(&mut buf)
                    .map_err(|e| format!("Failed reading response body: {e}"))?;
                buf
            }
            Some(_) => return Err("Remote JSON response exceeded 32 MB limit".to_string()),
            None => {
                let mut buf = Vec::new();
                reader
                    .take(MAX_JSON_BODY_BYTES as u64)
                    .read_to_end(&mut buf)
                    .map_err(|e| format!("Failed reading response stream: {e}"))?;
                buf
            }
        }
    };
    Ok((status, headers, body))
}

fn read_chunked_body<R: BufRead>(reader: &mut R, max_bytes: usize) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    loop {
        let size_line = read_line_bounded(reader, MAX_LINE_BYTES)?;
        if size_line.is_empty() {
            break;
        }
        let hex_part = size_line.split(';').next().unwrap_or("").trim();
        let chunk_len = usize::from_str_radix(hex_part, 16)
            .map_err(|e| format!("Invalid chunk length '{hex_part}': {e}"))?;
        if chunk_len == 0 {
            break;
        }
        if out.len().saturating_add(chunk_len) > max_bytes {
            return Err("Remote chunked response exceeded 32 MB limit".to_string());
        }
        let start = out.len();
        out.resize(start + chunk_len, 0);
        if let Some(slice) = out.get_mut(start..start + chunk_len) {
            reader
                .read_exact(slice)
                .map_err(|e| format!("Failed reading chunk payload: {e}"))?;
        }
        let _ = read_line_bounded(reader, MAX_LINE_BYTES)?;
    }
    Ok(out)
}

/// Resolves a MIME type from an audio/image filename extension.
pub fn content_type_for_name(name: &str) -> &'static str {
    let ext = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase);
    match ext.as_deref() {
        Some("wav") => "audio/wav",
        Some("mp3") => "audio/mpeg",
        Some("flac") => "audio/flac",
        Some("ogg") => "audio/ogg",
        Some("m4a" | "mp4") => "audio/mp4",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("json") => "application/json; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use std::io::Write;
    use std::net::TcpListener;
    use std::thread;

    use serde_json::json;

    use super::{
        find_artwork_in_dir, http_download_to_file, http_json_request, join_http_path,
        read_http_request, split_host_and_base_path, write_json_response,
    };

    #[test]
    fn splits_host_and_base_path_variants() {
        assert_eq!(
            split_host_and_base_path("http://127.0.0.1:51234/api"),
            ("127.0.0.1:51234".to_string(), "/api".to_string())
        );
        assert_eq!(
            split_host_and_base_path("http://127.0.0.1:51234/api/"),
            ("127.0.0.1:51234".to_string(), "/api".to_string())
        );
        assert_eq!(
            split_host_and_base_path("https://example.local:8443/v1/api/"),
            ("example.local:8443".to_string(), "/v1/api".to_string())
        );
        assert_eq!(
            split_host_and_base_path("192.168.5.78:54321"),
            ("192.168.5.78:54321".to_string(), String::new())
        );
        assert_eq!(
            split_host_and_base_path("http://192.168.5.78:54321/"),
            ("192.168.5.78:54321".to_string(), String::new())
        );
    }

    #[test]
    fn joins_http_paths_without_duplicating_prefix() {
        assert_eq!(join_http_path("/api", "/jobs"), "/api/jobs");
        assert_eq!(
            join_http_path("/api", "/jobs/abc123/beat-map"),
            "/api/jobs/abc123/beat-map"
        );
        assert_eq!(join_http_path("/api", "/api/jobs"), "/api/jobs");
        assert_eq!(join_http_path("/api", "/api-v2/jobs"), "/api/api-v2/jobs");
        assert_eq!(join_http_path("", "/sync/songs"), "/sync/songs");
        assert_eq!(join_http_path("/api/", "jobs"), "/api/jobs");
    }

    #[test]
    fn http_json_request_preserves_api_base_path_over_loopback() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let port = listener.local_addr().expect("addr").port();

        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            let req = read_http_request(&mut stream).expect("parse req");
            assert_eq!(req.method, "GET");
            assert_eq!(req.path, "/api/jobs");
            assert_eq!(
                req.headers.get("host").map(String::as_str),
                Some(format!("127.0.0.1:{port}").as_str())
            );
            write_json_response(
                &mut stream,
                200,
                "OK",
                &json!([{ "id": "job1", "song_title": "The Trooper", "status": "completed" }]),
            );
        });

        let api_url = format!("http://127.0.0.1:{port}/api");
        let (status, body) =
            http_json_request(&api_url, "GET", "/jobs", None, None).expect("request succeeds");
        server.join().expect("server thread");

        assert_eq!(status, 200);
        let jobs = body.as_array().expect("jobs array");
        assert_eq!(jobs.len(), 1);
        assert_eq!(jobs[0]["song_title"], "The Trooper");
    }

    #[test]
    fn http_json_request_decodes_chunked_transfer_encoding() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let port = listener.local_addr().expect("addr").port();

        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            let _ = read_http_request(&mut stream).expect("parse req");
            let resp = concat!(
                "HTTP/1.1 200 OK\r\n",
                "Content-Type: application/json\r\n",
                "Transfer-Encoding: chunked\r\n",
                "Connection: close\r\n\r\n",
                "6\r\n[{\"id\"\r\n",
                "6\r\n:\"1\"}]\r\n",
                "0\r\n\r\n"
            );
            stream.write_all(resp.as_bytes()).expect("write chunked");
        });

        let (status, body) =
            http_json_request(&format!("127.0.0.1:{port}"), "GET", "/jobs", None, None)
                .expect("chunked json");
        server.join().expect("server thread");

        assert_eq!(status, 200);
        assert_eq!(body[0]["id"], "1");
    }

    #[test]
    fn http_download_to_file_streams_and_rejects_truncated_transfers() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "gt_http_dl_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("time")
                .as_nanos()
        ));
        std::fs::create_dir_all(&tmp_dir).expect("mkdir");

        // 1. Complete download succeeds and preserves base path.
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let ok_server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            let req = read_http_request(&mut stream).expect("req");
            assert_eq!(req.path, "/sync/songs/abc/stems/guitar.wav");
            let bytes = b"RIFF1234WAVE";
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                bytes.len()
            );
            stream.write_all(head.as_bytes()).expect("head");
            stream.write_all(bytes).expect("body");
        });
        let dest = tmp_dir.join("guitar.wav");
        let written = http_download_to_file(
            &format!("http://127.0.0.1:{port}/sync"),
            "/songs/abc/stems/guitar.wav",
            "tok",
            &dest,
        )
        .expect("download ok");
        ok_server.join().expect("join ok server");
        assert_eq!(written, 12);
        assert_eq!(std::fs::read(&dest).expect("read"), b"RIFF1234WAVE");

        // 2. Truncated transfer returns error and leaves no .part or final file.
        let listener2 = TcpListener::bind("127.0.0.1:0").expect("bind2");
        let port2 = listener2.local_addr().expect("addr2").port();
        let trunc_server = thread::spawn(move || {
            let (mut stream, _) = listener2.accept().expect("accept2");
            let _ = read_http_request(&mut stream).expect("req2");
            stream
                .write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\nConnection: close\r\n\r\nshort",
                )
                .expect("write truncated");
        });
        let bad_dest = tmp_dir.join("truncated.wav");
        let err = http_download_to_file(
            &format!("127.0.0.1:{port2}"),
            "/sync/songs/abc/stems/truncated.wav",
            "tok",
            &bad_dest,
        )
        .expect_err("truncated download must fail");
        trunc_server.join().expect("join trunc server");
        assert!(err.contains("Incomplete download"));
        assert!(!bad_dest.exists());
        assert!(!tmp_dir.join("truncated.wav.part").exists());

        // 3. Rename failure deletes .part cleanly.
        let listener3 = TcpListener::bind("127.0.0.1:0").expect("bind3");
        let port3 = listener3.local_addr().expect("addr3").port();
        let rename_server = thread::spawn(move || {
            let (mut stream, _) = listener3.accept().expect("accept3");
            let _ = read_http_request(&mut stream).expect("req3");
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\nTEST")
                .expect("write rename body");
        });
        let blocked_dest = tmp_dir.join("blocked.wav");
        let blocker = blocked_dest.join("blocker");
        std::fs::create_dir_all(&blocker).expect("mkdir blocker");
        std::fs::write(blocker.join("keep"), b"1").expect("write blocker");

        let rename_err = http_download_to_file(
            &format!("127.0.0.1:{port3}"),
            "/sync/songs/abc/stems/blocked.wav",
            "tok",
            &blocked_dest,
        )
        .expect_err("rename failure must fail");
        rename_server.join().expect("join rename server");
        assert!(rename_err.contains("Failed committing"), "err={rename_err}");
        assert!(!tmp_dir.join("blocked.wav.part").exists());

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn find_artwork_in_dir_supports_desktop_artwork_and_mobile_cover() {
        let base = std::env::temp_dir().join(format!(
            "gt_art_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("time")
                .as_nanos()
        ));
        let desktop_dir = base.join("desktop_song");
        let mobile_dir = base.join("mobile_song");
        let empty_dir = base.join("empty_song");
        std::fs::create_dir_all(&desktop_dir).expect("mkdir");
        std::fs::create_dir_all(&mobile_dir).expect("mkdir");
        std::fs::create_dir_all(&empty_dir).expect("mkdir");

        std::fs::write(desktop_dir.join("artwork.jpg"), b"jpeg").expect("write artwork");
        std::fs::write(mobile_dir.join("cover.png"), b"png").expect("write cover");

        assert_eq!(
            find_artwork_in_dir(&desktop_dir)
                .and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_string())),
            Some("artwork.jpg".to_string())
        );
        assert_eq!(
            find_artwork_in_dir(&mobile_dir)
                .and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_string())),
            Some("cover.png".to_string())
        );
        assert!(find_artwork_in_dir(&empty_dir).is_none());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn write_json_response_sets_no_store_cache_control_header() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let port = listener.local_addr().expect("addr").port();

        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            let _ = read_http_request(&mut stream).expect("req");
            write_json_response(&mut stream, 200, "OK", &json!([]));
        });

        let mut client =
            std::net::TcpStream::connect(format!("127.0.0.1:{port}")).expect("connect");
        client
            .write_all(b"GET /jobs HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
            .expect("send req");
        let (_status, headers, _body) =
            super::read_http_response_bytes(&mut client).expect("read resp");
        server.join().expect("server thread");

        assert_eq!(
            headers.get("cache-control").map(String::as_str),
            Some("no-store, no-cache, must-revalidate")
        );
        assert_eq!(headers.get("pragma").map(String::as_str), Some("no-cache"));
    }

    #[test]
    fn streams_binary_upload_to_file_over_loopback_with_progress() {
        let dir = std::env::temp_dir().join(format!("gt-upload-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("mkdir");
        let src_file = dir.join("wet.wav");
        let dst_file = dir.join("received.wav");
        let payload = vec![0x5Au8; 160_000];
        std::fs::write(&src_file, &payload).expect("write src");

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let port = listener.local_addr().expect("addr").port();
        let dst_for_srv = dst_file.clone();

        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            let (head, mut reader) = super::read_http_request_head(&mut stream).expect("head");
            assert_eq!(head.method, "PUT");
            assert_eq!(head.path, "/sync/recordings/rec-1/file/wet.wav");
            assert_eq!(
                head.headers.get("authorization").map(String::as_str),
                Some("Bearer tok123")
            );
            let written =
                super::stream_body_to_file(&mut reader, &head.headers, &dst_for_srv).expect("save");
            let s = reader.into_inner();
            write_json_response(s, 200, "OK", &json!({ "saved": true, "bytes": written }));
        });

        let mut progress_calls = 0usize;
        let mut last_sent = 0u64;
        let (status, resp) = super::http_upload_file_with_progress(
            &format!("127.0.0.1:{port}"),
            "/sync/recordings/rec-1/file/wet.wav",
            "tok123",
            &src_file,
            |sent, total| {
                progress_calls += 1;
                last_sent = sent;
                assert_eq!(total, 160_000);
            },
        )
        .expect("upload succeeds");
        server.join().expect("server thread");

        assert_eq!(status, 200);
        assert_eq!(resp["bytes"], 160_000);
        assert!(progress_calls >= 2);
        assert_eq!(last_sent, 160_000);
        assert_eq!(std::fs::read(&dst_file).expect("read dst"), payload);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn is_safe_segment_rejects_dot_dotdot_and_slashes() {
        assert!(!super::is_safe_segment(""));
        assert!(!super::is_safe_segment("."));
        assert!(!super::is_safe_segment(".."));
        assert!(!super::is_safe_segment("../escape"));
        assert!(!super::is_safe_segment("a/b"));
        assert!(super::is_safe_segment("rec-123_abc.wav"));
    }

    #[test]
    fn stream_body_to_file_deletes_part_file_when_rename_fails() {
        let dir = std::env::temp_dir().join(format!("gt-upload-rename-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let dest = dir.join("received.wav");
        let blocker = dest.join("blocker");
        std::fs::create_dir_all(&blocker).expect("mkdir blocker");
        std::fs::write(blocker.join("keep"), b"1").expect("write blocker");

        let payload = b"hello-upload-bytes";
        let mut headers = std::collections::HashMap::new();
        headers.insert("content-length".to_string(), payload.len().to_string());
        let mut cursor = std::io::Cursor::new(payload);

        let err = super::stream_body_to_file(&mut cursor, &headers, &dest).unwrap_err();
        assert!(err.contains("Failed committing"), "err={err}");

        let mut part_os = dest.as_os_str().to_os_string();
        part_os.push(".part");
        assert!(!std::path::Path::new(&part_os).exists());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
