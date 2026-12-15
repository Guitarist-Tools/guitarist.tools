import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { VectorPdfPreview } from '../../audio/pdfTabImporter';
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

function makeVectorPreview(
  irregularGridBars: number[] = [],
  uncertainLayoutPages: number[] = [],
): VectorPdfPreview {
  const tuning = getTuningConfigByPresetId('6-standard')!;
  return {
    file: new File([], 'sample.pdf', { type: 'application/pdf' }),
    tuning,
    result: {
      ascii: 'e|--0--|',
      bars: [
        {
          index: 0,
          stepsPerBar: 8,
          columns: [],
        },
      ],
      method: 'local-vector-pdf',
      vectorDiagnostics: {
        timing: 'spacing',
        irregularGridBars,
        uncertainLayoutPages,
      },
    },
  };
}

describe('TabImportPreview Retry with AI (#127)', () => {
  it('offers opt-in Retry with AI when local preview flags irregular timing or layout and a provider is active', () => {
    const html = renderPreview({
      detection: { vector: true, stringCount: 6 },
      conflict: false,
      onUseSuggestion: () => {},
      checkingScore: false,
      vector: makeVectorPreview([1], [1]),
      provider: 'openai',
      canRetryWithAi: true,
      onRetryWithAi: () => {},
    });
    expect(html).toContain('Retry with AI');
    expect(html).toContain('OpenAI');
  });

  it('offers Retry with AI when a tuning/string conflict is flagged alongside a local preview', () => {
    const html = renderPreview({
      detection: { vector: true, stringCount: 7, conflict: true },
      conflict: true,
      onUseSuggestion: () => {},
      checkingScore: false,
      vector: makeVectorPreview([], []),
      provider: 'gemini',
      canRetryWithAi: true,
      onRetryWithAi: () => {},
    });
    expect(html).toContain('Retry with AI');
    expect(html).toContain('Gemini');
  });

  it('hides Retry with AI when the local preview has no flagged issues or no AI provider is active', () => {
    const cleanHtml = renderPreview({
      detection: { vector: true, stringCount: 6 },
      conflict: false,
      onUseSuggestion: () => {},
      checkingScore: false,
      vector: makeVectorPreview([], []),
      provider: 'openai',
      canRetryWithAi: true,
      onRetryWithAi: () => {},
    });
    expect(cleanHtml).not.toContain('Retry with AI');

    const offlineHtml = renderPreview({
      detection: { vector: true, stringCount: 6 },
      conflict: false,
      onUseSuggestion: () => {},
      checkingScore: false,
      vector: makeVectorPreview([1], []),
      provider: undefined,
      canRetryWithAi: false,
      onRetryWithAi: () => {},
    });
    expect(offlineHtml).not.toContain('Retry with AI');

    const forcedHtml = renderPreview({
      detection: { vector: true, stringCount: 6 },
      conflict: false,
      onUseSuggestion: () => {},
      checkingScore: false,
      vector: makeVectorPreview([1], []),
      provider: 'openai',
      forceAi: true,
      canRetryWithAi: true,
      onRetryWithAi: () => {},
    });
    expect(forcedHtml).not.toContain('Retry with AI');
  });

  it('disables Retry with AI while parsing or inspecting', () => {
    const disabledHtml = renderPreview({
      detection: { vector: true, stringCount: 6 },
      conflict: false,
      onUseSuggestion: () => {},
      checkingScore: false,
      vector: makeVectorPreview([1], []),
      provider: 'openai',
      canRetryWithAi: false,
      onRetryWithAi: () => {},
    });
    expect(disabledHtml).toContain('Retry with AI');
    expect(disabledHtml).toContain('disabled=""');
  });
});
