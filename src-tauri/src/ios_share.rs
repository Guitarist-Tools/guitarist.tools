use std::path::{Path, PathBuf};

/// Resolves the real user-visible iOS `Documents` directory (`NSDocumentDirectory`),
/// exposed in Apple's Files app when `UIFileSharingEnabled` is enabled.
#[cfg(target_os = "ios")]
pub fn ios_documents_dir() -> Option<PathBuf> {
    use objc2_foundation::{
        NSSearchPathDirectory, NSSearchPathDomainMask, NSSearchPathForDirectoriesInDomains,
    };

    let dirs = NSSearchPathForDirectoriesInDomains(
        NSSearchPathDirectory::DocumentDirectory,
        NSSearchPathDomainMask::UserDomainMask,
        true,
    );
    dirs.firstObject()
        .map(|path| PathBuf::from(path.to_string()))
}

#[cfg(not(target_os = "ios"))]
pub const fn ios_documents_dir() -> Option<PathBuf> {
    None
}

/// Enables or disables the iOS screen idle timer (`UIApplication.isIdleTimerDisabled`) so the
/// screen stays awake during practice sessions even when `WKWebView` rejects `navigator.wakeLock`.
/// Returns `Ok(true)` when handled natively on iOS, or `Ok(false)` on other platforms.
#[cfg(target_os = "ios")]
pub fn set_screen_idle_timer_disabled(disabled: bool) -> Result<bool, String> {
    run_on_main_thread(move |mtm| {
        let app = objc2_ui_kit::UIApplication::sharedApplication(mtm);
        app.setIdleTimerDisabled(disabled);
        Ok(())
    })?;
    Ok(true)
}

#[cfg(not(target_os = "ios"))]
#[expect(
    clippy::unnecessary_wraps,
    reason = "matches the fallible Result<bool, String> signature used on target_os = \"ios\""
)]
pub const fn set_screen_idle_timer_disabled(_disabled: bool) -> Result<bool, String> {
    Ok(false)
}

/// Validates that an exported audio file exists on disk before presenting a native share or export sheet.
fn validate_export_file(path: &Path, missing_msg: &str) -> Result<(), String> {
    if !path.is_file() {
        return Err(missing_msg.to_string());
    }
    Ok(())
}

/// Presents the native iOS Share Sheet (`UIActivityViewController`) for a local file.
/// On Android, invokes `MainActivity.shareAudioFile` (`FileProvider` + `Intent.ACTION_SEND`).
/// On desktop platforms, reveals the exported file in Finder / File Explorer.
#[cfg(target_os = "ios")]
pub fn present_share_sheet(path: &Path) -> Result<(), String> {
    validate_export_file(path, "Exported WAV file could not be found for sharing.")?;
    let path_str = path.to_string_lossy().to_string();
    run_on_main_thread(move |mtm| present_activity_sheet_on_main(mtm, &path_str))
}

#[cfg(target_os = "android")]
pub fn present_share_sheet(path: &Path) -> Result<(), String> {
    validate_export_file(path, "Exported WAV file could not be found for sharing.")?;
    invoke_main_activity_file_action("shareAudioFile", path)
}

#[cfg(not(any(target_os = "ios", target_os = "android")))]
pub fn present_share_sheet(path: &Path) -> Result<(), String> {
    validate_export_file(path, "Exported WAV file could not be found for sharing.")?;
    crate::storage::reveal_path_in_os(path)
}

/// Presents the native iOS Files export sheet (`UIDocumentPickerViewController` in export-copy mode)
/// so users can save the WAV into iCloud Drive, On My iPhone, Downloads, or any provider.
/// On Android, invokes `MainActivity.exportAudioFile` (`Intent.ACTION_CREATE_DOCUMENT`).
/// On desktop platforms, reveals the exported file in Finder / File Explorer.
#[cfg(target_os = "ios")]
pub fn present_export_picker(path: &Path) -> Result<(), String> {
    validate_export_file(path, "Exported WAV file could not be found.")?;
    let path_str = path.to_string_lossy().to_string();
    run_on_main_thread(move |mtm| present_export_picker_on_main(mtm, &path_str))
}

#[cfg(target_os = "android")]
pub fn present_export_picker(path: &Path) -> Result<(), String> {
    validate_export_file(path, "Exported WAV file could not be found.")?;
    invoke_main_activity_file_action("exportAudioFile", path)
}

#[cfg(not(any(target_os = "ios", target_os = "android")))]
pub fn present_export_picker(path: &Path) -> Result<(), String> {
    validate_export_file(path, "Exported WAV file could not be found.")?;
    crate::storage::reveal_path_in_os(path)
}

#[cfg(target_os = "android")]
fn invoke_main_activity_file_action(method_name: &str, path: &Path) -> Result<(), String> {
    use jni::JavaVM;
    use jni::objects::JObject;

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
            Ok(call_main_activity_method(
                frame_env,
                &app_context,
                method_name,
                path,
            ))
        })
        .map_err(|e| format!("Failed creating JNI local frame: {e}"))?;
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }
    result
}

#[cfg(target_os = "android")]
fn call_main_activity_method(
    env: &mut jni::JNIEnv<'_>,
    app_context: &jni::objects::JObject<'_>,
    method_name: &str,
    path: &Path,
) -> Result<(), String> {
    use jni::objects::{JClass, JString, JValue};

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
        .map_err(|e| format!("Failed allocating class name: {e}"))?;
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

    let path_jstr = env
        .new_string(path.to_string_lossy().as_ref())
        .map_err(|e| format!("Failed encoding export path: {e}"))?;
    let ret = env
        .call_static_method(
            activity_cls,
            method_name,
            "(Landroid/content/Context;Ljava/lang/String;)Ljava/lang/String;",
            &[JValue::Object(app_context), JValue::Object(&path_jstr)],
        )
        .map_err(|e| format!("Failed invoking Android {method_name}: {e}"))?
        .l()
        .map_err(|e| format!("Unexpected Android {method_name} result: {e}"))?;

    if ret.is_null() {
        return Ok(());
    }
    let err_jstr = JString::from(ret);
    let err_msg = env.get_string(&err_jstr).map_or_else(
        |_| "Android export/share action failed.".to_string(),
        |s| s.to_string_lossy().into_owned(),
    );
    Err(err_msg)
}

#[cfg(target_os = "ios")]
pub fn run_on_main_thread<F>(work: F) -> Result<(), String>
where
    F: FnOnce(objc2::MainThreadMarker) -> Result<(), String> + Send + 'static,
{
    use dispatch2::DispatchQueue;
    use objc2::MainThreadMarker;

    if let Some(mtm) = MainThreadMarker::new() {
        return work(mtm);
    }

    let (tx, rx) = std::sync::mpsc::sync_channel::<Result<(), String>>(1);
    DispatchQueue::main().exec_async(move || {
        let result = MainThreadMarker::new().map_or_else(
            || Err("Failed to acquire iOS main thread context.".to_string()),
            work,
        );
        let _ = tx.send(result);
    });

    rx.recv()
        .map_err(|_| "iOS presentation channel closed unexpectedly.".to_string())?
}

#[cfg(target_os = "ios")]
pub fn find_topmost_view_controller(
    mtm: objc2::MainThreadMarker,
) -> Option<objc2::rc::Retained<objc2_ui_kit::UIViewController>> {
    use objc2_ui_kit::{UIApplication, UIWindowScene};

    let app = UIApplication::sharedApplication(mtm);
    let scenes = app.connectedScenes();
    let mut root_vc = None;

    for scene in scenes {
        let Ok(window_scene) = scene.downcast::<UIWindowScene>() else {
            continue;
        };
        if let Some(key_window) = window_scene.keyWindow()
            && let Some(vc) = key_window.rootViewController()
        {
            root_vc = Some(vc);
            break;
        }
        for window in window_scene.windows() {
            if let Some(vc) = window.rootViewController() {
                root_vc = Some(vc);
                break;
            }
        }
        if root_vc.is_some() {
            break;
        }
    }

    let mut top = root_vc?;
    while let Some(next) = top.presentedViewController() {
        if next.isBeingDismissed() {
            break;
        }
        top = next;
    }
    Some(top)
}

#[cfg(any(test, target_os = "ios"))]
fn popover_center_anchor(width: f64, height: f64) -> (f64, f64, f64, f64) {
    let w = if width.is_finite() && width > 0.0 {
        width
    } else {
        0.0
    };
    let h = if height.is_finite() && height > 0.0 {
        height
    } else {
        0.0
    };
    (w * 0.5, h * 0.5, 0.0, 0.0)
}

#[cfg(target_os = "ios")]
fn configure_sheet_presentation(
    controller: &objc2_ui_kit::UIViewController,
    presenter: &objc2_ui_kit::UIViewController,
) {
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_ui_kit::UIPopoverArrowDirection;

    // Leave UIKit's native modal presentation style untouched on iPhone: overriding
    // `UIActivityViewController.modalPresentationStyle` to `PageSheet` breaks its internal
    // adaptive sheet presentation controller (producing right-shifted/clipped share sheets on
    // iOS 26 Liquid Glass and broken presentations on iOS 18).
    //
    // Only configure `popoverPresentationController` when UIKit actually uses one (iPad and
    // regular-width popover contexts), anchoring to a zero-size centered rect with no arrow and
    // overlap allowed so UIKit centers the popover instead of shoving it off to one side.
    if let Some(popover) = controller.popoverPresentationController()
        && let Some(view) = presenter.view()
    {
        let bounds = view.bounds();
        let (x, y, w, h) = popover_center_anchor(bounds.size.width, bounds.size.height);
        let anchor = CGRect::new(CGPoint::new(x, y), CGSize::new(w, h));
        popover.setSourceView(Some(&view));
        popover.setSourceRect(anchor);
        popover.setPermittedArrowDirections(UIPopoverArrowDirection::empty());
        popover.setCanOverlapSourceViewRect(true);
    }
}

#[cfg(target_os = "ios")]
fn present_activity_sheet_on_main(
    mtm: objc2::MainThreadMarker,
    path_str: &str,
) -> Result<(), String> {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2_foundation::{NSArray, NSString, NSURL};
    use objc2_ui_kit::UIActivityViewController;

    let presenter = find_topmost_view_controller(mtm)
        .ok_or_else(|| "Unable to find active iOS window to present Share Sheet.".to_string())?;

    let ns_path = NSString::from_str(path_str);
    let url = NSURL::fileURLWithPath_isDirectory(&ns_path, false);
    let url_obj: Retained<AnyObject> = Retained::into_super(Retained::into_super(url));
    let items = NSArray::from_retained_slice(&[url_obj]);

    let alloc = mtm.alloc::<UIActivityViewController>();
    // SAFETY: `items` is a valid non-empty `NSArray` containing a single file `NSURL` object,
    // which is a standard activity item supported by `UIActivityViewController` on the main thread.
    let controller = unsafe {
        UIActivityViewController::initWithActivityItems_applicationActivities(alloc, &items, None)
    };
    configure_sheet_presentation(&controller, &presenter);
    presenter.presentViewController_animated_completion(&controller, true, None);
    Ok(())
}

#[cfg(target_os = "ios")]
fn present_export_picker_on_main(
    mtm: objc2::MainThreadMarker,
    path_str: &str,
) -> Result<(), String> {
    use objc2_foundation::{NSArray, NSString, NSURL};
    use objc2_ui_kit::UIDocumentPickerViewController;

    let presenter = find_topmost_view_controller(mtm)
        .ok_or_else(|| "Unable to find active iOS window to present Files export.".to_string())?;

    let ns_path = NSString::from_str(path_str);
    let url = NSURL::fileURLWithPath_isDirectory(&ns_path, false);
    let urls = NSArray::from_retained_slice(&[url]);

    let alloc = mtm.alloc::<UIDocumentPickerViewController>();
    let picker = UIDocumentPickerViewController::initForExportingURLs_asCopy(alloc, &urls, true);
    configure_sheet_presentation(&picker, &presenter);
    presenter.presentViewController_animated_completion(&picker, true, None);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_export_files_are_rejected_cleanly_before_native_presentation() {
        let missing = std::env::temp_dir().join("gt-nonexistent-export-share-check.wav");
        let _ = std::fs::remove_file(&missing);
        assert!(present_share_sheet(&missing).is_err());
        assert!(present_export_picker(&missing).is_err());
    }

    #[test]
    fn ios_documents_dir_only_resolves_on_ios() {
        #[cfg(not(target_os = "ios"))]
        assert!(ios_documents_dir().is_none());
    }

    #[test]
    fn screen_idle_timer_reports_unhandled_outside_ios() {
        #[cfg(not(target_os = "ios"))]
        {
            assert_eq!(set_screen_idle_timer_disabled(true), Ok(false));
            assert_eq!(set_screen_idle_timer_disabled(false), Ok(false));
        }
    }

    #[test]
    fn popover_center_anchor_uses_zero_size_center_and_clamps_invalid_bounds() {
        assert_eq!(
            popover_center_anchor(393.0, 852.0),
            (196.5, 426.0, 0.0, 0.0)
        );
        assert_eq!(popover_center_anchor(-10.0, f64::NAN), (0.0, 0.0, 0.0, 0.0));
    }
}
