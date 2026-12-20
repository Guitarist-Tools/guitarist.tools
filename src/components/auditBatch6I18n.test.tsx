import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { createDefaultPercentRampConfig, createInitialSpeedRampState, TAB_SPEED_RAMP_BOUNDS } from '../domain/speedRamp';
import { MAGENTA_MRT3_Q8_CB8_MODEL_ID } from '../audio/localModelsApi';
import { loadNativeAudioPrefs } from '../audio/nativeRhythmBridge';
import { createDefaultPedalboard } from '../domain/pedalboard';
import { RHYTHM_PATTERNS } from '../domain/rhythm';
import { createBlankTabDocument, setFretAtCursor, updateMeasureMeta } from '../domain/tabBuilder';
import { structuredBarsToTabBars } from '../domain/tabModel';
import { validateTabBar, validateTabScore } from '../domain/tabValidation';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../domain/tuning';
import { translateFromDict, type InterpolationVars } from '../i18n/loader';
import { bg } from '../i18n/locales/bg';
import { de } from '../i18n/locales/de';
import { en, type TranslationKey } from '../i18n/locales/en';
import { es } from '../i18n/locales/es';
import { fr } from '../i18n/locales/fr';
import { hi } from '../i18n/locales/hi';
import { ja } from '../i18n/locales/ja';
import { ko } from '../i18n/locales/ko';
import { pt } from '../i18n/locales/pt';
import { ru } from '../i18n/locales/ru';
import { zh } from '../i18n/locales/zh';
import { I18nContext, type I18nContextValue } from '../i18n/useI18n';
import { DEFAULT_JAM_SETTINGS } from '../jam/types';
import { PracticeContext, type PracticeContextValue } from '../state/practiceContext';
import { createInitialPracticeData } from '../state/storage';
import { JamControlsPanel } from './jam/JamControlsPanel';
import { MobileRecordingsLibrary } from './recordings/MobileRecordingsLibrary';
import { StompboxPedal } from './rig/StompboxPedal';
import { RhythmSyncCanvas } from './rhythm/RhythmSyncCanvas';
import { buildExerciseAnalyticsLabelSets, buildExerciseCategoryLabels, buildExerciseTabLabels } from './statistics/statsLabels';
import { TimingPitchDiagnosticsPanel } from './statistics/TimingPitchDiagnostics';
import { TabBuilderCanvas } from './tabBuilder/TabBuilderCanvas';
import { TabSheetView } from './tabs/TabSheetView';
import { MobileSongsStudio } from './tracks/MobileSongsStudio';
import { SpeedRampControl } from './ui/SpeedRampControl';
import { getCaptureModeLabelKey } from '../recordings/mobileRecordingMath';
import deviceSyncSource from './settings/DeviceSyncCard.tsx?raw';
import trackExtractionCss from '../pages/TrackExtractionPage.module.css?raw';
import trackContextMenuCss from './tracks/TrackJobContextMenu.module.css?raw';
import trackLoopTimelineCss from './tracks/TrackLoopTimeline.module.css?raw';

vi.mock('../audio/liveSongRigController', () => ({
  useLiveSongRig: () => ({
    activeRig: null,
    selectedRigId: null,
    isBypass: true,
    isLive: false,
    isConnecting: false,
    isNativeAvailable: false,
    awaitingHeadphones: false,
    error: null,
    loadError: null,
    latencyMs: null,
    confirmHeadphones: vi.fn(),
    selectBypass: vi.fn(),
    selectRig: vi.fn(async () => 'web'),
  }),
}));

vi.mock('../audio/runtimeCapabilities', () => ({
  getRuntimeCapabilities: () => ({
    isDesktopApp: false,
    isMobileNativeApp: true,
    isTone3000Available: false,
    isTrackExtractionAvailable: false,
    inputShortLabel: 'Mic',
  }),
}));

const DE_T = (key: TranslationKey, vars?: InterpolationVars) => translateFromDict(de, key, vars);

const DE_I18N: I18nContextValue = {
  locale: 'de',
  isLoadingLocale: false,
  setLocale: () => {},
  t: DE_T,
};

function wrapDe(node: ReactNode): ReturnType<typeof createElement> {
  const data = createInitialPracticeData();
  const practiceCtx = {
    data,
    desktopReady: true,
    setWorkspaceInstrument: () => undefined,
    setPracticeProfile: () => undefined,
    selectRigPreset: () => undefined,
    saveRigPreset: () => undefined,
    deleteRigPreset: () => undefined,
  } as unknown as PracticeContextValue;

  return createElement(
    MemoryRouter,
    null,
    createElement(
      PracticeContext.Provider,
      { value: practiceCtx },
      createElement(I18nContext.Provider, { value: DE_I18N }, node),
    ),
  );
}

describe('Batch 6 AUD-025 loading status & AUD-026 11-locale localization', () => {
  it('AUD-025: MobileSongsStudio and MobileRecordingsLibrary render accessible role="status" loading states instead of empty lists', () => {
    const songsHtml = renderToStaticMarkup(
      wrapDe(createElement(MobileSongsStudio, {})),
    );
    expect(songsHtml).toContain('role="status"');
    expect(songsHtml).toContain('aria-busy="true"');
    expect(songsHtml).toContain(de['songs.loadingLibrary']);

    const recordingsHtml = renderToStaticMarkup(
      wrapDe(
        createElement(MobileRecordingsLibrary, {
          apiBaseUrl: null,
          syncStatus: null,
          onOpenSyncSheet: () => undefined,
        }),
      ),
    );
    expect(recordingsHtml).toContain('role="status"');
    expect(recordingsHtml).toContain('aria-busy="true"');
    expect(recordingsHtml).toContain(de['recordings.loading']);
  });

  it('AUD-026: tabValidation translates all issue messages and fix labels via provided t function', () => {
    const bars = structuredBarsToTabBars([
      {
        barNumber: 1,
        beats: 2,
        steps: 4,
        notes: [
          { s: 1, f: 30, t: 0, d: 3, k: 'h' },
          { s: 1, f: 5, t: 1, d: 1 },
        ],
      },
      { barNumber: 2, beats: 2, steps: 4, notes: [] },
    ]);
    const barMeta = updateMeasureMeta(bars, 0, { volta: 2, roadmap: 'ds-al-coda' });
    const report = validateTabScore(barMeta, { t: DE_T });
    expect(report.issues.length).toBeGreaterThanOrEqual(4);
    const messages = report.issues.map((i) => i.message).join('\n');
    expect(messages).toContain('Takt 1');
    expect(messages).not.toContain('Bar 1');
    expect(messages).not.toContain('clamp fret');

    const overflowBar = setFretAtCursor(createBlankTabDocument('DE Test').bars, { barIndex: 0, stepInBar: 12, stringIndex: 0 }, 5, '1/2');
    const barRes = validateTabBar(overflowBar[0]!, DE_T);
    expect(barRes.isValid).toBe(false);
    expect(barRes.message).toContain('Takt 1');
    expect(barRes.message).not.toContain('Bar 1');

    const underfilled = structuredBarsToTabBars([
      { barNumber: 1, beats: 4, steps: 16, notes: [{ s: 1, f: 5, t: 0, d: 4 }] },
      { barNumber: 2, beats: 4, steps: 16, notes: [] },
    ]);
    const underReport = validateTabScore(underfilled, { t: DE_T });
    expect(underReport.issues[0]?.fixLabel).toBe(de['tabVal.fixFillRests']);
    expect(underReport.issues[0]?.message).toContain('Takt 1');
    expect(underReport.issues[0]?.message).not.toContain('Bar 1');
  });

  it('AUD-026: TabBuilderCanvas, TabSheetView, JamControlsPanel, StompboxPedal, SpeedRampControl, RhythmSyncCanvas, and TimingPitchDiagnostics render cleanly in German without English leaks', () => {
    const doc = createBlankTabDocument('Gallop DE');
    const barsWithTech = setFretAtCursor(
      updateMeasureMeta(doc.bars, 0, { repeatEnd: 2, volta: 1 }),
      { barIndex: 0, stepInBar: 0, stringIndex: 0 },
      5,
      '1/4',
    );

    const canvasHtml = renderToStaticMarkup(
      wrapDe(
        createElement(TabBuilderCanvas, {
          id: 'b6-tab-canvas',
          bars: barsWithTech,
          baseBpm: 120,
          tuning: DEFAULT_GUITAR_TUNING_CONFIG,
          cursor: { barIndex: 0, stepInBar: 0, stringIndex: 0 },
          selection: { startBar: 0, startStep: 0, endBar: 0, endStep: 3 },
          loopEnabled: true,
          playCursor: null,
          isPlaying: false,
          barValidations: [],
          editingLabelBarIndex: null,
          editingTempoBarIndex: null,
          onSelectCell: () => undefined,
          onSelectionChange: () => undefined,
          onSeekPlayCursor: () => undefined,
          onEditBarLabel: () => undefined,
          onCommitBarLabel: () => undefined,
          onCancelBarLabel: () => undefined,
          onEditBarTempo: () => undefined,
          onCommitBarTempo: () => undefined,
          onCancelBarTempo: () => undefined,
          onBarContextMenu: () => undefined,
          onInspectBarValidation: () => undefined,
          onKeyDown: () => undefined,
        }),
      ),
    );
    expect(canvasHtml).toContain('Interaktiver 6-saitiger Tabulatur-Editor');
    expect(canvasHtml).toContain('Takt 1, Schritt 1');
    expect(canvasHtml).not.toContain('Interactive 6-string guitar tablature editor');
    expect(canvasHtml).not.toContain('Bar 1, step 1');

    const sheetHtml = renderToStaticMarkup(
      wrapDe(
        createElement(TabSheetView, {
          bars: barsWithTech,
          bpm: 120,
          tuning: DEFAULT_GUITAR_TUNING_CONFIG,
          activeCursor: { bar: 0, step: 0 },
          matchMap: {},
          loopEnabled: true,
          loopRange: { startBar: 0, startStep: 0, endBar: 0, endStep: 3 },
          isPlaying: false,
          onLoopRangeChange: () => undefined,
          onJumpToPos: () => undefined,
        }),
      ),
    );
    expect(sheetHtml).toContain(de['tabSheet.tuningPrefix']);
    expect(sheetHtml).toContain('Durchlaufende 6-saitige Tabulatur');
    expect(sheetHtml).toContain('4 Takte');
    expect(sheetHtml).not.toContain('Tuning:');
    expect(sheetHtml).not.toContain('4 measures');
    expect(sheetHtml).not.toContain('Loop start position');

    const jamHtml = renderToStaticMarkup(
      wrapDe(
        createElement(JamControlsPanel, {
          settings: DEFAULT_JAM_SETTINGS,
          running: false,
          workerWarm: false,
          chipName: null,
          selectedModelId: MAGENTA_MRT3_Q8_CB8_MODEL_ID,
          recommendedModelId: MAGENTA_MRT3_Q8_CB8_MODEL_ID,
          installedModels: [],
          devices: null,
          audioPrefs: loadNativeAudioPrefs(),
          onSelectModel: () => undefined,
          onUpdateSettings: () => undefined,
          onUpdateAudioPrefs: () => undefined,
          onRefreshDevices: () => undefined,
          onUnloadModel: () => undefined,
        }),
      ),
    );
    expect(jamHtml).toContain(de['jam.preset.jazzTrio']);
    expect(jamHtml).toContain(de['jam.role.bassDrumsLabel']);
    expect(jamHtml).toContain(de['jam.role.fullBandDesc']);
    expect(jamHtml).not.toContain('Warm Jazz Trio');
    expect(jamHtml).not.toContain('Bass + Drums');

    const board = createDefaultPedalboard();
    const pedalHtml = renderToStaticMarkup(
      wrapDe(
        createElement(StompboxPedal, {
          pedal: { ...board.pedals[0]!, enabled: true },
          onSelect: () => undefined,
          onToggleBypass: () => undefined,
        }),
      ),
    );
    expect(pedalHtml).toContain('zum Konfigurieren klicken');
    expect(pedalHtml).not.toContain('click to configure');
    expect(pedalHtml).not.toContain('ON — Bypass');

    const rampConfig = createDefaultPercentRampConfig(TAB_SPEED_RAMP_BOUNDS);
    const rampHtml = renderToStaticMarkup(
      wrapDe(
        createElement(SpeedRampControl, {
          config: rampConfig,
          state: createInitialSpeedRampState(rampConfig, TAB_SPEED_RAMP_BOUNDS),
          bounds: TAB_SPEED_RAMP_BOUNDS,
          passNoun: 'loops',
          onChangeConfig: () => undefined,
          onResetRamp: () => undefined,
        }),
      ),
    );
    expect(rampHtml).toContain(de['ramp.configureTitle']);
    expect(rampHtml).not.toContain(en['ramp.configureTitle']);

    const activeRampConfig = { ...rampConfig, enabled: true, passesPerStep: 2 };
    const activeRampLoopsHtml = renderToStaticMarkup(
      wrapDe(
        createElement(SpeedRampControl, {
          config: activeRampConfig,
          state: createInitialSpeedRampState(activeRampConfig, TAB_SPEED_RAMP_BOUNDS),
          bounds: TAB_SPEED_RAMP_BOUNDS,
          passNoun: 'loops',
          onChangeConfig: () => undefined,
          onResetRamp: () => undefined,
        }),
      ),
    );
    expect(activeRampLoopsHtml).toContain(de['ramp.loops']);
    expect(activeRampLoopsHtml).not.toContain('alle 2 loops');

    const activeRampBarsHtml = renderToStaticMarkup(
      wrapDe(
        createElement(SpeedRampControl, {
          config: activeRampConfig,
          state: createInitialSpeedRampState(activeRampConfig, TAB_SPEED_RAMP_BOUNDS),
          bounds: TAB_SPEED_RAMP_BOUNDS,
          passNoun: 'bars',
          onChangeConfig: () => undefined,
          onResetRamp: () => undefined,
        }),
      ),
    );
    expect(activeRampBarsHtml).toContain(de['ramp.bars']);
    expect(activeRampBarsHtml).not.toContain('alle 2 bars');

    const rhythmHtml = renderToStaticMarkup(
      wrapDe(
        createElement(RhythmSyncCanvas, {
          pattern: RHYTHM_PATTERNS[0]!,
          stateRef: {
            current: {
              isPlaying: false,
              bpm: 120,
              barIndex: 0,
              barStartAudioTime: 0,
              barDurationSec: 2,
              threshold: 0.02,
              samples: [],
              markers: [],
              getCurrentAudioTime: () => 0,
            },
          },
          isActive: false,
        }),
      ),
    );
    expect(rhythmHtml).toContain(de['builder.rhythm.gallop']);
    expect(rhythmHtml).toContain('Echtzeit-Gitarrenwellenform');
    expect(rhythmHtml).not.toContain('real-time guitar waveform');

    const labelSets = buildExerciseAnalyticsLabelSets(
      DE_T,
      buildExerciseTabLabels(DE_T),
      buildExerciseCategoryLabels(DE_T),
    );
    const diagHtml = renderToStaticMarkup(
      wrapDe(
        createElement(TimingPitchDiagnosticsPanel, {
          diagnostics: {
            timing: {
              avgOffsetMs: -4.2,
              direction: 'centered',
              avgStdDevMs: 11.4,
              avgTightHitPct: 84,
              avgEarlyHitPct: 48,
              improvementMs: 3.1,
              stdDevImprovementMs: 4.5,
              tightHitDeltaPct: 12,
              subdivisions: [],
              primaryExerciseId: 'gallop-sync',
              runCount: 5,
            },
            pitch: {
              avgAbsCents: 6.5,
              avgSignedCents: 1.5,
              tendency: 'centered',
              improvementCents: null,
              runCount: 4,
            },
            legato: null,
          },
          hotspots: [],
          insights: [],
          labels: labelSets.diagnostics,
          renderPatternInsight: () => '',
          onNavigateRoute: () => undefined,
        }),
      ),
    );
    expect(diagHtml).toContain('Millisekunden');
    expect(diagHtml).toContain('durchschnittliche Abweichung 6.5 Cent');
    expect(diagHtml).not.toContain('milliseconds');
    expect(diagHtml).not.toContain('average error');
  });

  it('AUD-026: de, fr, pt, and es dictionaries translate previously missed UI phrases cleanly', () => {
    expect(de['rhythm.tight']).not.toBe(en['rhythm.tight']);
    expect(de['rhythm.offGrid']).not.toBe(en['rhythm.offGrid']);
    expect(de['tabTools.autoLetRing']).not.toBe(en['tabTools.autoLetRing']);
    expect(de['timeline.setA']).not.toBe(en['timeline.setA']);
    expect(fr['rig.live.gateOff']).not.toBe(en['rig.live.gateOff']);
    expect(fr['tabFx.swell']).not.toBe(en['tabFx.swell']);
    expect(fr['nam.knobNoiseGate']).not.toBe(en['nam.knobNoiseGate']);
    expect(pt['rig.live.gateOff']).not.toBe(en['rig.live.gateOff']);
    expect(pt['tabFx.fadeIn']).not.toBe(en['tabFx.fadeIn']);
    expect(es['rig.live.gateOff']).not.toBe(en['rig.live.gateOff']);
    expect(es['rig.catalogFilterHighGain']).not.toBe(en['rig.catalogFilterHighGain']);
  });

  it('AUD-025 & AUD-026: DeviceSyncCard translates capture modes via getCaptureModeLabelKey and CSS enforces >= 44px coarse targets', () => {
    expect(DE_T(getCaptureModeLabelKey('rig_mix'))).toBe(de['recordings.modeRigMix']);
    expect(DE_T(getCaptureModeLabelKey('rig_only'))).toBe(de['recordings.modeRigOnly']);
    expect(deviceSyncSource).toContain('t(getCaptureModeLabelKey(take.captureMode))');
    expect(deviceSyncSource).not.toContain('getCaptureModeLabel(');

    expect(trackExtractionCss).toMatch(/@media\s*\(pointer:\s*coarse\)\s*\{[^}]*\.jobDeleteBtn[^}]*2\.75rem/s);
    expect(trackContextMenuCss).toMatch(/@media\s*\(pointer:\s*coarse\)\s*\{[^}]*\.metaInput[^}]*2\.75rem/s);
    expect(trackLoopTimelineCss).toMatch(/@media\s*\(pointer:\s*coarse\)\s*\{[^}]*\.handle[^}]*2\.75rem/s);
    expect(trackLoopTimelineCss).toMatch(/@media\s*\(pointer:\s*coarse\)\s*\{[^}]*\.markerPin[^}]*2\.75rem/s);
  });

  it('AUD-026 (WCAG 2.5.3 Label in Name): StompboxPedal Boss footswitch aria-label contains visible label across all 11 locales', () => {
    const allLocales = { bg, de, en, es, fr, hi, ja, ko, pt, ru, zh } as const;
    for (const [lang, dict] of Object.entries(allLocales)) {
      const visibleOn = dict['rig.ampOn'].toLowerCase();
      const ariaOn = dict['rig.pedalPowerOnAria'].replace('{title}', 'DD-5').toLowerCase();
      expect(ariaOn, `${lang} enabled`).toContain(visibleOn);

      const visibleBypass = dict['rig.pedalBypassBadge'].toLowerCase();
      const ariaBypass = dict['rig.pedalPowerBypassAria'].replace('{title}', 'DD-5').toLowerCase();
      expect(ariaBypass, `${lang} bypassed`).toContain(visibleBypass);
    }
  });
});
