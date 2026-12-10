# Pure-Rust GPUI Cross-Platform Architecture (`guitarist.tools`)

The `native-ui` branch implements the complete `guitarist.tools` studio application in pure Rust using **GPUI 0.3** (`gpui` + `gpui_platform`), preserving 100% visual, structural, and functional parity with the React web/Tauri application across **6 platforms**:

| Platform | Renderer & Runtime | Audio Engine | Installable Artifact |
| --- | --- | --- | --- |
| **macOS** (ARM64 / x64) | GPUI Metal (`gpui_platform_macos`) | Native `cpal` CoreAudio + `rig-core` NAM | `dist-gpui-desktop/Guitarist Tools.app` |
| **Windows** (x64) | GPUI DirectX/Vulkan (`gpui_platform_windows`) | Native `cpal` WASAPI/ASIO + `rig-core` NAM | `dist-gpui-desktop/guitarist-tools-gpui-windows/` |
| **Linux** (x64) | GPUI Vulkan/Wayland/X11 (`gpui_platform_linux`) | Native `cpal` ALSA/JACK + `rig-core` NAM | `dist-gpui-desktop/guitarist-tools-gpui-linux/` |
| **iOS** (ARM64) | GPUI Metal (`gpui_platform_ios`) | `AVAudioSessionModeMeasurement` USB CoreAudio + `rig-core` | `mobile/ios-gpui/GuitaristToolsGPUI.xcodeproj` |
| **Android** (ARM64) | GPUI WebGL2/WebGPU canvas hosted in offline Android shell | Native Rust JNI `crates/guitarist-android-audio` (`cpal/realtime` `AAudio` `LowLatency` + `rig-core`) | `mobile/android-gpui/app/build/outputs/apk/*/app-*.apk` |
| **Web** (WASM) | GPUI `single_threaded_web()` (`gpui_platform_web`) | Web Audio API `getUserMedia` → Rust YIN pitch (`push_web_audio_pcm`) | `dist-gpui-web/` (constrained web mode, no COOP/COEP needed) |

## Crate Layout

- `crates/guitarist-core`: Pure-Rust domain engine shared by all 6 platforms (11-locale i18n JSON synced from `src/i18n/locales/*.ts`, music theory & tunings, 5-shape CAGED & modal scale catalog, cumulative-mean-normalized YIN pitch detector, 9 guitar + 2 bass exercises, routine builder, multi-measure tablature model, NAM rig presets, multi-track song stems, statistics & mastery engine, persistent store, and capability gates).
- `crates/guitarist-gpui`: Pure-Rust GPUI UI implementing all 11 screens (`Today`, `Exercises`, `Builder`, `Tabs`, `Statistics`, `Scale Explorer`, `Rig Builder`, `Songs`, `Tools`, `Settings`, `Session`), Studio Precision Light & Dark themes, bundled OFL 1.1 `Inter` + `JetBrains Mono` fonts, responsive mobile shell (`< 860px`), command palette (`⌘K`), shortcuts sheet (`?`), and live audio service.
- `crates/guitarist-android-audio`: Native Android JNI library (`libguitarist_android_audio.so`) binding `cpal/realtime` `AAudio` `LowLatency`, USB amp modeler/interface enumeration, and real-time YIN note recognition to `mobile/android-gpui`.

## Local Build & Verification Commands

```bash
# Desktop development & installable packaging
npm run gpui:dev
npm run gpui:package

# Constrained WebAssembly app (dist-gpui-web/)
npm run gpui:web:build

# iOS native staticlib + Xcode project
cargo build --release --manifest-path crates/guitarist-gpui/Cargo.toml --no-default-features --target aarch64-apple-ios --lib
xcodegen generate --spec mobile/ios-gpui/project.yml --project mobile/ios-gpui

# Android installable APK (AAudio LowLatency + GPUI)
npm run gpui:android:build
```
