import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_EXERCISE_PREFS, normalizeExercisePreferences } from '../../domain/exercisePrefs';
import {
  buildHarmonicFromExplorerPrefs,
  buildMaskFromPrefs,
} from '../../domain/fretboardExplorerHelpers';
import {
  formatSymmetricRootName,
  normalizeHarmonicSelection,
  resolveHarmonicCollection,
} from '../../domain/scaleCatalog';
import { DEFAULT_BASS_TUNING_CONFIG } from '../../domain/tuning';
import type { PracticeData } from '../../domain/types';
import { I18nProvider } from '../../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import { WorkspaceModeCard } from '../settings/WorkspaceModeCard';
import { FretboardExplorer } from './FretboardExplorer';

function renderWithPracticeData(data: PracticeData, element: ReactNode): string {
  const ctx = {
    data,
    updateExercisePrefs: () => undefined,
    setWorkspaceInstrument: () => undefined,
    setPracticeProfile: () => undefined,
    setFretCountOverride: () => undefined,
  } as unknown as PracticeContextValue;

  return renderToStaticMarkup(
    createElement(
      PracticeContext.Provider,
      { value: ctx },
      createElement(I18nProvider, null, element),
    ),
  );
}

describe('FretboardExplorer helpers & rendering', () => {
  it('builds harmonic selections across all 4 Advanced Scale Explorer categories', () => {
    expect(
      buildHarmonicFromExplorerPrefs({
        ...DEFAULT_EXERCISE_PREFS.scaleExplorer,
        category: 'families',
        parentRootPc: 0,
        family: 'major',
        modeDegree: 2,
      }),
    ).toEqual({
      kind: 'family-mode',
      parentRootPc: 0,
      family: 'major',
      modeDegree: 2,
    });

    // Saved before a root could be chosen, collection 2 defaults to D♭.
    const legacy = normalizeExercisePreferences({
      scaleExplorer: { category: 'symmetric', symmetricVariant: 'whole-tone', symmetricCollection: 1 },
    });
    const symmetric = buildHarmonicFromExplorerPrefs(legacy.scaleExplorer);
    expect(symmetric).toMatchObject({ kind: 'symmetric', variant: 'whole-tone', collectionIndex: 1 });
    expect(resolveHarmonicCollection(symmetric).rootPc).toBe(1);

    expect(
      buildHarmonicFromExplorerPrefs({
        ...DEFAULT_EXERCISE_PREFS.scaleExplorer,
        category: 'pentatonic',
        parentRootPc: 0,
        pentatonicVariant: 'major',
        pentatonicRelativeMinor: true,
      }),
    ).toEqual({
      kind: 'pentatonic',
      variant: 'minor',
      rootPc: 9,
    });

    expect(
      buildHarmonicFromExplorerPrefs({
        ...DEFAULT_EXERCISE_PREFS.scaleExplorer,
        category: 'bebop-blues',
        parentRootPc: 7,
        bebopVariant: 'dominant-bebop',
      }),
    ).toEqual({
      kind: 'bebop-blues',
      variant: 'dominant-bebop',
      rootPc: 7,
    });
  });

  it.each([
    { symmetricVariant: 'diminished-hw', symmetricCollection: 0, symmetricRootPc: 6 },
    { symmetricVariant: 'diminished-wh', symmetricCollection: 2, symmetricRootPc: 11 },
    { symmetricVariant: 'whole-tone', symmetricCollection: 1, symmetricRootPc: 9 },
  ])('names a new root in the same $symmetricVariant collection', ({
    symmetricVariant, symmetricCollection, symmetricRootPc,
  }) => {
    const saved = { category: 'symmetric', symmetricVariant, symmetricCollection };
    const resolve = (rootPc?: number) => {
      const prefs = normalizeExercisePreferences({ scaleExplorer: { ...saved, symmetricRootPc: rootPc } });
      return resolveHarmonicCollection(buildHarmonicFromExplorerPrefs(prefs.scaleExplorer));
    };
    const previous = resolve();
    const chosen = resolve(symmetricRootPc);
    expect(chosen.pitchClassSet).toEqual(previous.pitchClassSet);
    expect(chosen.parentTitle).toBe(previous.parentTitle);
    expect(chosen.degreeLabelByPc.get(symmetricRootPc)).toBe('1');
    expect(chosen.rootPc).toBe(symmetricRootPc);
    expect(resolve(symmetricRootPc - 1).rootPc).toBe(symmetricCollection);
  });

  it('normalizes out-of-range whole-tone collections, mismatched symmetric roots, and wrapped pitch classes', () => {
    const wholeToneClamped = normalizeExercisePreferences({
      scaleExplorer: { category: 'symmetric', symmetricVariant: 'whole-tone', symmetricCollection: 2, symmetricRootPc: 0 },
    });
    expect(wholeToneClamped.scaleExplorer.symmetricCollection).toBe(1);
    expect(wholeToneClamped.scaleExplorer.symmetricRootPc).toBeUndefined();

    expect(
      normalizeHarmonicSelection({ kind: 'symmetric', variant: 'diminished-hw', collectionIndex: 0, rootPc: 6 }),
    ).toEqual({ kind: 'symmetric', variant: 'diminished-hw', collectionIndex: 0, rootPc: 6 });
    expect(
      normalizeHarmonicSelection({ kind: 'symmetric', variant: 'diminished-hw', collectionIndex: 0, rootPc: 5 }),
    ).toEqual({ kind: 'symmetric', variant: 'diminished-hw', collectionIndex: 0 });

    expect(formatSymmetricRootName(13)).toBe('D♭');
    expect(formatSymmetricRootName(-6)).toBe('F♯');
    expect(formatSymmetricRootName(-6, 'flats')).toBe('G♭');
  });

  it('avoids duplicate last pair on horizontal position masks and supports 8-note positions', () => {
    expect(buildMaskFromPrefs('horizontal', 0, 0, 12, 4)).toEqual({
      kind: 'horizontal',
      stringIndices: [0, 1],
    });
    expect(buildMaskFromPrefs('horizontal', 2, 0, 12, 4)).toEqual({
      kind: 'horizontal',
      stringIndices: [2, 3],
    });
    // Wraps cleanly around 3 distinct adjacent pairs on a 4-string bass
    expect(buildMaskFromPrefs('horizontal', 3, 0, 12, 4)).toEqual({
      kind: 'horizontal',
      stringIndices: [0, 1],
    });

    const normalized = normalizeExercisePreferences({
      scaleExplorer: { positionIndex: 7 },
      bassPatterns: { patternKind: 'fret-range', positionIndex: 7, fretMin: 2, fretMax: 14 },
    });
    expect(normalized.scaleExplorer.positionIndex).toBe(7);
    expect(normalized.bassPatterns.patternKind).toBe('fret-range');
    expect(normalized.bassPatterns.positionIndex).toBe(7);
    expect(normalized.bassPatterns.fretMin).toBe(2);
    expect(normalized.bassPatterns.fretMax).toBe(14);
  });

  it('renders Classic Guitar CAGED explorer with 22 frets by default', () => {
    const data = createInitialPracticeData();
    const html = renderWithPracticeData(data, createElement(FretboardExplorer));
    expect(html).toContain('22 Frets');
    expect(html).toContain('CAGED Fretboard');
  });

  it('renders Advanced Scale Explorer with 24 frets, modal rotations, and chord-tone overlay', () => {
    const base = createInitialPracticeData();
    const data = {
      ...base,
      workspaceMode: { instrument: 'guitar' as const, profile: 'advanced' as const },
      exercisePrefs: {
        ...base.exercisePrefs,
        scaleExplorer: {
          ...base.exercisePrefs.scaleExplorer,
          category: 'families' as const,
          parentRootPc: 0,
          family: 'major' as const,
          modeDegree: 2 as const,
        },
      },
    };
    const html = renderWithPracticeData(data, createElement(FretboardExplorer));
    expect(html).toContain('24 Frets');
    expect(html).toContain('D Dorian');
    expect(html).toContain('Mode 2 of C Major');
    expect(html).toContain('Chord Tones &amp; Extensions');
  });

  it('renders Classic Bass Patterns explorer with fret-range selectors and bass legend', () => {
    const base = createInitialPracticeData();
    const data = {
      ...base,
      guitarTuning: DEFAULT_BASS_TUNING_CONFIG,
      workspaceMode: { instrument: 'bass' as const, profile: 'classic' as const },
      exercisePrefs: {
        ...base.exercisePrefs,
        bassPatterns: {
          ...base.exercisePrefs.bassPatterns,
          patternKind: 'fret-range' as const,
          fretMin: 3,
          fretMax: 12,
        },
      },
    };
    const html = renderWithPracticeData(data, createElement(FretboardExplorer));
    expect(html).toContain('Root &amp; 5th');
    expect(html).toContain('Fret Range (min)');
    expect(html).toContain('Fret Range (max)');
  });

  it('displays true automatic fret span in WorkspaceModeCard even when 22-fret override is active', () => {
    const base = createInitialPracticeData();
    const data = {
      ...base,
      workspaceMode: { instrument: 'guitar' as const, profile: 'advanced' as const },
      fretCountOverride: 22 as const,
    };
    const html = renderWithPracticeData(data, createElement(WorkspaceModeCard));
    expect(html).toContain('Auto (24)');
    expect(html).not.toContain('aria-label="Instrument"');

    const withSelector = renderWithPracticeData(data, createElement(WorkspaceModeCard, { showInstrumentSelector: true }));
    expect(withSelector).toContain('aria-label="Instrument"');
  });
});
