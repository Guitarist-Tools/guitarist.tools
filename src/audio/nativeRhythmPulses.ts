import { STUDIO_NOTE_TICKS, STUDIO_TICKS_PER_WHOLE, studioPulses } from '../domain/studioMetronome';
import type { MetronomeMaterial } from '../domain/studyTypes';
import { fourBeatPattern } from './trainerPulse';

/** Encode a complete 4/4 Studio cycle for the native audio thread. The existing
 * ClickVoice tiers are offset by one so 0 is silence. An empty array restores
 * the native trainer's simple subdivision. */
export function nativeRhythmPulses(value?: MetronomeMaterial): number[] {
  const pattern = fourBeatPattern(value);
  if (!pattern) return [];
  const note = STUDIO_NOTE_TICKS[pattern.note];
  const accent = typeof pattern.accent === 'number' ? pattern.accent : 1;
  const cycle: number[] = [];
  let bar = 0;
  do {
    const pulses = Array<number>(STUDIO_TICKS_PER_WHOLE).fill(0);
    for (const { tick, main, state } of studioPulses(pattern, bar)) {
      if (state !== 'off') pulses[tick] = state === 'accent' ? 3 : main ? 2 : 1;
    }
    cycle.push(...pulses);
    bar++;
  } while (cycle.length % note !== 0 || bar * 4 % accent !== 0);
  return cycle;
}
