---
name: periodic-app-audit-fix-release
description: >-
  Orchestrates an exhaustive periodic audit, remediation, regression-testing,
  code-and-UI review, pull request reporting with before/after screenshots, and
  patch-release pipeline across the guitarist.tools web, desktop, and mobile
  applications. Enumerates every view and state, dispatches domain-expert
  subagents to fix UX, visual design, accessibility, performance, memory, and
  functional or visual logic flaws of all severities, enforces unit regression
  and Playwright E2E coverage (including mobile portrait/landscape and desktop
  harness flows), loops fixes through code and live browser reviewers, opens a
  PR with an exhaustive bug-fix report and before/after visual screenshots,
  merges on green CI, and cuts a patch release. Use when running a full periodic
  quality sweep or autonomous audit-to-patch-release cycle. Do not use for
  single feature builds, read-only audits without fixes, or docs-only edits.
---

# Periodic App Audit, Fix & Patch Release (`guitarist.tools`)

Execute this multi-agent pipeline to exhaustively audit the **web**, **desktop (Tauri)**, and **mobile (Tauri iOS/Android & responsive touch)** surfaces of `guitarist.tools`, fix **every flaw discovered regardless of severity**, back every fix with regression and E2E tests, capture **before and after screenshots** for every visual bug, validate every fix through code and live interactive UI reviews, publish an exhaustive report inside a Pull Request description, merge on green CI, and cut a patch release.

## Step 1: Confirm Clean Baseline on `main`, Branch, and Static Inventory

1. **Always audit `main`:** Never run the audit on a feature, benchmark, or stale branch. If `HEAD` is not on `main` or `git status --short` has unrelated dirty files, stop and confirm with the user before discarding/stashing or switching branches. Once confirmed clean, check out and fast-forward `main` to `origin/main`:
   ```bash
   git checkout main && git fetch origin main && git pull --ff-only origin main
   ```
2. Create an audit PR branch directly from the synced `main` (e.g., `git checkout -b audit/periodic-YYYY-MM-DD main`).
3. Run the deterministic inventory script to collect ground-truth routes, pages, locales, mobile/desktop targets, and existing E2E specs:
   ```bash
   node .agents/skills/periodic-app-audit-fix-release/scripts/audit-inventory-check.mjs
   ```
4. Run baseline automated checks before dispatching auditors:
   - `node .agents/skills/pre-release-regression-audit/scripts/preflight-audit.mjs`
   - `npm run test:e2e`

## Step 2: Enumerate All Application Views and States

1. Read `assets/view-state-inventory-template.md` to obtain the required inventory contract.
2. Launch a `research` subagent (`Role: "View & State Enumerator"`, `Model: "pro"` or `"inherit"` when already on Gemini 4 Neon High) with the Step 1 inventory output and template.
3. Instruct the enumerator to inspect `src/App.tsx`, `src/pages/`, `src/landing/`, `src/components/`, `src/audio/runtimeCapabilities.ts`, `src/recordings/`, `src/sync/`, and `src-tauri/` to produce an exhaustive map of:
   - Every route, tab, sub-view, exercise drill, modal, drawer, popover, command palette, and error boundary.
   - Every platform & form-factor surface: **Web Desktop**, **Web Mobile (portrait & landscape)**, **Desktop Tauri** (`desktop-harness` IPC flows), and **Mobile Tauri (iOS/Android `isMobileNativeApp`, touch controls, safe-area insets, portrait/landscape, mobile recordings, mobile rig jam recorder, companion sync)**.
   - Every cross-cutting state dimension: Dark/Light theme, Guitar (`6/7/8` strings) / Bass (`4/5/6` strings) instrument mode, `Classic`/`Advanced` practice profile, `Left-handed` mode, Desktop UI scale (`75%–150%` zoom presets `80%/90%/100%/115%/125%/150%` + `Cmd/Ctrl+±/0`), 11 locales, empty/populated/loading/active/error/offline/dirty states.
   - Current E2E coverage gaps where a view or state lacks Playwright assertions.
4. Save the completed inventory to `<artifactDir>/scratch/view-state-inventory.md` (never commit scratch files to `main`).

## Step 3: Dispatch Parallel Domain-Expert Auditors and Capture Before Screenshots

1. Read `references/domain-specialists.md` and `assets/audit-finding-schema.md`.
2. Start a local production preview server daemon (`npx vite preview --port 5181 --strictPort --host 127.0.0.1`) after ensuring `npm run build` is current.
3. Launch parallel domain-expert subagents covering all six specialist pillars, handing each the Step 2 view/state inventory and finding schema:
   - **UX & Behavioral Consistency Auditor** (`research`, `Model: "pro"`)
   - **Visual Design, Responsive & Mobile App Auditor** (`research`, `Model: "pro"`)
   - **Accessibility (WCAG 2.1 AA) Auditor** (`research`, `Model: "pro"`)
   - **Functional, Audio, Logic & State Bug Auditor** (`research`, `Model: "pro"`)
   - **Performance & Rendering Auditor** (`research`, `Model: "pro"`)
   - **Memory & Lifecycle Auditor** (`research`, `Model: "pro"`)
4. In parallel, launch live `browser` subagents (`Model: "flash"`) against `http://127.0.0.1:5181/` (`index.html`) and `http://127.0.0.1:5181/app.html#/<route>` to interactively probe Desktop (`1280x820`, Dark & Light) and Mobile (`393x852` portrait & `852x393` landscape, explicitly enabling touch / `@media (pointer: coarse)` device emulation via `emulate` in addition to viewport resizing, injecting simulated iOS Dynamic Island / Android cutout safe-area insets via `--android-safe-top: 59px; --android-safe-bottom: 34px` in portrait and `--android-safe-top: 24px; --android-safe-left: 59px; --android-safe-right: 59px; --android-safe-bottom: 21px` in landscape, and scrolling through every below-the-fold section and interactive form control — sliders, selects, switches, sheets, editor forms — explicitly inspecting input/label/button grid alignment, column edge consistency, unnecessary vertical/horizontal empty spaces, double-stacked safe-area gaps at `scrollY = 0`, oversized `min-block-size` voids, and trailing dead space rather than inspecting only above-the-fold headers/footers).
5. Consolidate all findings into `<artifactDir>/scratch/audit-findings.md`, deduplicating overlaps and assigning stable IDs (`AUD-001`, `AUD-002`, ...) plus non-overlapping file ownership batches.
6. Include **every confirmed flaw regardless of severity** (`Blocker`, `High`, `Medium`, `Low`).
7. **Capture Before Screenshots:** Before editing code for any visual, layout, theme, responsive, or mobile UI defect, capture a clean PNG screenshot reproducing the defect (via Playwright script or live browser) into `<artifactDir>/screenshots/AUD-XXX-before.png`.

## Step 4 & Step 5: Per-Batch Remediation, Regression Testing, and Dual Review Loop

1. Read `references/review-and-verification-protocol.md` before starting remediation.
2. Group confirmed findings into clean, independently revertible atomic batches by domain or subsystem with strictly disjoint file ownership.
3. **Pipeline one batch at a time** sequentially through Remediation -> Commit -> Dual Review (so builds in `dist/`, Playwright's preview server, and atomic commits never collide; if parallelizing batches, each batch must run in an isolated git worktree with a distinct `PLAYWRIGHT_PORT`):
   1. **Remediate & Add Tests:** Dispatch a domain-expert fixing subagent (`self`, `Model: "pro"` or `"inherit"`) with the batch's `AUD-*` findings and these mandatory rules:
      - Apply `clean-code` and `AGENTS.md` standards (Rust Edition 2024 defensive Clippy rules, `CREATE_NO_WINDOW`, TypeScript strictness, token-backed CSS).
      - Add a **unit or integration regression test** (Vitest or Cargo test) reproducing and guarding against every fixed logic, state, audio, memory, or utility bug.
      - Add or extend **Playwright E2E tests** in `e2e/` verifying rendering, interactive behavior, visual/layout geometry, and zero console/page errors across affected desktop, **mobile portrait/landscape (`hasTouch: true`)**, **mobile native (`userAgent: 'iPhone'` + `installDesktopHarness`)**, and **desktop Tauri (`installDesktopHarness`)** states.
      - Run targeted verification for all modified layers:
        - Frontend/scripts: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and targeted `npx playwright test`
        - Tauri Rust (`src-tauri/`): `npm run rust:fmt && npm run rust:check`
        - Standalone Rust crates (`crates/rig-core`, `crates/rig-session`, `crates/rig`): `node scripts/run-cargo.mjs fmt --manifest-path crates/<crate>/Cargo.toml --check`, `clippy --all-targets -- -D warnings`, and `test`
        - Python sidecars: `pytest -q` in `src-tauri/tracks-engine/`, and `PYTHONPATH=. pytest -q` in `src-tauri/jam-engine/`
   2. **Capture After Screenshots:** After rebuilding (`npm run build`), capture matching post-fix PNG screenshots at the exact same viewport, theme, and state into `<artifactDir>/screenshots/AUD-XXX-after.png` for every visual bug in the batch.
   3. **Desktop Binary & Rust Check:** Whenever `src-tauri/` or desktop-native flows change, run `node scripts/run-cargo.mjs check --manifest-path src-tauri/Cargo.toml` locally; on Linux/Windows also build with `--features tauri/custom-protocol` and run `npm run test:e2e:desktop` (on macOS, verify `e2e/desktop-flows.spec.ts` locally and confirm the Linux/Windows `desktop-e2e` CI job passes in Step 6).
   4. **Create Local Atomic Commit:** Stage only the batch's explicit paths (`git add <paths>`) and create a conventional commit on the audit PR branch (never `--no-verify`).
   5. **Run Dual Review Tracks:**
      - **Code Review Agent** (`research`, `Role: "Audit Fix Code Reviewer"`, `Model: "pro"`): inspects `git show <sha>`, surrounding modules, regression tests, and E2E tests for root-cause robustness, `AGENTS.md` / `clean-code` compliance, and test quality.
      - **Interactive UI Verification Agent** (`browser`, `Role: "Live Fix Verifier"`, `Model: "flash"`): verifies the rebuilt production preview at `http://127.0.0.1:5181/` and `http://127.0.0.1:5181/app.html#/<route>` across Desktop and Mobile (portrait/landscape, Dark/Light), exercising the exact interactions that triggered each bug.
   6. **Feedback Iteration Loop:** If either reviewer returns `REQUEST_CHANGES` or any `BLOCKING` comment, route actionable feedback back to the fixing agent, update code/tests/after-screenshots, re-verify, amend the atomic commit, and re-submit to the **same** reviewer(s) via `send_message` (max 3 rounds per batch before escalating).
   7. Proceed to the next batch only after both reviewers approve with zero `BLOCKING` comments.

## Step 6: Author Exhaustive Report, Open Pull Request with Before/After Screenshots, and Merge on Green CI

1. Terminate any temporary preview server daemons.
2. Run the full repository verification suite on the audit branch:
   - `node .agents/skills/pre-release-regression-audit/scripts/preflight-audit.mjs`
   - `npm run test:e2e`
   - On Linux/Windows when `src-tauri/` changed: build with `--features tauri/custom-protocol` and run `npm run test:e2e:desktop` (on macOS, verify `desktop-e2e` passes in PR CI)
   - Whenever `crates/<crate>/` or `src-tauri/{tracks-engine,jam-engine}/` changed: run the matching crate Rust checks and Python `pytest` suites
3. Publish captured `<artifactDir>/screenshots/*.png` to the orphan `audit-assets` branch so GitHub renders them inline without adding binary PNG bloat to `main`:
   ```bash
   node .agents/skills/periodic-app-audit-fix-release/scripts/publish-audit-screenshots.mjs --dir <artifactDir>/screenshots --run-id <YYYY-MM-DD-HHmm>
   ```
4. Read `assets/audit-report-template.md` and author the **exhaustive audit report** covering every fixed bug (domain, severity, platform, root cause, fix summary, regression & E2E tests, commit SHA, reviewer feedback resolved, and side-by-side **Before / After** screenshots for every visual bug):
   - Write the local report artifact to `<artifactDir>/audit-report.md` (embedding local copies of the screenshots in `<artifactDir>/screenshots/`).
   - Write the PR description body to `<artifactDir>/scratch/pr-body.md` using the hosted `raw.githubusercontent.com` URLs returned by `publish-audit-screenshots.mjs`.
5. Push the audit branch (`git push -u origin <branch>`) and open a Pull Request against `main`:
   ```bash
   gh pr create --base main --title "fix(audit): periodic multi-domain audit & regression fixes (YYYY-MM-DD)" --body-file <artifactDir>/scratch/pr-body.md
   ```
6. Wait reactively for GitHub Actions CI on the PR to pass green (use `schedule` timers, never shell `sleep`). If CI fails, fix on the PR branch with regression tests, re-review, and push.
7. Merge the Pull Request into `main` preserving atomic commits (`gh pr merge <pr-number> --rebase` or `--merge`, deleting the remote audit branch), switch back to `main` (`git checkout main && git pull --ff-only origin main`), and confirm CI is green on `main` `HEAD`.

## Step 7: Cut Patch Release and Deliver Final Summary

1. If zero flaws were found and no commits were made, delete the empty audit branch, deliver the clean audit report artifact, and skip opening a PR or cutting a release.
2. Run `.agents/skills/release-changelog-extractor/SKILL.md` to prepare compact, user-facing release notes covering the individual features and fixes in the release (no repeated installer/Gatekeeper/`.deb` boilerplate or verification checklists).
3. Cut the synchronized patch release on `main`:
   ```bash
   npm run release -- patch
   ```
4. Once `.github/workflows/release.yml` creates the draft or published release for `vX.Y.Z` (after `verify-ci` finishes), replace its default boilerplate body with the compact release notes following `.agents/skills/release-changelog-extractor/SKILL.md` Step 5.3 (patching the draft release by numeric `id` via `gh api --method PATCH` or updating the published release via `gh release edit --notes-file`).
5. **Do not stop at a draft release — monitor and retry until published:** Keep monitoring `.github/workflows/release.yml` reactively (using `schedule` timers, never shell `sleep`) until the workflow completes green and `gh release view vX.Y.Z --json isDraft,publishedAt` confirms `isDraft: false` (all desktop installers uploaded and `latest.json` published). If any release job is cancelled or fails from a transient runner, provisioning, or network error (e.g., a runner failing to start with `0` steps or a transient artifact upload error), immediately re-run failed jobs (`gh run rerun <run-id> --failed`) and keep retrying reactively until the release is genuinely published. If a job fails due to a deterministic code or packaging error, diagnose the logs and fix it rather than blindly retrying.
6. Present the user with the PR URL, local audit report artifact link, pushed commits, CI status, and the published patch release URL and tag.

## Error Handling

- **Preview server port conflict:** Select an alternate local port (e.g., `5182`) and pass it consistently to `vite preview` and the `browser` subagent.
- **Browser subagent blocked or fails:** Never fabricate live verification results; report the exact failure, verify Playwright E2E coverage, and ask the user how to proceed before merging or releasing.
- **Native mobile SDK (Xcode/Android SDK) unavailable on host:** Verify all mobile web/touch/portrait/landscape/iOS-UA Tauri-harness flows in Playwright and live browser, verify Rust compilation (`node scripts/run-cargo.mjs check --manifest-path src-tauri/Cargo.toml`), and note any native Xcode/Gradle binary step deferred to CI/device builds.
- **`publish-audit-screenshots.mjs` push failure:** Check `gh auth status` and remote push permissions; do not commit temporary audit PNGs into `main`.
- **GitHub Actions CI unavailable or delayed:** Wait reactively using `schedule` timers (never shell `sleep`); never pass `--allow-pending-ci` unless the user explicitly instructs bypassing CI.
- **Release workflow cancelled or transiently failed:** Never treat a draft release or cancelled platform build as finished; inspect failed/cancelled jobs in `.github/workflows/release.yml` and keep retrying transient runner/provisioning/network failures with `gh run rerun <run-id> --failed` (waiting reactively via `schedule`) until `vX.Y.Z` is confirmed published (`isDraft: false`).
- **Non-`main` branch or unrelated dirty files in working tree:** Never audit a non-`main` branch; pause and ask the user before discarding/stashing dirty files, switching to `main`, rebasing, merging, or running `npm run release`.
