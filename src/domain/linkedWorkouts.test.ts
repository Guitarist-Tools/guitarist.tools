import { describe, expect, it } from 'vitest';
import { en } from '../i18n/locales/en';
import type { TranslateFn } from '../i18n/useI18n';
import {
  applyExerciseRevision,
  createInitialPracticeData,
  mergePracticeStudies,
} from '../state/storage';
import { DEFAULT_ADVANCED_HEATMAP } from './advancedHeatmap';
import { parseBackup, serializeBackup } from './backup';
import { SEVEN_EIGHT_RIFF } from './displacement';
import {
  normalizeExerciseDefinition, resolveExerciseDefinition,
  type ExerciseDefinition, type ExerciseLibrary, type Trainer,
} from './exerciseLibrary';
import { DEFAULT_GUIDE_TONES } from './guideTones';
import { buildHarmonicFromExplorerPrefs } from './fretboardExplorerHelpers';
import { createBlankRoutine, createLinkedBlock, createStudyBlock, formatBlockSummary, getBuilderPresets } from './linkedWorkouts';
import { resolveWorkspaceMode } from './modes/specs';
import { createWidgetBlock, getHeatmapSettings } from './routineWidgets';
import { legacyScaleToHarmonicSelection, type HarmonicSelection } from './scaleCatalog';
import { deleteStudy, getStudies, newStudy, reviseStudy } from './studies';
import { refreshStudyWorkouts, resolveWorkoutStudy, studyWidget } from './studyWorkouts';
import { filterWorkoutsByInstrument, resolveActiveTodayWorkout } from './todayWorkout';
import type { ScaleType } from './types';

const t: TranslateFn = (key) => en[key];
const edited = {
  id: 'gallop-sync',
  title: 'Rhythm Trainer',
  cues: 'Relax the wrist.\nAccent the first beat.',
  trainer: 'gallop-sync',
  settings: { patternId: 'reverse-gallop' },
} as const satisfies ExerciseDefinition;
const personal = { ...edited, id: 'custom-shuffle' };
const heatmap = {
  id: 'custom-melodic',
  title: 'Melodic minor in thirds',
  cues: 'Start on the third.',
  trainer: 'scale-heatmap',
  settings: { ...DEFAULT_ADVANCED_HEATMAP, family: 'melodic-minor', positionMask: 'horizontal', positionIndex: 2 },
} as const satisfies ExerciseDefinition;
const updatedAtIso = '2026-11-19T21:49:00.000Z';

describe('workout links to the exercise library', () => {
  it('separates the Advanced collection from Classic and shares personal studies by instrument', () => {
    const library: ExerciseLibrary = [edited, personal, heatmap].map((definition) => ({
      id: definition.id, definition, updatedAtIso,
    }));
    const revision = reviseStudy({ ...newStudy('guitar'), title: 'Phrase' });
    const presets = (instrument: 'guitar' | 'bass', profile: 'classic' | 'advanced') =>
      getBuilderPresets(resolveWorkspaceMode({ instrument, profile }), library, t, [], [revision]);
    const classic = presets('guitar', 'classic');
    expect(classic.find((item) => item.id === edited.id)?.label).toBe(edited.title);
    expect(classic.find((item) => item.id === personal.id)?.definition).toEqual(personal);
    expect(classic.find((item) => item.id === revision.id)?.study).toEqual(revision.value);
    const advanced = presets('guitar', 'advanced');
    expect(advanced.some((item) => item.definition)).toBe(false);
    expect(advanced.some((item) => item.id === 'study-guitar-heatmap')).toBe(true);
    expect(advanced.find((item) => item.id === revision.id)?.study).toEqual(revision.value);
    expect(presets('bass', 'advanced').some((item) => item.id === revision.id)).toBe(false);
    // Legacy non-configurable presets are excluded from Builder pickers in all modes.
    for (const list of [classic, advanced, presets('bass', 'classic'), presets('bass', 'advanced')]) {
      expect(list.some((item) => item.id === 'timer' || item.id === 'song')).toBe(false);
    }
  });

  it('keeps incompatible and mixed workouts intact in Classic, even with a saved Today selection', () => {
    const classic = { ...createBlankRoutine('guitar', 'Mixed'), blocks: [
      createLinkedBlock(edited), createWidgetBlock({ type: 'timer' }),
    ] };
    const shared = { ...createBlankRoutine('guitar', 'My set'), blocks: [createWidgetBlock({ type: 'timer' })] };
    const data = createInitialPracticeData();
    const workouts = [...data.customWorkouts, classic, shared];
    expect(filterWorkoutsByInstrument(workouts, 'guitar', 'advanced')).toEqual([shared]);
    expect(filterWorkoutsByInstrument(workouts, 'guitar', 'classic')).toEqual(workouts);
    expect(resolveActiveTodayWorkout({ ...data, activeTodayWorkoutId: classic.id, customWorkouts: workouts,
      workspaceMode: { instrument: 'guitar', profile: 'advanced' } })).toBe(shared);
  });

  it('shows the selected settings, without repeating titles, raw IDs or full coaching notes', () => {
    for (const profile of ['classic', 'advanced'] as const) {
      for (const instrument of ['guitar', 'bass'] as const) {
        const mode = resolveWorkspaceMode({ instrument, profile });
        const presets = getBuilderPresets(mode, [], t);
        for (const { definition, subtitle, label } of presets) {
          if (!definition) continue;
          const block = createLinkedBlock({ ...definition, cues: 'Several\nlines of notes' });
          const summary = formatBlockSummary(block, t);
          for (const description of [subtitle, summary]) {
            expect(description).toBeTruthy();
            expect(description).not.toBe(label);
            expect(description).not.toMatch(/undefined|axis-g|island-pop|\n/);
          }
          if (definition.trainer === 'open-chords') {
            expect(subtitle).toBe('G → D → Em → C');
            expect(summary).toBe(subtitle);
          }
        }
      }
    }
  });

  const changes = {
    'gallop-sync': { patternId: 'downpicking' },
    'scale-heatmap': { positionMask: 'berklee', positionIndex: 1 },
    'heatmap-bass': { positionMask: 'horizontal', positionIndex: 2 },
    'guide-tones': { ...DEFAULT_GUIDE_TONES, transpose: 2, name: 'Turnaround' },
    'rhythmic-displacement': { ...SEVEN_EIGHT_RIFF, mode: 'echo' },
    'open-chords': { bpm: 103, beatsPerChord: 2 },
    'barre-chords': { bpm: 104, progressionId: 'barre-axis-g' },
    strumming: { bpm: 105, patternId: 'straight-8ths', practiceMode: 'single', singleChordId: 'D' },
    'call-response': { bpm: 106, bars: 2, difficulty: 'advanced', earMode: true },
    bending: { mode: 'curve', intervalId: 'one-half', curveShape: 'vibrato', curveDurationMs: 2200, precision: 'studio' },
    legato: { drillId: 'trill-12', baseFret: 5, stringIndex: 1 },
    'caged-shapes': { keyIndex: 6, showChord: true, autoAdvance: true },
    'classic-heatmap': { keyIndex: 3, heatmapScope: 'A', labelMode: 'intervals' },
    'bass-berklee': { rootIndex: 2, scaleType: 'dorian', berkleePosition: 3 },
    'bass-3nps': { rootIndex: 8, octaveOffset: 1, dotLabelMode: 'fingering' },
    'bass-horizontal': { rootIndex: 6, stringIndex: 1, autoAdvance: false },
    'bass-patterns': { rootIndex: 3, selectedId: 'blues-walk' },
    'bass-arpeggios': { rootIndex: 5, selectedId: 'm7b5-arpeggio' },
  } satisfies Record<Trainer, object>;

  it.each(Object.entries(changes))('keeps the authored %s snapshot and workout timing after deletion', (trainer, patch) => {
    const now = Date.parse(updatedAtIso);
    const original = resolveExerciseDefinition([], trainer, t)!;
    const definition = { ...original, id: `custom-${trainer}` };
    const block = createLinkedBlock(definition, { durationMin: 3, defaultBpm: 87 });
    expect(block.exerciseId).toBe(definition.id);
    const instrument = trainer.startsWith('bass-') || trainer === 'heatmap-bass' ? 'bass' : 'guitar';
    const data = {
      ...createInitialPracticeData(),
      customWorkouts: [{ ...createBlankRoutine(instrument, 'Study'), blocks: [block] }],
    };
    const first = applyExerciseRevision(data, definition.id, definition, now);
    const latest = normalizeExerciseDefinition({
      ...definition, title: 'Bridge', cues: 'Listen.\nRepeat.', settings: { ...definition.settings, ...patch },
    })!;
    expect(latest.settings).toMatchObject(patch);
    const edited = applyExerciseRevision(first, definition.id, latest, now + 1);
    const linked = edited.customWorkouts[0]!.blocks[0]!;
    expect(linked).toMatchObject({
      libraryExerciseId: latest.id, exerciseId: latest.id, title: latest.title,
      cues: ['Listen.', 'Repeat.'], durationMin: 3, defaultBpm: 87,
    });
    switch (latest.trainer) {
      case 'gallop-sync': expect(linked.widget).toEqual({ type: 'gallop', ...latest.settings, bpm: 87 }); break;
      case 'heatmap-bass':
      case 'scale-heatmap': expect(linked.widget).toEqual({ type: 'scale-heatmap', advanced: latest.settings }); break;
      case 'bending':
      case 'legato': expect(linked.widget).toEqual({ type: latest.trainer, ...latest.settings }); break;
      default: expect(linked.widget).toEqual({ type: 'exercise', definition: latest });
    }
    const deleted = applyExerciseRevision(edited, definition.id, null, now + 2);
    const restored = parseBackup(serializeBackup(deleted), createInitialPracticeData());
    if (!restored.ok) throw new Error(restored.error);
    const detached = restored.data.customWorkouts[0]!.blocks[0]!;
    expect(detached.libraryExerciseId).toBeUndefined();
    expect(detached).toMatchObject({
      exerciseId: latest.id, title: latest.title, cues: linked.cues, durationMin: 3, defaultBpm: 87,
    });
    expect(detached.widget).toEqual(linked.widget);
    if (trainer === 'bending') expect(formatBlockSummary(detached, t)).toContain('1½');
  });

  it('follows edits and resets without changing workout overrides or legacy Gallops', () => {
    const legacy = createWidgetBlock({ type: 'gallop', patternId: 'downpicking', bpm: 154 });
    const linked = { ...createLinkedBlock(edited), defaultBpm: 87, durationMin: 3, updatedAt: updatedAtIso };
    const data = {
      ...createInitialPracticeData(),
      customWorkouts: [{ ...createBlankRoutine('guitar', 'Warmup'), blocks: [legacy, linked] }],
    };
    const now = Date.parse(updatedAtIso);
    const next = applyExerciseRevision(data, edited.id, edited, now);
    const during = next.customWorkouts[0]!.blocks;
    expect(during[0]).toBe(legacy);
    expect(during[1]).toMatchObject({
      title: edited.title, cues: edited.cues.split('\n'), durationMin: 3, defaultBpm: 87, updatedAt: updatedAtIso,
      widget: { type: 'gallop', patternId: 'reverse-gallop', bpm: 87 },
    });
    const reset = applyExerciseRevision(next, edited.id, null, now + 1);
    expect(reset.customWorkouts[0]!.blocks[0]).toBe(legacy);
    expect(reset.customWorkouts[0]!.blocks[1]).toMatchObject({
      libraryExerciseId: edited.id, title: en['exercises.tab.gallopSync'], cues: [], durationMin: 3,
      widget: { type: 'gallop', patternId: 'gallop', bpm: 87 },
    });
  });

  it('keeps the most recent playable copy after offline deletion, backup and another sync', () => {
    const now = Date.parse(updatedAtIso);
    const linked = { ...createLinkedBlock(heatmap), defaultBpm: 67, durationMin: 5, updatedAt: updatedAtIso };
    const data = {
      ...createInitialPracticeData(),
      customWorkouts: [{ ...createBlankRoutine('guitar', 'Scales'), blocks: [linked] }],
    };
    const previous = applyExerciseRevision(data, heatmap.id, heatmap, now);
    const settings = { ...heatmap.settings, positionMask: 'berklee' as const, positionIndex: 4 };
    const next = applyExerciseRevision(previous, heatmap.id, { ...heatmap, settings }, now + 1);
    const restored = parseBackup(serializeBackup(next), createInitialPracticeData());
    if (!restored.ok) throw new Error(restored.error);
    expect(restored.data.customWorkouts[0]!.blocks[0]?.libraryExerciseId).toBe(heatmap.id);
    const removal = deleteStudy(heatmap.id, restored.data.studies);
    const detached = mergePracticeStudies(restored.data, [removal]);
    const merged = mergePracticeStudies(detached, restored.data.studies!);
    const copy = parseBackup(serializeBackup(merged), createInitialPracticeData());
    if (!copy.ok) throw new Error(copy.error);
    const block = copy.data.customWorkouts[0]!.blocks[0]!;
    expect(block.libraryExerciseId).toBeUndefined();
    expect(block).toMatchObject({
      title: heatmap.title, defaultBpm: 67, durationMin: 5, updatedAt: removal.updatedAtIso,
      widget: { type: 'study', studyId: heatmap.id },
    });
    if (block.widget?.type !== 'study') throw new Error('Expected a pinned study');
    expect(resolveWorkoutStudy(block.widget, copy.data.studies!, t)?.scale?.settings).toEqual(settings);
  });

  it('follows exercise BPM across edits and resets unless the step has its own tempo', () => {
    const mode = resolveWorkspaceMode({ instrument: 'guitar', profile: 'advanced' });
    const original = getStudies([], mode, t).find((s) => s.id === 'study-guitar-guide')!;
    const blocks = [
      createStudyBlock(original),
      createStudyBlock(original, { defaultBpm: original.bpm }),
      createStudyBlock(original, { defaultBpm: 53, useBlockTempo: false }),
      createStudyBlock(original, { defaultBpm: original.bpm, useBlockTempo: true }),
      createStudyBlock(original, { defaultBpm: 54 }),
    ].map(block => ({ ...block, durationMin: 3, updatedAt: updatedAtIso }));
    expect(blocks[2]?.defaultBpm).toBe(original.bpm);
    const data = { ...createInitialPracticeData(),
      customWorkouts: [{ ...createBlankRoutine('guitar', 'Set'), blocks }] };
    const edit = reviseStudy({ ...original, bpm: 121 });
    const edited = mergePracticeStudies(data, [edit]);
    const linked = edited.customWorkouts[0]!.blocks;
    expect(linked.map(b => b.defaultBpm)).toEqual([121, 121, 121, original.bpm, 54]);
    linked.forEach((block, index) => expect(block).toMatchObject({
      durationMin: 3, updatedAt: updatedAtIso, useBlockTempo: index >= 3,
      widget: { revision: edit.revision, tempoMode: index >= 3 ? 'custom' : 'exercise' },
    }));
    expect(refreshStudyWorkouts(edited)).toBe(edited);
    const reset = mergePracticeStudies(edited, [deleteStudy(original.id, [edit])]);
    expect(reset.customWorkouts[0]!.blocks).toEqual(blocks);
  });

  it('infers legacy overrides from the pinned revision before applying a newer synced study', () => {
    const first = reviseStudy({ ...newStudy('guitar'), title: 'Pulse', bpm: 75 });
    const original = first.value;
    if (original?.kind !== 'study') throw new Error('Missing study');
    const legacy = (bpm: number) => ({
      ...createStudyBlock(original), widget: studyWidget(original), defaultBpm: bpm, useBlockTempo: true,
    });
    const blocks = [
      legacy(75),
      legacy(95),
      { ...legacy(75), widget: { ...studyWidget(original), revision: 'missing' } },
      { ...legacy(75), libraryExerciseId: undefined },
    ];
    const data = { ...createInitialPracticeData(), studies: [first],
      customWorkouts: [{ ...createBlankRoutine('guitar', 'Set'), blocks }] };
    const edit = reviseStudy({ ...original, bpm: 95 }, [first]);
    const edited = mergePracticeStudies(data, [edit]);
    const restored = parseBackup(serializeBackup(edited), createInitialPracticeData());
    if (!restored.ok) throw new Error(restored.error);
    const next = reviseStudy({ ...original, bpm: 110 }, [edit, first]);
    const linked = mergePracticeStudies(restored.data, [next]).customWorkouts[0]!.blocks;
    expect(linked.map(b => b.defaultBpm)).toEqual([110, 95, 75, 75]);
    expect(linked[3]).toEqual(blocks[3]);
  });

  it('migrates legacy tempo modes even when the revision has not changed', () => {
    const mode = resolveWorkspaceMode({ instrument: 'guitar', profile: 'advanced' });
    const study = getStudies([], mode, t)[0]!;
    const blocks = [study.bpm, study.bpm + 1].map(defaultBpm => ({
      ...createStudyBlock(study), defaultBpm, widget: studyWidget(study), useBlockTempo: true,
    }));
    const data = { ...createInitialPracticeData(),
      customWorkouts: [{ ...createBlankRoutine('guitar', 'Set'), blocks }] };
    const migrated = refreshStudyWorkouts(data);
    expect(migrated.customWorkouts[0]!.blocks).toMatchObject([
      { useBlockTempo: false, widget: { tempoMode: 'exercise' } },
      { useBlockTempo: true, widget: { tempoMode: 'custom' } },
    ]);
    expect(refreshStudyWorkouts(migrated)).toBe(migrated);
  });

  it('repairs stale inherited BPM and freezes the last playable tempo when deleted', () => {
    const first = reviseStudy({ ...newStudy('guitar'), title: 'Pulse', bpm: 75 });
    if (first.value?.kind !== 'study') throw new Error('Missing study');
    const block = { ...createStudyBlock(first.value), defaultBpm: 60 };
    const data = { ...createInitialPracticeData(), studies: [first],
      customWorkouts: [{ ...createBlankRoutine('guitar', 'Set'), blocks: [block] }] };
    expect(refreshStudyWorkouts(data).customWorkouts[0]!.blocks[0]?.defaultBpm).toBe(75);
    const edited = reviseStudy({ ...first.value, bpm: 90 }, [first]);
    const removed = deleteStudy(first.id, [edited, first]);
    const deleted = mergePracticeStudies(data, [edited, removed]);
    const detached = deleted.customWorkouts[0]!.blocks[0]!;
    expect(detached.libraryExerciseId).toBeUndefined();
    expect(detached).toMatchObject({
      defaultBpm: 90, useBlockTempo: true, widget: { revision: edited.revision, tempoMode: 'custom' },
    });
    const restored = reviseStudy({ ...first.value, bpm: 120 }, [removed, edited, first]);
    expect(mergePracticeStudies(deleted, [restored]).customWorkouts[0]!.blocks[0]).toBe(detached);
  });

  it('pins the active revision while later sessions follow edits and resets with local timing', () => {
    const mode = resolveWorkspaceMode({ instrument: 'guitar', profile: 'advanced' });
    const original = getStudies([], mode, t).find((s) => s.id === 'study-guitar-guide')!;
    const block = createStudyBlock(original, { defaultBpm: 93, durationMin: 4 });
    const data = { ...createInitialPracticeData(),
      customWorkouts: [{ ...createBlankRoutine('guitar', 'Set'), blocks: [block] }] };
    const edit = reviseStudy({ ...original, title: 'Turnaround', transpose: 5, bpm: 121 });
    const edited = mergePracticeStudies(data, [edit]);
    const linked = edited.customWorkouts[0]!.blocks[0]!;
    expect(linked).toMatchObject({
      title: 'Turnaround', defaultBpm: 93, durationMin: 4, widget: { revision: edit.revision },
    });
    const reset = mergePracticeStudies(edited, [deleteStudy(original.id, [edit])]);
    expect(reset.customWorkouts[0]!.blocks[0]).toEqual(block);
    if (linked.widget?.type !== 'study') throw new Error('Expected a pinned study');
    expect(resolveWorkoutStudy(linked.widget, reset.studies!, t)).toEqual(edit.value);
  });

  it('preserves authored harmonic selections and all legacy scales in the shared Heatmap', () => {
    const scales: ScaleType[] = [
      'major', 'minor', 'dorian', 'harmonic-minor', 'major-pentatonic', 'minor-pentatonic', 'blues',
    ];
    for (const scaleType of scales) {
      const settings = getHeatmapSettings({ type: 'scale-heatmap', scaleType, keyIndex: 11 });
      expect(buildHarmonicFromExplorerPrefs(settings)).toEqual(legacyScaleToHarmonicSelection(11, scaleType));
    }
    const harmonic: HarmonicSelection = { kind: 'symmetric', variant: 'whole-tone', collectionIndex: 0, rootPc: 4 };
    expect(buildHarmonicFromExplorerPrefs(getHeatmapSettings({ type: 'scale-heatmap', harmonic }))).toEqual(harmonic);
  });
});
