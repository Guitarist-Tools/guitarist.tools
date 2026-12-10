//! Cross-platform GPUI library entrypoints for macOS, Windows, Linux, iOS, Android, and Web/WASM.

pub mod app;
pub mod audio_service;
pub mod components;
pub mod pages;
pub mod shell;
pub mod theme;

use std::borrow::Cow;

use gpui::{App, WindowOptions, prelude::*};
#[cfg(not(any(target_family = "wasm", target_os = "android")))]
use gpui::{Bounds, WindowBounds, px, size};
use guitarist_core::capabilities::PlatformKind;

use crate::app::GuitaristGpuiApp;
use crate::shell::Route;
use crate::theme::ThemeMode;

const INTER_FONT_BYTES: &[u8] = include_bytes!("../assets/fonts/Inter.ttf");
const JETBRAINS_MONO_FONT_BYTES: &[u8] = include_bytes!("../assets/fonts/JetBrainsMono.ttf");

/// Registers bundled `Inter` and `JetBrains Mono` fonts so desktop, mobile, and WebAssembly
/// all render identical Studio Precision typography without OS font lookup failures.
pub fn register_bundled_fonts(text_system: &gpui::TextSystem) {
    let _ = text_system.add_fonts(vec![
        Cow::Borrowed(INTER_FONT_BYTES),
        Cow::Borrowed(JETBRAINS_MONO_FONT_BYTES),
    ]);
}

/// Launches the windowed GPUI application on Desktop (macOS, Windows, Linux) and iOS.
#[cfg(not(any(target_family = "wasm", target_os = "android")))]
pub fn launch_native(
    route: Route,
    theme: ThemeMode,
    platform: PlatformKind,
    width: f32,
    height: f32,
) {
    gpui_platform::application()
        .with_quit_mode(gpui::QuitMode::LastWindowClosed)
        .run(move |cx: &mut App| {
            register_bundled_fonts(cx.text_system());
            let bounds = Bounds::centered(None, size(px(width), px(height)), cx);
            let opening = cx.open_window(
                WindowOptions {
                    window_bounds: Some(WindowBounds::Windowed(bounds)),
                    ..Default::default()
                },
                move |_, cx| cx.new(|_| GuitaristGpuiApp::new(route, theme, platform)),
            );
            cx.spawn(async move |cx| {
                if let Err(err) = opening.await {
                    eprintln!("Failed to open Guitarist Tools GPUI window: {err}");
                    cx.update(|cx| cx.quit());
                }
            })
            .detach();
        });
}

/// C-ABI iOS entrypoint invoked by the Swift/ObjC `AppDelegate` in `mobile/ios-gpui`.
#[cfg(target_os = "ios")]
#[unsafe(no_mangle)]
pub extern "C" fn guitarist_gpui_ios_main() {
    launch_native(
        Route::Today,
        ThemeMode::Dark,
        PlatformKind::MobileIos,
        390.0,
        844.0,
    );
}

/// WebAssembly entrypoint for the constrained `guitarist.tools` web application using
/// `gpui_platform::single_threaded_web()` (works on GitHub Pages without COOP/COEP headers).
#[cfg(all(target_family = "wasm", feature = "web"))]
#[wasm_bindgen::prelude::wasm_bindgen(start)]
pub fn run_web() {
    gpui_platform::web_init();
    let initial_route = read_web_initial_route();
    let platform = detect_web_or_android_platform();
    gpui_platform::single_threaded_web().run(move |cx: &mut App| {
        register_bundled_fonts(cx.text_system());
        let opening = cx.open_window(WindowOptions::default(), move |_, cx| {
            cx.new(|_| {
                let app = GuitaristGpuiApp::new(initial_route, ThemeMode::Dark, platform);
                install_web_audio_sink(app.audio.clone_snapshot_arc());
                app
            })
        });
        cx.spawn(async move |_| {
            if let Err(err) = opening.await {
                eprintln!("Failed to open Guitarist Tools GPUI web canvas: {err}");
            }
        })
        .detach();
    });
}

#[cfg(all(target_family = "wasm", feature = "web"))]
fn detect_web_or_android_platform() -> PlatformKind {
    if let Some(win) = web_sys::window()
        && js_sys::Reflect::has(
            &win,
            &wasm_bindgen::JsValue::from_str("__guitaristAndroidAudio"),
        )
        .unwrap_or(false)
    {
        return PlatformKind::MobileAndroid;
    }
    PlatformKind::WebWasm
}

#[cfg(all(target_family = "wasm", feature = "web"))]
fn read_web_initial_route() -> Route {
    let Some(win) = web_sys::window() else {
        return Route::Today;
    };
    let hash = win.location().hash().unwrap_or_default();
    let slug = hash.trim_start_matches('#').trim_start_matches('/');
    if slug.is_empty() {
        Route::Today
    } else {
        Route::from_slug(slug)
    }
}

#[cfg(all(target_family = "wasm", feature = "web"))]
static WEB_AUDIO_SINK: std::sync::OnceLock<
    std::sync::Arc<std::sync::Mutex<audio_service::LiveAudioSnapshot>>,
> = std::sync::OnceLock::new();

#[cfg(all(target_family = "wasm", feature = "web"))]
fn install_web_audio_sink(
    sink: std::sync::Arc<std::sync::Mutex<audio_service::LiveAudioSnapshot>>,
) {
    let _ = WEB_AUDIO_SINK.set(sink);
}

/// Receives live float32 microphone / USB interface PCM frames from `web-gpui/audio-bridge.js`
/// and runs real-time Rust YIN pitch detection on WebAssembly.
#[cfg(all(target_family = "wasm", feature = "web"))]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn push_web_audio_pcm(samples: &[f32], sample_rate: f32) -> Option<String> {
    if samples.is_empty() {
        return None;
    }
    let mut sum_sq = 0.0f32;
    let mut peak = 0.0f32;
    for &s in samples {
        sum_sq += s * s;
        peak = peak.max(s.abs());
    }
    let rms = (sum_sq / samples.len() as f32).sqrt();
    let pitch =
        guitarist_core::pitch::detect_pitch_yin(samples, f64::from(sample_rate), 0.003, 65.0);
    let note = pitch.as_ref().map(|p| p.note_name.clone());
    if let Some(sink) = WEB_AUDIO_SINK.get()
        && let Ok(mut guard) = sink.lock()
    {
        guard.running = true;
        guard.driver_backend = "Web Audio API".to_string();
        guard.sample_rate = sample_rate as u32;
        guard.rms = rms;
        guard.peak = peak;
        guard.pitch = pitch;
    }
    note
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::theme::ThemeTokens;
    use guitarist_core::capabilities::RuntimeCapabilities;

    #[test]
    fn route_slug_roundtrip_all_routes() {
        for route in Route::ALL_PRIMARY {
            assert_eq!(Route::from_slug(route.slug()), route);
        }
        assert_eq!(Route::from_slug(Route::Session.slug()), Route::Session);
    }

    #[test]
    fn theme_tokens_distinguish_dark_and_light() {
        let dark = ThemeTokens::dark();
        let light = ThemeTokens::light();
        assert_eq!(dark.mode, ThemeMode::Dark);
        assert_eq!(light.mode, ThemeMode::Light);
        assert_ne!(dark.surface_canvas, light.surface_canvas);
        assert_ne!(dark.text_primary, light.text_primary);
    }

    #[test]
    fn web_platform_enforces_constrained_capabilities() {
        let web = RuntimeCapabilities::for_platform(PlatformKind::WebWasm);
        assert!(!web.is_track_extraction_available);
        assert!(!web.is_live_rig_available);
        assert!(!web.is_native_audio);

        let ios = RuntimeCapabilities::for_platform(PlatformKind::MobileIos);
        assert!(!ios.is_track_extraction_available);
        assert!(ios.is_live_rig_available);
        assert!(ios.is_native_audio);
        assert_eq!(ios.default_buffer_frames, 128);

        let mac = RuntimeCapabilities::for_platform(PlatformKind::DesktopMac);
        assert!(mac.is_track_extraction_available);
        assert!(mac.is_live_rig_available);
        assert_eq!(mac.default_buffer_frames, 64);
    }

    #[test]
    fn audio_service_ingests_pcm_and_detects_a440() {
        let svc = audio_service::AudioService::new();
        let sr = 48_000.0f64;
        let samples: Vec<f32> = (0..2048)
            .map(|i| (2.0 * std::f64::consts::PI * 440.0 * f64::from(i) / sr).sin() as f32 * 0.5)
            .collect();
        svc.ingest_pcm_buffer(&samples, sr, 65.0);
        let snap = svc.snapshot();
        let pitch = snap.pitch.as_ref();
        assert!(pitch.is_some());
        if let Some(p) = pitch {
            assert_eq!(p.note_name, "A4");
            assert!((p.frequency - 440.0).abs() < 3.0);
        }
    }
}
