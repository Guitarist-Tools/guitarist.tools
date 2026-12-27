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

**Option C — Archive & Upload to TestFlight (Paid Apple Developer Program):**
Once your Apple Developer Team is active and the app record (`tools.guitarist.studio`) exists in App Store Connect:
```bash
# Archive and upload directly to TestFlight (uses your Xcode signed-in Apple Account):
npm run tauri:ios:testflight -- --team-id <YOUR_TEAM_ID>

# Or build the signed .xcarchive and open it in Xcode Organizer to distribute manually:
npm run tauri:ios:testflight -- --team-id <YOUR_TEAM_ID> --archive-only --open

# Verify the Release archive locally without Apple signing:
npm run tauri:ios:testflight -- --unsigned
```
The script validates that the 1024×1024 App Store icon is opaque, checks `ITSAppUsesNonExemptEncryption` and `PrivacyInfo.xcprivacy`, syncs the version from `package.json`, and assigns a strictly increasing UTC build number (`--build-number` overrides). For CI/headless uploads, set `APPLE_API_KEY`, `APPLE_API_ISSUER`, and `APPLE_API_KEY_PATH`.

**Automated GitHub Actions TestFlight Upload (`.github/workflows/mobile-release.yml`):**
Release tags (`v*.*.*`) and manual workflow dispatches with `upload_testflight=true` automatically build and upload to TestFlight once these repository secrets are configured under **Settings → Secrets and variables → Actions**:
- `APPLE_TEAM_ID`: Your 10-character Apple Developer Team ID.
- `APPLE_API_KEY`: App Store Connect API Key ID (create an **Admin** or **App Manager** key with Cloud Managed Distribution access under **App Store Connect → Users and Access → Integrations → App Store Connect API**).
- `APPLE_API_ISSUER`: App Store Connect API Issuer ID (UUID).
- `APPLE_API_KEY_P8`: Raw PEM contents (or base64) of the downloaded `AuthKey_<ID>.p8` file.
- *(Optional)* `APPLE_IOS_SIGNING_CERTIFICATE_P12` and `APPLE_IOS_SIGNING_CERTIFICATE_PASSWORD`: Base64-encoded `.p12` distribution/development certificate and password if you prefer keychain-imported signing instead of cloud-managed signing.

## Pair & Sync with a computer
1. Connect the computer and phone or iPad to the same Wi-Fi network.
2. On the computer, open **Settings → Sync** and select **Start pairing**.
3. On the phone or iPad, open **Settings → Sync**. Scan the QR code or enter the computer address and six-digit PIN, then select **Pair with computer**.
4. Tap **Sync now** to merge statistics, practice logs, routines, tabs, chord sequences, rigs and saved tuning presets. Download songs separately for offline playback.

**Sync instrument preferences** is off by default. Enable it on both devices to share the instrument, Classic/Advanced mode, tuning, fret count and handedness. The first sync uses the computer’s setup. Later syncs combine edits from either device. If both changed the same setting, the computer wins. Appearance and audio settings stay local.

Saved tuning presets sync even when this option is off. If the combined library would exceed 100 presets, both devices keep their own lists.

### Android (`.apk` / `.aab`)
Prerequisites: Android SDK (API 35), Android NDK, and Java 21.

```bash
npm run tauri:android:build -- --apk --target aarch64
# Play Store bundle:
npm run tauri:android:build -- --aab
```

Install the generated APK via `adb install src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk` (or the arm64 APK).
