//! Tabs Library (Drive view with real nested folder navigation & OS file import) &
//! Full Interactive Multi-Measure Tab Editor matching `tabs-dark.png`.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::tabs::{NoteDuration, TabFolder, TabTechnique};

use crate::app::{GuitaristGpuiApp, TAB_BARS_PER_PAGE};
use crate::components::controls::{
    accent_badge, neutral_badge, primary_btn_visual, secondary_btn_visual, segment_item_visual,
    select_box_visual, slider_bar_visual, success_badge,
};
use crate::components::tab_canvas::render_tab_sheet;
use crate::shell::Route;
use crate::theme::{MONO_FONT, ThemeTokens, eyebrow_text, page_title, panel_card};

/// Renders either the Tabs Drive folder browser or the full Interactive Tab Editor.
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

/// Counts tabs inside `folder_id` including all descendant subfolders.
fn recursive_tab_count(app: &GuitaristGpuiApp, folder_id: &str) -> usize {
    let direct = app
        .store
        .tabs
        .iter()
        .filter(|tb| tb.folder_id == folder_id)
        .count();
    let nested: usize = app
        .store
        .tab_folders
        .iter()
        .filter(|f| f.parent_id.as_deref() == Some(folder_id))
        .map(|child| recursive_tab_count(app, &child.id))
        .sum();
    direct + nested
}

/// Builds the ordered breadcrumb chain `(folder_id, display_name)` from `My Tabs` down to the current folder.
fn folder_breadcrumbs(folders: &[TabFolder], selected: &str) -> Vec<(String, String)> {
    if selected == "root" {
        return vec![("root".to_string(), "My Tabs".to_string())];
    }
    if selected == "starred" {
        return vec![
            ("root".to_string(), "My Tabs".to_string()),
            ("starred".to_string(), "☆ Starred".to_string()),
        ];
    }
    let mut chain = Vec::new();
    let mut cur = Some(selected.to_string());
    let mut guard = 0usize;
    while let Some(id) = cur.as_deref()
        && guard < 16
    {
        guard += 1;
        if let Some(f) = folders.iter().find(|f| f.id == id) {
            chain.push((f.id.clone(), f.name.clone()));
            cur.clone_from(&f.parent_id);
        } else {
            break;
        }
    }
    chain.push(("root".to_string(), "My Tabs".to_string()));
    chain.reverse();
    chain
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
                        .child("Upload ASCII (.txt/.tab) or JSON tabs, compose multi-measure tablature with keyboard shortcuts and NAM playback, and organize in nested folders."),
                ),
        )
        .child(
            div()
                .flex_shrink_0()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .id("tabs-import-header-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, window, cx| {
                            this.import_tab_from_disk(window, cx);
                        }))
                        .child(secondary_btn_visual(t, "⇧ Import Tab")),
                )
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
                        .on_click(cx.listener(|this, _, window, cx| {
                            this.create_and_open_tab(window, cx);
                        }))
                        .child(primary_btn_visual(t, "+  New Tab")),
                ),
        );

    let total_tabs = app.store.tabs.len();
    let starred_tabs = app.store.tabs.iter().filter(|tb| tb.starred).count();

    // Left Folders Tree Card (orders parent folders with children nested directly underneath!)
    let mut tree = panel_card(t)
        .w(px(236.0))
        .flex_shrink_0()
        .flex()
        .flex_col()
        .gap(px(6.0))
        .child(
            div()
                .pb(px(4.0))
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
                .child(
                    div()
                        .id("tabs-sidebar-new-folder")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.create_tab_folder(cx)))
                        .child(secondary_btn_visual(t, "+")),
                ),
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

    for folder in app
        .store
        .tab_folders
        .iter()
        .filter(|f| f.parent_id.is_none())
    {
        let count = recursive_tab_count(app, &folder.id);
        tree = tree.child(folder_tree_row(
            t,
            &format!("folder-tree-{}", folder.id),
            &folder.name,
            count,
            app.selected_tab_folder == folder.id,
            6.0,
            &folder.id,
            cx,
        ));
        for child in app
            .store
            .tab_folders
            .iter()
            .filter(|f| f.parent_id.as_deref() == Some(folder.id.as_str()))
        {
            let c_count = recursive_tab_count(app, &child.id);
            tree = tree.child(folder_tree_row(
                t,
                &format!("folder-tree-{}", child.id),
                &child.name,
                c_count,
                app.selected_tab_folder == child.id,
                20.0,
                &child.id,
                cx,
            ));
        }
    }

    tree = tree.child(
        div()
            .pt(px(8.0))
            .text_size(px(11.0))
            .text_color(t.text_muted)
            .child("Click any folder in the tree or grid to browse nested setlists and tabs."),
    );

    // Breadcrumb trail for current folder
    let crumbs = folder_breadcrumbs(&app.store.tab_folders, &app.selected_tab_folder);
    let mut breadcrumb_row = div()
        .flex()
        .flex_row()
        .flex_wrap()
        .items_center()
        .gap(px(6.0));
    if app.selected_tab_folder != "root" {
        breadcrumb_row = breadcrumb_row.child(
            div()
                .id("tabs-folder-up-btn")
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| this.navigate_tab_folder_up(cx)))
                .child(secondary_btn_visual(t, "← Up")),
        );
    }
    for (idx, (cid, cname)) in crumbs.iter().enumerate() {
        let is_last = idx + 1 == crumbs.len();
        let target_id = cid.clone();
        if idx > 0 {
            breadcrumb_row = breadcrumb_row.child(
                div()
                    .text_size(px(12.0))
                    .text_color(t.text_muted)
                    .child("›"),
            );
        }
        breadcrumb_row = breadcrumb_row.child(
            div()
                .id(SharedString::from(format!("tabs-crumb-{cid}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.navigate_tab_folder(target_id.clone(), cx);
                }))
                .text_size(px(13.5))
                .font_weight(if is_last {
                    FontWeight::SEMIBOLD
                } else {
                    FontWeight::NORMAL
                })
                .text_color(if is_last {
                    t.text_primary
                } else {
                    t.text_secondary
                })
                .child(SharedString::from(cname.clone())),
        );
    }

    let query = app.tab_search_query.trim().to_lowercase();
    let has_query = !query.is_empty();

    // Direct child folders (or globally matching folders during search)
    let child_folders: Vec<&TabFolder> = if has_query {
        app.store
            .tab_folders
            .iter()
            .filter(|f| f.name.to_lowercase().contains(&query))
            .collect()
    } else {
        match app.selected_tab_folder.as_str() {
            "root" => app
                .store
                .tab_folders
                .iter()
                .filter(|f| f.parent_id.is_none())
                .collect(),
            "starred" => Vec::new(),
            fid => app
                .store
                .tab_folders
                .iter()
                .filter(|f| f.parent_id.as_deref() == Some(fid))
                .collect(),
        }
    };

    let mut folder_grid = div().w_full().flex().flex_row().flex_wrap().gap(px(10.0));
    for folder in &child_folders {
        let fid = folder.id.clone();
        let tab_count = recursive_tab_count(app, &folder.id);
        let sub_count = app
            .store
            .tab_folders
            .iter()
            .filter(|f| f.parent_id.as_deref() == Some(folder.id.as_str()))
            .count();
        let tab_word = if tab_count == 1 { "tab" } else { "tabs" };
        let sub_word = if sub_count == 1 {
            "subfolder"
        } else {
            "subfolders"
        };
        let subtitle = if sub_count > 0 {
            format!("{tab_count} {tab_word} · {sub_count} {sub_word}")
        } else {
            format!("{tab_count} {tab_word}")
        };
        folder_grid = folder_grid.child(
            div()
                .id(SharedString::from(format!("drive-folder-{}", folder.id)))
                .w(px(270.0))
                .p(px(12.0))
                .rounded(px(8.0))
                .bg(t.surface_panel)
                .border_1()
                .border_color(t.border_subtle)
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.navigate_tab_folder(fid.clone(), cx);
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
                                        .font_family(MONO_FONT)
                                        .text_size(px(11.0))
                                        .text_color(t.text_muted)
                                        .child(SharedString::from(subtitle)),
                                ),
                        ),
                )
                .child(div().text_color(t.text_muted).child("›")),
        );
    }

    // Tabs strictly inside the active folder (or filtered by search query)
    let visible_tabs: Vec<_> = app
        .store
        .tabs
        .iter()
        .filter(|tb| {
            let folder_ok = match app.selected_tab_folder.as_str() {
                "root" => tb.folder_id.is_empty(),
                "starred" => tb.starred,
                fid => tb.folder_id == fid,
            };
            if has_query {
                folder_ok
                    && (tb.title.to_lowercase().contains(&query)
                        || tb.artist.to_lowercase().contains(&query))
            } else {
                folder_ok
            }
        })
        .collect();

    let mut tabs_area = div().w_full().flex().flex_row().flex_wrap().gap(px(12.0));
    if visible_tabs.is_empty() {
        let mut empty_card = panel_card(t)
            .py(px(32.0))
            .flex()
            .flex_col()
            .items_center()
            .gap(px(12.0))
            .child(
                div()
                    .text_size(px(16.0))
                    .text_color(t.text_muted)
                    .child("≡♪"),
            )
            .child(
                div()
                    .text_size(px(13.0))
                    .text_color(t.text_secondary)
                    .child(if has_query {
                        "No tabs match that search."
                    } else {
                        "This folder is empty. Create a new tab or drag one into this folder."
                    }),
            );
        if !has_query {
            empty_card = empty_card.child(
                div()
                    .flex()
                    .flex_row()
                    .gap(px(8.0))
                    .child(
                        div()
                            .id("tabs-empty-new-btn")
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _, window, cx| {
                                this.create_and_open_tab(window, cx);
                            }))
                            .child(primary_btn_visual(t, "+  New Tab Here")),
                    )
                    .child(
                        div()
                            .id("tabs-empty-import-btn")
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _, window, cx| {
                                this.import_tab_from_disk(window, cx);
                            }))
                            .child(secondary_btn_visual(t, "⇧  Import Tab")),
                    )
                    .child(
                        div()
                            .id("tabs-empty-subfolder-btn")
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _, _, cx| this.create_tab_folder(cx)))
                            .child(secondary_btn_visual(t, "▤  New Subfolder")),
                    ),
            );
        }
        tabs_area = tabs_area.child(empty_card);
    } else {
        for tb in visible_tabs {
            let tid = tb.id.clone();
            let tid_btn = tb.id.clone();
            tabs_area = tabs_area.child(
                div()
                    .id(SharedString::from(format!("open-tab-{}", tb.id)))
                    .w(px(340.0))
                    .p(px(14.0))
                    .rounded(px(8.0))
                    .bg(t.surface_panel)
                    .border_1()
                    .border_color(t.border_subtle)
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
                                    .flex_row()
                                    .items_center()
                                    .gap(px(6.0))
                                    .child(neutral_badge(
                                        t,
                                        format!(
                                            "{} {}",
                                            tb.measures.len(),
                                            if tb.measures.len() == 1 {
                                                "bar"
                                            } else {
                                                "bars"
                                            }
                                        ),
                                    ))
                                    .child(neutral_badge(t, format!("{} BPM", tb.bpm))),
                            )
                            .child(
                                div()
                                    .flex()
                                    .flex_row()
                                    .items_center()
                                    .gap(px(8.0))
                                    .child(
                                        div()
                                            .text_size(px(13.0))
                                            .text_color(if tb.starred {
                                                t.accent_primary
                                            } else {
                                                t.text_muted
                                            })
                                            .child(if tb.starred { "★" } else { "☆" }),
                                    )
                                    .child(div().text_color(t.text_muted).child("⋮")),
                            ),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(2.0))
                            .child(
                                div()
                                    .text_size(px(14.0))
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .text_color(t.text_primary)
                                    .child(SharedString::from(tb.title.clone())),
                            )
                            .child(
                                div()
                                    .text_size(px(12.0))
                                    .text_color(t.text_muted)
                                    .child(SharedString::from(tb.artist.clone())),
                            ),
                    )
                    .child(
                        div()
                            .pt(px(8.0))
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
                                    .gap(px(8.0))
                                    .child(
                                        div()
                                            .id(SharedString::from(format!(
                                                "open-tab-btn-{}",
                                                tb.id
                                            )))
                                            .cursor_pointer()
                                            .on_click(cx.listener(move |this, _, window, cx| {
                                                this.open_tab_document(tid_btn.clone(), window, cx);
                                            }))
                                            .child(primary_btn_visual(t, "✎  Open & Edit")),
                                    )
                                    .child(secondary_btn_visual(t, "PDF")),
                            )
                            .child(
                                div()
                                    .id(SharedString::from(format!("drag-hint-{}", tb.id)))
                                    .cursor_pointer()
                                    .on_click(cx.listener(move |this, _, window, cx| {
                                        this.open_tab_document(tid.clone(), window, cx);
                                    }))
                                    .text_size(px(11.0))
                                    .text_color(t.text_muted)
                                    .child("Drag to move"),
                            ),
                    ),
            );
        }
    }

    let search_box = div()
        .w(px(250.0))
        .h(px(32.0))
        .px(px(10.0))
        .rounded(px(6.0))
        .bg(t.surface_sunken)
        .border_1()
        .border_color(if has_query {
            t.accent_primary
        } else {
            t.border_subtle
        })
        .flex()
        .flex_row()
        .items_center()
        .justify_between()
        .gap(px(6.0))
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(6.0))
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_muted)
                        .child("⌕"),
                )
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(if has_query {
                            t.text_primary
                        } else {
                            t.text_muted
                        })
                        .child(if has_query {
                            SharedString::from(app.tab_search_query.clone())
                        } else {
                            SharedString::from("Search tabs & folders...")
                        }),
                ),
        )
        .when(has_query, |el| {
            el.child(
                div()
                    .id("tabs-search-clear")
                    .cursor_pointer()
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.tab_search_query.clear();
                        cx.notify();
                    }))
                    .text_size(px(12.0))
                    .text_color(t.text_muted)
                    .child("×"),
            )
        });

    let mut drive_main = div()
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
                .flex_wrap()
                .items_center()
                .justify_between()
                .gap(px(10.0))
                .child(breadcrumb_row)
                .child(search_box),
        );

    if !child_folders.is_empty() {
        drive_main = drive_main
            .child(
                div()
                    .text_size(px(12.0))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(t.text_secondary)
                    .child("Folders"),
            )
            .child(folder_grid);
    }

    drive_main = drive_main
        .child(
            div()
                .text_size(px(12.0))
                .font_weight(FontWeight::MEDIUM)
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

#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Interactive Tab Editor"
)]
fn render_tab_editor(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let Some(doc) = app.active_tab_doc() else {
        return render_tab_drive(t, app, cx);
    };

    let total_bars = doc.measures.len();
    let page_start = app.tab_page_start.min(total_bars.saturating_sub(1));
    let page_end = (page_start + TAB_BARS_PER_PAGE).min(total_bars);
    let first_note_bar = doc
        .measures
        .iter()
        .position(|m| m.beats.iter().any(|b| !b.notes.is_empty()));

    let active_beat = doc
        .measures
        .get(app.tab_cursor_measure)
        .and_then(|m| m.beats.get(app.tab_cursor_beat));
    let active_dur = active_beat.map_or(app.tab_active_duration, |b| b.duration);
    let active_note_tech = active_beat.and_then(|b| {
        b.notes
            .iter()
            .find(|n| n.string_index == app.tab_cursor_string)
            .and_then(|n| n.technique)
    });
    let active_pm = active_beat.is_some_and(|b| b.palm_mute);

    let mut dur_bar = div().flex().flex_row().flex_wrap().gap(px(4.0));
    for d in NoteDuration::ALL {
        let active = d == active_dur;
        dur_bar = dur_bar.child(
            div()
                .id(SharedString::from(format!("tab-dur-{d:?}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.set_active_tab_duration(d, cx);
                }))
                .child(segment_item_visual(t, d.short_label(), active, false)),
        );
    }

    let mut tech_bar = div().flex().flex_row().flex_wrap().gap(px(4.0));
    for tk in TabTechnique::ALL {
        let active = if tk == TabTechnique::PalmMute {
            active_pm
        } else {
            active_note_tech == Some(tk)
        };
        tech_bar = tech_bar.child(
            div()
                .id(SharedString::from(format!("tab-tech-{tk:?}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.toggle_active_tab_technique(tk, cx);
                }))
                .child(segment_item_visual(t, tk.badge(), active, false)),
        );
    }

    // Quick click fret entry pad (works alongside keyboard 0-9 / arrows / Backspace!)
    let mut fret_pad = div()
        .flex()
        .flex_row()
        .flex_wrap()
        .items_center()
        .gap(px(4.0))
        .child(
            div()
                .font_family(MONO_FONT)
                .text_size(px(10.5))
                .text_color(t.text_muted)
                .pr(px(4.0))
                .child("FRET:"),
        );
    for fret in 0u8..=12u8 {
        fret_pad = fret_pad.child(
            div()
                .id(SharedString::from(format!("tab-fret-btn-{fret}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    if let Some(id) = this.active_tab_id.clone() {
                        let (m, b, s) = (
                            this.tab_cursor_measure,
                            this.tab_cursor_beat,
                            this.tab_cursor_string,
                        );
                        if let Some(d) = this.store.tabs.iter_mut().find(|tb| tb.id == id) {
                            d.set_note(m, b, s, fret);
                            let open_midis = d.open_string_midis();
                            let base = open_midis.get(s).copied().unwrap_or(40);
                            let midi = base.saturating_add(fret).min(108);
                            let rig = this.store.active_rig().cloned();
                            this.playback.strum_midi_chord(vec![midi], rig);
                            this.ensure_ticker_running(cx);
                        }
                        this.desktop_persistence.dirty_tab_ids.insert(id);
                    }
                    cx.notify();
                }))
                .child(segment_item_visual(t, fret.to_string(), false, false)),
        );
    }
    fret_pad = fret_pad
        .child(
            div()
                .id("tab-fret-clear-btn")
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| this.clear_tab_cell(cx)))
                .child(secondary_btn_visual(t, "✕ Clear")),
        )
        .child(
            div()
                .pl(px(8.0))
                .font_family(MONO_FONT)
                .text_size(px(10.5))
                .text_color(t.text_muted)
                .child("Tip: Click any cell & type 0–24, Arrows to move, Backspace to clear, Space to play"),
        );

    let pagination_bar = panel_card(t)
        .py(px(8.0))
        .flex()
        .flex_row()
        .flex_wrap()
        .items_center()
        .justify_between()
        .gap(px(10.0))
        .child(
            div()
                .font_family(MONO_FONT)
                .text_size(px(11.5))
                .text_color(t.text_secondary)
                .child(SharedString::from(format!(
                    "Bars {}–{} of {}  ·  Cursor: Bar {} · Col {} · String {}",
                    page_start + 1,
                    page_end,
                    total_bars,
                    app.tab_cursor_measure + 1,
                    app.tab_cursor_beat + 1,
                    doc.string_labels
                        .get(app.tab_cursor_string)
                        .map_or("e", String::as_str),
                ))),
        )
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(6.0))
                .when_some(first_note_bar.filter(|&b| b > 0), |el, bar_idx| {
                    el.child(
                        div()
                            .id("tab-page-first-note")
                            .cursor_pointer()
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.tab_cursor_measure = bar_idx;
                                this.tab_cursor_beat = 0;
                                this.tab_page_start =
                                    (bar_idx / TAB_BARS_PER_PAGE) * TAB_BARS_PER_PAGE;
                                cx.notify();
                            }))
                            .child(secondary_btn_visual(
                                t,
                                format!("♪ First Note (Bar {})", bar_idx + 1),
                            )),
                    )
                })
                .child(
                    div()
                        .id("tab-page-first")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.tab_page_start = 0;
                            this.tab_cursor_measure = 0;
                            this.tab_cursor_beat = 0;
                            cx.notify();
                        }))
                        .child(secondary_btn_visual(t, "« First")),
                )
                .child(
                    div()
                        .id("tab-page-prev")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.page_tab_bars(-1, cx)))
                        .child(secondary_btn_visual(t, "← Prev")),
                )
                .child(
                    div()
                        .id("tab-page-next")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.page_tab_bars(1, cx)))
                        .child(secondary_btn_visual(t, "Next →")),
                )
                .child(
                    div()
                        .id("tab-page-last")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            let total = this.active_tab_doc().map_or(0, |d| d.measures.len());
                            if total > 0 {
                                this.tab_page_start = ((total.saturating_sub(1))
                                    / TAB_BARS_PER_PAGE)
                                    * TAB_BARS_PER_PAGE;
                                this.tab_cursor_measure = this.tab_page_start;
                                this.tab_cursor_beat = 0;
                            }
                            cx.notify();
                        }))
                        .child(secondary_btn_visual(t, "Last »")),
                ),
        );

    let is_dirty = app.desktop_persistence.dirty_tab_ids.contains(&doc.id);
    let folder_path = if doc.folder_id.is_empty() {
        "My Tabs (Root)".to_string()
    } else {
        folder_breadcrumbs(&app.store.tab_folders, &doc.folder_id)
            .into_iter()
            .map(|(_, name)| name)
            .collect::<Vec<_>>()
            .join(" / ")
    };
    let section_label = doc
        .measures
        .get(app.tab_cursor_measure)
        .and_then(|m| m.section.clone())
        .map_or_else(
            || format!("Bar {}", app.tab_cursor_measure + 1),
            |s| format!("{s} (Bar {})", app.tab_cursor_measure + 1),
        );
    let active_rig_name = app
        .store
        .active_rig()
        .map_or_else(|| "Modern Metal (5150 III)".to_string(), |r| r.name.clone());

    let editor_header_card = panel_card(t)
        .py(px(10.0))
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
                .gap(px(10.0))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(
                            div()
                                .id("tab-editor-back-btn")
                                .flex_shrink_0()
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.close_tab_editor(cx);
                                }))
                                .child(secondary_btn_visual(t, "←  My Tabs")),
                        )
                        .child(
                            div()
                                .w(px(280.0))
                                .h(px(32.0))
                                .px(px(10.0))
                                .rounded(px(6.0))
                                .bg(t.surface_sunken)
                                .border_1()
                                .border_color(t.border_subtle)
                                .overflow_hidden()
                                .flex()
                                .items_center()
                                .text_size(px(13.0))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(doc.title.clone())),
                        )
                        .child(
                            div()
                                .w(px(150.0))
                                .h(px(32.0))
                                .px(px(10.0))
                                .rounded(px(6.0))
                                .bg(t.surface_sunken)
                                .border_1()
                                .border_color(t.border_subtle)
                                .overflow_hidden()
                                .flex()
                                .items_center()
                                .text_size(px(12.5))
                                .text_color(t.text_secondary)
                                .child(SharedString::from(doc.artist.clone())),
                        )
                        .child(
                            div()
                                .id("tab-star-btn")
                                .px(px(6.0))
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.toggle_active_tab_star(cx);
                                }))
                                .text_size(px(15.0))
                                .text_color(if doc.starred {
                                    t.accent_primary
                                } else {
                                    t.text_muted
                                })
                                .child(if doc.starred { "★" } else { "☆" }),
                        ),
                )
                .child(
                    div()
                        .flex_shrink_0()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(secondary_btn_visual(t, "↑  Export"))
                        .when(is_dirty, |el| {
                            el.child(accent_badge(t, "Unsaved"))
                                .child(
                                    div()
                                        .id("tab-editor-discard")
                                        .cursor_pointer()
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.close_tab_editor(cx);
                                        }))
                                        .text_size(px(12.0))
                                        .text_color(t.text_secondary)
                                        .child("Discard"),
                                )
                                .child(
                                    div()
                                        .id("tab-editor-save")
                                        .cursor_pointer()
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.save_active_tab_now(cx);
                                        }))
                                        .child(primary_btn_visual(t, "Save")),
                                )
                        })
                        .when(!is_dirty, |el| el.child(success_badge(t, "Saved"))),
                ),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .gap(px(10.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(select_box_visual(
                            t,
                            format!("{}-Str", doc.string_labels.len()),
                        ))
                        .child(select_box_visual(t, "Standard E (E A D G B E)"))
                        .child(
                            div()
                                .id("tab-editor-add-bar")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.append_measure_to_active_tab(cx);
                                }))
                                .child(secondary_btn_visual(t, "+ Add Bar")),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(
                            div()
                                .text_size(px(12.0))
                                .text_color(t.text_muted)
                                .child("Folder"),
                        )
                        .child(select_box_visual(t, folder_path)),
                ),
        );

    let tracks_card = panel_card(t)
        .py(px(8.0))
        .flex()
        .flex_row()
        .items_center()
        .gap(px(10.0))
        .child(
            div()
                .font_family(MONO_FONT)
                .text_size(px(10.5))
                .text_color(t.text_muted)
                .child("TRACKS"),
        )
        .child(segment_item_visual(t, "Guitar 1", true, false))
        .child(secondary_btn_visual(t, "+ Add Track"));

    let transport_card = panel_card(t)
        .py(px(10.0))
        .flex()
        .flex_col()
        .gap(px(10.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .id("tab-editor-play")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.toggle_tab_playback(cx);
                        }))
                        .child(primary_btn_visual(
                            t,
                            if app.tab_playing {
                                "■  Stop"
                            } else {
                                "▷  Play"
                            },
                        )),
                )
                .child(secondary_btn_visual(t, "□  Stop"))
                .child(
                    div()
                        .id("tab-editor-loop")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.tab_loop_enabled = !this.tab_loop_enabled;
                            cx.notify();
                        }))
                        .child(segment_item_visual(
                            t,
                            "⇄  Loop",
                            app.tab_loop_enabled,
                            false,
                        )),
                )
                .child(
                    div()
                        .id("tab-editor-metro")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.tab_metronome_enabled = !this.tab_metronome_enabled;
                            cx.notify();
                        }))
                        .child(segment_item_visual(
                            t,
                            "⏱  Metronome",
                            app.tab_metronome_enabled,
                            false,
                        )),
                )
                .child(secondary_btn_visual(t, "Auto +4 ▾")),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(10.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(6.0))
                        .child(
                            div()
                                .text_size(px(11.5))
                                .text_color(t.text_muted)
                                .child("BPM"),
                        )
                        .child(
                            div()
                                .id("tab-bpm-down")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.nudge_active_tab_bpm(-5, cx);
                                }))
                                .child(secondary_btn_visual(t, "−")),
                        )
                        .child(
                            div()
                                .px(px(10.0))
                                .py(px(5.0))
                                .rounded(px(6.0))
                                .bg(t.surface_sunken)
                                .border_1()
                                .border_color(t.border_subtle)
                                .font_family(MONO_FONT)
                                .text_size(px(12.0))
                                .text_color(t.text_primary)
                                .child(SharedString::from(doc.bpm.to_string())),
                        )
                        .child(
                            div()
                                .id("tab-bpm-up")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.nudge_active_tab_bpm(5, cx);
                                }))
                                .child(secondary_btn_visual(t, "+")),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(
                            div()
                                .text_size(px(11.5))
                                .text_color(t.text_muted)
                                .child("Speed"),
                        )
                        .child(div().w(px(90.0)).child(slider_bar_visual(
                            t,
                            ((app.tab_speed_pct.saturating_sub(25)) as f32 / 125.0).clamp(0.0, 1.0),
                        )))
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(11.5))
                                .text_color(t.text_secondary)
                                .child(SharedString::from(format!("{}%", app.tab_speed_pct))),
                        ),
                )
                .child(secondary_btn_visual(t, "↗  Ramp ▾"))
                .child(
                    div()
                        .text_size(px(11.5))
                        .text_color(t.text_muted)
                        .child("Time"),
                )
                .child(select_box_visual(
                    t,
                    format!("{}/{}", doc.time_sig_num, doc.time_sig_den),
                ))
                .child(select_box_visual(t, section_label)),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(8.0))
                .child(div().w(px(100.0)).child(slider_bar_visual(t, 0.8)))
                .child(select_box_visual(t, active_rig_name))
                .child(
                    div()
                        .id("tab-open-rig-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.set_route(Route::RigBuilder, cx);
                        }))
                        .child(secondary_btn_visual(t, "🎛  Rig")),
                )
                .child(secondary_btn_visual(t, "🎙  Match Guitar")),
        )
        .child(
            div()
                .w_full()
                .pt(px(8.0))
                .border_t_1()
                .border_color(t.border_subtle)
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(10.0))
                .child(
                    div()
                        .font_family(MONO_FONT)
                        .text_size(px(10.0))
                        .text_color(t.text_muted)
                        .child("RHYTHM"),
                )
                .child(dur_bar)
                .child(
                    div()
                        .pl(px(6.0))
                        .font_family(MONO_FONT)
                        .text_size(px(10.0))
                        .text_color(t.text_muted)
                        .child("TECHNIQUE"),
                )
                .child(tech_bar),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .justify_between()
                .gap(px(8.0))
                .child(fret_pad)
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(6.0))
                        .child(success_badge(t, "✓ OK"))
                        .child(secondary_btn_visual(t, "Auto →")),
                ),
        );

    let shortcuts_footer = div()
        .w_full()
        .flex()
        .flex_row()
        .flex_wrap()
        .items_center()
        .gap(px(10.0))
        .font_family(MONO_FONT)
        .text_size(px(10.5))
        .text_color(t.text_muted)
        .child("⌘E Command Palette · F4 Check Score · H Smart H/P · T Tap · G Grace · L Tie · ; Accent · A Chord · ⌥↑↓ Shift String · ? All Shortcuts");

    div()
        .w_full()
        .flex()
        .flex_col()
        .gap(px(10.0))
        .child(editor_header_card)
        .child(tracks_card)
        .child(transport_card)
        .when(total_bars > TAB_BARS_PER_PAGE, |el| {
            el.child(pagination_bar)
        })
        .child(render_tab_sheet(
            t,
            doc,
            page_start,
            TAB_BARS_PER_PAGE,
            app.tab_cursor_measure,
            app.tab_cursor_beat,
            app.tab_cursor_string,
            app.tab_playing,
            cx,
        ))
        .child(shortcuts_footer)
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
            this.navigate_tab_folder(target.clone(), cx);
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
                .font_family(MONO_FONT)
                .text_size(px(11.0))
                .text_color(t.text_muted)
                .child(SharedString::from(count.to_string())),
        )
}
