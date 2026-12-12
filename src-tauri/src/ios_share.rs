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

/// Presents the native iOS Share Sheet (`UIActivityViewController`) for a local file.
/// On desktop platforms, reveals the exported file in Finder / File Explorer.
#[cfg(target_os = "ios")]
pub fn present_share_sheet(path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Err("Exported WAV file could not be found for sharing.".to_string());
    }
    let path_str = path.to_string_lossy().to_string();
    run_on_main_thread(move |mtm| present_activity_sheet_on_main(mtm, &path_str))
}

#[cfg(not(target_os = "ios"))]
pub fn present_share_sheet(path: &Path) -> Result<(), String> {
    crate::storage::reveal_path_in_os(path)
}

/// Presents the native iOS Files export sheet (`UIDocumentPickerViewController` in export-copy mode)
/// so users can save the WAV into iCloud Drive, On My iPhone, Downloads, or any provider.
/// On desktop platforms, reveals the exported file in Finder / File Explorer.
#[cfg(target_os = "ios")]
pub fn present_export_picker(path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Err("Exported WAV file could not be found.".to_string());
    }
    let path_str = path.to_string_lossy().to_string();
    run_on_main_thread(move |mtm| present_export_picker_on_main(mtm, &path_str))
}

#[cfg(not(target_os = "ios"))]
pub fn present_export_picker(path: &Path) -> Result<(), String> {
    crate::storage::reveal_path_in_os(path)
}

#[cfg(target_os = "ios")]
fn run_on_main_thread<F>(work: F) -> Result<(), String>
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
fn find_topmost_view_controller(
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

#[cfg(target_os = "ios")]
fn configure_sheet_presentation(
    mtm: objc2::MainThreadMarker,
    controller: &objc2_ui_kit::UIViewController,
    presenter: &objc2_ui_kit::UIViewController,
) {
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_ui_kit::{
        UIDevice, UIModalPresentationStyle, UIPopoverArrowDirection, UIUserInterfaceIdiom,
    };

    // On iPhone (including Plus/Pro Max in landscape where horizontalSizeClass is regular),
    // force a standard full-width sheet so UIKit never anchors a narrow popover to the right of
    // a center 1x1 sourceRect.
    if UIDevice::currentDevice(mtm).userInterfaceIdiom() == UIUserInterfaceIdiom::Phone {
        controller.setModalPresentationStyle(UIModalPresentationStyle::PageSheet);
        return;
    }

    if let Some(popover) = controller.popoverPresentationController()
        && let Some(view) = presenter.view()
    {
        let bounds = view.bounds();
        let anchor = CGRect::new(
            CGPoint::new(bounds.size.width * 0.5, bounds.size.height * 0.5),
            CGSize::new(1.0, 1.0),
        );
        popover.setSourceView(Some(&view));
        popover.setSourceRect(anchor);
        popover.setPermittedArrowDirections(UIPopoverArrowDirection::empty());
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
    configure_sheet_presentation(mtm, &controller, &presenter);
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
    configure_sheet_presentation(mtm, &picker, &presenter);
    presenter.presentViewController_animated_completion(&picker, true, None);
    Ok(())
}
