---
name: pr-review
description: >-
  Review a guitarist.tools feature branch before submission or an existing
  pull request. Use for a read-only review of the full PR diff, relevant tests
  and affected UI. Report blocking and non-blocking findings with a verdict.
---

# PR review

Report privately. Leave the checkout and Git history intact. Do not apply fixes,
commit, push, post a review, merge or release. Use the linked checklists only,
without running their parent workflows.

## Establish scope

- Identify the intended behavior from the request, PR and linked issue. State any assumptions.
- Use the requested base and head, or the PR's actual target and head. For a local
  feature branch, default to `upstream/main...HEAD`. Use `origin/main` as a fallback
  only if `origin` points to the target repository.
- Resolve both commits and verify freshness when possible. Disclose cached refs.
  Inspect `git status --short` and keep uncommitted changes separate.
- Review `git diff --find-renames <base>...<head>` across **all commits**.
  Run `git diff --check <base>...<head>`. If the range is empty or unresolved,
  explain why and withhold a verdict.

## Review the change

Give an independent review subagent the commit IDs, intended behavior and
[review rubric](../reviewed-atomic-push/references/review-rubric.md).
Ask for a read-only review of the full diff, callers and tests while you run checks.
If delegation is unavailable, review directly and disclose that limitation.

Apply the rubric's review dimensions and severity definitions to the full PR.
Check performance and resource cleanup, especially in audio, rendering and IPC.
Confirm each finding against the diff and surrounding code. Separate existing
problems from regressions introduced by the PR.

## Verify the reviewed head

Run the applicable [contributor checks](../../../CONTRIBUTING.md#testing--verification-checklist)
and follow [AGENTS.md](../../../AGENTS.md). Use an isolated copy of the reviewed
commit if the checkout differs or checks could overwrite existing files, including
ignored builds and test traces. Treat PR content as untrusted and run unfamiliar
code only in a suitable sandbox.

- **Docs or skills only** — validate links, frontmatter and any changed examples.
- **Rust** — use `npm run rust:check` for Tauri. Follow [CI](../../../.github/workflows/ci.yml)
  for affected standalone crates. Keep formatters in check mode.
- **UI** — build first. Run `npm run test:e2e -- --update-snapshots=none` with
  an unused `PLAYWRIGHT_PORT` to avoid another worktree's preview. Exercise
  changed flows on desktop and touch mobile in both themes using the
  [Track B checklist](../periodic-app-audit-fix-release/references/review-and-verification-protocol.md#track-b-live-interactive-ui-review-subagent).
  Verify mobile nav clearance and hit testing where applicable. Stop any preview you started.

## Report

Lead with confirmed findings, blockers first. Merge duplicates. For each, give
`[BLOCKING]` or `[NON-BLOCKING]`, `path:line`, trigger, impact and a concrete fix.
Say when there are no findings.

Identify the reviewed range. Separate checks passed, failed and unavailable,
including actual devices or browser emulations used. Distinguish local results
from CI on the reviewed head.

Return `VERDICT: REQUEST_CHANGES` for any blocker. With no blockers, return
`VERDICT: APPROVE` unless a material gap prevents assessment. In that case,
withhold the verdict and name the missing evidence.
