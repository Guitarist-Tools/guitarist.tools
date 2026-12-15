import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { createDefaultBpmRampConfig, createInitialSpeedRampState, GALLOP_BPM_RAMP_BOUNDS } from '../domain/speedRamp';
import { createBlankTabDocument } from '../domain/tabBuilder';
import type { HeatmapDayCell } from '../domain/statisticsAnalytics';
import type { Study } from '../domain/studies';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../domain/tuning';
import { I18nProvider } from '../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../state/practiceContext';
import { createInitialPracticeData } from '../state/storage';
import type { TrackJobRecord } from '../tracks/types';
import { ExerciseActions } from './exercises/ExerciseActions';
import { RouteErrorBoundary } from './layout/RouteErrorBoundary';
import { LatencyTestBench } from './rhythm/LatencyTestBench';
import { TabAiSettingsCard } from './settings/TabAiSettingsCard';
import { PracticeHeatmap } from './statistics/PracticeHeatmap';
import { StudyIconPicker } from './studies/StudyIconPicker';
import { resolveStudyIconGridNextIndex } from './studies/studyIconGrid';
import { TabCommandPalette } from './tabBuilder/TabCommandPalette';
import { TabEffectsPopover } from './tabBuilder/TabEffectsPopover';
import { TabExportMenu } from './tabBuilder/TabExportMenu';
import { TabToolsPopover } from './tabBuilder/TabToolsPopover';
import { TabValidationPopover } from './tabBuilder/TabValidationPopover';
import { TrackStrip } from './tabBuilder/TrackStrip';
import { TabTuningControl } from './tabs/TabTuningControl';
import { UploadTabModal } from './tabs/UploadTabModal';
import { StemMixer } from './tracks/StemMixer';
import { TrackJobProgress } from './tracks/TrackJobProgress';
import { SpeedRampControl } from './ui/SpeedRampControl';
import { renderOAuthCompleteView } from '../utils/oauthCallbackView';
import landingRigFacadeSource from '../landing/landingRigFacade.ts?raw';
import landingTabsMockSource from '../landing/landingTabsMock.ts?raw';
import landingScaleExplorerMockSource from '../landing/landingScaleExplorerMock.ts?raw';

function makePracticeCtx(): PracticeContextValue {
  const data = createInitialPracticeData();
  return {
    data,
    setWorkspaceInstrument: () => undefined,
    setPracticeProfile: () => undefined,
    selectRigPreset: () => undefined,
    saveRigPreset: () => undefined,
    deleteRigPreset: () => undefined,
  } as unknown as PracticeContextValue;
}

function wrapProviders(node: ReturnType<typeof createElement>) {
  return createElement(
    MemoryRouter,
    null,
    createElement(
      PracticeContext.Provider,
      { value: makePracticeCtx() },
      createElement(I18nProvider, null, node),
    ),
  );
}

class ThrowingChild extends RouteErrorBoundary {
  static shouldThrow = true;
}

function Boom(): never {
  throw new Error('Test boom');
}

describe('Batch 2 accessibility SSR & semantic contracts', () => {
  it('TabCommandPalette exposes WAI-ARIA combobox, active descendant, and unfocusable options', () => {
    const html = renderToStaticMarkup(
      wrapProviders(
        createElement(TabCommandPalette, {
          open: true,
          commands: [
            { id: 'cmd-a', category: 'Effects', label: 'Natural Harmonic', run: () => undefined },
            { id: 'cmd-b', category: 'Bar', label: 'Insert Bar', run: () => undefined },
          ],
          onClose: () => undefined,
        }),
      ),
    );

    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-autocomplete="list"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toMatch(/aria-controls="[^"]+"/);
    expect(html).toMatch(/aria-activedescendant="[^"]+-opt-cmd-a"/);
    expect(html).toContain('role="option"');
    expect(html).toContain('tabindex="-1"');

    // Empty command list must NOT mount an empty role="listbox" (aria-required-children)
    const emptyHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(TabCommandPalette, {
          open: true,
          commands: [],
          onClose: () => undefined,
        }),
      ),
    );
    expect(emptyHtml).toContain('aria-expanded="false"');
    expect(emptyHtml).not.toContain('aria-controls=');
    expect(emptyHtml).not.toContain('role="listbox"');
    expect(emptyHtml).toContain('role="status"');
    expect(emptyHtml).toContain('aria-live="polite"');
  });

  it('LatencyTestBench radiogroup and TabAiSettingsCard visibility button satisfy ARIA & WCAG 2.5.3 contracts', () => {
    const latencyHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(LatencyTestBench, {
          hal: null,
          bufferFrames: 64,
          fineTrimMs: 0,
          isEngineRunning: false,
          isClickVerifying: true,
          clickSamplesMs: [],
          onChangeBufferFrames: () => undefined,
          onChangeFineTrimMs: () => undefined,
          onRunLoopback: async () => ({
            success: true,
            message: 'OK',
            pingsMs: [3.2, 3.1, 3.2],
            medianRttMs: 3.2,
            jitterMs: 0.1,
            halReportedRttMs: 3.1,
            residualTrimMs: 0.1,
          }),
          onToggleClickVerify: () => undefined,
        }),
      ),
    );
    expect(latencyHtml).toContain('role="radiogroup"');
    expect(latencyHtml).toMatch(/role="radio"[^>]*aria-checked="true"[^>]*tabindex="0"/);
    expect(latencyHtml).toMatch(/role="radio"[^>]*aria-checked="false"[^>]*tabindex="-1"/);

    const settingsHtml = renderToStaticMarkup(
      wrapProviders(createElement(TabAiSettingsCard)),
    );
    expect(settingsHtml).toContain('Show<span class="sr-only"> Gemini API key</span>');
    expect(settingsHtml).toMatch(/type="password"[^>]*autocomplete="off"/i);
    expect(settingsHtml).not.toContain('OpenAI API key');
  });

  it('PracticeHeatmap uses roving tabIndex with exactly one tabbable day cell', () => {
    const now = new Date();
    const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const cells: HeatmapDayCell[] = Array.from({ length: 14 }, (_, idx) => {
      const dateMs = todayMs - (13 - idx) * 86_400_000;
      const d = new Date(dateMs);
      const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return {
        dateKey,
        dateMs,
        durationSec: idx === 10 ? 600 : 0,
        runCount: idx === 10 ? 2 : 0,
        level: idx === 10 ? 2 : 0,
        entries: [],
      };
    });

    const html = renderToStaticMarkup(
      createElement(PracticeHeatmap, {
        cells,
        locale: 'en-US',
        title: 'Practice Heatmap',
        subtitle: 'Daily log',
        lessLabel: 'Less',
        moreLabel: 'More',
        inspectDayLabel: 'Inspect Day',
        noPracticeLabel: 'No practice',
        runSingularLabel: 'session',
        runPluralLabel: 'sessions',
        onInspectDay: () => undefined,
      }),
    );

    const cellTabZeroMatches = html.match(/data-date-key="[^"]+"[^>]*tabindex="0"/g) ?? [];
    const cellTabNegMatches = html.match(/data-date-key="[^"]+"[^>]*tabindex="-1"/g) ?? [];
    expect(cellTabZeroMatches).toHaveLength(1);
    expect(cellTabNegMatches).toHaveLength(13);
  });

  it('StudyIconPicker clamps/wraps grid arrow navigation within [0, last] and avoids auto label mismatch', () => {
    expect(resolveStudyIconGridNextIndex('ArrowLeft', 0, 12)).toBe(12);
    expect(resolveStudyIconGridNextIndex('ArrowRight', 12, 12)).toBe(0);
    expect(resolveStudyIconGridNextIndex('ArrowUp', 2, 12)).toBe(0);
    expect(resolveStudyIconGridNextIndex('ArrowDown', 0, 12)).toBe(1);
    expect(resolveStudyIconGridNextIndex('ArrowDown', 10, 12)).toBe(12);
    expect(resolveStudyIconGridNextIndex('Home', 7, 12)).toBe(0);
    expect(resolveStudyIconGridNextIndex('End', 0, 12)).toBe(12);
    expect(resolveStudyIconGridNextIndex('Tab', 3, 12)).toBeNull();

    const study: Study = {
      id: 'st-1',
      title: 'Test Study',
      category: 'rhythm',
      bpm: 90,
      steps: [],
    } as unknown as Study;
    const html = renderToStaticMarkup(
      wrapProviders(
        createElement(StudyIconPicker, {
          study,
          onChange: () => undefined,
        }),
      ),
    );
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).not.toContain('aria-label="Automatic"');
  });

  it('RouteErrorBoundary renders <main> and <h1> standalone and respects includeMainLandmark=false', () => {
    expect(ThrowingChild).toBeDefined();
    const standalone = new RouteErrorBoundary({
      resetKey: '/err',
      children: createElement(Boom),
    });
    standalone.state = { error: new Error('Chunk failed') };
    const standaloneHtml = renderToStaticMarkup(standalone.render());
    expect(standaloneHtml).toContain('<main id="main-content">');
    expect(standaloneHtml).toContain('<h1');
    expect(standaloneHtml).not.toContain('<h2');

    const nested = new RouteErrorBoundary({
      resetKey: '/err',
      includeMainLandmark: false,
      children: createElement(Boom),
    });
    nested.state = { error: new Error('Chunk failed') };
    const nestedHtml = renderToStaticMarkup(nested.render());
    expect(nestedHtml).not.toContain('<main');
    expect(nestedHtml).toContain('<h1');
  });

  it('StemMixer renders <h2> when headingLevel="h2" and <h1> by default', () => {
    const job: TrackJobRecord = {
      id: 'job-1',
      original_filename: 'riff.mp3',
      song_title: 'Master of Puppets',
      artist: 'Metallica',
      mode: 'fast_6stem',
      output_format: 'mp3',
      split_guitar: false,
      status: 'completed',
      progress: 100,
      stage_message: 'Ready',
      duration_seconds: 180,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      error_message: null,
      stems: [],
    };

    const embeddedHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(StemMixer, {
          apiBaseUrl: 'http://127.0.0.1:8765',
          job,
          headingLevel: 'h2',
        }),
      ),
    );
    expect(embeddedHtml).not.toContain('<h1');
    expect(embeddedHtml).toContain('<h2');
    expect(embeddedHtml).toContain('<span>Auto</span><span class="sr-only">-Balance song and guitar</span>');

    const standaloneHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(StemMixer, {
          apiBaseUrl: 'http://127.0.0.1:8765',
          job,
        }),
      ),
    );
    expect(standaloneHtml).toContain('<h1');
  });

  it('UploadTabModal, TrackJobProgress, TabToolsPopover, and TrackStrip expose valid accessible names', () => {
    const uploadHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(UploadTabModal, {
          open: true,
          defaultFolderId: null,
          folders: [],
          onClose: () => undefined,
          onImported: () => undefined,
        }),
      ),
    );
    expect(uploadHtml).toMatch(/<input[^>]*type="file"[^>]*hidden=""/);
    expect(uploadHtml).toMatch(/<input[^>]*type="file"[^>]*aria-label="Import Tab"/);

    const activeJob: TrackJobRecord = {
      id: 'job-2',
      original_filename: 'song.wav',
      mode: 'fast_6stem',
      output_format: 'mp3',
      split_guitar: false,
      status: 'separating_instruments',
      progress: 42,
      stage_message: 'Separating stems…',
      duration_seconds: 120,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      error_message: null,
      stems: [],
    };
    const progressHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(TrackJobProgress, {
          apiBaseUrl: 'http://127.0.0.1:8765',
          job: activeJob,
          onReset: () => undefined,
        }),
      ),
    );
    expect(progressHtml).not.toMatch(/<label[^>]*role="status"/);
    expect(progressHtml).toMatch(/<span role="status" aria-live="polite">Separating stems…<\/span>/);
    expect(progressHtml).toContain('<progress');

    const doc = createBlankTabDocument('Test');
    const toolsHtml = renderToStaticMarkup(
      createElement(TabToolsPopover, {
        activeBar: doc.bars[0] ?? null,
        activeColumn: doc.bars[0]?.columns[0] ?? null,
        capo: 0,
        autoLetRing: false,
        canPasteEffects: false,
        onPatchBarMeta: () => undefined,
        onChangeCapo: () => undefined,
        onToggleAutoLetRing: () => undefined,
        onAutoDetectChord: () => undefined,
        onSetChordName: () => undefined,
        onSetAnnotation: () => undefined,
        onSetLyric: () => undefined,
        onBarArranger: () => undefined,
        onCompleteReduceBars: () => undefined,
        onTrimOverlaps: () => undefined,
        onAutoFixArticulations: () => undefined,
        onScaleDurations: () => undefined,
        onRippleInsertBeat: () => undefined,
        onRippleDeleteBeat: () => undefined,
        onPasteEffectsOnly: () => undefined,
        onTranspose: () => undefined,
      }),
    );
    expect(toolsHtml).toContain('aria-haspopup="dialog"');
    expect(toolsHtml).toContain('aria-expanded="false"');
    expect(toolsHtml).toContain('aria-label="Chord symbol"');
    expect(toolsHtml).toContain('aria-label="Beat annotation"');
    expect(toolsHtml).toContain('aria-label="Lyric syllable"');

    const stripHtml = renderToStaticMarkup(
      createElement(TrackStrip, {
        tracks: [
          {
            id: 't1',
            name: 'Lead Guitar',
            role: 'lead',
            tuning: doc.tuning,
            capo: 0,
            bars: doc.bars,
          },
          {
            id: 't2',
            name: 'Bass',
            role: 'bass',
            tuning: doc.tuning,
            capo: 0,
            bars: doc.bars,
          },
        ],
        activeTrackId: 't1',
        onSelectTrack: () => undefined,
        onAddTrack: () => undefined,
        onRenameTrack: () => undefined,
        onToggleMute: () => undefined,
        onToggleSolo: () => undefined,
        onDeleteTrack: () => undefined,
      }),
    );
    expect(stripHtml).toContain('aria-label="M · Mute Lead Guitar"');
    expect(stripHtml).toContain('aria-label="S · Solo Lead Guitar"');
    expect(stripHtml).toContain('aria-pressed="true"');
  });

  it('Popovers expose dialog/menu roles, aria-expanded, and omit conflicting aria-pressed on SpeedRampControl', () => {
    const exportHtml = renderToStaticMarkup(
      createElement(TabExportMenu, {
        onExportPdf: () => undefined,
        onExportMusicXml: () => undefined,
        onCopyAscii: () => undefined,
      }),
    );
    expect(exportHtml).toContain('aria-haspopup="menu"');
    expect(exportHtml).toContain('aria-expanded="false"');
    expect(exportHtml).toContain('role="menu"');
    expect(exportHtml).toContain('role="menuitem"');

    const effectsHtml = renderToStaticMarkup(
      createElement(TabEffectsPopover, {
        activeNote: null,
        activeColumn: null,
        activeDuration: '1/8',
        onToggleHarmonic: () => undefined,
        onToggleFlag: () => undefined,
        onSetSlideKind: () => undefined,
        onSetVibratoKind: () => undefined,
        onSetWhammy: () => undefined,
        onSetDynamic: () => undefined,
        onSetPickStroke: () => undefined,
        onSetBrush: () => undefined,
        onSetTremoloPick: () => undefined,
        onToggleTrill: () => undefined,
        onSetFade: () => undefined,
        onSetFinger: () => undefined,
        onSetHairpin: () => undefined,
        onToggleDoubleDotted: () => undefined,
        onSetTuplet: () => undefined,
        onSelectDuration: () => undefined,
      }),
    );
    expect(effectsHtml).toContain('aria-haspopup="dialog"');
    expect(effectsHtml).toContain('aria-expanded="false"');
    expect(effectsHtml).toContain('popover="auto"');

    const validationHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(TabValidationPopover, {
          report: { issues: [], errorCount: 0, warningCount: 0, fixableCount: 0, byBar: new Map() },
          openSignal: 0,
          onJumpToIssue: () => undefined,
          onFixIssue: () => undefined,
          onFixAllSafe: () => undefined,
        }),
      ),
    );
    expect(validationHtml).toContain('aria-haspopup="dialog"');
    expect(validationHtml).toContain('aria-expanded="false"');

    const tuningHtml = renderToStaticMarkup(
      createElement(TabTuningControl, {
        value: DEFAULT_GUITAR_TUNING_CONFIG,
        onChange: () => undefined,
      }),
    );
    expect(tuningHtml).toContain('aria-haspopup="dialog"');
    expect(tuningHtml).toContain('aria-expanded="false"');

    const rampConfig = { ...createDefaultBpmRampConfig(100, GALLOP_BPM_RAMP_BOUNDS), enabled: true };
    const rampHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(SpeedRampControl, {
          config: rampConfig,
          state: createInitialSpeedRampState(rampConfig, GALLOP_BPM_RAMP_BOUNDS),
          bounds: GALLOP_BPM_RAMP_BOUNDS,
          passNoun: 'bars',
          onChangeConfig: () => undefined,
          onResetRamp: () => undefined,
        }),
      ),
    );
    expect(rampHtml).toContain('aria-haspopup="dialog"');
    expect(rampHtml).toContain('aria-expanded="false"');
    // Trigger button must NOT carry aria-pressed while opening a dialog
    expect(rampHtml).not.toMatch(/popovertarget="[^"]*"[^>]*aria-pressed/);

    const actionsHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(ExerciseActions, {
          definition: {
            id: 'custom-test',
            title: 'Test Drill',
            cues: 'Stay locked to the grid.',
            trainer: 'gallop-sync',
            settings: { patternId: 'gallop' },
          },
          hidden: false,
          onToggleVisibility: () => undefined,
        }),
      ),
    );
    expect(actionsHtml).toContain('aria-haspopup="dialog"');
    expect(actionsHtml).toContain('aria-expanded="false"');
    expect(actionsHtml).toContain('popover="auto"');
  });

  it('renderOAuthCompleteView builds <main> and <h1> landmarks, and landing mocks hide all icons & avoid <h3>', () => {
    const created: Array<{ tag: string; text: string; children: unknown[]; style: Record<string, string> }> = [];
    const makeNode = (tag: string) => {
      const node = {
        tag,
        textContent: '',
        children: [] as unknown[],
        style: {} as Record<string, string>,
        append(...args: unknown[]) {
          this.children.push(...args);
        },
      };
      created.push(node as unknown as (typeof created)[number]);
      return node;
    };
    let replacedWith: unknown[] = [];
    const rootEl = {
      ownerDocument: { createElement: makeNode },
      replaceChildren: (...args: unknown[]) => {
        replacedWith = args;
      },
    } as unknown as HTMLElement;

    renderOAuthCompleteView(rootEl);
    expect(replacedWith).toHaveLength(1);
    const mainNode = created.find((n) => n.tag === 'main');
    const h1Node = created.find((n) => n.tag === 'h1');
    expect(mainNode).toBeDefined();
    expect(h1Node).toBeDefined();
    expect(mainNode?.children).toHaveLength(2);

    // Every .material-symbols-outlined span in landing Rig & Tabs mocks must carry aria-hidden="true"
    for (const src of [landingRigFacadeSource, landingTabsMockSource]) {
      for (const m of src.matchAll(/<span[^>]*material-symbols-outlined[^>]*>/g)) {
        expect(m[0]).toContain('aria-hidden="true"');
      }
    }
    expect(landingRigFacadeSource).not.toContain('<h3');
    expect(landingScaleExplorerMockSource).not.toContain('<h3');
  });
});
