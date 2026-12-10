//! Desktop binary entrypoint for `guitarist-gpui` with 2x Retina headless screenshot verification.

use std::path::PathBuf;

use guitarist_core::capabilities::PlatformKind;
use guitarist_gpui::shell::Route;
use guitarist_gpui::theme::ThemeMode;

struct CliOptions {
    route: Route,
    theme: ThemeMode,
    platform: PlatformKind,
    screenshot: Option<PathBuf>,
    run_parity: Option<PathBuf>,
    run_suite: Option<(String, PathBuf)>,
    width: f32,
    height: f32,
    jam_ready: bool,
    open_first_tab: bool,
    open_first_song: bool,
}

fn parse_cli() -> CliOptions {
    let mut opts = CliOptions {
        route: Route::Today,
        theme: ThemeMode::Dark,
        platform: PlatformKind::current(),
        screenshot: None,
        run_parity: None,
        run_suite: None,
        width: 1280.0,
        height: 860.0,
        jam_ready: false,
        open_first_tab: false,
        open_first_song: false,
    };
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--view" => {
                if let Some(v) = args.next() {
                    opts.route = Route::from_slug(&v);
                }
            }
            "--theme" => {
                if let Some(t) = args.next() {
                    opts.theme = if t == "light" {
                        ThemeMode::Light
                    } else {
                        ThemeMode::Dark
                    };
                }
            }
            "--platform" => {
                if let Some(p) = args.next() {
                    opts.platform = match p.as_str() {
                        "web" => PlatformKind::WebWasm,
                        "ios" | "mobile" => PlatformKind::MobileIos,
                        "android" => PlatformKind::MobileAndroid,
                        "windows" => PlatformKind::DesktopWindows,
                        "linux" => PlatformKind::DesktopLinux,
                        _ => PlatformKind::DesktopMac,
                    };
                }
            }
            "--screenshot" => {
                opts.screenshot = args.next().map(PathBuf::from);
            }
            "--run-parity" => {
                opts.run_parity = args.next().map(PathBuf::from);
            }
            "--run-suite" => {
                if let (Some(name), Some(dir)) = (args.next(), args.next()) {
                    opts.run_suite = Some((name, PathBuf::from(dir)));
                }
            }
            "--width" => {
                if let Some(w) = args.next().and_then(|s| s.parse::<f32>().ok()) {
                    opts.width = w.clamp(320.0, 2560.0);
                }
            }
            "--height" => {
                if let Some(h) = args.next().and_then(|s| s.parse::<f32>().ok()) {
                    opts.height = h.clamp(500.0, 2200.0);
                }
            }
            "--jam-ready" => {
                opts.jam_ready = true;
            }
            "--open-tab" => {
                opts.open_first_tab = true;
            }
            "--open-song" => {
                opts.open_first_song = true;
            }
            _ => {}
        }
    }
    opts
}

#[cfg(all(
    feature = "desktop-headless",
    not(any(target_family = "wasm", target_os = "ios", target_os = "android"))
))]
fn run_headless_screenshot(opts: &CliOptions, out_path: &PathBuf) -> Result<(), String> {
    use std::sync::Arc;

    use gpui::{HeadlessAppContext, prelude::*, px, size};
    use guitarist_gpui::app::GuitaristGpuiApp;

    let text_system = gpui_platform::current_platform(true).text_system();
    let mut cx = HeadlessAppContext::with_platform(
        text_system,
        Arc::new(()),
        gpui_platform::current_headless_renderer,
    );
    cx.update(|cx| {
        guitarist_gpui::register_bundled_fonts(cx.text_system());
    });
    let win_size = size(px(opts.width), px(opts.height));
    let route = opts.route;
    let theme = opts.theme;
    let platform = opts.platform;
    let jam_ready = opts.jam_ready;
    let open_first_tab = opts.open_first_tab;
    let open_first_song = opts.open_first_song;
    let win = cx
        .open_window(win_size, move |_, cx| {
            cx.new(|cx| {
                let mut app = GuitaristGpuiApp::new(route, theme, platform, cx);
                if jam_ready {
                    app.jam_status.python_ready = true;
                    app.jam_status.model_installed = true;
                    app.jam_status.model_bytes = 3_400_000_000;
                    app.jam_status.worker_warm = true;
                }
                if open_first_tab && let Some(first) = app.store.tabs.first().cloned() {
                    let first_note = first
                        .measures
                        .iter()
                        .position(|m| m.beats.iter().any(|b| !b.notes.is_empty()))
                        .unwrap_or(0);
                    app.active_tab_id = Some(first.id);
                    app.tab_cursor_measure = first_note;
                    app.tab_page_start = (first_note / guitarist_gpui::app::TAB_BARS_PER_PAGE)
                        * guitarist_gpui::app::TAB_BARS_PER_PAGE;
                }
                if open_first_song {
                    app.songs_mixer_open = true;
                }
                app
            })
        })
        .map_err(|e| format!("Failed to open headless GPUI window: {e}"))?;

    cx.simulate_window_scale_factor_change(win.into(), 2.0);
    let _ = cx.update_window(win.into(), |_, window, _| {
        window.refresh();
    });
    cx.run_until_parked();

    let img = cx
        .capture_screenshot(win.into())
        .map_err(|e| format!("Headless screenshot capture failed: {e}"))?;
    img.save(out_path)
        .map_err(|e| format!("Failed saving {}: {e}", out_path.display()))
}

fn main() -> Result<(), String> {
    let opts = parse_cli();

    #[cfg(all(
        feature = "desktop-headless",
        not(any(target_family = "wasm", target_os = "ios", target_os = "android"))
    ))]
    if let Some((ref name, ref dir)) = opts.run_suite {
        return guitarist_gpui::parity_runner::run_named_suite(name, dir);
    }

    #[cfg(all(
        feature = "desktop-headless",
        not(any(target_family = "wasm", target_os = "ios", target_os = "android"))
    ))]
    if let Some(ref dir) = opts.run_parity {
        return guitarist_gpui::parity_runner::run_parity_suite(dir);
    }

    #[cfg(all(
        feature = "desktop-headless",
        not(any(target_family = "wasm", target_os = "ios", target_os = "android"))
    ))]
    if let Some(ref path) = opts.screenshot {
        return run_headless_screenshot(&opts, path);
    }

    #[cfg(not(any(target_family = "wasm", target_os = "android")))]
    {
        guitarist_gpui::launch_native(
            opts.route,
            opts.theme,
            opts.platform,
            opts.width,
            opts.height,
        );
    }

    Ok(())
}
