import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  createDefaultPedalboard,
  createDefaultPedalboardForInstrument,
  createPedalInstance,
} from '../../domain/pedalboard';
import { PEDAL_HARDWARE } from './pedalVisuals';
import { I18nProvider } from '../../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import { RigBlockInspector } from './RigBlockInspector';

function renderInspector(
  board: ReturnType<typeof createDefaultPedalboard>,
  instrument: 'guitar' | 'bass' = 'guitar',
  selectedBlock: Parameters<typeof RigBlockInspector>[0]['selectedBlock'] = { kind: 'nam-amp' },
): string {
  const base = createInitialPracticeData();
  const data = {
    ...base,
    workspaceMode: { instrument, profile: 'classic' as const },
  };
  const ctx = { data } as unknown as PracticeContextValue;
  return renderToStaticMarkup(
    createElement(
      PracticeContext.Provider,
      { value: ctx },
      createElement(
        I18nProvider,
        null,
        createElement(RigBlockInspector, {
          board,
          selectedBlock,
          namStatus: { state: 'ready' },
          onChangeBoard: () => undefined,
        }),
      ),
    ),
  );
}

describe('RigBlockInspector voicing & pickup controls', () => {
  it('renders guitar pickup options cleanly without extra voicing toggle in default guitar mode', () => {
    const html = renderInspector(createDefaultPedalboard(), 'guitar');
    expect(html).not.toContain('Rig Voicing');
    expect(html).toContain('Bridge HB');
    expect(html).toContain('Neck HB');
    expect(html).toContain('Single Coil');
    expect(html).not.toContain('P-Bass');
  });

  it('renders voicing toggle in bass workspace mode even when inspecting a guitar-voiced board', () => {
    const html = renderInspector(createDefaultPedalboard(), 'bass');
    expect(html).toContain('Rig Voicing');
    expect(html).toContain('Bridge HB');
  });

  it('renders bass pickup options and voicing toggle when board voicing is bass', () => {
    const html = renderInspector(createDefaultPedalboardForInstrument('bass'), 'bass');
    expect(html).toContain('Rig Voicing');
    expect(html).toContain('P-Bass');
    expect(html).toContain('J-Bass');
    expect(html).toContain('Active HB');
    expect(html).not.toContain('Bridge HB');
  });

  it('passes theme-calibrated knob light/dark/indicator tokens for pedal rotary controls', () => {
    const pedal = createPedalInstance('rat', { id: 'rat-1', position: 'pre' });
    const board = { ...createDefaultPedalboard(), pedals: [pedal] };
    const html = renderInspector(board, 'guitar', { kind: 'pedal', id: 'rat-1' });
    expect(html).toContain(`--knob-accent-light:${PEDAL_HARDWARE.rat.knobAccentLight}`);
    expect(html).toContain(`--knob-accent-dark:${PEDAL_HARDWARE.rat.knobAccentDark}`);
    expect(html).toContain(`--knob-indicator:${PEDAL_HARDWARE.rat.knobAccentDark}`);
  });
});
