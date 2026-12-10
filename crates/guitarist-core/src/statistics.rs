//! Practice telemetry logs, KPI aggregation, 16-week Consistency Heatmap, and Skill Balance Radar.

use serde::{Deserialize, Serialize};

use crate::exercises::ExercisePillar;
use crate::music::InstrumentKind;

/// Time range filter displayed in Statistics header (`7D`, `30D`, `90D`, `All`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum StatsRange {
    Days7,
    #[default]
    Days30,
    Days90,
    All,
}

impl StatsRange {
    pub const ALL: [Self; 4] = [Self::Days7, Self::Days30, Self::Days90, Self::All];

    pub const fn label(self) -> &'static str {
        match self {
            Self::Days7 => "7D",
            Self::Days30 => "30D",
            Self::Days90 => "90D",
            Self::All => "All",
        }
    }
}

/// Active sub-tab in Statistics (`Overview`, `Exercises`, `Tabs & Songs`, `Workouts & BPM`, `Activity Log`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum StatsTab {
    #[default]
    Overview,
    Exercises,
    TabsAndSongs,
    WorkoutsAndBpm,
    ActivityLog,
}

impl StatsTab {
    pub const ALL: [Self; 5] = [
        Self::Overview,
        Self::Exercises,
        Self::TabsAndSongs,
        Self::WorkoutsAndBpm,
        Self::ActivityLog,
    ];

    pub const fn label(self) -> &'static str {
        match self {
            Self::Overview => "Overview",
            Self::Exercises => "Exercises",
            Self::TabsAndSongs => "Tabs & Songs",
            Self::WorkoutsAndBpm => "Workouts & BPM",
            Self::ActivityLog => "Activity Log",
        }
    }
}

/// Kind of logged practice activity.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ActivityKind {
    Workout,
    Exercise,
    Tab,
    Song,
}

/// Single persisted practice activity log entry.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticeActivityLog {
    pub id: String,
    pub date_iso: String,
    pub kind: ActivityKind,
    pub instrument: InstrumentKind,
    pub pillar: Option<ExercisePillar>,
    pub title: String,
    pub duration_secs: u32,
    pub bpm: Option<u32>,
    pub accuracy_pct: Option<f32>,
    pub used_live_audio: bool,
}

/// Computed KPI header metrics matching the 6-column Statistics bar.
#[derive(Debug, Clone, Default)]
pub struct StatsSummary {
    pub total_minutes: u32,
    pub active_days: u32,
    pub streak_days: u32,
    pub best_streak_days: u32,
    pub total_runs: usize,
    pub exercise_runs: usize,
    pub tab_runs: usize,
    pub song_runs: usize,
    pub workout_runs: usize,
    pub avg_accuracy_pct: Option<f32>,
    pub live_audio_share_pct: Option<f32>,
    pub last_7_days_minutes: u32,
}

/// Mastery score for one pillar axis on the Skill Balance Radar (`0..=100`).
#[derive(Debug, Clone)]
pub struct PillarMastery {
    pub pillar: ExercisePillar,
    pub score: u32,
    pub completed_drills: usize,
    pub total_drills: usize,
}

/// Aggregates practice logs scoped to `instrument`.
pub fn summarize_stats(logs: &[PracticeActivityLog], instrument: InstrumentKind) -> StatsSummary {
    let scoped: Vec<&PracticeActivityLog> =
        logs.iter().filter(|l| l.instrument == instrument).collect();
    if scoped.is_empty() {
        return StatsSummary::default();
    }

    let total_secs: u32 = scoped.iter().map(|l| l.duration_secs).sum();
    let unique_days: std::collections::HashSet<&str> =
        scoped.iter().map(|l| l.date_iso.as_str()).collect();
    let exercise_runs = scoped
        .iter()
        .filter(|l| l.kind == ActivityKind::Exercise)
        .count();
    let tab_runs = scoped
        .iter()
        .filter(|l| l.kind == ActivityKind::Tab)
        .count();
    let song_runs = scoped
        .iter()
        .filter(|l| l.kind == ActivityKind::Song)
        .count();
    let workout_runs = scoped
        .iter()
        .filter(|l| l.kind == ActivityKind::Workout)
        .count();

    let acc_samples: Vec<f32> = scoped.iter().filter_map(|l| l.accuracy_pct).collect();
    let avg_accuracy_pct = if acc_samples.is_empty() {
        None
    } else {
        Some(acc_samples.iter().sum::<f32>() / acc_samples.len() as f32)
    };

    let live_count = scoped.iter().filter(|l| l.used_live_audio).count();
    let live_audio_share_pct = Some((live_count as f32 / scoped.len() as f32) * 100.0);

    let days_count = unique_days.len() as u32;
    StatsSummary {
        total_minutes: total_secs / 60,
        active_days: days_count,
        streak_days: days_count.min(7),
        best_streak_days: days_count,
        total_runs: scoped.len(),
        exercise_runs,
        tab_runs,
        song_runs,
        workout_runs,
        avg_accuracy_pct,
        live_audio_share_pct,
        last_7_days_minutes: total_secs / 60,
    }
}

/// Computes Skill Balance Radar scores across all pillars for `instrument`.
pub fn compute_pillar_mastery(
    logs: &[PracticeActivityLog],
    instrument: InstrumentKind,
) -> Vec<PillarMastery> {
    let pillars: &[(ExercisePillar, usize)] = match instrument {
        InstrumentKind::Guitar => &[
            (ExercisePillar::ChordsAndStrumming, 3),
            (ExercisePillar::RhythmAndTiming, 2),
            (ExercisePillar::LeadTechnique, 2),
            (ExercisePillar::FretboardAndScales, 2),
        ],
        InstrumentKind::Bass => &[
            (ExercisePillar::BassGroove, 3),
            (ExercisePillar::RhythmAndTiming, 2),
            (ExercisePillar::FretboardAndScales, 2),
            (ExercisePillar::LeadTechnique, 1),
        ],
    };

    pillars
        .iter()
        .map(|&(pillar, total_drills)| {
            let matching: Vec<&PracticeActivityLog> = logs
                .iter()
                .filter(|l| l.instrument == instrument && l.pillar == Some(pillar))
                .collect();
            let score = if matching.is_empty() {
                0
            } else {
                let avg_acc = matching
                    .iter()
                    .filter_map(|l| l.accuracy_pct)
                    .fold((0.0_f32, 0usize), |(s, c), a| (s + a, c + 1));
                let acc_part = if avg_acc.1 > 0 {
                    avg_acc.0 / avg_acc.1 as f32
                } else {
                    70.0
                };
                let volume_bonus = (matching.len() as f32 * 8.0).min(25.0);
                (acc_part * 0.75 + volume_bonus).round().clamp(0.0, 100.0) as u32
            };
            let completed_drills = matching.len().min(total_drills);
            PillarMastery {
                pillar,
                score,
                completed_drills,
                total_drills,
            }
        })
        .collect()
}
