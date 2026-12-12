import {
  bassPitchClass, CHORD_QUALITIES, formatChordNote, formatChordRoot, formatChordSymbol,
  formatFretTab, getChordIntervalLabel, type ChordSpec,
} from '../domain/chordCatalog';
import { findChordVoicings } from '../domain/chordVoicings';
import type { ResolvedWorkspaceMode } from '../domain/modes/types';
import {
  BEBOP_BLUES_SCALES, PENTATONIC_SCALES, resolveHarmonicCollection, SCALE_FAMILIES,
  SYMMETRIC_SCALES, type HarmonicSelection, type ResolvedHarmonicCollection,
} from '../domain/scaleCatalog';
import { SCALE_EXPLORER_NAV_TO } from '../domain/toolsNav';
import { getTuningStringLabels, type GuitarTuningConfig } from '../domain/tuning';
import type { PracticeData } from '../domain/types';
import { assertArgumentKeys, boundedInteger, McpToolError, optionalInteger, optionalString } from './arguments';

type TheoryPreferences = Pick<PracticeData, 'guitarTuning' | 'exercisePrefs'>;

const PITCH_CLASSES: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NOTE_TEXT = '[A-G](?:[#♯b♭]{1,2}|(?:[ -](?:flat|sharp)){1,2})?';
const NOTE_PATTERN = /^([A-G])([#♯b♭]{0,2})$/i;
const SCALE_WITH_ROOT = new RegExp(`^(${NOTE_TEXT})\\s+(.+)$`, 'i');
const CHORD_WITH_ROOT = new RegExp(`^(${NOTE_TEXT})\\s*(.*)$`, 'i');
const CHORD_WITH_BASS = new RegExp(`\\s*/\\s*(${NOTE_TEXT})$`, 'i');

function parsePitchClass(note: string, name: string): number {
  const symbol = note.trim().replace(/[ -]flat/gi, 'b').replace(/[ -]sharp/gi, '#');
  const match = NOTE_PATTERN.exec(symbol);
  if (!match) throw new McpToolError(`${name} must be a note such as D, F# or Bb.`);
  const natural = PITCH_CLASSES[match[1]!.toUpperCase()]!;
  const offsets = [...match[2]!].reduce((sum, accidental) => sum + ('#♯'.includes(accidental) ? 1 : -1), 0);
  return (natural + offsets + 12) % 12;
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
};

function exactChordQualities(query: string) {
  const alias = Object.hasOwn(QUALITY_ALIASES, query) ? QUALITY_ALIASES[query]! : query;
  const key = searchKey(alias);
  const exactId = CHORD_QUALITIES.find(({ id }) => id === alias);
  if (exactId) return [exactId];
  return CHORD_QUALITIES.filter((quality) => qualityKeys(quality).includes(key));
}

function matchChordQualities(query: string) {
  const exact = exactChordQualities(query);
  if (exact.length > 0) return exact;
  const key = searchKey(query);
  if (!key) return [];
  return CHORD_QUALITIES.filter((quality) => qualityKeys(quality).some((entry) => entry.includes(key)));
}

function parseChordQuery(query: string) {
  // A trailing slash note is an explicit bass. The slash in 6/9 is part of its quality.
  const slash = CHORD_WITH_BASS.exec(query);
  const head = slash ? query.slice(0, slash.index) : query;
  const match = CHORD_WITH_ROOT.exec(head);
  if (!match) return undefined;
  const quality = match[2]?.trim() || 'major';
  if (exactChordQualities(quality).length === 0) return undefined;
  return { root: match[1], quality, bass: slash?.[1] };
}

export function lookupChords(
  mode: ResolvedWorkspaceMode,
  data: TheoryPreferences,
  args: Record<string, unknown>,
) {
  assertArgumentKeys(args, ['query', 'root', 'quality', 'inversion', 'bass', 'spacing', 'voicingLimit']);
  const query = optionalString(args.query, 'query')?.trim() ?? '';
  const inputRoot = optionalString(args.root, 'root');
  const inputQuality = optionalString(args.quality, 'quality');
  const inputBass = optionalString(args.bass, 'bass');
  const inputInversion = optionalInteger(args.inversion, 'inversion');
  const spacing = optionalString(args.spacing, 'spacing') ?? 'any';
  if (spacing !== 'any' && spacing !== 'close' && spacing !== 'spread') {
    throw new McpToolError('spacing must be any, close or spread.');
  }
  const voicingLimit = boundedInteger(optionalInteger(args.voicingLimit, 'voicingLimit') ?? 6, 'voicingLimit', 0, 12);
  const queryMatches = query ? exactChordQualities(query) : [];
  const parsed = query && inputRoot === undefined && inputQuality === undefined && queryMatches.length === 0
    ? parseChordQuery(query)
    : undefined;
  const root = inputRoot ?? parsed?.root;
  const bass = inputBass ?? parsed?.bass;
  if (bass !== undefined && inputInversion !== undefined) {
    throw new McpToolError('Choose one of bass or inversion.');
  }
  const rootPc = root === undefined ? undefined : parsePitchClass(root, 'root');
  const bassPc = bass === undefined ? undefined : parsePitchClass(bass, 'bass');
  const qualityQuery = inputQuality ?? parsed?.quality ?? (query || (root === undefined ? '' : 'major'));
  const qualities = qualityQuery ? matchChordQualities(qualityQuery) : CHORD_QUALITIES;
  const style = data.exercisePrefs.chords.accidentalStyle;
  const context = { instrument: mode.instrument.id, tuning: tuningSummary(data.guitarTuning), href: '/chords' };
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
  const inversion = boundedInteger(inputInversion ?? 0, 'inversion', 0, quality.intervals.length - 1);
  const spec: ChordSpec = { rootPc, quality: quality.id, inversion, spacing, bassPc };
  const soundingBass = bassPitchClass(spec);
  const notes = quality.intervals.map((semitones) => ({
    semitones,
    degree: getChordIntervalLabel(semitones, quality.id),
    name: formatChordNote((rootPc + semitones) % 12, style, spec),
    required: quality.required.includes(semitones),
  }));
  const voicings = findChordVoicings(spec, data.guitarTuning, voicingLimit, mode.effectiveFretCount)
    .map(({ frets }) => ({
      frets,
      tab: formatFretTab(frets),
      notes: frets.map((fret, index) => fret === null ? null : formatChordNote(
        (data.guitarTuning.midiNotes[index]! + fret) % 12, style, spec,
      )),
    }));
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
