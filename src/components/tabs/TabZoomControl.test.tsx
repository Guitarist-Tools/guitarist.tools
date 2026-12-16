import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SYNCED_TAB_ZOOM,
  MAX_SYNCED_TAB_ZOOM,
  MIN_SYNCED_TAB_ZOOM,
} from '../../domain/trackStudioPrefs';
import { I18nProvider } from '../../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import { TabZoomControl } from './TabZoomControl';

function renderZoom(
  syncedTabZoom: number,
  options?: { controlledZoom?: number; showLabel?: boolean; compact?: boolean },
): string {
  const data = createInitialPracticeData();
  const value = {
    data: {
      ...data,
      trackStudio: { ...data.trackStudio, syncedTabZoom },
    },
    updateTrackStudioPrefs: vi.fn(),
  } as unknown as PracticeContextValue;

  return renderToStaticMarkup(
    createElement(
      PracticeContext.Provider,
      { value },
      createElement(
        I18nProvider,
        null,
        createElement(TabZoomControl, {
          zoom: options?.controlledZoom,
          showLabel: options?.showLabel,
          compact: options?.compact,
        }),
      ),
    ),
  );
}

describe('TabZoomControl', () => {
  it('renders accessible zoom group with global syncedTabZoom readout and bounds', () => {
    const html = renderZoom(1.2);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Tab zoom controls"');
    expect(html).toContain('aria-label="Zoom out tabs"');
    expect(html).toContain('aria-label="Zoom in tabs"');
    expect(html).toContain('120%');
    expect(html).not.toContain('disabled=""');
  });

  it('disables zoom out at MIN_SYNCED_TAB_ZOOM and zoom in at MAX_SYNCED_TAB_ZOOM', () => {
    const minHtml = renderZoom(MIN_SYNCED_TAB_ZOOM);
    expect(minHtml).toContain('75%');
    expect(minHtml).toMatch(/disabled=""[^>]*aria-label="Zoom out tabs"/);

    const maxHtml = renderZoom(MAX_SYNCED_TAB_ZOOM);
    expect(maxHtml).toContain('200%');
    expect(maxHtml).toMatch(/disabled=""[^>]*aria-label="Zoom in tabs"/);
  });

  it('renders optional label and supports controlled zoom override', () => {
    const html = renderZoom(DEFAULT_SYNCED_TAB_ZOOM, { controlledZoom: 1.5, showLabel: true });
    expect(html).toContain('Tab Zoom');
    expect(html).toContain('150%');
  });
});
