import { clickMeter, groupPulseEdits, type GroupEntry } from './metronomeGroups';
import { meterTickStride, pulseDefaults, type PulseOverride, type StudioPulseState } from './studioMetronome';
import { studyMeterAt } from './studyTimeline';
import type { Meter, MetronomeMaterial, Study } from './studyTypes';
import { validMeter } from './studyValidation';

export const meterKey = (meter: Meter) => meter.beats + '/' + meter.unit;

export function withStudyGroups(
  pattern: MetronomeMaterial, meter: Meter, entry: GroupEntry, study?: Study,
): MetronomeMaterial {
  const key = meterKey(meter);
  const groupsByMeter = Array.isArray(entry) ? { ...pattern.groupsByMeter, [key]: entry } : pattern.groupsByMeter;
  const active = clickMeter(meter, groupsByMeter);
  const meters = writtenMeters(study, active, groupsByMeter);
  const current = { ...pattern, overrides: pattern.overrides[key] ?? {} };
  const edits = groupPulseEdits(entry, current, active, [...meters.values()].flat());
  return { ...pattern, groupsByMeter, overrides: { ...pattern.overrides, [key]: edits } };
}

/** Include different beat groupings of the same signature, even when editing a single bar. */
export function writtenMeters(study?: Study, current?: Meter, groupsByMeter?: MetronomeMaterial['groupsByMeter']) {
  const meters = new Map<string, Meter[]>();
  const seen = new Set<string>();
  const add = (written: Meter) => {
    const meter = clickMeter(written, groupsByMeter);
    const key = meterKey(meter);
    const grouping = key + ':' + meter.groups.join('+');
    if (seen.has(grouping)) return;
    seen.add(grouping);
    const matches = meters.get(key);
    if (matches) matches.push(meter);
    else meters.set(key, [meter]);
  };
  if (current) add(current);
  if (study) {
    const count = study.tab?.bars.length ?? study.meters.length;
    for (let i = 0; i < count; i++) {
      const meter = studyMeterAt(study, i);
      if (validMeter(meter)) add(meter);
    }
  }
  return meters;
}

/** Study-wide tick stride across all written meters so mixed-meter fixed notes share one grid. */
export function studyTickStride(study?: Study, current?: Meter): number | undefined {
  if (!study) return undefined;
  const stride = meterTickStride([...writtenMeters(study, current).values()].flat());
  return stride > 0 ? stride : undefined;
}

export function withStudyPulseState(
  pattern: MetronomeMaterial, meter: Meter, tick: number, state: StudioPulseState, study?: Study,
): MetronomeMaterial {
  const meters = writtenMeters(study, meter, pattern.groupsByMeter);
  const defaults = pulseDefaults(pattern, [...meters.values()].flat());
  const key = meterKey(meter);
  const overrides = { ...pattern.overrides };
  const dots = { ...overrides[key] };
  if (meters.get(key)!.every(m => defaults(m, tick).stableState === state)) delete dots[tick];
  else dots[tick] = state;
  if (Object.keys(dots).length) overrides[key] = dots;
  else delete overrides[key];
  return { ...pattern, overrides };
}

/** A new accent preset replaces manual emphasis but preserves which dots sound. */
export function withStudyAccent(
  pattern: MetronomeMaterial, meter: Meter, accent: MetronomeMaterial['accent'], study?: Study,
): MetronomeMaterial {
  const meters = writtenMeters(study, meter, pattern.groupsByMeter);
  const defaults = pulseDefaults({ note: pattern.note, accent }, [...meters.values()].flat());
  const overrides = { ...pattern.overrides };
  for (const [key, edits] of Object.entries(pattern.overrides)) {
    const matches = meters.get(key);
    if (!matches) continue;
    const dots: Record<number, PulseOverride> = {};
    for (const [rawTick, state] of Object.entries(edits)) {
      const tick = Number(rawTick);
      if (state === 'off') dots[tick] = state;
      else {
        const pulses = matches.map(m => defaults(m, tick));
        if (!pulses.every(p => p.alwaysOn)) {
          dots[tick] = pattern.groupsByMeter?.[key] && pulses.some(p => p.varies) ? 'on'
            : pulses.every(p => p.alwaysAccent) ? 'accent' : 'normal';
        }
      }
    }
    if (Object.keys(dots).length) overrides[key] = dots;
    else delete overrides[key];
  }
  return { ...pattern, accent, overrides };
}
