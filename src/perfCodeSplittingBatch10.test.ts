import { describe, expect, it } from 'vitest';
import trackExtractionPageSource from './pages/TrackExtractionPage.tsx?raw';
import desktopTrackStudioSource from './components/tracks/DesktopTrackExtractionStudio.tsx?raw';
import exercisesPageSource from './pages/ExercisesPage.tsx?raw';
import exerciseTrainerSource from './components/exercises/ExerciseTrainer.tsx?raw';
import rigBuilderPageSource from './pages/RigBuilderPage.tsx?raw';
import rigDesktopRecorderHostSource from './components/rig/RigDesktopRecorderHost.tsx?raw';
import tabImportProviderSource from './components/tabs/TabImportProvider.tsx?raw';
import tabBuilderPageSource from './pages/TabBuilderPage.tsx?raw';

/**
 * Extracts runtime (non-`import type`) static ES import module specifiers from a source file.
 * Dynamic `import(...)` expressions and `import type ...` declarations are excluded.
 */
function extractStaticRuntimeImports(source: string): string[] {
  const results: string[] = [];
  const importRe = /^\s*import\s+(?!type\b)[\s\S]*?\bfrom\s+['"]([^'"]+)['"]/gm;
  for (const match of source.matchAll(importRe)) {
    const spec = match[1];
    if (spec) results.push(spec);
  }
  return results;
}

/** Extracts dynamic `import('...')` module specifiers from a source file. */
function extractDynamicImports(source: string): string[] {
  const results: string[] = [];
  const dynRe = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of source.matchAll(dynRe)) {
    const spec = match[1];
    if (spec) results.push(spec);
  }
  return results;
}

describe('Batch 10 Code-Splitting & Platform Bundle Boundaries (AUD-056 – AUD-059)', () => {
  it('AUD-056: TrackExtractionPage lazy-splits platform roots and DesktopTrackExtractionStudio lazy-loads StemMixer', () => {
    const pageStatic = extractStaticRuntimeImports(trackExtractionPageSource);
    const pageDynamic = extractDynamicImports(trackExtractionPageSource);

    // Entry router must not statically import StemMixer, MobileSongsStudio, Desktop studio, or recorder
    expect(pageStatic.some((s) => s.includes('StemMixer'))).toBe(false);
    expect(pageStatic.some((s) => s.includes('MobileSongsStudio'))).toBe(false);
    expect(pageStatic.some((s) => s.includes('DesktopTrackExtractionStudio'))).toBe(false);
    expect(pageStatic.some((s) => s.includes('usePlayAlongRecorder'))).toBe(false);

    // Web gate renders directly; native Mobile and Desktop studios are dynamically imported behind Suspense
    expect(pageStatic.some((s) => s.includes('TrackExtractionWebGate'))).toBe(true);
    expect(pageDynamic.some((s) => s.includes('MobileSongsStudio'))).toBe(true);
    expect(pageDynamic.some((s) => s.includes('DesktopTrackExtractionStudio'))).toBe(true);
    expect(trackExtractionPageSource).toContain('<Suspense');

    // DesktopTrackExtractionStudio lazy-loads StemMixer and does not statically import StemMixer or recorder
    const desktopStatic = extractStaticRuntimeImports(desktopTrackStudioSource);
    const desktopDynamic = extractDynamicImports(desktopTrackStudioSource);
    expect(desktopStatic.some((s) => s.includes('StemMixer'))).toBe(false);
    expect(desktopStatic.some((s) => s.includes('usePlayAlongRecorder'))).toBe(false);
    expect(desktopDynamic.some((s) => s.includes('StemMixer'))).toBe(true);
    expect(desktopTrackStudioSource).toContain('<Suspense');
  });

  it('AUD-057: ExercisesPage lazy-loads ExerciseTrainer/StudyPlayer and ExerciseTrainer lazy-loads each trainer', () => {
    const pageStatic = extractStaticRuntimeImports(exercisesPageSource);
    const pageDynamic = extractDynamicImports(exercisesPageSource);

    expect(pageStatic.some((s) => s.includes('ExerciseTrainer'))).toBe(false);
    expect(pageStatic.some((s) => s.includes('StudyPlayer'))).toBe(false);
    expect(pageDynamic.some((s) => s.includes('ExerciseTrainer'))).toBe(true);
    expect(pageDynamic.some((s) => s.includes('StudyPlayer'))).toBe(true);

    const trainerStatic = extractStaticRuntimeImports(exerciseTrainerSource);
    const trainerDynamic = extractDynamicImports(exerciseTrainerSource);
    const splitTrainers = [
      'BassDrillPanel',
      'BendingDrill',
      'OpenChordProgressionsDrill',
      'StrummingPatternsDrill',
      'CagedStepper',
      'LegatoDrill',
      'NativeCoreAudioSync',
      'RhythmSyncMonitor',
      'CallResponseDrill',
      'AdvancedHeatmap',
      'GuideTones',
      'RhythmicDisplacement',
    ];

    for (const trainer of splitTrainers) {
      expect(
        trainerStatic.some((s) => s.includes(trainer)),
        `ExerciseTrainer.tsx must not statically import ${trainer}`,
      ).toBe(false);
      expect(
        trainerDynamic.some((s) => s.includes(trainer)),
        `ExerciseTrainer.tsx must dynamically lazy-load ${trainer}`,
      ).toBe(true);
    }
    expect(exerciseTrainerSource).toContain('<Suspense');
  });

  it('AUD-058: RigBuilderPage lazy-splits Tone3000Modal and Desktop VideoRecorderPanel/usePlayAlongRecorder while preserving recording guards', () => {
    const rigStatic = extractStaticRuntimeImports(rigBuilderPageSource);
    const rigDynamic = extractDynamicImports(rigBuilderPageSource);

    expect(rigStatic.some((s) => s.includes('Tone3000Modal'))).toBe(false);
    expect(rigStatic.some((s) => s.includes('VideoRecorderPanel'))).toBe(false);
    expect(rigStatic.some((s) => s.includes('usePlayAlongRecorder'))).toBe(false);
    expect(rigStatic.some((s) => s.includes('RigDesktopRecorderHost'))).toBe(false);

    expect(rigDynamic.some((s) => s.includes('Tone3000Modal'))).toBe(true);
    expect(rigDynamic.some((s) => s.includes('RigDesktopRecorderHost'))).toBe(true);

    // Mount guards ensure chunks only load when user actually opens the modal or desktop recorder
    expect(rigBuilderPageSource).toContain('{t3kModalOpen && (');
    expect(rigBuilderPageSource).toContain('!mobileRecordingEnabled && isDesktopRecorderOpen');
    expect(rigBuilderPageSource).toContain('onRecordingActiveChange={setIsDesktopRecorderActive}');

    // Desktop recorder host encapsulates usePlayAlongRecorder + VideoRecorderPanel and cleans up state on unmount
    const hostStatic = extractStaticRuntimeImports(rigDesktopRecorderHostSource);
    expect(hostStatic.some((s) => s.includes('usePlayAlongRecorder'))).toBe(true);
    expect(hostStatic.some((s) => s.includes('VideoRecorderPanel'))).toBe(true);
    expect(rigDesktopRecorderHostSource).toContain('onRecordingActiveChange?.(false)');
  });

  it('AUD-059: TabBuilderEditor and the shared tab import host load on demand', () => {
    const tabStatic = extractStaticRuntimeImports(tabBuilderPageSource);
    const tabDynamic = extractDynamicImports(tabBuilderPageSource);

    expect(tabStatic.some((s) => s.includes('TabBuilderEditor'))).toBe(false);
    expect(tabStatic.some((s) => s.includes('UploadTabModal'))).toBe(false);

    expect(tabDynamic.some((s) => s.includes('TabBuilderEditor'))).toBe(true);
    expect(extractStaticRuntimeImports(tabImportProviderSource).some(s => /TabImportHost|UploadTabModal/.test(s))).toBe(false);
    expect(extractDynamicImports(tabImportProviderSource).some(s => s.includes('TabImportHost'))).toBe(true);
    expect(tabImportProviderSource).toMatch(/\{session\s*&&[\s\S]*<Suspense[\s\S]*<TabImportHost/);
  });
});
