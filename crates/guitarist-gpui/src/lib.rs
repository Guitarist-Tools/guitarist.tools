//! Cross-platform GPUI library entrypoints for macOS, Windows, Linux, iOS, Android, and Web/WASM.

pub mod app;
pub mod audio_service;
pub mod components;
pub mod desktop_data;
pub mod pages;
#[cfg(all(
    feature = "desktop-headless",
    not(any(target_family = "wasm", target_os = "ios", target_os = "android"))
))]
pub mod parity_runner;
pub mod playback_engine;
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
                move |_, cx| cx.new(|cx| GuitaristGpuiApp::new(route, theme, platform, cx)),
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
            cx.new(|cx| {
                let app = GuitaristGpuiApp::new(initial_route, ThemeMode::Dark, platform, cx);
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

    #[test]
    fn karplus_strong_and_audition_events_synthesize_audible_bounded_guitar() {
        let sr = 48_000.0f32;
        let chord_events = playback_engine::build_audition_chord_events(sr);
        let riff_events = playback_engine::build_audition_riff_events(sr);
        assert_eq!(chord_events.len(), 6);
        assert!(riff_events.len() > 15);

        let mut voice = playback_engine::KarplusVoice::new_inactive();
        voice.pluck(playback_engine::midi_to_hz(40), sr, 0.9, false);
        let mut peak = 0.0f32;
        for _ in 0..4800 {
            let s = voice.next_sample();
            assert!(s.is_finite());
            peak = peak.max(s.abs());
        }
        assert!(peak > 0.05 && peak <= 1.2, "unexpected peak {peak}");
    }

    #[test]
    fn tab_playback_events_preserve_measure_and_beat_progression() {
        let doc = guitarist_core::tabs::default_tab_documents().remove(0);
        let events = playback_engine::build_tab_events(&doc, 0, 0, 48_000.0);
        assert!(!events.is_empty());
        assert!(events.iter().any(|e| e.measure_idx == 0));
        assert!(
            events
                .iter()
                .any(|e| e.measure_idx == doc.measures.len() - 1)
        );
    }

    #[test]
    fn lossless_tab_library_save_and_reload_roundtrip() {
        let tmp_dir = std::env::temp_dir().join("guitarist-gpui-tab-roundtrip-test");
        let _ = std::fs::create_dir_all(&tmp_dir);
        let initial_json = serde_json::json!({
            "version": 2,
            "folders": [
                { "id": "folder-songs", "name": "Songs", "parentId": null }
            ],
            "tabs": [
                {
                    "id": "untouched-tab",
                    "title": "Supersonic",
                    "artist": "Oasis",
                    "folderId": "folder-songs",
                    "bpm": 104,
                    "customMetadata": "must-survive-roundtrip",
                    "bars": [{
                        "barNumber": 1,
                        "beats": 4,
                        "bpm": 104,
                        "columns": [{
                            "id": "b0-s0",
                            "barIndex": 0,
                            "stepInBar": 0,
                            "isPalmMuted": false,
                            "notes": [{ "stringIndex": 4, "fret": 4, "midiNote": 49, "durationSteps": 2 }]
                        }]
                    }]
                }
            ]
        });
        let lib_path = tmp_dir.join("tab-library.json");
        std::fs::write(&lib_path, initial_json.to_string()).expect("write seed tab-library.json");

        let mut store = guitarist_core::storage::PracticeStore::default();
        let mut persist = desktop_data::DesktopPersistenceState {
            data_dir: Some(tmp_dir.clone()),
            ..desktop_data::DesktopPersistenceState::default()
        };
        desktop_data::load_tab_library_into_store(&tmp_dir, &mut store, &mut persist);
        assert_eq!(store.tabs.len(), 1);
        assert_eq!(store.tabs[0].title, "Supersonic");

        // Add a brand new tab and save atomically — untouched tab must keep customMetadata!
        let mut new_tab = guitarist_core::tabs::default_tab_documents().remove(0);
        new_tab.id = "new-gpui-tab".to_string();
        new_tab.folder_id = String::new();
        store.tabs.push(new_tab);
        persist.dirty_tab_ids.insert("new-gpui-tab".to_string());

        desktop_data::save_tab_library_atomic(&store.tab_folders, &store.tabs, &mut persist)
            .expect("atomic save succeeds");

        let reloaded_raw = std::fs::read_to_string(&lib_path).expect("read saved json");
        let reloaded_val: serde_json::Value =
            serde_json::from_str(&reloaded_raw).expect("valid json");
        let tabs_arr = reloaded_val["tabs"].as_array().expect("tabs array");
        assert_eq!(tabs_arr.len(), 2);
        assert_eq!(
            tabs_arr[0]["customMetadata"].as_str(),
            Some("must-survive-roundtrip")
        );
        assert!(tabs_arr[1]["folderId"].is_null());
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[cfg(all(
        feature = "desktop-headless",
        not(any(target_family = "wasm", target_os = "ios", target_os = "android"))
    ))]
    #[test]
    fn desktop_data_hydrates_real_local_library_if_present() {
        let Some(dir) = desktop_data::resolve_desktop_data_dir() else {
            return;
        };
        let songs = desktop_data::load_songs_from_sqlite(&dir);
        if dir.join("tracks").join("jobs.sqlite3").exists() {
            assert!(!songs.is_empty(), "expected songs loaded from jobs.sqlite3");
            assert!(
                songs
                    .iter()
                    .any(|s| s.stems.iter().any(|st| st.file_path.is_some())),
                "expected at least one song with real WAV/MP3 stem paths on disk"
            );
        }
    }
}
