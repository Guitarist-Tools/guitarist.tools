import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LOCALE, SUPPORTED_LANGUAGES, type LocaleCode } from './catalog';
import { loadLocaleDictionary, translateFromDict, type InterpolationVars } from './loader';
import type { I18nContextValue } from './useI18n';
import type { TranslationKey } from './locales/en';

function makeI18nValue(
  locale: LocaleCode,
  dict: Readonly<Record<TranslationKey, string>>,
): I18nContextValue {
  return {
    locale,
    isLoadingLocale: false,
    setLocale: () => {},
    t: (key: TranslationKey, vars?: InterpolationVars) => translateFromDict(dict, key, vars),
  };
}

describe('TabCommandPalette platform shortcuts & localization', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('displays Ctrl+E on Windows/Linux (!isMacKeyboard) and localized German copy', async () => {
    vi.stubGlobal('navigator', {
      platform: 'Win32',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    });
    vi.resetModules();
    const { I18nContext } = await import('./useI18n');
    const { TabCommandPalette } = await import('../components/tabBuilder/TabCommandPalette');
    const deDict = await loadLocaleDictionary('de');

    const html = renderToStaticMarkup(
      createElement(
        I18nContext.Provider,
        { value: makeI18nValue('de', deDict) },
        createElement(TabCommandPalette, {
          open: true,
          commands: [],
          onClose: () => {},
        }),
      ),
    );

    expect(html).toContain('Ctrl+E');
    expect(html).not.toContain('⌘E');
    expect(html).toContain(deDict['tabPalette.title'].replace('{shortcut}', 'Ctrl+E'));
    expect(html).toContain(deDict['tabPalette.placeholder']);
    expect(html).toContain(deDict['tabPalette.empty'].replace('{query}', ''));
  });

  it('displays ⌘E on macOS (isMacKeyboard) and localized Japanese copy', async () => {
    vi.stubGlobal('navigator', {
      platform: 'MacIntel',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    });
    vi.resetModules();
    const { I18nContext } = await import('./useI18n');
    const { TabCommandPalette } = await import('../components/tabBuilder/TabCommandPalette');
    const jaDict = await loadLocaleDictionary('ja');

    const html = renderToStaticMarkup(
      createElement(
        I18nContext.Provider,
        { value: makeI18nValue('ja', jaDict) },
        createElement(TabCommandPalette, {
          open: true,
          commands: [],
          onClose: () => {},
        }),
      ),
    );

    expect(html).toContain('⌘E');
    expect(html).toContain(jaDict['tabPalette.title'].replace('{shortcut}', '⌘E'));
    expect(html).toContain(jaDict['tabPalette.placeholder']);
  });
});

describe('renderLocalizedOAuthCompleteView localization', () => {
  it('renders localized completion and error copy in de and ja', async () => {
    const { renderLocalizedOAuthCompleteView } = await import('../utils/oauthCallbackView');
    const deDict = await loadLocaleDictionary('de');
    const jaDict = await loadLocaleDictionary('ja');

    const createFakeRoot = () => {
      let renderedNodes: Array<{ tag: string; children: Array<{ tag: string; text: string }> }> = [];
      const docEl = { lang: DEFAULT_LOCALE };
      const createElementMock = (tag: string) => {
        const node = {
          tag,
          style: {} as Record<string, string>,
          textContent: '',
          children: [] as Array<{ tag: string; text: string }>,
          append(...items: Array<{ tag: string; textContent: string }>) {
            for (const item of items) {
              node.children.push({ tag: item.tag, text: item.textContent });
            }
          },
        };
        return node;
      };
      const rootEl = {
        ownerDocument: {
          documentElement: docEl,
          createElement: createElementMock,
        },
        replaceChildren(...nodes: typeof renderedNodes) {
          renderedNodes = nodes;
        },
      } as unknown as HTMLElement;

      return {
        rootEl,
        docEl,
        getTexts: () => renderedNodes.flatMap((n) => n.children.map((c) => c.text)),
      };
    };

    const deFake = createFakeRoot();
    await renderLocalizedOAuthCompleteView(deFake.rootEl, { locale: 'de' });
    expect(deFake.docEl.lang).toBe('de');
    expect(deFake.getTexts()).toEqual([deDict['oauth.title'], deDict['oauth.complete']]);

    const jaFake = createFakeRoot();
    await renderLocalizedOAuthCompleteView(jaFake.rootEl, {
      locale: 'ja',
      error: 'access_denied',
    });
    expect(jaFake.docEl.lang).toBe('ja');
    expect(jaFake.getTexts()).toEqual([
      jaDict['oauth.title'],
      jaDict['oauth.error'].replace('{error}', 'access_denied'),
    ]);
  });
});

describe('NavigationGuardProvider localization', () => {
  afterEach(() => {
    vi.doUnmock('react');
    vi.doUnmock('react-router-dom');
    vi.resetModules();
  });

  it('renders localized Keep Editing, Discard Changes, and Save & Leave buttons in de and ja', async () => {
    for (const locale of ['de', 'ja'] as const) {
      const dict = await loadLocaleDictionary(locale);
      const slots: unknown[] = [];
      let slotIdx = 0;

      vi.resetModules();
      vi.doMock('react-router-dom', () => ({
        useLocation: () => ({ pathname: '/tabs', search: '', hash: '' }),
        useNavigate: () => () => {},
      }));
      vi.doMock('react', async () => {
        const actual = await vi.importActual<typeof import('react')>('react');
        return {
          ...actual,
          useState: <T,>(init: T | (() => T)) => {
            const idx = slotIdx++;
            if (!(idx in slots)) {
              slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
            }
            const setState = (next: T | ((prev: T) => T)) => {
              slots[idx] = typeof next === 'function' ? (next as (prev: T) => T)(slots[idx] as T) : next;
            };
            return [slots[idx] as T, setState] as const;
          },
          useRef: <T,>(init: T) => {
            const idx = slotIdx++;
            if (!(idx in slots)) slots[idx] = { current: init };
            return slots[idx] as { current: T };
          },
          useMemo: <T,>(fn: () => T) => fn(),
          useCallback: <T,>(fn: T) => fn,
          useEffect: () => {},
          useLayoutEffect: () => {},
          useId: () => ':guard-test:',
          useContext: (ctx: { _currentValue?: unknown }) => {
            if (ctx && 'Provider' in ctx) return makeI18nValue(locale, dict);
            return undefined;
          },
        };
      });

      const { NavigationGuardProvider } = await import('../state/navigationGuard');
      const guardTree = NavigationGuardProvider({ children: null });
      const ctxVal = (guardTree as unknown as {
        props: {
          value: {
            setGuard: (g: { isDirty: boolean; title: string; message: string; onSave: () => boolean; onDiscard: () => void }) => void;
            guardAction: (fn: () => void) => void;
          };
        };
      }).props.value;

      ctxVal.setGuard({
        isDirty: true,
        title: dict['guard.title'],
        message: dict['guard.message'],
        onSave: () => true,
        onDiscard: () => {},
      });
      ctxVal.guardAction(() => {});

      slotIdx = 0;
      const openTree = NavigationGuardProvider({ children: null }) as unknown as {
        props: { children: unknown[] };
      };
      const modalElement = openTree.props.children[1] as {
        props: { open: boolean; title: string; footer: { props: { children: Array<{ props: { children: string } }> } }; children: { props: { children: string } } };
      };

      expect(modalElement.props.open).toBe(true);
      expect(modalElement.props.title).toBe(dict['guard.title']);
      expect(modalElement.props.children.props.children).toBe(dict['guard.message']);
      const footerLabels = modalElement.props.footer.props.children.map((btn) => btn.props.children);
      expect(footerLabels).toEqual([
        dict['guard.keepEditing'],
        dict['guard.discardChanges'],
        dict['guard.saveAndLeave'],
      ]);
    }
  });
});

describe('MobileTabToolbarPanels WCAG 2.5.3 localized accessible names', () => {
  it('renders localized Dotted, Triplet, Shortcuts, and Jump-to-section names in German without English aria-label mismatches', async () => {
    const dict = await loadLocaleDictionary('de');
    const { I18nContext } = await import('./useI18n');
    const { MobileTabEditPanel, MobileTabPlaybackPanel, MobileTabToolsPanel } = await import(
      '../components/tabBuilder/MobileTabToolbarPanels'
    );
    const noop = () => {};
    const baseProps = {
      isPlaying: false,
      loopEnabled: false,
      loopRangeLabel: null,
      bpm: 120,
      isBarTempoOverride: false,
      playbackSpeed: 1,
      volume: 1,
      speedRampConfig: {
        enabled: false,
        startValue: 70,
        targetValue: 100,
        stepValue: 5,
        passesPerStep: 2,
        minAccuracyPct: 0,
      },
      speedRampState: { currentValue: 70, passCount: 0, completed: false },
      speedRampLabel: null,
      masterVolume: 1,
      metronome: { enabled: false, sound: 'click' as const, volume: 0.7, countInBars: 0, accentBeat1: true },
      onChangeSpeedRatio: noop,
      onChangeVolume: noop,
      onResetSpeedRamp: noop,
      countInStatus: null,
      timeSignature: '4/4',
      timeSignatureScope: 'Takt 1',
      sections: [{ barIndex: 0, barNumber: 1, label: 'Intro' }],
      activeBarIdx: 0,
      activeDuration: 8 as const,
      activeNote: null,
      selection: null,
      selectionSummary: null,
      canUndo: false,
      canRedo: false,
      autoAdvance: true,
      guitarInputEnabled: false,
      guitarInputNoteLabel: null,
      matchEnabled: false,
      matchNoteLabel: null,
      onPlayPause: noop,
      onStop: noop,
      onToggleLoop: noop,
      onChangeBpm: noop,
      onChangeSpeed: noop,
      onChangeSpeedRamp: noop,
      onChangeMetronome: noop,
      onChangeTimeSig: noop,
      onJumpToSection: noop,
      onOpenPedalboard: noop,
      onToggleMatch: noop,
      onSetDuration: noop,
      onToggleDotted: noop,
      onToggleTriplet: noop,
      onToggleTie: noop,
      onInsertRest: noop,
      onToggleTechnique: noop,
      onToggleDeadNote: noop,
      onToggleGhostNote: noop,
      onToggleLetRing: noop,
      onToggleAccent: noop,
      onToggleAutoAdvance: noop,
      onToggleGuitarInput: noop,
      onUndo: noop,
      onRedo: noop,
      onOpenShortcuts: noop,
      onOpenCommandPalette: noop,
      onSetFret: noop,
      onDeleteNote: noop,
      onMoveCursor: noop,
      onAddBar: noop,
      effectsSlot: null,
      toolsSlot: null,
      validationSlot: null,
      onClose: noop,
    };

    const editHtml = renderToStaticMarkup(
      createElement(
        I18nContext.Provider,
        { value: makeI18nValue('de', dict) },
        createElement(MobileTabEditPanel, baseProps as unknown as Parameters<typeof MobileTabEditPanel>[0]),
      ),
    );
    expect(editHtml).toContain(dict['tabStrip.dottedBtn']);
    expect(editHtml).toContain(dict['tabStrip.tripletBtn']);
    expect(editHtml).not.toContain('aria-label="· Dotted note"');
    expect(editHtml).not.toContain('aria-label="3 Triplet feel"');
    expect(editHtml).toContain(`aria-label="(n) ${dict['ui.ghost']}"`);
    expect(editHtml).toContain(`aria-label="L.R. ${dict['ui.letRing']}"`);

    const toolsHtml = renderToStaticMarkup(
      createElement(
        I18nContext.Provider,
        { value: makeI18nValue('de', dict) },
        createElement(MobileTabToolsPanel, baseProps as unknown as Parameters<typeof MobileTabToolsPanel>[0]),
      ),
    );
    expect(toolsHtml).toContain(dict['tabStrip.shortcutsBtn']);
    expect(toolsHtml).not.toContain('aria-label="Shortcuts — Guitar Pro keyboard shortcuts"');

    const { PracticeContext } = await import('../state/practiceContext');
    const mockPractice = {
      data: {
        savedRigs: [],
        activeRigId: null,
        pedalboard: { pedals: [], nam: { enabled: false } },
      },
      selectSavedRig: noop,
    };
    const playbackHtml = renderToStaticMarkup(
      createElement(
        PracticeContext.Provider,
        { value: mockPractice as never },
        createElement(
          I18nContext.Provider,
          { value: makeI18nValue('de', dict) },
          createElement(MobileTabPlaybackPanel, {
            ...(baseProps as unknown as Parameters<typeof MobileTabEditPanel>[0]),
            activeBar: { index: 0 } as Parameters<typeof MobileTabEditPanel>[0]['activeBar'],
            speedPct: 100,
            speedSliderId: 'speed',
          }),
        ),
      ),
    );
    expect(playbackHtml).toContain(`aria-label="${dict['tabs.measureTimeSignature']}"`);
    expect(playbackHtml).not.toContain('aria-label="Measure time signature"');
    expect(playbackHtml).toContain(`aria-label="${dict['tabStrip.jumpSectionAria']}"`);
    expect(playbackHtml).toContain(`aria-label="${dict['tabStrip.prevSectionAria']}"`);
    expect(playbackHtml).toContain(`aria-label="${dict['tabStrip.nextSectionAria']}"`);
    expect(playbackHtml).not.toContain('aria-label="Jump to section"');

    // WCAG 2.5.3 Label-in-Name: mobile "+ Exercise" short label must be a case-insensitive
    // substring of its accessible name (tabs.createExercise) across all 11 locales.
    for (const meta of SUPPORTED_LANGUAGES) {
      const localeDict = await loadLocaleDictionary(meta.code);
      const accessibleName = localeDict['tabs.createExercise'].toLocaleLowerCase(meta.code);
      const visibleShort = localeDict['tabs.exerciseShort'].toLocaleLowerCase(meta.code);
      expect(
        accessibleName,
        `[${meta.code}] tabs.createExercise should contain tabs.exerciseShort`,
      ).toContain(visibleShort);
    }
  });
});

function decodeHtml(html: string): string {
  return html.replaceAll('&amp;', '&').replaceAll('&#x27;', "'").replaceAll('&quot;', '"');
}

describe('Batch 5 11-locale component parity (AUD-031, AUD-032, AUD-033)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('localizes ShortcutHelpDialog editor shortcuts in German and Japanese', async () => {
    const { I18nContext } = await import('./useI18n');
    const { default: ShortcutHelpDialog } = await import('../components/layout/ShortcutHelpDialog');

    for (const locale of ['de', 'ja'] as const) {
      const dict = await loadLocaleDictionary(locale);
      const html = decodeHtml(
        renderToStaticMarkup(
          createElement(
            I18nContext.Provider,
            { value: makeI18nValue(locale, dict) },
            createElement(ShortcutHelpDialog, {
              scopes: ['editor'],
              onClose: () => {},
            }),
          ),
        ),
      );

      expect(html).toContain(dict['tabShortcuts.group.nav']);
      expect(html).toContain(dict['tabShortcuts.group.entry']);
      expect(html).toContain(dict['tabShortcuts.group.articulations']);
      expect(html).toContain(dict['tabShortcuts.tools.save']);
      expect(html).not.toContain('Navigation & Selection');
      expect(html).not.toContain('Note Entry & Rhythm');
    }
  });

  it('localizes TabPlayer transport, Tempo & Speed, and Guitar Rig controls in German', async () => {
    const dict = await loadLocaleDictionary('de');
    const { MemoryRouter } = await import('react-router-dom');
    const { I18nContext } = await import('./useI18n');
    const { PracticeContext } = await import('../state/practiceContext');
    const { createInitialPracticeData } = await import('../state/storage');
    const { TabPlayer } = await import('../components/tabs/TabPlayer');

    const noop = () => {};
    const data = createInitialPracticeData();
    const mockPractice = {
      data,
      setPedalboard: noop,
      setCountInEnabled: noop,
      updateTrackStudioPrefs: noop,
      updateExercisePrefs: noop,
      selectSavedRig: noop,
      selectRigPreset: noop,
      saveRigPreset: noop,
    };

    const sampleTrack = {
      id: 't1',
      name: 'Lead',
      role: 'lead' as const,
      bpm: 120,
      rawAscii: '',
      bars: [
        {
          index: 0,
          stepsPerBar: 8,
          beats: 4,
          beatType: 4 as const,
          columns: [
            {
              id: 'c0',
              barIndex: 0,
              stepInBar: 0,
              notes: [{ stringIndex: 0, fret: 5, midiNote: 69, durationSteps: 2 }],
            },
          ],
        },
      ],
    };

    const html = decodeHtml(
      renderToStaticMarkup(
        createElement(
          MemoryRouter,
          null,
          createElement(
            PracticeContext.Provider,
            { value: mockPractice as never },
            createElement(
              I18nContext.Provider,
              { value: makeI18nValue('de', dict) },
              createElement(TabPlayer, {
                track: sampleTrack,
                onUpdateTrack: noop,
              }),
            ),
          ),
        ),
      ),
    );

    expect(html).toContain(dict['tabPlayer.tempoAndSpeed']);
    expect(html).toContain(dict['tabPlayer.rigAndVolume']);
    expect(html).toContain(dict['tabPlayer.editTabBtn']);
    expect(html).toContain(dict['ui.exportPdf']);
    expect(html).not.toContain('>Tempo & Speed<');
    expect(html).not.toContain('>Guitar Rig & Volume<');
  });

  it('localizes PedalboardModal and RigBoardView (Bass vs Guitar signal flow) in German', async () => {
    const dict = await loadLocaleDictionary('de');
    const { MemoryRouter } = await import('react-router-dom');
    const { I18nContext } = await import('./useI18n');
    const { PracticeContext } = await import('../state/practiceContext');
    const { createInitialPracticeData } = await import('../state/storage');
    const { createDefaultPedalboardForInstrument } = await import('../domain/pedalboard');
    const { PedalboardModal } = await import('../components/tabs/PedalboardModal');
    const { RigBoardView } = await import('../components/rig/RigBoardView');

    const noop = () => {};
    const baseData = createInitialPracticeData();
    const guitarBoard = createDefaultPedalboardForInstrument('guitar');
    const bassBoard = createDefaultPedalboardForInstrument('bass');

    const mockPractice = {
      data: baseData,
      selectRigPreset: noop,
      saveRigPreset: noop,
    };

    const modalHtml = decodeHtml(
      renderToStaticMarkup(
        createElement(
          MemoryRouter,
          null,
          createElement(
            PracticeContext.Provider,
            { value: mockPractice as never },
            createElement(
              I18nContext.Provider,
              { value: makeI18nValue('de', dict) },
              createElement(PedalboardModal, {
                open: true,
                board: guitarBoard,
                namStatus: { state: 'ready' },
                onChange: noop,
                onAuditionClean: noop,
                onAuditionRiff: noop,
                onClose: noop,
              }),
            ),
          ),
        ),
      ),
    );

    expect(modalHtml).toContain(dict['pedalboard.modalTitle']);
    expect(modalHtml).toContain(dict['pedalboard.openFullBuilder']);
    expect(modalHtml).toContain(dict['pedalboard.savePreset']);
    expect(modalHtml).toContain(dict['rig.bottomRailFlowGuitar']);
    expect(modalHtml).not.toContain('GUITAR IN');
    expect(modalHtml).not.toContain('Open Full Rig Builder');

    const bassHtml = renderToStaticMarkup(
      createElement(
        PracticeContext.Provider,
        {
          value: {
            ...mockPractice,
            data: {
              ...baseData,
              workspaceMode: { instrument: 'bass', experience: 'classic' },
            },
          } as never,
        },
        createElement(
          I18nContext.Provider,
          { value: makeI18nValue('de', dict) },
          createElement(RigBoardView, {
            board: bassBoard,
            namStatus: { state: 'ready' },
            onChangeBoard: noop,
          }),
        ),
      ),
    );

    expect(bassHtml).toContain(dict['rig.bottomRailFlowBass']);
    expect(bassHtml).not.toContain(dict['rig.bottomRailFlowGuitar']);
  });

  it('localizes NamAmpPanel with TONE3000 copy on native mobile and local upload copy on mobile web', async () => {
    const dict = await loadLocaleDictionary('de');
    const { createDefaultPedalboard } = await import('../domain/pedalboard');
    const board = createDefaultPedalboard();
    const noop = () => {};

    // 1. Mobile Web (no __TAURI_INTERNALS__): TONE3000 direct downloads disabled -> shows local/sync hint
    vi.stubGlobal('navigator', {
      platform: 'iPhone',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
    });
    vi.resetModules();

    const { I18nContext } = await import('./useI18n');
    const { NamAmpPanel } = await import('../components/tabs/NamAmpPanel');

    const mobileWebHtml = decodeHtml(
      renderToStaticMarkup(
        createElement(
          I18nContext.Provider,
          { value: makeI18nValue('de', dict) },
          createElement(NamAmpPanel, {
            board,
            engineStatus: { state: 'ready' },
            onChangeBoard: noop,
          }),
        ),
      ),
    );

    expect(mobileWebHtml).toContain(dict['nam.hintEngine']);
    expect(mobileWebHtml).toContain(dict['ui.syncRigs']);
    expect(mobileWebHtml).toContain(dict['nam.loadCustomBtn']);
    expect(mobileWebHtml).toContain(dict['nam.cabSectionTitle']);
    expect(mobileWebHtml).not.toContain('Use ');

    // 2. Native Mobile Tauri app: TONE3000 is enabled -> shows TONE3000 hint copy
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    vi.resetModules();
    const { I18nContext: NativeI18nContext } = await import('./useI18n');
    const { NamAmpPanel: NativeNamAmpPanel } = await import('../components/tabs/NamAmpPanel');

    const mobileNativeHtml = decodeHtml(
      renderToStaticMarkup(
        createElement(
          NativeI18nContext.Provider,
          { value: makeI18nValue('de', dict) },
          createElement(NativeNamAmpPanel, {
            board,
            engineStatus: { state: 'ready' },
            onChangeBoard: noop,
          }),
        ),
      ),
    );

    expect(mobileNativeHtml).toContain(dict['nam.hintEngine']);
    expect(mobileNativeHtml).toContain(dict['nam.hintDesktopPrefix']);
    expect(mobileNativeHtml).toContain('TONE3000');
  });

  it('localizes ScaleHeatmapStats, LegatoTabSheet, and MobileWaveformBar in German and Japanese', async () => {
    const { I18nContext } = await import('./useI18n');
    const { ScaleHeatmapStats } = await import('../components/fretboard/ScaleHeatmapStats');
    const { LegatoTabSheet } = await import('../components/legato/LegatoTabSheet');
    const { MobileWaveformBar } = await import('../components/tracks/MobileWaveformBar');

    const snapshot = {
      totalPlayed: 12,
      inScaleCount: 10,
      outsideScaleCount: 2,
      inScaleAccuracyPct: 83,
      scaleDegreesHit: 5,
      scaleDegreesTotal: 7,
      countsByMidi: { 60: 6, 61: 2 },
      countsByPitchClass: { 0: 6, 1: 2 },
      maxMidiCount: 6,
      maxPitchClassCount: 6,
      pitchClassStats: [
        {
          pitchClass: 0,
          noteName: 'C',
          interval: 'R',
          count: 6,
          percent: 50,
          inScale: true,
          isRoot: true,
          heatLevel: 3 as const,
        },
        {
          pitchClass: 1,
          noteName: 'C#',
          interval: 'b2',
          count: 2,
          percent: 17,
          inScale: false,
          isRoot: false,
          heatLevel: 1 as const,
        },
      ],
    };

    const legatoSteps = [
      {
        index: 0,
        stringIndex: 0,
        stringLabel: 'e',
        fret: 5,
        midiNote: 69,
        noteName: 'A4',
        articulation: 'pick' as const,
        finger: 1 as const,
      },
      {
        index: 1,
        stringIndex: 0,
        stringLabel: 'e',
        fret: 7,
        midiNote: 71,
        noteName: 'B4',
        articulation: 'h' as const,
        finger: 3 as const,
      },
    ];

    for (const locale of ['de', 'ja'] as const) {
      const dict = await loadLocaleDictionary(locale);

      const heatmapHtml = renderToStaticMarkup(
        createElement(
          I18nContext.Provider,
          { value: makeI18nValue(locale, dict) },
          createElement(ScaleHeatmapStats, { snapshot, onReset: () => {} }),
        ),
      );
      expect(heatmapHtml).toContain(dict['heatmap.notesPlayed']);
      expect(heatmapHtml).toContain(dict['heatmap.scaleCoverage']);
      expect(heatmapHtml).toContain(dict['heatmap.resetHeatmap']);
      expect(heatmapHtml).toContain(dict['heatmap.outTag']);
      expect(heatmapHtml).not.toContain('Reset Heatmap');

      const legatoHtml = renderToStaticMarkup(
        createElement(
          I18nContext.Provider,
          { value: makeI18nValue(locale, dict) },
          createElement(LegatoTabSheet, {
            steps: legatoSteps,
            cursor: 0,
            repickedIndices: new Set<number>(),
          }),
        ),
      );
      expect(legatoHtml).toContain(dict['legato.legendPickOnce']);
      expect(legatoHtml).toContain(dict['legato.legendFinger']);
      expect(legatoHtml).toContain(`aria-label="${dict['legato.legendAria']}"`);
      expect(legatoHtml).not.toContain('Pick once');

      const waveHtml = renderToStaticMarkup(
        createElement(
          I18nContext.Provider,
          { value: makeI18nValue(locale, dict) },
          createElement(MobileWaveformBar, {
            peaks: new Float32Array([0.2, 0.8, 0.5]),
            currentTime: 15,
            duration: 120,
            getCurrentTime: () => 15,
            subscribeTime: () => () => {},
            loopEnabled: true,
            loopRange: { startTime: 10, endTime: 40 },
            onSeek: () => {},
            onChangeLoopRange: () => {},
          }),
        ),
      );
      expect(waveHtml).toContain(`aria-label="${dict['songs.songTimelineAria']}"`);
      expect(waveHtml).toContain(`aria-label="${dict['songs.loopStartAAria']}"`);
      expect(waveHtml).toContain(`aria-label="${dict['songs.loopEndBAria']}"`);
      expect(waveHtml).not.toContain('aria-label="Song timeline"');
    }
  });

  it('preserves WCAG 2.5.3 Label-in-Name on StemMixer visible-text transport & Tabs buttons across de, fr, ja, and ru', async () => {
    const job = {
      id: 'job-wcag-1',
      original_filename: 'riff.mp3',
      song_title: 'Neon Riff',
      artist: 'Studio Trio',
      mode: 'fast_6stem' as const,
      output_format: 'mp3' as const,
      split_guitar: false,
      status: 'completed' as const,
      progress: 100,
      stage_message: 'Ready',
      duration_seconds: 180,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      error_message: null,
      stems: [],
    };

    const assertVisibleButtonHasNoOverridingAriaLabel = (
      html: string,
      visibleLabel: string,
      expectedTitle: string,
    ) => {
      const btnRegex = /<button\b([^>]*)>([\s\S]*?)<\/button>/g;
      const stripIconsAndTags = (inner: string) =>
        inner
          .replace(/<span[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, '')
          .replace(/<[^>]+>/g, '')
          .trim();

      const matches: Array<{ attrs: string; text: string }> = [];
      let m: RegExpExecArray | null;
      while ((m = btnRegex.exec(html)) !== null) {
        const text = stripIconsAndTags(m[2] ?? '');
        if (text === visibleLabel) {
          matches.push({ attrs: m[1] ?? '', text });
        }
      }
      expect(matches.length, `expected button with visible text "${visibleLabel}"`).toBeGreaterThan(0);
      const target = matches.find((entry) => entry.attrs.includes(`title="${expectedTitle}"`));
      expect(target, `expected "${visibleLabel}" button to carry title="${expectedTitle}"`).toBeDefined();
      expect(target!.attrs).not.toContain('aria-label=');
    };

    try {
      for (const isPhone of [false, true]) {
        vi.resetModules();
        vi.doMock('../hooks/useIsPhone', () => ({
          useIsPhone: () => isPhone,
          useIsPhoneLandscape: () => false,
        }));

        const { MemoryRouter } = await import('react-router-dom');
        const { I18nContext } = await import('./useI18n');
        const { PracticeContext } = await import('../state/practiceContext');
        const { createInitialPracticeData } = await import('../state/storage');
        const { StemMixer } = await import('../components/tracks/StemMixer');
        const noop = () => undefined;
        const practiceValue = {
          data: createInitialPracticeData(),
          setWorkspaceInstrument: noop,
          setPracticeProfile: noop,
          selectRigPreset: noop,
          saveRigPreset: noop,
          deleteRigPreset: noop,
          updateTrackStudioPrefs: noop,
          setCountInEnabled: noop,
        };

        for (const locale of ['de', 'fr', 'ja', 'ru'] as const) {
          const dict = await loadLocaleDictionary(locale);
          const html = decodeHtml(
            renderToStaticMarkup(
              createElement(
                MemoryRouter,
                null,
                createElement(
                  PracticeContext.Provider,
                  { value: practiceValue as never },
                  createElement(
                    I18nContext.Provider,
                    { value: makeI18nValue(locale, dict) },
                    createElement(StemMixer, {
                      apiBaseUrl: 'http://127.0.0.1:8765',
                      job,
                    }),
                  ),
                ),
              ),
            ),
          );

          // Visible-text Play button uses title (not overriding aria-label) on both desktop and mobile
          assertVisibleButtonHasNoOverridingAriaLabel(
            html,
            dict['common.play'],
            dict['songs.playAllStemsAria'],
          );

          if (!isPhone) {
            // Desktop visible-text Stop button preserves Label-in-Name
            assertVisibleButtonHasNoOverridingAriaLabel(
              html,
              dict['common.stop'],
              dict['songs.stopPlaybackAria'],
            );
          } else {
            // Mobile visible-text Tabs button preserves Label-in-Name
            assertVisibleButtonHasNoOverridingAriaLabel(
              html,
              dict['nav.tabs'],
              dict['songs.tabsToggleAria'],
            );
            // Mobile icon-only Stop and Loop buttons retain their localized aria-labels
            expect(html).toContain(`aria-label="${dict['songs.stopPlaybackAria']}"`);
            expect(html).toContain(`aria-label="${dict['songs.toggleLoop']}"`);
          }
        }
      }
    } finally {
      vi.doUnmock('../hooks/useIsPhone');
    }
  });
});
