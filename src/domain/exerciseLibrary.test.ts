import { describe, expect, it } from 'vitest';
import { createInitialPracticeData } from '../state/storage';
import { parseBackup, serializeBackup } from './backup';
import {
  exerciseTab,
  getLibraryDefinitions,
  mergeExerciseLibraries,
  normalizeExerciseDefinition,
  normalizeExerciseLibrary,
  resolveExerciseDefinition,
  trainerForMode,
  type ExerciseLibraryRecord,
  type Trainer,
} from './exerciseLibrary';
import { resolveWorkspaceMode } from './modes/specs';

const edits = {
  'gallop-sync': { patternId: 'reverse-gallop' },
  'call-response': { difficulty: 'advanced', bars: 2, earMode: true, bpm: 117 },
  'open-chords': { progressionId: 'three-chord-g', beatsPerChord: 2 },
  'barre-chords': { progressionId: 'barre-axis-g', bpm: 105 },
  strumming: { patternId: 'straight-8ths', chordStyle: 'barre', progressionId: 'barre-axis-a' },
  bending: { mode: 'curve', intervalId: 'half', curveDurationMs: 4000 },
  legato: { drillId: 'pull-cascade', baseFret: 9 },
  'caged-shapes': { keyIndex: 2, scaleType: 'dorian', autoAdvance: true },
  'classic-heatmap': { keyIndex: 3, heatmapScope: 'G' },
  'scale-heatmap': { parentRootPc: 5, modeDegree: 3, positionMask: 'horizontal' },
  'guide-tones': { name: 'Cadence', sequenceId: 'seq-1', transpose: -3 },
  'rhythmic-displacement': { meter: '5/8', grouping: '3+2', mode: 'echo', steps: [2, 0, 1, 0, 0, 0, 2, 0, 1, 0] },
  'heatmap-bass': { parentRootPc: 9, positionIndex: 2, positionMask: 'horizontal' },
  'bass-patterns': { selectedId: 'dorian-groove' },
  'bass-arpeggios': { selectedId: 'dom7-arpeggio' },
  'bass-3nps': { octaveOffset: 1 },
  'bass-horizontal': { stringIndex: 1 },
  'bass-berklee': { berkleePosition: 3 },
} satisfies Record<Trainer, object>;

const trainers = Object.keys(edits) as Trainer[];
const updatedAtIso = '2026-12-01T12:00:00.000Z';
const translate = (key: string) => `Original ${key}`;

function revision(trainer: Trainer, id = `custom-${trainer}`): ExerciseLibraryRecord {
  const original = resolveExerciseDefinition([], trainer, translate)!;
  return {
    id, updatedAtIso,
    definition: normalizeExerciseDefinition({
      ...original, id, title: `Study · ${id}`, cues: 'Play twice.',
      settings: { ...original.settings, ...edits[trainer] },
    })!,
  };
}

const common = ['gallop-sync', 'call-response', 'legato'];
const guitar = [...common, 'open-chords', 'barre-chords', 'strumming', 'bending'];
const bass = [...common, 'heatmap-bass', 'bass-patterns', 'bass-arpeggios', 'bass-3nps', 'bass-horizontal', 'bass-berklee'];


describe('exercise library', () => {
  it.each([
    ['guitar', 'classic', [...guitar, 'caged-shapes', 'classic-heatmap']],
    ['guitar', 'advanced', []],
    ['bass', 'classic', bass],
    ['bass', 'advanced', []],
  ] as const)('shows only %s %s trainers, with personal copies last', (instrument, profile, expected) => {
    const mode = resolveWorkspaceMode({ instrument, profile });
    const records = trainers.map((trainer) => revision(trainer));
    const rows = getLibraryDefinitions(records, mode, translate);
    const originals = rows.slice(0, expected.length);
    const copies = rows.slice(expected.length);
    expect(originals.map((row) => row.id).sort()).toEqual([...expected].sort());
    expect(copies.map((row) => row.id).sort()).toEqual(expected.map((id) => `custom-${id}`).sort());
    for (const { trainer } of originals) {
      expect(trainerForMode(exerciseTab(trainer), mode)).toBe(trainer);
    }
  });

  it.each(trainers)('preserves %s settings through normalization, JSON backup, reset and deletion', (trainer) => {
    const original = resolveExerciseDefinition([], trainer, translate)!;
    const override = revision(trainer, trainer);
    const copy = revision(trainer);
    for (const record of [override, copy]) {
      expect(record.definition).toMatchObject({
        id: record.id, trainer, title: `Study · ${record.id}`, cues: 'Play twice.', settings: edits[trainer],
      });
      expect(normalizeExerciseDefinition(record.definition)).toEqual(record.definition);
    }
    const records = normalizeExerciseLibrary([override, copy]);
    const initial = createInitialPracticeData();
    const restored = parseBackup(serializeBackup({ ...initial, exerciseLibrary: records }), initial);
    if (!restored.ok) throw new Error(restored.error);
    const library = restored.data.exerciseLibrary;
    expect(library).toHaveLength(2);
    for (const record of [override, copy]) {
      expect(resolveExerciseDefinition(library, record.id, translate)).toEqual(record.definition);
    }
    const removed = library.map((record) => ({ ...record, definition: null }));
    const merged = mergeExerciseLibraries(removed, library);
    expect(merged).toEqual(mergeExerciseLibraries(library, removed));
    expect(resolveExerciseDefinition(merged, trainer, translate)).toEqual(original);
    expect(resolveExerciseDefinition(merged, copy.id, translate)).toBeUndefined();
  });

  it('rejects malformed records without treating a damaged edit as a deletion', () => {
    const valid = revision('legato');
    const badId = 'custom-../../route';
    const imported = normalizeExerciseLibrary([
      null, {}, valid,
      { ...valid, updatedAtIso: 'invalid', definition: null },
      { ...valid, definition: undefined },
      { ...valid, definition: { ...valid.definition, title: '   ' } },
      { ...valid, definition: { ...valid.definition, trainer: '__proto__' } },
      { ...valid, id: 'custom-other' },
      { ...valid, id: badId, definition: { ...valid.definition, id: badId } },
      { ...valid, id: 'bending', definition: { ...valid.definition, id: 'bending' } },
    ]);
    expect(imported).toEqual([valid]);
    expect(normalizeExerciseLibrary({})).toEqual([]);
  });

  it('normalizes offset timestamps and resolves simultaneous edits independent of input order', () => {
    const first = revision('legato');
    const next = { ...first, updatedAtIso: '2026-12-01T07:00:00-05:00', definition: { ...first.definition!, title: 'Z' } };
    const expected = [{ ...next, updatedAtIso }];
    expect(normalizeExerciseLibrary([first, next])).toEqual(expected);
    expect(normalizeExerciseLibrary([next, first])).toEqual(expected);
  });
});
