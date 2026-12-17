import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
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
});
