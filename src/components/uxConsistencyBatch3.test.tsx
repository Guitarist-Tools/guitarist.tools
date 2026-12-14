import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { defaultBassExerciseSettings } from '../domain/bassExerciseSettings';
import { INTERACTIVE_EXERCISES, knownExerciseTab } from '../domain/exercisesCatalog';
import { arePedalboardsEqual, clonePedalboardConfig, createDefaultPedalboard } from '../domain/pedalboard';
import { shouldExitSessionViaHistory } from '../domain/sessionNav';
import { studyAlias, studyCollection } from '../domain/studies';
import { createBlankTabDocument } from '../domain/tabBuilder';
import { addTrackToDocument, resolveWorkingTabDraft } from '../domain/tabTracks';
import {
  DEFAULT_BASS_TUNING_CONFIG,
  DEFAULT_GUITAR_TUNING_CONFIG,
  resolveBlockTabTuning,
  resolveTuningForTabRole,
} from '../domain/tuning';
import { I18nProvider } from '../i18n/I18nProvider';
import { en } from '../i18n/locales/en';
import { resolvePopStateDecision } from '../state/navigationGuardUtils';
import { PracticeContext, type PracticeContextValue } from '../state/practiceContext';
import { createInitialPracticeData } from '../state/storage';
import type { PracticeData } from '../domain/types';
import SessionPage from '../pages/SessionPage';
import StatisticsPage from '../pages/StatisticsPage';
import ToolsPage from '../pages/ToolsPage';
import { BassDrillPanel } from './bass/BassDrillPanel';
import { commitNumericDraft, createNumericDraftHandlers, sanitizeNumericDraft } from './builder/numericDraftUtils';
import { computeActiveSettingsSection, createScrollspyScheduler } from './settings/settingsScrollspy';

function makePracticeCtx(patch: Partial<PracticeData> = {}): PracticeContextValue {
  const base = createInitialPracticeData();
  const data: PracticeData = { ...base, ...patch };
  return {
    data,
    desktopReady: true,
    setWorkspaceInstrument: () => undefined,
    setPracticeProfile: () => undefined,
    updateExercisePrefs: () => undefined,
    setMetronomeSound: () => undefined,
    setMetronomeSubdivision: () => undefined,
    rememberExerciseBpm: () => undefined,
    rememberExerciseSubdivision: () => undefined,
    setGeminiApiKey: () => undefined,
    selectRigPreset: () => undefined,
    saveRigPreset: () => undefined,
    deleteRigPreset: () => undefined,
  } as unknown as PracticeContextValue;
}

function wrapProviders(
  node: ReturnType<typeof createElement>,
  patch: Partial<PracticeData> = {},
  initialEntry = '/',
) {
  return createElement(
    MemoryRouter,
    { initialEntries: [initialEntry] },
    createElement(
      PracticeContext.Provider,
      { value: makePracticeCtx(patch) },
      createElement(I18nProvider, null, node),
    ),
  );
}

describe('Batch 3 UX & state consistency regressions', () => {
  describe('Settings scrollspy math and rAF scheduler', () => {
    const targets = [
      { id: 'general' as const, natural: 0, activeFrom: -40 },
      { id: 'instrument' as const, natural: 400, activeFrom: 360 },
      { id: 'ai' as const, natural: 950, activeFrom: 910 },
      { id: 'data' as const, natural: 1120, activeFrom: 1080 },
    ];

    it('explicitly clamps to the last visible section at bottom-of-page when scrollY > 0', () => {
      // Even if activeFrom (1080) exceeds current scrollY (976) due to dynamic banner shift,
      // hitting the bottom within 2px forces the final section ('data') active.
      expect(
        computeActiveSettingsSection({
          targets,
          scrollY: 976,
          innerHeight: 820,
          scrollHeight: 1796,
        }),
      ).toBe('data');
    });

    it('evaluates visible headings cleanly when scrollHeight <= innerHeight instead of freezing', () => {
      expect(
        computeActiveSettingsSection({
          targets: [
            { id: 'general', natural: 80, activeFrom: 0 },
            { id: 'instrument', natural: 380, activeFrom: 0 },
            { id: 'ai', natural: 620, activeFrom: 0 },
            { id: 'data', natural: 700, activeFrom: 0 },
          ],
          scrollY: 0,
          innerHeight: 900,
          scrollHeight: 820,
        }),
      ).toBe('general');
    });

    it('coalesces multiple scroll ticks into one rAF and cancels pending frames on unmount', () => {
      let updateCalls = 0;
      let nextId = 1;
      const queued = new Map<number, () => void>();
      const canceled: number[] = [];

      const scheduler = createScrollspyScheduler(
        () => {
          updateCalls += 1;
        },
        (cb) => {
          const id = nextId++;
          queued.set(id, cb);
          return id;
        },
        (id) => {
          canceled.push(id);
          queued.delete(id);
        },
      );

      scheduler.schedule();
      scheduler.schedule();
      scheduler.schedule();
      expect(queued.size).toBe(1);
      expect(updateCalls).toBe(0);

      // Flush frame 1
      const firstCb = queued.get(1)!;
      queued.delete(1);
      firstCb();
      expect(updateCalls).toBe(1);

      // Schedule frame 2 then cancel on unmount before frame fires
      scheduler.schedule();
      expect(queued.size).toBe(1);
      scheduler.cancel();
      expect(canceled).toEqual([2]);
      expect(queued.size).toBe(0);
    });
  });

  describe('BassDrillPanel left-handed mirroring', () => {
    it('mirrors fret X coordinates, nut, string labels, and Berklee window when leftHandedMode is true', () => {
      const berkleeFromNut = {
        ...defaultBassExerciseSettings('bass-berklee'),
        rootIndex: 6, // F# minor pentatonic starts at anchor fret 2 -> frames from nut (startFret=0)
      };
      const commonPatch: Partial<PracticeData> = {
        workspaceMode: { instrument: 'bass', profile: 'classic' },
        guitarTuning: DEFAULT_BASS_TUNING_CONFIG,
      };
      const standardHtml = renderToStaticMarkup(
        wrapProviders(createElement(BassDrillPanel, { mode: 'berklee', settings: berkleeFromNut }), {
          ...commonPatch,
          leftHandedMode: false,
        }),
      );
      const leftHtml = renderToStaticMarkup(
        wrapProviders(createElement(BassDrillPanel, { mode: 'berklee', settings: berkleeFromNut }), {
          ...commonPatch,
          leftHandedMode: true,
        }),
      );

      const extractFretX = (html: string, fret: number): number => {
        const match = html.match(
          new RegExp(`<text[^>]*x="([\\d.]+)"[^>]*data-fret-num="${fret}"`),
        );
        return Number(match?.[1] ?? NaN);
      };

      const stdFret1 = extractFretX(standardHtml, 1);
      const stdFret5 = extractFretX(standardHtml, 5);
      const leftFret1 = extractFretX(leftHtml, 1);
      const leftFret5 = extractFretX(leftHtml, 5);

      expect(stdFret1).toBeLessThan(stdFret5);
      expect(leftFret1).toBeGreaterThan(leftFret5);

      const stdNutMatch = standardHtml.match(/<line[^>]*x1="([\d.]+)"[^>]*data-fretboard-nut="true"/);
      const leftNutMatch = leftHtml.match(/<line[^>]*x1="([\d.]+)"[^>]*data-fretboard-nut="true"/);
      expect(Number(stdNutMatch?.[1])).toBe(56);
      expect(Number(leftNutMatch?.[1])).toBeGreaterThan(500);

      // String labels move from x=16 to right gutter (svgWidth - 16)
      expect(standardHtml).toContain('<text x="16"');
      expect(leftHtml).not.toContain('<text x="16"');
      expect(leftHtml).toContain('data-left-handed="true"');

      // Active Berklee POS 1 highlight box shifts toward the right side in left-handed mode
      const stdBoxX = Number(standardHtml.match(/<rect x="([\d.]+)"/)?.[1] ?? NaN);
      const leftBoxX = Number(leftHtml.match(/<rect x="([\d.]+)"/)?.[1] ?? NaN);
      expect(leftBoxX).toBeGreaterThan(stdBoxX);

      // Default bass-patterns also mirrors open/fret-1..fret-5 right-to-left
      const patternsLeftHtml = renderToStaticMarkup(
        wrapProviders(createElement(BassDrillPanel, { mode: 'patterns' }), {
          ...commonPatch,
          leftHandedMode: true,
        }),
      );
      expect(extractFretX(patternsLeftHtml, 1)).toBeGreaterThan(extractFretX(patternsLeftHtml, 5));
    });
  });

  describe('Bass tuning defaults across UploadTabModal, SessionPage, and BlockEditorModal', () => {
    it('switches from Bass role to 6-string Standard E Guitar tuning even in a Bass workspace', () => {
      const switched = resolveTuningForTabRole(
        'lead',
        DEFAULT_BASS_TUNING_CONFIG,
        DEFAULT_BASS_TUNING_CONFIG,
      );
      expect(switched.presetId).toBe(DEFAULT_GUITAR_TUNING_CONFIG.presetId);
      expect(switched.stringCount).toBe(6);

      const toBass = resolveTuningForTabRole(
        'bass',
        DEFAULT_GUITAR_TUNING_CONFIG,
        DEFAULT_GUITAR_TUNING_CONFIG,
      );
      expect(toBass.presetId).toBe(DEFAULT_BASS_TUNING_CONFIG.presetId);
      expect(toBass.stringCount).toBe(4);
    });

    it('resolves omitted block tabTuning to Bass tuning in Bass workouts/workspaces', () => {
      const resolved = resolveBlockTabTuning(
        { tab: 'G|----|\nD|----|\nA|----|\nE|0---|' },
        DEFAULT_GUITAR_TUNING_CONFIG,
        'bass',
      );
      expect(resolved.instrument).toBe('bass');
      expect(resolved.stringCount).toBe(4);
    });
  });

  describe('SessionPage exit history guard & Advanced song chart prompt', () => {
    it('allows navigate(-1) only when React Router history idx > 0', () => {
      expect(shouldExitSessionViaHistory(null)).toBe(false);
      expect(shouldExitSessionViaHistory({ idx: 0 })).toBe(false);
      expect(shouldExitSessionViaHistory({ idx: 1 })).toBe(true);
      expect(shouldExitSessionViaHistory({ idx: 3 })).toBe(true);
    });

    it('offers a 1-click Classic-mode switch on /session/song/:songId/:part in Advanced mode', () => {
      const html = renderToStaticMarkup(
        wrapProviders(
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: '/session/song/:songId/:part',
              element: createElement(SessionPage),
            }),
          ),
          { workspaceMode: { instrument: 'guitar', profile: 'advanced' } },
          '/session/song/breaking-the-law/rhythm',
        ),
      );
      expect(html).toContain(en['session.classicSongTitle']);
      expect(html).toContain(en['palette.switchClassic']);
      expect(html).not.toContain(en['session.notFound']);
    });
  });

  describe('NumericDraftInput multi-digit BPM, Escape revert, and Enter single commit', () => {
    it('supports clearing and typing multi-digit "60" without mid-typing clamping', () => {
      let draft = sanitizeNumericDraft('6', false);
      expect(draft).toBe('6');
      draft = sanitizeNumericDraft(`${draft}0`, false);
      expect(draft).toBe('60');
      expect(commitNumericDraft(draft, 120, 30, 300)).toBe(60);
      expect(commitNumericDraft('', 120, 30, 300)).toBe(120);
      expect(commitNumericDraft('15', 120, 30, 300)).toBe(30);
      expect(commitNumericDraft('420', 120, 30, 300)).toBe(300);
      expect(commitNumericDraft('2.5', 10, 1, 90, true)).toBe(2.5);
    });

    it('reverts on Escape without committing even when blur fires synchronously, and commits once on Enter', () => {
      let currentState: string | null = null;
      const draftRef = { current: null as string | null };
      const onCommit = vi.fn();
      const handlers = createNumericDraftHandlers({
        value: 120,
        min: 30,
        max: 300,
        fallback: 120,
        allowDecimal: false,
        draftRef,
        setDraft: (next) => {
          currentState = next;
        },
        onCommit,
      });

      // Typing -> Escape -> synchronous blur must NOT commit edited draft
      handlers.handleFocus();
      handlers.handleChange('75');
      expect(draftRef.current).toBe('75');
      expect(currentState).toBe('75');
      const stopPropagation = vi.fn();
      const preventDefault = vi.fn();
      handlers.handleKeyDown({
        key: 'Escape',
        preventDefault,
        stopPropagation,
        blurTarget: () => {
          expect(draftRef.current).toBeNull();
          handlers.handleBlur();
        },
      });
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(stopPropagation).toHaveBeenCalledTimes(1);
      expect(onCommit).not.toHaveBeenCalled();
      expect(currentState).toBeNull();

      // Typing -> Enter -> synchronous blur must call onCommit exactly once
      handlers.handleFocus();
      handlers.handleChange('60');
      handlers.handleKeyDown({
        key: 'Enter',
        isComposing: false,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        blurTarget: () => {
          expect(draftRef.current).toBeNull();
          handlers.handleBlur();
        },
      });
      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(onCommit).toHaveBeenCalledWith(60);
      expect(currentState).toBeNull();
    });
  });

  describe('NavigationGuard popstate forward, multi-step back, and unindexed hash decisions', () => {
    it('computes exact history.go deltas for single/multi-step Back and Forward, and handles unindexed hashes safely', () => {
      expect(
        resolvePopStateDecision({
          isDirty: false,
          eventState: { idx: 0 },
          savedHref: 'http://localhost/app.html#/tabs?tab=1',
          savedState: { idx: 1 },
          targetRoute: '/tabs',
        }),
      ).toEqual({ kind: 'ignore' });

      expect(
        resolvePopStateDecision({
          isDirty: true,
          eventState: { idx: 0 },
          savedHref: 'http://localhost/app.html#/tabs?tab=1',
          savedState: { idx: 2 },
          targetRoute: '/tabs',
        }),
      ).toEqual({ kind: 'intercept-go', delta: -2 });

      expect(
        resolvePopStateDecision({
          isDirty: true,
          eventState: { idx: 2, usr: { from: 'tab' } },
          savedHref: 'http://localhost/app.html#/tabs?tab=1',
          savedState: { idx: 1 },
          targetRoute: '/',
        }),
      ).toEqual({ kind: 'intercept-go', delta: 1 });

      // Manual hash change lacking numeric idx returns ignore safely
      expect(
        resolvePopStateDecision({
          isDirty: true,
          eventState: null,
          savedHref: 'http://localhost/app.html#/rig-builder',
          savedState: { idx: 0 },
          targetRoute: '/',
        }),
      ).toEqual({ kind: 'ignore' });

      // Indexed Back from an unindexed entry uses fallback restoration
      expect(
        resolvePopStateDecision({
          isDirty: true,
          eventState: { idx: 0, usr: null },
          savedHref: 'http://localhost/app.html#/tabs?tab=1',
          savedState: null,
          targetRoute: '/tabs',
        }),
      ).toEqual({
        kind: 'intercept-fallback',
        restoredHref: 'http://localhost/app.html#/tabs?tab=1',
        restoredState: null,
        targetRoute: '/tabs',
        targetState: null,
      });
    });
  });

  describe('TabBuilderPage track selection dirty-state isolation', () => {
    it('preserves dirty=false when switching active track on a clean multi-track tab', () => {
      const base = createBlankTabDocument('Dual Track');
      const withTwoTracks = addTrackToDocument(base, 'Guitar 2', 'lead');
      const secondTrackId = withTwoTracks.activeTrackId!;
      const firstTrackId = withTwoTracks.tracks![0]!.id;

      const resolved = resolveWorkingTabDraft(withTwoTracks, null, {
        tabId: withTwoTracks.id,
        trackId: firstTrackId,
      });

      expect(resolved.isDirty).toBe(false);
      expect(resolved.workingTab?.activeTrackId).toBe(firstTrackId);
      expect(secondTrackId).not.toBe(firstTrackId);
    });

    it('preserves dirty=true when switching tracks after unsaved document edits', () => {
      const base = createBlankTabDocument('Dual Track');
      const withTwoTracks = addTrackToDocument(base, 'Guitar 2', 'lead');
      const firstTrackId = withTwoTracks.tracks![0]!.id;

      const resolved = resolveWorkingTabDraft(
        withTwoTracks,
        { tabId: withTwoTracks.id, doc: { ...withTwoTracks, title: 'Edited' }, dirty: true },
        { tabId: withTwoTracks.id, trackId: firstTrackId },
      );

      expect(resolved.isDirty).toBe(true);
      expect(resolved.workingTab?.title).toBe('Edited');
      expect(resolved.workingTab?.activeTrackId).toBe(firstTrackId);
    });
  });

  describe('Advanced study aliases, Rig Builder board equality, Tools label, and Web Statistics CTAs', () => {
    it('maps every aliased exercise tab to an existing studyCollection entry and leaves Classic-only tabs unmapped', () => {
      const t = (key: keyof typeof en) => en[key];
      const guitarIds = new Set(studyCollection('guitar', t).map((s) => s.id));
      const bassIds = new Set(studyCollection('bass', t).map((s) => s.id));

      for (const ex of INTERACTIVE_EXERCISES) {
        if (ex.id === 'bending' || ex.id === 'caged-shapes') {
          expect(studyAlias(ex.id, 'guitar')).toBe(ex.id);
          continue;
        }
        const instruments = ex.requirement?.instruments ?? ['guitar'];
        for (const inst of instruments) {
          const targetId = studyAlias(ex.id, inst);
          const pool = inst === 'bass' ? bassIds : guitarIds;
          expect(pool.has(targetId), `${ex.id} (${inst}) -> ${targetId}`).toBe(true);
        }
      }

      expect(knownExerciseTab('bending')).toBe('bending');
      expect(knownExerciseTab('caged-shapes')).toBe('caged-shapes');
    });

    it('detects pedalboard parameter edits relative to baseline snapshot regardless of NAM key order', () => {
      const a = createDefaultPedalboard();
      const b = clonePedalboardConfig(a);
      b.nam = {
        treble: a.nam.treble,
        mid: a.nam.mid,
        bass: a.nam.bass,
        outputDb: a.nam.outputDb,
        inputDb: a.nam.inputDb,
        normalize: a.nam.normalize,
        gateThresholdDb: a.nam.gateThresholdDb,
        eqEnabled: a.nam.eqEnabled,
        cabEnabled: a.nam.cabEnabled,
        activeIrName: a.nam.activeIrName,
        activeIrId: a.nam.activeIrId,
        activeProfileName: a.nam.activeProfileName,
        activeProfileId: a.nam.activeProfileId,
        enabled: a.nam.enabled,
        doubleTrack: false,
        irTone3000: {
          format: 'wav',
          creator: 'c',
          tone_title: 'ir',
          model_name: 'm',
          tone_id: 2,
          model_id: 3,
        },
        modelTone3000: null,
      };
      a.nam = {
        ...a.nam,
        doubleTrack: undefined,
        irTone3000: {
          tone_id: 2,
          model_id: 3,
          tone_title: 'ir',
          model_name: 'm',
          creator: 'c',
          format: 'wav',
          download_url: null,
        },
        modelTone3000: undefined,
      };
      expect(arePedalboardsEqual(a, b)).toBe(true);

      b.nam.inputDb += 1;
      expect(arePedalboardsEqual(a, b)).toBe(false);
    });

    it('avoids Scale Explorer label collision on /tools in Advanced mode', () => {
      const html = renderToStaticMarkup(
        wrapProviders(createElement(ToolsPage), {
          workspaceMode: { instrument: 'guitar', profile: 'advanced' },
        }),
      );
      expect(html).toContain('Fretboard &amp; Scales');
      expect(html).not.toContain(`>${en['tools.scaleExplorer']}<`);
    });

    it('omits /track-extraction Songs CTA in Statistics empty state on Web, while Desktop Tauri and Mobile Tauri both show Songs CTA', () => {
      const webHtml = renderToStaticMarkup(wrapProviders(createElement(StatisticsPage)));
      expect(webHtml).toContain(en['nav.exercises']);
      expect(webHtml).toContain(en['nav.tabs']);
      expect(webHtml).toContain(`>${en['nav.chords']}<`);
      expect(webHtml).not.toContain(`>${en['nav.songs']}<`);

      const prevWindow = globalThis.window;
      const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      try {
        // Desktop Tauri (macOS desktop UA + __TAURI_INTERNALS__)
        Object.defineProperty(globalThis, 'window', {
          value: { __TAURI_INTERNALS__: {} },
          configurable: true,
          writable: true,
        });
        Object.defineProperty(globalThis, 'navigator', {
          value: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' },
          configurable: true,
        });
        const desktopHtml = renderToStaticMarkup(wrapProviders(createElement(StatisticsPage)));
        expect(desktopHtml).toContain(`>${en['nav.songs']}<`);
        expect(desktopHtml).not.toContain(`>${en['nav.chords']}<`);

        // Mobile Tauri (iPhone UA + __TAURI_INTERNALS__)
        Object.defineProperty(globalThis, 'navigator', {
          value: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' },
          configurable: true,
        });
        const mobileHtml = renderToStaticMarkup(wrapProviders(createElement(StatisticsPage)));
        expect(mobileHtml).toContain(`>${en['nav.songs']}<`);
        expect(mobileHtml).not.toContain(`>${en['nav.chords']}<`);
      } finally {
        if (prevWindow === undefined) {
          delete (globalThis as { window?: unknown }).window;
        } else {
          Object.defineProperty(globalThis, 'window', {
            value: prevWindow,
            configurable: true,
            writable: true,
          });
        }
        if (prevNavigator) {
          Object.defineProperty(globalThis, 'navigator', prevNavigator);
        }
      }
    });
  });
});
