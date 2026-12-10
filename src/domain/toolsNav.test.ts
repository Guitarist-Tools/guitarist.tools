import { describe, expect, it } from 'vitest';
import {
  isSameNavTarget,
  parseToolParam,
} from './toolsNav';

describe('toolsNav', () => {
  it('parses canonical and legacy ?tool= query values', () => {
    expect(parseToolParam('fretboard')).toBe('fretboard');
    expect(parseToolParam('caged')).toBe('fretboard');
    expect(parseToolParam('SCALES')).toBe('fretboard');
    expect(parseToolParam('metronome')).toBe('metronome');
    expect(parseToolParam('tuner')).toBe('tuner');
    expect(parseToolParam('unknown')).toBeNull();
    expect(parseToolParam(null)).toBeNull();
  });

  it('matches exact pathname + search for dirty navigation guard checks', () => {
    expect(isSameNavTarget('/tools?tool=fretboard', '/tools', '?tool=fretboard')).toBe(true);
    expect(isSameNavTarget('/tools', '/tools', '?tool=fretboard')).toBe(false);
    expect(isSameNavTarget('/tools', '/tools', '')).toBe(true);
    expect(isSameNavTarget('/', '/', '')).toBe(true);
  });
});
