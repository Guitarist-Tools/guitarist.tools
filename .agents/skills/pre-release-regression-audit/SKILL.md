---
name: pre-release-regression-audit
description: >-
  Runs a comprehensive pre-release regression audit across the entire
  guitarist.tools application covering user experience, accessibility (WCAG AA),
  design consistency across light and dark modes, functional bugs, security
  vulnerabilities (IPC, command execution, path traversal, XSS, secret
  handling), memory lifecycle regressions, and rendering or audio performance
  regressions. Use before cutting any new release, bumping version numbers, or
  pushing a release tag. Don't use for isolated single-file refactors or
  non-release documentation edits.
---

# Pre-Release Regression Audit (`guitarist.tools`)

Execute this full-application regression audit **before** running `release-changelog-extractor` or `npm run release`. Do not cut a release while any Blocker or High severity regression remains open.

## Step 1: Run Automated Pre-Flight Verification
1. Execute the automated pre-flight audit script from the repository root:
   ```bash
   node .agents/skills/pre-release-regression-audit/scripts/preflight-audit.mjs
   ```
2. Pass `--skip-build` only when re-checking static CSS/token hygiene after a targeted CSS edit; always run the full mode before sign-off.
3. Inspect `stdout` and `stderr` for:
   - Undefined CSS custom properties (`var(--...)` not defined anywhere in `src/styles/` or component CSS)
   - Security static hazards (unsafe DOM/code sinks in `src/`, `target="_blank"` anchors without `rel="noopener"`, shell invocation via `cmd`/`sh`/`bash` in `src-tauri/src/`, `shell=True` in `src-tauri/tracks-engine/app/`)
   - Cross-platform CI & line-ending guards (`.gitattributes` LF enforcement, zero CRLF Rust files, 3-OS CI matrix)
   - TypeScript (`npm run typecheck`), ESLint (`npm run lint`), Vitest (`npm test`), and production build (`npm run build`) failures
   - Rust formatting (`npm run rust:fmt:check`), pedantic Clippy (`npm run rust:clippy`), and unit tests (`npm run rust:test`)
   - Enforced bundle size budgets (`app-*.js <= 520 kB`, `main-*.js <= 120 kB`, `app-*.css <= 40 kB`, `main-*.css <= 80 kB`)
4. Run the comprehensive Playwright E2E, design-consistency, WCAG 2.1 AA, and performance/memory suite:
   ```bash
   npm run test:e2e
   ```
   Verify all routes (Landing + 9 app routes + all 9 Exercise drills + Tools tabs) pass in Dark and Light modes on desktop and mobile (`390x844`) with single-line `<select>` controls (including wrapped select containers), zero horizontal overflow, zero critical/serious axe-core WCAG AA violations, `CLS < 0.05`, and zero idle RAF loops or DOM leaks.

## Step 2: Load the Application Audit Matrix
1. Read `references/audit-matrix.md` to load the route list and the seven regression checklists:
   - User Experience & Flows
   - Accessibility (WCAG AA)
   - Visual Design Consistency (Light & Dark Modes)
   - Functional & Audio Correctness (Desktop & Web Parity)
   - Security (Tauri IPC, Command/Path Safety, XSS, Secrets & Sidecar Boundaries)
   - Memory & Lifecycle Regressions
   - Rendering & Audio Performance Regressions

## Step 3: Run Parallel Code-Level Regression Audits
1. Identify the commit range since the previous release tag (`git log <last-tag>..HEAD --stat`) so auditors prioritize recently touched modules while still checking cross-app invariants.
2. Dispatch focused `research` subagents (or conduct structured passes) for each pillar that intersects the release diff:
   - **UX & Accessibility:** Verify landmarks, single `<h1>`, heading order, ARIA labels/live regions, keyboard navigation (`Cmd/Ctrl+K`, Escape, focus traps), tap targets, and i18n overflow/parity across all 11 locales.
   - **Design Consistency:** Verify every modified CSS module uses valid semantic tokens (`src/styles/tokens/`), passes contrast in both Light and Dark modes, and avoids layout shifts (CLS) or horizontal overflow.
   - **Functional & Audio Parity:** Verify Desktop uses native Rust `cpal` capture everywhere (`CoreAudioEngine`, `PlayAlongAudioCapture`, `NativeLiveRig`) while Web retains working `getUserMedia` fallbacks; check error states and persistence.
   - **Security:** Audit all Tauri commands, subprocess invocations (`std::process::Command`, Python `subprocess`), URL/protocol allowlists, filesystem/archive path sanitization, DOM injection/XSS sinks, localhost sidecar boundaries, and API-key/privacy handling (never logging secrets or exposing dev-only hooks in production).
   - **Memory & Lifecycle:** Verify every `AudioContext`, `MediaStream`, `requestAnimationFrame`, `setInterval`, `ResizeObserver`, `URL.createObjectURL`, Tauri `listen()` unsubscriber, and Rust audio stream is deterministically released on unmount/stop/exit.
   - **Performance:** Verify zero idle RAF loops, virtualized rendering on large synced tabs, bounded IPC/worker payloads, and no synchronous main-thread stalls when opening panels or switching routes.

## Step 4: Run Live Browser Regression Sweep (Light & Dark Modes)
1. Start a local production preview server (`npx vite preview --port 5181 --strictPort --host 127.0.0.1`) as a background daemon.
2. Launch a `browser` subagent (`Model: "flash"`) against `http://127.0.0.1:5181` to walk through the landing page (`index.html`) and core app routes (`app.html#/`):
   - Today (`/`), Exercises (`/exercises`), Builder (`/workouts`), Tabs (`/tabs`), Statistics (`/statistics`), Rig Builder (`/rig-builder`), Songs (`/track-extraction`), Tools (`/tools`), Settings (`/settings`).
3. Verify in **both Dark Mode and Light Mode**:
   - Zero uncaught console errors or page exceptions
   - Zero horizontal page overflow (`scrollWidth <= clientWidth`)
   - Interactive controls respond cleanly (theme toggle, language switch, platform-appropriate Quick Jump shortcut (`⌘K` on macOS, `Ctrl+K` on Windows/Linux), settings toggles, tab/rig previews)
   - Capture screenshots of any changed or newly added UI surfaces.
4. Terminate the preview server daemon immediately after the browser sweep finishes.

## Step 5: Triage, Remediate, and Re-Verify
1. Classify every finding:
   - **Blocker / High:** Security vulnerabilities (injection, traversal, XSS, secret leaks), broken flows, crashes, audio dropouts, memory leaks, unreadable contrast, undefined tokens, failing tests/Clippy — **must fix before release**.
   - **Medium / Low:** Minor polish items — fix if low-risk or document explicitly for the user.
2. After fixing issues, re-run:
   - `npm run rust:fmt && npm run rust:check` (whenever Rust files changed)
   - `npm run typecheck && npm run lint && npm test && npm run build`
   - Targeted browser re-verification for any visual fixes.
3. Report a concise pass/fail audit summary by pillar (plus any fixed regressions) and proceed to `release-changelog-extractor` only when all Blocker and High findings are resolved.

## Error Handling
- **Preview port already in use:** Select another free local port (e.g., `5182`) and pass it to `npx vite preview --port 5182 --strictPort`.
- **Browser subagent blocked or unavailable:** Report the exact block, do not fabricate live UI pass results, and verify all static/unit/build checks before asking the user how to proceed.
- **Rust toolchain missing on host:** Note that `npm run rust:check` could not run locally and flag that CI verification is required before publishing binaries.
