//! Windows debug-only `WebView2` remote debugging port forwarding for `tauri-driver`.
//!
//! Starting with `WebView2` Runtime 150, Microsoft hardens elevated host processes (including
//! GitHub Actions `windows-latest` runners, which execute as Administrator) to ignore
//! `--remote-debugging-port` passed via `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` or CLI flags.
//! `WebView2` still honors arguments supplied programmatically via
//! `CoreWebView2EnvironmentOptions::put_AdditionalBrowserArguments` (Tauri's
//! `WindowConfig::additional_browser_args`).
//!
//! This module forwards **only** a strictly validated `--remote-debugging-port=<1..=65535>` flag
//! and is compiled out completely in release builds and on non-Windows targets.

#[cfg(any(test, all(target_os = "windows", debug_assertions)))]
const WRY_DEFAULT_WEBVIEW2_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";

#[cfg(any(test, all(target_os = "windows", debug_assertions)))]
const REMOTE_DEBUGGING_PORT_PREFIX: &str = "--remote-debugging-port=";

#[cfg(any(test, all(target_os = "windows", debug_assertions)))]
const REMOTE_DEBUGGING_PORT_FLAG: &str = "--remote-debugging-port";

/// Forwards a validated `--remote-debugging-port=<port>` argument into Tauri's window config
/// on Windows debug builds so `tauri-driver` / `msedgedriver` can attach on elevated CI runners.
///
/// Compiled to a no-op in release builds and on non-Windows platforms.
#[cfg(all(target_os = "windows", debug_assertions))]
pub fn configure_context<R: tauri::Runtime>(context: &mut tauri::Context<R>) {
    let env_args = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").ok();
    let cli_args: Vec<String> = std::env::args().skip(1).collect();
    let Some(debug_port_arg) = extract_remote_debugging_port_arg(env_args.as_deref(), &cli_args)
    else {
        return;
    };

    for window in &mut context.config_mut().app.windows {
        let merged = merge_webview2_debug_port_arg(
            window.additional_browser_args.as_deref(),
            &debug_port_arg,
        );
        window.additional_browser_args = Some(merged);
    }
}

/// No-op outside Windows debug builds so release binaries never honor env-injected debug ports.
#[cfg(not(all(target_os = "windows", debug_assertions)))]
pub const fn configure_context<R: tauri::Runtime>(_context: &mut tauri::Context<R>) {}

#[cfg(any(test, all(target_os = "windows", debug_assertions)))]
fn parse_valid_port(raw: &str) -> Option<u16> {
    let cleaned = raw.trim_matches(['"', '\'']);
    if cleaned.is_empty() || !cleaned.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    cleaned.parse::<u16>().ok().filter(|&port| port > 0)
}

#[cfg(any(test, all(target_os = "windows", debug_assertions)))]
fn extract_from_tokens<'a, I>(tokens: I) -> Option<String>
where
    I: Iterator<Item = &'a str>,
{
    let mut iter = tokens.peekable();
    while let Some(raw_token) = iter.next() {
        let token = raw_token.trim_matches(['"', '\'']);
        if let Some(raw_port) = token.strip_prefix(REMOTE_DEBUGGING_PORT_PREFIX) {
            if let Some(port) = parse_valid_port(raw_port) {
                return Some(format!("{REMOTE_DEBUGGING_PORT_PREFIX}{port}"));
            }
            continue;
        }
        if token == REMOTE_DEBUGGING_PORT_FLAG
            && let Some(&next_token) = iter.peek()
            && let Some(port) = parse_valid_port(next_token)
        {
            return Some(format!("{REMOTE_DEBUGGING_PORT_PREFIX}{port}"));
        }
    }
    None
}

#[cfg(any(test, all(target_os = "windows", debug_assertions)))]
fn extract_remote_debugging_port_arg(
    env_args: Option<&str>,
    cli_args: &[String],
) -> Option<String> {
    if let Some(env_value) = env_args
        && let Some(found) = extract_from_tokens(env_value.split_whitespace())
    {
        return Some(found);
    }
    extract_from_tokens(cli_args.iter().map(String::as_str))
}

#[cfg(any(test, all(target_os = "windows", debug_assertions)))]
fn merge_webview2_debug_port_arg(existing: Option<&str>, debug_port_arg: &str) -> String {
    let base = existing
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(WRY_DEFAULT_WEBVIEW2_ARGS);

    let already_present = base.split_whitespace().any(|tok| {
        let cleaned = tok.trim_matches(['"', '\'']);
        cleaned == REMOTE_DEBUGGING_PORT_FLAG || cleaned.starts_with(REMOTE_DEBUGGING_PORT_PREFIX)
    });
    if already_present {
        return base.to_string();
    }

    format!("{base} {debug_port_arg}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_valid_remote_debugging_port_from_env_and_cli() {
        assert_eq!(
            extract_remote_debugging_port_arg(Some("--remote-debugging-port=9222"), &[]),
            Some("--remote-debugging-port=9222".to_string())
        );
        assert_eq!(
            extract_remote_debugging_port_arg(
                Some("--disable-gpu \"--remote-debugging-port=54321\" --no-sandbox"),
                &[]
            ),
            Some("--remote-debugging-port=54321".to_string())
        );
        assert_eq!(
            extract_remote_debugging_port_arg(Some("--remote-debugging-port 61234"), &[]),
            Some("--remote-debugging-port=61234".to_string())
        );
        assert_eq!(
            extract_remote_debugging_port_arg(None, &["--remote-debugging-port=44123".to_string()]),
            Some("--remote-debugging-port=44123".to_string())
        );
    }

    #[test]
    fn rejects_invalid_ports_and_arbitrary_flags() {
        assert_eq!(
            extract_remote_debugging_port_arg(Some("--remote-debugging-port=0"), &[]),
            None
        );
        assert_eq!(
            extract_remote_debugging_port_arg(Some("--remote-debugging-port=99999"), &[]),
            None
        );
        assert_eq!(
            extract_remote_debugging_port_arg(
                Some("--remote-debugging-port=9222;--disable-web-security"),
                &[]
            ),
            None
        );
        assert_eq!(
            extract_remote_debugging_port_arg(Some("--disable-web-security --no-sandbox"), &[]),
            None
        );
    }

    #[test]
    fn merges_debug_port_preserving_wry_defaults_without_duplication() {
        let merged = merge_webview2_debug_port_arg(None, "--remote-debugging-port=9222");
        assert!(merged.contains("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection"));
        assert!(merged.ends_with("--remote-debugging-port=9222"));

        let preserved = merge_webview2_debug_port_arg(
            Some("--custom-flag --remote-debugging-port=1234"),
            "--remote-debugging-port=9222",
        );
        assert_eq!(preserved, "--custom-flag --remote-debugging-port=1234");
    }
}
