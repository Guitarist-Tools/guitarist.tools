# Agent Instructions (`guitarist.tools`)

## Mandatory Rust Verification

Whenever you create, edit, or delete any Rust file or Cargo configuration (`src-tauri/**/*.rs`, `src-tauri/Cargo.toml`, `src-tauri/clippy.toml`, `rustfmt.toml`, `rust-toolchain.toml`, `.cargo/config.toml`), you **MUST** run all of the following locally before finishing:

```bash
npm run rust:fmt
npm run rust:fmt:check
npm run rust:clippy
npm run rust:test
```

Or run the combined check after formatting:

```bash
npm run rust:fmt && npm run rust:check
```

Do not leave formatting drift or Clippy warnings behind. CI runs `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, and `cargo test` across Linux, macOS, and Windows.

## Rust Standards (Edition 2024, Defensive Programming, Google Style)

- **Toolchain**: Pinned in `rust-toolchain.toml` (currently `1.100.1`, edition `2024`). Do not bump or override the toolchain casually.
- **Formatting**: Controlled by `rustfmt.toml` (`edition = "2024"`, `max_width = 100`, Unix LF). Always run `rustfmt` after editing `.rs` files.
- **Defensive Clippy Policy** (`src-tauri/Cargo.toml` + `src-tauri/clippy.toml`):
  - `clippy::all`, `clippy::pedantic`, and `clippy::nursery` are enabled.
  - Non-test code forbids `.unwrap()`, `.expect()`, `panic!()`, `todo!()`, `unimplemented!()`, `dbg!()`, `std::process::exit()`, and raw UTF-8 string slicing (`string_slice`). Propagate `Result`/`Option` or handle edge cases explicitly.
  - `unsafe_op_in_unsafe_fn = "deny"` and `clippy::undocumented_unsafe_blocks = "warn"` are enforced: keep `unsafe` blocks minimal and document every `unsafe` block with a `// SAFETY: ...` comment.
  - If a specific lint genuinely does not apply, use a narrow `#[expect(clippy::..., reason = "...")]` on the smallest scope rather than disabling lints crate-wide.
- **CPU Targeting**: `.cargo/config.toml` sets portable SIMD baselines per OS/arch (`apple-m1` on macOS ARM64, `x86-64-v3` on x86_64 macOS/Windows/Linux, `+neon` on AArch64 Windows/Linux). Never hardcode `target-cpu=native` in `.cargo/config.toml` (it breaks distributed CI binaries); local machine-optimized builds opt in via `GUITARIST_NATIVE_CPU=1` or `npm run install -- --native-cpu`.
- **Cross-Platform Parity**:
  - Suppress Windows console windows (`CREATE_NO_WINDOW`) on every background `Command` invocation.
  - Check both `#[cfg(target_os = "windows")]` and `#[cfg(not(target_os = "windows"))]` paths when touching `src-tauri/src/audio/`.
  - Never use POSIX-only shell syntax in `package.json` scripts or `scripts/*.mjs`.

## Frontend & Python Verification

- If touching `src/` or `scripts/`: run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`.
- If touching `src-tauri/tracks-engine/`: run `pytest -q` in `src-tauri/tracks-engine`.

## Mobile Fixed-Nav & Scroll Clearance

- On portrait mobile (`<= 900px`), `AppShell` renders a fixed bottom navigation bar (`nav[data-mobile-nav="true"]`, `z-index: var(--z-nav)`). Any in-flow `position: sticky` or anchored scrollable drawer/dropdown painted below `--z-nav` **MUST NEVER** rely solely on a static `dvh`/`rem` `max-block-size` (especially with `overscroll-behavior: contain`), because headers, `GlobalRigBar`, and `UpdateBanner` shift the drawer downward at `scrollY = 0` and trap bottom controls underneath the fixed menu.
- Always include `var(--nav-mobile-height)` and `var(--safe-bottom)` in the CSS fallback **and** constrain the open scroll container dynamically with `useViewportClearanceMaxHeight` (`src/utils/useViewportClearanceMaxHeight.ts`) so its bottom edge stays strictly above `nav[data-mobile-nav="true"]` (and `--safe-bottom` in phone landscape) at every scroll position.
- Whenever adding or modifying a mobile drawer, sheet, or bottom-edge control, verify in Playwright on mobile portrait (`393x852`, `hasTouch: true`, with `GlobalRigBar` / page header present at `scrollY = 0`) that scrolling to the bottom leaves the last interactive control fully above `nav[data-mobile-nav="true"]` and hit-testable via `document.elementFromPoint`.
