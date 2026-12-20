import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ExerciseMasteryCard, SkillPillarScore } from '../../domain/exerciseAnalytics';
import { ExerciseMasteryGrid, type ExerciseMasteryLabels } from './ExerciseMasteryGrid';
import { SkillRadarCard, type SkillRadarLabels } from './SkillRadarCard';

const MASTERY_LABELS: ExerciseMasteryLabels = {
  title: 'All 9 Exercises Mastery',
  subtitle: 'Track progression',
  masteryLabel: 'Mastery',
  cleanCeiling: 'Clean ceiling',
  avgAccuracy: 'Avg Accuracy',
  coverage: 'Neck Coverage',
  scaleDegrees: 'Scale degrees',
  bestBpm: 'Best BPM',
  runSingularLabel: 'run',
  runsLabel: 'runs',
  startDrill: 'Practice',
  inspectDrill: 'Details',
  unexplored: 'Not started',
  trendImproving: 'Improving',
  trendSteady: 'Steady',
  trendDeclining: 'Dipping',
  exerciseLabels: {
    'gallop-sync': 'Gallop & Rhythm Sync',
    'guide-tones': 'Guide Tones Through Changes',
    'rhythmic-displacement': 'Rhythmic Displacement',
    'call-response': 'Call & Response',
    'open-chords': 'Open Chords',
    'barre-chords': 'Barre Chords',
    strumming: 'Strumming Patterns',
    bending: 'Bend Intonation',
    legato: 'Legato Practice',
    'caged-shapes': 'CAGED Shapes',
    'scale-heatmap': 'Scale Heatmap',
    'bass-patterns': 'Bass Patterns',
    'bass-arpeggios': 'Bass Arpeggios',
    'bass-3nps': 'Bass 3NPS & Octave Shifts',
    'bass-horizontal': 'Bass Horizontal Runs',
    'bass-berklee': 'Bass Berklee Positions',
  },
  categoryLabels: {
    rhythm: 'Rhythm & Picking',
    chords: 'Chords & Strumming',
    lead: 'Lead, Bends & Legato',
    fretboard: 'Fretboard & Scales',
  },
};

const RADAR_LABELS: SkillRadarLabels = {
  title: 'Skill Balance Radar',
  subtitle: 'Mastery across pillars',
  practicedOf: (p, t) => `${p}/${t} drills`,
  practiceNext: 'Try a drill',
  emptyHint: 'Empty',
  categoryLabels: MASTERY_LABELS.categoryLabels,
};

function makeCard(overrides: Partial<ExerciseMasteryCard>): ExerciseMasteryCard {
  return {
    exerciseId: 'bending',
    category: 'lead',
    label: 'Bend Intonation',
    icon: 'show_chart',
    route: '/exercises?tab=bending',
    drilldownItemId: 'exercise:bending:regular',
    runCount: 1,
    totalDurationSec: 60,
    lastPracticedIso: '2026-12-08T10:00:00.000Z',
    masteryScore: 45,
    trend: 'steady',
    accuracyDeltaPct: null,
    avgAccuracyPct: null,
    latestAccuracyPct: null,
    bestBpm: null,
    targetBpm: null,
    cleanCeilingBpm: null,
    breakdownBpm: null,
    avgTimingOffsetMs: null,
    avgTimingStdDevMs: null,
    avgTightHitPct: null,
    avgPitchErrorCents: null,
    avgLegatoPurityPct: null,
    peakNotesPerSec: null,
    bestCoveragePct: null,
    ...overrides,
  };
}

describe('ExerciseMasteryGrid & SkillRadarCard visual regressions', () => {
  it('uses singular run label in both signature fallback and footer when runCount is 1', () => {
    const html = renderToStaticMarkup(
      createElement(ExerciseMasteryGrid, {
        exercises: [
          makeCard({ exerciseId: 'bending', runCount: 1 }),
          makeCard({ exerciseId: 'gallop-sync', category: 'rhythm', runCount: 5, bestBpm: 140 }),
        ],
        categoryFilter: 'all',
        labels: MASTERY_LABELS,
        onInspectItem: () => {},
        onStartExercise: () => {},
      }),
    );

    expect(html).not.toContain('1 runs');
    expect(html).toContain('>1 run</p>');
    expect(html).toContain('1 run · 1m');
    expect(html).toContain('5 runs · 1m');
  });

  it('renders SkillRadarCard with widened 410x244 viewBox so left/right axis labels have clearance', () => {
    const pillars: SkillPillarScore[] = [
      { category: 'chords', label: 'Chords', icon: 'music_note', score: 80, runCount: 2, totalDurationSec: 600, avgAccuracyPct: 88, practicedExercises: 2, totalExercises: 3, recommendedRoute: '/exercises?tab=strumming' },
      { category: 'rhythm', label: 'Rhythm', icon: 'graphic_eq', score: 84, runCount: 3, totalDurationSec: 900, avgAccuracyPct: 86, practicedExercises: 2, totalExercises: 2, recommendedRoute: '/exercises?tab=call-response' },
      { category: 'lead', label: 'Lead', icon: 'show_chart', score: 75, runCount: 2, totalDurationSec: 500, avgAccuracyPct: 82, practicedExercises: 2, totalExercises: 2, recommendedRoute: '/exercises?tab=legato' },
      { category: 'fretboard', label: 'Fretboard', icon: 'grid_on', score: 42, runCount: 1, totalDurationSec: 300, avgAccuracyPct: 88, practicedExercises: 1, totalExercises: 2, recommendedRoute: '/exercises?tab=scale-heatmap' },
    ];
    const html = renderToStaticMarkup(
      createElement(SkillRadarCard, { pillars, labels: RADAR_LABELS }),
    );

    expect(html).toContain('viewBox="0 0 410 244"');
    expect(html).toContain('Fretboard &amp; Scales');
    expect(html).toContain('Rhythm &amp; Picking');
    expect(html).toContain('role="group"');
  });

  it('renders dynamic 3-pillar equilateral triangle radar geometry in Bass mode', () => {
    const bassPillars: SkillPillarScore[] = [
      { category: 'rhythm', label: 'Rhythm', icon: 'graphic_eq', score: 82, runCount: 2, totalDurationSec: 400, avgAccuracyPct: 89, practicedExercises: 1, totalExercises: 2, recommendedRoute: '/exercises?tab=call-response' },
      { category: 'lead', label: 'Lead', icon: 'show_chart', score: 65, runCount: 1, totalDurationSec: 200, avgAccuracyPct: 80, practicedExercises: 1, totalExercises: 1, recommendedRoute: '/exercises?tab=legato' },
      { category: 'fretboard', label: 'Fretboard', icon: 'grid_on', score: 74, runCount: 2, totalDurationSec: 500, avgAccuracyPct: 91, practicedExercises: 2, totalExercises: 3, recommendedRoute: '/exercises?tab=bass-patterns' },
    ];
    const html = renderToStaticMarkup(
      createElement(SkillRadarCard, { pillars: bassPillars, labels: RADAR_LABELS }),
    );

    expect(html).not.toContain('Chords &amp; Strumming');
    expect(html).toContain('Rhythm &amp; Picking');
    expect(html).toContain('Fretboard &amp; Scales');
    // 4 concentric triangular rings + 1 radar area polygon = 5 polygons, each with 3 coordinate pairs
    const polygons = html.match(/points="([^"]+)"/g) ?? [];
    expect(polygons).toHaveLength(5);
    for (const poly of polygons) {
      const coords = poly.replace(/^points="/, '').replace(/"$/, '').trim().split(/\s+/);
      expect(coords).toHaveLength(3);
    }
  });
});
