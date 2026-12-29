import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import { CrossoverHintBanner } from './CrossoverHintBanner';
import type { SeparationDiagnostics, SeparationMode } from '../../tracks/types';

function renderBanner(props: {
  mode: SeparationMode;
  diagnostics?: SeparationDiagnostics | null;
  dismissed?: boolean;
  withUpgrade?: boolean;
}): string {
  const practiceValue = {
    data: createInitialPracticeData(),
  } as unknown as PracticeContextValue;

  return renderToStaticMarkup(
    createElement(
      PracticeContext.Provider,
      { value: practiceValue },
      createElement(
        I18nProvider,
        null,
        createElement(CrossoverHintBanner, {
          mode: props.mode,
          diagnostics: props.diagnostics,
          dismissed: props.dismissed ?? false,
          onSeekToTime: () => {},
          onUpgradeToUltra: props.withUpgrade === false ? undefined : () => {},
          onDismiss: () => {},
        }),
      ),
    ),
  );
}

describe('CrossoverHintBanner', () => {
  const suspected: SeparationDiagnostics = {
    bass_guitar_crossover_suspected: true,
    crossover_segments: [{ start_seconds: 0, end_seconds: 24 }],
  };

  it('renders a non-destructive crossover hint with clickable timestamps for HT-Demucs modes', () => {
    const html = renderBanner({ mode: 'fast_6stem', diagnostics: suspected });
    expect(html).toContain('role="status"');
    expect(html).toContain('Possible bass ↔ guitar register crossover detected.');
    expect(html).toContain('0:00–0:24');
    expect(html).toContain('Re-separate with Studio');
    expect(html).toContain('Dismiss');
  });

  it('stays hidden for Stem Fission and native 6-stem BS-RoFormer modes even if diagnostics are passed', () => {
    expect(renderBanner({ mode: 'stem_fission', diagnostics: suspected })).toBe('');
    expect(renderBanner({ mode: 'ultra_roformer_6s', diagnostics: suspected })).toBe('');
    expect(renderBanner({ mode: 'max_roformer_ensemble', diagnostics: suspected })).toBe('');
  });

  it('stays hidden when dismissed or when no crossover is suspected', () => {
    expect(renderBanner({ mode: 'ensemble', diagnostics: suspected, dismissed: true })).toBe('');
    expect(
      renderBanner({
        mode: 'ensemble',
        diagnostics: { bass_guitar_crossover_suspected: false, crossover_segments: [] },
      }),
    ).toBe('');
  });
});
