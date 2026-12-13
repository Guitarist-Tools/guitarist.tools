# Domain Specialist Audit & Fix Charters

Assign one specialist subagent per domain during Step 3 (Audit) and Step 4 (Remediation). Every domain audits **Web**, **Desktop Tauri**, and **Mobile (Tauri iOS/Android & Responsive Touch Portrait/Landscape)** surfaces.

## 1. User Experience & Behavioral Consistency
- **Navigation & Flow Integrity:** Verify every route, redirect, back button, breadcrumb, command palette (`Cmd/Ctrl+K`), deep link, and sidebar/bottom-nav entry works cleanly without dead ends or broken history.
- **Cross-View Consistency:** Check terminology, button hierarchy, loading skeletons, empty states, confirmation dialogs, toast/banner behavior, and dirty-state navigation guards across all pages.
- **Persistence & Sync:** Verify user preferences (theme, locale, instrument Guitar/Bass, Classic/Advanced practice profile, Left-handed mode, Desktop UI scale `75%–150%`, audio settings, workouts, tabs, recordings) persist across reloads and stay consistent between views.
- **Localization (11 Locales):** Check for hardcoded untranslated English strings, broken interpolation placeholders, clipped labels, or overflowing controls across `en`, `bg`, `de`, `es`, `fr`, `hi`, `ja`, `ko`, `pt`, `ru`, `zh`.

## 2. Visual Design, Responsive Layout & Mobile App
- **Design System & Token Hygiene:** Verify every CSS `var(--...)` resolves to a valid token in `src/styles/tokens/` or local CSS; eliminate hardcoded colors that break Light or Dark mode.
- **Light & Dark Mode Contrast & Visual Hierarchy:** Inspect borders, elevated surfaces, hover/active/disabled states, primary vs. secondary buttons, SVG icons, badges, and canvas/fretboard renderings in both themes.
- **Mobile App & Touch Ergonomics:** Audit portrait (`393x852`) and landscape (`852x393`) mobile layouts, safe-area inset handling (`env(safe-area-inset-*)`), minimum touch targets (`>= 44x44px` where feasible, no overlapping adjacent tap controls), compact headers, mobile recordings library, mobile rig jam recorder, and companion sync views.
- **Native Control Chrome Under `@media (pointer: coarse)`:** Explicitly audit every `<input type="range">`, `<select>`, `<input type="checkbox">`, and custom switch against `base.css`'s `min-block-size: var(--target-size)` (`44px` on touch). Verify range sliders keep a transparent `<input>` host box and paint track fills strictly on `::-webkit-slider-runnable-track` / `::-moz-range-track` (never painting `linear-gradient` or solid track fills onto the `<input>` host box, which inflates into a `44px` capsule on iOS/Android) with thumb `margin-block-start` centered cleanly under both `pointer: fine` and `pointer: coarse`.
- **Fixed Bottom-Nav Clearance & Scrollable Drawers:** Explicitly audit every `position: sticky` or anchored scrollable drawer, toolbar tray, dropdown, and bottom-of-page control against `nav[data-mobile-nav="true"]` (`z-index: var(--z-nav)`) on mobile portrait (`393x852`, both at `scrollY = 0` **with `GlobalRigBar` / top banners visible** and while scrolled) and landscape (`852x393`, safe-area bottom). Flag any `overflow-y: auto` + `overscroll-behavior: contain` panel relying on static `dvh`/`rem` `max-block-size` without `useViewportClearanceMaxHeight` + `var(--nav-mobile-height)`/`var(--safe-bottom)` fallback; verify scrolling to the bottom of every drawer/page leaves the last control completely above `nav[data-mobile-nav="true"]` and tappable (not occluded by the menu).
- **Overflow, Clipping & UI Scale:** Eliminate horizontal overflow (`scrollWidth > clientWidth`), overlapping docked panels/bars, clipped `<select>` or tab buttons, and broken layouts under Desktop UI scale presets (`80%`, `90%`, `100%`, `115%`, `125%`, `150%`) and `Left-handed` orientation.

## 3. Accessibility (WCAG 2.1 AA)
- **Document Structure & Landmarks:** Enforce single visible `<h1>` per view, monotonic heading hierarchy (`h1 -> h2 -> h3`), landmarks (`<nav>`, `<main>`, `<aside>`, skip link), and descriptive page/region labels.
- **Color Contrast:** Enforce `>= 4.5:1` for normal text and `>= 3:1` for large text, icons, focus rings, switch tracks, and interactive borders in both Light and Dark themes.
- **Keyboard & Focus Management:** Verify logical `Tab` order, visible `:focus-visible` rings, modal/drawer focus trapping and focus restoration on close, `Escape` dismissal, and arrow-key navigation in tabs/lists/menus.
- **Screen Reader Semantics & Motion:** Verify `aria-label` / `aria-labelledby` on icon-only buttons and custom controls, `aria-pressed` / `aria-checked` / `aria-expanded` / `aria-current` state accuracy, `aria-live` announcements for dynamic feedback, and `@media (prefers-reduced-motion: reduce)` compliance.

## 4. Functional, Audio, Logic & State Bugs
- **Core Workflows & Edge Cases:** Audit Exercises (all drills + telemetry + Guitar/Bass + Classic/Advanced + Left-handed), Active Sessions (timers, step transitions, wake lock, pause/resume), Routine Builder (CRUD, drag/reorder, validation), Tab Library & Editor (authoring, playback, loop, speed ramp, import/export), Statistics (heatmap, aggregations, empty states, drilldowns), Rig Builder (presets, pedalboard, audition, live rig, global rig bar), Songs Studio (stem mixer, loop regions, synced tabs, video recorder), Jam Studio, Scale Explorer, Chords, Tools (tuner, metronome), Recordings, and Settings.
- **Platform Parity (Web vs. Desktop vs. Mobile):** Audit `runtimeCapabilities.ts`, Tauri IPC command invocations, error handling when sidecars or native APIs fail, offline/network failure paths, and mobile native audio/recording/sync capabilities.
- **State Race Conditions:** Check stale closures, async effect races (missing abort/cancellation guards), invalid numeric inputs (`NaN`, negative BPM, zero duration), corrupt `localStorage`/JSON import recovery, and React ErrorBoundary recovery.

## 5. Performance & Rendering
- **Zero Idle Work:** Ensure zero active `requestAnimationFrame` loops, audio worklet polls, or high-frequency timers when playback, tuner, metronome, or drills are idle.
- **Render Efficiency & Virtualization:** Check for unnecessary full-tree re-renders, unstable memo dependencies, large DOM trees on long tab sheets or recording lists, layout thrashing (forced synchronous reflows), and high CLS (`>= 0.05`).
- **Bundle & Startup Budgets:** Keep heavy routes and locale dictionaries lazy-loaded and stay within enforced asset budgets in `preflight-audit.mjs`.
- **Audio & Real-Time Hot Paths:** Check for main-thread stalls, heavy synchronous JSON/canvas work during playback, and Rust audio-thread lock/allocation hazards.

## 6. Memory & Resource Lifecycle
- **Browser Resources:** Verify deterministic cleanup of every `AudioContext` (`.close()`), `MediaStream` track (`.stop()`), `requestAnimationFrame`, `setInterval`, `setTimeout`, `ResizeObserver`, `IntersectionObserver`, `MutationObserver`, `AbortController`, `EventListener`, `Worker`, and `URL.createObjectURL` (matching `URL.revokeObjectURL`).
- **Tauri & Rust Lifecycle:** Verify every Tauri `listen()` unsubscriber is awaited and invoked even if unmount occurs before registration resolves; verify Rust streams, background tasks, file handles, and sidecar processes clean up deterministically on stop/error/exit.
- **Bounded Caches & Buffers:** Flag unbounded arrays, history logs, audio peak caches, or listener maps that grow indefinitely across long sessions or repeated route navigation.
