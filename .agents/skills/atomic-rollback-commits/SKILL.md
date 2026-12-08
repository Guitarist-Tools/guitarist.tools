---
name: atomic-rollback-commits
description: >-
  Enforces creating clean, self-contained atomic local git commits for every
  independent feature, bug fix, refactor, or CI change in guitarist.tools so
  any broken change can be cleanly rolled back with git revert. Use for
  local-only unpushed checkpoints or non-main feature branches; when landing
  atomic changes onto main, use reviewed-atomic-push instead so the pre-push
  code review gate runs before pushing. Don't use for half-finished edits that
  fail compilation or tests, or when the user explicitly requests keeping
  changes uncommitted for review first.
---

# Atomic Rollback Commits (`guitarist.tools`)

Follow this procedure when creating **local-only** atomic checkpoints or commits on non-`main` branches so git history remains bisectable (`git bisect`) and any single regression can be undone cleanly with `git revert <sha>`. When landing atomic changes on `main`, defer to `.agents/skills/reviewed-atomic-push/SKILL.md` so every commit undergoes the mandatory Gemini 4 Neon High pre-push code review before pushing.

## Step 1: Verify Atomicity of the Change
1. Inspect `git status --short` and `git diff --stat` to confirm that all staged changes belong to **one** logical unit of work (e.g., one feature, one bug fix, one CI fix, or one skill addition).
2. If unrelated edits exist in the working tree, stage only the files belonging to the current atomic unit (`git add <file1> <file2> ...`) rather than blindly running `git add -A`.
3. Never mix formatting sweeps, dependency bumps, unrelated UI fixes, and feature implementations into a single commit.

## Step 2: Verify the Commit Builds and Passes Tests
1. Run the relevant checks for the staged scope **before** committing:
   - Rust edits (`src-tauri/`): `npm run rust:fmt && npm run rust:check`
   - Frontend/script edits (`src/`, `scripts/`): `npm run typecheck && npm run lint && npm test`
   - Python sidecar edits (`src-tauri/tracks-engine/`): `pytest -q` in `src-tauri/tracks-engine`
2. Never commit broken, unformatted, or Clippy-failing code onto `main`.

## Step 3: Commit with a Descriptive Conventional Message
1. Create the commit with a concise conventional prefix (`feat(...)`, `fix(...)`, `perf(...)`, `ci(...)`, `docs(...)`, `chore(...)`) describing **what** changed and **why**, referencing any GitHub issue (`Fixes #N`) when applicable.
2. Verify `git log -1 --stat` shows only the intended files for that single logical change.
3. Proceed to the next atomic unit of work only after the previous unit is cleanly committed.

## Error Handling
- **User requested approval before committing:** Respect the user's explicit hold and keep changes uncommitted until approved.
- **Unrelated dirty files present:** Stage files explicitly by path (`git add <paths>`) and re-verify with `git diff --cached --stat` before committing.
- **Commit hook or test failure:** Fix the underlying issue before committing; never bypass verification with `--no-verify`.
