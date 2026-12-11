//! Linux `WebKitGTK` camera and microphone access.
//!
//! `WebKitGTK` does not allow media capture unless the embedder enables media
//! streams and answers the permission request. `Tauri` and `wry` leave both
//! steps to the application.

use tauri::webview::PlatformWebview;
use webkit2gtk::glib::prelude::Cast;
use webkit2gtk::{
    PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, UserMediaPermissionRequestExt,
    WebViewExt,
};

/// Enables camera and microphone capture for the app's own page.
pub fn configure(platform: PlatformWebview) {
    let webview = platform.inner();
    if let Some(settings) = webview.settings() {
        settings.set_enable_media_stream(true);
    }
    webview.connect_permission_request(|page, request| {
        let Some(media) = request.downcast_ref::<UserMediaPermissionRequest>() else {
            return false;
        };
        let wants_device = media.is_for_audio_device() || media.is_for_video_device();
        if wants_device && is_app_origin(page.uri().as_deref()) {
            request.allow();
        } else {
            request.deny();
        }
        true
    });
}

/// Returns true when `uri` belongs to the app's own origin.
fn is_app_origin(uri: Option<&str>) -> bool {
    let Some(uri) = uri else {
        return false;
    };
    let Ok(url) = tauri::Url::parse(uri) else {
        return false;
    };
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        "http" => url.host_str() == Some("localhost") && url.port() == Some(5179),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::is_app_origin;

    #[test]
    fn allows_the_release_origin() {
        assert!(is_app_origin(Some("tauri://localhost/app.html")));
        assert!(is_app_origin(Some("tauri://localhost")));
    }

    #[test]
    fn allows_the_dev_origin() {
        assert!(is_app_origin(Some("http://localhost:5179/app.html")));
        assert!(is_app_origin(Some("http://localhost:5179")));
    }

    #[test]
    fn rejects_other_origins() {
        assert!(!is_app_origin(None));
        assert!(!is_app_origin(Some("https://example.com/app.html")));
        assert!(!is_app_origin(Some("tauri://localhost.evil.test/app.html")));
        assert!(!is_app_origin(Some("http://localhost:5178/app.html")));
        assert!(!is_app_origin(Some("not a url")));
    }
}
