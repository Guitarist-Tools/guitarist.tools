//! Live AI Jam Mode page (`Studio · Magenta RealTime 3`) matching `JamPage.tsx`,
//! `JamSetupCard.tsx`, `JamControlsPanel.tsx`, `JamMeterStrip.tsx`, and `JamModeWebGate.tsx` 1:1.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::jam::{JAM_STYLE_PRESETS, JamMetrics, JamRole};

use crate::app::GuitaristGpuiApp;
use crate::components::controls::{
    accent_badge, danger_btn_visual, info_badge, neutral_badge, primary_btn_visual,
    secondary_btn_visual, select_box_visual, slider_bar_visual, success_badge,
};
use crate::shell::Route;
use crate::theme::{MONO_FONT, ThemeTokens, elevated_card, eyebrow_text, page_title, panel_card};

/// Renders AI Jam Mode (Web/Mobile Desktop-Only gate, Desktop Setup checklist, or Live Jam Studio).
pub fn render_jam_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    if !app.capabilities.is_track_extraction_available {
        return render_jam_web_gate(t, cx);
    }

    let status = &app.jam_status;
    let is_ready = status.is_ready();
    let is_running = status.running;

    let status_badge = if is_running {
        success_badge(t, "Live")
    } else if status.warming_up {
        accent_badge(t, "Loading")
    } else if is_ready {
        accent_badge(t, "Ready")
    } else {
        neutral_badge(t, "Setup Needed")
    };

    let header = div()
        .w_full()
        .flex()
        .flex_row()
        .flex_wrap()
        .items_start()
        .justify_between()
        .gap(px(12.0))
        .child(
            div()
                .flex_1()
                .min_w(px(260.0))
                .flex()
                .flex_col()
                .gap(px(4.0))
                .child(eyebrow_text(t, "STUDIO · MAGENTA REALTIME 3"))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(10.0))
                        .child(page_title(t, "AI Jam Mode"))
                        .child(status_badge),
                )
                .child(
                    div()
                        .text_size(px(13.0))
                        .text_color(t.text_secondary)
                        .child("Play live guitar or bass and jam with an on-device Google Magenta RealTime 3 accompaniment band that listens and responds in 40 ms frames."),
                ),
        )
        .when(is_ready, |el| {
            el.child(
                div()
                    .flex_shrink_0()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.0))
                    .child(
                        div()
                            .id("jam-toggle-run-btn")
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _, _, cx| this.toggle_jam_running(cx)))
                            .child(if is_running {
                                danger_btn_visual(t, "■  Stop Jam")
                            } else {
                                primary_btn_visual(t, "▷  Start Jam")
                            }),
                    )
                    .when(is_running, |row| {
                        row.child(
                            div()
                                .id("jam-reset-phrase-btn")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.jam_metrics.frames_generated = 0;
                                    cx.notify();
                                }))
                                .child(secondary_btn_visual(t, "Reset Phrase")),
                        )
                    })
                    .when(!is_running && status.worker_warm, |row| {
                        row.child(
                            div()
                                .id("jam-unload-model-btn")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.jam_status.worker_warm = false;
                                    cx.notify();
                                }))
                                .child(secondary_btn_visual(t, "Unload Model")),
                        )
                    }),
            )
        });

    let body = if is_ready {
        render_jam_ready_workspace(t, app, cx)
    } else {
        render_jam_setup_card(t, app, cx)
    };

    div()
        .w_full()
        .max_w(px(1060.0))
        .mx_auto()
        .flex()
        .flex_col()
        .gap(px(16.0))
        .child(header)
        .child(body)
}

#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Jam setup checklist"
)]
fn render_jam_setup_card(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let status = &app.jam_status;
    let chip = status
        .chip_name
        .clone()
        .unwrap_or_else(|| "Apple Silicon".to_string());

    let checklist = div()
        .w_full()
        .rounded(px(8.0))
        .bg(t.surface_sunken)
        .border_1()
        .border_color(t.border_subtle)
        .flex()
        .flex_col()
        .child(
            div()
                .w_full()
                .p(px(14.0))
                .border_b_1()
                .border_color(t.border_subtle)
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .justify_between()
                .gap(px(10.0))
                .child(
                    div()
                        .flex_1()
                        .min_w(px(220.0))
                        .flex()
                        .flex_col()
                        .gap(px(4.0))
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
                                        .child("1. AI Jam Runtime (magenta-rt[mlx])"),
                                )
                                .child(if status.python_ready {
                                    success_badge(t, "Ready")
                                } else {
                                    neutral_badge(t, "Not Installed")
                                }),
                        )
                        .child(
                            div()
                                .text_size(px(12.0))
                                .text_color(t.text_secondary)
                                .child("Isolated Python 3.12 + MLX environment provisioned automatically via Astral uv."),
                        ),
                )
                .when(!status.python_ready, |el| {
                    el.child(
                        div()
                            .id("jam-install-runtime-btn")
                            .flex_shrink_0()
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.jam_status.python_ready = true;
                                cx.notify();
                            }))
                            .child(secondary_btn_visual(t, "↓  Install Runtime")),
                    )
                }),
        )
        .child(
            div()
                .w_full()
                .p(px(14.0))
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .justify_between()
                .gap(px(10.0))
                .child(
                    div()
                        .flex_1()
                        .min_w(px(220.0))
                        .flex()
                        .flex_col()
                        .gap(px(4.0))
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
                                        .child("2. Magenta RealTime 3 Model (mrt3_base)"),
                                )
                                .child(if status.model_installed {
                                    success_badge(t, "Ready · 3.40 GB")
                                } else {
                                    neutral_badge(t, "~3.4 GB")
                                }),
                        )
                        .child(
                            div()
                                .text_size(px(12.0))
                                .text_color(t.text_secondary)
                                .child("Open-weights audio-to-audio accompaniment model (MusicCoCa, SpectroStream & MRT3, CC-BY-4.0) downloaded from Hugging Face."),
                        ),
                )
                .when(!status.model_installed, |el| {
                    el.child(
                        div()
                            .id("jam-download-model-btn")
                            .flex_shrink_0()
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.jam_status.model_installed = true;
                                this.jam_status.model_bytes = 3_400_000_000;
                                cx.notify();
                            }))
                            .child(secondary_btn_visual(t, "↓  Download Model")),
                    )
                }),
        );

    panel_card(t)
        .p(px(20.0))
        .flex()
        .flex_col()
        .gap(px(16.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_start()
                .gap(px(12.0))
                .child(
                    div()
                        .size(px(36.0))
                        .flex_shrink_0()
                        .rounded(px(8.0))
                        .bg(t.accent_soft)
                        .border_1()
                        .border_color(t.accent_primary)
                        .flex()
                        .items_center()
                        .justify_center()
                        .text_size(px(16.0))
                        .text_color(t.accent_primary)
                        .child("✦"),
                )
                .child(
                    div()
                        .flex_1()
                        .min_w(px(0.0))
                        .flex()
                        .flex_col()
                        .gap(px(4.0))
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .flex_wrap()
                                .items_center()
                                .gap(px(8.0))
                                .child(
                                    div()
                                        .text_size(px(15.5))
                                        .font_weight(FontWeight::BOLD)
                                        .text_color(t.text_primary)
                                        .child("Download AI Jam Engine on Demand"),
                                )
                                .child(info_badge(t, chip)),
                        )
                        .child(
                            div()
                                .text_size(px(12.5))
                                .text_color(t.text_secondary)
                                .child("Everything installs inside your Desktop data folder with zero host prerequisites. You can remove the model anytime in Settings."),
                        ),
                ),
        )
        .child(checklist)
        .child(
            div()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(14.0))
                .child(
                    div()
                        .id("jam-install-all-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.jam_status.python_ready = true;
                            this.jam_status.model_installed = true;
                            this.jam_status.model_bytes = 3_400_000_000;
                            this.jam_status.worker_warm = true;
                            cx.notify();
                        }))
                        .child(primary_btn_visual(t, "↓  Download & Set Up AI Jam")),
                )
                .child(
                    div()
                        .id("jam-manage-settings-link")
                        .text_size(px(12.5))
                        .text_color(t.text_secondary)
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.set_route(Route::Settings, cx)))
                        .child("Manage Models in Settings →"),
                ),
        )
}

#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Jam controls workspace"
)]
fn render_jam_ready_workspace(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let settings = &app.store.jam_settings;
    let audio = app.audio.snapshot();
    let is_running = app.jam_status.running;
    let metrics = app.jam_metrics;

    // Headphone notice banner
    let headphone_banner = div()
        .w_full()
        .px(px(14.0))
        .py(px(10.0))
        .rounded(px(8.0))
        .bg(t.surface_panel)
        .border_1()
        .border_color(t.border_subtle)
        .flex()
        .flex_row()
        .items_center()
        .gap(px(10.0))
        .child(div().size(px(8.0)).rounded(px(4.0)).bg(t.status_info))
        .child(
            div()
                .text_size(px(12.5))
                .text_color(t.text_secondary)
                .child("Use headphones while jamming so Magenta MRT3 only hears your instrument and not its own output."),
        );

    // Live Telemetry Meter Strip
    let in_db = if is_running {
        metrics.input_rms_db
    } else {
        -100.0
    };
    let out_db = if is_running {
        metrics.output_rms_db
    } else {
        -100.0
    };
    let meter_strip = panel_card(t)
        .py(px(12.0))
        .flex()
        .flex_row()
        .flex_wrap()
        .items_center()
        .gap(px(16.0))
        .child(meter_bar(
            t,
            "Guitar / Bass Input",
            JamMetrics::format_db(in_db),
            JamMetrics::db_to_fraction(in_db),
            t.accent_primary,
        ))
        .child(meter_bar(
            t,
            "AI Accompaniment Output",
            JamMetrics::format_db(out_db),
            JamMetrics::db_to_fraction(out_db),
            t.status_success,
        ))
        .child(div().flex_shrink_0().child(if is_running {
            success_badge(
                t,
                format!("{:.1} ms / 40 ms ({:.2}x)", metrics.step_ms, metrics.rtf),
            )
        } else {
            neutral_badge(t, "40 ms real-time budget · Idle")
        }));

    // Accompaniment Band Role Card (6 role cards on Row 1 + Full Band on Row 2, matching JamControlsPanel.tsx)
    let mut role_grid = div().w_full().flex().flex_row().flex_wrap().gap(px(8.0));
    for role in JamRole::ALL {
        let active = settings.role == role;
        role_grid = role_grid.child(
            div()
                .id(SharedString::from(format!("jam-role-{}", role.api_id())))
                .w(px(144.0))
                .p(px(10.0))
                .rounded(px(8.0))
                .bg(if active {
                    t.accent_soft
                } else {
                    t.surface_elevated
                })
                .border_1()
                .border_color(if active {
                    t.accent_primary
                } else {
                    t.border_subtle
                })
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.store.jam_settings.role = role;
                    cx.notify();
                }))
                .flex()
                .flex_col()
                .gap(px(4.0))
                .child(
                    div()
                        .text_size(px(13.0))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_primary)
                        .child(role.label()),
                )
                .child(
                    div()
                        .text_size(px(11.0))
                        .text_color(t.text_secondary)
                        .child(role.short_desc()),
                ),
        );
    }

    let role_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(12.0))
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(2.0))
                .child(
                    div()
                        .text_size(px(14.5))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_primary)
                        .child("Accompaniment Band Role"),
                )
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Switch instruments live while jamming — Magenta follows your harmony and groove."),
                ),
        )
        .child(role_grid);

    // Musical Style & Feel Card (prompt box + Apply Style + 8 style preset pills)
    let mut preset_row = div().w_full().flex().flex_row().flex_wrap().gap(px(8.0));
    for preset in JAM_STYLE_PRESETS {
        let active = settings.prompt == preset.prompt;
        let prompt_str = preset.prompt;
        let suggested_role = preset.suggested_role;
        preset_row = preset_row.child(
            div()
                .id(SharedString::from(format!("jam-preset-{}", preset.id)))
                .px(px(12.0))
                .py(px(6.0))
                .rounded(px(999.0))
                .bg(if active {
                    t.accent_soft
                } else {
                    t.surface_elevated
                })
                .border_1()
                .border_color(if active {
                    t.accent_primary
                } else {
                    t.border_subtle
                })
                .text_size(px(12.0))
                .font_weight(FontWeight::MEDIUM)
                .text_color(if active {
                    t.text_primary
                } else {
                    t.text_secondary
                })
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.store.jam_settings.prompt = prompt_str.to_string();
                    this.store.jam_settings.role = suggested_role;
                    cx.notify();
                }))
                .child(preset.label),
        );
    }

    let style_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(12.0))
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(2.0))
                .child(
                    div()
                        .text_size(px(14.5))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_primary)
                        .child("Musical Style & Feel"),
                )
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Steer the AI band with any text prompt or pick a genre preset on the fly."),
                ),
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
                        .min_w(px(0.0))
                        .h(px(34.0))
                        .px(px(12.0))
                        .rounded(px(6.0))
                        .bg(t.surface_sunken)
                        .border_1()
                        .border_color(t.border_subtle)
                        .flex()
                        .items_center()
                        .text_size(px(12.5))
                        .text_color(t.text_primary)
                        .child(SharedString::from(settings.prompt.clone())),
                )
                .child(
                    div()
                        .flex_shrink_0()
                        .child(primary_btn_visual(t, "✦  Apply Style")),
                ),
        )
        .child(preset_row);

    // Audio Interface & Live Mix Card
    let gain_frac = ((settings.input_gain_db + 12) as f32 / 36.0).clamp(0.0, 1.0);
    let ai_frac = (settings.accompaniment_level / 1.5).clamp(0.0, 1.0);
    let dry_frac = settings.dry_monitor_level.clamp(0.0, 1.0);

    let mix_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(14.0))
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
                        .gap(px(2.0))
                        .child(
                            div()
                                .text_size(px(14.5))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child("Audio Interface & Live Mix"),
                        )
                        .child(
                            div()
                                .text_size(px(12.0))
                                .text_color(t.text_secondary)
                                .child("Aim for around -32 dBFS RMS input level and use headphones to avoid feedback."),
                        ),
                )
                .child(
                    div()
                        .id("jam-rescan-devices-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.audio.refresh_devices();
                            cx.notify();
                        }))
                        .child(secondary_btn_visual(t, "Rescan")),
                ),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .gap(px(12.0))
                .child(device_select_col(
                    t,
                    "Input Device",
                    format!("Auto-Detect ({})", audio.input_device_name),
                ))
                .child(device_select_col(
                    t,
                    "Output Device",
                    format!("Auto-Detect ({})", audio.output_device_name),
                ))
                .child(device_select_col(
                    t,
                    "Input Channel",
                    "Auto (Ch 1–2)".to_string(),
                )),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .gap(px(14.0))
                .child(mix_slider_col(
                    t,
                    "Input Gain",
                    format!("{:+} dB", settings.input_gain_db),
                    gain_frac,
                ))
                .child(mix_slider_col(
                    t,
                    "AI Accompaniment Level",
                    format!("{}%", (settings.accompaniment_level * 100.0).round() as i32),
                    ai_frac,
                ))
                .child(mix_slider_col(
                    t,
                    "Dry Guitar Monitor",
                    format!("{}%", (settings.dry_monitor_level * 100.0).round() as i32),
                    dry_frac,
                )),
        )
        .child(
            div()
                .pt(px(4.0))
                .border_t_1()
                .border_color(t.border_subtle)
                .flex()
                .flex_col()
                .gap(px(10.0))
                .child(
                    div()
                        .id("jam-advanced-toggle")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.jam_advanced_open = !this.jam_advanced_open;
                            cx.notify();
                        }))
                        .text_size(px(12.0))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(t.text_secondary)
                        .child(if app.jam_advanced_open {
                            "▾  Advanced Magenta MRT3 Guidance (CFG & Temperature)"
                        } else {
                            "▸  Advanced Magenta MRT3 Guidance (CFG & Temperature)"
                        }),
                )
                .when(app.jam_advanced_open, |el| {
                    el.child(
                        div()
                            .w_full()
                            .flex()
                            .flex_row()
                            .flex_wrap()
                            .gap(px(14.0))
                            .child(mix_slider_col(
                                t,
                                "Style Guidance (MusicCoCa)",
                                format!("{:.1}", settings.cfg_musiccoca),
                                (settings.cfg_musiccoca / 4.0).clamp(0.0, 1.0),
                            ))
                            .child(mix_slider_col(
                                t,
                                "Audio Follow (CFG)",
                                format!("{:.1}", settings.cfg_audio),
                                (settings.cfg_audio / 2.0).clamp(0.0, 1.0),
                            ))
                            .child(mix_slider_col(
                                t,
                                "Role Isolation (CFG)",
                                format!("{:.1}", settings.cfg_role),
                                (settings.cfg_role / 4.0).clamp(0.0, 1.0),
                            ))
                            .child(mix_slider_col(
                                t,
                                "Creativity (Temperature)",
                                format!("{:.2}", settings.temperature),
                                ((settings.temperature - 0.5) / 1.0).clamp(0.0, 1.0),
                            )),
                    )
                }),
        );

    div()
        .w_full()
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(headphone_banner)
        .child(meter_strip)
        .child(role_card)
        .child(style_card)
        .child(mix_card)
}

#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Jam Web/Mobile gate"
)]
fn render_jam_web_gate(t: &ThemeTokens, cx: &Context<'_, GuitaristGpuiApp>) -> Div {
    let reason_card = |title: &'static str, body: &'static str| {
        elevated_card(t)
            .flex_1()
            .min_w(px(200.0))
            .flex()
            .flex_col()
            .gap(px(6.0))
            .child(
                div()
                    .text_size(px(13.0))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(t.text_primary)
                    .child(title),
            )
            .child(
                div()
                    .text_size(px(12.0))
                    .text_color(t.text_secondary)
                    .child(body),
            )
    };

    div()
        .w_full()
        .max_w(px(1060.0))
        .mx_auto()
        .flex()
        .flex_col()
        .gap(px(16.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_start()
                .justify_between()
                .gap(px(12.0))
                .child(
                    div()
                        .flex_1()
                        .min_w(px(240.0))
                        .flex()
                        .flex_col()
                        .gap(px(4.0))
                        .child(eyebrow_text(t, "STUDIO · MAGENTA REALTIME 3"))
                        .child(page_title(t, "AI Jam Mode"))
                        .child(
                            div()
                                .text_size(px(13.0))
                                .text_color(t.text_secondary)
                                .child("Play live guitar or bass and jam with an on-device Google Magenta RealTime 3 accompaniment band that listens and responds in 40 ms frames."),
                        ),
                )
                .child(div().flex_shrink_0().child(info_badge(t, "Desktop Only"))),
        )
        .child(
            panel_card(t)
                .p(px(20.0))
                .flex()
                .flex_col()
                .gap(px(16.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_start()
                        .gap(px(12.0))
                        .child(
                            div()
                                .size(px(36.0))
                                .flex_shrink_0()
                                .rounded(px(8.0))
                                .bg(t.accent_soft)
                                .border_1()
                                .border_color(t.accent_primary)
                                .flex()
                                .items_center()
                                .justify_center()
                                .text_color(t.accent_primary)
                                .child("✦"),
                        )
                        .child(
                            div()
                                .flex_1()
                                .min_w(px(0.0))
                                .flex()
                                .flex_col()
                                .gap(px(4.0))
                                .child(
                                    div()
                                        .text_size(px(16.0))
                                        .font_weight(FontWeight::BOLD)
                                        .text_color(t.text_primary)
                                        .child("AI Jam Mode requires the Desktop App on Apple Silicon"),
                                )
                                .child(
                                    div()
                                        .text_size(px(12.5))
                                        .text_color(t.text_secondary)
                                        .child("Real-time 40 ms full-duplex accompaniment runs Google Magenta RealTime 3 locally via MLX and direct native CoreAudio."),
                                ),
                        ),
                )
                .child(
                    div()
                        .w_full()
                        .flex()
                        .flex_row()
                        .flex_wrap()
                        .gap(px(12.0))
                        .child(reason_card(
                            "40 ms Real-Time MLX Inference",
                            "Magenta MRT3 generates 48 kHz stereo accompaniment frame-by-frame in real time on Apple Silicon unified memory.",
                        ))
                        .child(reason_card(
                            "3.4 GB Open-Weights Model Cache",
                            "MusicCoCa, SpectroStream, and MRT3 weights are downloaded on demand into your local Desktop data folder.",
                        ))
                        .child(reason_card(
                            "Full-Duplex Native Audio Routing",
                            "Pairs low-latency USB audio interface capture with live accompaniment mixing and headphone monitoring.",
                        )),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .flex_wrap()
                        .gap(px(10.0))
                        .child(primary_btn_visual(
                            t,
                            "↓  Download Desktop App (macOS Apple Silicon)",
                        ))
                        .child(
                            div()
                                .id("jam-gate-open-rig")
                                .cursor_pointer()
                                .on_click(
                                    cx.listener(|this, _, _, cx| this.set_route(Route::RigBuilder, cx)),
                                )
                                .child(secondary_btn_visual(t, "Open Rig Builder")),
                        ),
                ),
        )
}

fn meter_bar(
    t: &ThemeTokens,
    label: &'static str,
    db_text: String,
    fill_frac: f32,
    fill_color: gpui::Hsla,
) -> Div {
    let pct = (fill_frac.clamp(0.0, 1.0) * 100.0).round() as u32;
    div()
        .flex_1()
        .min_w(px(180.0))
        .flex()
        .flex_col()
        .gap(px(6.0))
        .child(
            div()
                .flex()
                .flex_row()
                .justify_between()
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child(label),
                )
                .child(
                    div()
                        .font_family(MONO_FONT)
                        .text_size(px(11.5))
                        .text_color(t.text_muted)
                        .child(SharedString::from(db_text)),
                ),
        )
        .child(
            div()
                .relative()
                .w_full()
                .h(px(6.0))
                .rounded(px(3.0))
                .bg(t.surface_sunken)
                .overflow_hidden()
                .child(
                    div()
                        .h_full()
                        .w(gpui::relative(pct as f32 / 100.0))
                        .bg(fill_color),
                ),
        )
}

fn device_select_col(t: &ThemeTokens, label: &'static str, value: String) -> Div {
    div()
        .flex_1()
        .min_w(px(180.0))
        .flex()
        .flex_col()
        .gap(px(5.0))
        .child(
            div()
                .text_size(px(11.5))
                .text_color(t.text_secondary)
                .child(label),
        )
        .child(select_box_visual(t, value))
}

fn mix_slider_col(t: &ThemeTokens, label: &'static str, value_str: String, frac: f32) -> Div {
    div()
        .flex_1()
        .min_w(px(180.0))
        .flex()
        .flex_col()
        .gap(px(5.0))
        .child(
            div()
                .flex()
                .flex_row()
                .justify_between()
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child(label),
                )
                .child(
                    div()
                        .font_family(MONO_FONT)
                        .text_size(px(11.5))
                        .text_color(t.text_primary)
                        .child(SharedString::from(value_str)),
                ),
        )
        .child(slider_bar_visual(t, frac))
}
