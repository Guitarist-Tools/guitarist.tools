import {
  METRONOME_BPM_RANGE, STUDIO_ACCENT_INTERVALS, STUDIO_METERS, STUDIO_NOTES,
  studioMeter, studioPulses, studioTempoNote, subdivisionForStudioNote, withStudioAccent, withStudioPulseState,
} from '../domain/studioMetronome';
import { METRONOME_SOUNDS, type PracticeData } from '../domain/types';

const accents = ['bar', 'none', ...STUDIO_ACCENT_INTERVALS] as const;
const pulseStates = ['normal', 'accent', 'off'] as const;

export function getMetronome(data: PracticeData) {
  const { metronomeBpm, metronomePattern: pattern } = data.exercisePrefs.tools;
  return {
    bpm: metronomeBpm,
    sound: data.metronomeSound,
    accentSound: data.metronomeAccentSound ?? null,
    meter: pattern.meter,
    groups: studioMeter(pattern).groups,
    tempoNote: studioTempoNote(pattern.meter),
    note: pattern.note,
    accent: pattern.accent,
    pulses: studioPulses(pattern),
    choices: { bpm: METRONOME_BPM_RANGE, sounds: METRONOME_SOUNDS, meters: STUDIO_METERS, notes: STUDIO_NOTES, accents, pulseStates },
  };
}

function choice<T extends string | number>(value: unknown, options: readonly T[], field: string): T {
  const match = options.find((item) => item === value);
  if (match === undefined) throw new Error(`Choose ${field} from ${options.join(', ')}.`);
  return match;
}

export function setMetronome(data: PracticeData, args: Record<string, unknown>): PracticeData {
  const keys = Object.keys(args);
  const allowed = ['bpm', 'sound', 'accentSound', 'meter', 'note', 'accent', 'pulses', 'resetPulses'];
  if (!keys.length || keys.some((field) => !allowed.includes(field))) {
    throw new Error(`Supply one or more metronome settings: ${allowed.join(', ')}.`);
  }
  const tools = data.exercisePrefs.tools;
  const bpm = args.bpm === undefined ? tools.metronomeBpm : args.bpm;
  const { min, max } = METRONOME_BPM_RANGE;
  if (typeof bpm !== 'number' || !Number.isInteger(bpm) || bpm < min || bpm > max) {
    throw new Error(`bpm must be an integer from ${min} to ${max}.`);
  }
  const sound = args.sound === undefined ? data.metronomeSound : choice(args.sound, METRONOME_SOUNDS, 'sound');
  const accentSound = args.accentSound === undefined ? data.metronomeAccentSound
    : args.accentSound === null ? undefined : choice(args.accentSound, METRONOME_SOUNDS, 'accentSound');
  const current = tools.metronomePattern;
  const meter = args.meter === undefined ? current.meter : choice(args.meter, STUDIO_METERS, 'meter');
  const defaultNote = current.note === studioTempoNote(current.meter) ? studioTempoNote(meter) : current.note;
  const note = args.note === undefined ? defaultNote : choice(args.note, STUDIO_NOTES, 'note');
  if (args.resetPulses !== undefined && typeof args.resetPulses !== 'boolean') {
    throw new Error('resetPulses must be a boolean.');
  }
  let pattern = current;
  if (meter !== current.meter) pattern = { meter, note, accent: current.accent, overrides: {} };
  else if (note !== current.note || args.resetPulses) pattern = { ...current, note, overrides: {} };
  if (args.accent !== undefined && args.accent !== current.accent) {
    pattern = withStudioAccent(pattern, choice(args.accent, accents, 'accent'));
  }
  if (args.pulses !== undefined) {
    const available = new Set(studioPulses(pattern).map(({ tick }) => tick));
    if (!Array.isArray(args.pulses) || args.pulses.length > available.size) {
      throw new Error('Supply an array with at most one edit per pulse.');
    }
    for (const pulse of args.pulses) {
      if (!pulse || typeof pulse !== 'object' || Object.keys(pulse).length !== 2 || !available.delete(pulse.tick)) {
        throw new Error('Use distinct pulse ticks from get_metronome for this meter and note.');
      }
      pattern = withStudioPulseState(pattern, pulse.tick, choice(pulse.state, pulseStates, 'state'));
    }
  }
  const shared = note !== current.note ? subdivisionForStudioNote(note) : undefined;
  return {
    ...data,
    metronomeSound: sound,
    metronomeAccentSound: accentSound,
    ...(shared ? {
      metronomeSubdivision: shared,
      trackStudio: { ...data.trackStudio, smartMetronomeSubdivision: shared },
    } : {}),
    exercisePrefs: {
      ...data.exercisePrefs,
      tools: { ...tools, metronomeBpm: bpm, metronomePattern: pattern },
    },
  };
}
