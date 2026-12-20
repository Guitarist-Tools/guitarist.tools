import { parseBeatGroups } from './beatGroups';
import { meterTickStride, pulseDefaults, pulsesForMeter, type PulseOverride, type StudioPulse } from './studioMetronome';
import type { Meter, MetronomeMaterial } from './studyTypes';

export type GroupEntry = number[] | 'x' | '0';

export function parseGroupEntry(text: string, beats: number): GroupEntry | null {
  const command = text.trim().toLowerCase();
  if (command === 'x' || command === '0') return command;
  if (command === '1') return Array<number>(beats).fill(1);
  return parseBeatGroups(text, beats);
}

export function allPulsesNormal(pulses: readonly StudioPulse[], overrides: Readonly<Record<number, PulseOverride>>) {
  return pulses.length > 0 && pulses.every(pulse => overrides[pulse.tick] === 'normal');
}

export function clickMeter(meter: Meter, groupsByMeter?: MetronomeMaterial['groupsByMeter']): Meter {
  const groups = groupsByMeter?.[meter.beats + '/' + meter.unit];
  return groups && groups !== meter.groups ? { ...meter, groups } : meter;
}

/** Replace the dots on this grid. Leave group starts under the accent preset wherever possible. */
export function groupPulseEdits(
  entry: GroupEntry,
  pattern: Pick<MetronomeMaterial, 'note' | 'accent'> & { overrides: Readonly<Record<number, PulseOverride>> },
  meter: { unit: number; groups: readonly number[] },
  meters = [meter],
) {
  const defaults = pulseDefaults(pattern, meters);
  const edits: Record<number, PulseOverride> = {};
  const grid = pulsesForMeter(pattern, meter, 0, 0, meterTickStride(meters));
  for (const { tick, main } of grid) {
    if (entry === 'x') edits[tick] = 'normal';
    else if (entry === '0' || !main) edits[tick] = 'off';
    else {
      const { alwaysOn, alwaysAccent, varies } = defaults(meter, tick);
      if (!alwaysOn) edits[tick] = varies ? 'on' : alwaysAccent ? 'accent' : 'normal';
    }
  }
  return edits;
}
