import type { TabReaderPractice } from '../../audio/guitarSynth';
import { STUDIO_TICKS_PER_WHOLE } from '../../domain/studioMetronome';
import { studyPulses, type StudyTimeline } from '../../domain/studyTimeline';
import type { MetronomeMaterial } from '../../domain/studyTypes';

/** Keep pulse phase anchored to the written score when seeking or looping a passage.
 * Cache just the current bar so the audio scheduler does no grid work per column. */
export function tabReaderPulses(
  timeline: StudyTimeline, pattern: MetronomeMaterial,
): TabReaderPractice['pulsesForBar'] {
  let cachedIndex = -1;
  let pulses: ReturnType<TabReaderPractice['pulsesForBar']> = [];
  return barIndex => {
    if (cachedIndex === barIndex) return pulses;
    const bar = timeline.bars[barIndex];
    if (!bar) return [];
    const { meter, elapsedTicks, elapsedGroups } = bar;
    const duration = STUDIO_TICKS_PER_WHOLE * meter.beats / meter.unit;
    pulses = studyPulses(pattern, meter, elapsedTicks, elapsedGroups, timeline.tickStride)
      .map(({ tick, state }) => ({ tick, state, fraction: tick / duration }));
    cachedIndex = barIndex;
    return pulses;
  };
}
