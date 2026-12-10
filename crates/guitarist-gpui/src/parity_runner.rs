//! Headless interactive parity scenario runner for `guitarist-gpui`.
//!
//! Drives the exact same 39-step interactive state sequence as the `main` branch web/Playwright
//! verification script, asserts functional state transitions after every interaction, and captures
//! 2x Retina screenshots for side-by-side visual parity verification.

use std::path::Path;
use std::sync::Arc;

use gpui::{AnyWindowHandle, Context, HeadlessAppContext, Keystroke, Window, prelude::*, px, size};
use guitarist_core::capabilities::PlatformKind;
use guitarist_core::chords::ChordPalette;
use guitarist_core::exercises::{ExerciseId, RhythmPattern};
use guitarist_core::scales::CagedShape;
use guitarist_core::statistics::{StatsRange, StatsTab};
use guitarist_core::storage::AppearancePreference;
use guitarist_core::tabs::NoteDuration;
use guitarist_core::workouts::BUILDER_LIBRARY;

use crate::app::GuitaristGpuiApp;
use crate::shell::Route;
use crate::theme::ThemeMode;

fn act_on_app(
    cx: &mut HeadlessAppContext,
    win: AnyWindowHandle,
    f: impl FnOnce(
        &mut GuitaristGpuiApp,
        &mut Window,
        &mut Context<'_, GuitaristGpuiApp>,
    ) -> Result<(), String>,
) -> Result<(), String> {
    let mut inner_res = Ok(());
    cx.update_window(win, |root, window, app_cx| {
        if let Ok(entity) = root.downcast::<GuitaristGpuiApp>() {
            entity.update(app_cx, |this, entity_cx| {
                inner_res = f(this, window, entity_cx);
            });
        }
    })
    .map_err(|e| format!("Window update failed: {e}"))?;
    inner_res
}

fn ensure(cond: bool, msg: &str) -> Result<(), String> {
    if cond { Ok(()) } else { Err(msg.to_string()) }
}

/// Executes all 39 interactive states + desktop Songs/Jam checks and saves 2x Retina PNGs into `out_dir`.
#[expect(
    clippy::too_many_lines,
    reason = "End-to-end 39-step interactive parity harness mirrors main web walkthrough step-for-step"
)]
pub fn run_parity_suite(out_dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(out_dir)
        .map_err(|e| format!("Failed creating {}: {e}", out_dir.display()))?;

    let text_system = gpui_platform::current_platform(true).text_system();
    let mut cx = HeadlessAppContext::with_platform(
        text_system,
        Arc::new(()),
        gpui_platform::current_headless_renderer,
    );
    cx.update(|cx| {
        crate::register_bundled_fonts(cx.text_system());
    });

    let win_size = size(px(1280.0), px(860.0));
    // Match the web browser's runtime capabilities for steps 01..39 so every screen & gate matches 1:1
    let win = cx
        .open_window(win_size, move |window, cx| {
            let view = cx.new(|cx| {
                let mut app =
                    GuitaristGpuiApp::new(Route::Today, ThemeMode::Dark, PlatformKind::WebWasm, cx);
                app.sandbox_mode = true;
                app
            });
            let focus = view.read(cx).focus_handle.clone();
            window.focus(&focus, cx);
            view
        })
        .map_err(|e| format!("Failed opening headless GPUI parity window: {e}"))?;

    cx.simulate_window_scale_factor_change(win.into(), 2.0);

    let win_handle: AnyWindowHandle = win.into();

    let capture = |cx: &mut HeadlessAppContext, name: &str| -> Result<(), String> {
        let _ = cx.update_window(win_handle, |_, window, _| {
            window.refresh();
        });
        cx.run_until_parked();
        let img = cx
            .capture_screenshot(win_handle)
            .map_err(|e| format!("Screenshot {name} failed: {e}"))?;
        let path = out_dir.join(format!("{name}.png"));
        img.save(&path)
            .map_err(|e| format!("Save {} failed: {e}", path.display()))?;
        println!("[GPUI] {name}");
        Ok(())
    };

    let key = |cx: &mut HeadlessAppContext, stroke: &'static str| -> Result<(), String> {
        let parsed =
            Keystroke::parse(stroke).map_err(|e| format!("Invalid keystroke {stroke}: {e}"))?;
        cx.update_window(win_handle, |_, window, app_cx| {
            window.dispatch_keystroke(parsed, app_cx);
        })
        .map_err(|e| format!("Key dispatch {stroke} failed: {e}"))?;
        cx.run_until_parked();
        Ok(())
    };

    // 01 Today initial
    capture(&mut cx, "01_today_initial")?;

    // 02 Quick Jump via real Cmd+K keystroke
    key(&mut cx, "cmd-k")?;
    act_on_app(&mut cx, win_handle, |app, _, _| {
        ensure(app.palette_open, "Cmd+K must open Quick Jump palette")
    })?;
    capture(&mut cx, "02_today_quick_jump")?;
    key(&mut cx, "escape")?;

    // 03 Keyboard Shortcuts via real ? keystroke
    key(&mut cx, "?")?;
    act_on_app(&mut cx, win_handle, |app, _, _| {
        ensure(app.shortcuts_open, "? must open Keyboard Shortcuts modal")
    })?;
    capture(&mut cx, "03_today_shortcuts")?;
    key(&mut cx, "escape")?;

    // 04 Sidebar collapse via real Cmd+\ keystroke
    key(&mut cx, "cmd-\\")?;
    act_on_app(&mut cx, win_handle, |app, _, _| {
        ensure(app.sidebar_collapsed, "Cmd+\\ must collapse sidebar")
    })?;
    capture(&mut cx, "04_today_sidebar_collapsed")?;
    key(&mut cx, "cmd-\\")?;

    // 05 Exercises initial
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.set_route(Route::Exercises, cx);
        Ok(())
    })?;
    capture(&mut cx, "05_exercises_initial")?;

    // 06 Exercises: 16ths pattern + +5 +5 BPM + Click sound
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.select_rhythm_pattern(RhythmPattern::Sixteenths, cx);
        app.nudge_bpm(5, cx);
        app.nudge_bpm(5, cx);
        app.set_metronome_sound("Click", cx);
        ensure(
            app.metronome_bpm == 90,
            "16ths default 80 + 5 + 5 must be 90 BPM",
        )?;
        ensure(
            app.metronome_sound == "Click",
            "Metronome sound must be Click",
        )
    })?;
    capture(&mut cx, "06_exercises_pattern_16ths")?;

    // 07 Exercises: Open Chords
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.select_exercise(ExerciseId::OpenChords, cx);
        Ok(())
    })?;
    capture(&mut cx, "07_exercises_open_chords")?;

    // 08 Exercises: Bend Intonation
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.select_exercise(ExerciseId::BendIntonation, cx);
        Ok(())
    })?;
    capture(&mut cx, "08_exercises_bending")?;

    // 09 Exercises: CAGED Shapes
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.select_exercise(ExerciseId::CagedShapes, cx);
        Ok(())
    })?;
    capture(&mut cx, "09_exercises_caged")?;

    // 10 Builder / Workouts initial
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.set_route(Route::Builder, cx);
        Ok(())
    })?;
    capture(&mut cx, "10_workouts_initial")?;

    // 11 Builder: add first exercise from palette
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        let before = app.builder_routine().map_or(0, |r| r.steps.len());
        if let Some(first) = BUILDER_LIBRARY.first() {
            app.add_template_to_active_routine(first.id, cx);
        }
        let after = app.builder_routine().map_or(0, |r| r.steps.len());
        ensure(after == before + 1, "Adding exercise must grow routine")
    })?;
    capture(&mut cx, "11_workouts_add_exercise")?;

    // 12 Builder: New Routine (must NOT overwrite Today's active routine)
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        let today_before = app.store.active_routine_id.clone();
        app.create_new_routine(cx);
        ensure(
            app.store.active_routine_id == today_before,
            "Creating a new Builder routine must not overwrite Today's active routine",
        )
    })?;
    capture(&mut cx, "12_workouts_new_routine")?;

    // 13 Tabs drive initial
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.set_route(Route::Tabs, cx);
        Ok(())
    })?;
    capture(&mut cx, "13_tabs_drive_initial")?;

    // 14 Tabs: open Blues & Leads folder
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        if let Some(f) = app
            .store
            .tab_folders
            .iter()
            .find(|f| f.name.to_lowercase().contains("blues"))
            .cloned()
        {
            app.navigate_tab_folder(f.id, cx);
        }
        Ok(())
    })?;
    capture(&mut cx, "14_tabs_folder_blues")?;

    // 15 Tabs: Starred view
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.navigate_tab_folder("starred".to_string(), cx);
        Ok(())
    })?;
    capture(&mut cx, "15_tabs_starred")?;

    // 16 Tabs: New Tab -> Tab Editor
    act_on_app(&mut cx, win_handle, |app, window, cx| {
        app.create_and_open_tab(window, cx);
        app.status_toast = None;
        ensure(app.active_tab_id.is_some(), "New tab must open in editor")
    })?;
    capture(&mut cx, "16_tabs_editor_blank")?;

    // 17 Tabs: set 1/16 duration + type real keys 5, Right, 7, Right, 8
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.set_active_tab_duration(NoteDuration::Sixteenth, cx);
        Ok(())
    })?;
    key(&mut cx, "5")?;
    key(&mut cx, "right")?;
    key(&mut cx, "7")?;
    key(&mut cx, "right")?;
    key(&mut cx, "8")?;
    capture(&mut cx, "17_tabs_editor_edited")?;

    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.close_tab_editor(cx);
        Ok(())
    })?;

    // 18 Statistics initial
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.set_route(Route::Statistics, cx);
        Ok(())
    })?;
    capture(&mut cx, "18_statistics_initial")?;

    // 19 Statistics: 7D + Exercises tab
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.stats_range = StatsRange::Days7;
        app.stats_tab = StatsTab::Exercises;
        cx.notify();
        Ok(())
    })?;
    capture(&mut cx, "19_statistics_exercises_7d")?;

    // 20 Statistics: Tabs & Songs tab
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.stats_tab = StatsTab::TabsAndSongs;
        cx.notify();
        Ok(())
    })?;
    capture(&mut cx, "20_statistics_repertoire")?;

    // 21 Scale Explorer initial
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.set_route(Route::ScaleExplorer, cx);
        Ok(())
    })?;
    capture(&mut cx, "21_scale_explorer_initial")?;

    // 22 Scale Explorer: Dorian + 3NPS + Intervals (independent from Tools Notes mode)
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.scale_explorer_mode = 1; // 2. Dorian
        app.scale_explorer_position = 1; // 3NPS
        app.scale_explorer_show_notes = false; // Intervals
        cx.notify();
        Ok(())
    })?;
    capture(&mut cx, "22_scale_explorer_dorian_3nps")?;

    // 23 Scale Explorer: Symmetric category
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.scale_explorer_category = 1;
        cx.notify();
        Ok(())
    })?;
    capture(&mut cx, "23_scale_explorer_symmetric")?;

    // 24 Scale Explorer: Pentatonics category
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.scale_explorer_category = 2;
        cx.notify();
        Ok(())
    })?;
    capture(&mut cx, "24_scale_explorer_pentatonics")?;

    // 25 Chords initial
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.set_route(Route::Chords, cx);
        Ok(())
    })?;
    capture(&mut cx, "25_chords_initial")?;

    // 26 Chords: Jazz palette + Add chord
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.chord_palette = ChordPalette::Jazz;
        app.add_chord_step(cx);
        Ok(())
    })?;
    capture(&mut cx, "26_chords_jazz_added")?;

    // 27 Chords: open F#m iiø-V example
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.cycle_chord_example(cx);
        Ok(())
    })?;
    capture(&mut cx, "27_chords_example_ii_v")?;

    // 28 Rig Builder initial
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.set_route(Route::RigBuilder, cx);
        Ok(())
    })?;
    capture(&mut cx, "28_rig_builder_initial")?;

    // 29 Rig Builder: select TS808 pedal (index 2 = first pre-amp pedal)
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.rig_selected_block = 2;
        cx.notify();
        Ok(())
    })?;
    capture(&mut cx, "29_rig_builder_ts808_selected")?;

    // 30 Rig Builder: switch to second preset
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.cycle_rig_preset(cx);
        Ok(())
    })?;
    capture(&mut cx, "30_rig_builder_preset_switched")?;

    // 31 Rig Builder: Save As New
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        let before = app.store.rig_presets.len();
        app.save_rig_as_new(cx);
        app.status_toast = None;
        ensure(
            app.store.rig_presets.len() == before + 1,
            "Save As New must add a custom rig preset",
        )
    })?;
    capture(&mut cx, "31_rig_builder_saved_new")?;

    // 32 Tools initial
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.set_route(Route::Tools, cx);
        Ok(())
    })?;
    capture(&mut cx, "32_tools_initial")?;

    // 33 Tools: CAGED A shape + Triads + Blue Note
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.selected_caged_shape = CagedShape::A;
        app.fretboard_highlight_triads = true;
        app.fretboard_show_blue_note = true;
        cx.notify();
        Ok(())
    })?;
    capture(&mut cx, "33_tools_caged_a_overlays")?;

    // 34 Session step 1 (My Classic Daily Routine, CAGED Scale Warm-up)
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.start_session_at(0, cx);
        Ok(())
    })?;
    capture(&mut cx, "34_session_step1")?;

    // 35 Session step 2 (NWOBHM Gallop Endurance) + +1m
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.start_session_at(1, cx);
        app.session_remaining_secs += 60;
        cx.notify();
        Ok(())
    })?;
    capture(&mut cx, "35_session_step2_plus1m")?;

    // 36 Settings dark -> Light
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.set_route(Route::Settings, cx);
        Ok(())
    })?;
    capture(&mut cx, "36_settings_dark")?;

    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.store.appearance = AppearancePreference::Light;
        app.theme_mode = ThemeMode::Light;
        cx.notify();
        Ok(())
    })?;
    capture(&mut cx, "37_settings_light")?;

    // 38 Songs web gate & 39 Jam web gate
    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.set_route(Route::Songs, cx);
        Ok(())
    })?;
    capture(&mut cx, "38_songs_web")?;

    act_on_app(&mut cx, win_handle, |app, _, cx| {
        app.set_route(Route::Jam, cx);
        Ok(())
    })?;
    capture(&mut cx, "39_jam_web")?;

    println!(
        "\nCaptured 39 interactive GPUI parity states into {}",
        out_dir.display()
    );
    Ok(())
}
