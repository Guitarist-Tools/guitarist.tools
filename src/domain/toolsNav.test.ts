import { describe, expect, it } from 'vitest';
import {
  SCALE_EXPLORER_NAV_TO,
  isSameNavTarget,
  isSidebarNavItemActive,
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

  it('keeps Scale Explorer and Tools sidebar links mutually exclusive in Advanced mode', () => {
    // Visiting /tools?tool=fretboard highlights Scale Explorer ONLY, not Tools
    expect(isSidebarNavItemActive(SCALE_EXPLORER_NAV_TO, '/tools', '?tool=fretboard', true)).toBe(true);
    expect(isSidebarNavItemActive('/tools', '/tools', '?tool=fretboard', true)).toBe(false);

    // Legacy ?tool=caged also resolves to Scale Explorer ONLY
    expect(isSidebarNavItemActive(SCALE_EXPLORER_NAV_TO, '/tools', '?tool=caged', true)).toBe(true);
    expect(isSidebarNavItemActive('/tools', '/tools', '?tool=caged', true)).toBe(false);

    // Visiting /tools, /tools?tool=metronome, or /tools?tool=tuner highlights Tools ONLY
    for (const search of ['', '?tool=metronome', '?tool=tuner']) {
      expect(isSidebarNavItemActive(SCALE_EXPLORER_NAV_TO, '/tools', search, true)).toBe(false);
      expect(isSidebarNavItemActive('/tools', '/tools', search, true)).toBe(true);
    }

    // In Classic mode (Scale Explorer not exposed), /tools is active for all /tools routes
    expect(isSidebarNavItemActive('/tools', '/tools', '?tool=fretboard', false)).toBe(true);
    expect(isSidebarNavItemActive(SCALE_EXPLORER_NAV_TO, '/tools', '?tool=fretboard', false)).toBe(false);
  });

  it('matches exact pathname + search for dirty navigation guard checks', () => {
    expect(isSameNavTarget('/tools?tool=fretboard', '/tools', '?tool=fretboard')).toBe(true);
    expect(isSameNavTarget('/tools', '/tools', '?tool=fretboard')).toBe(false);
    expect(isSameNavTarget('/tools', '/tools', '')).toBe(true);
    expect(isSameNavTarget('/', '/', '')).toBe(true);
  });
});
