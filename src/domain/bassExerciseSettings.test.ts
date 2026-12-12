import { describe, expect, it } from 'vitest';
import { parseBackup, serializeBackup } from './backup';
import { BASS_ARPEGGIOS, BASS_PATTERNS } from './bassCatalog';
import {
  defaultBassExerciseSettings,
  normalizeBassExerciseSettings,
  type BassTrainerId,
} from './bassExerciseSettings';
import { getLibraryDefinitions, normalizeExerciseLibrary } from './exerciseLibrary';
import { resolveWorkspaceMode } from './modes/specs';
import { getStudies, newStudy, reviseStudy } from './studies';
import { createInitialPracticeData } from '../state/storage';

const trainers: BassTrainerId[] = [
  'bass-patterns', 'bass-arpeggios', 'bass-3nps', 'bass-horizontal', 'bass-berklee',
];

describe('bass study definitions', () => {
  it('preserves every playable catalog choice and rejects choices from another trainer', () => {
    for (const { id } of BASS_PATTERNS) {
      expect(normalizeBassExerciseSettings({ selectedId: id }, 'bass-patterns').selectedId).toBe(id);
      expect(normalizeBassExerciseSettings({ selectedId: id }, 'bass-arpeggios').selectedId).toBe('maj7-arpeggio');
    }
    for (const { id } of BASS_ARPEGGIOS) {
      expect(normalizeBassExerciseSettings({ selectedId: id }, 'bass-arpeggios').selectedId).toBe(id);
      expect(normalizeBassExerciseSettings({ selectedId: id }, 'bass-patterns').selectedId).toBe('root-fifth-octave');
    }
  });

  it.each(trainers)('protects %s from unsupported settings in imported data', (trainer) => {
    const invalid = {
      rootIndex: 12, scaleType: '__proto__', selectedId: 'missing', octaveOffset: -1,
      stringIndex: 8, berkleePosition: 0, dotLabelMode: 'bad', showGuideTones: 0, autoAdvance: null,
    };
    expect(normalizeBassExerciseSettings(invalid, trainer)).toEqual(defaultBassExerciseSettings(trainer));
    expect(normalizeBassExerciseSettings(null, trainer)).toEqual(defaultBassExerciseSettings(trainer));
  });

  it('preserves all five graded drills in Classic and shares ungraded bass studies across profiles', () => {
    const settings = [
      { selectedId: 'dorian-groove' },
      { selectedId: 'ii-v-i-guide-tones' },
      { scaleType: 'dorian', octaveOffset: 1, dotLabelMode: 'fingering' },
      { scaleType: 'blues', stringIndex: 5 },
      { scaleType: 'minor', berkleePosition: 3, dotLabelMode: 'fingering' },
    ];
    const records = trainers.map((trainer, i) => {
      const id = `custom-${trainer}`;
      return {
        id, updatedAtIso: '2026-12-01T00:00:00.000Z',
        definition: {
          id, title: trainer, cues: '', trainer,
          settings: { rootIndex: 2, autoAdvance: false, showGuideTones: false, ...settings[i] },
        },
      };
    });
    const library = normalizeExerciseLibrary(records);
    for (const record of records) {
      expect(library.find(({ id }) => id === record.id)).toMatchObject(record);
    }
    const initial = createInitialPracticeData();
    const ungraded = reviseStudy({ ...newStudy('bass'), title: 'Open strings' });
    const json = serializeBackup({ ...initial, exerciseLibrary: library, studies: [ungraded] });
    const restored = parseBackup(json, initial);
    expect(restored.ok && restored.data.exerciseLibrary).toEqual(library);
    if (!restored.ok) throw new Error('Failed to restore bass studies');
    for (const profile of ['classic', 'advanced'] as const) {
      for (const instrument of ['bass', 'guitar'] as const) {
        const mode = resolveWorkspaceMode({ instrument, profile });
        const visible = getLibraryDefinitions(library, mode, (key) => key);
        expect(visible.filter((d) => d.id.startsWith('custom-'))).toHaveLength(instrument === 'bass' && profile === 'classic' ? 5 : 0);
        const personal = getStudies(restored.data.studies ?? [], mode, key => key).filter(s => s.id === ungraded.id);
        expect(personal).toEqual(instrument === 'bass' ? [ungraded.value] : []);
      }
    }
  });
});
