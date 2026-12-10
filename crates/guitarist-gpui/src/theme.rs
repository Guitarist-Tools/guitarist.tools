//! Exact Studio Precision (Linear / Vercel Geist) Light & Dark design tokens ported 1:1 from
//! `src/styles/tokens/primitives.css`, `semantic.css`, and `components.css`.

use gpui::{BoxShadow, Div, FontWeight, Hsla, Pixels, div, point, prelude::*, px, rgb, rgba};

/// Primary bundled UI sans-serif font (SIL OFL 1.1), matching the React app's `--font-sans`.
pub const UI_FONT: &str = "Inter";
/// Bundled technical monospace font (SIL OFL 1.1), matching the React app's `--font-mono`.
pub const MONO_FONT: &str = "JetBrains Mono";

/// Active visual theme mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ThemeMode {
    Dark,
    Light,
}

impl ThemeMode {
    #[must_use]
    pub const fn toggle(self) -> Self {
        match self {
            Self::Dark => Self::Light,
            Self::Light => Self::Dark,
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::Dark => "Dark",
            Self::Light => "Light",
        }
    }
}

/// Complete Studio Precision semantic color tokens in GPUI `Hsla`.
#[derive(Debug, Clone, Copy)]
pub struct ThemeTokens {
    pub mode: ThemeMode,
    pub surface_canvas: Hsla,
    pub surface_panel: Hsla,
    pub surface_elevated: Hsla,
    pub surface_sunken: Hsla,
    pub surface_rail: Hsla,
    pub border_subtle: Hsla,
    pub border_strong: Hsla,
    pub text_primary: Hsla,
    pub text_secondary: Hsla,
    pub text_muted: Hsla,
    pub btn_primary_bg: Hsla,
    pub btn_primary_text: Hsla,
    pub accent_primary: Hsla,
    pub accent_soft: Hsla,
    pub accent_contrast: Hsla,
    pub status_success: Hsla,
    pub status_success_soft: Hsla,
    pub status_warning: Hsla,
    pub status_warning_soft: Hsla,
    pub status_danger: Hsla,
    pub status_danger_soft: Hsla,
    pub status_info: Hsla,
    pub status_info_soft: Hsla,
    pub nav_active_bg: Hsla,
    pub fretboard_wood: Hsla,
    pub fretboard_wire: Hsla,
    pub fretboard_nut: Hsla,
    pub fretboard_inlay: Hsla,
    pub fretboard_string: Hsla,
    pub fretboard_scale_bg: Hsla,
}

impl ThemeTokens {
    pub fn for_mode(mode: ThemeMode) -> Self {
        match mode {
            ThemeMode::Dark => Self::dark(),
            ThemeMode::Light => Self::light(),
        }
    }

    pub fn dark() -> Self {
        Self {
            mode: ThemeMode::Dark,
            surface_canvas: rgb(0x0009_090b).into(),
            surface_panel: rgb(0x0011_1114).into(),
            surface_elevated: rgb(0x0016_161a).into(),
            surface_sunken: rgb(0x0006_0608).into(),
            surface_rail: rgb(0x000d_0d10).into(),
            border_subtle: rgba(0xffff_ff14).into(),
            border_strong: rgba(0xffff_ff29).into(),
            text_primary: rgb(0x00f4_f4f5).into(),
            text_secondary: rgb(0x00a1_a1aa).into(),
            text_muted: rgb(0x008c_8c9c).into(),
            btn_primary_bg: rgb(0x00f4_f4f5).into(),
            btn_primary_text: rgb(0x0009_090b).into(),
            accent_primary: rgb(0x007a_85ff).into(),
            accent_soft: rgba(0x7a85_ff24).into(),
            accent_contrast: rgb(0x0009_090b).into(),
            status_success: rgb(0x0034_d399).into(),
            status_success_soft: rgba(0x34d3_9922).into(),
            status_warning: rgb(0x00fb_bf24).into(),
            status_warning_soft: rgba(0xfcd3_4d21).into(),
            status_danger: rgb(0x00f8_7171).into(),
            status_danger_soft: rgba(0xf871_711f).into(),
            status_info: rgb(0x0038_bdf8).into(),
            status_info_soft: rgba(0x38bd_f822).into(),
            nav_active_bg: rgba(0xf4f4_f514).into(),
            fretboard_wood: rgb(0x000f_0f12).into(),
            fretboard_wire: rgb(0x002c_2c34).into(),
            fretboard_nut: rgb(0x00d4_d4d8).into(),
            fretboard_inlay: rgb(0x0023_232a).into(),
            fretboard_string: rgb(0x0084_8494).into(),
            fretboard_scale_bg: rgb(0x0025_252d).into(),
        }
    }

    pub fn light() -> Self {
        Self {
            mode: ThemeMode::Light,
            surface_canvas: rgb(0x00fa_fafa).into(),
            surface_panel: rgb(0x00ff_ffff).into(),
            surface_elevated: rgb(0x00f4_f4f5).into(),
            surface_sunken: rgb(0x00f4_f4f5).into(),
            surface_rail: rgb(0x00f4_f4f6).into(),
            border_subtle: rgba(0x0909_0b14).into(),
            border_strong: rgba(0x0909_0b29).into(),
            text_primary: rgb(0x0009_090b).into(),
            text_secondary: rgb(0x0052_525b).into(),
            text_muted: rgb(0x005b_5b66).into(),
            btn_primary_bg: rgb(0x0017_1717).into(),
            btn_primary_text: rgb(0x00ff_ffff).into(),
            accent_primary: rgb(0x004f_46e5).into(),
            accent_soft: rgba(0x4f46_e51a).into(),
            accent_contrast: rgb(0x00ff_ffff).into(),
            status_success: rgb(0x0004_7857).into(),
            status_success_soft: rgba(0x0478_571a).into(),
            status_warning: rgb(0x00b4_5309).into(),
            status_warning_soft: rgba(0xd977_061c).into(),
            status_danger: rgb(0x00b9_1c1c).into(),
            status_danger_soft: rgba(0xdc26_2617).into(),
            status_info: rgb(0x0003_69a1).into(),
            status_info_soft: rgba(0x0284_c71a).into(),
            nav_active_bg: rgba(0x0909_0b13).into(),
            fretboard_wood: rgb(0x00f4_f4f5).into(),
            fretboard_wire: rgb(0x00c4_c4cc).into(),
            fretboard_nut: rgb(0x003f_3f46).into(),
            fretboard_inlay: rgb(0x00d4_d4d8).into(),
            fretboard_string: rgb(0x0071_717a).into(),
            fretboard_scale_bg: rgb(0x00e4_e4e7).into(),
        }
    }
}

/// Standard Studio Precision panel card (`--surface-panel`, 1px `--border-subtle`, 8px radius).
pub fn panel_card(t: &ThemeTokens) -> Div {
    div()
        .w_full()
        .bg(t.surface_panel)
        .border_1()
        .border_color(t.border_subtle)
        .rounded(px(8.0))
        .p(px(16.0))
}

/// Elevated subtle container card (`--surface-elevated`).
pub fn elevated_card(t: &ThemeTokens) -> Div {
    div()
        .bg(t.surface_elevated)
        .border_1()
        .border_color(t.border_subtle)
        .rounded(px(6.0))
        .p(px(12.0))
}

/// Uppercase muted mono eyebrow label (`Daily Focus & Active Routine`, etc.).
pub fn eyebrow_text(t: &ThemeTokens, label: impl Into<gpui::SharedString>) -> Div {
    div()
        .font_family("JetBrains Mono")
        .text_size(px(11.0))
        .text_color(t.text_muted)
        .child(label.into())
}

/// Standard 24px bold page heading matching `guitarist.tools`.
pub fn page_title(t: &ThemeTokens, title: impl Into<gpui::SharedString>) -> Div {
    div()
        .text_size(px(24.0))
        .font_weight(FontWeight::BOLD)
        .text_color(t.text_primary)
        .child(title.into())
}

/// Subtle panel shadow used on popovers, hardware blocks, and floating overlays.
pub fn shadow_md(mode: ThemeMode) -> Vec<BoxShadow> {
    let color = match mode {
        ThemeMode::Dark => rgba(0x0000_005c).into(),
        ThemeMode::Light => rgba(0x0909_0b17).into(),
    };
    vec![BoxShadow {
        color,
        offset: point(px(0.0), px(4.0)),
        blur_radius: px(14.0),
        spread_radius: px(0.0),
        inset: false,
    }]
}

/// Standard horizontal divider line (`1px` subtle border).
pub fn divider_h(t: &ThemeTokens) -> Div {
    div().w_full().h(px(1.0)).bg(t.border_subtle)
}

/// Standard vertical divider line (`1px` subtle border).
pub fn divider_v(t: &ThemeTokens, height: Pixels) -> Div {
    div().w(px(1.0)).h(height).bg(t.border_subtle)
}
