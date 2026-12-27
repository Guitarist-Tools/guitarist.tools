---
name: ui-ux-layout-consistency
description: Enforces UI layout order, visual hierarchy, responsive CSS Grid discipline, design-system token consistency, and WCAG 2.1 AA usability in guitarist.tools after adding a new UI feature or refactoring an existing UI component or page. Audits control grouping, left-to-right workflow or signal-flow alignment, shared control-height baselines, DOM-to-visual focus order, 5-theme contrast, and mobile viewport/nav clearance. Use immediately after adding new UI controls, toolbars, cards, drawers, modals, or views, or after refactoring JSX/CSS in src/components/ or src/pages/. Don't use for pure audio DSP, Rust backend logic, non-UI domain math, CI/CD config, or documentation-only edits.
---

# UI & UX Layout Consistency Gate (`guitarist.tools`)

Execute this procedure immediately after adding a new UI feature, adding controls to an existing toolbar/card/drawer, or refactoring JSX/CSS in `src/components/` or `src/pages/`. Do not consider a UI task complete until structural hierarchy, grid alignment, theme contrast, and responsive reflow pass verification.

## Step 1: Audit Information Architecture & Visual Grouping

1. Read `references/ux-layout-rubric.md` to load the grouping, grid, affordance, token, and responsive checklists.
2. Inventory every visible control and readout inside the modified surface and classify each into its functional tier:
   - **Tier 1 — Primary Activation, Transport, & Utility Actions:** Primary CTA/power switches (left), live status/telemetry readouts (grouped nearby with clear passive vs. interactive distinction), and secondary drawer/tool triggers (aligned to `inline-end`).
   - **Tier 2 — Parameter & Signal-Flow Controls:** Sliders, selects, toggles, and meters arranged in a structured CSS Grid following natural workflow or audio signal-flow order (left-to-right: Input -> Pre-processing -> Output).
   - **Tier 3 — Persistent Status / Feedback Slot:** Reserved `min-block-size` status/alert region (`aria-live="polite"`) so warnings never cause Cumulative Layout Shift (CLS) on content below.
3. Eliminate "flex-wrap control dumps": whenever a toolbar or panel exceeds 4 controls or mixes heterogeneous widget types (buttons + badges + sliders + meters), split it into explicit semantic tiers with a CSS Grid rather than letting controls wrap unpredictably onto ragged lines.
4. Apply progressive disclosure: keep high-frequency session controls visible in the primary grid and move infrequent configuration into collapsible drawers (`aria-expanded`) or `<ModalDialog>` sheets.

## Step 2: Enforce CSS Grid, Alignment, & Design-System Hygiene

1. **Grid over ragged wrap:** Use explicit CSS Grid tracks (`minmax(0, 1fr)`, `repeat(...)`) so columns align flush left/right and sibling cells share identical heights and internal label/track baselines.
2. **Container-driven responsiveness:** Declare `container: <name> / inline-size` on cards/panels and adapt column counts via `@container` queries (e.g., 4-col -> 2x2 -> 1-col) rather than brittle viewport-only overrides.
3. **Preserve DOM-to-visual focus order:** Never use CSS `order` or `flex-direction: *-reverse` to rearrange interactive elements across breakpoints (WCAG 2.4.3). Structure DOM order to read naturally at every width.
4. **Unify control geometry and affordance:**
   - Share `--control-height` (`--control-height-sm`, `--control-height-md`, `--control-height-lg`) across adjacent controls on the same row.
   - Distinguish passive status pills (`--surface-sunken`, `border-radius: var(--radius-full)`) from clickable toggles/buttons (`--surface-elevated`, `border-radius: var(--control-radius)`, hover lift, `:focus-visible` ring).
   - Reserve `font-variant-numeric: tabular-nums` and fixed `min-inline-size` for live numeric readouts so changing values never jitter neighboring controls.
   - Keep WebKit (`::-webkit-slider-*`) and Firefox (`::-moz-range-*`) range slider pseudo-selectors in separate rule blocks.
5. **Tokens & primitives:** Reuse `Button`, `Card`, `Badge`, `ModalDialog`, and `Switch` from `src/components/ui/Primitives.tsx`, wrap component styles in `@layer components`, and consume semantic tokens from `src/styles/tokens/` across all 5 themes (Dark, Light, Studio, Walnut, Manuscript) plus `forced-colors: active`.
6. **Mobile fixed-nav clearance:** For any in-flow sticky/anchored scrollable drawer or dropdown painted below `--z-nav`, pair `var(--nav-mobile-height)` + `var(--safe-bottom)` CSS fallbacks with `useViewportClearanceMaxHeight` (`src/utils/useViewportClearanceMaxHeight.ts`).

## Step 3: Run the Automated Static UI Layout Audit

1. Execute the deterministic layout audit script against the modified UI files (or omit paths to scan all git-changed UI files automatically):
   ```bash
   node .agents/skills/ui-ux-layout-consistency/scripts/audit-ui-layout.mjs
   ```
   Or target specific files:
   ```bash
   node .agents/skills/ui-ux-layout-consistency/scripts/audit-ui-layout.mjs src/components/rig/LiveInputPanel.tsx src/components/rig/LiveInputPanel.module.css
   ```
2. Resolve every reported blocking error (undefined CSS tokens, combined WebKit/Firefox slider selectors, CSS `order` on interactive layouts, `100vw` overflow hazards, inline button chrome hacks, or unlabeled range sliders) and re-run until exit code `0`.

## Step 4: Verify Visual Geometry, Themes, & Accessibility

1. Run static, unit, and build verification:
   ```bash
   npm run typecheck && npm run lint && npm test && npm run build
   ```
2. Run or extend the affected Playwright E2E spec so it asserts:
   - Row alignment (`centerY` delta `<= 2px` on shared rows) and equal-track column symmetry.
   - Zero horizontal overflow (`assertLayoutAndControlGeometry`) across desktop (`1280x820`), tablet (`820x900`), and mobile portrait (`393x852`, `hasTouch: true`).
   - Zero critical/serious `axe-core` WCAG 2.1 AA violations in **both Dark and Light modes**.
   - On mobile portrait with sticky/bottom drawers, confirm the last interactive control clears `nav[data-mobile-nav="true"]` and passes `document.elementFromPoint`.
3. Visually inspect rendered screenshots of the changed surface in Dark mode, Light mode, tablet reflow, and mobile portrait before finishing.

## Error Handling

- **Audit script flags undefined `var(--token)`:** Replace with a valid semantic token from `src/styles/tokens/semantic.css`, `primitives.css`, or `components.css`, or define the local custom property in the same CSS module.
- **Audit script flags CSS `order:`:** Refactor the markup so DOM order naturally produces the desired desktop and mobile grid flow without visual reordering. If a non-interactive decorative element genuinely needs reordering, document why with `/* layout-order-ok: <reason> */`.
- **Playwright preview port `4173` is already in use:** Re-run with an explicit free port (`PLAYWRIGHT_PORT=4179 npx playwright test ...`).
- **Light-mode contrast fails `axe-core`:** Move alpha-tinted status badges/chips onto `--surface-panel` instead of `--surface-elevated`, and use `--text-secondary` / `--text-primary` on elevated tiles.
- **Visual screenshot shows orphaned wrapped controls or empty right-side voids:** Re-partition controls into balanced CSS Grid tracks or promote secondary actions into an explicit `inline-end` utility rail or collapsible drawer.
