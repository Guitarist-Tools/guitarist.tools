---
name: reviewed-atomic-push
description: Enforces a subagent-reviewed atomic commit and push-to-main workflow after every self-contained change in guitarist.tools, superseding local-only atomic commits when landing work on main. Invokes a dedicated code review subagent (Gemini 4 Neon High) to audit correctness, best practices, security, and test coverage before pushing to main, holding the push until all blocking comments are resolved. Use after completing any discrete feature, bug fix, refactor, test, or CI change ready to land on main. Don't use for half-finished edits that fail builds or tests, read-only exploration, feature-branch-only commits, or when the user explicitly asks to keep changes uncommitted or unpushed.
---

# Reviewed Atomic Commit & Push (`guitarist.tools`)

Execute this procedure after completing every discrete, self-contained atomic change so every commit pushed to `main` is verified locally, reviewed by a dedicated high-tier review subagent, and cleanly revertible. This skill supersedes `.agents/skills/atomic-rollback-commits/SKILL.md` whenever landing atomic changes on `main`; use `atomic-rollback-commits` only for explicitly local-only commits or non-`main` branches.

## Step 1: Verify Branch, Atomicity, and Local Quality Gates

1. Check the active branch (`git rev-parse --abbrev-ref HEAD`). If not on `main`, stop and confirm with the user before proceeding (do not silently switch branches or push directly to `main`).
2. Run `git status --short` and `git diff --stat` to confirm the change represents one cohesive, independently revertible unit of work.
3. Run all mandatory verification checks from `AGENTS.md` matching the modified files:
   - Tauri Rust backend (`src-tauri/`, root Cargo/rustfmt/toolchain configs): `npm run rust:fmt && npm run rust:check`
   - Standalone workspace Rust crates (`crates/<crate>/`): `node scripts/run-cargo.mjs fmt --manifest-path crates/<crate>/Cargo.toml --check`, `node scripts/run-cargo.mjs clippy --manifest-path crates/<crate>/Cargo.toml --all-targets -- -D warnings`, and `node scripts/run-cargo.mjs test --manifest-path crates/<crate>/Cargo.toml`
   - Frontend or scripts (`src/`, `scripts/`): `npm run typecheck && npm run lint && npm test && npm run build`
   - Python sidecar (`src-tauri/tracks-engine/`): `pytest -q` inside `src-tauri/tracks-engine`
   - Documentation or skill-only changes: validate frontmatter, links, and any relevant scripts.
4. Never proceed if formatting, Clippy (`-D warnings`), typechecking, linting, builds, or tests fail.

## Step 2: Create the Local Atomic Commit

1. Stage only the files belonging to the current atomic change by explicit path (`git add <file1> <file2> ...`). Never blindly run `git add -A` when unrelated dirty files exist in the working tree.
2. Verify staged scope with `git diff --cached --stat`.
3. Create a local commit using a concise conventional commit message (`feat(...)`, `fix(...)`, `perf(...)`, `refactor(...)`, `test(...)`, `ci(...)`, `docs(...)`, `chore(...)`) explaining what changed and why, including `Fixes #<N>` when closing a GitHub issue. Never bypass git hooks with `--no-verify`.
4. Confirm `git log -1 --stat` contains only the intended files. Do **not** push yet.

## Step 3: Run Pre-Push Code Review Subagent (Gemini 4 Neon High)

1. Read `references/review-rubric.md` to obtain the full review criteria, severity definitions, and required output format.
2. Select the review subagent model targeting **Gemini 4 Neon (High)**:
   - Inspect the `invoke_subagent` `Model` parameter schema first.
   - If the schema supports an explicit Gemini 4 Neon High model identifier, pass it explicitly.
   - Otherwise, pass `Model: "pro"` (never `"flash"` or `"flash_lite"`, and avoid `"inherit"` unless the active parent session model is explicitly verified as Gemini 4 Neon High).
3. Launch a read-only `research` subagent via `invoke_subagent` with:
   - **Role**: `Pre-Push Code Reviewer`
   - **Prompt**: Provide the exact commit SHA (`git rev-parse HEAD`), commit message, stated task requirements and acceptance criteria, changed file list, verification commands already executed, and the full checklist and output contract from `references/review-rubric.md`. Instruct the subagent to inspect the actual diff and surrounding code (`git show <sha>` plus modified files and tests) and leave structured comments classified as `BLOCKING` or `NON-BLOCKING`.
4. Wait reactively for the subagent's review response without polling.

## Step 4: Enforce the Review Gate Before Pushing

1. Inspect the subagent's verdict and comments:
   - **If `VERDICT: REQUEST_CHANGES` or any `BLOCKING` comment is present:**
     1. Do **not** push to `main`.
     2. Address every `BLOCKING` comment thoroughly (and incorporate any quick, high-value `NON-BLOCKING` improvements).
     3. Re-run all verification checks from Step 1 for the modified scope.
     4. Confirm `HEAD` is still unpushed (`git rev-list --count origin/main..HEAD` > 0), then stage the updated paths and amend the local commit (`git commit --amend --no-edit`, or update the message if scope expanded) without `--no-verify`.
     5. Send the updated commit SHA and a concise summary of each fix back to the **same** review subagent via `send_message` to re-review the revised diff.
     6. Repeat until the review subagent returns `VERDICT: APPROVE` with zero `BLOCKING` comments. Cap automated review loops at 3 rounds; if blocking issues remain after 3 rounds, stop and escalate to the user.
   - **If `VERDICT: APPROVE` with zero `BLOCKING` comments:**
     1. Confirm the active branch is `main` (`git rev-parse --abbrev-ref HEAD`).
     2. Fetch `origin/main` (`git fetch origin main`). If `origin/main` has advanced:
        - Check `git status --porcelain`; if unrelated dirty files exist that would block a clean rebase, stop and ask the user rather than clobbering or discarding uncommitted edits.
        - Rebase cleanly (`git rebase origin/main`).
        - Always re-run Step 1 verification checks against the rebased commit.
        - If conflict resolution modified the commit diff, send the rebased commit SHA back to the review subagent via `send_message` for re-confirmation before pushing.
     3. Push to `origin main` (`git push origin main`).
     4. Report the pushed commit SHA, verification results, and a concise summary of the subagent review outcome (including resolved blocking comments or remaining non-blocking notes).

## Error Handling

- **Unrelated dirty files in working tree:** Stage files strictly by explicit path and never sweep unrelated edits into the atomic commit. Do not run `git rebase` over dirty files; pause and ask the user.
- **Not on `main`:** Do not switch branches or push directly to `main` if the user intentionally checked out a feature or PR branch; report the current branch and ask how to proceed.
- **Review subagent unavailable or quota-limited:** Never bypass the review gate silently and push unreviewed code to `main`. Report the failure to the user and ask whether to retry or hold the push.
- **Push rejected (non-fast-forward):** Follow the exact `origin/main`-advanced rebase flow in Step 4.2 (guard dirty working tree, `git fetch origin main && git rebase origin/main`, re-run Step 1 verification checks, and re-confirm with the review subagent if conflict resolution modified the diff). Never force-push (`--force` / `--force-with-lease`) to `main`.
- **User explicitly holds commit or push:** Respect explicit user instructions to keep changes uncommitted or local for manual inspection before pushing.
