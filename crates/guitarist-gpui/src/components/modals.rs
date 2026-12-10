//! Global Command Palette (`⌘K`) and Keyboard Shortcuts Help (`?`) modals matching `main` 1:1.

use gpui::{Context, FontWeight, SharedString, div, prelude::*, px, rgba};

use crate::app::GuitaristGpuiApp;
use crate::shell::Route;
use crate::theme::{MONO_FONT, ThemeTokens, shadow_md};

/// Renders the `⌘K` Quick Command Palette overlay with search input, Start Session action,
/// filtered routes, and keyboard hint footer matching `main:CommandPalette.tsx`.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Command Palette modal matching main"
)]
pub fn render_command_palette(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> impl IntoElement {
    let query = app.palette_query.trim();
    let q_lower = query.to_lowercase();
    let routine_name = app
        .store
        .active_routine()
        .map_or_else(|| "Daily Routine".to_string(), |r| r.name.clone());

    let mut rows = div().flex().flex_col().gap(px(2.0));
    let mut visual_idx = 0usize;

    // Action #0: Start Today's Session
    let start_label = format!("Start Today's Session: {routine_name}");
    if q_lower.is_empty() || start_label.to_lowercase().contains(&q_lower) {
        let selected = app.palette_selected_idx == visual_idx;
        visual_idx += 1;
        rows = rows.child(
            div()
                .id("cmd-start-session")
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .h(px(38.0))
                .px(px(12.0))
                .rounded(px(7.0))
                .bg(if selected {
                    t.accent_soft
                } else {
                    rgba(0x0000_0000).into()
                })
                .border_1()
                .border_color(if selected {
                    t.accent_primary
                } else {
                    rgba(0x0000_0000).into()
                })
                .hover(|s| s.bg(t.surface_elevated))
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| {
                    this.palette_open = false;
                    this.palette_query.clear();
                    this.start_session_at(0, cx);
                }))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(10.0))
                        .text_size(px(13.0))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(t.text_primary)
                        .child(div().text_color(t.accent_primary).child("▷"))
                        .child(SharedString::from(start_label)),
                )
                .child(
                    div()
                        .font_family(MONO_FONT)
                        .text_size(px(11.0))
                        .text_color(t.text_muted)
                        .child("Action"),
                ),
        );
    }

    for route in Route::ALL_PRIMARY {
        let nav_title = match route {
            Route::Today => "Go to Today",
            Route::Exercises => "Go to Exercises",
            Route::Builder => "Go to Routine Builder",
            Route::Tabs => "Go to Tabs Library",
            Route::Statistics => "Go to Statistics",
            Route::ScaleExplorer => "Go to Scale Explorer",
            Route::Chords => "Chords",
            Route::RigBuilder => "Go to Rig Builder",
            Route::Songs => "Go to Songs",
            Route::Jam => "Go to AI Jam",
            Route::Tools => "Go to Studio Tools",
            Route::Settings => "Go to Settings",
            Route::Session => "Active Session",
        };
        if !q_lower.is_empty()
            && !nav_title.to_lowercase().contains(&q_lower)
            && !route.label().to_lowercase().contains(&q_lower)
        {
            continue;
        }
        let selected = app.palette_selected_idx == visual_idx;
        visual_idx += 1;
        if visual_idx > 9 {
            break;
        }
        let id = SharedString::from(format!("cmd-jump-{}", route.slug()));
        rows = rows.child(
            div()
                .id(id)
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .h(px(36.0))
                .px(px(12.0))
                .rounded(px(7.0))
                .bg(if selected {
                    t.accent_soft
                } else {
                    rgba(0x0000_0000).into()
                })
                .border_1()
                .border_color(if selected {
                    t.accent_primary
                } else {
                    rgba(0x0000_0000).into()
                })
                .hover(|s| s.bg(t.surface_elevated))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.palette_open = false;
                    this.palette_query.clear();
                    this.set_route(route, cx);
                }))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(10.0))
                        .text_size(px(13.0))
                        .text_color(t.text_primary)
                        .child(div().text_color(t.accent_primary).child(route.glyph()))
                        .child(nav_title),
                )
                .child(
                    div()
                        .font_family(MONO_FONT)
                        .text_size(px(11.0))
                        .text_color(t.text_muted)
                        .child("Navigate"),
                ),
        );
    }

    let keycap = |label: &'static str| {
        div()
            .px(px(5.0))
            .py(px(1.5))
            .rounded(px(4.0))
            .bg(t.surface_sunken)
            .border_1()
            .border_color(t.border_subtle)
            .font_family(MONO_FONT)
            .text_size(px(10.5))
            .text_color(t.text_primary)
            .child(label)
    };

    div()
        .id("palette-backdrop")
        .absolute()
        .inset_0()
        .bg(rgba(0x0506_09cc))
        .flex()
        .items_start()
        .justify_center()
        .pt(px(140.0))
        .on_click(cx.listener(|this, _, _, cx| {
            this.palette_open = false;
            this.palette_query.clear();
            cx.notify();
        }))
        .child(
            div()
                .id("palette-dialog")
                .w(px(580.0))
                .bg(t.surface_panel)
                .border_1()
                .border_color(t.border_strong)
                .rounded(px(12.0))
                .shadow(shadow_md(t.mode))
                .p(px(16.0))
                .flex()
                .flex_col()
                .gap(px(12.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_between()
                        .child(
                            div()
                                .text_size(px(14.0))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child("Quick Command Palette"),
                        )
                        .child(
                            div()
                                .id("palette-close-x")
                                .cursor_pointer()
                                .px(px(6.0))
                                .text_size(px(14.0))
                                .text_color(t.text_muted)
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.palette_open = false;
                                    this.palette_query.clear();
                                    cx.notify();
                                }))
                                .child("×"),
                        ),
                )
                .child(
                    div()
                        .w_full()
                        .h(px(40.0))
                        .px(px(12.0))
                        .rounded(px(8.0))
                        .bg(t.surface_sunken)
                        .border_2()
                        .border_color(t.accent_primary)
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(
                            div()
                                .text_size(px(13.0))
                                .text_color(t.text_muted)
                                .child("⌕"),
                        )
                        .child(
                            div()
                                .text_size(px(13.0))
                                .text_color(if query.is_empty() {
                                    t.text_muted
                                } else {
                                    t.text_primary
                                })
                                .child(if query.is_empty() {
                                    SharedString::from("Type a page, tool, or action...")
                                } else {
                                    SharedString::from(app.palette_query.clone())
                                }),
                        ),
                )
                .child(rows)
                .child(
                    div()
                        .pt(px(10.0))
                        .border_t_1()
                        .border_color(t.border_subtle)
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_between()
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .items_center()
                                .gap(px(6.0))
                                .text_size(px(11.0))
                                .text_color(t.text_muted)
                                .child(keycap("↑"))
                                .child(keycap("↓"))
                                .child("Navigate ·")
                                .child(keycap("Enter"))
                                .child("Select ·")
                                .child(keycap("Esc"))
                                .child("Close"),
                        )
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .items_center()
                                .gap(px(4.0))
                                .text_size(px(11.0))
                                .text_color(t.text_muted)
                                .child(keycap("⌘K"))
                                .child("/")
                                .child(keycap("Ctrl+K")),
                        ),
                ),
        )
}

/// Renders the `?` Keyboard Shortcuts Help dialog overlay matching `main`.
pub fn render_shortcuts_modal(
    t: &ThemeTokens,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> impl IntoElement {
    let shortcuts = [
        ("?", "Keyboard shortcuts"),
        ("⌘K", "Quick jump..."),
        ("⌘\\", "Show or hide sidebar"),
        ("Esc", "Close"),
    ];

    let mut list = div().flex().flex_col().gap(px(8.0));
    for (keys, desc) in shortcuts {
        list = list.child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .px(px(7.0))
                        .py(px(2.0))
                        .rounded(px(4.0))
                        .bg(t.surface_sunken)
                        .border_1()
                        .border_color(t.border_subtle)
                        .font_family(MONO_FONT)
                        .text_size(px(11.0))
                        .text_color(t.text_primary)
                        .child(keys),
                )
                .child(
                    div()
                        .text_size(px(12.5))
                        .text_color(t.text_primary)
                        .child(desc),
                ),
        );
    }

    div()
        .id("shortcuts-backdrop")
        .absolute()
        .inset_0()
        .bg(rgba(0x0506_09cc))
        .flex()
        .items_center()
        .justify_center()
        .on_click(cx.listener(|this, _, _, cx| {
            this.shortcuts_open = false;
            cx.notify();
        }))
        .child(
            div()
                .w(px(560.0))
                .bg(t.surface_panel)
                .border_1()
                .border_color(t.border_strong)
                .rounded(px(12.0))
                .shadow(shadow_md(t.mode))
                .p(px(18.0))
                .flex()
                .flex_col()
                .gap(px(14.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_between()
                        .pb(px(10.0))
                        .border_b_1()
                        .border_color(t.border_subtle)
                        .child(
                            div()
                                .text_size(px(15.0))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child("Keyboard shortcuts"),
                        )
                        .child(
                            div()
                                .id("shortcuts-close-x")
                                .cursor_pointer()
                                .px(px(6.0))
                                .text_size(px(14.0))
                                .text_color(t.text_muted)
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.shortcuts_open = false;
                                    cx.notify();
                                }))
                                .child("×"),
                        ),
                )
                .child(
                    div()
                        .p(px(14.0))
                        .rounded(px(8.0))
                        .bg(t.surface_sunken)
                        .border_1()
                        .border_color(t.border_subtle)
                        .flex()
                        .flex_col()
                        .gap(px(10.0))
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(10.5))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.accent_primary)
                                .child("GENERAL"),
                        )
                        .child(list),
                ),
        )
}
