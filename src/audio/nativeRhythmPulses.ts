import {
  STUDIO_ACCENT_INTERVALS,
  STUDIO_NOTE_TICKS,
  STUDIO_TICKS_PER_WHOLE,
  studioMeter,
  studioPulses,
} from '../domain/studioMetronome';
import type { MetronomeMaterial } from '../domain/studyTypes';
import { allPulsesNormal } from '../domain/metronomeGroups';
import { fourBeatPattern } from './trainerPulse';

const MAX_CYCLE_BARS = 15;

/** Encode a complete 4/4 Studio cycle for the native audio thread. The existing
 * ClickVoice tiers are offset by one so 0 is silence. An empty array restores
 * the native trainer's simple subdivision. */
export function nativeRhythmPulses(value?: MetronomeMaterial): number[] {
  const pattern = fourBeatPattern(value);
  if (!pattern) return [];
  const note = STUDIO_NOTE_TICKS[pattern.note];
  if (!Number.isInteger(note) || note <= 0) return [];
  const accent = typeof pattern.accent === 'number'
    ? (STUDIO_ACCENT_INTERVALS.includes(pattern.accent) ? pattern.accent : 0)
    : pattern.accent === 'bar' || pattern.accent === 'none' ? 1 : 0;
  if (accent <= 0) return [];
  const groupsPerBar = studioMeter(pattern).groups.length;
  const cycle: number[] = [];
  let bar = 0;
  do {
    const pulses = Array<number>(STUDIO_TICKS_PER_WHOLE).fill(0);
    const grid = studioPulses(pattern, bar);
    const uniform = allPulsesNormal(grid, pattern.overrides);
    for (const { tick, main, state } of grid) {
      if (state !== 'off') pulses[tick] = state === 'accent' ? 3 : uniform || main ? 2 : 1;
    }
    cycle.push(...pulses);
    bar++;
  } while ((cycle.length % note !== 0 || (bar * groupsPerBar) % accent !== 0) && bar < MAX_CYCLE_BARS);
  return cycle;
}
