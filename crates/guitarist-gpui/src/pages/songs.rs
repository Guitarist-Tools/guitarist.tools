//! Songs Studio (Real Local Multi-Track Songs Library & 8-Stem Mixer on Desktop;
//! Desktop-Only gate card on Web & Mobile) matching `songs-dark.png` 1:1.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};

use crate::app::GuitaristGpuiApp;
use crate::components::charts::render_stem_waveform;
use crate::components::controls::{
    accent_badge, info_badge, neutral_badge, primary_btn_visual, secondary_btn_visual,
    segment_item_visual, success_badge,
};
use crate::shell::Route;
use crate::theme::{MONO_FONT, ThemeTokens, elevated_card, eyebrow_text, page_title, panel_card};

/// Renders either the Desktop Songs Library / Multi-Track Stem Mixer or the Web/Mobile gate.
pub fn render_songs_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    if !app.capabilities.is_track_extraction_available {
        return render_desktop_only_songs_gate(t, cx);
    }
    if app.songs_mixer_open {
        return render_desktop_songs_studio(t, app, cx);
    }
    render_desktop_songs_library(t, app, cx)
}

fn format_mm_ss(secs: f32) -> String {
    let total = secs.max(0.0) as u32;
    format!("{}:{:02}", total / 60, total % 60)
}

#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Desktop Songs Library table rendering all local SQLite tracks"
)]
fn render_desktop_songs_library(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let song_count = app.songs.len();
    let count_badge = if song_count == 1 {
        "1 song".to_string()
    } else {
        format!("{song_count} songs")
    };

    let header = div()
        .w_full()
        .flex()
        .flex_col()
        .gap(px(10.0))
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(4.0))
                .child(eyebrow_text(t, "Studio · Local AI Multi-Track Songs"))
                .child(page_title(t, "Songs"))
                .child(
                    div()
                        .text_size(px(13.0))
                        .text_color(t.text_secondary)
                        .child("Isolate vocals, drums, bass, full guitar, lead & rhythm guitar, piano, and other instruments directly on your machine with BS-RoFormer & HT-Demucs 6-Stem."),
                ),
        )
        .child(
            div()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(8.0))
                .child(success_badge(t, "MPS (Apple Silicon)"))
                .child(accent_badge(t, "Beat This! final0"))
                .child(
                    div()
                        .id("songs-open-first-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.open_song_mixer(this.active_song_index, cx);
                        }))
                        .child(primary_btn_visual(t, "▷  Open Active Mixer")),
                ),
        );

    let mut rows_col = div().w_full().flex().flex_col();
    for (idx, song) in app.songs.iter().enumerate() {
        let row_idx = idx;
        let duration_str = format_mm_ss(song.duration_secs);
        let subtitle = if song.album.is_empty() {
            song.artist.clone()
        } else {
            format!("{} · {}", song.artist, song.album)
        };
        let is_ready = song.status == "Ready";

        rows_col = rows_col.child(
            div()
                .id(SharedString::from(format!("songs-open-row-{idx}")))
                .w_full()
                .px(px(16.0))
                .py(px(13.0))
                .when(idx > 0, |el| el.border_t_1().border_color(t.border_subtle))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.open_song_mixer(row_idx, cx);
                }))
                .flex()
                .flex_row()
                .items_center()
                .gap(px(12.0))
                .child(
                    div()
                        .flex_1()
                        .min_w(px(220.0))
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(12.0))
                        .child(
                            div()
                                .size(px(48.0))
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
                                        .size(px(18.0))
                                        .rounded(px(9.0))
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
                                .gap(px(3.0))
                                .child(
                                    div()
                                        .text_size(px(13.5))
                                        .font_weight(FontWeight::SEMIBOLD)
                                        .text_color(t.text_primary)
                                        .child(SharedString::from(song.title.clone())),
                                )
                                .child(
                                    div()
                                        .text_size(px(11.5))
                                        .text_color(t.text_secondary)
                                        .child(SharedString::from(subtitle)),
                                )
                                .child(
                                    div()
                                        .flex()
                                        .flex_row()
                                        .flex_wrap()
                                        .gap(px(6.0))
                                        .child(if is_ready {
                                            success_badge(t, "Ready")
                                        } else {
                                            neutral_badge(t, song.status.clone())
                                        })
                                        .when(song.has_lead_rhythm_split, |el| {
                                            el.child(neutral_badge(t, "Lead / Rhythm Split"))
                                        }),
                                ),
                        ),
                )
                .child(
                    div()
                        .w(px(210.0))
                        .flex()
                        .flex_col()
                        .gap(px(3.0))
                        .child(
                            div()
                                .text_size(px(12.0))
                                .font_weight(FontWeight::MEDIUM)
                                .text_color(t.text_primary)
                                .child(SharedString::from(song.pipeline_label.clone())),
                        )
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(11.0))
                                .text_color(t.text_muted)
                                .child(SharedString::from(format!(
                                    "{} stems · {}",
                                    song.stems.len(),
                                    song.output_format
                                ))),
                        ),
                )
                .child(
                    div()
                        .w(px(140.0))
                        .flex()
                        .flex_col()
                        .gap(px(3.0))
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(12.5))
                                .font_weight(FontWeight::MEDIUM)
                                .text_color(t.text_primary)
                                .child(SharedString::from(duration_str)),
                        )
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(11.0))
                                .text_color(t.text_muted)
                                .child(SharedString::from(format!(
                                    "{} BPM · {}/4",
                                    song.bpm,
                                    song.beats_per_bar.max(4)
                                ))),
                        ),
                )
                .child(
                    div()
                        .w(px(140.0))
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_end()
                        .gap(px(8.0))
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(11.0))
                                .text_color(t.text_muted)
                                .child(SharedString::from(song.created_at.clone())),
                        )
                        .child(secondary_btn_visual(t, "↗ Open")),
                ),
        );
    }

    let library_card = panel_card(t)
        .p(px(0.0))
        .overflow_hidden()
        .flex()
        .flex_col()
        .child(
            div()
                .w_full()
                .px(px(16.0))
                .py(px(12.0))
                .border_b_1()
                .border_color(t.border_subtle)
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .justify_between()
                .gap(px(8.0))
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
                                .child("Songs Library"),
                        )
                        .child(neutral_badge(t, count_badge)),
                )
                .child(div().text_size(px(11.5)).text_color(t.text_muted).child(
                    "Click any song to open the real-time multi-track stem mixer & play stems",
                )),
        )
        .child(
            div()
                .w_full()
                .px(px(16.0))
                .py(px(8.0))
                .border_b_1()
                .border_color(t.border_subtle)
                .flex()
                .flex_row()
                .font_family(MONO_FONT)
                .text_size(px(10.0))
                .text_color(t.text_muted)
                .child(div().flex_1().min_w(px(220.0)).child("SONG"))
                .child(div().w(px(210.0)).child("PIPELINE & STEMS"))
                .child(div().w(px(140.0)).child("TEMPO & LENGTH"))
                .child(div().w(px(140.0)).child("ADDED")),
        )
        .child(rows_col);

    div()
        .w_full()
        .max_w(px(1120.0))
        .mx_auto()
        .flex()
        .flex_col()
        .gap(px(16.0))
        .child(header)
        .child(library_card)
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
    reason = "Declarative GPUI Desktop Songs real-time multi-track stem mixer"
)]
fn render_desktop_songs_studio(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let song = app.active_song();
    let duration = song.duration_secs.max(1.0);
    let playhead_pct = (song.playhead_secs / duration).clamp(0.0, 1.0);

    // Interactive clickable 32-segment timeline scrubber
    let mut seek_bar = div()
        .w_full()
        .h(px(22.0))
        .rounded(px(6.0))
        .bg(t.surface_sunken)
        .border_1()
        .border_color(t.border_subtle)
        .p(px(3.0))
        .flex()
        .flex_row()
        .gap(px(2.0));
    let segs = 32usize;
    for i in 0..segs {
        let frac = (i as f32 + 0.5) / segs as f32;
        let target_secs = frac * duration;
        let filled = (i as f32 / segs as f32) <= playhead_pct;
        let in_loop = song.loop_enabled
            && target_secs >= song.loop_start_secs
            && target_secs <= song.loop_end_secs;
        seek_bar = seek_bar.child(
            div()
                .id(SharedString::from(format!("song-seek-seg-{i}")))
                .flex_1()
                .h_full()
                .rounded(px(2.0))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.seek_song_to_secs(target_secs, cx);
                }))
                .bg(if filled {
                    t.accent_primary
                } else if in_loop {
                    t.accent_soft
                } else {
                    t.surface_elevated
                }),
        );
    }

    let mut stem_rows = div().w_full().flex().flex_col().gap(px(8.0));
    for (idx, stem) in song.stems.iter().enumerate() {
        let stem_idx = idx;
        let vol_pct = (stem.volume * 100.0).round() as u32;
        stem_rows = stem_rows.child(
            div()
                .w_full()
                .p(px(10.0))
                .rounded(px(7.0))
                .bg(t.surface_elevated)
                .border_1()
                .border_color(if stem.soloed {
                    t.accent_primary
                } else {
                    t.border_subtle
                })
                .flex()
                .flex_row()
                .items_center()
                .gap(px(10.0))
                .child(
                    div()
                        .w(px(122.0))
                        .flex_shrink_0()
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
                                .text_color(if stem.muted {
                                    t.text_muted
                                } else {
                                    t.text_primary
                                })
                                .child(SharedString::from(stem.label.clone())),
                        ),
                )
                .child(
                    div()
                        .flex_shrink_0()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(4.0))
                        .child(
                            div()
                                .id(SharedString::from(format!("stem-mute-{idx}")))
                                .cursor_pointer()
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.toggle_stem_mute(stem_idx, cx);
                                }))
                                .child(segment_item_visual(t, "M", stem.muted, false)),
                        )
                        .child(
                            div()
                                .id(SharedString::from(format!("stem-solo-{idx}")))
                                .cursor_pointer()
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.toggle_stem_solo(stem_idx, cx);
                                }))
                                .child(segment_item_visual(t, "S", stem.soloed, false)),
                        )
                        .child(
                            div()
                                .id(SharedString::from(format!("stem-vol-dn-{idx}")))
                                .cursor_pointer()
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.nudge_stem_volume(stem_idx, -0.10, cx);
                                }))
                                .child(segment_item_visual(t, "−", false, false)),
                        )
                        .child(
                            div()
                                .w(px(34.0))
                                .flex()
                                .justify_center()
                                .font_family(MONO_FONT)
                                .text_size(px(10.5))
                                .text_color(t.text_secondary)
                                .child(SharedString::from(format!("{vol_pct}%"))),
                        )
                        .child(
                            div()
                                .id(SharedString::from(format!("stem-vol-up-{idx}")))
                                .cursor_pointer()
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.nudge_stem_volume(stem_idx, 0.10, cx);
                                }))
                                .child(segment_item_visual(t, "+", false, false)),
                        ),
                )
                .child(render_stem_waveform(t, stem, playhead_pct)),
        );
    }

    let mut sections_row = div()
        .flex()
        .flex_row()
        .flex_wrap()
        .items_center()
        .gap(px(8.0));
    sections_row = sections_row.child(
        div()
            .id("song-loop-toggle")
            .cursor_pointer()
            .on_click(cx.listener(|this, _, _, cx| this.toggle_song_loop(cx)))
            .child(segment_item_visual(
                t,
                if song.loop_enabled {
                    "↻ Loop ON"
                } else {
                    "↻ Loop OFF"
                },
                song.loop_enabled,
                false,
            )),
    );
    for sec in &song.sections {
        let start = sec.start_secs;
        let end = sec.end_secs;
        sections_row = sections_row.child(
            div()
                .id(SharedString::from(format!("song-sec-{}", sec.id)))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.activate_song_section(start, end, cx);
                }))
                .child(secondary_btn_visual(
                    t,
                    format!(
                        "⚑ {} ({}–{})",
                        sec.name,
                        format_mm_ss(sec.start_secs),
                        format_mm_ss(sec.end_secs)
                    ),
                )),
        );
    }

    let play_label = if app.song_loading {
        "◌ Decoding Stems..."
    } else if song.playing {
        "⏸ Pause"
    } else {
        "▷ Play Stems"
    };

    div()
        .w_full()
        .max_w(px(1140.0))
        .mx_auto()
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_end()
                .justify_between()
                .gap(px(12.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(12.0))
                        .child(
                            div()
                                .id("songs-back-to-lib")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.close_song_mixer(cx);
                                }))
                                .child(secondary_btn_visual(t, "← Back to Songs")),
                        )
                        .child(
                            div()
                                .flex()
                                .flex_col()
                                .gap(px(2.0))
                                .child(eyebrow_text(
                                    t,
                                    format!("{} · {}", song.artist, song.pipeline_label),
                                ))
                                .child(page_title(t, song.title.clone())),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .flex_wrap()
                        .items_center()
                        .gap(px(8.0))
                        .child(accent_badge(t, format!("{} BPM", song.bpm)))
                        .child(
                            div()
                                .id("song-seek-back-10")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    let t = (this.active_song().playhead_secs - 10.0).max(0.0);
                                    this.seek_song_to_secs(t, cx);
                                }))
                                .child(secondary_btn_visual(t, "−10s")),
                        )
                        .child(
                            div()
                                .id("song-seek-fwd-10")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    let t = this.active_song().playhead_secs + 10.0;
                                    this.seek_song_to_secs(t, cx);
                                }))
                                .child(secondary_btn_visual(t, "+10s")),
                        )
                        .child(
                            div()
                                .id("song-speed-cycle")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.cycle_song_speed(cx);
                                }))
                                .child(secondary_btn_visual(
                                    t,
                                    format!("Speed {:.0}%", song.playback_rate * 100.0),
                                )),
                        )
                        .child(
                            div()
                                .id("song-play-toggle")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.toggle_song_playing(cx);
                                }))
                                .child(primary_btn_visual(t, play_label)),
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
                        .w_full()
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_between()
                        .child(
                            div()
                                .text_size(px(12.5))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_secondary)
                                .child(
                                    "Transport Scrubber & A/B Practice Loops (click bar to seek)",
                                ),
                        )
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(12.5))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(format!(
                                    "{} / {}",
                                    format_mm_ss(song.playhead_secs),
                                    format_mm_ss(song.duration_secs)
                                ))),
                        ),
                )
                .child(seek_bar)
                .child(sections_row),
        )
        .child(
            panel_card(t)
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
                                .text_size(px(13.5))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(format!(
                                    "{}-Stem Isolation Mixer ({})",
                                    song.stems.len(),
                                    song.pipeline_label
                                ))),
                        )
                        .child(if app.song_loading {
                            accent_badge(t, "Decoding WAV stems...")
                        } else {
                            success_badge(t, "Real-Time Mix Ready")
                        }),
                )
                .child(stem_rows),
        )
}
