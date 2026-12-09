import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  createDefaultPedalboard,
  createDefaultPedalboardForInstrument,
} from '../../domain/pedalboard';
import { I18nProvider } from '../../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import { RigBlockInspector } from './RigBlockInspector';

function renderInspector(
  board: ReturnType<typeof createDefaultPedalboard>,
  instrument: 'guitar' | 'bass' = 'guitar',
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
          selectedBlock: { kind: 'nam-amp' },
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
});
