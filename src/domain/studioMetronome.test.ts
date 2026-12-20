import { describe, expect, it } from 'vitest';
import { groupPulseEdits } from './metronomeGroups';
import {
  DEFAULT_STUDIO_METRONOME_PATTERN, STUDIO_METERS, STUDIO_NOTES, STUDIO_NOTE_TICKS,
  normalizeStudioPattern, studioBarTicks, studioMeter, studioNotesPerBeat, studioPulses, studioTempoNote,
  withStudioAccent, withStudioPulseState,
  type StudioMeter, type StudioMetronomePattern,
} from './studioMetronome';

const pattern = (options: Partial<StudioMetronomePattern>) =>
  ({ ...DEFAULT_STUDIO_METRONOME_PATTERN, ...options });

describe('Studio pulse grid', () => {
  it.each<[StudioMeter, number[], number]>([
    ['3/8', [0, 12, 24], 12],
    ['6/8', [0, 36], 36],
    ['7/8', [0, 24, 48], 12],
    ['9/8', [0, 36, 72], 36],
    ['12/8', [0, 36, 72, 108], 36],
    ['5/4', [0, 24, 48, 72, 96], 24],
  ])('groups %s into its main pulses and uses the written tempo unit', (meter, mainTicks, unit) => {
    const pulses = studioPulses(pattern({ meter, note: 'half' }));
    expect(pulses.filter((pulse) => pulse.main).map((pulse) => pulse.tick)).toEqual(mainTicks);
    expect(STUDIO_NOTE_TICKS[studioTempoNote(meter)]).toBe(unit);
    if (meter.endsWith('/8')) {
      for (let tick = 0; tick < studioBarTicks(meter); tick += 12) {
        expect(pulses.some((pulse) => pulse.tick === tick)).toBe(true);
      }
    }
  });

  it('keeps custom groups through reloads, pulse edits and accent changes', () => {
    const p = normalizeStudioPattern({ meter: '7/8', groups: [3, 2, 2], note: 'eighth', accent: 1 });
    expect(studioMeter(p)).toEqual({ unit: 8, groups: [3, 2, 2] });
    expect(studioPulses(p).filter(pulse => pulse.state === 'accent').map(pulse => pulse.tick))
      .toEqual([0, 36, 60]);
    const muted = withStudioPulseState(p, 36, 'off');
    expect(withStudioPulseState(muted, 36, 'accent')).toEqual(p);
    const sparse = { ...p, note: 'half', accent: 'none', overrides: { 24: 'accent', 36: 'normal' } } as const;
    expect(withStudioAccent(sparse, 1).overrides).toEqual({ 24: 'normal', 36: 'accent' });
  });

  it('retains every other accent across 7/8 bars even when the note value is a quarter', () => {
    const groups = [3, 2, 2];
    const p = pattern({ meter: '7/8', groups, note: 'quarter', accent: 2 });
    const apply = (entry: number[] | 'x') => ({ ...p, overrides: groupPulseEdits(entry, p, studioMeter(p)) });
    const grouped = normalizeStudioPattern(apply(groups));
    const filled = withStudioAccent(apply('x'), 2);
    for (const value of [grouped, filled]) {
      const accents = (bar: number) => studioPulses(value, bar).filter(p => p.state === 'accent').map(p => p.tick);
      expect(accents(0)).toEqual([0, 60]);
      expect(accents(1)).toEqual([36]);
    }
  });

  it('carries interval accents across the custom number of groups per bar', () => {
    const p = pattern({ meter: '6/8', groups: [2, 2, 2], note: 'eighth', accent: 2 });
    const accents = (bar: number) => studioPulses(p, bar).filter(p => p.state === 'accent').map(p => p.tick);
    expect(accents(0)).toEqual([0, 48]);
    expect(accents(1)).toEqual([24]);
  });

  it('discards malformed saved groups while keeping the meter and dot edits', () => {
    const p = pattern({ meter: '7/8', note: 'eighth', overrides: { 12: 'off' } });
    for (const groups of [null, '3+2+2', [], [7, 0], [8, -1], [1.5, 5.5], ['7'], [3, 2], [4, 4]]) {
      const saved = normalizeStudioPattern({ ...p, groups });
      expect(saved).toEqual(p);
      expect(studioMeter(saved).groups).toEqual([2, 2, 3]);
    }
  });

  it('keeps every note value evenly spaced across bar lines in every meter', () => {
    expect(STUDIO_NOTES.map((note) => STUDIO_NOTE_TICKS[note])).toEqual([48, 36, 24, 18, 12, 9, 8, 6, 4]);
    for (const meter of STUDIO_METERS) {
      const barTicks = studioBarTicks(meter);
      for (const note of STUDIO_NOTES) {
        const p = pattern({ meter, note });
        const positions = studioPulses(p).map((pulse) => pulse.tick);
        const sounded: number[] = [];
        for (let bar = 0; bar < 4; bar++) {
          const pulses = studioPulses(p, bar);
          expect(pulses.map((pulse) => pulse.tick)).toEqual(positions);
          for (const pulse of pulses) {
            if (pulse.state !== 'off') sounded.push(bar * barTicks + pulse.tick);
          }
        }
        const step = STUDIO_NOTE_TICKS[note];
        expect(sounded).toEqual(Array.from({ length: Math.ceil(4 * barTicks / step) }, (_, i) => i * step));
      }
    }
  });

  it('counts accent intervals across bars and gives edited dots priority over presets', () => {
    const p = pattern({ meter: '6/8', note: 'eighth', accent: 3 });
    const accentTicks = [0, 1, 2].flatMap((bar) => studioPulses(p, bar)
      .filter((pulse) => pulse.state === 'accent').map((pulse) => bar * 72 + pulse.tick));
    expect(accentTicks).toEqual([0, 108]);
    const manual = studioPulses({ ...p, overrides: { 0: 'off', 12: 'accent' } });
    expect(manual.slice(0, 3).map((pulse) => pulse.state)).toEqual(['off', 'accent', 'normal']);
    expect(studioPulses(pattern({ accent: 'none' })).every((pulse) => pulse.state === 'normal')).toBe(true);
    const customDownbeat = studioPulses(pattern({ overrides: { 0: 'normal' } }));
    expect(customDownbeat[0]?.state).toBe('normal');
  });

  it('averages audible notes over the complete cycle, respecting manual edits and the tempo unit', () => {
    const dotted = pattern({ note: 'dotted-quarter' });
    expect(studioNotesPerBeat(dotted) * 120 / 60).toBeCloseTo(4 / 3);
    const edited = { ...dotted, overrides: { 0: 'off', 12: 'normal' } } as const;
    expect(studioNotesPerBeat(edited) * 120 / 60).toBe(1.5);
    expect(studioNotesPerBeat(pattern({ meter: '6/8', note: 'eighth' }))).toBe(3);
    expect(studioNotesPerBeat(pattern({ overrides: { 0: 'off', 24: 'off', 48: 'off', 72: 'off' } }))).toBe(0);
  });

  it('accents every audible main beat while preserving rests and the selected note spacing', () => {
    const compound = normalizeStudioPattern({ meter: '6/8', note: 'eighth', accent: 1 });
    expect(compound.accent).toBe(1);
    expect(studioPulses(compound, 1).map((pulse) => pulse.state))
      .toEqual(['accent', 'normal', 'normal', 'accent', 'normal', 'normal']);

    const halfNotes = withStudioAccent(pattern({ note: 'half', overrides: { 24: 'normal', 48: 'off' } }), 1);
    expect(studioPulses(halfNotes).map((pulse) => pulse.state)).toEqual(['accent', 'accent', 'off', 'off']);
    const changedDot = { ...halfNotes, overrides: { ...halfNotes.overrides, 0: 'normal' } } as const;
    expect(studioPulses(changedDot)[0]?.state).toBe('normal');
  });

  it('migrates old note and meter choices and keeps only valid per-dot overrides', () => {
    expect(normalizeStudioPattern(undefined)).toEqual(DEFAULT_STUDIO_METRONOME_PATTERN);
    expect(normalizeStudioPattern(null, 7, 3)).toEqual(pattern({ meter: '7/4', note: 'eighth-triplet' }));
    expect(normalizeStudioPattern(null, 6.8, 4).meter).toBe('7/4');
    expect(normalizeStudioPattern(null, NaN, 4).meter).toBe('4/4');
    expect(normalizeStudioPattern({ meter: '7/8', note: 'half', accent: 6,
      overrides: { 0: 'off', 12: 'accent', 24: 'invalid', 100000: 'normal' } }))
      .toEqual(pattern({ meter: '7/8', note: 'half', accent: 6, overrides: { 0: 'off', 12: 'accent' } }));
  });

  it('preserves silenced and hand-enabled dots when a new preset changes emphasis', () => {
    const steady = pattern({ note: 'half', overrides: { 0: 'off', 24: 'accent', 48: 'accent', 72: 'normal' } });
    const plain = withStudioAccent(steady, 'none');
    expect(plain.overrides).toEqual({ 0: 'off', 24: 'normal', 72: 'normal' });
    expect(studioPulses(plain).map((pulse) => pulse.state)).toEqual(['off', 'normal', 'normal', 'normal']);

    // Bar-invariant accents ('bar' at tick 0, and interval 2 in 4/4) stay accented on manually touched cross-bar dots.
    const downbeatCrossed = withStudioAccent(pattern({ note: 'dotted-quarter', accent: 'none', overrides: { 0: 'normal' } }), 'bar');
    expect(downbeatCrossed.overrides).toEqual({ 0: 'accent' });
    expect(studioPulses(downbeatCrossed, 0)[0]?.state).toBe('accent');
    expect(studioPulses(downbeatCrossed, 1)[0]?.state).toBe('accent');

    const evenCrossed = withStudioAccent(pattern({ note: 'dotted-quarter', overrides: { 0: 'normal', 24: 'accent' } }), 2);
    expect(evenCrossed.overrides).toEqual({ 0: 'accent', 24: 'normal' });
    expect(studioPulses(evenCrossed, 1)[0]?.state).toBe('accent');

    // Bar-varying interval accents (2 in 3/4 half notes, or 3 in 4/4 dotted quarters) normalize touched cross-bar dots to normal.
    const alternating = withStudioAccent(pattern({ meter: '3/4', note: 'half', overrides: { 0: 'accent' } }), 2);
    expect(alternating.overrides).toEqual({ 0: 'normal' });
    expect(studioPulses(alternating, 1)[0]?.state).toBe('normal');

    const threeInFour = withStudioAccent(pattern({ meter: '4/4', note: 'dotted-quarter', overrides: { 0: 'accent' } }), 3);
    expect(threeInFour.overrides).toEqual({ 0: 'normal' });

    // Non-onset hand-enabled main beats also follow bar-invariant intervals (beat 4 in 6/4 half notes under interval 3).
    const sixFour = withStudioAccent(pattern({ meter: '6/4', note: 'half', overrides: { 72: 'normal' } }), 3);
    expect(sixFour.overrides).toEqual({ 72: 'accent' });
  });

  it('drops redundant overrides when a pulse is cycled back to its unedited state', () => {
    const base = pattern({});
    const accented = withStudioPulseState(base, 24, 'accent');
    expect(accented.overrides).toEqual({ 24: 'accent' });
    const muted = withStudioPulseState(accented, 24, 'off');
    expect(muted.overrides).toEqual({ 24: 'off' });
    const restored = withStudioPulseState(muted, 24, 'normal');
    expect(restored.overrides).toEqual({});

    // Off-beat default ('off' in 4/4 half notes) cleans up when returned to 'off'.
    const halfEnabled = withStudioPulseState(pattern({ note: 'half' }), 24, 'normal');
    expect(halfEnabled.overrides).toEqual({ 24: 'normal' });
    expect(withStudioPulseState(halfEnabled, 24, 'off').overrides).toEqual({});

    // Cross-bar note values and bar-varying accents keep explicit overrides because defaults vary across bars.
    const crossed = withStudioPulseState(pattern({ note: 'dotted-quarter' }), 0, 'accent');
    expect(crossed.overrides).toEqual({ 0: 'accent' });
    const shiftingAccent = withStudioPulseState(pattern({ accent: 3 }), 0, 'accent');
    expect(shiftingAccent.overrides).toEqual({ 0: 'accent' });

    // Unknown ticks are ignored safely.
    expect(withStudioPulseState(base, 999, 'off')).toBe(base);
  });
});
