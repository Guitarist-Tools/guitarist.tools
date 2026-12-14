//! Cross-platform OAuth browser session launcher for TONE3000.
//!
//! - **Desktop (macOS/Windows/Linux)**: launches the system browser via OS commands.
//! - **iOS**: presents an in-app `SFSafariViewController` sheet so Guitarist Tools stays in the
//!   foreground while its local loopback callback listener runs, shares Safari cookies/Keychain,
//!   cancels immediately when the user taps Done, and auto-dismisses on callback.
//! - **Android**: launches Chrome Custom Tabs (with browser `ACTION_VIEW` fallback) via
//!   `MainActivity.openOAuthBrowser`, and brings `MainActivity` back to front via
//!   `MainActivity.returnFromOAuthBrowser` when the callback arrives.

use std::sync::Arc;
use std::sync::atomic::AtomicBool;
#[cfg(target_os = "ios")]
use std::sync::atomic::{AtomicU64, Ordering};

/// RAII handle for an active OAuth browser presentation.
///
/// On iOS, dropping or calling [`finish`](Self::finish) dismisses the presented
/// `SFSafariViewController`. On Android, calling [`finish`](Self::finish) brings `MainActivity`
/// back to the foreground to dismiss Chrome Custom Tabs.
pub struct OAuthBrowserSession {
    #[cfg(target_os = "ios")]
    session_id: u64,
    #[cfg(any(target_os = "ios", target_os = "android"))]
    finished: bool,
}

impl OAuthBrowserSession {
    /// Marks the OAuth round-trip complete and dismisses/returns from the mobile browser sheet.
    pub fn finish(mut self) {
        #[cfg(target_os = "ios")]
        {
            self.finished = true;
            ios::dismiss_safari_sheet(self.session_id);
        }
        #[cfg(target_os = "android")]
        {
            self.finished = true;
            android::return_from_oauth_browser();
        }
        #[cfg(not(any(target_os = "ios", target_os = "android")))]
        {
            let _ = &mut self;
        }
    }
}

impl Drop for OAuthBrowserSession {
    fn drop(&mut self) {
        #[cfg(target_os = "ios")]
        if !self.finished {
            ios::dismiss_safari_sheet(self.session_id);
        }
    }
}

/// Validates that an OAuth authorization URL uses HTTPS before handing it to any OS browser API.
fn validate_oauth_url(url: &str) -> Result<&str, String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Err("Refusing non-HTTPS URL for TONE3000 OAuth sign-in.".to_string());
    }
    Ok(trimmed)
}

/// Launches the platform OAuth browser for `auth_url`.
///
/// On iOS, tapping Done or dismissing the `SFSafariViewController` sets `cancel` to `true`.
pub fn launch_oauth_browser(
    auth_url: &str,
    cancel: Arc<AtomicBool>,
) -> Result<OAuthBrowserSession, String> {
    let safe_url = validate_oauth_url(auth_url)?;

    #[cfg(target_os = "ios")]
    {
        static NEXT_SESSION_ID: AtomicU64 = AtomicU64::new(1);
        let session_id = NEXT_SESSION_ID.fetch_add(1, Ordering::Relaxed);
        ios::present_safari_sheet(safe_url, cancel, session_id)?;
        Ok(OAuthBrowserSession {
            session_id,
            finished: false,
        })
    }

    #[cfg(target_os = "android")]
    {
        let _ = cancel;
        android::open_oauth_browser(safe_url)?;
        Ok(OAuthBrowserSession { finished: false })
    }

    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = cancel;
        desktop::open_system_browser(safe_url)?;
        Ok(OAuthBrowserSession {})
    }
}

#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod desktop {
    #[cfg(any(test, target_os = "windows"))]
    pub(super) fn reap_child_in_background(mut child: std::process::Child) {
        let _ = std::thread::Builder::new()
            .name("browser-open-reaper".into())
            .spawn(move || {
                let _ = child.wait();
            });
    }

    pub(super) fn open_system_browser(url: &str) -> Result<(), String> {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let child = std::process::Command::new("rundll32")
                .args(["url.dll,FileProtocolHandler", url])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("Could not open browser: {e}"))?;
            reap_child_in_background(child);
            Ok(())
        }
        #[cfg(target_os = "macos")]
        {
            let status = std::process::Command::new("open")
                .arg(url)
                .status()
                .map_err(|e| format!("Could not open browser: {e}"))?;
            if status.success() {
                Ok(())
            } else {
                Err(format!(
                    "Could not open browser (open exited with status {status})"
                ))
            }
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            crate::host_env::open_linux_target(std::ffi::OsStr::new(url), true)
                .map_err(|e| format!("Could not open browser: {e}"))
        }
    }
}

#[cfg(target_os = "ios")]
mod ios {
    use std::cell::RefCell;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};

    use dispatch2::DispatchQueue;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, NSObject};
    use objc2::{AnyThread, DefinedClass, MainThreadMarker, define_class, msg_send};
    use objc2_foundation::{NSString, NSURL};
    use objc2_ui_kit::{UIModalPresentationStyle, UIViewController};

    use crate::ios_share::{find_topmost_view_controller, run_on_main_thread};

    #[link(name = "SafariServices", kind = "framework")]
    unsafe extern "C" {}

    struct SafariDelegateIvars {
        cancel: Arc<AtomicBool>,
        session_id: u64,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "GtT3kSafariDelegate"]
        #[ivars = SafariDelegateIvars]
        struct GtT3kSafariDelegate;

        impl GtT3kSafariDelegate {
            #[unsafe(method(safariViewControllerDidFinish:))]
            fn safari_view_controller_did_finish(&self, _controller: *mut AnyObject) {
                self.ivars().cancel.store(true, Ordering::SeqCst);
                clear_active_sheet_if_matches(self.ivars().session_id);
            }

            #[unsafe(method(presentationControllerDidDismiss:))]
            fn presentation_controller_did_dismiss(&self, _controller: *mut AnyObject) {
                self.ivars().cancel.store(true, Ordering::SeqCst);
                clear_active_sheet_if_matches(self.ivars().session_id);
            }
        }
    );

    impl GtT3kSafariDelegate {
        fn new(cancel: Arc<AtomicBool>, session_id: u64) -> Retained<Self> {
            let this = Self::alloc().set_ivars(SafariDelegateIvars { cancel, session_id });
            // SAFETY: `NSObject::init` is the designated initializer of our superclass.
            unsafe { msg_send![super(this), init] }
        }
    }

    struct ActiveSafariSheet {
        session_id: u64,
        controller: Retained<UIViewController>,
        _delegate: Retained<GtT3kSafariDelegate>,
    }

    thread_local! {
        // Touched exclusively on the iOS main thread (enforced via `MainThreadMarker`).
        static ACTIVE_SAFARI_SHEET: RefCell<Option<ActiveSafariSheet>> = const { RefCell::new(None) };
    }

    fn clear_active_sheet_if_matches(session_id: u64) {
        ACTIVE_SAFARI_SHEET.with(|slot| {
            let matches = slot
                .borrow()
                .as_ref()
                .is_some_and(|s| s.session_id == session_id);
            if matches {
                *slot.borrow_mut() = None;
            }
        });
    }

    pub(super) fn present_safari_sheet(
        url: &str,
        cancel: Arc<AtomicBool>,
        session_id: u64,
    ) -> Result<(), String> {
        let url_owned = url.to_string();
        run_on_main_thread(move |mtm| {
            present_safari_sheet_on_main(mtm, &url_owned, cancel, session_id)
        })
    }

    fn present_safari_sheet_on_main(
        mtm: MainThreadMarker,
        url_str: &str,
        cancel: Arc<AtomicBool>,
        session_id: u64,
    ) -> Result<(), String> {
        let ns_url_str = NSString::from_str(url_str);
        let ns_url = NSURL::URLWithString(&ns_url_str)
            .ok_or_else(|| "Invalid TONE3000 authorization URL.".to_string())?;

        let safari_cls = AnyClass::get(c"SFSafariViewController")
            .ok_or_else(|| "SafariServices framework is unavailable on this device.".to_string())?;

        // SAFETY: `SFSafariViewController` inherits from `UIViewController` and `initWithURL:`
        // is its designated initializer on the iOS main thread with a valid HTTPS `NSURL`,
        // returning an owned +1 reference (or null on failure) that `Retained::from_raw` adopts.
        let safari_vc: Option<Retained<UIViewController>> = unsafe {
            let alloc: *mut AnyObject = msg_send![safari_cls, alloc];
            let raw_vc: *mut UIViewController = msg_send![alloc, initWithURL: &*ns_url];
            Retained::from_raw(raw_vc)
        };
        let safari_vc = safari_vc.ok_or_else(|| {
            "Could not initialize Safari sign-in view controller for TONE3000.".to_string()
        })?;

        let delegate = GtT3kSafariDelegate::new(cancel, session_id);
        safari_vc.setModalPresentationStyle(UIModalPresentationStyle::PageSheet);
        // SAFETY: `safari_vc` is an `SFSafariViewController` supporting `setDelegate:` for Done
        // button dismissal, and its `UIPresentationController` supports `setDelegate:` for
        // interactive swipe-down dismissal; `ActiveSafariSheet` retains `delegate` for the
        // lifetime of the presentation.
        unsafe {
            let _: () = msg_send![&*safari_vc, setDelegate: &*delegate];
            if let Some(pres) = safari_vc.presentationController() {
                let _: () = msg_send![&*pres, setDelegate: &*delegate];
            }
        }

        // Dismiss any previously active sheet *before* resolving the presenter so we never
        // attempt to present on top of a just-dismissed `SFSafariViewController`.
        let previous = ACTIVE_SAFARI_SHEET.with(|slot| slot.borrow_mut().take());
        let presenter = if let Some(prev) = previous {
            let underlying = prev.controller.presentingViewController();
            prev.controller
                .dismissViewControllerAnimated_completion(false, None);
            underlying.or_else(|| find_topmost_view_controller(mtm))
        } else {
            find_topmost_view_controller(mtm)
        }
        .ok_or_else(|| {
            "Unable to find active iOS window to present TONE3000 sign-in.".to_string()
        })?;

        presenter.presentViewController_animated_completion(&safari_vc, true, None);
        ACTIVE_SAFARI_SHEET.with(|slot| {
            *slot.borrow_mut() = Some(ActiveSafariSheet {
                session_id,
                controller: safari_vc,
                _delegate: delegate,
            });
        });
        Ok(())
    }

    pub(super) fn dismiss_safari_sheet(session_id: u64) {
        let dismiss = move || {
            let active = ACTIVE_SAFARI_SHEET.with(|slot| {
                let matches = slot
                    .borrow()
                    .as_ref()
                    .is_some_and(|s| s.session_id == session_id);
                if matches {
                    slot.borrow_mut().take()
                } else {
                    None
                }
            });
            if let Some(sheet) = active
                && !sheet.controller.isBeingDismissed()
            {
                sheet
                    .controller
                    .dismissViewControllerAnimated_completion(true, None);
            }
        };

        if MainThreadMarker::new().is_some() {
            dismiss();
        } else {
            DispatchQueue::main().exec_async(dismiss);
        }
    }
}

#[cfg(target_os = "android")]
mod android {
    use jni::JavaVM;
    use jni::objects::{JClass, JObject, JString, JValue};

    pub(super) fn open_oauth_browser(url: &str) -> Result<(), String> {
        invoke_main_activity_oauth("openOAuthBrowser", Some(url))
    }

    pub(super) fn return_from_oauth_browser() {
        let _ = invoke_main_activity_oauth("returnFromOAuthBrowser", None);
    }

    fn invoke_main_activity_oauth(method_name: &str, url: Option<&str>) -> Result<(), String> {
        let ctx = ndk_context::android_context();
        let vm_ptr = ctx.vm();
        let ctx_ptr = ctx.context();
        if vm_ptr.is_null() || ctx_ptr.is_null() {
            return Err("Android application context is unavailable.".to_string());
        }

        // SAFETY: `ndk_context::android_context()` provides valid, process-lifetime pointers
        // initialized by `tao` during `Activity.onCreate`, and non-null checks ran above.
        let vm = unsafe { JavaVM::from_raw(vm_ptr.cast()) }
            .map_err(|e| format!("Failed attaching to Android JVM: {e}"))?;
        let mut env = vm
            .attach_current_thread()
            .map_err(|e| format!("Failed attaching JNI thread: {e}"))?;

        // SAFETY: `ctx_ptr` is a valid global `android.content.Context` reference held by `tao`
        // for the lifetime of the Android application.
        let app_context = unsafe { JObject::from_raw(ctx_ptr.cast()) };
        let result = env
            .with_local_frame::<_, _, jni::errors::Error>(16, |frame_env| {
                Ok(call_main_activity_oauth_method(
                    frame_env,
                    &app_context,
                    method_name,
                    url,
                ))
            })
            .map_err(|e| format!("Failed creating JNI local frame: {e}"))?;
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }
        result
    }

    fn call_main_activity_oauth_method(
        env: &mut jni::JNIEnv<'_>,
        app_context: &JObject<'_>,
        method_name: &str,
        url: Option<&str>,
    ) -> Result<(), String> {
        let class_loader = env
            .call_method(
                app_context,
                "getClassLoader",
                "()Ljava/lang/ClassLoader;",
                &[],
            )
            .map_err(|e| format!("Failed reading Android ClassLoader: {e}"))?
            .l()
            .map_err(|e| format!("Unexpected Android ClassLoader result: {e}"))?;

        let activity_cls_name = env
            .new_string("tools.guitarist.studio.MainActivity")
            .map_err(|e| format!("Failed allocating MainActivity class name: {e}"))?;
        let activity_cls_obj = env
            .call_method(
                &class_loader,
                "loadClass",
                "(Ljava/lang/String;)Ljava/lang/Class;",
                &[JValue::Object(&activity_cls_name)],
            )
            .map_err(|e| format!("Failed loading MainActivity class: {e}"))?
            .l()
            .map_err(|e| format!("Unexpected Class result: {e}"))?;
        let activity_cls = JClass::from(activity_cls_obj);

        let ret = if let Some(url_str) = url {
            let url_jstr = env
                .new_string(url_str)
                .map_err(|e| format!("Failed encoding OAuth URL: {e}"))?;
            env.call_static_method(
                activity_cls,
                method_name,
                "(Landroid/content/Context;Ljava/lang/String;)Ljava/lang/String;",
                &[JValue::Object(app_context), JValue::Object(&url_jstr)],
            )
        } else {
            env.call_static_method(
                activity_cls,
                method_name,
                "(Landroid/content/Context;)Ljava/lang/String;",
                &[JValue::Object(app_context)],
            )
        }
        .map_err(|e| format!("Failed invoking Android {method_name}: {e}"))?
        .l()
        .map_err(|e| format!("Unexpected Android {method_name} result: {e}"))?;

        if ret.is_null() {
            return Ok(());
        }
        let err_jstr = JString::from(ret);
        let err_msg = env.get_string(&err_jstr).map_or_else(
            |_| "Android OAuth browser launch failed.".to_string(),
            |s| s.to_string_lossy().into_owned(),
        );
        Err(err_msg)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_non_https_oauth_urls() {
        assert!(validate_oauth_url("https://www.tone3000.com/api/v1/oauth/authorize").is_ok());
        assert!(validate_oauth_url("http://www.tone3000.com/api/v1/oauth/authorize").is_err());
        assert!(validate_oauth_url("javascript:alert(1)").is_err());
        assert!(validate_oauth_url("").is_err());
    }

    #[cfg(all(unix, not(any(target_os = "ios", target_os = "android"))))]
    #[test]
    fn reap_child_in_background_reaps_short_lived_child_without_zombie() {
        use std::time::{Duration, Instant};

        let child = std::process::Command::new("true")
            .spawn()
            .expect("spawn true child");
        let pid = child.id().to_string();
        desktop::reap_child_in_background(child);

        let deadline = Instant::now() + Duration::from_secs(3);
        let mut reaped = false;
        while Instant::now() < deadline {
            let output = std::process::Command::new("ps")
                .args(["-o", "stat=", "-p", &pid])
                .output()
                .expect("run ps");
            if String::from_utf8_lossy(&output.stdout).trim().is_empty() {
                reaped = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(reaped, "child PID {pid} was left unreaped");
    }
}
