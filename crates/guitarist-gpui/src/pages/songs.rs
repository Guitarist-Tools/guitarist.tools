//! Songs Studio (Multi-Track Stem Mixer on Desktop; Desktop-Only gate card on Web & Mobile)
//! matching `songs-dark.png` 1:1.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};

use crate::app::GuitaristGpuiApp;
use crate::components::charts::render_stem_waveform;
use crate::components::controls::{
    accent_badge, info_badge, primary_btn_visual, secondary_btn_visual, segment_item_visual,
};
use crate::shell::Route;
use crate::theme::{ThemeTokens, elevated_card, eyebrow_text, page_title, panel_card};

/// Renders either the full Desktop Songs Studio stem mixer or the exact Web/Mobile constrained card.
pub fn render_songs_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    if !app.capabilities.is_track_extraction_available {
        return render_desktop_only_songs_gate(t, cx);
    }
    render_desktop_songs_studio(t, app, cx)
}

#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Desktop-Only Songs gate"
)]
fn render_desktop_only_songs_gate(t: &ThemeTokens, cx: &Context<'_, GuitaristGpuiApp>) -> Div {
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
                .min_w(px(240.0))
                .flex()
                .flex_col()
                .gap(px(4.0))
                .child(eyebrow_text(t, "Studio · Desktop-Only Multi-Track Songs"))
                .child(page_title(t, "Songs"))
                .child(
                    div()
                        .text_size(px(13.0))
                        .text_color(t.text_secondary)
                        .child("Isolate vocals, drums, bass, full guitar, lead & rhythm guitar, piano, and other instruments directly on your machine with BS-RoFormer & HT-Demucs 6-Stem."),
                ),
        )
        .child(div().flex_shrink_0().child(info_badge(t, "Desktop Only")));

    let feature_card = |title: &'static str, body: &'static str| {
        elevated_card(t)
            .flex_1()
            .min_w(px(0.0))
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

    let gate_card = panel_card(t)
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
                        .bg(t.surface_elevated)
                        .border_1()
                        .border_color(t.border_subtle)
                        .flex()
                        .items_center()
                        .justify_center()
                        .child(
                            div()
                                .w(px(18.0))
                                .h(px(13.0))
                                .rounded(px(2.5))
                                .border_2()
                                .border_color(t.accent_primary),
                        ),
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
                                .child("Songs requires the Guitarist Tools Desktop App"),
                        )
                        .child(
                            div()
                                .text_size(px(12.5))
                                .text_color(t.text_secondary)
                                .child("Stem separation is disabled in the browser & mobile versions because running neural separation models and storing lossless multi-track WAV stems requires native desktop hardware and local filesystem storage."),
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
                .child(feature_card(
                    "Local Neural Inference (MPS / CoreML / CUDA / CPU)",
                    "Separating a full track with UVR MDX-Net HQ4, BS-RoFormer, HT-Demucs 6-Stem, and Lead/Rhythm guitar splitting exceeds browser memory and WebAssembly compute limits.",
                ))
                .child(feature_card(
                    "Portable Local Filesystem Storage",
                    "Each separated song produces 6–8 stereo WAV or 320 kbps MP3 stems (often 250–600 MB per song), saved into your Desktop data folder for instant DAW reuse and easy backups.",
                ))
                .child(feature_card(
                    "Zero-Latency Native Audio Integration",
                    "The Desktop app pairs Track Extraction with low-latency CoreAudio / WASAPI / ALSA interface support and offline JSON + audio folder backups.",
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
                    "↓  Download Desktop App (macOS / Windows / Linux)",
                ))
                .child(
                    div()
                        .id("songs-gate-open-tabs")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.set_route(Route::Tabs, cx)))
                        .child(secondary_btn_visual(t, "Open Tabs (Available on Web)")),
                ),
        );

    div()
        .w_full()
        .max_w(px(1060.0))
        .mx_auto()
        .flex()
        .flex_col()
        .gap(px(16.0))
        .child(header)
        .child(gate_card)
}

#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Desktop Songs stem mixer"
)]
fn render_desktop_songs_studio(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let song = &app.song_project;
    let playhead_pct = (song.playhead_secs / song.duration_secs.max(1.0)).clamp(0.0, 1.0);

    let mut stem_rows = div().w_full().flex().flex_col().gap(px(8.0));
    for (idx, stem) in song.stems.iter().enumerate() {
        let stem_idx = idx;
        stem_rows = stem_rows.child(
            div()
                .w_full()
                .p(px(10.0))
                .rounded(px(7.0))
                .bg(t.surface_elevated)
                .border_1()
                .border_color(t.border_subtle)
                .flex()
                .flex_row()
                .items_center()
                .gap(px(12.0))
                .child(
                    div()
                        .w(px(110.0))
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(
                            div()
                                .size(px(8.0))
                                .rounded(px(4.0))
                                .bg(gpui::rgb(stem.color_hex)),
                        )
                        .child(
                            div()
                                .text_size(px(12.5))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(stem.label.clone())),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(4.0))
                        .child(
                            div()
                                .id(SharedString::from(format!("stem-mute-{idx}")))
                                .cursor_pointer()
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    if let Some(st) = this.song_project.stems.get_mut(stem_idx) {
                                        st.muted = !st.muted;
                                    }
                                    cx.notify();
                                }))
                                .child(segment_item_visual(t, "M", stem.muted, false)),
                        )
                        .child(
                            div()
                                .id(SharedString::from(format!("stem-solo-{idx}")))
                                .cursor_pointer()
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    if let Some(st) = this.song_project.stems.get_mut(stem_idx) {
                                        st.soloed = !st.soloed;
                                    }
                                    cx.notify();
                                }))
                                .child(segment_item_visual(t, "S", stem.soloed, false)),
                        ),
                )
                .child(render_stem_waveform(t, stem, playhead_pct)),
        );
    }

    let mut sections_row = div().flex().flex_row().flex_wrap().gap(px(8.0));
    for sec in &song.sections {
        let start = sec.start_secs;
        let end = sec.end_secs;
        sections_row = sections_row.child(
            div()
                .id(SharedString::from(format!("song-sec-{}", sec.id)))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.song_project.loop_start_secs = start;
                    this.song_project.loop_end_secs = end;
                    this.song_project.playhead_secs = start;
                    this.song_project.loop_enabled = true;
                    cx.notify();
                }))
                .child(secondary_btn_visual(
                    t,
                    format!(
                        "⚑ {} ({:.0}s–{:.0}s)",
                        sec.name, sec.start_secs, sec.end_secs
                    ),
                )),
        );
    }

    div()
        .w_full()
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_end()
                .justify_between()
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(4.0))
                        .child(eyebrow_text(
                            t,
                            "Studio · Local Multi-Track Songs & Stem Mixer",
                        ))
                        .child(page_title(t, song.title.clone())),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(8.0))
                        .child(accent_badge(t, format!("{} BPM", song.bpm)))
                        .child(secondary_btn_visual(
                            t,
                            format!("Speed {:.0}%", song.playback_rate * 100.0),
                        ))
                        .child(
                            div()
                                .id("song-play-toggle")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.song_project.playing = !this.song_project.playing;
                                    cx.notify();
                                }))
                                .child(primary_btn_visual(
                                    t,
                                    if song.playing {
                                        "⏸ Pause"
                                    } else {
                                        "▷ Play Stems"
                                    },
                                )),
                        ),
                ),
        )
        .child(
            panel_card(t)
                .flex()
                .flex_col()
                .gap(px(10.0))
                .child(
                    div()
                        .text_size(px(12.5))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_secondary)
                        .child("Saved Song Markers & A/B Practice Loops"),
                )
                .child(sections_row),
        )
        .child(
            panel_card(t)
                .flex()
                .flex_col()
                .gap(px(10.0))
                .child(
                    div()
                        .text_size(px(13.5))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_primary)
                        .child("6-Stem Isolation Mixer (HT-Demucs / BS-RoFormer)"),
                )
                .child(stem_rows),
        )
}
