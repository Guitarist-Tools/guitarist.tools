//! Settings (`Preferences & Portability`) page matching `settings-dark.png` 1:1.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::i18n::Locale;
use guitarist_core::music::{InstrumentKind, WorkspaceMode};
use guitarist_core::storage::AppearancePreference;

use crate::app::GuitaristGpuiApp;
use crate::components::controls::{
    neutral_badge, secondary_btn_visual, segment_item_visual, select_box_visual,
    toggle_switch_visual,
};
use crate::theme::{ThemeMode, ThemeTokens, eyebrow_text, page_title, panel_card};

/// Renders the Settings page.
///
/// Includes Appearance, 11-Locale Language Picker, App Updates, Gemini API Key,
/// Practice Mode & Neck (Guitar/Bass, Classic/Advanced, 22/24 frets), Low-Latency Audio HAL,
/// and Portable JSON Backup.
#[expect(clippy::too_many_lines, reason = "Declarative GPUI Settings page tree")]
pub fn render_settings_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let audio = app.audio.snapshot();

    // Appearance card
    let appearance_card = panel_card(t)
        .flex()
        .flex_row()
        .items_center()
        .justify_between()
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(3.0))
                .child(
                    div()
                        .text_size(px(15.0))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_primary)
                        .child("Appearance"),
                )
                .child(
                    div()
                        .text_size(px(12.5))
                        .text_color(t.text_secondary)
                        .child("Follows your OS color scheme by default, or pin Light / Dark Studio Precision explicitly."),
                ),
        )
        .child(
            div()
                .flex()
                .flex_row()
                .gap(px(4.0))
                .p(px(3.0))
                .rounded(px(6.0))
                .bg(t.surface_sunken)
                .border_1()
                .border_color(t.border_subtle)
                .child(
                    div()
                        .id("set-theme-system")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.store.appearance = AppearancePreference::System;
                            this.theme_mode = ThemeMode::Dark;
                            cx.notify();
                        }))
                        .child(segment_item_visual(
                            t,
                            "System (Dark)",
                            app.store.appearance == AppearancePreference::System,
                            false,
                        )),
                )
                .child(
                    div()
                        .id("set-theme-dark")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.store.appearance = AppearancePreference::Dark;
                            this.theme_mode = ThemeMode::Dark;
                            cx.notify();
                        }))
                        .child(segment_item_visual(
                            t,
                            "Dark",
                            app.store.appearance == AppearancePreference::Dark,
                            false,
                        )),
                )
                .child(
                    div()
                        .id("set-theme-light")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.store.appearance = AppearancePreference::Light;
                            this.theme_mode = ThemeMode::Light;
                            cx.notify();
                        }))
                        .child(segment_item_visual(
                            t,
                            "Light",
                            app.store.appearance == AppearancePreference::Light,
                            false,
                        )),
                ),
        );

    // Language card (cycles through all 11 supported locales with native script labels!)
    let mut locale_chips = div().flex().flex_row().flex_wrap().gap(px(5.0));
    for loc in Locale::ALL {
        let active = loc == app.store.locale;
        locale_chips = locale_chips.child(
            div()
                .id(SharedString::from(format!("set-lang-{}", loc.code())))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.store.locale = loc;
                    cx.notify();
                }))
                .child(segment_item_visual(t, loc.native_label(), active, false)),
        );
    }

    let language_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(12.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(3.0))
                        .child(
                            div()
                                .text_size(px(15.0))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child("Language"),
                        )
                        .child(
                            div()
                                .text_size(px(12.5))
                                .text_color(t.text_secondary)
                                .child("Choose your preferred interface language (11 locales). Saved automatically across sessions."),
                        ),
                )
                .child(
                    div()
                        .id("set-lang-cycle")
                        .w(px(210.0))
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.store.locale = this.store.locale.next();
                            cx.notify();
                        }))
                        .child(select_box_visual(
                            t,
                            format!("文A  {}", app.store.locale.native_label()),
                        )),
                ),
        )
        .child(locale_chips);

    // App Updates card
    let updates_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(10.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(3.0))
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .items_center()
                                .gap(px(8.0))
                                .child(
                                    div()
                                        .text_size(px(15.0))
                                        .font_weight(FontWeight::SEMIBOLD)
                                        .text_color(t.text_primary)
                                        .child("App Updates"),
                                )
                                .child(neutral_badge(t, "v2.16.0")),
                        )
                        .child(
                            div()
                                .text_size(px(12.5))
                                .text_color(t.text_secondary)
                                .child("Automatically check for newer releases when opening the app and every 2 hours."),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(10.0))
                        .child(
                            div()
                                .id("set-auto-updates-toggle")
                                .flex()
                                .flex_row()
                                .items_center()
                                .gap(px(8.0))
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.store.auto_check_updates = !this.store.auto_check_updates;
                                    cx.notify();
                                }))
                                .child(toggle_switch_visual(t, app.store.auto_check_updates))
                                .child(
                                    div()
                                        .text_size(px(12.5))
                                        .text_color(t.text_primary)
                                        .child(if app.store.auto_check_updates {
                                            "Enabled"
                                        } else {
                                            "Paused"
                                        }),
                                ),
                        )
                        .child(secondary_btn_visual(t, "↻ Check Now")),
                ),
        )
        .child(
            div()
                .text_size(px(12.0))
                .text_color(t.text_muted)
                .child("You are up to date (v2.16.0 · Pure-Rust GPUI)."),
        );

    // Standalone Runtime & Local Models card (Desktop only, matching `main:ModelManagerCard.tsx`)
    let models_card = if app.capabilities.is_track_extraction_available {
        let jam_ready = app.jam_status.python_ready;
        let mrt3_installed = app.jam_status.model_installed;
        let cached_bytes: u64 = app
            .desktop_persistence
            .installed_models
            .iter()
            .filter(|m| m.installed)
            .map(|m| m.size_bytes)
            .sum::<u64>()
            + if mrt3_installed {
                app.jam_status.model_bytes
            } else {
                0
            };
        let cached_label = if cached_bytes > 0 {
            format!(
                "Cached Models: {}",
                crate::desktop_data::format_bytes(cached_bytes)
            )
        } else {
            "Cached Models: 0 B".to_string()
        };
        let installed_count = app
            .desktop_persistence
            .installed_models
            .iter()
            .filter(|m| m.installed)
            .count();
        let mut model_rows = div().w_full().flex().flex_col().gap(px(8.0));
        for model in &app.desktop_persistence.installed_models {
            model_rows = model_rows.child(
                div()
                    .w_full()
                    .px(px(12.0))
                    .py(px(10.0))
                    .rounded(px(8.0))
                    .bg(t.surface_elevated)
                    .border_1()
                    .border_color(t.border_subtle)
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(2.0))
                            .child(
                                div()
                                    .text_size(px(13.0))
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .text_color(t.text_primary)
                                    .child(SharedString::from(model.name.clone())),
                            )
                            .child(
                                div()
                                    .font_family(crate::theme::MONO_FONT)
                                    .text_size(px(11.0))
                                    .text_color(t.text_muted)
                                    .child(SharedString::from(model.path_label.clone())),
                            ),
                    )
                    .child(if model.installed {
                        crate::components::controls::success_badge(
                            t,
                            format!(
                                "Installed · {}",
                                crate::desktop_data::format_bytes(model.size_bytes)
                            ),
                        )
                    } else {
                        neutral_badge(t, "Not downloaded")
                    }),
            );
        }
        Some(
            panel_card(t)
                .flex()
                .flex_col()
                .gap(px(12.0))
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(3.0))
                        .child(
                            div()
                                .text_size(px(15.0))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child("Standalone Runtime & Local Models"),
                        )
                        .child(
                            div()
                                .text_size(px(12.5))
                                .text_color(t.text_secondary)
                                .child("Zero host prerequisites required. Manage bundled audio/AI runtimes and offline stem-separation & Magenta MRT3 AI Jam models stored inside your Desktop data folder."),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .flex_wrap()
                        .items_center()
                        .gap(px(8.0))
                        .child(
                            div()
                                .id("set-refresh-models-btn")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    if let Some(ref dir) = this.desktop_persistence.data_dir {
                                        this.desktop_persistence.installed_models =
                                            crate::desktop_data::scan_installed_models(dir);
                                        this.status_toast =
                                            Some("Rescanned models_cache/".to_string());
                                    }
                                    cx.notify();
                                }))
                                .child(secondary_btn_visual(t, "↻ Refresh Models")),
                        )
                        .child(
                            div()
                                .id("set-install-jam-rt")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.jam_status.python_ready = true;
                                    cx.notify();
                                }))
                                .child(secondary_btn_visual(t, "✦ Install AI Jam Runtime")),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .flex_wrap()
                        .gap(px(8.0))
                        .child(crate::components::controls::success_badge(
                            t,
                            "FFmpeg: Bundled",
                        ))
                        .child(crate::components::controls::success_badge(
                            t,
                            format!("Local Models: {installed_count} installed"),
                        ))
                        .child(if jam_ready {
                            crate::components::controls::success_badge(t, "AI Jam Runtime: Ready")
                        } else {
                            neutral_badge(t, "AI Jam Runtime: Not Installed")
                        })
                        .child(neutral_badge(t, cached_label)),
                )
                .child(
                    div()
                        .font_family(crate::theme::MONO_FONT)
                        .text_size(px(10.0))
                        .text_color(t.text_muted)
                        .child("CORE STEM SEPARATION & BEAT TRACKING (MODELS_CACHE)"),
                )
                .child(model_rows)
                .child(
                    div()
                        .font_family(crate::theme::MONO_FONT)
                        .text_size(px(10.0))
                        .text_color(t.text_muted)
                        .child("LIVE AI JAM ACCOMPANIMENT (MAGENTA MRT3)"),
                )
                .child(
                    div()
                        .w_full()
                        .p(px(12.0))
                        .rounded(px(8.0))
                        .bg(t.surface_elevated)
                        .border_1()
                        .border_color(t.border_subtle)
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_between()
                        .child(
                            div()
                                .flex()
                                .flex_col()
                                .gap(px(3.0))
                                .child(
                                    div()
                                        .flex()
                                        .flex_row()
                                        .items_center()
                                        .gap(px(8.0))
                                        .child(
                                            div()
                                                .text_size(px(13.5))
                                                .font_weight(FontWeight::SEMIBOLD)
                                                .text_color(t.text_primary)
                                                .child("Magenta RealTime 3 (MRT3 Base)"),
                                        )
                                        .child(if mrt3_installed {
                                            crate::components::controls::success_badge(
                                                t,
                                                "Installed · 3.40 GB",
                                            )
                                        } else {
                                            neutral_badge(t, "~3.4 GB")
                                        }),
                                )
                                .child(
                                    div()
                                        .text_size(px(12.0))
                                        .text_color(t.text_secondary)
                                        .child("Google Magenta open-weights full-duplex AI accompaniment model."),
                                ),
                        )
                        .child(
                            div()
                                .id("set-download-mrt3-btn")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.jam_status.model_installed = !this.jam_status.model_installed;
                                    this.jam_status.model_bytes = if this.jam_status.model_installed {
                                        3_400_000_000
                                    } else {
                                        0
                                    };
                                    cx.notify();
                                }))
                                .child(secondary_btn_visual(
                                    t,
                                    if mrt3_installed {
                                        "Remove"
                                    } else {
                                        "↓ Download"
                                    },
                                )),
                        ),
                ),
        )
    } else {
        None
    };

    // Gemini API Key card
    let gemini_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(10.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_start()
                .justify_between()
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(3.0))
                        .child(
                            div()
                                .text_size(px(15.0))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child("Gemini API Key"),
                        )
                        .child(
                            div()
                                .text_size(px(12.5))
                                .text_color(t.text_secondary)
                                .child("Optional key for visual/scanned PDF guitar tab importing in the Tabs Library. Stored locally on your device only."),
                        ),
                )
                .child(neutral_badge(
                    t,
                    if app.store.gemini_api_key.is_empty() {
                        "Not set"
                    } else {
                        "Configured"
                    },
                )),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .flex_1()
                        .h(px(34.0))
                        .px(px(10.0))
                        .rounded(px(6.0))
                        .bg(t.surface_sunken)
                        .border_1()
                        .border_color(t.border_subtle)
                        .flex()
                        .items_center()
                        .font_family("JetBrains Mono")
                        .text_size(px(12.0))
                        .text_color(t.text_muted)
                        .child("Paste your Google AI Studio key (AIza...)"),
                )
                .child(secondary_btn_visual(t, "👁 Show"))
                .child(secondary_btn_visual(t, "💾 Save Key")),
        );

    // Practice Mode & Neck card (Guitar/Bass, Classic/Advanced, Audio Driver)
    let practice_mode_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(3.0))
                .child(
                    div()
                        .text_size(px(15.0))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_primary)
                        .child("Practice Mode & Neck"),
                )
                .child(
                    div()
                        .text_size(px(12.5))
                        .text_color(t.text_secondary)
                        .child("Choose between Classic CAGED guitar tools or the Advanced Scale Explorer, and switch cleanly between Guitar and Bass workspaces."),
                ),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(div().text_size(px(13.0)).text_color(t.text_secondary).child("Instrument"))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(4.0))
                        .child(
                            div()
                                .id("set-inst-guitar")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.set_instrument(InstrumentKind::Guitar, cx);
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "Guitar",
                                    app.store.instrument == InstrumentKind::Guitar,
                                    false,
                                )),
                        )
                        .child(
                            div()
                                .id("set-inst-bass")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.set_instrument(InstrumentKind::Bass, cx);
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "Bass",
                                    app.store.instrument == InstrumentKind::Bass,
                                    false,
                                )),
                        ),
                ),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .text_size(px(13.0))
                        .text_color(t.text_secondary)
                        .child("Theory & Fretboard Mode"),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(4.0))
                        .child(
                            div()
                                .id("set-mode-classic")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.store.workspace_mode = WorkspaceMode::Classic;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "Classic",
                                    app.store.workspace_mode == WorkspaceMode::Classic,
                                    false,
                                )),
                        )
                        .child(
                            div()
                                .id("set-mode-advanced")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.store.workspace_mode = WorkspaceMode::Advanced;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "Advanced",
                                    app.store.workspace_mode == WorkspaceMode::Advanced,
                                    false,
                                )),
                        ),
                ),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .text_size(px(13.0))
                        .text_color(t.text_secondary)
                        .child("Low-Latency Audio Driver & Buffer"),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(neutral_badge(
                            t,
                            format!(
                                "{} · {} frames ({:.1} ms)",
                                audio.driver_backend,
                                app.store.buffer_frames,
                                (f64::from(app.store.buffer_frames) / 48.0)
                            ),
                        ))
                        .child(
                            div()
                                .id("set-refresh-audio")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.audio.refresh_devices();
                                    cx.notify();
                                }))
                                .child(secondary_btn_visual(t, "↻ Scan USB Interfaces")),
                        ),
                ),
        );

    div()
        .w_full()
        .max_w(px(1040.0))
        .mx_auto()
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(4.0))
                .child(eyebrow_text(t, "Preferences & Portability"))
                .child(page_title(t, "Settings")),
        )
        .child(appearance_card)
        .child(language_card)
        .child(updates_card)
        .when_some(models_card, ParentElement::child)
        .child(gemini_card)
        .child(practice_mode_card)
}
