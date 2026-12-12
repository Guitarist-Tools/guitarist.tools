# Application View & State Inventory Template

Populate every section from source code inspection (`src/App.tsx`, `src/pages/`, `src/landing/`, `src/components/`, `src/audio/runtimeCapabilities.ts`, `src-tauri/`) and the output of `scripts/audit-inventory-check.mjs`.

## 1. Platform & Form-Factor Matrix

| Target | Simulation / Runtime | Viewports / Orientation | Key Conditional Capabilities |
| :--- | :--- | :--- | :--- |
| Web Desktop | Vite preview / Browser | `1280x820` | WebAudio, `getUserMedia`, Web Gates |
| Web Mobile | Touch Browser | `393x852` (portrait), `852x393` (landscape) | Touch UI, responsive nav, wake lock |
| Desktop Tauri | `installDesktopHarness` / native binary | `1280x820` | Native `cpal` audio, `tracks-engine`, MCP bridge, updater, storage |
| Mobile Tauri (iOS / Android) | `userAgent: 'iPhone'` (or Android) + `installDesktopHarness` / `src-tauri/gen/{apple,android}` | `393x852` (portrait), `852x393` (landscape) | `isMobileNativeApp`, safe-area insets, Mobile Recordings, Rig Jam Recorder, Companion Sync |

## 2. Global Cross-Cutting State Dimensions
- **Themes:** Dark, Light, System
- **Instrument Modes:** Guitar (`6/7/8` strings), Bass (`4/5/6` strings)
- **Practice Profiles:** Classic, Advanced
- **Orientation:** Right-handed, Left-handed (`LeftHandedSettingsCard`)
- **Desktop UI Scale:** Numeric zoom `75%–150%` (presets `80%`, `90%`, `100%`, `115%`, `125%`, `150%`, plus `Cmd/Ctrl+±/0` HUD)
- **Locales:** All 11 locales (`en`, `bg`, `de`, `es`, `fr`, `hi`, `ja`, `ko`, `pt`, `ru`, `zh`)
- **Global Overlays & Persistent Chrome:** Sidebar / Mobile Nav, Global Rig Bar, Update Banner, Command Palette (`Cmd/Ctrl+K`), Shortcut Help Modal, Dirty Navigation Guard Modal, Route Error Boundary

## 3. Exhaustive Route, Sub-View & State Catalog

For **every** entry surface (`index.html` Landing Page + every `<Route>` in `src/App.tsx`), fill one block:

### `<View Name>` (`<route>`)
- **Source Files:** `<page + primary component paths>`
- **Sub-Views / Tabs / Drills:** `<list every tab, sub-panel, exercise variant>`
- **Modals / Drawers / Popovers:** `<list all interactive overlays>`
- **Platform Differences (Web / Desktop / Mobile Native):** `<explicitly list differences>`
- **Interactive States:**
  - Empty / First-Run: `<how triggered & expected UI>`
  - Populated / Default: `<key controls & data>`
  - Active / Running (audio, timer, recording, playback): `<real-time UI & cleanup>`
  - Loading / Async / Offline: `<spinners, retries, fallbacks>`
  - Error / Validation / Corrupt Input: `<banners, recovery actions>`
  - Dirty / Unsaved Guard: `<navigation prompts>`
- **Existing E2E Specs:** `<matching e2e/*.spec.ts files or "NONE">`
- **Identified E2E / State Coverage Gaps:** `<specific uncovered views, mobile orientations, modes, or states>`
