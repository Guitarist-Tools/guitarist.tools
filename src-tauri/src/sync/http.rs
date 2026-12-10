//! Minimal, defensive stdlib HTTP/1.1 helpers shared by the Desktop LAN Sync server,
//! the Mobile Sync client, and the local Synced-Tracks loopback media server.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream, UdpSocket};
use std::path::Path;
use std::time::Duration;

const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_JSON_BODY_BYTES: usize = 32 * 1024 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(6);
const IO_TIMEOUT: Duration = Duration::from_secs(60);

/// Parsed inbound HTTP/1.1 request.
#[derive(Debug)]
pub struct HttpRequest {
    pub method: String,
    pub path: String,
    pub headers: HashMap<String, String>,
    pub body: Vec<u8>,
}

/// Parses a single HTTP/1.1 request from a connected stream with strict size limits.
pub fn read_http_request(stream: &mut TcpStream) -> Result<HttpRequest, String> {
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));

    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    let n = reader
        .read_line(&mut request_line)
        .map_err(|e| format!("Failed reading request line: {e}"))?;
    if n == 0 {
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
        let mut line = String::new();
        let read = reader
            .read_line(&mut line)
            .map_err(|e| format!("Failed reading HTTP headers: {e}"))?;
        if read == 0 {
            break;
        }
        header_bytes += read;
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

    Ok(HttpRequest {
        method,
        path,
        headers,
        body,
    })
}

/// Writes a JSON HTTP/1.1 response with CORS headers for local `WebView` access.
pub fn write_json_response(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    payload: &impl serde::Serialize,
) {
    let body = serde_json::to_vec(payload).unwrap_or_else(|_| b"{}".to_vec());
    write_bytes_response(
        stream,
        status,
        reason,
        "application/json; charset=utf-8",
        &body,
    );
}

/// Writes an empty `204 No Content` CORS preflight response.
pub fn write_cors_preflight(stream: &mut TcpStream) {
    let head = concat!(
        "HTTP/1.1 204 No Content\r\n",
        "Access-Control-Allow-Origin: *\r\n",
        "Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS\r\n",
        "Access-Control-Allow-Headers: Authorization, Content-Type, Range\r\n",
        "Content-Length: 0\r\n",
        "Connection: close\r\n\r\n"
    );
    let _ = stream.write_all(head.as_bytes());
}

/// Writes a raw binary HTTP/1.1 response.
pub fn write_bytes_response(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    content_type: &str,
    body: &[u8],
) {
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Accept-Ranges: bytes\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Connection: close\r\n\r\n",
        body.len()
    );
    if stream.write_all(head.as_bytes()).is_ok() {
        let _ = stream.write_all(body);
    }
}

/// Streams a file from disk with optional HTTP `Range: bytes=start-end` support (for iOS `WebKit` audio).
pub fn stream_file_response(
    stream: &mut TcpStream,
    path: &Path,
    content_type: &str,
    range_header: Option<&str>,
) {
    let Ok(mut file) = File::open(path) else {
        write_json_response(
            stream,
            404,
            "Not Found",
            &serde_json::json!({ "detail": "File not found" }),
        );
        return;
    };
    let Ok(meta) = file.metadata() else {
        write_json_response(
            stream,
            500,
            "Internal Server Error",
            &serde_json::json!({ "detail": "Failed reading file metadata" }),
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

    let mut head = format!(
        "HTTP/1.1 {status} {reason}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {send_len}\r\n\
         Accept-Ranges: bytes\r\n\
         Access-Control-Allow-Origin: *\r\n"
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

/// Validates a single URL path segment (job ID or filename) against path traversal.
pub fn is_safe_segment(seg: &str) -> bool {
    !seg.is_empty()
        && seg.len() <= 180
        && !seg.contains("..")
        && !seg.contains('/')
        && !seg.contains('\\')
        && !seg.contains('\0')
        && seg
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b' '))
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

/// Connects a TCP stream to `host:port` (accepting optional `http://` prefix).
pub fn connect_host_port(host_port: &str) -> Result<(TcpStream, String), String> {
    let clean = host_port
        .trim()
        .trim_start_matches("http://")
        .trim_start_matches("https://")
        .trim_end_matches('/');
    let mut addrs = std::net::ToSocketAddrs::to_socket_addrs(clean)
        .map_err(|e| format!("Invalid host address '{clean}': {e}"))?;
    let addr = addrs
        .find(|a| matches!(a.ip(), IpAddr::V4(_)))
        .or_else(|| std::net::ToSocketAddrs::to_socket_addrs(clean).ok()?.next())
        .ok_or_else(|| format!("Could not resolve host address '{clean}'"))?;
    let stream = TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT)
        .map_err(|e| format!("Could not connect to {clean}: {e}"))?;
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    Ok((stream, clean.to_string()))
}

/// Sends a JSON HTTP/1.1 request and parses the JSON response body.
pub fn http_json_request(
    host_port: &str,
    method: &str,
    path: &str,
    bearer_token: Option<&str>,
    body: Option<&serde_json::Value>,
) -> Result<(u16, serde_json::Value), String> {
    let (mut stream, host_header) = connect_host_port(host_port)?;
    let payload_bytes = match body {
        Some(v) => serde_json::to_vec(v).map_err(|e| format!("JSON serialize failed: {e}"))?,
        None => Vec::new(),
    };

    let mut req = format!(
        "{method} {path} HTTP/1.1\r\nHost: {host_header}\r\nConnection: close\r\nContent-Length: {}\r\n",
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
    let (mut stream, host_header) = connect_host_port(host_port)?;
    let req = format!(
        "GET {path} HTTP/1.1\r\nHost: {host_header}\r\nAuthorization: Bearer {bearer_token}\r\nConnection: close\r\n\r\n"
    );
    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("Download request failed: {e}"))?;

    let mut reader = BufReader::new(stream);
    let (status, headers) = read_response_head(&mut reader)?;
    if status != 200 {
        return Err(format!("Remote file download failed with HTTP {status}"));
    }

    if let Some(parent) = dest_path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating {}: {e}", parent.display()))?;
    }
    let tmp = dest_path.with_extension("part");
    let mut out =
        File::create(&tmp).map_err(|e| format!("Failed creating {}: {e}", tmp.display()))?;

    let expected_len = headers
        .get("content-length")
        .and_then(|v| v.parse::<u64>().ok());
    let written = match expected_len {
        Some(len) => std::io::copy(&mut reader.take(len), &mut out),
        None => std::io::copy(&mut reader, &mut out),
    }
    .map_err(|e| format!("Failed streaming download: {e}"))?;

    out.flush().map_err(|e| format!("Flush failed: {e}"))?;
    drop(out);
    std::fs::rename(&tmp, dest_path)
        .map_err(|e| format!("Failed committing {}: {e}", dest_path.display()))?;
    Ok(written)
}

fn read_response_head<R: BufRead>(
    reader: &mut R,
) -> Result<(u16, HashMap<String, String>), String> {
    let mut status_line = String::new();
    let n = reader
        .read_line(&mut status_line)
        .map_err(|e| format!("Failed reading HTTP status: {e}"))?;
    if n == 0 {
        return Err("Remote peer closed connection unexpectedly".to_string());
    }
    let status = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u16>().ok())
        .ok_or_else(|| format!("Malformed HTTP status line: {status_line}"))?;

    let mut headers = HashMap::new();
    loop {
        let mut line = String::new();
        let read = reader
            .read_line(&mut line)
            .map_err(|e| format!("Failed reading response headers: {e}"))?;
        if read == 0 {
            break;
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
    let content_len = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok());

    let mut body = Vec::new();
    match content_len {
        Some(len) if len <= MAX_JSON_BODY_BYTES => {
            body.resize(len, 0);
            reader
                .read_exact(&mut body)
                .map_err(|e| format!("Failed reading response body: {e}"))?;
        }
        Some(_) => return Err("Remote JSON response exceeded 32 MB limit".to_string()),
        None => {
            reader
                .take(MAX_JSON_BODY_BYTES as u64)
                .read_to_end(&mut body)
                .map_err(|e| format!("Failed reading response stream: {e}"))?;
        }
    }
    Ok((status, headers, body))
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
