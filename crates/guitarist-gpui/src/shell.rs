//! Collapsible Studio Precision `AppShell` sidebar + responsive mobile header & bottom nav bar.
//! Matches `src/components/layout/AppShell.tsx` and `AppShell.module.css` 1:1.

use gpui::{
    Context, Corners, Div, FontWeight, PathBuilder, SharedString, canvas, div, fill,
    linear_color_stop, linear_gradient, point, prelude::*, px, rgb, rgba, size,
};
use guitarist_core::i18n::{Locale, tr_or};

use crate::app::GuitaristGpuiApp;
use crate::theme::ThemeTokens;

/// Every primary and nested route in `guitarist.tools`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Route {
    Today,
    Exercises,
    Builder,
    Tabs,
    Statistics,
    ScaleExplorer,
    Chords,
    RigBuilder,
    Songs,
    Jam,
    Tools,
    Settings,
    Session,
}

impl Route {
    pub const PRACTICE_GROUP: [Self; 5] = [
        Self::Today,
        Self::Exercises,
        Self::Builder,
        Self::Tabs,
        Self::Statistics,
    ];

    pub const STUDIO_GROUP: [Self; 7] = [
        Self::ScaleExplorer,
        Self::Chords,
        Self::RigBuilder,
        Self::Songs,
        Self::Jam,
        Self::Tools,
        Self::Settings,
    ];

    pub const ALL_PRIMARY: [Self; 12] = [
        Self::Today,
        Self::Exercises,
        Self::Builder,
        Self::Tabs,
        Self::Statistics,
        Self::ScaleExplorer,
        Self::Chords,
        Self::RigBuilder,
        Self::Songs,
        Self::Jam,
        Self::Tools,
        Self::Settings,
    ];

    pub fn from_slug(slug: &str) -> Self {
        match slug {
            "exercises" => Self::Exercises,
            "workouts" | "builder" => Self::Builder,
            "tabs" | "tab-builder" => Self::Tabs,
            "statistics" | "stats" => Self::Statistics,
            "scale-explorer" | "scales" => Self::ScaleExplorer,
            "chords" => Self::Chords,
            "rig" | "rig-builder" => Self::RigBuilder,
            "songs" | "track-extraction" => Self::Songs,
            "jam" | "ai-jam" => Self::Jam,
            "tools" => Self::Tools,
            "settings" | "i18n" => Self::Settings,
            "session" => Self::Session,
            _ => Self::Today,
        }
    }

    pub const fn slug(self) -> &'static str {
        match self {
            Self::Today => "today",
            Self::Exercises => "exercises",
            Self::Builder => "workouts",
            Self::Tabs => "tabs",
            Self::Statistics => "statistics",
            Self::ScaleExplorer => "scale-explorer",
            Self::Chords => "chords",
            Self::RigBuilder => "rig-builder",
            Self::Songs => "songs",
            Self::Jam => "jam",
            Self::Tools => "tools",
            Self::Settings => "settings",
            Self::Session => "session",
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::Today => "Today",
            Self::Exercises => "Exercises",
            Self::Builder => "Builder",
            Self::Tabs => "Tabs",
            Self::Statistics => "Statistics",
            Self::ScaleExplorer => "Scale Explorer",
            Self::Chords => "Chords",
            Self::RigBuilder => "Rig Builder",
            Self::Songs => "Songs",
            Self::Jam => "AI Jam",
            Self::Tools => "Tools",
            Self::Settings => "Settings",
            Self::Session => "Session",
        }
    }

    pub fn localized_label(self, locale: Locale) -> String {
        let key = match self {
            Self::Today => "nav.today",
            Self::Exercises => "nav.exercises",
            Self::Builder => "nav.builder",
            Self::Tabs => "nav.tabs",
            Self::Statistics => "nav.statistics",
            Self::ScaleExplorer => "nav.scaleExplorer",
            Self::Chords => "nav.chords",
            Self::RigBuilder => "nav.rigBuilder",
            Self::Songs => "nav.songs",
            Self::Jam => "nav.jam",
            Self::Tools => "nav.tools",
            Self::Settings => "nav.settings",
            Self::Session => "route.session",
        };
        tr_or(locale, key, self.label())
    }

    pub const fn group_name(self) -> &'static str {
        match self {
            Self::Today
            | Self::Exercises
            | Self::Builder
            | Self::Tabs
            | Self::Statistics
            | Self::Session => "Practice",
            Self::ScaleExplorer
            | Self::Chords
            | Self::RigBuilder
            | Self::Songs
            | Self::Jam
            | Self::Tools
            | Self::Settings => "Studio",
        }
    }

    pub const fn glyph(self) -> &'static str {
        match self {
            Self::Today => "▷",
            Self::Exercises => "⫼",
            Self::Builder => "⊶",
            Self::Tabs => "♬",
            Self::Statistics => "▤",
            Self::ScaleExplorer => "▥",
            Self::Chords | Self::Tools => "⊞",
            Self::RigBuilder => "⟐",
            Self::Songs => "◎",
            Self::Jam => "✦",
            Self::Settings => "⚙",
            Self::Session => "●",
        }
    }
}

#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI vector icons for all 11 routes"
)]
fn render_route_icon(route: Route, color: gpui::Hsla) -> Div {
    let box16 = || {
        div()
            .w(px(16.0))
            .h(px(14.0))
            .flex()
            .items_center()
            .justify_center()
    };
    match route {
        Route::Today => box16().text_size(px(12.5)).text_color(color).child("▷"),
        Route::Exercises => box16()
            .flex_row()
            .gap(px(2.0))
            .child(div().w(px(2.0)).h(px(6.0)).rounded(px(1.0)).bg(color))
            .child(div().w(px(2.0)).h(px(12.0)).rounded(px(1.0)).bg(color))
            .child(div().w(px(2.0)).h(px(7.0)).rounded(px(1.0)).bg(color)),
        Route::Builder => box16()
            .flex_col()
            .gap(px(3.0))
            .child(div().w(px(12.0)).h(px(1.5)).rounded(px(1.0)).bg(color))
            .child(div().w(px(9.0)).h(px(1.5)).rounded(px(1.0)).bg(color))
            .child(div().w(px(12.0)).h(px(1.5)).rounded(px(1.0)).bg(color)),
        Route::Tabs => box16()
            .flex_col()
            .gap(px(2.5))
            .child(div().w(px(12.0)).h(px(1.5)).bg(color))
            .child(div().w(px(12.0)).h(px(1.5)).bg(color))
            .child(div().w(px(12.0)).h(px(1.5)).bg(color))
            .child(div().w(px(8.0)).h(px(1.5)).bg(color)),
        Route::Statistics => div()
            .w(px(16.0))
            .h(px(14.0))
            .flex()
            .flex_row()
            .items_end()
            .justify_center()
            .gap(px(2.0))
            .child(div().w(px(2.5)).h(px(5.0)).rounded(px(1.0)).bg(color))
            .child(div().w(px(2.5)).h(px(9.0)).rounded(px(1.0)).bg(color))
            .child(div().w(px(2.5)).h(px(13.0)).rounded(px(1.0)).bg(color)),
        Route::ScaleExplorer => box16()
            .flex_row()
            .gap(px(2.0))
            .child(
                div()
                    .w(px(3.0))
                    .h(px(10.0))
                    .border_1()
                    .border_color(color)
                    .rounded(px(1.0)),
            )
            .child(
                div()
                    .w(px(3.0))
                    .h(px(10.0))
                    .border_1()
                    .border_color(color)
                    .rounded(px(1.0)),
            )
            .child(
                div()
                    .w(px(3.0))
                    .h(px(10.0))
                    .border_1()
                    .border_color(color)
                    .rounded(px(1.0)),
            ),
        Route::RigBuilder => box16()
            .flex_row()
            .gap(px(2.5))
            .child(
                div()
                    .size(px(4.0))
                    .rounded(px(2.0))
                    .border_1()
                    .border_color(color),
            )
            .child(div().size(px(4.0)).rounded(px(2.0)).bg(color))
            .child(
                div()
                    .size(px(4.0))
                    .rounded(px(2.0))
                    .border_1()
                    .border_color(color),
            ),
        Route::Chords => box16()
            .flex_col()
            .gap(px(1.5))
            .child(
                div()
                    .flex()
                    .flex_row()
                    .gap(px(1.5))
                    .child(div().size(px(3.0)).bg(color).rounded(px(0.5)))
                    .child(
                        div()
                            .size(px(3.0))
                            .border_1()
                            .border_color(color)
                            .rounded(px(0.5)),
                    )
                    .child(div().size(px(3.0)).bg(color).rounded(px(0.5))),
            )
            .child(
                div()
                    .flex()
                    .flex_row()
                    .gap(px(1.5))
                    .child(
                        div()
                            .size(px(3.0))
                            .border_1()
                            .border_color(color)
                            .rounded(px(0.5)),
                    )
                    .child(div().size(px(3.0)).bg(color).rounded(px(0.5)))
                    .child(
                        div()
                            .size(px(3.0))
                            .border_1()
                            .border_color(color)
                            .rounded(px(0.5)),
                    ),
            ),
        Route::Jam => box16().text_size(px(13.0)).text_color(color).child("✦"),
        Route::Songs => box16().child(
            div()
                .size(px(11.0))
                .rounded(px(5.5))
                .border_1()
                .border_color(color)
                .flex()
                .items_center()
                .justify_center()
                .child(div().size(px(3.5)).rounded(px(2.0)).bg(color)),
        ),
        Route::Tools => box16()
            .flex_col()
            .gap(px(2.0))
            .child(
                div()
                    .flex()
                    .flex_row()
                    .gap(px(2.0))
                    .child(
                        div()
                            .size(px(4.5))
                            .rounded(px(1.0))
                            .border_1()
                            .border_color(color),
                    )
                    .child(
                        div()
                            .size(px(4.5))
                            .rounded(px(1.0))
                            .border_1()
                            .border_color(color),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_row()
                    .gap(px(2.0))
                    .child(
                        div()
                            .size(px(4.5))
                            .rounded(px(1.0))
                            .border_1()
                            .border_color(color),
                    )
                    .child(
                        div()
                            .size(px(4.5))
                            .rounded(px(1.0))
                            .border_1()
                            .border_color(color),
                    ),
            ),
        Route::Settings => box16().child(
            div()
                .size(px(10.0))
                .rounded(px(5.0))
                .border_2()
                .border_color(color),
        ),
        Route::Session => box16().child(div().size(px(8.0)).rounded(px(4.0)).bg(color)),
    }
}

/// Renders the exact 220px (or 48px collapsed) desktop left navigation sidebar.
pub fn render_sidebar(
    t: &ThemeTokens,
    active: Route,
    collapsed: bool,
    show_desktop_badge_on_songs: bool,
    locale: Locale,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let width = if collapsed { 52.0 } else { 220.0 };

    div()
        .w(px(width))
        .h_full()
        .flex_shrink_0()
        .bg(t.surface_rail)
        .border_r_1()
        .border_color(t.border_subtle)
        .px(px(if collapsed { 6.0 } else { 10.0 }))
        .pt(px(18.0))
        .pb(px(12.0))
        .flex()
        .flex_col()
        .gap(px(18.0))
        .child(render_brand_row(t, collapsed))
        .child(render_quick_jump(t, collapsed, locale, cx))
        .child(
            div()
                .flex_1()
                .flex()
                .flex_col()
                .gap(px(16.0))
                .child(render_nav_group(
                    t,
                    &tr_or(locale, "nav.group.practice", "Practice"),
                    &Route::PRACTICE_GROUP,
                    active,
                    collapsed,
                    false,
                    locale,
                    cx,
                ))
                .child(render_nav_group(
                    t,
                    &tr_or(locale, "nav.group.studio", "Studio"),
                    &Route::STUDIO_GROUP,
                    active,
                    collapsed,
                    show_desktop_badge_on_songs,
                    locale,
                    cx,
                )),
        )
        .child(render_sidebar_footer(t, collapsed, locale, cx))
}

/// Renders the compact mobile top bar + fixed bottom navigation bar for narrow mobile viewports.
pub fn render_mobile_header(t: &ThemeTokens, cx: &Context<'_, GuitaristGpuiApp>) -> Div {
    div()
        .w_full()
        .h(px(48.0))
        .px(px(14.0))
        .bg(t.surface_rail)
        .border_b_1()
        .border_color(t.border_subtle)
        .flex()
        .flex_row()
        .items_center()
        .justify_between()
        .child(render_brand_row(t, false))
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(6.0))
                .child(
                    div()
                        .id("mobile-tools-btn")
                        .px(px(9.0))
                        .py(px(5.0))
                        .rounded(px(6.0))
                        .bg(t.surface_elevated)
                        .border_1()
                        .border_color(t.border_subtle)
                        .text_size(px(11.5))
                        .text_color(t.text_primary)
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.set_route(Route::Tools, cx)))
                        .child("Tools"),
                )
                .child(
                    div()
                        .id("mobile-rig-btn")
                        .px(px(9.0))
                        .py(px(5.0))
                        .rounded(px(6.0))
                        .bg(t.surface_elevated)
                        .border_1()
                        .border_color(t.border_subtle)
                        .text_size(px(11.5))
                        .text_color(t.text_primary)
                        .cursor_pointer()
                        .on_click(
                            cx.listener(|this, _, _, cx| this.set_route(Route::RigBuilder, cx)),
                        )
                        .child("Rig"),
                )
                .child(
                    div()
                        .id("mobile-settings-btn")
                        .size(px(32.0))
                        .rounded(px(6.0))
                        .flex()
                        .items_center()
                        .justify_center()
                        .text_size(px(15.0))
                        .text_color(t.text_secondary)
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.set_route(Route::Settings, cx)))
                        .child("⚙"),
                ),
        )
}

pub fn render_mobile_bottom_bar(
    t: &ThemeTokens,
    active: Route,
    locale: Locale,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let mut bar = div()
        .w_full()
        .h(px(58.0))
        .bg(t.surface_rail)
        .border_t_1()
        .border_color(t.border_subtle)
        .px(px(4.0))
        .flex()
        .flex_row()
        .items_center();

    for route in Route::PRACTICE_GROUP {
        let is_active = route == active;
        let id = SharedString::from(format!("mobile-nav-{}", route.slug()));
        bar = bar.child(
            div()
                .id(id)
                .flex_1()
                .h_full()
                .flex()
                .flex_col()
                .items_center()
                .justify_center()
                .gap(px(2.0))
                .text_color(if is_active {
                    t.accent_primary
                } else {
                    t.text_secondary
                })
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| this.set_route(route, cx)))
                .child(render_route_icon(
                    route,
                    if is_active {
                        t.accent_primary
                    } else {
                        t.text_secondary
                    },
                ))
                .child(
                    div()
                        .text_size(px(10.0))
                        .font_weight(FontWeight::MEDIUM)
                        .child(SharedString::from(route.localized_label(locale))),
                ),
        );
    }

    bar
}

fn render_brand_row(t: &ThemeTokens, collapsed: bool) -> Div {
    div()
        .flex()
        .flex_row()
        .items_center()
        .when(collapsed, Styled::justify_center)
        .gap(px(9.0))
        .px(px(if collapsed { 0.0 } else { 6.0 }))
        .child(render_brand_logo_mark())
        .when(!collapsed, |el| {
            el.child(
                div()
                    .flex()
                    .flex_row()
                    .items_baseline()
                    .text_size(px(15.0))
                    .child(
                        div()
                            .font_weight(FontWeight::BOLD)
                            .text_color(t.text_primary)
                            .child("guitarist"),
                    )
                    .child(
                        div()
                            .font_weight(FontWeight::NORMAL)
                            .text_color(t.text_secondary)
                            .child(".tools"),
                    ),
            )
        })
}

/// Vector guitar-pick mark with 3 studio waveform bars matching `BrandMark.tsx` 1:1.
fn render_brand_logo_mark() -> impl IntoElement {
    canvas(
        |_, _, _| {},
        |bounds, (), window, _| {
            let s = f32::from(bounds.size.width).min(f32::from(bounds.size.height)) / 64.0;
            let ox = f32::from(bounds.origin.x);
            let oy = f32::from(bounds.origin.y);
            let pt = |x: f32, y: f32| point(px(ox + x * s), px(oy + y * s));

            let pick_pts = [
                pt(32.0, 9.0),
                pt(47.0, 16.0),
                pt(50.0, 26.0),
                pt(44.0, 41.0),
                pt(32.0, 55.5),
                pt(20.0, 41.0),
                pt(14.0, 26.0),
                pt(17.0, 16.0),
            ];
            let mut fill_b = PathBuilder::fill();
            fill_b.add_polygon(&pick_pts, true);
            if let Ok(path) = fill_b.build() {
                window.paint_path(path, rgb(0x0019_1922));
            }
            let mut stroke_b = PathBuilder::stroke(px((2.8 * s).max(1.2)));
            stroke_b.add_polygon(&pick_pts, true);
            if let Ok(path) = stroke_b.build() {
                window.paint_path(path, rgb(0x00f4_f4f5));
            }

            let draw_bar =
                |window: &mut gpui::Window, x: f32, y: f32, h: f32, bg: gpui::Background| {
                    let mut q = fill(
                        gpui::Bounds::new(pt(x, y), size(px(3.8 * s), px(h * s))),
                        bg,
                    );
                    q.corner_radii = Corners::all(px((1.9 * s).max(1.0)));
                    window.paint_quad(q);
                };
            draw_bar(window, 22.2, 23.5, 14.5, rgba(0xf4f4_f5eb).into());
            draw_bar(
                window,
                30.1,
                18.5,
                24.5,
                linear_gradient(
                    180.0,
                    linear_color_stop(rgb(0x009c_a5ff), 0.0),
                    linear_color_stop(rgb(0x006b_77ff), 1.0),
                ),
            );
            draw_bar(window, 38.0, 23.5, 14.5, rgba(0xf4f4_f5eb).into());
        },
    )
    .size(px(28.0))
    .flex_shrink_0()
}

fn render_quick_jump(
    t: &ThemeTokens,
    collapsed: bool,
    locale: Locale,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> impl IntoElement {
    div()
        .id("quick-jump-btn")
        .flex()
        .flex_row()
        .items_center()
        .when(collapsed, Styled::justify_center)
        .when(!collapsed, Styled::justify_between)
        .h(px(30.0))
        .w_full()
        .px(px(if collapsed { 0.0 } else { 8.0 }))
        .rounded(px(6.0))
        .bg(t.surface_panel)
        .border_1()
        .border_color(t.border_subtle)
        .cursor_pointer()
        .on_click(cx.listener(|this, _, _, cx| this.toggle_palette(cx)))
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(6.0))
                .text_size(px(12.0))
                .text_color(t.text_muted)
                .child(
                    div()
                        .size(px(10.0))
                        .rounded(px(5.0))
                        .border_1()
                        .border_color(t.text_muted),
                )
                .when(!collapsed, |el| {
                    el.child(SharedString::from(tr_or(
                        locale,
                        "nav.quickJump",
                        "Quick jump...",
                    )))
                }),
        )
        .when(!collapsed, |el| {
            el.child(
                div()
                    .px(px(5.0))
                    .py(px(1.0))
                    .rounded(px(4.0))
                    .bg(t.surface_sunken)
                    .border_1()
                    .border_color(t.border_subtle)
                    .font_family("JetBrains Mono")
                    .text_size(px(10.0))
                    .text_color(t.text_secondary)
                    .child("⌘K"),
            )
        })
}

fn render_nav_group(
    t: &ThemeTokens,
    title: &str,
    routes: &[Route],
    active: Route,
    collapsed: bool,
    show_desktop_badge_on_songs: bool,
    locale: Locale,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let mut list = div().flex().flex_col().gap(px(2.0));
    for &route in routes {
        let is_active = route == active;
        let id = SharedString::from(format!("nav-{}", route.slug()));
        let show_badge =
            !collapsed && matches!(route, Route::Songs | Route::Jam) && show_desktop_badge_on_songs;

        list = list.child(
            div()
                .id(id)
                .flex()
                .flex_row()
                .items_center()
                .when(collapsed, Styled::justify_center)
                .when(!collapsed, Styled::justify_between)
                .h(px(27.0))
                .px(px(if collapsed { 0.0 } else { 8.0 }))
                .rounded(px(6.0))
                .when(is_active, |el| el.bg(t.nav_active_bg))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| this.set_route(route, cx)))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(9.0))
                        .child(render_route_icon(
                            route,
                            if is_active {
                                t.accent_primary
                            } else {
                                t.text_secondary
                            },
                        ))
                        .when(!collapsed, |el| {
                            el.child(
                                div()
                                    .text_size(px(13.0))
                                    .font_weight(FontWeight::MEDIUM)
                                    .text_color(if is_active {
                                        t.text_primary
                                    } else {
                                        t.text_secondary
                                    })
                                    .child(SharedString::from(route.localized_label(locale))),
                            )
                        }),
                )
                .when(show_badge, |el| {
                    el.child(
                        div()
                            .px(px(5.0))
                            .py(px(1.0))
                            .rounded(px(4.0))
                            .bg(t.surface_panel)
                            .border_1()
                            .border_color(t.border_subtle)
                            .font_family("JetBrains Mono")
                            .text_size(px(9.5))
                            .text_color(t.text_muted)
                            .child("Desktop"),
                    )
                }),
        );
    }

    div()
        .flex()
        .flex_col()
        .gap(px(4.0))
        .when(!collapsed, |el| {
            el.child(
                div()
                    .px(px(8.0))
                    .text_size(px(11.0))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(t.text_muted)
                    .child(SharedString::from(title.to_string())),
            )
        })
        .child(list)
}

fn render_sidebar_footer(
    t: &ThemeTokens,
    collapsed: bool,
    locale: Locale,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let kbd = |label: &'static str| {
        div()
            .px(px(5.0))
            .py(px(1.0))
            .rounded(px(4.0))
            .bg(t.surface_sunken)
            .border_1()
            .border_color(t.border_subtle)
            .font_family("JetBrains Mono")
            .text_size(px(10.0))
            .text_color(t.text_secondary)
            .child(label)
    };

    div()
        .w_full()
        .pt(px(8.0))
        .border_t_1()
        .border_color(t.border_subtle)
        .flex()
        .flex_col()
        .gap(px(2.0))
        .child(
            div()
                .id("sidebar-shortcuts-btn")
                .flex()
                .flex_row()
                .items_center()
                .when(collapsed, Styled::justify_center)
                .when(!collapsed, Styled::justify_between)
                .h(px(27.0))
                .px(px(if collapsed { 0.0 } else { 8.0 }))
                .rounded(px(6.0))
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| this.toggle_shortcuts(cx)))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .text_size(px(12.5))
                        .text_color(t.text_secondary)
                        .child(
                            div()
                                .w(px(12.0))
                                .h(px(8.0))
                                .rounded(px(2.0))
                                .border_1()
                                .border_color(t.text_secondary),
                        )
                        .when(!collapsed, |el| {
                            el.child(SharedString::from(tr_or(
                                locale,
                                "shortcuts.title",
                                "Keyboard shortcuts",
                            )))
                        }),
                )
                .when(!collapsed, |el| el.child(kbd("?"))),
        )
        .child(
            div()
                .id("sidebar-collapse-btn")
                .flex()
                .flex_row()
                .items_center()
                .when(collapsed, Styled::justify_center)
                .when(!collapsed, Styled::justify_between)
                .h(px(27.0))
                .px(px(if collapsed { 0.0 } else { 8.0 }))
                .rounded(px(6.0))
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| this.toggle_sidebar(cx)))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .text_size(px(12.5))
                        .text_color(t.text_secondary)
                        .child("◧")
                        .when(!collapsed, |el| {
                            el.child(SharedString::from(tr_or(
                                locale,
                                "nav.collapseSidebar",
                                "Collapse sidebar",
                            )))
                        }),
                )
                .when(!collapsed, |el| el.child(kbd("⌘\\"))),
        )
}
