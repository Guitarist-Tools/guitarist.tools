import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_TAB_METRONOME } from '../../audio/guitarSynth';
import {
  createDefaultBpmRampConfig,
  createInitialSpeedRampState,
  TAB_SPEED_RAMP_BOUNDS,
} from '../../domain/speedRamp';
import { I18nProvider } from '../../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import { MobileTabToolbar } from '../tabBuilder/MobileTabToolbar';
import { MobileTabPlaybackPanel, MobileTabToolsPanel } from '../tabBuilder/MobileTabToolbarPanels';
import type { TabBuilderToolbarProps } from '../tabBuilder/TabBuilderToolbar';
import tabBuilderCss from '../tabBuilder/TabBuilder.module.css?raw';
import { MobileSpeedCard, MobileTransportBar } from './MobilePlaybackPrimitives';
import mobilePrimitivesCss from './MobilePlaybackPrimitives.module.css?raw';
import { MobileTabPlayerBar } from './MobileTabPlayerBar';
import tabPlayerCss from './TabPlayer.module.css?raw';

function renderWithI18n(node: ReturnType<typeof createElement>): string {
  const ctx = { data: createInitialPracticeData() } as unknown as PracticeContextValue;
  return renderToStaticMarkup(
    createElement(PracticeContext.Provider, { value: ctx }, createElement(I18nProvider, null, node)),
  );
}

function makeMobileTabToolbarProps(
  overrides: Partial<TabBuilderToolbarProps> = {},
): TabBuilderToolbarProps {
  const speedRampConfig = createDefaultBpmRampConfig(100, TAB_SPEED_RAMP_BOUNDS);
  return {
    isPlaying: false,
    canStop: false,
    loopEnabled: true,
    metronome: DEFAULT_TAB_METRONOME,
    countInStatus: null,
    bpm: 120,
    speedRatio: 1,
    speedRampConfig,
    speedRampState: createInitialSpeedRampState(speedRampConfig, TAB_SPEED_RAMP_BOUNDS),
    volume: 0.85,
    sections: [],
    activeDuration: '1/8',
    activeNote: null,
    activeColumnPm: false,
    activeBar: null,
    selection: null,
    selectionSummary: null,
    autoAdvance: true,
    guitarInputEnabled: false,
    guitarInputNoteLabel: null,
    matchEnabled: false,
    matchConnecting: false,
    matchInputLabel: 'Mic',
    matchDriverLabel: null,
    matchNoteLabel: null,
    matchHitCount: 0,
    matchTotalCount: 0,
    matchAccuracyPct: 0,
    matchLoopPass: 1,
    canUndo: false,
    canRedo: false,
    canvasId: 'tab-canvas-test',
    onTogglePlay: vi.fn(),
    onStop: vi.fn(),
    onToggleLoop: vi.fn(),
    onToggleMatch: vi.fn(),
    onChangeMetronome: vi.fn(),
    onChangeBpm: vi.fn(),
    onChangeSpeedRatio: vi.fn(),
    onChangeSpeedRamp: vi.fn(),
    onResetSpeedRamp: vi.fn(),
    onChangeVolume: vi.fn(),
    onJumpToSection: vi.fn(),
    timeSignature: '4/4',
    onChangeTimeSig: vi.fn(),
    onOpenPedalboard: vi.fn(),
    onSelectDuration: vi.fn(),
    onToggleDotted: vi.fn(),
    onToggleTriplet: vi.fn(),
    onToggleTechnique: vi.fn(),
    onSetBendSemitones: vi.fn(),
    onSetBendStyle: vi.fn(),
    onToggleDeadNote: vi.fn(),
    onToggleGhostNote: vi.fn(),
    onToggleLetRing: vi.fn(),
    onToggleAccent: vi.fn(),
    onToggleTie: vi.fn(),
    onClearSelectionOrNote: vi.fn(),
    onToggleAutoAdvance: vi.fn(),
    onToggleGuitarInput: vi.fn(),
    onOpenCommandPalette: vi.fn(),
    onOpenShortcuts: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    ...overrides,
  };
}

describe('Mobile Tab Player & Tab Builder sticky transport controls', () => {
  it('MobileTabPlayerBar exposes localized Play/Pause, Stop, Loop, Speed, and Controls toggles without stale aria-controls', () => {
    const idleHtml = renderWithI18n(
      <MobileTabPlayerBar
        isPlaying={false}
        canPlay
        canStop={false}
        loopEnabled={false}
        speedRatio={0.85}
        effectiveBpm={102}
        onTogglePlay={vi.fn()}
        onStop={vi.fn()}
        onToggleLoop={vi.fn()}
      >
        <div>Secondary drawer content</div>
      </MobileTabPlayerBar>,
    );

    expect(idleHtml).toContain('role="toolbar"');
    expect(idleHtml).toContain('aria-label="Tab player controls"');
    expect(idleHtml).toContain('title="Play tab (Space)"');
    expect(idleHtml).toContain('>Play<');
    expect(idleHtml).toContain('aria-label="Stop"');
    expect(idleHtml).toContain('title="Stop playback and return to start"');
    expect(idleHtml).toContain('aria-label="Loop"');
    expect(idleHtml).toContain('aria-pressed="false"');
    expect(idleHtml).toContain('85%');
    expect(idleHtml).toContain('aria-expanded="false"');
    expect(idleHtml).not.toContain('aria-controls=');
    expect(idleHtml).not.toContain('Secondary drawer content');

    const playingHtml = renderWithI18n(
      <MobileTabPlayerBar
        isPlaying
        canPlay
        canStop
        loopEnabled
        speedRatio={1}
        effectiveBpm={120}
        onTogglePlay={vi.fn()}
        onStop={vi.fn()}
        onToggleLoop={vi.fn()}
      >
        <div>Secondary drawer content</div>
      </MobileTabPlayerBar>,
    );

    expect(playingHtml).toContain('>Pause<');
    expect(playingHtml).toContain('title="Pause playback (Space)"');
    expect(playingHtml).toContain('title="Loop On"');
    expect(playingHtml).toContain('aria-pressed="true"');
    // At 100% speed, the Speed pill must not carry the active highlight class
    expect(playingHtml).not.toMatch(/mobileSpeedPill[^"]*toolBtnActive/);
  });

  it('MobileTabToolbar renders the sticky mobile transport host with Play and Stop buttons', () => {
    const html = renderWithI18n(
      createElement(MobileTabToolbar, makeMobileTabToolbarProps({ isPlaying: true, canStop: true })),
    );

    expect(html).toContain('data-mobile-tab-toolbar="true"');
    expect(html).toContain('role="toolbar"');
    expect(html).toContain('aria-label="Tab builder controls"');
    expect(html).toContain('>Pause<');
    expect(html).toContain('aria-label="Stop"');
    expect(html).toContain('aria-disabled="false"');
    expect(html).not.toContain('aria-label="Speed 100%"');
    expect(html).not.toContain('data-mobile-section-nav="true"');
  });

  it('MobileTabToolsPanel renders Effects/Tools, full-width Tab Zoom row, action pairs, and bottom validation row', () => {
    const html = renderWithI18n(
      createElement(
        MobileTabToolsPanel,
        makeMobileTabToolbarProps({
          effectsMenuSlot: createElement('button', { type: 'button' }, 'Effects'),
          toolsMenuSlot: createElement('button', { type: 'button' }, 'Tools'),
          validationSlot: createElement('button', { type: 'button' }, 'OK'),
          mobileExerciseSlot: createElement('button', { type: 'button', 'aria-label': 'Create exercise' }, 'Exercise'),
        }),
      ),
    );

    const effectsIdx = html.indexOf('>Effects<');
    const toolsIdx = html.indexOf('>Tools<');
    const zoomIdx = html.indexOf('data-mobile-more-zoom="true"');
    const zoomLabelIdx = html.indexOf('>Tab Zoom<');
    const commandsIdx = html.indexOf('>Commands<');
    const exerciseIdx = html.indexOf('>Exercise<');
    const guitarInIdx = html.indexOf('>Guitar In<');
    const shortcutsIdx = html.indexOf('>Shortcuts<');
    const okIdx = html.indexOf('>OK<');

    expect(effectsIdx).toBeGreaterThan(-1);
    expect(toolsIdx).toBeGreaterThan(effectsIdx);
    expect(zoomIdx).toBeGreaterThan(toolsIdx);
    expect(zoomLabelIdx).toBeGreaterThan(zoomIdx);
    expect(commandsIdx).toBeGreaterThan(zoomLabelIdx);
    expect(exerciseIdx).toBeGreaterThan(commandsIdx);
    expect(guitarInIdx).toBeGreaterThan(exerciseIdx);
    expect(shortcutsIdx).toBeGreaterThan(guitarInIdx);
    expect(okIdx).toBeGreaterThan(shortcutsIdx);
    expect(html).toContain('aria-label="Zoom out tabs"');
    expect(html).toContain('aria-label="Tab Zoom 100%, Reset tab zoom to 100%"');
    expect(html).toContain('>100%<');
    expect(html).toContain('aria-label="Zoom in tabs"');
  });

  it('MobileTabToolbar stays single-row when collapsed and MobileTabPlaybackPanel hosts section nav without Select all bars', () => {
    const sections = [
      { barIndex: 0, barNumber: 1, label: 'Intro' },
      { barIndex: 8, barNumber: 9, label: 'Main Riff' },
      { barIndex: 16, barNumber: 17, label: 'Solo' },
    ] as const;

    const collapsedHtml = renderWithI18n(
      createElement(
        MobileTabToolbar,
        makeMobileTabToolbarProps({
          sections,
          activeBar: { index: 0 } as TabBuilderToolbarProps['activeBar'],
        }),
      ),
    );
    expect(collapsedHtml).not.toContain('data-mobile-section-nav="true"');

    const firstSectionHtml = renderWithI18n(
      createElement(MobileTabPlaybackPanel, {
        ...makeMobileTabToolbarProps({
          sections,
          activeBar: { index: 0 } as TabBuilderToolbarProps['activeBar'],
          timeSignatureScope: 'Bar 1',
        }),
        speedPct: 100,
        speedSliderId: 'speed',
      }),
    );
    expect(firstSectionHtml).toContain('data-mobile-section-nav="true"');
    expect(firstSectionHtml).toContain('aria-label="Jump to section"');
    expect(firstSectionHtml).toContain('Intro (Bar 1)');
    expect(firstSectionHtml).toContain('Main Riff (Bar 9)');
    expect(firstSectionHtml).toContain('Solo (Bar 17)');
    expect(firstSectionHtml).toContain('value="0" selected=""');
    expect(firstSectionHtml).toMatch(/disabled=""[^>]*aria-label="Previous section"/);
    expect(firstSectionHtml).not.toMatch(/disabled=""[^>]*aria-label="Next section"/);
    expect(firstSectionHtml).not.toContain('Select all bars');

    const midSectionHtml = renderWithI18n(
      createElement(MobileTabPlaybackPanel, {
        ...makeMobileTabToolbarProps({
          sections,
          activeBar: { index: 11 } as TabBuilderToolbarProps['activeBar'],
        }),
        speedPct: 100,
        speedSliderId: 'speed',
      }),
    );
    expect(midSectionHtml).toContain('value="8" selected=""');
    expect(midSectionHtml).not.toMatch(/disabled=""[^>]*aria-label="Previous section"/);
    expect(midSectionHtml).not.toMatch(/disabled=""[^>]*aria-label="Next section"/);

    const lastSectionHtml = renderWithI18n(
      createElement(MobileTabPlaybackPanel, {
        ...makeMobileTabToolbarProps({
          sections,
          activeBar: { index: 20 } as TabBuilderToolbarProps['activeBar'],
        }),
        speedPct: 100,
        speedSliderId: 'speed',
      }),
    );
    expect(lastSectionHtml).toContain('value="16" selected=""');
    expect(lastSectionHtml).not.toMatch(/disabled=""[^>]*aria-label="Previous section"/);
    expect(lastSectionHtml).toMatch(/disabled=""[^>]*aria-label="Next section"/);

    // Single-section tab disables both steppers and falls back to first section when activeBar precedes it
    const singleOffsetHtml = renderWithI18n(
      createElement(MobileTabPlaybackPanel, {
        ...makeMobileTabToolbarProps({
          sections: [{ barIndex: 4, barNumber: 5, label: 'Chorus' }],
          activeBar: { index: 0 } as TabBuilderToolbarProps['activeBar'],
        }),
        speedPct: 100,
        speedSliderId: 'speed',
      }),
    );
    expect(singleOffsetHtml).toContain('value="4" selected=""');
    expect(singleOffsetHtml).toMatch(/disabled=""[^>]*aria-label="Previous section"/);
    expect(singleOffsetHtml).toMatch(/disabled=""[^>]*aria-label="Next section"/);
  });

  it('keeps TabBuilder mobile toolbar sticky below --safe-top in both portrait and landscape', () => {
    expect(tabBuilderCss).not.toContain('env(safe-area-inset-');

    const mobileHostBlock = tabBuilderCss.match(/\.mobileToolbarHost\s*\{[^}]*\}/)?.[0] ?? '';
    expect(mobileHostBlock).toContain('position: sticky;');
    expect(mobileHostBlock).toContain('var(--safe-top)');

    // Drawer reserves --nav-mobile-height & --safe-bottom and binds dynamic clearance var
    const builderDrawerBlock = tabBuilderCss.match(/\.mobileDrawerBody\s*\{[^}]*\}/)?.[0] ?? '';
    expect(builderDrawerBlock).toMatch(/var\(\s*--mobile-drawer-max-block-size/);
    expect(builderDrawerBlock).toContain('var(--nav-mobile-height)');
    expect(builderDrawerBlock).toContain('var(--safe-bottom)');

    // Landscape media block must NOT revert .mobileToolbarHost back to position: relative or static
    const landscapeSection = tabBuilderCss.slice(
      tabBuilderCss.lastIndexOf('@media (orientation: landscape)'),
    );
    expect(landscapeSection).toContain('.mobileToolbarHost');
    expect(landscapeSection).not.toMatch(/\.mobileToolbarHost\s*\{[^}]*position:\s*(relative|static)/);
    expect(landscapeSection).toContain('var(--landscape-safe-top');
  });

  it('keeps TabPlayer controls sticky below --safe-top and orders mobile .tabSystem overrides after base rule', () => {
    expect(tabPlayerCss).not.toContain('env(safe-area-inset-');
    expect(tabPlayerCss).not.toMatch(/\.stickyControlsHost\s*\{[^}]*position:\s*(static|relative)/);

    const stickyHostBlock = tabPlayerCss.match(/\.stickyControlsHost\s*\{[^}]*\}/)?.[0] ?? '';
    expect(stickyHostBlock).toContain('position: sticky;');
    expect(stickyHostBlock).toContain('var(--safe-top)');
    expect(tabPlayerCss).toContain('var(--landscape-safe-top');
    expect(tabPlayerCss).toContain('var(--touch-target)');

    // Drawer reserves --nav-mobile-height so it never tucks behind bottom mobileBar on short phones
    const drawerBlock = tabPlayerCss.match(/\.mobileControlsDrawer\s*\{[^}]*\}/)?.[0] ?? '';
    expect(drawerBlock).toContain('var(--nav-mobile-height)');

    // Mobile .tabSystem scroll-margin-block-start overrides MUST come AFTER the base .tabSystem rule
    const baseTabSystemIdx = tabPlayerCss.indexOf('scroll-margin-block-start: calc(11rem + var(--safe-top));');
    const portraitTabSystemIdx = tabPlayerCss.indexOf('scroll-margin-block-start: calc(5.5rem + var(--safe-top));');
    const landscapeTabSystemIdx = tabPlayerCss.indexOf(
      'scroll-margin-block-start: calc(4.5rem + var(--landscape-safe-top, 0px));',
    );
    expect(baseTabSystemIdx).toBeGreaterThan(-1);
    expect(portraitTabSystemIdx).toBeGreaterThan(baseTabSystemIdx);
    expect(landscapeTabSystemIdx).toBeGreaterThan(baseTabSystemIdx);
  });

  it('MobileTransportBar and MobileSpeedCard preserve exact preset state, focusable reset chip, and full-width landscape alignment', () => {
    const barHtml = renderWithI18n(
      createElement(MobileTransportBar, {
        toolbarLabel: 'Tab player controls',
        running: false,
        canStop: false,
        looping: true,
        controlsOpen: false,
        controlsDrawerId: 'drawer-1',
        onPlayPause: vi.fn(),
        onStop: vi.fn(),
        onToggleLoop: vi.fn(),
        onToggleControls: vi.fn(),
      }),
    );
    expect(barHtml).toContain('aria-label="Loop"');
    expect(barHtml).toContain('aria-pressed="true"');
    expect(barHtml).toContain('aria-label="Controls"');
    expect(barHtml).not.toContain('aria-controls="drawer-1"');

    const speedAt99 = renderWithI18n(
      createElement(MobileSpeedCard, {
        speedPct: 99,
        onChangeSpeedPct: vi.fn(),
        onResetSpeed: vi.fn(),
      }),
    );
    expect(speedAt99).not.toContain('aria-pressed="true"');
    expect(speedAt99).toContain('data-modified="true"');
    expect(speedAt99).toContain('>99%</button>');

    const speedAt100 = renderWithI18n(
      createElement(MobileSpeedCard, {
        speedPct: 100,
        onChangeSpeedPct: vi.fn(),
        onResetSpeed: vi.fn(),
      }),
    );
    expect(speedAt100).toContain('aria-pressed="true"');
    // Keeps button mounted at 100% (aria-disabled="true") so keyboard focus never drops on reset
    expect(speedAt100).toContain('aria-disabled="true"');
    expect(speedAt100).toContain('>100%</button>');

    const essentialRowBlock = mobilePrimitivesCss.match(/\.mobileEssentialRow\s*\{[^}]*\}/)?.[0] ?? '';
    expect(essentialRowBlock).toContain('inline-size: 100%;');
    expect(mobilePrimitivesCss).toContain('.valueChipInteractive');
    expect(mobilePrimitivesCss).toContain('.fieldCard.fieldCardTempo input');
    expect(tabBuilderCss).toContain('.mobileToolbarHeader > *');
  });
});
