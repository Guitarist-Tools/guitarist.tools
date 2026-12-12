# Audit Finding & Remediation Schema

Use this exact schema in `<artifactDir>/scratch/audit-findings.md` so auditors, fixers, and reviewers share unambiguous finding IDs and acceptance criteria.

```markdown
### AUD-XXX: <Concise flaw title>
- **Domain:** UX | Visual Design / Mobile | Accessibility | Functional / Logic | Performance | Memory
- **Severity:** Blocker | High | Medium | Low
- **Platforms Affected:** Web Desktop | Web Mobile (Portrait/Landscape) | Desktop Tauri | Mobile Tauri (iOS/Android)
- **View & State:** `<route + sub-view + theme/mode/state>`
- **Location:** `<relative/path>:<line>` (plus related files)
- **Reproduction / Evidence:** <Exact steps, code path, or browser observation demonstrating the flaw>
- **Root Cause:** <Underlying architectural, CSS, state, or lifecycle cause>
- **Proposed Robust Fix:** <Root-cause fix, including sibling surfaces/modes to keep consistent>
- **Required Regression Tests:**
  - Unit/Integration: `<target test file + scenario>`
  - Playwright E2E: `<target e2e spec + desktop/mobile/theme assertions>`
- **Visual Screenshots (required for visual/layout/contrast/responsive/mobile bugs):**
  - Before: `<artifactDir>/screenshots/AUD-XXX-before.png`
  - After: `<artifactDir>/screenshots/AUD-XXX-after.png`
- **Status:** OPEN | IN_PROGRESS | IN_REVIEW | APPROVED | MERGED
- **Commit SHA:** `<sha when committed>`
```
