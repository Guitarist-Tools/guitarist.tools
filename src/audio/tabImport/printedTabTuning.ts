import type { InstrumentFamily } from '../../domain/modes/types';
import {
  ALL_TUNING_PRESETS,
  getDefaultTuningForStringCount,
  getTuningConfigByPresetId,
  MAX_OPEN_STRING_MIDI,
  MIN_OPEN_STRING_MIDI,
  normalizeGuitarTuning,
  sameTuning,
  type GuitarStringCount,
  type GuitarTuningConfig,
} from '../../domain/tuning';

const NOTE_PC: Record<string, number> = {
  C: 0, 'C#': 1, DB: 1, D: 2, 'D#': 3, EB: 3, E: 4,
  F: 5, 'F#': 6, GB: 6, G: 7, 'G#': 8, AB: 8, A: 9, 'A#': 10, BB: 10, B: 11,
};

function normalizeSymbols(text: string): string {
  return text.replace(/♯/g, '#').replace(/♭/g, 'b').replace(/[–—−]/g, '-').trim();
}

/** Physical string order, top row first. Only infer octaves when none were printed. */
export function tuningFromStringLabels(
  labels: readonly string[],
  preferredInstrument: InstrumentFamily,
): GuitarTuningConfig | undefined {
  if (labels.length < 4 || labels.length > 8) return;
  const count = labels.length as GuitarStringCount;
  const notes: number[] = [];
  const octaves: number[] = [];
  for (const label of labels) {
    const match = /^([A-G][#b]?)(\d)?$/i.exec(normalizeSymbols(label));
    if (!match) return;
    const pc = NOTE_PC[match[1]!.toUpperCase()];
    if (pc === undefined) return;
    notes.push(pc);
    if (match[2]) octaves.push(Number(match[2]));
  }
  if (octaves.length !== 0 && octaves.length !== count) return;

  if (!octaves.length) {
    const preset = ALL_TUNING_PRESETS.find(p => p.stringCount === count &&
      p.midiNotes.every((midi, index) => midi % 12 === notes[index]));
    if (preset) return getTuningConfigByPresetId(preset.id) ?? undefined;
  }

  const instrument = count === 6 ? preferredInstrument : count < 6 ? 'bass' : 'guitar';
  const standard = getDefaultTuningForStringCount(count, instrument);
  const midiNotes = notes.map((pc, i) => {
    if (octaves.length) return 12 * (octaves[i]! + 1) + pc;
    const ref = standard.midiNotes[i]!;
    return ref + ((pc - ref % 12 + 18) % 12) - 6;
  });
  if (midiNotes.some(m => m < MIN_OPEN_STRING_MIDI || m > MAX_OPEN_STRING_MIDI)) return;
  if (!octaves.length && midiNotes.some((m, i) => i > 0 && m >= midiNotes[i - 1]!)) return;
  return normalizeGuitarTuning({ stringCount: count, midiNotes, ...(octaves.length ? {} : { instrument }) });
}

// A tuning header may have a preset name followed by the pitches in parentheses.
// Require complete tokens so a ninth note or trailing sharp cannot be silently dropped.
const PITCH_LIST = /(?:^|\(|:\s*)([A-G][#b]?\d?(?:[\s,/-]+[A-G][#b]?\d?){3,8})(?![\w#])/i;

function parseHeader(header: string, preferredInstrument: InstrumentFamily): GuitarTuningConfig | undefined {
  const count = Number(/\b([4-8])[- ]*strings?\b/i.exec(header)?.[1]);
  const instrument = /\bbass\b/i.test(header) ? 'bass' : preferredInstrument;
  const highFirst = /\bhigh[ -]+to[ -]+low\b/i.test(header);
  const body = header
    .replace(/^(?:[4-8][- ]*strings?\s*)?(?:bass|guitar)?\s*[:=]?\s*/i, '')
    .replace(/^\(?(high[ -]+to[ -]+low|low[ -]+to[ -]+high)\)?\s*[:=]?\s*/i, '');
  const list = PITCH_LIST.exec(body)?.[1];
  if (list) {
    const labels = list.split(/[\s,/-]+/);
    if (count && labels.length !== count) return;
    // Printed headers run low to high, while vertical staff labels run high to low.
    const descending = /\d/.test(list) && Number(labels[0]!.at(-1)) > Number(labels.at(-1)!.at(-1));
    return tuningFromStringLabels(highFirst || descending ? labels : labels.reverse(), instrument);
  }

  const compact = /^([A-G]{4,8})(?!\w)/.exec(body)?.[1];
  if (compact && (!count || compact.length === count)) {
    return tuningFromStringLabels(compact.split('').reverse(), instrument);
  }

  const name = body.split(/[|·(]/)[0]!.trim().toLowerCase();
  const matches = ALL_TUNING_PRESETS.filter(p => {
    if (count && p.stringCount !== count) return false;
    const base = p.name.split(' (')[0]!.toLowerCase();
    const parts = base.split(' ');
    return name === base || (parts.length === 2 && parts.includes('standard') && parts.reverse().join(' ') === name);
  });
  const preferred = matches.filter(p => (p.instrument ?? 'guitar') === instrument);
  const pool = preferred.length ? preferred : matches;
  return pool.length === 1 ? getTuningConfigByPresetId(pool[0]!.id) ?? undefined : undefined;
}

/** Read explicit tuning declarations or a standalone printed pitch list. */
export function printedTabTunings(text: string, preferredInstrument: InstrumentFamily): GuitarTuningConfig[] {
  const sections = normalizeSymbols(text).split(/\btuning\b\s*[:=]?\s*/i);
  const headers = sections.length > 1 ? sections.slice(1) : sections;
  return headers.flatMap(header => {
    const tuning = parseHeader(header.slice(0, 180), preferredInstrument);
    return tuning ? [tuning] : [];
  });
}

export function parseTuningLineFromText(
  text: string,
  preferredInstrument: InstrumentFamily = 'guitar',
): GuitarTuningConfig | undefined {
  const tunings = printedTabTunings(text, preferredInstrument);
  return tunings.every(t => sameTuning(tunings[0]!, t)) ? tunings[0] : undefined;
}
