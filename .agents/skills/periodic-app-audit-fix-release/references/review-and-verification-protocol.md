# Review, Testing & Release Verification Protocol

Apply this protocol to every remediation batch produced in Step 4 of `SKILL.md`.

## 1. Mandatory Test Requirements per Fix

Every fixed `AUD-*` finding must include automated tests proportional to the failure class:

1. **Unit / Integration Regression Test (Vitest or Cargo):**
   - Required for every logic, state, persistence, parsing, audio/DSP, memory-cleanup, security, or i18n defect.
   - Must fail without the fix and pass with the fix.
   - Follow behavioral Arrange-Act-Assert testing (`clean-code` §9): assert observable behavior and edge cases, never private implementation trivia.
2. **Playwright E2E Verification Test (`e2e/`):**
   - Required for every UI, UX, visual design, layout, responsive/mobile, accessibility, routing, modal, or end-to-end rendering defect.
   - Must verify:
     - Clean render with zero uncaught console errors or page errors (`attachErrorWatchers`).
     - Concrete visual/geometric invariants (visibility, bounding-box non-overlap, single-line controls, `scrollWidth <= clientWidth`, aligned form/input grid edges & uniform row heights, zero double-stacked `--safe-top` / `--safe-bottom` dead gaps under simulated notch insets at `scrollY = 0`, no oversized empty voids, theme tokens/contrast, axe-core WCAG AA checks where applicable, and for mobile drawers/bottom controls: scrolling to the bottom at `scrollY = 0` with `GlobalRigBar`/headers visible and asserting `lastControlRect.bottom <= mobileNavRect.top` plus `elementFromPoint` hits the control rather than `nav[data-mobile-nav="true"]`).
     - Interactive state transitions across affected platforms:
       - **Web Desktop:** `1280x820`, Dark and Light modes.
       - **Web / Native Mobile Portrait:** `393x852`, `hasTouch: true` (plus `userAgent: 'iPhone'` + `installDesktopHarness` when testing Mobile Tauri surfaces).
       - **Web / Native Mobile Landscape:** `852x393`, `hasTouch: true`, `isMobile: true` when headers, overlays, or viewport-height layouts are affected.
       - **Desktop Tauri:** `installDesktopHarness(page)` for Tauri IPC flows.
3. **Native Desktop Binary E2E (`npm run test:e2e:desktop`):**
   - `e2e-desktop/desktop-session.mjs` runs natively on **Linux** (`tauri-driver` + `xvfb-run`) and **Windows** (CDP) after building the binary with `--features tauri/custom-protocol`.
   - On Linux/Windows, build with `--features tauri/custom-protocol` and run `npm run test:e2e:desktop` whenever `src-tauri/` or desktop-native integration code changes.
   - On macOS, run `e2e/desktop-flows.spec.ts` + `node scripts/run-cargo.mjs check --manifest-path src-tauri/Cargo.toml` locally and verify the Linux/Windows `desktop-e2e` CI job passes on the PR.
4. **Workspace Crates & Python Sidecars:**
   - Standalone crates (`crates/rig-core`, `crates/rig-session`, `crates/rig`): run `node scripts/run-cargo.mjs fmt --manifest-path crates/<crate>/Cargo.toml --check`, `clippy --all-targets -- -D warnings`, and `test`.
   - Python sidecars: `pytest -q` in `src-tauri/tracks-engine/`, and `PYTHONPATH=. pytest -q` in `src-tauri/jam-engine/`.

## 2. Dual-Track Review Protocol (Code + Live App Interaction)

Before pushing any atomic commit to the audit PR branch (or merging into `main`), execute both review tracks:

### Track A: Code Review Subagent
- **Subagent:** `research`, `Role: "Audit Fix Code Reviewer"`, `Model: "pro"`.
- **Inputs:** Commit SHA (`git rev-parse HEAD`), commit message, `AUD-*` finding IDs and root causes, changed file list, verification command outputs, and `.agents/skills/reviewed-atomic-push/references/review-rubric.md`.
- **Mandatory Evaluation Criteria:**
  1. **Root-Cause Robustness:** Is this the cleanest, most durable root-cause fix, or a fragile band-aid? Are sibling components or alternate modes (Bass, Advanced, Mobile, Light/Dark, other locales) susceptible to the same bug?
  2. **Regression & E2E Coverage:** Do the added tests genuinely reproduce the original bug and guard against visual/behavioral regressions?
  3. **Engineering & Defensive Standards:** Compliance with `AGENTS.md` (Rust Edition 2024 Clippy, `CREATE_NO_WINDOW`, cross-platform scripts) and `clean-code` (small cohesive functions, minimal nesting, no silent error swallowing, immutable updates).
  4. **Atomicity & Hygiene:** Clean diff with zero unrelated edits, debug artifacts, or skipped checks.
- **Required Output Format:**
  ```markdown
  VERDICT: APPROVE | REQUEST_CHANGES

  ### Summary
  <1-3 sentences>

  ### Comments
  - [BLOCKING | NON-BLOCKING] `<path>:<line>` — <issue & impact>. Suggested fix: <actionable change>.
  ```

### Track B: Live Interactive UI Review Subagent
- **Subagent:** `browser`, `Role: "Live Fix Verifier"`, `Model: "flash"`.
- **Precondition:** Build the latest bundle (`npm run build`) and serve it on `http://127.0.0.1:5181` via `npx vite preview --port 5181 --strictPort --host 127.0.0.1` (`/` serves `index.html` landing page; `/app.html#/<route>` serves the app).
- **Procedure:**
  1. Navigate to every route and state touched by the commit.
  2. Exercise the exact user flows in **Desktop** (`1280x820`) and **Mobile** (`393x852` portrait, and `852x393` landscape when relevant, with touch / `pointer: coarse` device emulation enabled — not viewport-resize alone) across **Dark** and **Light** modes, scrolling through every below-the-fold interactive section, expanding every mobile drawer/dropdown at `scrollY = 0` (including with `GlobalRigBar` visible), scrolling to the last control inside it to confirm nothing is trapped under `nav[data-mobile-nav="true"]`, and verifying native controls (`<input type="range">`, `<select>`, switches, sheets).
  3. Verify the fix holds under realistic interaction (rapid toggling, keyboard navigation, resize/orientation change, reload persistence, error/empty states).
  4. Report `VERDICT: APPROVE` or `VERDICT: REQUEST_CHANGES` with concrete observed defects, console errors, or layout glitches.
  5. Verify the browser subagent's claims against host facts before accepting `APPROVE`.

## 3. Feedback Iteration Loop

1. If **either** Track A or Track B returns `REQUEST_CHANGES` or any `BLOCKING` comment:
   - Do **not** advance to the next batch, push to the audit PR branch, or merge into `main`.
   - Route every comment to the domain fixing agent to update code and tests.
   - Re-run all affected quality gates (`typecheck`, `lint`, `test`, `build`, Playwright E2E, Rust checks).
   - Amend the unpushed local commit (`git commit --amend --no-edit`, or refine the commit message if scope expanded).
   - Re-submit the amended commit SHA to the **same** reviewer subagent(s) via `send_message` (and rebuild/refresh the preview server before re-running the browser verifier).
2. Repeat until both reviewers return `VERDICT: APPROVE` with zero `BLOCKING` comments.
3. Cap loops at **3 rounds** per commit; if unresolved after 3 rounds, stop and escalate to the user with the full review history.

## 4. Pull Request Report, Green CI Wait & Patch Release Gate

1. Push the audit PR branch with all approved atomic commits (`git push -u origin <audit-branch>`).
2. Publish captured before/after screenshots to the orphan `audit-assets` branch via `scripts/publish-audit-screenshots.mjs`, then build the exhaustive audit report from `assets/audit-report-template.md` (local artifact + PR body with inline before/after screenshot tables for every visual bug).
3. Open the Pull Request against `main` via `gh pr create --base main --body-file <artifactDir>/scratch/pr-body.md`.
4. Monitor GitHub Actions `CI` workflow on the PR head SHA:
   - Query status with `gh run list --commit <sha> --json databaseId,name,status,conclusion,url`.
   - If still queued or in progress, use `schedule` (`DurationSeconds: 90`) to wait reactively (never shell `sleep`) until completion.
   - If CI fails, inspect logs (`gh run view <id> --log-failed`), fix the failure with a regression test, run through the review gate, push to the PR branch, and re-verify green CI.
5. Merge the PR into `main` preserving atomic commits (`gh pr merge <number> --rebase` or `--merge`, deleting the audit branch), pull `main` cleanly, verify CI is green on `main` `HEAD`, run `release-changelog-extractor`, and execute `npm run release -- patch`.
