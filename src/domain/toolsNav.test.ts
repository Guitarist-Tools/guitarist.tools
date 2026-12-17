import { describe, expect, it } from 'vitest';
import {
  isNavItemActive,
  isSameNavTarget,
  isTunerRouteActive,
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

  it('distinguishes /tools?tool=tuner from /tools so mobile nav highlights only one item', () => {
    expect(isTunerRouteActive('/tools', '?tool=tuner')).toBe(true);
    expect(isTunerRouteActive('/tools', '?view=compact&tool=tuner')).toBe(true);
    expect(isTunerRouteActive('/tools', '')).toBe(false);
    expect(isTunerRouteActive('/tools', '?tool=metronome')).toBe(false);
    expect(isTunerRouteActive('/settings', '?tool=tuner')).toBe(false);

    expect(isNavItemActive('/tools', '/tools', '', { excludeTunerQuery: true })).toBe(true);
    expect(isNavItemActive('/tools?tool=tuner', '/tools', '')).toBe(false);

    expect(isNavItemActive('/tools', '/tools', '?tool=metronome', { excludeTunerQuery: true })).toBe(true);
    expect(isNavItemActive('/tools?tool=tuner', '/tools', '?tool=metronome')).toBe(false);

    expect(isNavItemActive('/tools', '/tools', '?tool=tuner', { excludeTunerQuery: true })).toBe(false);
    expect(isNavItemActive('/tools?tool=tuner', '/tools', '?tool=tuner')).toBe(true);

    expect(isNavItemActive('/', '/', '', { end: true, excludeTunerQuery: true })).toBe(true);
    expect(isNavItemActive('/', '/tools', '', { end: true, excludeTunerQuery: true })).toBe(false);
  });
});
