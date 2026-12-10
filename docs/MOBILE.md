# Mobile Apps (iOS & Android) — Low-Latency Instrument Audio

`guitarist.tools` ships native **iOS** and **Android** applications powered by Tauri 2 + Rust (`rig-core` + `CoreAudioEngine`) so guitarists and bassists can plug in a USB-C / Lightning amp modeler or audio interface (Fractal AM4/FM3/FM9, Line 6 Helix/HX Stomp, Quad Cortex, Focusrite Scarlett, IK Multimedia iRig, Apogee Jam, Boss Katana, TONEX, etc.) and play with ultra-low latency and real-time note recognition.

## Low-Latency Audio Architecture

- **iOS (`CoreAudio (iOS)`)**:
  - Configures `AVAudioSession` in `AVAudioSessionCategoryPlayAndRecord` + `AVAudioSessionModeMeasurement`, bypassing iOS voice AGC, echo cancellation, and high-pass filtering so guitar/bass transients and fundamental frequencies stay clean.
  - Requests 48 kHz sample rate and 64–128 frame I/O buffer duration (~1.33–2.67 ms per buffer).
  - Enumerates connected hardware via `AVAudioSession.availableInputs()` and automatically prioritizes `AVAudioSessionPortUSBAudio` interfaces and amp modelers over the built-in microphone.
  - Reports real hardware latency (`inputLatency`, `outputLatency`, `IOBufferDuration`) to the Studio Precision latency HUD and rhythm sync calibration.
- **Android (`AAudio`)**:
  - Uses `cpal` 0.18 with the `realtime` feature enabled, requesting `AAUDIO_PERFORMANCE_MODE_LOW_LATENCY` on Android 8.0+ (API 26+).
  - Sets `AudioManager.MODE_NORMAL` in `MainActivity` to bypass voice processing and requests `RECORD_AUDIO` permission at launch.
  - Declares `android.hardware.audio.low_latency`, `android.hardware.audio.pro`, and `android.hardware.usb.host` features in `AndroidManifest.xml`, prioritizing USB-C class-compliant audio interfaces (`InterfaceType::Usb`).

## Building Installable Packages

### iOS (`.app` / `.ipa`) — Deploying to Your iPhone via Xcode
Prerequisites: macOS with Xcode (`sudo xcodebuild -runFirstLaunch`), Rust `aarch64-apple-ios` target, and Node.js.

**Option A — Open Directly in Xcode (Simplest):**
1. Open `src-tauri/gen/apple/guitarist-tools-desktop.xcodeproj` in Xcode.
2. Select the **guitarist-tools-desktop_iOS** target → **Signing & Capabilities** → choose your **Apple Development Team** (a personal Apple ID works).
3. Plug in your iPhone via USB-C / Lightning, select it as the run destination, and click **▶ Run** (`⌘R`). Xcode automatically builds the web bundle and Rust iOS audio engine (`libapp.a`) and installs the app directly onto your iPhone.

**Option B — Launch via Tauri CLI:**
```bash
npm run tauri:ios:dev -- --open
# Or release build:
npm run tauri:ios:build
```

## Two-Way Computer ↔ iPhone Pairing & Sync
1. Connect your computer (Mac/Windows/Linux) and iPhone to the same local Wi-Fi network.
2. On your **Computer**, open **Settings → Pair & Sync with Computer** and click **Start Pairing Server** to display your LAN address, 6-digit PIN, and QR code.
3. On your **iPhone**, open **Settings → Pair & Sync with Computer** (or **Studio → Songs → Pair & Sync Songs**), enter the computer's Wi-Fi address and 6-digit PIN, and tap **Pair with Computer**.
4. Tap **Sync Progress & Stats** at any time for conflict-free two-way merging of all statistics, practice logs, routines, tabs, chord sequences, and rigs, or download extracted multi-stem songs directly onto your iPhone for offline playback in **Song Studio**.

### Android (`.apk` / `.aab`)
Prerequisites: Android SDK (API 35), Android NDK, and Java 21.

```bash
npm run tauri:android:build -- --apk --target aarch64
# Play Store bundle:
npm run tauri:android:build -- --aab
```

Install the generated APK via `adb install src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk` (or the arm64 APK).
