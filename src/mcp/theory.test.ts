import { describe, expect, it } from 'vitest';
import { DEFAULT_EXERCISE_PREFS } from '../domain/exercisePrefs';
import { resolveWorkspaceMode } from '../domain/modes/specs';
import { DEFAULT_BASS_TUNING_CONFIG, DEFAULT_GUITAR_TUNING_CONFIG } from '../domain/tuning';
import { lookupChords, lookupScales } from './theory';

const guitar = resolveWorkspaceMode({ instrument: 'guitar', profile: 'advanced' }, { stringCount: 6 });
const bass = resolveWorkspaceMode({ instrument: 'bass', profile: 'advanced' }, { stringCount: 4 });
const guitarData = { guitarTuning: DEFAULT_GUITAR_TUNING_CONFIG, exercisePrefs: DEFAULT_EXERCISE_PREFS };

describe('MCP theory lookups', () => {
  it.each([
    ['C', 'C', 'major'],
    ['A', 'A', 'major'],
    ['C6/9', 'C6/9', '69'],
    ['B-flat', 'B♭', 'major'],
    ['Bbmaj7', 'B♭maj7', 'maj7'],
    ['Dm/F', 'Dm/F', 'minor'],
  ])('parses %s as a single pitched chord', (query, symbol, quality) => {
    expect(lookupChords(guitar, guitarData, { query, voicingLimit: 0 }))
      .toMatchObject({ symbol, spec: { quality } });
  });

  it('returns bass grips that honor an inversion and the tuning string count', () => {
    const result = lookupChords(bass, { ...guitarData, guitarTuning: DEFAULT_BASS_TUNING_CONFIG }, {
      root: 'F', quality: 'major', inversion: 1, voicingLimit: 2,
    });
    expect(result).toMatchObject({ instrument: 'bass', symbol: 'F/A', bass: 'A' });
    if (!('voicings' in result)) throw new Error('Expected a resolved chord with voicings.');
    expect(result.voicings).toHaveLength(2);
    expect(result.voicings?.[0]?.frets).toHaveLength(4);
  });

  it('finds D Dorian with its modal notes and fingering positions', () => {
    const result = lookupScales(guitar, guitarData, { query: 'D Dorian' });
    expect(result.total).toBe(1);
    const match = result.matches[0]!;
    expect(match.name).toBe('D Dorian');
    expect(match.notes.map(({ name }) => name)).toEqual(['D', 'E', 'F', 'G', 'A', 'B', 'C']);
    expect(match.fretsByString).toHaveLength(6);
  });
});
