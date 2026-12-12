import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXERCISE_TAB,
  EXERCISE_CATEGORIES,
  INTERACTIVE_EXERCISES,
  getGroupedInteractiveExercises,
  getGroupedInteractiveExercisesForMode,
  parseExerciseTabParam,
  parseRhythmPatternParam,
  resolveExerciseTabForMode,
} from './exercisesCatalog';
import { resolveWorkspaceMode } from './modes/specs';

describe('exercisesCatalog', () => {
  it('should expose all sixteen standalone interactive exercises with unique ids', () => {
    const ids = INTERACTIVE_EXERCISES.map((ex) => ex.id);

    expect(ids).toEqual([
      'gallop-sync',
      'call-response',
      'open-chords',
      'barre-chords',
      'strumming',
      'bending',
      'legato',
      'caged-shapes',
      'scale-heatmap',
      'guide-tones',
      'rhythmic-displacement',
      'bass-patterns',
      'bass-arpeggios',
      'bass-3nps',
      'bass-horizontal',
      'bass-berklee',
    ]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('should group all interactive exercises across the defined skill categories', () => {
    const groups = getGroupedInteractiveExercises();
    expect(groups.map((g) => g.category.id)).toEqual(EXERCISE_CATEGORIES.map((c) => c.id));
    const groupedIds = groups.flatMap((g) => g.exercises.map((ex) => ex.id));
    expect(groupedIds).toHaveLength(INTERACTIVE_EXERCISES.length);
    expect(new Set(groupedIds)).toEqual(new Set(INTERACTIVE_EXERCISES.map((ex) => ex.id)));
  });

  it('should parse valid exercise tab query params and legacy aliases', () => {
    expect(parseExerciseTabParam('gallop-sync')).toBe('gallop-sync');
    expect(parseExerciseTabParam('call-response')).toBe('call-response');
    expect(parseExerciseTabParam('call-and-response')).toBe('call-response');
    expect(parseExerciseTabParam('open-chords')).toBe('open-chords');
    expect(parseExerciseTabParam('chords')).toBe('open-chords');
    expect(parseExerciseTabParam('barre-chords')).toBe('barre-chords');
    expect(parseExerciseTabParam('barre')).toBe('barre-chords');
    expect(parseExerciseTabParam('strumming')).toBe('strumming');
    expect(parseExerciseTabParam('strum')).toBe('strumming');
    expect(parseExerciseTabParam('strumming-patterns')).toBe('strumming');
    expect(parseExerciseTabParam('bending')).toBe('bending');
    expect(parseExerciseTabParam('legato')).toBe('legato');
    expect(parseExerciseTabParam('caged-shapes')).toBe('caged-shapes');
    expect(parseExerciseTabParam('scale-heatmap')).toBe('scale-heatmap');
    expect(parseExerciseTabParam('caged-scales')).toBe('caged-shapes');
    expect(parseExerciseTabParam('heatmap')).toBe('scale-heatmap');
    expect(parseExerciseTabParam('bass-patterns')).toBe('bass-patterns');
    expect(parseExerciseTabParam('bass-arpeggios')).toBe('bass-arpeggios');
    expect(parseExerciseTabParam('walking-bass')).toBe('bass-arpeggios');
    expect(parseExerciseTabParam('bass-3nps')).toBe('bass-3nps');
    expect(parseExerciseTabParam('bass-horizontal')).toBe('bass-horizontal');
    expect(parseExerciseTabParam('bass-berklee')).toBe('bass-berklee');
  });

  it('should fall back to the default exercise tab when param is missing or unknown', () => {
    expect(parseExerciseTabParam(null)).toBe(DEFAULT_EXERCISE_TAB);
    expect(parseExerciseTabParam('')).toBe(DEFAULT_EXERCISE_TAB);
    expect(parseExerciseTabParam('unknown-drill')).toBe(DEFAULT_EXERCISE_TAB);
  });

  it('should parse valid rhythm pattern query params and fall back to gallop', () => {
    expect(parseRhythmPatternParam('reverse-gallop')).toBe('reverse-gallop');
    expect(parseRhythmPatternParam('downpicking')).toBe('downpicking');
    expect(parseRhythmPatternParam('sixteenths')).toBe('sixteenths');
    expect(parseRhythmPatternParam(null)).toBe('gallop');
    expect(parseRhythmPatternParam('invalid')).toBe('gallop');
  });

  it('hides CAGED in Advanced mode and guitar-only drills in Bass mode while keeping direct deep links openable', () => {
    const advancedGuitar = resolveWorkspaceMode({ instrument: 'guitar', profile: 'advanced' });
    const advancedIds = getGroupedInteractiveExercisesForMode(advancedGuitar).flatMap((g) =>
      g.exercises.map((e) => e.id),
    );
    expect(advancedIds).not.toContain('caged-shapes');
    expect(advancedIds).toEqual(expect.arrayContaining(['scale-heatmap', 'guide-tones', 'rhythmic-displacement']));
    const classic = resolveWorkspaceMode({ instrument: 'guitar', profile: 'classic' });
    for (const tab of ['guide-tones', 'rhythmic-displacement'] as const) {
      expect(resolveExerciseTabForMode(classic, tab, 'legato')).toEqual({ tab, outsideCurrentMode: true });
    }

    // Saved lastTab='caged-shapes' falls back cleanly when navigating without ?tab=
    expect(resolveExerciseTabForMode(advancedGuitar, null, 'caged-shapes')).toEqual({
      tab: 'gallop-sync',
      outsideCurrentMode: false,
    });

    // Explicit ?tab=caged-shapes deep link still opens with outsideCurrentMode=true
    expect(resolveExerciseTabForMode(advancedGuitar, 'caged-shapes', 'gallop-sync')).toEqual({
      tab: 'caged-shapes',
      outsideCurrentMode: true,
    });

    const bassMode = resolveWorkspaceMode({ instrument: 'bass', profile: 'classic' });
    const bassGroups = getGroupedInteractiveExercisesForMode(bassMode);
    expect(bassGroups.map((g) => g.category.id)).not.toContain('chords');
    const bassIds = bassGroups.flatMap((g) => g.exercises.map((e) => e.id));
    expect(bassIds).toEqual([
      'gallop-sync',
      'call-response',
      'legato',
      'scale-heatmap',
      'bass-patterns',
      'bass-arpeggios',
      'bass-3nps',
      'bass-horizontal',
      'bass-berklee',
    ]);
  });
});
