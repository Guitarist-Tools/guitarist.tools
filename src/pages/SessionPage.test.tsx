import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { WorkoutBlock } from '../domain/types';
import { I18nProvider } from '../i18n/I18nProvider';
import { en } from '../i18n/locales/en';
import { PracticeContext, type PracticeContextValue } from '../state/practiceContext';
import { createInitialPracticeData } from '../state/storage';
import { SessionStepStrip } from './SessionPage';

function makeBlock(id: string, title: string): WorkoutBlock {
  return {
    id,
    exerciseId: id,
    title,
    subtitle: '',
    category: 'rhythm',
    mode: 'timer',
    durationMin: 5,
    defaultBpm: 90,
    graduationBpm: 120,
    subdivision: 1,
    beatsPerBar: 4,
    cues: [],
  };
}

describe('SessionStepStrip completed non-color indicators (AUD-012)', () => {
  it('renders a decorative check icon and sr-only completed text only on completed step pills', () => {
    const blocks = [
      makeBlock('step-1', 'Warm-Up Spider'),
      makeBlock('step-2', 'Alternate Picking'),
      makeBlock('step-3', 'Chord Changes'),
    ];
    const practiceCtx = {
      data: createInitialPracticeData(),
      desktopReady: true,
    } as unknown as PracticeContextValue;

    const html = renderToStaticMarkup(
      createElement(
        PracticeContext.Provider,
        { value: practiceCtx },
        createElement(
          I18nProvider,
          null,
          createElement(SessionStepStrip, {
            blocks,
            activeIndex: 1,
            completedIds: new Set(['step-1']),
            onSelectStep: () => {},
          }),
        ),
      ),
    );

    const buttons = html.match(/<button[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(3);

    // Completed pill (step 1): decorative check icon + sr-only "(Completed)"
    expect(buttons[0]).toContain('aria-hidden="true">check</span>');
    expect(buttons[0]).toContain(`<span class="sr-only"> (${en['transcription.completed']})</span>`);
    expect(buttons[0]).not.toContain('aria-current="step"');

    // Current incomplete pill (step 2): aria-current="step", no check icon or completed label
    expect(buttons[1]).toContain('aria-current="step"');
    expect(buttons[1]).not.toContain('>check</span>');
    expect(buttons[1]).not.toContain(en['transcription.completed']);

    // Upcoming incomplete pill (step 3): neither current nor completed
    expect(buttons[2]).not.toContain('aria-current="step"');
    expect(buttons[2]).not.toContain('>check</span>');
    expect(buttons[2]).not.toContain(en['transcription.completed']);
  });
});
