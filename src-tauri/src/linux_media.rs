//! Linux `WebKitGTK` camera and microphone access.
//!
//! `WebKitGTK` does not allow media capture unless the embedder enables media
//! streams and answers the permission request. `Tauri` and `wry` leave both
//! steps to the application.

#[cfg(target_os = "linux")]
use tauri::webview::PlatformWebview;
#[cfg(target_os = "linux")]
use webkit2gtk::glib::prelude::Cast;
#[cfg(target_os = "linux")]
use webkit2gtk::{
    DeviceInfoPermissionRequest, PermissionRequestExt, SettingsExt, UserMediaPermissionRequest,
    UserMediaPermissionRequestExt, WebViewExt,
};

/// Enables camera, microphone, and media device enumeration for the app's own page.
#[cfg(target_os = "linux")]
pub fn configure(platform: PlatformWebview) {
    let webview = platform.inner();
    if let Some(settings) = webview.settings() {
        settings.set_enable_media_stream(true);
    }
    webview.connect_permission_request(|page, request| {
        let allowed = if let Some(media) = request.downcast_ref::<UserMediaPermissionRequest>() {
            media.is_for_audio_device() || media.is_for_video_device()
        } else if request
            .downcast_ref::<DeviceInfoPermissionRequest>()
            .is_some()
        {
            true
        } else {
            return false;
        };

        if allowed && is_app_origin(page.uri().as_deref()) {
            request.allow();
        } else {
            request.deny();
        }
        true
    });
}

/// Returns true when `uri` belongs to the app's own origin for the active build profile.
#[cfg(target_os = "linux")]
fn is_app_origin(uri: Option<&str>) -> bool {
    is_app_origin_for_mode(uri, cfg!(debug_assertions))
}

/// Returns true when `uri` belongs to the app's own origin.
///
/// The local Vite dev server (`http://localhost:5179`) is only trusted when
/// `allow_dev_origin` is enabled (debug builds).
fn is_app_origin_for_mode(uri: Option<&str>, allow_dev_origin: bool) -> bool {
    let Some(uri) = uri else {
        return false;
    };
    let Ok(url) = tauri::Url::parse(uri) else {
        return false;
    };
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost") && url.port().is_none(),
        "http" if allow_dev_origin => {
            url.host_str() == Some("localhost") && url.port() == Some(5179)
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::is_app_origin_for_mode;

    #[test]
    fn allows_the_release_origin() {
        assert!(is_app_origin_for_mode(
            Some("tauri://localhost/app.html"),
            false
        ));
        assert!(is_app_origin_for_mode(Some("tauri://localhost"), false));
        assert!(is_app_origin_for_mode(
            Some("tauri://localhost/app.html"),
            true
        ));
    }

    #[test]
    fn allows_the_dev_origin_only_in_dev_mode() {
        assert!(is_app_origin_for_mode(
            Some("http://localhost:5179/app.html"),
            true
        ));
        assert!(is_app_origin_for_mode(Some("http://localhost:5179"), true));
        assert!(!is_app_origin_for_mode(
            Some("http://localhost:5179/app.html"),
            false
        ));
        assert!(!is_app_origin_for_mode(
            Some("http://localhost:5179"),
            false
        ));
    }

    #[test]
    fn rejects_other_origins_and_authority_tricks() {
        for allow_dev in [false, true] {
            assert!(!is_app_origin_for_mode(None, allow_dev));
            assert!(!is_app_origin_for_mode(
                Some("https://example.com/app.html"),
                allow_dev
            ));
            assert!(!is_app_origin_for_mode(
                Some("tauri://localhost.evil.test/app.html"),
                allow_dev
            ));
            assert!(!is_app_origin_for_mode(
                Some("tauri://localhost:5179/app.html"),
                allow_dev
            ));
            assert!(!is_app_origin_for_mode(
                Some("tauri://attacker@localhost/app.html"),
                allow_dev
            ));
            assert!(!is_app_origin_for_mode(
                Some("http://attacker@localhost:5179/app.html"),
                allow_dev
            ));
            assert!(!is_app_origin_for_mode(
                Some("http://localhost:5178/app.html"),
                allow_dev
            ));
            assert!(!is_app_origin_for_mode(Some("not a url"), allow_dev));
        }
    }
}
