# Guitarist Tools Pre-Release Audit Matrix

## Application Routes to Cover
1. **Landing Page** (`index.html`) — hero interactive mocks, light/dark toggle, mobile layout, lazy NAM audio preview, zero FOUC.
2. **Today** (`app.html#/`) — active routine card, streak/last-7-days KPIs, routine history, top Update Banner.
3. **Exercises** (`app.html#/exercises`) — Open Chords, Barre Chords, Strumming Patterns, Call & Response, Galloping, Legato, Bending, CAGED.
4. **Routine Builder** (`app.html#/workouts`) — drag/add/reorder blocks, BPM/duration editing, save & activate for Today.
5. **Active Session** (`app.html#/session/...`) — timer, block transitions, dirty navigation guard.
6. **Tabs Library & Editor** (`app.html#/tabs`) — Tab Player playback/loop/speed ramp, Tab Builder authoring, PDF import/export.
7. **Statistics** (`app.html#/statistics`) — practice heatmap, drill-down views, BPM progression sparklines, empty states.
8. **Rig Builder** (`app.html#/rig-builder`) — preset switching, pedalboard blocks, Audition Riff (WebAudio NAM), Play Live panel (Desktop).
9. **Songs Studio** (`app.html#/track-extraction`) — Web gate on browser; Stem Mixer, Synced Tabs virtualization, draggable loop regions, Video Recorder on Desktop.
10. **Tools** (`app.html#/tools`) — CAGED Fretboard Explorer, Metronome Deck, Chromatic Tuner (`useLivePitch`).
11. **Settings** (`app.html#/settings`) — Appearance (System/Dark/Light), Language (11 locales), App Updates toggle & Check Now, Gemini API Key, Guitar & Tuning (6/7/8 strings), Audio Interface & Storage (Desktop), JSON Backup Import/Export, Reset modals.

---

## Seven Regression Pillars

### 1. User Experience (UX)
- Every primary workflow completes without dead ends, hidden buttons, or overlapping panels (especially docked Video Recorder, side rails, and mobile sticky drawers/dropdowns above `nav[data-mobile-nav="true"]` when `GlobalRigBar` and page headers are visible at `scrollY = 0`).
- Dirty-state navigation guards prompt cleanly before discarding unsaved edits.
- Settings & preferences persist cleanly across reloads (`localStorage` + Desktop `practice.json`).
- All **11 locales** (`en`, `bg`, `de`, `es`, `fr`, `hi`, `ja`, `ko`, `pt`, `ru`, `zh`) have 100% key parity (`i18n.test.ts`), no clipped/wrapped dropdowns, and clean mobile layouts.

### 2. Accessibility (WCAG AA)
- Exactly one visible `<h1>` per view; no skipped heading levels (`h1 -> h2 -> h3`).
- Landmarks present (`<aside>`, `<nav aria-label>`, `<main id="main-content">`, skip link).
- Text and non-text UI contrast >= 4.5:1 (normal text) and >= 3:1 (controls, switch tracks/thumbs, focus rings) in **both Light and Dark modes**.
- Keyboard accessibility: `Tab` order logical, visible `:focus-visible` outlines, `Escape` closes modals/popovers, `Cmd/Ctrl+K` opens Command Palette.
- Live status changes (tuner, update banner, calibration, toasts) announce via `role="status"` / `aria-live="polite"` or `role="alert"`.
- Animations respect `@media (prefers-reduced-motion: reduce)`.

### 3. Visual Design Consistency
- All CSS `var(--...)` references resolve to real tokens in `src/styles/tokens/` or local component declarations (zero silent fallbacks to unstyled squares or inherited dark-on-dark ink).
- Primary buttons use `--btn-primary-bg` / `--btn-primary-text` / `--btn-primary-hover` consistently across both themes.
- Header dividers, card radii, monospace tabular readouts (`mono-tabular`), and spacing remain consistent across pages.
- Zero horizontal scroll (`document.documentElement.scrollWidth <= window.innerWidth`), minimal layout shift (CLS) on state changes, zero unnecessary empty spaces or double-stacked `--safe-top` / `--safe-bottom` gaps under simulated iOS/Android notch insets (portrait & landscape, at `scrollY = 0` and scrolled), and zero bottom controls occluded behind `nav[data-mobile-nav="true"]` (scroll every open mobile drawer/panel to its end and verify the last interactive control sits strictly above the fixed bottom nav and responds to hit-testing).

### 4. Functional & Audio Correctness
- **Desktop vs. Web capture parity:** Every live audio input feature uses native Rust `cpal` (`CoreAudioEngine`, `PlayAlongAudioCapture`, or `NativeLiveRig`) on Desktop and `getUserMedia` fallback on Web.
- Native streams honor the audio interface's HAL nominal sample rate (no system-wide re-clocking on macOS) and drop cleanly on stop/restart.
- Songs Video Recorder uses lossless Float32 PCM (`GTA2`), Hermite cubic resampling, PI clock-drift lock, primed start handshake, and post-bridge calibration.
- All unit and integration suites pass: Vitest, ESLint, TypeScript (`tsc --noEmit`), Vite build, `rustfmt`, `clippy --all-targets -- -D warnings`, Cargo tests.

### 5. Memory & Lifecycle Regressions
- Every `AudioContext` created for isolated preview/metering is `.close()`d on disposal.
- Every `MediaStream` track (camera/mic) is `.stop()`ped on disable/unmount.
- Every `requestAnimationFrame`, `setInterval`, `setTimeout`, `window`/`document` event listener, `ResizeObserver`, and Tauri `listen()` handle is cleaned up in `useEffect` teardowns.
- Every `URL.createObjectURL(...)` has a matching `URL.revokeObjectURL(...)`.
- Rust background threads/streams (`PlayAlongAudioCapture`, `VideoRecordingManager`, `TracksEngineManager`) stop cleanly on `RunEvent::Exit`.

### 6. Performance Regressions
- Zero idle `requestAnimationFrame` loops running when playback/tuner/drills are stopped.
- Synced Tab sheets with 14+ systems remain virtualized inside `[data-tab-scroll-viewport]` (bounded DOM node count).
- Main entry chunks (`dist/assets/app-*.js`, `dist/assets/main-*.js`) do not bloat unexpectedly; heavy views (`TabBuilder`, `RigBuilder`, `Songs`, `Statistics`, locale dictionaries) remain lazy-loaded.
- Opening Video Recorder or switching routes causes zero speaker playback dropouts or main-thread freezes.

### 7. Security (Tauri IPC, Web XSS, Command & Path Safety)
- **Command & Shell Injection (Rust / Python):** Never pass untrusted or remote input through `cmd /C`, `sh -c`, `bash -c`, or Python `shell=True`. Invoke binaries directly with argument arrays, validate inputs against strict allowlists, and apply `CREATE_NO_WINDOW` on Windows background commands.
- **URL & Protocol Allowlists:** Enforce exact HTTPS origin + strict path allowlists (rejecting `..`, sibling prefixes, control characters, and shell metacharacters) in both TypeScript and Rust (`open_release_url`); include `rel="noopener noreferrer"` on external `target="_blank"` links.
- **Path Traversal & Archive Extraction:** Reject `..`, null bytes, drive/absolute paths, and symlink escapes across ZIP/tar extraction (`uv_bootstrap.rs`, `runtime_pack.rs`), exported PDFs/videos (`lib.rs`, `recording.rs`), storage folder subpaths (`storage.rs`), and Python upload handlers (`tracks-engine`).
- **XSS & Unsafe DOM/Code Execution:** Avoid `dangerouslySetInnerHTML`, `eval`, `new Function`, `document.write`, and dynamic `innerHTML` with untrusted content (song titles, filenames, imported tabs/JSON/PDFs).
- **Sidecar & Production Boundaries:** Bind `tracks-engine` strictly to `127.0.0.1`, enforce upload size and extension limits, restrict dev/QA URL overrides (such as `?previewUpdate`) to dev/localhost only, and verify SHA-256 checksums for downloaded runtime packs/models.
- **Secrets & Privacy:** Store user API keys (e.g., `geminiApiKey`) strictly locally, never emit secrets to console/logs/analytics/error toasts, and avoid sending user practice data to third-party endpoints.
