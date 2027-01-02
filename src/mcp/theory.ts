import {
  bassPitchClass, canOmitRoot, CHORD_QUALITIES, formatChordNote, formatChordRoot, formatChordSymbol,
  formatFretTab, getChordIntervalLabel, getChordQuality, validRootPolicy,
  type ChordLayer, type ChordSpec, type Fret,
} from '../domain/chordCatalog';
import { colorVariantsForMelody, setRootless } from '../domain/chordColors';
import { parseChordSpec, type ChordSequence, type SequenceChord } from '../domain/chordSequence';
import { findChordVoicings, followNotesCost } from '../domain/chordVoicings';
import type { AccidentalStyle } from '../domain/exercisePrefs';
import { handSpanSummary } from '../domain/handSpan';
import type { FretCountOption, ResolvedWorkspaceMode } from '../domain/modes/types';
import {
  BEBOP_BLUES_SCALES, PENTATONIC_SCALES, resolveHarmonicCollection, SCALE_FAMILIES,
  SYMMETRIC_SCALES, type HarmonicSelection, type ResolvedHarmonicCollection,
} from '../domain/scaleCatalog';
import {
  gripPitches, solveVoicings, validVoicingOptions, voiceMotion,
  type MelodyTarget, type VoicingOptions,
} from '../domain/sequenceVoicings';
import { SCALE_EXPLORER_NAV_TO } from '../domain/toolsNav';
import {
  getTuningStringLabels, MAX_OPEN_STRING_MIDI, MIN_OPEN_STRING_MIDI, normalizeGuitarTuning,
  type GuitarStringCount, type GuitarTuningConfig,
} from '../domain/tuning';
import type { PracticeData } from '../domain/types';
import { identifyVoicingFamilies, type VoicingFamilyKind } from '../domain/voicingFamily';
import { getVoicingGroup } from '../domain/vSystem';
import {
  assertArgumentKeys, boundedInteger, McpToolError, objectField, optionalInteger, optionalString,
} from './arguments';

type TheoryPreferences = Pick<PracticeData, 'guitarTuning' | 'exercisePrefs' | 'handSpan'>;

const PITCH_CLASSES: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NOTE_TEXT = '[A-G](?:[#♯b♭]{1,2}|(?:[ -](?:flat|sharp)){1,2})?';
const NOTE_FULL_PATTERN = new RegExp(`^(${NOTE_TEXT})$`, 'i');
const NOTE_PATTERN = /^([A-G])([#♯b♭]{0,2})$/i;
const NOTE_WITH_OCTAVE_PATTERN = /^([A-G])([#♯b♭]{0,2})(-?\d+)$/i;
const SCALE_WITH_ROOT = new RegExp(`^(${NOTE_TEXT})\\s+(.+)$`, 'i');
const CHORD_WITH_ROOT = new RegExp(`^(${NOTE_TEXT})\\s*(.*)$`, 'i');
const MAX_CHORD_TEXT_LEN = 128;
const MAX_NOTE_TEXT_LEN = 32;

function optionalBoundedString(value: unknown, fieldName: string, maxLen: number): string | undefined {
  const str = optionalString(value, fieldName);
  if (str !== undefined && str.length > maxLen) {
    throw new McpToolError(`${fieldName} must be at most ${maxLen} characters.`);
  }
  return str;
}

function truncateEcho(text: string): string {
  return text.length > 64 ? `${text.slice(0, 64)}…` : text;
}
const VALID_VOICING_FAMILIES = new Set<string>(['drop2', 'drop3', 'shell', 'quartal']);
const CHORD_SPEC_KEYS = ['rootPc', 'quality', 'inversion', 'spacing', 'rootless', 'bassPc', 'lower'] as const;
const CHORD_LAYER_KEYS = ['rootPc', 'quality'] as const;
const SOLVE_ITEM_KEYS = ['chord', 'spec', 'topNote', 'topMidi', 'followNotes', 'autoExtend', 'lockBass', 'lockGrip'] as const;
const SOLVE_OPTION_KEYS = [
  'spacing', 'bass', 'bassMotion', 'voicingFamily', 'root', 'extensions',
  'priority', 'loop', 'range', 'strings', 'maxProposals',
] as const;

function parsePitchClass(note: string, name: string): number {
  const symbol = note.trim().replace(/[ -]flat/gi, 'b').replace(/[ -]sharp/gi, '#');
  const match = NOTE_PATTERN.exec(symbol);
  if (!match) throw new McpToolError(`${name} must be a note such as D, F# or Bb.`);
  const natural = PITCH_CLASSES[match[1]!.toUpperCase()]!;
  const offsets = [...match[2]!].reduce((sum, accidental) => sum + ('#♯'.includes(accidental) ? 1 : -1), 0);
  return (natural + offsets + 12) % 12;
}

/** Parse either an integer MIDI pitch (0..127) or a scientific pitch string such as F#5 or Bb3. */
export function parseNoteMidi(value: unknown, fieldName: string): number {
  if (typeof value === 'number') {
    return boundedInteger(value, fieldName, 0, 127);
  }
  if (typeof value !== 'string') {
    throw new McpToolError(`${fieldName} must be a MIDI integer (0–127) or a scientific pitch string such as F#5 or Bb3.`);
  }
  if (value.length > MAX_NOTE_TEXT_LEN) {
    throw new McpToolError(`${fieldName} must be at most ${MAX_NOTE_TEXT_LEN} characters.`);
  }
  const symbol = value.trim().replace(/[ -]flat/gi, 'b').replace(/[ -]sharp/gi, '#');
  const match = NOTE_WITH_OCTAVE_PATTERN.exec(symbol);
  if (!match) {
    throw new McpToolError(`${fieldName} must include a note name and octave such as C4, F#5, or Bb3.`);
  }
  const natural = PITCH_CLASSES[match[1]!.toUpperCase()]!;
  const offsets = [...match[2]!].reduce((sum, accidental) => sum + ('#♯'.includes(accidental) ? 1 : -1), 0);
  const octave = Number(match[3]!);
  const midi = (octave + 1) * 12 + natural + offsets;
  if (!Number.isSafeInteger(midi) || midi < 0 || midi > 127) {
    throw new McpToolError(`${fieldName} must resolve to a MIDI pitch from 0 to 127.`);
  }
  return midi;
}

function formatVoicingNoteWithOctave(midi: number, style: AccidentalStyle, spec: ChordSpec): string {
  const note = formatChordNote(((midi % 12) + 12) % 12, style, spec);
  let octave = Math.floor(midi / 12) - 1;
  if (note.startsWith('C♭') || note.startsWith('Cb')) octave += 1;
  else if (note.startsWith('B♯') || note.startsWith('B#')) octave -= 1;
  return `${note}${octave}`;
}

function optionalBoolean(value: unknown, name: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'boolean') return value;
  throw new McpToolError(`${name} must be a boolean.`);
}

function parseTopMidi(
  topNoteRaw: unknown,
  topMidiRaw: unknown,
  prefix = '',
): number | undefined {
  if (topNoteRaw !== undefined && topMidiRaw !== undefined) {
    throw new McpToolError(`Specify at most one of ${prefix}topNote or ${prefix}topMidi.`);
  }
  if (topNoteRaw !== undefined) return parseNoteMidi(topNoteRaw, `${prefix}topNote`);
  if (topMidiRaw !== undefined) return parseNoteMidi(topMidiRaw, `${prefix}topMidi`);
  return undefined;
}

function parseFollowNotes(raw: unknown, fieldName: string): number[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > 32) {
    throw new McpToolError(`${fieldName} must be an array of at most 32 notes.`);
  }
  return raw.map((item, idx) => parseNoteMidi(item, `${fieldName}[${idx}]`));
}

function parseFretRange(raw: unknown, fieldName: string): readonly [number, number] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length !== 2) {
    throw new McpToolError(`${fieldName} must be a [minFret, maxFret] array of two integers (0–24).`);
  }
  const min = boundedInteger(raw[0], `${fieldName}[0]`, 0, 24);
  const max = boundedInteger(raw[1], `${fieldName}[1]`, min, 24);
  return [min, max];
}

function parseStringsList(raw: unknown, fieldName: string, stringCount: number): number[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > stringCount) {
    throw new McpToolError(`${fieldName} must list 1 to ${stringCount} unique string numbers (1–${stringCount}).`);
  }
  const strings = raw.map((item, idx) => boundedInteger(item, `${fieldName}[${idx}]`, 1, stringCount));
  if (new Set(strings).size !== strings.length) {
    throw new McpToolError(`${fieldName} must not contain duplicate string numbers.`);
  }
  return strings;
}

function parseVoicingFamily(raw: unknown, fieldName: string): VoicingFamilyKind | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !VALID_VOICING_FAMILIES.has(raw)) {
    throw new McpToolError(`${fieldName} must be drop2, drop3, shell, or quartal.`);
  }
  return raw as VoicingFamilyKind;
}

function voicingSpanFrets(frets: readonly Fret[]): number {
  const stopped = frets.filter((f): f is number => f !== null && f > 0);
  return stopped.length ? Math.max(...stopped) - Math.min(...stopped) : 0;
}

function shapeKey(frets: readonly Fret[]): string {
  return frets.join(',');
}

function specKey(spec: ChordSpec): string {
  const lower = spec.lower ? `${spec.lower.rootPc}:${spec.lower.quality}` : '';
  return `${spec.rootPc}:${spec.quality}:${spec.inversion}:${spec.spacing}:${spec.rootless ? 1 : 0}:${spec.bassPc ?? ''}:${lower}`;
}

function parseTuningOverride(
  raw: unknown,
  fallback: GuitarTuningConfig,
  instrument: 'guitar' | 'bass',
): GuitarTuningConfig {
  if (raw === undefined) return fallback;
  if (!Array.isArray(raw) || raw.length < 4 || raw.length > 8) {
    throw new McpToolError('midiNotes must be an array of 4 to 8 open-string MIDI pitches (high to low).');
  }
  const midiNotes = raw.map((note, idx) =>
    boundedInteger(note, `midiNotes[${idx}]`, MIN_OPEN_STRING_MIDI, MAX_OPEN_STRING_MIDI));
  return normalizeGuitarTuning(
    { stringCount: midiNotes.length as GuitarStringCount, midiNotes },
    instrument,
  );
}

function searchKey(text: string): string {
  return text.toLowerCase().replaceAll('♭', 'b').replaceAll('♯', '#').replaceAll('♮', '')
    .replace(/[^a-z0-9#+ø]/g, '');
}

interface ScaleChoice {
  id: string;
  name: string;
  aliases?: readonly string[];
  select: (rootPc: number) => HarmonicSelection;
}

const SCALE_CHOICES: readonly ScaleChoice[] = [
  ...Object.values(SCALE_FAMILIES).flatMap(({ id, intervals, modes }) => modes.map((mode): ScaleChoice => ({
    id: `${id}:${mode.degree}`,
    name: mode.name,
    aliases: mode.degree === 1 ? [id, mode.name.split(' (')[0]!] :
      id === 'major' && mode.degree === 6 ? ['aeolian', 'minor', 'natural minor'] :
        id === 'melodic-minor' && mode.degree === 7 ? ['altered', 'super locrian'] : undefined,
    select: (rootPc) => ({
      kind: 'family-mode',
      parentRootPc: (rootPc + 12 - intervals[mode.degree - 1]!) % 12,
      family: id,
      modeDegree: mode.degree,
    }),
  }))),
  ...(Object.keys(SYMMETRIC_SCALES) as Array<keyof typeof SYMMETRIC_SCALES>).map((variant): ScaleChoice => ({
    id: variant,
    name: SYMMETRIC_SCALES[variant].name,
    select: (rootPc) => ({
      kind: 'symmetric', variant, rootPc,
      collectionIndex: (rootPc % SYMMETRIC_SCALES[variant].distinctCollections) as 0 | 1 | 2,
    }),
  })),
  ...(Object.keys(PENTATONIC_SCALES) as Array<keyof typeof PENTATONIC_SCALES>).map((variant): ScaleChoice => ({
    id: `pentatonic:${variant}`,
    name: PENTATONIC_SCALES[variant].name,
    aliases: variant === 'major' || variant === 'minor' ? [] : [variant],
    select: (rootPc) => ({ kind: 'pentatonic', variant, rootPc }),
  })),
  ...(Object.keys(BEBOP_BLUES_SCALES) as Array<keyof typeof BEBOP_BLUES_SCALES>).map((variant): ScaleChoice => ({
    id: variant,
    name: BEBOP_BLUES_SCALES[variant].name,
    select: (rootPc) => ({ kind: 'bebop-blues', variant, rootPc }),
  })),
];

function tuningSummary(tuning: GuitarTuningConfig) {
  return { ...tuning, stringLabels: getTuningStringLabels(tuning) };
}

function scaleFrets(collection: ResolvedHarmonicCollection, tuning: GuitarTuningConfig) {
  return tuning.midiNotes.map((openMidi, stringIndex) => ({
    stringIndex,
    notes: Array.from({ length: 13 }, (_, fret) => ({ fret, pc: (openMidi + fret) % 12 }))
      .filter(({ pc }) => collection.pitchClassSet.has(pc))
      .map(({ fret, pc }) => ({ fret, note: collection.noteNameByPc.get(pc), degree: collection.degreeLabelByPc.get(pc) })),
  }));
}

export function lookupScales(
  mode: ResolvedWorkspaceMode,
  data: TheoryPreferences,
  args: Record<string, unknown>,
) {
  assertArgumentKeys(args, ['query', 'root', 'offset', 'limit']);
  let query = optionalString(args.query, 'query')?.trim() ?? '';
  let root = optionalString(args.root, 'root');
  const embeddedRoot = SCALE_WITH_ROOT.exec(query);
  if (root === undefined && embeddedRoot) {
    root = embeddedRoot[1];
    query = embeddedRoot[2]!;
  }
  const prefs = data.exercisePrefs.scaleExplorer;
  const rootPc = root === undefined ? prefs.parentRootPc : parsePitchClass(root, 'root');
  const offset = boundedInteger(optionalInteger(args.offset, 'offset') ?? 0, 'offset', 0);
  const limit = boundedInteger(optionalInteger(args.limit, 'limit') ?? 12, 'limit', 1, 40);
  const normalized = searchKey(query);
  const catalog = SCALE_CHOICES.map((entry) => ({
    entry,
    keys: [entry.id, entry.name, ...entry.aliases ?? []].map(searchKey),
  }));
  const exact = normalized ? catalog.filter(({ keys }) => keys.includes(normalized)) : [];
  const matches = exact.length ? exact : catalog.filter(({ keys }) => keys.some((key) => key.includes(normalized)));
  return {
    instrument: mode.instrument.id,
    tuning: tuningSummary(data.guitarTuning),
    href: SCALE_EXPLORER_NAV_TO,
    matches: matches.slice(offset, offset + limit).map(({ entry }) => {
      const collection = resolveHarmonicCollection(entry.select(rootPc), prefs.accidentalStyle);
      return {
        id: entry.id,
        name: collection.displayTitle,
        root: collection.rootName,
        parent: collection.parentTitle,
        selection: collection.selection,
        formula: collection.formula,
        notes: collection.pitchClasses.map((pc, index) => ({
          pitchClass: pc,
          semitones: collection.intervals[index],
          name: collection.noteNameByPc.get(pc),
          degree: collection.degreeLabelByPc.get(pc),
        })),
        ...(matches.length === 1 ? { fretsByString: scaleFrets(collection, data.guitarTuning) } : {}),
      };
    }),
    nextOffset: offset + limit < matches.length ? offset + limit : null,
    total: matches.length,
    ...(query && !matches.length ? { choices: SCALE_CHOICES.map(({ id, name }) => ({ id, name })) } : {}),
  };
}

function qualityKeys(quality: (typeof CHORD_QUALITIES)[number]): readonly string[] {
  return [quality.id, quality.label, quality.symbol].filter(Boolean).map(searchKey);
}

const QUALITY_ALIASES: Readonly<Record<string, string>> = {
  M: 'major', M7: 'maj7', maj: 'major', min: 'minor', '-': 'minor', '°': 'dim', '°7': 'dim7',
  '-6': 'm6', '-7': 'm7', '-9': 'm9', '-11': 'm11', '-13': 'm13', '-69': 'm69', '-6/9': 'm69',
  'Δ': 'maj7', 'Δ7': 'maj7', 'ø': 'm7b5', 'ø7': 'm7b5', halfdim: 'm7b5', min7b5: 'm7b5', 'm7-5': 'm7b5',
  power: '5', '4ths': 'quartal', 'maj7+5': 'maj7#5', 'dim(maj7)': 'dimMaj7', 'm6/9': 'm69',
  '6/9': '69', '6/9#11': '69#11', minmaj7: 'mMaj7', mmaj7: 'mMaj7', minmaj9: 'mMaj9', mmaj9: 'mMaj9',
  '(3)': 'shell3', '(b3)': 'shellm3', '(♭3)': 'shellm3',
  '(b7)': 'shell7', '(♭7)': 'shell7', '(7)': 'shellMaj7', '(b5)': 'tritone', '(♭5)': 'tritone',
};

function normalizeSymbol(text: string): string {
  return text.trim().replaceAll('♭', 'b').replaceAll('♯', '#').replaceAll('♮', '').replaceAll(' ', '');
}

function exactChordQualities(query: string) {
  const trimmed = query.trim();
  const alias = Object.hasOwn(QUALITY_ALIASES, trimmed)
    ? QUALITY_ALIASES[trimmed]!
    : Object.hasOwn(QUALITY_ALIASES, normalizeSymbol(trimmed))
      ? QUALITY_ALIASES[normalizeSymbol(trimmed)]!
      : trimmed;
  const exactId = CHORD_QUALITIES.find(({ id }) => id === alias);
  if (exactId) return [exactId];
  const symKey = normalizeSymbol(alias);
  const exactSymbol = CHORD_QUALITIES.filter(({ symbol }) => symbol && normalizeSymbol(symbol) === symKey);
  if (exactSymbol.length > 0) return exactSymbol;
  const key = searchKey(alias);
  return CHORD_QUALITIES.filter((quality) =>
    // Avoid colliding parenthesized shell symbols like "(7)" with "7" when stripping parens.
    quality.group !== 'Shells' && qualityKeys(quality).includes(key));
}

function matchChordQualities(query: string) {
  const exact = exactChordQualities(query);
  if (exact.length > 0) return exact;
  const key = searchKey(query);
  if (!key) return [];
  return CHORD_QUALITIES.filter((quality) => qualityKeys(quality).some((entry) => entry.includes(key)));
}

interface ParsedChordQuery {
  root: string;
  quality: string;
  bass?: string;
  lower?: { root: string; quality: string };
}

function parseSingleLayerText(text: string): { root: string; quality: string } | undefined {
  const match = CHORD_WITH_ROOT.exec(text.trim());
  if (!match) return undefined;
  const quality = match[2]?.trim() || 'major';
  if (exactChordQualities(quality).length !== 1) return undefined;
  return { root: match[1]!, quality };
}

function splitTrailingBass(text: string): { head: string; bass?: string } {
  const slashIdx = text.lastIndexOf('/');
  if (slashIdx < 0) return { head: text };
  const suffix = text.slice(slashIdx + 1).trim();
  const match = NOTE_FULL_PATTERN.exec(suffix);
  if (!match) return { head: text };
  return { head: text.slice(0, slashIdx).trim(), bass: match[1]! };
}

function parseChordQuery(query: string): ParsedChordQuery | undefined {
  const normalized = query.trim().replace(/\s+/g, ' ');
  if (!normalized || normalized.length > MAX_CHORD_TEXT_LEN) return undefined;
  const lowerNormalized = normalized.toLowerCase();
  const overIdx = lowerNormalized.indexOf(' over ');
  if (overIdx >= 0) {
    if (lowerNormalized.indexOf(' over ', overIdx + 6) >= 0) return undefined;
    const upper = parseSingleLayerText(normalized.slice(0, overIdx));
    const { head: lowerText, bass } = splitTrailingBass(normalized.slice(overIdx + 6));
    const lower = parseSingleLayerText(lowerText);
    if (!upper || !lower) return undefined;
    return { root: upper.root, quality: upper.quality, lower, bass };
  }
  // A trailing slash note is an explicit bass. The slash in 6/9 is part of its quality.
  const { head, bass } = splitTrailingBass(normalized);
  const match = CHORD_WITH_ROOT.exec(head);
  if (!match) return undefined;
  const quality = match[2]?.trim() || 'major';
  if (exactChordQualities(quality).length === 0) return undefined;
  return { root: match[1]!, quality, bass };
}

function resolveLowerLayer(raw: unknown, fieldName: string): ChordLayer {
  const input = objectField(raw, fieldName);
  assertArgumentKeys(input, ['root', 'quality']);
  const root = optionalBoundedString(input.root, `${fieldName}.root`, MAX_NOTE_TEXT_LEN);
  const qualityQuery = optionalBoundedString(input.quality, `${fieldName}.quality`, MAX_CHORD_TEXT_LEN);
  if (!root || !qualityQuery) {
    throw new McpToolError(`${fieldName} requires both root and quality strings.`);
  }
  const matches = matchChordQualities(qualityQuery);
  if (matches.length !== 1) {
    throw new McpToolError(`${fieldName}.quality must resolve to a single chord quality.`, {
      quality: qualityQuery,
      choices: (matches.length ? matches : CHORD_QUALITIES).map(({ id, label, symbol }) => ({ id, label, symbol })),
    });
  }
  return { rootPc: parsePitchClass(root, `${fieldName}.root`), quality: matches[0]!.id };
}

function buildResolvedChordSpec(params: {
  rootPc: number;
  qualityId: ChordSpec['quality'];
  spacing: ChordSpec['spacing'];
  inputInversion?: number;
  inputBassPc?: number;
  inputRootless?: boolean;
  lower?: ChordLayer;
}): ChordSpec {
  const { rootPc, qualityId, spacing, inputInversion, inputBassPc, inputRootless, lower } = params;
  if (lower && inputBassPc !== undefined) {
    // Allow polychord slash bass only when it names a member of the lower layer.
    const lowerIntervals = getChordQuality(lower.quality).intervals;
    const matchedInversion = lowerIntervals.findIndex((n) => (lower.rootPc + n) % 12 === inputBassPc);
    if (matchedInversion < 0 || inputInversion !== undefined) {
      throw new McpToolError('Polychord lower layers and independent slash basses are mutually exclusive.');
    }
    const spec: ChordSpec = { rootPc, quality: qualityId, inversion: matchedInversion, spacing, lower };
    if (inputRootless) throw new McpToolError('Polychords cannot be rootless.');
    return spec;
  }
  const bassLayerIntervals = getChordQuality(lower?.quality ?? qualityId).intervals;
  const inversion = inputInversion === undefined
    ? 0
    : boundedInteger(inputInversion, 'inversion', 0, bassLayerIntervals.length - 1);
  let spec: ChordSpec = {
    rootPc,
    quality: qualityId,
    inversion,
    spacing,
    ...(inputBassPc !== undefined ? { bassPc: inputBassPc } : {}),
    ...(lower ? { lower } : {}),
  };
  if (inputRootless) {
    if (!canOmitRoot(spec)) {
      throw new McpToolError('This chord cannot omit its root (dyads, slash chords, and polychords require their root).');
    }
    if (inputInversion === 0) {
      throw new McpToolError('Rootless voicings require inversion >= 1 or omit inversion.');
    }
    spec = inputInversion === undefined ? setRootless(spec, true) : { ...spec, rootless: true };
  }
  if (!validRootPolicy(spec)) {
    throw new McpToolError('Invalid rootless/inversion combination for this chord.');
  }
  return spec;
}

function formatVoicingEntry(
  voicingSpec: ChordSpec,
  frets: readonly Fret[],
  tuning: GuitarTuningConfig,
  fretCount: FretCountOption,
  style: AccidentalStyle,
  handSpan: TheoryPreferences['handSpan'],
  followNotes?: readonly number[],
) {
  const pitches = gripPitches(frets, tuning);
  const bass = pitches[0];
  const top = pitches.at(-1);
  return {
    spec: voicingSpec,
    frets,
    tab: formatFretTab(frets),
    notes: frets.map((fret, index) => fret === null ? null : formatChordNote(
      (tuning.midiNotes[index]! + fret) % 12, style, voicingSpec,
    )),
    pitches,
    bassNote: bass === undefined ? null : formatVoicingNoteWithOctave(bass, style, voicingSpec),
    topMidi: top ?? null,
    topNote: top === undefined ? null : formatVoicingNoteWithOctave(top, style, voicingSpec),
    families: identifyVoicingFamilies(voicingSpec, tuning, frets),
    vGroup: getVoicingGroup(pitches),
    spanFrets: voicingSpanFrets(frets),
    followCost: followNotes?.length
      ? followNotesCost(frets, followNotes, tuning, fretCount, handSpan)
      : null,
  };
}

export function lookupChords(
  mode: ResolvedWorkspaceMode,
  data: TheoryPreferences,
  args: Record<string, unknown>,
) {
  assertArgumentKeys(args, [
    'query', 'root', 'quality', 'inversion', 'bass', 'spacing', 'voicingLimit',
    'rootless', 'lower', 'topNote', 'topMidi', 'followNotes', 'fretRange', 'strings',
    'voicingFamily', 'autoExtend',
  ]);
  const query = optionalBoundedString(args.query, 'query', MAX_CHORD_TEXT_LEN)?.trim() ?? '';
  const inputRoot = optionalBoundedString(args.root, 'root', MAX_NOTE_TEXT_LEN);
  const inputQuality = optionalBoundedString(args.quality, 'quality', MAX_CHORD_TEXT_LEN);
  const inputBass = optionalBoundedString(args.bass, 'bass', MAX_NOTE_TEXT_LEN);
  const inputInversion = optionalInteger(args.inversion, 'inversion');
  const inputRootless = optionalBoolean(args.rootless, 'rootless');
  const autoExtend = optionalBoolean(args.autoExtend, 'autoExtend') ?? false;
  const topMidi = parseTopMidi(args.topNote, args.topMidi);
  const followNotes = parseFollowNotes(args.followNotes, 'followNotes');
  const fretRange = parseFretRange(args.fretRange, 'fretRange');
  const strings = parseStringsList(args.strings, 'strings', data.guitarTuning.stringCount);
  const voicingFamily = parseVoicingFamily(args.voicingFamily, 'voicingFamily');
  const spacing = optionalString(args.spacing, 'spacing') ?? 'any';
  if (spacing !== 'any' && spacing !== 'close' && spacing !== 'spread') {
    throw new McpToolError('spacing must be any, close or spread.');
  }
  const voicingLimit = boundedInteger(optionalInteger(args.voicingLimit, 'voicingLimit') ?? 6, 'voicingLimit', 0, 24);
  const queryMatches = query ? exactChordQualities(query) : [];
  const parsed = query && inputRoot === undefined && inputQuality === undefined && queryMatches.length === 0
    ? parseChordQuery(query)
    : undefined;
  const root = inputRoot ?? parsed?.root;
  const bass = inputBass ?? parsed?.bass;
  const explicitLower = args.lower !== undefined ? resolveLowerLayer(args.lower, 'lower') : undefined;
  const parsedLower = parsed?.lower
    ? { rootPc: parsePitchClass(parsed.lower.root, 'lower.root'), quality: exactChordQualities(parsed.lower.quality)[0]!.id }
    : undefined;
  const lower = explicitLower ?? parsedLower;
  if (bass !== undefined && inputInversion !== undefined) {
    throw new McpToolError('Choose one of bass or inversion.');
  }
  if (explicitLower && inputBass !== undefined) {
    throw new McpToolError('Choose one of lower or bass.');
  }
  const rootPc = root === undefined ? undefined : parsePitchClass(root, 'root');
  const bassPc = bass === undefined ? undefined : parsePitchClass(bass, 'bass');
  const qualityQuery = inputQuality ?? parsed?.quality ?? (query || (root === undefined ? '' : 'major'));
  const qualities = qualityQuery ? matchChordQualities(qualityQuery) : CHORD_QUALITIES;
  const style = data.exercisePrefs.chords.accidentalStyle;
  const context = {
    instrument: mode.instrument.id,
    tuning: tuningSummary(data.guitarTuning),
    handSpan: data.handSpan ?? null,
    handSpanReach: handSpanSummary(data.handSpan, mode.effectiveFretCount),
    href: '/chords',
  };
  if (rootPc === undefined || qualities.length !== 1) {
    return {
      ...context,
      ...(rootPc === undefined ? {} : { root: formatChordRoot(rootPc, style) }),
      choices: (qualities.length ? qualities : CHORD_QUALITIES).map(({ id, label, symbol, group, intervals }) => ({
        id, label, symbol, group, intervals: intervals.map((semitones) => ({ semitones, degree: getChordIntervalLabel(semitones, id) })),
      })),
    };
  }
  const quality = qualities[0]!;
  const spec = buildResolvedChordSpec({
    rootPc,
    qualityId: quality.id,
    spacing,
    inputInversion,
    inputBassPc: bassPc,
    inputRootless,
    lower,
  });
  const soundingBass = bassPitchClass(spec);
  const notes = quality.intervals.map((semitones) => ({
    semitones,
    degree: getChordIntervalLabel(semitones, quality.id),
    name: formatChordNote((rootPc + semitones) % 12, style, spec),
    required: quality.required.includes(semitones),
  }));
  const accept = fretRange || strings
    ? (frets: readonly Fret[]) => frets.every((fret, index) => fret === null || (
      (!fretRange || (fret >= fretRange[0] && fret <= fretRange[1]))
      && (!strings || strings.includes(index + 1))
    ))
    : undefined;
  const searchOptions = {
    handSpan: data.handSpan,
    ...(topMidi !== undefined ? { topMidi } : {}),
    ...(followNotes?.length ? { followNotes } : {}),
    ...(voicingFamily ? { voicingFamily } : {}),
  };
  const voicings: ReturnType<typeof formatVoicingEntry>[] = [];
  if (voicingLimit > 0) {
    const seenFrets = new Set<string>();
    const candidateSpecs = autoExtend && topMidi !== undefined
      ? (() => {
        const expanded = colorVariantsForMelody(
          spec,
          topMidi,
          spec.rootless ? 'rootless' : 'include',
          true,
        );
        const seenSpecs = new Set<string>();
        const merged: ChordSpec[] = [];
        for (const candidate of expanded) {
          const key = specKey(candidate);
          if (seenSpecs.has(key)) continue;
          seenSpecs.add(key);
          merged.push(candidate);
        }
        return merged;
      })()
      : [spec];
    for (const candidateSpec of candidateSpecs) {
      if (voicings.length >= voicingLimit) break;
      const shapes = findChordVoicings(
        candidateSpec,
        data.guitarTuning,
        voicingLimit,
        mode.effectiveFretCount,
        null,
        undefined,
        accept,
        data.handSpan,
        searchOptions,
      );
      for (const { frets } of shapes) {
        const key = shapeKey(frets);
        if (seenFrets.has(key)) continue;
        seenFrets.add(key);
        voicings.push(formatVoicingEntry(
          candidateSpec, frets, data.guitarTuning, mode.effectiveFretCount,
          style, data.handSpan, followNotes,
        ));
        if (voicings.length >= voicingLimit) break;
      }
    }
  }
  return {
    ...context,
    symbol: formatChordSymbol(spec, style),
    spec,
    quality: quality.label,
    bass: formatChordNote(soundingBass, style, spec),
    notes,
    voicings,
    voicingOrder: 'Highest string first. Null is muted. Tab is printed lowest string first.',
  };
}

function parseChordEntrySpec(rawItem: Record<string, unknown>, idx: number): ChordSpec {
  const hasChord = rawItem.chord !== undefined;
  const hasSpec = rawItem.spec !== undefined;
  if (hasChord === hasSpec) {
    throw new McpToolError(`chords[${idx}] must supply exactly one of chord or spec.`);
  }
  if (hasSpec) {
    const specObj = objectField(rawItem.spec, `chords[${idx}].spec`);
    assertArgumentKeys(specObj, CHORD_SPEC_KEYS);
    if (specObj.lower !== undefined) {
      assertArgumentKeys(objectField(specObj.lower, `chords[${idx}].spec.lower`), CHORD_LAYER_KEYS);
    }
    const spec = parseChordSpec(specObj);
    if (!spec) throw new McpToolError(`Invalid chords[${idx}].spec.`);
    return spec;
  }
  const text = optionalBoundedString(rawItem.chord, `chords[${idx}].chord`, MAX_CHORD_TEXT_LEN)?.trim();
  if (!text) throw new McpToolError(`chords[${idx}].chord must be a non-empty chord symbol.`);
  const parsed = parseChordQuery(text);
  if (!parsed) {
    throw new McpToolError(`Could not parse chord symbol "${truncateEcho(text)}" at chords[${idx}].chord.`);
  }
  const qualities = exactChordQualities(parsed.quality);
  if (qualities.length !== 1) {
    throw new McpToolError(`Ambiguous or unknown chord quality in "${truncateEcho(text)}" at chords[${idx}].chord.`);
  }
  const rootPc = parsePitchClass(parsed.root, `chords[${idx}].chord`);
  const bassPc = parsed.bass ? parsePitchClass(parsed.bass, `chords[${idx}].chord bass`) : undefined;
  const lower = parsed.lower
    ? {
      rootPc: parsePitchClass(parsed.lower.root, `chords[${idx}].chord lower`),
      quality: exactChordQualities(parsed.lower.quality)[0]!.id,
    }
    : undefined;
  return buildResolvedChordSpec({
    rootPc,
    qualityId: qualities[0]!.id,
    spacing: 'any',
    inputBassPc: bassPc,
    lower,
  });
}

function parseLockGrip(raw: unknown, fieldName: string, stringCount: number): Fret[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length !== stringCount) {
    throw new McpToolError(`${fieldName} must have length ${stringCount} matching the active tuning.`);
  }
  return raw.map((fret, i) => fret === null ? null : boundedInteger(fret, `${fieldName}[${i}]`, 0, 24));
}

function parseSolveOptions(raw: unknown, stringCount: number): VoicingOptions {
  if (raw === undefined) return {};
  const input = objectField(raw, 'options');
  assertArgumentKeys(input, SOLVE_OPTION_KEYS);
  const options: VoicingOptions = {};
  if (input.spacing !== undefined) options.spacing = input.spacing as VoicingOptions['spacing'];
  if (input.bass !== undefined) options.bass = input.bass as VoicingOptions['bass'];
  if (input.bassMotion !== undefined) options.bassMotion = input.bassMotion as VoicingOptions['bassMotion'];
  if (input.voicingFamily !== undefined) options.voicingFamily = parseVoicingFamily(input.voicingFamily, 'options.voicingFamily');
  if (input.root !== undefined) options.root = input.root as VoicingOptions['root'];
  if (input.extensions !== undefined) options.extensions = optionalBoolean(input.extensions, 'options.extensions');
  if (input.priority !== undefined) options.priority = input.priority as VoicingOptions['priority'];
  if (input.loop !== undefined) options.loop = optionalBoolean(input.loop, 'options.loop');
  if (input.range !== undefined) options.range = parseFretRange(input.range, 'options.range');
  if (input.strings !== undefined) options.strings = parseStringsList(input.strings, 'options.strings', stringCount);
  if (input.maxProposals !== undefined) options.maxProposals = boundedInteger(input.maxProposals, 'options.maxProposals', 1, 6);
  if (!validVoicingOptions(options, stringCount)) {
    throw new McpToolError('Invalid solver options.');
  }
  return options;
}

export function solveChordVoicings(
  mode: ResolvedWorkspaceMode,
  data: TheoryPreferences,
  args: Record<string, unknown>,
) {
  assertArgumentKeys(args, ['chords', 'options', 'midiNotes']);
  if (!Array.isArray(args.chords) || args.chords.length < 1 || args.chords.length > 128) {
    throw new McpToolError('chords must be an array of 1 to 128 chord entries.');
  }
  const tuning = parseTuningOverride(args.midiNotes, data.guitarTuning, mode.instrument.id);
  const baseOptions = parseSolveOptions(args.options, tuning.stringCount);
  const lockedBass: string[] = [];
  const lockedGrips: string[] = [];
  const melodyTargets: Array<MelodyTarget | null> = [];
  const chords: SequenceChord[] = args.chords.map((raw, i) => {
    const item = objectField(raw, `chords[${i}]`);
    assertArgumentKeys(item, SOLVE_ITEM_KEYS);
    const id = `chord-${i}`;
    const spec = parseChordEntrySpec(item, i);
    const topMidi = parseTopMidi(item.topNote, item.topMidi, `chords[${i}].`);
    const followNotes = parseFollowNotes(item.followNotes, `chords[${i}].followNotes`);
    const autoExtend = optionalBoolean(item.autoExtend, `chords[${i}].autoExtend`);
    const lockBass = optionalBoolean(item.lockBass, `chords[${i}].lockBass`);
    const lockGrip = parseLockGrip(item.lockGrip, `chords[${i}].lockGrip`, tuning.stringCount);
    if (followNotes?.length && topMidi === undefined) {
      throw new McpToolError(`chords[${i}].followNotes requires topNote or topMidi on the same chord entry.`);
    }
    if (autoExtend !== undefined && topMidi === undefined) {
      throw new McpToolError(`chords[${i}].autoExtend requires topNote or topMidi on the same chord entry.`);
    }
    if (lockBass) lockedBass.push(id);
    if (lockGrip) lockedGrips.push(id);
    melodyTargets.push(topMidi === undefined ? null : {
      topMidi,
      ...(followNotes?.length ? { followNotes } : {}),
      ...(autoExtend !== undefined ? { autoExtend } : {}),
    });
    return { id, spec, frets: lockGrip ?? null, overlay: null };
  });

  const sequence: ChordSequence = {
    id: 'mcp-solve',
    name: 'MCP Chord Voicings',
    key: null,
    tuning,
    chords,
  };
  const voicingOptions: VoicingOptions = {
    ...baseOptions,
    ...(lockedBass.length ? { lockedBass } : {}),
    ...(lockedGrips.length ? { lockedGrips } : {}),
    ...(melodyTargets.some(Boolean) ? { melodyTargets } : {}),
  };
  const solved = solveVoicings(sequence, voicingOptions, mode.effectiveFretCount, data.handSpan);
  const style = data.exercisePrefs.chords.accidentalStyle;

  return {
    instrument: mode.instrument.id,
    tuning: tuningSummary(tuning),
    handSpan: data.handSpan ?? null,
    handSpanReach: handSpanSummary(data.handSpan, mode.effectiveFretCount),
    blockedIndex: solved.blocked,
    proposals: solved.proposals.map((proposal) => {
      const steps = proposal.chords.map((step, i) => {
        const frets = step.frets ?? [];
        const pitches = gripPitches(frets, tuning);
        const prevFrets = i > 0 ? proposal.chords[i - 1]!.frets : null;
        const prevPitches = prevFrets ? gripPitches(prevFrets, tuning) : null;
        const bass = pitches[0];
        const top = pitches.at(-1);
        const followNotes = melodyTargets[i]?.followNotes;
        return {
          index: i,
          symbol: formatChordSymbol(step.spec, style),
          spec: step.spec,
          frets,
          tab: formatFretTab(frets),
          pitches,
          bassNote: bass === undefined ? null : formatVoicingNoteWithOctave(bass, style, step.spec),
          topMidi: top ?? null,
          topNote: top === undefined ? null : formatVoicingNoteWithOctave(top, style, step.spec),
          families: identifyVoicingFamilies(step.spec, tuning, frets),
          vGroup: getVoicingGroup(pitches),
          spanFrets: voicingSpanFrets(frets),
          followCost: followNotes?.length
            ? followNotesCost(frets, followNotes, tuning, mode.effectiveFretCount, data.handSpan)
            : null,
          motionFromPrev: prevPitches ? voiceMotion(prevPitches, pitches) : 0,
        };
      });
      return {
        totalMotion: steps.reduce((sum, step) => sum + step.motionFromPrev, 0),
        steps,
      };
    }),
  };
}
