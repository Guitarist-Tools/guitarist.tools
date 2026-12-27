# UI & UX Layout Consistency Rubric (`guitarist.tools`)

Reference criteria for reviewing and refactoring any interactive view, toolbar, card, drawer, or modal in `guitarist.tools`.

## 1. Information Architecture & Control Grouping

- **Gestalt Proximity & Common Region:** Group controls that operate on the same stage or concept inside shared visual cells or bounded groups (`--surface-elevated` tiles with `1px solid var(--border-subtle)` and `var(--radius-sm)` inside `--surface-panel` cards).
- **Two-Tier Control Bar Pattern:** Never mix power toggles, passive telemetry pills, continuous sliders/meters, and drawer triggers into one flat `flex-wrap: wrap` line. Separate:
  1. **Header Strip (`grid-template-columns: minmax(0, 1fr) auto`):** Primary activation/transport + telemetry on `inline-start`; contextual tools and drawers (`Tuner`, `Audio`, `Export`, `Settings`) pinned to `inline-end`.
  2. **Parameter / Signal-Flow Grid (`display: grid`):** Equal-rhythm parameter tiles ordered left-to-right by mental model (e.g. audio signal path: `Input Meter -> Trim -> Gate -> Master Volume`).
- **Zero-CLS Status Footer:** Reserve a persistent `min-block-size` slot for dynamic warnings, clipping hints, or inline errors so runtime feedback never shifts content below.
- **Progressive Disclosure:** Keep 1–5 high-frequency controls visible; move setup/routing/rare toggles behind explicit drawer triggers (`aria-expanded`) or `<ModalDialog>`.

## 2. CSS Grid, Alignment, & Responsive Discipline

- **Grid First for 2D & Multi-Control Regions:** Reach for CSS Grid (`repeat(N, minmax(0, 1fr))` or `minmax(...)`) whenever controls must align across rows or columns. Use Flexbox only for single-axis 1D clusters (e.g. a 2-button utility pair).
- **Container Queries (`@container`):** Define `container: <name> / inline-size` on cards/panels and step down cleanly:
  - Wide (`> 48rem`): full 3–4 column strip.
  - Medium (`28rem–48rem`): balanced 2x2 grid preserving paired relationships (e.g., `Input | Trim` over `Gate | Volume`).
  - Narrow (`<= 28rem` / phone `393px`): full-width 1-column stack with equal 2-column action buttons (`repeat(2, minmax(0, 1fr))`).
- **Unified Cell Micro-Layout:** Every parameter tile in a grid should share the exact same internal row structure:
  - Top row (`cellHeader`): label on `inline-start`, live numeric readout (`font-variant-numeric: tabular-nums`, fixed `min-inline-size`) on `inline-end`.
  - Bottom row (`minmax(var(--target-size), 1fr)`): full-width control track (`inline-size: 100%`) so meters and sliders sit on one continuous horizontal baseline.
- **Zero CSS `order` on Interactive Elements:** Visual reordering breaks keyboard Tab flow (WCAG 2.4.3). Design DOM order to match visual reading order across desktop, tablet, and mobile.
- **Logical Properties & Safe Widths:** Use `inline-size`, `block-size`, `padding-inline`, `margin-block`, `inset-inline-start`. Never use `100vw` (use `100%`, `100dvw`, or `100vi`).

## 3. Visual Hierarchy, Affordance, & Design-System Consistency

- **Shared Height Rhythm:** Set `--control-height` (`--control-height-sm` / `-md` / `-lg`) on toolbar/header containers so sibling buttons, selects, inputs, and status pills align within `<= 2px`.
- **Passive Readout vs. Interactive Control:**
  - Read-only telemetry (latency `ms`, sample rate, status counts): sunken pill (`background: var(--surface-sunken)`, `border-radius: var(--radius-full)`).
  - Interactive toggles (`DSP`, mode switches, drawer buttons): crisp button chrome (`border-radius: var(--control-radius)`, `background: var(--surface-elevated)`, `@media (hover: hover)` lift, `[aria-pressed="true"]` semantic tint, `:focus-visible` outline).
- **Color Discipline (5 Themes + Forced Colors):**
  - Only use semantic tokens from `src/styles/tokens/semantic.css`, `primitives.css`, and `components.css` (Dark, Light, Studio, Walnut, Manuscript).
  - Reserve saturated accents strictly for active states, primary CTAs, and status/clipping warnings.
  - Support `@media (forced-colors: active)` and `@media (prefers-reduced-motion: reduce)` for custom controls and indicators.
- **Cross-Browser Range Sliders:** Always declare `::-webkit-slider-runnable-track` / `::-webkit-slider-thumb` and `::-moz-range-track` / `::-moz-range-progress` / `::-moz-range-thumb` in **separate** CSS rule blocks (never comma-combined). Provide a `@supports not (opacity: progress(1, 0, 100))` fallback for `--slider-progress`.

## 4. Accessibility, Touch Targets, & i18n Resilience

- **Minimum Target Sizes:** `>= 28px` desktop (`--target-size`), `>= 44px` on `@media (pointer: coarse)` (`--touch-target`), enforced with `min-block-size` / `min-inline-size`.
- **Accessible Slider & Form Labeling:**
  - Use explicit `<label htmlFor={id}>` paired with `<input id={id}>` — never nest dynamic readout spans inside `<label>` and never wrap `<input type="range">` inside `<label>`.
  - Expose human-readable units via `aria-valuetext` and hide duplicate visual readout spans with `aria-hidden="true"`.
  - Never wrap `<input type="range">` inside `role="toolbar"` (arrow keys belong to the slider, not roving toolbar focus).
- **11-Locale Text Expansion:** Allow labels and buttons to handle 30–50% longer translations (e.g., German, Russian, Bulgarian) via `min-inline-size: 0`, `overflow: hidden; text-overflow: ellipsis`, or clean wrapping without clipping or horizontal page overflow.
- **Mobile Bottom-Nav Clearance:** Any sticky or anchored scrollable drawer/sheet on portrait mobile (`<= 900px`) must apply `useViewportClearanceMaxHeight` (`src/utils/useViewportClearanceMaxHeight.ts`) plus `var(--nav-mobile-height)` and `var(--safe-bottom)` fallbacks.
