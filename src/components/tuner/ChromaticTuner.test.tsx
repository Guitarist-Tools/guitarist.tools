import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import * as useLivePitchMod from '../../state/useLivePitch';
import { ExerciseMonitorControl } from '../audio/ExerciseMonitorControl';
import { ChromaticTuner } from './ChromaticTuner';

function renderWithProviders(element: React.ReactElement): string {
  const practiceValue = {
    data: createInitialPracticeData(),
  } as unknown as PracticeContextValue;
  return renderToStaticMarkup(
    createElement(
      PracticeContext.Provider,
      { value: practiceValue },
      createElement(I18nProvider, null, element),
    ),
  );
}

describe('ExerciseMonitorControl & ChromaticTuner', () => {
  const globalRecord = globalThis as Record<string, unknown>;
  const origWindow = globalRecord.window;

  afterEach(() => {
    vi.restoreAllMocks();
    if (origWindow === undefined) {
      delete globalRecord.window;
    } else {
      globalRecord.window = origWindow;
    }
  });

  it('renders gain slider and percentage readout by default when enabled', () => {
    const html = renderWithProviders(
      createElement(ExerciseMonitorControl, {
        enabled: true,
        gain: 1,
        onToggle: () => {},
        onChangeGain: () => {},
      }),
    );
    expect(html).toContain('type="range"');
    expect(html).toContain('100%');
  });

  it('omits gain slider and stale percentage text when showGainSlider is false', () => {
    const html = renderWithProviders(
      createElement(ExerciseMonitorControl, {
        enabled: true,
        onToggle: () => {},
        showGainSlider: false,
      }),
    );
    expect(html).toContain('Monitor On');
    expect(html).not.toContain('type="range"');
    expect(html).not.toContain('100%');
    expect(html).not.toContain('<label');
  });

  it('renders ChromaticTuner on native Tauri runtimes with Monitor toggle mounted and no volume slider', () => {
    globalRecord.window = {
      __TAURI_INTERNALS__: {},
      localStorage: {
        getItem: () => JSON.stringify({ monitorEnabled: true, monitorGain: 1.5 }),
        setItem: () => {},
      },
    };
    const html = renderWithProviders(createElement(ChromaticTuner));
    expect(html).toContain('Start Tuner');
    expect(html).toContain('Monitor On');
    expect(html).not.toContain('type="range"');
    expect(html).not.toContain('150%');
    expect(html).not.toContain('100%');
  });

  it('omits aria-live from the 60 Hz pitch readout and exposes a gated sr-only live region (AUD-022)', () => {
    const html = renderWithProviders(createElement(ChromaticTuner));
    expect(html).not.toMatch(/statusRow[^>]*aria-live/);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-atomic="true"');
  });

  it('renders Auto/Poly/Chromatic, Needle/Strobe, Strum, Setup, and Intonation controls with zero range inputs', () => {
    const html = renderWithProviders(createElement(ChromaticTuner));
    expect(html).toContain('Auto');
    expect(html).toContain('Poly');
    expect(html).toContain('Chromatic');
    expect(html).toContain('Needle');
    expect(html).toContain('Strobe');
    expect(html).toContain('Strum');
    expect(html).toContain('Setup');
    expect(html).toContain('Intonation');
    expect(html).not.toContain('type="range"');
  });

  it('renders inline and popover variants cleanly (popover hides Intonation and links to full tuner)', () => {
    const inlineHtml = renderWithProviders(createElement(ChromaticTuner, { variant: 'inline' }));
    expect(inlineHtml).toContain('Intonation');
    expect(inlineHtml).not.toContain('Open Full Tuner');

    const popoverHtml = renderWithProviders(
      createElement(ChromaticTuner, { variant: 'popover', onClose: () => {} }),
    );
    expect(popoverHtml).not.toContain('>Intonation<');
    expect(popoverHtml).toContain('Open Full Tuner');
    expect(popoverHtml).toContain('href="#/tools?tool=tuner"');
    expect(popoverHtml).toContain('aria-label="Close"');
  });

  it('shows Silent Tune toggle instead of Monitor when attached to the LiveRigEngine DI tap', () => {
    const spy = vi.spyOn(useLivePitchMod, 'useLivePitch').mockReturnValue({
      isConnecting: false,
      isListening: true,
      midiNote: null,
      noteName: null,
      frequency: 0,
      cents: 0,
      inputLevel: 0,
      driverLabel: 'Live Rig DI Tap',
      inputLatencyMs: 3.5,
      error: null,
      devices: [],
      selectedDeviceId: '',
      channelMode: 'auto',
      channelOptions: [],
      canMonitor: false,
      monitorEnabled: false,
      monitorGain: 1,
      selectDevice: vi.fn(),
      setChannelMode: vi.fn(),
      setMonitorEnabled: vi.fn(),
      setMonitorGain: vi.fn(),
      retry: vi.fn(),
      getReadout: () => ({ midiNote: null, noteName: null, frequency: 0, cents: 0, inputLevel: 0 }),
      subscribeReadout: () => () => undefined,
      usingLiveRigTap: true,
      silentTuneMuted: false,
      setSilentTuneMuted: vi.fn(),
    });
    const unmutedHtml = renderWithProviders(createElement(ChromaticTuner));
    expect(unmutedHtml).toContain('Silent Tune');
    expect(unmutedHtml).not.toContain('Monitor On');

    spy.mockReturnValue({
      ...spy.getMockImplementation()!(false),
      silentTuneMuted: true,
    });
    const mutedHtml = renderWithProviders(createElement(ChromaticTuner));
    expect(mutedHtml).toContain('Muted');
    expect(mutedHtml).toContain('aria-pressed="true"');
  });
});
