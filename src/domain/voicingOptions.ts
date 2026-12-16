import type { ChordShape, ChordSpec } from './chordCatalog';
import type { SequenceChord } from './chordSequence';

export interface VoicingOptions {
  spacing?: ChordSpec['spacing'] | 'written';
  bass?: 'free' | 'keep' | 'root';
  /** Omit to preserve each written chord's root policy. */
  root?: 'include' | 'optional' | 'rootless';
  extensions?: boolean;
  priority?: 'voices' | 'hand';
  loop?: boolean;
  range?: readonly [number, number];
  /** One-based physical string numbers. Omit for the entire instrument. */
  strings?: readonly number[];
  lockedBass?: readonly string[];
  lockedGrips?: readonly string[];
}

export interface PruneVoicingOptionsContext {
  previousChords?: readonly SequenceChord[];
  stringCount?: number;
  unlockIds?: readonly string[];
}

const ALLOWED_OPTION_KEYS = new Set<string>([
  'spacing', 'bass', 'root', 'extensions', 'priority', 'loop', 'range', 'strings', 'lockedBass', 'lockedGrips',
]);
const VALID_SPACINGS = new Set<string>(['written', 'any', 'close', 'spread']);
const VALID_BASS_MODES = new Set<string>(['free', 'keep', 'root']);
const VALID_ROOT_POLICIES = new Set<string>(['include', 'optional', 'rootless']);
const VALID_PRIORITIES = new Set<string>(['voices', 'hand']);
const MAX_FRET = 24;
const MAX_LOCKED_IDS = 256;

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isValidIdList(ids: unknown): boolean {
  if (ids === undefined) return true;
  return Array.isArray(ids) && ids.length <= MAX_LOCKED_IDS
    && ids.every(id => typeof id === 'string' && id.length > 0);
}

function isValidStringList(strings: unknown, maxStrings: number): boolean {
  if (strings === undefined) return true;
  if (!Array.isArray(strings) || strings.length > maxStrings) return false;
  if (!strings.every(n => isIntInRange(n, 1, maxStrings))) return false;
  return new Set(strings).size === strings.length;
}

/** Validate serialized voicing options against allowed keys, bounds, and string count. */
export function validVoicingOptions(o: unknown, maxStrings = 8): o is VoicingOptions {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  const record = o as Record<string, unknown>;
  if (!Object.keys(record).every(key => ALLOWED_OPTION_KEYS.has(key))) return false;
  const { spacing, bass, root, extensions, priority, loop, range, strings, lockedBass, lockedGrips } = record;
  return (spacing === undefined || (typeof spacing === 'string' && VALID_SPACINGS.has(spacing)))
    && (bass === undefined || (typeof bass === 'string' && VALID_BASS_MODES.has(bass)))
    && (root === undefined || (typeof root === 'string' && VALID_ROOT_POLICIES.has(root)))
    && (extensions === undefined || typeof extensions === 'boolean')
    && (priority === undefined || (typeof priority === 'string' && VALID_PRIORITIES.has(priority)))
    && (loop === undefined || typeof loop === 'boolean')
    && (range === undefined || (Array.isArray(range) && range.length === 2
      && isIntInRange(range[0], 0, MAX_FRET) && isIntInRange(range[1], range[0], MAX_FRET)))
    && isValidStringList(strings, maxStrings)
    && isValidIdList(lockedBass)
    && isValidIdList(lockedGrips);
}

/** Omit undefined fields, falsy extensions, and empty lock arrays; return undefined if no options remain. */
export function compactVoicingOptions(options?: VoicingOptions): VoicingOptions | undefined {
  if (!options) return undefined;
  const next: VoicingOptions = {};
  if (options.spacing !== undefined) next.spacing = options.spacing;
  if (options.bass !== undefined) next.bass = options.bass;
  if (options.root !== undefined) next.root = options.root;
  if (options.extensions) next.extensions = true;
  if (options.priority !== undefined) next.priority = options.priority;
  if (options.loop !== undefined) next.loop = options.loop;
  if (options.range !== undefined) next.range = options.range;
  if (options.strings !== undefined) next.strings = options.strings;
  if (options.lockedBass?.length) next.lockedBass = options.lockedBass;
  if (options.lockedGrips?.length) next.lockedGrips = options.lockedGrips;
  return Object.keys(next).length ? next : undefined;
}

function fretsEqual(a: ChordShape['frets'] | null, b: ChordShape['frets'] | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((fret, index) => fret === b[index]);
}

/** Drop stale string selections and chord locks after tuning, chord-spec, or deletion edits. */
export function pruneVoicingOptions(
  options: VoicingOptions | undefined,
  chords: readonly SequenceChord[],
  context?: PruneVoicingOptionsContext,
): VoicingOptions | undefined {
  if (!options) return undefined;
  const chordById = new Map(chords.map(chord => [chord.id, chord]));
  const previousById = context?.previousChords
    ? new Map(context.previousChords.map(chord => [chord.id, chord]))
    : undefined;
  const unlockSet = context?.unlockIds ? new Set(context.unlockIds) : undefined;
  const next: VoicingOptions = { ...options };

  if (next.strings !== undefined && context?.stringCount !== undefined) {
    const kept = next.strings.filter(n => n >= 1 && n <= context.stringCount!);
    next.strings = !kept.length || kept.length === context.stringCount ? undefined : kept;
  }
  if (next.lockedBass !== undefined) {
    next.lockedBass = next.lockedBass.filter(id => chordById.has(id));
  }
  if (next.lockedGrips !== undefined) {
    next.lockedGrips = next.lockedGrips.filter(id => {
      if (unlockSet?.has(id)) return false;
      const current = chordById.get(id);
      if (!current?.frets) return false;
      const previous = previousById?.get(id);
      return !previous || fretsEqual(previous.frets, current.frets);
    });
  }
  return compactVoicingOptions(next);
}
