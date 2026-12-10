//! Tabs Library (Drive view) & Full Interactive Multi-Measure Tab Editor matching `tabs-dark.png`.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::tabs::{NoteDuration, TabTechnique};

use crate::app::GuitaristGpuiApp;
use crate::components::controls::{
    accent_badge, primary_btn_visual, secondary_btn_visual, segment_item_visual,
};
use crate::components::tab_canvas::render_tab_sheet;
use crate::theme::{ThemeTokens, eyebrow_text, page_title, panel_card};

/// Renders either the Tabs Drive folder browser or the full Tab Editor when a tab is opened.
pub fn render_tabs_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    if app.active_tab_id.is_some() {
        return render_tab_editor(t, app, cx);
    }
    render_tab_drive(t, app, cx)
}

#[expect(clippy::too_many_lines, reason = "Declarative GPUI Tabs Drive browser")]
fn render_tab_drive(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let header = div()
        .w_full()
        .flex()
        .flex_row()
        .flex_wrap()
        .items_end()
        .justify_between()
        .gap(px(14.0))
        .child(
            div()
                .flex_1()
                .min_w(px(260.0))
                .flex()
                .flex_col()
                .gap(px(4.0))
                .child(eyebrow_text(t, "Local Tab Library · Compose, Upload & Edit"))
                .child(page_title(t, "Tabs"))
                .child(
                    div()
                        .text_size(px(13.0))
                        .text_color(t.text_secondary)
                        .child("Upload PDF, Guitar Pro (.gp), MusicXML, or ASCII tabs, compose multi-measure tablature with shortcuts and NAM playback, and organize in nested folders."),
                ),
        )
        .child(
            div()
                .flex_shrink_0()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(secondary_btn_visual(t, "⇧ Import Tab"))
                .child(
                    div()
                        .id("tabs-new-folder-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.create_tab_folder(cx)))
                        .child(secondary_btn_visual(t, "▤ New Folder")),
                )
                .child(
                    div()
                        .id("tabs-new-tab-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.create_and_open_tab(cx)))
                        .child(primary_btn_visual(t, "+  New Tab")),
                ),
        );

    let total_tabs = app.store.tabs.len();
    let starred_tabs = app.store.tabs.iter().filter(|tb| tb.starred).count();

    // Left Folders Tree Card
    let mut tree = panel_card(t)
        .w(px(236.0))
        .flex_shrink_0()
        .flex()
        .flex_col()
        .gap(px(10.0))
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .text_size(px(13.0))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_primary)
                        .child("Folders"),
                )
                .child(secondary_btn_visual(t, "+")),
        )
        .child(folder_tree_row(
            t,
            "folder-root",
            "My Tabs",
            total_tabs,
            app.selected_tab_folder == "root",
            0.0,
            "root",
            cx,
        ))
        .child(folder_tree_row(
            t,
            "folder-starred",
            "☆ Starred",
            starred_tabs,
            app.selected_tab_folder == "starred",
            0.0,
            "starred",
            cx,
        ));

    for folder in &app.store.tab_folders {
        let count = app
            .store
            .tabs
            .iter()
            .filter(|tb| tb.folder_id == folder.id)
            .count();
        let indent = if folder.parent_id.is_some() {
            18.0
        } else {
            6.0
        };
        tree = tree.child(folder_tree_row(
            t,
            &format!("folder-tree-{}", folder.id),
            &folder.name,
            count,
            app.selected_tab_folder == folder.id,
            indent,
            &folder.id,
            cx,
        ));
    }

    tree = tree.child(
        div()
            .pt(px(8.0))
            .text_size(px(11.0))
            .text_color(t.text_muted)
            .child("Drag folders or tabs to nest & organize. Click any folder or tab to open."),
    );

    // Right Drive Main Area
    let mut folder_grid = div().w_full().flex().flex_row().flex_wrap().gap(px(10.0));
    for folder in app
        .store
        .tab_folders
        .iter()
        .filter(|f| f.parent_id.is_none())
    {
        let fid = folder.id.clone();
        let tab_count = app
            .store
            .tabs
            .iter()
            .filter(|tb| tb.folder_id == folder.id)
            .count();
        folder_grid = folder_grid.child(
            div()
                .id(SharedString::from(format!("drive-folder-{}", folder.id)))
                .w(px(310.0))
                .p(px(12.0))
                .rounded(px(8.0))
                .bg(t.surface_panel)
                .border_1()
                .border_color(t.border_subtle)
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.selected_tab_folder.clone_from(&fid);
                    cx.notify();
                }))
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(10.0))
                        .child(
                            div()
                                .text_size(px(15.0))
                                .text_color(t.accent_primary)
                                .child("▤"),
                        )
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
                                        .child(SharedString::from(folder.name.clone())),
                                )
                                .child(
                                    div()
                                        .font_family("JetBrains Mono")
                                        .text_size(px(11.0))
                                        .text_color(t.text_muted)
                                        .child(SharedString::from(format!("{tab_count} tabs"))),
                                ),
                        ),
                )
                .child(div().text_color(t.text_muted).child("⋮")),
        );
    }

    let visible_tabs: Vec<_> = app
        .store
        .tabs
        .iter()
        .filter(|tb| match app.selected_tab_folder.as_str() {
            "root" => true,
            "starred" => tb.starred,
            fid => tb.folder_id == fid,
        })
        .collect();

    let mut tabs_area = div().w_full().flex().flex_col().gap(px(8.0));
    if visible_tabs.is_empty() {
        tabs_area = tabs_area.child(
            panel_card(t)
                .py(px(32.0))
                .flex()
                .flex_col()
                .items_center()
                .gap(px(12.0))
                .child(div().text_size(px(13.0)).text_color(t.text_secondary).child(
                    "This folder is empty. Create a new tab or import one into this folder.",
                ))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(8.0))
                        .child(
                            div()
                                .id("tabs-empty-new-btn")
                                .cursor_pointer()
                                .on_click(
                                    cx.listener(|this, _, _, cx| this.create_and_open_tab(cx)),
                                )
                                .child(primary_btn_visual(t, "+ New Tab Here")),
                        )
                        .child(secondary_btn_visual(t, "Import Tab")),
                ),
        );
    } else {
        for tb in visible_tabs {
            let tid = tb.id.clone();
            tabs_area = tabs_area.child(
                div()
                    .id(SharedString::from(format!("open-tab-{}", tb.id)))
                    .w_full()
                    .p(px(12.0))
                    .rounded(px(8.0))
                    .bg(t.surface_panel)
                    .border_1()
                    .border_color(t.border_subtle)
                    .cursor_pointer()
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.active_tab_id = Some(tid.clone());
                        cx.notify();
                    }))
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
                                    .text_size(px(13.5))
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .text_color(t.text_primary)
                                    .child(SharedString::from(tb.title.clone())),
                            )
                            .child(
                                div()
                                    .font_family("JetBrains Mono")
                                    .text_size(px(11.0))
                                    .text_color(t.text_muted)
                                    .child(SharedString::from(format!(
                                        "{} · {} BPM · {} strings · {} bars",
                                        tb.artist,
                                        tb.bpm,
                                        tb.string_labels.len(),
                                        tb.measures.len()
                                    ))),
                            ),
                    )
                    .child(accent_badge(t, "Open Editor →")),
            );
        }
    }

    let drive_main = div()
        .flex_1()
        .min_w(px(0.0))
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(
            panel_card(t)
                .py(px(10.0))
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .text_size(px(13.5))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_primary)
                        .child("My Tabs"),
                )
                .child(
                    div()
                        .w(px(240.0))
                        .h(px(30.0))
                        .px(px(10.0))
                        .rounded(px(6.0))
                        .bg(t.surface_sunken)
                        .border_1()
                        .border_color(t.border_subtle)
                        .flex()
                        .items_center()
                        .text_size(px(12.0))
                        .text_color(t.text_muted)
                        .child("⌕  Search tabs & folders..."),
                ),
        )
        .child(
            div()
                .text_size(px(12.0))
                .text_color(t.text_secondary)
                .child("Folders"),
        )
        .child(folder_grid)
        .child(
            div()
                .text_size(px(12.0))
                .text_color(t.text_secondary)
                .child("Tabs"),
        )
        .child(tabs_area);

    div()
        .w_full()
        .max_w(px(1140.0))
        .mx_auto()
        .flex()
        .flex_col()
        .gap(px(16.0))
        .child(header)
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_start()
                .gap(px(16.0))
                .child(tree)
                .child(drive_main),
        )
}

fn render_tab_editor(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let Some(doc) = app
        .active_tab_id
        .as_deref()
        .and_then(|id| app.store.tabs.iter().find(|tb| tb.id == id))
    else {
        return render_tab_drive(t, app, cx);
    };

    let mut dur_bar = div().flex().flex_row().gap(px(4.0));
    for d in NoteDuration::ALL {
        dur_bar = dur_bar.child(segment_item_visual(
            t,
            d.short_label(),
            d == NoteDuration::Eighth,
            false,
        ));
    }

    let mut tech_bar = div().flex().flex_row().gap(px(4.0));
    for tk in TabTechnique::ALL {
        tech_bar = tech_bar.child(segment_item_visual(t, tk.badge(), false, false));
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
                .items_center()
                .justify_between()
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(10.0))
                        .child(
                            div()
                                .id("tab-editor-back-btn")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.active_tab_id = None;
                                    cx.notify();
                                }))
                                .child(secondary_btn_visual(t, "← Drive")),
                        )
                        .child(
                            div()
                                .flex()
                                .flex_col()
                                .child(
                                    div()
                                        .text_size(px(18.0))
                                        .font_weight(FontWeight::BOLD)
                                        .text_color(t.text_primary)
                                        .child(SharedString::from(doc.title.clone())),
                                )
                                .child(
                                    div()
                                        .font_family("JetBrains Mono")
                                        .text_size(px(11.0))
                                        .text_color(t.text_muted)
                                        .child(SharedString::from(format!(
                                            "{} · {} BPM · {}/{}",
                                            doc.artist, doc.bpm, doc.time_sig_num, doc.time_sig_den
                                        ))),
                                ),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(8.0))
                        .child(
                            div()
                                .id("tab-editor-add-bar")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.append_measure_to_active_tab(cx);
                                }))
                                .child(secondary_btn_visual(t, "+ Add Bar")),
                        )
                        .child(
                            div()
                                .id("tab-editor-play")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.tab_playing = !this.tab_playing;
                                    cx.notify();
                                }))
                                .child(primary_btn_visual(
                                    t,
                                    if app.tab_playing {
                                        "■ Stop"
                                    } else {
                                        "▷ Play Tab"
                                    },
                                )),
                        ),
                ),
        )
        .child(
            panel_card(t)
                .py(px(10.0))
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(dur_bar)
                .child(tech_bar),
        )
        .child(render_tab_sheet(
            t,
            doc,
            app.tab_cursor_measure,
            app.tab_cursor_beat,
            app.tab_cursor_string,
        ))
}

fn folder_tree_row(
    t: &ThemeTokens,
    id: &str,
    name: &str,
    count: usize,
    active: bool,
    indent: f32,
    folder_id: &str,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> impl IntoElement {
    let target = folder_id.to_string();
    div()
        .id(SharedString::from(id.to_string()))
        .h(px(30.0))
        .pl(px(8.0 + indent))
        .pr(px(8.0))
        .rounded(px(6.0))
        .when(active, |el| el.bg(t.accent_soft))
        .cursor_pointer()
        .on_click(cx.listener(move |this, _, _, cx| {
            this.selected_tab_folder.clone_from(&target);
            cx.notify();
        }))
        .flex()
        .flex_row()
        .items_center()
        .justify_between()
        .child(
            div()
                .text_size(px(12.5))
                .font_weight(if active {
                    FontWeight::SEMIBOLD
                } else {
                    FontWeight::NORMAL
                })
                .text_color(if active {
                    t.text_primary
                } else {
                    t.text_secondary
                })
                .child(SharedString::from(name.to_string())),
        )
        .child(
            div()
                .font_family("JetBrains Mono")
                .text_size(px(11.0))
                .text_color(t.text_muted)
                .child(SharedString::from(count.to_string())),
        )
}
