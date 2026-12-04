---
name: release-changelog-extractor
description: >-
  Extracts a comprehensive, user-facing release overview of all new features,
  bug fixes, audio and performance improvements, and packaging changes
  introduced since the previous release tag in guitarist.tools. Use whenever
  cutting a new release, bumping the version, tagging vX.Y.Z, or preparing
  GitHub release notes. Don't use for routine feature commits, mid-branch status
  updates, or non-release documentation edits.
---

# Release Changelog Extractor (`guitarist.tools`)

Follow this procedure whenever cutting a new release or preparing release notes so every user-facing feature, bug fix, audio/DSP upgrade, and packaging change since the previous tag is accurately documented.

## Step 1: Confirm Pre-Release Audit Completion
1. Verify that the `pre-release-regression-audit` skill has already run and passed for the current `HEAD` commit.
2. Confirm the working tree is clean (`git status --short`) and synced with `origin/main` (`git fetch origin`).

## Step 2: Extract Commit Range Since Previous Release Tag
1. Run the deterministic extraction CLI from the repository root:
   ```bash
   node .agents/skills/release-changelog-extractor/scripts/extract-release-commits.mjs
   ```
2. Pass `--since vX.Y.Z` to override the baseline tag or `--json` for structured output when scripting.
3. Review every commit in `stdout`, including merged PRs (`#N`), touched subsystems (`src/`, `src-tauri/`, `.github/`), and the suggested semver bump (`minor` when `feat:` commits exist, `patch` otherwise).

## Step 3: Inspect High-Impact or Ambiguous Commits
1. For any commit with a broad or generic subject (e.g., "Improve UI", "Fix audio", or squash-merged PRs), inspect its diff summary and body:
   ```bash
   git show --stat <commit-hash>
   ```
2. Verify whether each change affects **Desktop**, **Web**, or **both**, and note platform specifics (macOS CoreAudio/Gatekeeper, Windows WASAPI/SmartScreen, Linux ALSA/AppImage/GPU packs).
3. Exclude internal-only noise (formatting-only churn, release version bumps) from user-facing bullets while preserving every meaningful bug fix, feature, performance win, and security/reliability improvement.

## Step 4: Draft the Comprehensive Release Overview
1. Read `assets/release-notes-template.md` and populate every applicable section:
   - **New Features** (grouped clearly by area: Rig Builder, Songs Studio, Exercises, Tabs, Settings, i18n, Desktop/Web)
   - **Bug Fixes** (concrete symptom fixed + affected surface)
   - **Audio, DSP & Performance Improvements** (latency, pitch/onset detection, rendering, memory)
   - **Packaging, CI & Developer Tooling** (installers, runtime packs, Rust/crate upgrades)
   - **Verification Summary** (Vitest, ESLint, Vite build, `rustfmt`, `clippy`, Cargo test counts)
2. Keep each bullet concise, factual, and written for guitarists and contributors—never invent behavior not verified in the commits.

## Step 5: Cut Release and Publish Notes
1. Present the complete release overview and recommended semver bump (`patch` or `minor`) clearly to the user.
2. When instructed to cut the release, execute `npm run release -- <patch|minor|major>` (ensuring all checks in `scripts/release.mjs` pass).
3. If `gh auth status` is authenticated and the GitHub Release for the new tag exists, update its notes with `gh release edit <tag> --repo Guitarist-Tools/guitarist.tools --notes-file <file>` while preserving the installer and Gatekeeper/Linux `.deb` instructions from `.github/workflows/release.yml`.

## Error Handling
- **No prior tags found:** Pass `--since <base-commit>` to `scripts/extract-release-commits.mjs`, or inspect `git log --oneline`.
- **Zero commits since previous tag:** Report that `HEAD` matches the latest tag and stop before bumping the version.
- **Unauthenticated `gh` CLI:** Present the drafted release notes directly in the response and inform the user that `gh auth login` is required to write release notes to GitHub Releases.
