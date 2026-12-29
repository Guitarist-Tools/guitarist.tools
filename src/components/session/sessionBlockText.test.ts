import { describe, expect, it } from 'vitest';
import { WIDGET_TYPE_LIST } from '../../domain/routineWidgets';
import { filterBoilerplateSessionBlock, isBoilerplateCueText } from './sessionBlockText';

describe('sessionBlockText boilerplate filtering', () => {
  it('recognizes all catalog widget descriptions and default cue strings as boilerplate', () => {
    for (const meta of WIDGET_TYPE_LIST) {
      expect(isBoilerplateCueText(meta.description)).toBe(true);
    }
    expect(isBoilerplateCueText('Focus on relaxed hands and clean timing.')).toBe(true);
    expect(isBoilerplateCueText('Maintain relaxed picking hand and clean articulation.')).toBe(true);
    expect(isBoilerplateCueText('Custom localized default', 'Custom localized default')).toBe(true);
    expect(isBoilerplateCueText('   ')).toBe(true);
    expect(isBoilerplateCueText(undefined)).toBe(true);
    expect(isBoilerplateCueText('Alternate pick strictly.')).toBe(false);
  });

  it('strips unchanged boilerplate while preserving user-authored cues and subtitles', () => {
    const filtered = filterBoilerplateSessionBlock(
      {
        subtitle: 'Play a saved tab from your library with tempo, loop, and staff view.',
        cues: [
          'Play a saved tab from your library with tempo, loop, and staff view.',
          'Keep thumb behind neck.',
          'Focus on relaxed hands and clean timing.',
          'Light touch on the 7th fret shift.',
        ],
      },
      'Focus on relaxed hands and clean timing.',
    );
    expect(filtered).toEqual({
      subtitle: undefined,
      cues: ['Keep thumb behind neck.', 'Light touch on the 7th fret shift.'],
    });

    const custom = filterBoilerplateSessionBlock({
      subtitle: 'My custom subtitle',
      cues: ['Listen for buzz on string 7.'],
    });
    expect(custom).toEqual({
      subtitle: 'My custom subtitle',
      cues: ['Listen for buzz on string 7.'],
    });
  });

  it('deduplicates detached linked block subtitles that mirror cues', () => {
    expect(
      filterBoilerplateSessionBlock({
        subtitle: 'Keep the wrist loose.',
        cues: ['Keep the wrist loose.'],
      }),
    ).toEqual({
      subtitle: undefined,
      cues: ['Keep the wrist loose.'],
    });

    expect(
      filterBoilerplateSessionBlock({
        subtitle: 'Line 1\n\nLine 2',
        cues: ['Line 1', 'Line 2'],
      }),
    ).toEqual({
      subtitle: undefined,
      cues: ['Line 1', 'Line 2'],
    });

    expect(
      filterBoilerplateSessionBlock(
        {
          subtitle: 'Focus on relaxed hands and clean timing.\nKeep the wrist loose.',
          cues: ['Focus on relaxed hands and clean timing.', 'Keep the wrist loose.'],
        },
        'Focus on relaxed hands and clean timing.',
      ),
    ).toEqual({
      subtitle: undefined,
      cues: ['Keep the wrist loose.'],
    });

    expect(
      filterBoilerplateSessionBlock({
        subtitle: 'Distinct subtitle',
        cues: [],
      }),
    ).toEqual({
      subtitle: 'Distinct subtitle',
      cues: [],
    });
  });
});
