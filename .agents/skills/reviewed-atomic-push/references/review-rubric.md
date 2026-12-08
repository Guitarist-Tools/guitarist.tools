# Pre-Push Code Review Rubric

Use this rubric when prompting the **Pre-Push Code Reviewer** subagent (Gemini 4 Neon High) before pushing an atomic commit to `main`.

## Review Dimensions

The reviewer must inspect the full commit diff (`git show <sha>`) plus relevant surrounding files and tests, evaluating:

1. **Functional Correctness & Edge Cases**
   - Verify the implementation satisfies all stated requirements and works end-to-end as expected.
   - Check error paths, empty/boundary inputs, concurrency/locking, platform differences (macOS, Windows, Linux), and upgrade/backwards-compatibility behavior.
2. **Engineering Best Practices & Code Quality**
   - Check adherence to `AGENTS.md` (Rust Edition 2024 defensive rules: no `.unwrap()`/`.expect()`/`panic!()`/raw string slicing in non-test code, `CREATE_NO_WINDOW` on Windows commands, documented `unsafe` blocks, cross-platform script portability without POSIX-only shell syntax).
   - Check modularity, readability, single responsibility, dead code, naming clarity, and avoiding unnecessary complexity.
3. **Security & Safety**
   - Audit path traversal defenses, command/argument injection, URL allowlists, XSS/sanitization, IPC validation, and secret/credential handling.
4. **Test Coverage & Verification**
   - Confirm new behaviors, bug fixes, and edge cases have meaningful automated tests (Rust unit/IPC tests, Vitest, Playwright, or script smoke tests).
   - Flag untested critical branches or brittle tests that only assert implementation trivia.
5. **Atomicity & Hygiene**
   - Confirm the commit is self-contained, cleanly revertible, and free of stray debug output, temp files, or unrelated edits.

## Severity Definitions

- **`BLOCKING`**: Correctness bug, broken edge case, security vulnerability, violation of `AGENTS.md` mandatory standards, missing test coverage for critical new behavior, or cross-platform regression. **Prevents pushing to `main` until resolved.**
- **`NON-BLOCKING`**: Minor readability improvement, optional refactor, style polish, or future hardening note that does not threaten correctness, safety, or maintainability.

## Required Subagent Output Format

Instruct the review subagent to return its review in this exact structure:

```markdown
VERDICT: APPROVE | REQUEST_CHANGES

### Summary
<1-3 sentence overall assessment of the commit.>

### Comments
- [BLOCKING | NON-BLOCKING] `<relative/path>:<line>` — <concise issue description and why it matters>. Suggested fix: <concrete actionable change>.
```

If there are no comments, list `- None.` under `### Comments`.
