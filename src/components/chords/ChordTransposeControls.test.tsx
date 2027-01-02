import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import { ChordTransposeControls } from './ChordTransposeControls';

function renderControls(props: {
  disabled?: boolean;
  transposition?: number;
  error?: string;
}) {
  const ctx = { data: { ...createInitialPracticeData(), language: 'en' as const } } as unknown as PracticeContextValue;
  return renderToStaticMarkup(
    createElement(
      PracticeContext.Provider,
      { value: ctx },
      createElement(
        I18nProvider,
        null,
        createElement(ChordTransposeControls, {
          disabled: props.disabled ?? false,
          transposition: props.transposition,
          error: props.error,
          onPreviewTranspose: vi.fn(() => null),
          onConfirmTranspose: vi.fn(),
        }),
      ),
    ),
  );
}

describe('ChordTransposeControls', () => {
  it('omits status text by default and hides transposition offset when zero', () => {
    const html = renderControls({ transposition: 0 });
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('Transposed (');
    expect(html).not.toContain('(+0)');
    expect(html).not.toContain('(0)');
  });

  it('shows the net signed transposition offset when non-zero', () => {
    const neg = renderControls({ transposition: -2 });
    expect(neg).toContain('(-2)');

    const pos = renderControls({ transposition: 3 });
    expect(pos).toContain('(+3)');
    expect(pos).not.toMatch(/<span[^>]*aria-label=[^>]*>\(\+3\)<\/span>/);
  });

  it('renders an inline alert only when an error is present', () => {
    const html = renderControls({ error: 'Some shapes cannot move.' });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Some shapes cannot move.');
  });
});
