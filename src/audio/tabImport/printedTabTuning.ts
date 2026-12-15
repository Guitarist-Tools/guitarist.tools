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

const HEADER_SCAN_LIMIT = 180;
const SINGLE_PITCH_TOKEN = /^[A-G][#b]?\d?$/i;
const PITCH_SEPARATOR = /[\s,/-]+/;
const COMPACT_TUNING_PATTERN = /^([A-G]{4,8})$/;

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

function parseStandalonePitchList(text: string): string[] | undefined {
  const trimmed = text.trim();
  if (!trimmed || !PITCH_SEPARATOR.test(trimmed)) return undefined;
  const tokens = trimmed.split(PITCH_SEPARATOR);
  if (tokens.length < 4 || tokens.length > 8) return undefined;
  return tokens.every((token) => SINGLE_PITCH_TOKEN.test(token)) ? tokens : undefined;
}

function extractPitchListFromBody(body: string, explicitKeyword: boolean): string[] | undefined {
  if (!explicitKeyword) return parseStandalonePitchList(body);

  for (const match of body.matchAll(/\(([^()]+)\)/g)) {
    const inside = parseStandalonePitchList(match[1]!);
    if (inside) return inside;
  }
  return parseStandalonePitchList(body.split('(')[0]!);
}

function parseCompactTuning(
  body: string,
  count: number,
  highFirst: boolean,
  instrument: InstrumentFamily,
): GuitarTuningConfig | undefined {
  const match = COMPACT_TUNING_PATTERN.exec(body.split('(')[0]!.trim());
  if (!match) return undefined;
  const compact = match[1]!;
  if (count && compact.length !== count) return undefined;
  const chars = compact.split('');
  return tuningFromStringLabels(highFirst ? chars : [...chars].reverse(), instrument);
}

function presetBaseName(presetName: string): string {
  return normalizeSymbols(presetName).split(' (')[0]!.toLowerCase();
}

function matchesPresetName(presetName: string, name: string, fullName: string): boolean {
  const normalizedFull = normalizeSymbols(presetName).toLowerCase();
  if (normalizedFull === fullName) return true;
  const base = presetBaseName(presetName);
  if (base === name) return true;
  const parts = base.split(' ');
  return parts.length === 2 && parts.includes('standard') && [...parts].reverse().join(' ') === name;
}

function matchNamedPreset(
  body: string,
  count: number,
  instrument: InstrumentFamily,
): GuitarTuningConfig | undefined {
  const fullName = body.trim().toLowerCase();
  const name = fullName.split('(')[0]!.trim();
  if (!name) return undefined;

  const matches = ALL_TUNING_PRESETS.filter(
    (preset) => (!count || preset.stringCount === count) && matchesPresetName(preset.name, name, fullName),
  );
  if (!matches.length) return undefined;

  const preferred = matches.filter((preset) => (preset.instrument ?? 'guitar') === instrument);
  let pool = preferred.length ? preferred : matches;
  if (pool.length > 1 && !count) {
    if (fullName !== name) {
      const fullMatches = pool.filter((preset) => normalizeSymbols(preset.name).toLowerCase() === fullName);
      if (fullMatches.length) pool = fullMatches;
    }
    if (pool.length > 1) {
      const defaultCount: GuitarStringCount = instrument === 'bass' ? 4 : 6;
      const defaultMatches = pool.filter((preset) => preset.stringCount === defaultCount);
      if (defaultMatches.length) pool = defaultMatches;
    }
    if (pool.length > 1) {
      const exactMatches = pool.filter((preset) => presetBaseName(preset.name) === name);
      if (exactMatches.length) pool = exactMatches;
    }
  }
  return pool.length === 1 ? getTuningConfigByPresetId(pool[0]!.id) ?? undefined : undefined;
}

function parseHeader(
  header: string,
  preferredInstrument: InstrumentFamily,
  explicitKeyword: boolean,
): GuitarTuningConfig | undefined {
  const count = Number(/\b([4-8])[- ]*strings?\b/i.exec(header)?.[1]);
  const instrument: InstrumentFamily = /\bbass\b/i.test(header)
    ? 'bass'
    : /\bguitar\b/i.test(header)
      ? 'guitar'
      : preferredInstrument;
  const highFirst = /\bhigh[ -]+to[ -]+low\b/i.test(header);
  const body = header
    .replace(/^(?:(?:[4-8][- ]*strings?|\b(?:bass|guitar)\b)\s*[:=]?\s*){1,2}/i, '')
    .replace(/^\(?(?:high[ -]+to[ -]+low|low[ -]+to[ -]+high)\)?\s*[:=]?\s*/i, '')
    .trim();
  if (!body) return undefined;

  const labels = extractPitchListFromBody(body, explicitKeyword);
  if (labels) {
    if (count && labels.length !== count) return undefined;
    // Printed headers run low to high, while vertical staff labels run high to low.
    const hasOctaves = labels.some((label) => /\d$/.test(label));
    const descending = hasOctaves && Number(labels[0]!.at(-1)) > Number(labels.at(-1)!.at(-1));
    return tuningFromStringLabels(highFirst || descending ? labels : [...labels].reverse(), instrument);
  }

  if (!explicitKeyword) return undefined;
  return parseCompactTuning(body, count, highFirst, instrument) ?? matchNamedPreset(body, count, instrument);
}

/** Read explicit tuning declarations or a standalone printed pitch list. */
export function printedTabTunings(text: string, preferredInstrument: InstrumentFamily): GuitarTuningConfig[] {
  const normalized = normalizeSymbols(text);
  const sections = normalized.split(/\btuning\b\s*[:=]?\s*/i);
  const hasExplicitKeyword = sections.length > 1;
  const headers = hasExplicitKeyword
    ? sections.slice(1).map((section) => section.split(/[·|\r\n]/)[0]!.slice(0, HEADER_SCAN_LIMIT).trim())
    : normalized.split(/[·|\r\n]+/).map((segment) => segment.slice(0, HEADER_SCAN_LIMIT).trim());
  return headers.flatMap((header) => {
    if (!header) return [];
    const tuning = parseHeader(header, preferredInstrument, hasExplicitKeyword);
    return tuning ? [tuning] : [];
  });
}

export function parseTuningLineFromText(
  text: string,
  preferredInstrument: InstrumentFamily = 'guitar',
): GuitarTuningConfig | undefined {
  const tunings = printedTabTunings(text, preferredInstrument);
  return tunings.length > 0 && tunings.every((t) => sameTuning(tunings[0]!, t)) ? tunings[0] : undefined;
}
