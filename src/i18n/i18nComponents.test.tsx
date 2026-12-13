import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LOCALE, type LocaleCode } from './catalog';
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
            speedPct: 100,
            speedSliderId: 'speed',
          }),
        ),
      ),
    );
    expect(playbackHtml).toContain(`aria-label="${dict['tabStrip.jumpSectionAria']}"`);
    expect(playbackHtml).not.toContain('aria-label="Jump to section"');
    expect(playbackHtml).toContain(`aria-label="${dict['tabs.measureTimeSignature']}"`);
    expect(playbackHtml).not.toContain('aria-label="Measure time signature"');
  });
});
