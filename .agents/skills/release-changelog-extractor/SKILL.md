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

## Step 4: Draft Compact, Readable Release Notes
1. Read `assets/release-notes-template.md` and follow its compact, user-facing format:
   - **Small releases (1–3 items):** Use flat, bold-scoped 1-line bullets with no subheadings (e.g., `- **Tab Rendering:** Kept tablature and fretboard string lines visible when zoomed out (#108).`).
   - **Larger / mixed releases (4+ items spanning features and fixes):** Group under minimal `### Features` and `### Fixes` (or `### Fixes & Performance`) headings, omitting any empty section.
2. Keep every bullet concise, plain-English, and factual for guitarists:
   - Cite PR or issue numbers inline in parentheses (`(#123)`) when available.
   - Avoid internal file paths, CSS token names, commit hashes, verification/test-count blocks, and agent/docs/CI noise (mention packaging/build fixes only when they directly affect downloadable installers or are the sole purpose of a patch release).
   - **Never** repeat the default desktop installer list, macOS Gatekeeper commands, Linux `.deb` instructions, or Web App boilerplate in the release body — GitHub already lists all downloadable installers right below the notes.
   - Never invent behavior not verified in the commits.

## Step 5: Cut Release and Publish Notes
1. Present the drafted compact release notes and recommended semver bump (`patch` or `minor`) clearly to the user.
2. When instructed to cut the release, execute `npm run release -- <patch|minor|major>` (or open a release-bump PR when `main` is branch-protected, merge on green CI, and push the annotated `vX.Y.Z` tag).
3. Whenever `gh auth status` is authenticated and `.github/workflows/release.yml` has created the GitHub Release for `vX.Y.Z`, replace its default boilerplate body with the compact release notes:
   - **Preferred (after `publish-release` completes):** `gh release edit <tag> --repo Guitarist-Tools/guitarist.tools --notes-file <file>`
   - **If patching a draft release before it publishes:** always pass `-f tag_name=<tag>` alongside `-f body=...` (`gh api --method PATCH repos/Guitarist-Tools/guitarist.tools/releases/<id> -f tag_name=<tag> -f body="$(cat <file>)"`), because omitting `tag_name` on a draft PATCH causes GitHub to reset the draft to `untagged-*` and breaks concurrent `gh release upload <tag>` CI steps.

## Error Handling
- **No prior tags found:** Pass `--since <base-commit>` to `scripts/extract-release-commits.mjs`, or inspect `git log --oneline`.
- **Zero commits since previous tag:** Report that `HEAD` matches the latest tag and stop before bumping the version.
- **Unauthenticated `gh` CLI:** Present the drafted release notes directly in the response and inform the user that `gh auth login` is required to write release notes to GitHub Releases.
