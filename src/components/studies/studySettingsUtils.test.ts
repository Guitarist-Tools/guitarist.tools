import { describe, expect, it } from 'vitest';
import { newBlankStudy } from '../../domain/studyModules';
import { blankTab } from '../../domain/studyTab';
import { en } from '../../i18n/locales/en';
import type { TranslateFn } from '../../i18n/useI18n';
import { formatArrangementSummary, formatPlaybackSummary, signedSemitones } from './studySettingsUtils';

const t: TranslateFn = key => en[key];

describe('signedSemitones', () => {
  it('never produces negative zero when direction is down and amount is 0', () => {
    const result = signedSemitones(0, 'down');
    expect(Object.is(result, 0)).toBe(true);
    expect(Object.is(signedSemitones(-0, 'down'), 0)).toBe(true);
    expect(Object.is(signedSemitones(0, 'up'), 0)).toBe(true);
  });

  it('applies sign based on direction for non-zero semitone amounts', () => {
    expect(signedSemitones(5, 'up')).toBe(5);
    expect(signedSemitones(5, 'down')).toBe(-5);
    expect(signedSemitones(-7, 'up')).toBe(7);
    expect(signedSemitones(-7, 'down')).toBe(-7);
  });
});

describe('formatArrangementSummary', () => {
  it('formats default 4/4 quarter-note arrangement concisely', () => {
    const study = newBlankStudy('guitar');
    expect(formatArrangementSummary(study)).toBe('4/4 · 80 BPM');
  });

  it('includes non-default accent groups and non-quarter tempo notes', () => {
    const study = {
      ...newBlankStudy('guitar'),
      meters: [{ beats: 6, unit: 8, groups: [3, 3] }],
      beat: [3, 8] as const,
      bpm: 96,
    };
    expect(formatArrangementSummary(study)).toBe('6/8 (3+3) · 96 BPM · 3/8');
  });

  it('marks mixed multi-bar meters or groupings with an ellipsis', () => {
    const study = {
      ...newBlankStudy('guitar'),
      meters: [
        { beats: 7, unit: 8, groups: [3, 2, 2] },
        { beats: 7, unit: 8, groups: [2, 2, 3] },
      ],
    };
    expect(formatArrangementSummary(study)).toBe('7/8 … · 80 BPM');
  });

  it('prefers TAB bar meters when a TAB defines its own time signature', () => {
    const base = newBlankStudy('guitar');
    const tab = blankTab({ ...base, meters: [{ beats: 5, unit: 4, groups: [5] }] }, 'Score');
    const study = { ...base, tab };
    expect(formatArrangementSummary(study)).toBe('5/4 · 80 BPM');
  });
});

describe('formatPlaybackSummary', () => {
  it('shows active defaults cleanly for a blank exercise', () => {
    const study = newBlankStudy('guitar');
    expect(formatPlaybackSummary(study, t)).toBe('Loop · Play backing');
  });

  it('includes non-default count-in, repeats, advance position, transpose, and key change', () => {
    const study = {
      ...newBlankStudy('guitar'),
      countIn: 2,
      repeats: 4,
      click: true,
      echo: true,
      advancePosition: true,
      transpose: -2,
      rotation: 5,
    };
    expect(formatPlaybackSummary(study, t)).toBe(
      'Count-In 2 · Repetitions 4 · Loop · Click · Play backing · Listen and echo · Advance positions · Transpose -2 · Key change +5',
    );
  });
});
