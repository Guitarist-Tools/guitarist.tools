import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { normalizeTabScoreView } from '../../domain/tabScoreView';
import { TabScoreViewControl } from './TabScoreViewControl';

describe('TabScoreViewControl', () => {
  it.each([
    ['tab', 'TAB'],
    ['staff', 'Staff'],
    ['both', 'Both'],
  ] as const)('selects the saved %s view as the only tab stop', (raw, label) => {
    const value = normalizeTabScoreView(raw);
    const html = renderToStaticMarkup(createElement(TabScoreViewControl, { value, onChange: vi.fn() }));
    expect(html).toContain('role="radiogroup" aria-label="Score view"');
    expect(html.match(/role="radio"/g)).toHaveLength(3);
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html).toMatch(new RegExp(`aria-checked="true" tabindex="0"[^>]*>${label}</button>`));
  });

  it('keeps TAB as the default for missing and invalid preferences', () => {
    for (const raw of [undefined, null, '', 'unknown', true, ['staff'], {}]) {
      expect(normalizeTabScoreView(raw)).toBe('tab');
    }
  });
});
