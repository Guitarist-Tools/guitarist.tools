import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { getTuningConfigByPresetId } from '../../domain/tuning';
import { I18nProvider } from '../../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import { TabImportPreview } from './TabImportPreview';

function renderPreview(props: Parameters<typeof TabImportPreview>[0]): string {
  const ctx = { data: createInitialPracticeData() } as unknown as PracticeContextValue;
  return renderToStaticMarkup(
    createElement(
      PracticeContext.Provider,
      { value: ctx },
      createElement(I18nProvider, null, createElement(TabImportPreview, props)),
    ),
  );
}

describe('TabImportPreview', () => {
  const file = new File([], 'score.pdf', { type: 'application/pdf' });
  const sevenString = getTuningConfigByPresetId('7-bb-standard')!;
  const sixString = getTuningConfigByPresetId('6-standard')!;

  it('shows provider fallback caution when an offline vector preview fails with a provider', () => {
    const html = renderPreview({
      detection: { vector: true, stringCount: 7, source: 'staff', sourcePage: 1 },
      conflict: false,
      onUseSuggestion: () => {},
      checkingScore: false,
      vector: { file, tuning: sevenString, result: null },
      provider: 'openai',
      hasProviders: true,
    });
    expect(html).toContain('<p class=');
    expect(html).toContain('Import will send images to OpenAI.');
  });

  it('shows a clear offline-unreadable caution when no AI provider is selected', () => {
    const withoutKeys = renderPreview({
      detection: { vector: true, stringCount: 7, source: 'staff', sourcePage: 1 },
      conflict: false,
      onUseSuggestion: () => {},
      checkingScore: false,
      vector: { file, tuning: sevenString, result: null },
      hasProviders: false,
    });
    expect(withoutKeys).toContain('Set an API key in Settings for scans and images.');

    const offlineChoice = renderPreview({
      detection: { vector: true, stringCount: 7, source: 'staff', sourcePage: 1 },
      conflict: false,
      onUseSuggestion: () => {},
      checkingScore: false,
      vector: { file, tuning: sevenString, result: null },
      hasProviders: true,
    });
    expect(offlineChoice).toContain('Choose an AI provider to try again.');
  });

  it('suppresses offline fallback caution when the failure is caused by a string-count conflict', () => {
    const html = renderPreview({
      detection: { vector: true, stringCount: 7, source: 'staff', sourcePage: 1 },
      conflict: true,
      onUseSuggestion: () => {},
      checkingScore: false,
      vector: { file, tuning: sixString, result: null },
      provider: 'openai',
      hasProviders: true,
    });
    expect(html).toContain('The score and tuning disagree.');
    expect(html).not.toContain('Import will send images to OpenAI.');
    expect(html).not.toContain('Set an API key');
  });

  it('wraps every status message in paragraph blocks rather than inline spans', () => {
    const html = renderPreview({
      detection: { vector: true, stringCount: 7, source: 'staff', sourcePage: 1 },
      conflict: false,
      onUseSuggestion: () => {},
      checkingScore: false,
      vector: {
        file,
        tuning: sevenString,
        result: {
          ascii: '',
          bars: [{} as never, {} as never],
          method: 'local-vector-pdf',
          vectorDiagnostics: { timing: 'spacing', irregularGridBars: [1, 2], uncertainLayoutPages: [1] },
        },
      },
    });
    expect(html).not.toContain('<span');
    expect(html).toContain('Bars · 2 · Rhythm estimated from note spacing.');
    expect(html).toContain('Check timing in bars 1–2.');
    expect(html).toContain('Check the layout on pages 1.');
  });
});
