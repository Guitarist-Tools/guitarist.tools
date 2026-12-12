# Exhaustive Periodic Audit Report Template

Use this structure for **both** the local artifact (`<artifactDir>/audit-report.md`, embedding local screenshot paths) and the GitHub Pull Request description (`<artifactDir>/scratch/pr-body.md`, embedding the hosted `raw.githubusercontent.com` URLs from `scripts/publish-audit-screenshots.mjs`).

```markdown
# Periodic Application Audit Report (`YYYY-MM-DD`)

## Executive Summary
- **Targets Audited:** Web Desktop (`1280x820`), Web Mobile (`393x852` portrait & `852x393` landscape), Desktop Tauri (`installDesktopHarness` [+ native desktop E2E if applicable]), Mobile Tauri (`iPhone` UA + `installDesktopHarness`, portrait & landscape)
- **Views & States Enumerated:** <N routes / M views & modals across Dark/Light, Guitar/Bass, Classic/Advanced, Left-handed, Desktop UI Scale 75%–150%, 11 locales>
- **Total Flaws Found & Fixed:** <N> (`Blocker`: <n>, `High`: <n>, `Medium`: <n>, `Low`: <n>)
- **Tests Added:** <N> Vitest/Cargo regression tests, <M> Playwright E2E specs/cases (desktop + mobile)
- **Review Rounds Completed:** Code Review (`pro`) + Live Interactive UI Review (`flash`) — all commits approved with zero blocking comments

## Summary Table of Fixed Bugs

| ID | Domain | Severity | Platforms | View / State | Fix Summary | Regression & E2E Tests | Commit |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `AUD-001` | Visual Design / Mobile | High | Web Mobile, Mobile Tauri | `#/settings` (Light, `393x852`) | ... | `e2e/...` | `<sha>` |

## Visual Bug Fixes — Before & After Screenshots

> Include one subsection below for **every** visual, layout, contrast, responsive, or mobile UI bug fixed in this audit run.

### `AUD-XXX`: <Bug Title>
- **View & State:** `<route, viewport, theme, platform>`
- **Symptom:** <What was visually broken>
- **Root Cause & Fix:** <Root-cause fix implemented>
- **E2E Regression Test:** `<e2e spec & test name>`

| Before | After |
| :---: | :---: |
| ![AUD-XXX Before](<before-url-or-path>) | ![AUD-XXX After](<after-url-or-path>) |

## Exhaustive Bug-by-Bug Details

### `AUD-XXX`: <Bug Title>
- **Domain & Severity:** `<Domain>` / `<Severity>`
- **Platforms:** `<Platforms>`
- **Location:** `<file paths>`
- **Root Cause:** <Concrete technical root cause>
- **Fix Implemented:** <Durable root-cause fix>
- **Regression & E2E Tests Added:** <Unit/integration + Playwright E2E coverage>
- **Reviewer Feedback Addressed:** <Code + Live Browser review notes resolved, or "Approved first round">
- **Commit:** `<sha>`

## Verification Summary
- Preflight Audit (`preflight-audit.mjs`): PASS (`typecheck`, `lint`, `<N>` Vitest tests, production build, bundle budgets, security & CSS token guards)
- Playwright E2E (`npm run test:e2e`): PASS (`<N>` tests across desktop & mobile)
- Rust Checks (`rustfmt`, `clippy -D warnings`, `cargo test`): PASS (`<N>` tests)
- Desktop Binary E2E (`npm run test:e2e:desktop`): PASS / Not applicable (no `src-tauri/` changes)
```
