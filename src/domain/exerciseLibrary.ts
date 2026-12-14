import type { TranslateFn } from '../i18n/useI18n';
import { normalizeAdvancedHeatmapSettings, type AdvancedHeatmapSettings } from './advancedHeatmap';
import { normalizeBassExerciseSettings, type BassExerciseSettings, type BassTrainerId } from './bassExerciseSettings';
import { normalizeDisplacementSettings, type DisplacementSettings } from './displacement';
import { normalizeGuideTonesSettings, type GuideTonesSettings } from './guideTones';
import { DEFAULT_EXERCISE_PREFS, normalizeExercisePreferences, type ExercisePreferences } from './exercisePrefs';
import {
  EXERCISE_LABEL_KEYS, INTERACTIVE_EXERCISES, parseRhythmPatternParam, type ExerciseTabId,
} from './exercisesCatalog';
import { isCapabilityVisibleInMode } from './modes/specs';
import type { ResolvedWorkspaceMode } from './modes/types';
import type { RhythmPatternId } from './rhythm';

export type ExerciseDefinition = {
  readonly id: string;
  readonly title: string;
  readonly cues: string;
} & (
  | { readonly trainer: 'gallop-sync'; readonly settings: { readonly patternId: RhythmPatternId } }
  | { readonly trainer: 'scale-heatmap' | 'heatmap-bass'; readonly settings: AdvancedHeatmapSettings }
  | { readonly trainer: 'guide-tones'; readonly settings: GuideTonesSettings }
  | { readonly trainer: 'rhythmic-displacement'; readonly settings: DisplacementSettings }
  | { readonly trainer: 'call-response'; readonly settings: ExercisePreferences['callResponse'] }
  | { readonly trainer: 'open-chords' | 'barre-chords'; readonly settings: ExercisePreferences['openChords'] }
  | { readonly trainer: 'strumming'; readonly settings: ExercisePreferences['strumming'] }
  | { readonly trainer: 'bending'; readonly settings: ExercisePreferences['bending'] }
  | { readonly trainer: 'legato'; readonly settings: ExercisePreferences['legato'] }
  | { readonly trainer: 'caged-shapes' | 'classic-heatmap'; readonly settings: ExercisePreferences['caged'] }
  | { readonly trainer: BassTrainerId; readonly settings: BassExerciseSettings }
);

export type Trainer = ExerciseDefinition['trainer'];

interface ExerciseRevision {
  readonly id: string;
  readonly updatedAtIso: string;
}

/** Visibility changes sync independently of musical settings, including built-in defaults. */
export interface ExerciseVisibilityRecord extends ExerciseRevision {
  readonly hidden: boolean;
}

export type ExerciseVisibility = readonly ExerciseVisibilityRecord[];

export interface ExerciseLibraryRecord extends ExerciseRevision {
  /** A tombstone resets a built-in or removes a personal copy, including on offline peers. */
  readonly definition: ExerciseDefinition | null;
}

export type ExerciseLibrary = readonly ExerciseLibraryRecord[];

export function exerciseTab(trainer: Trainer): ExerciseTabId {
  return trainer === 'classic-heatmap' || trainer === 'heatmap-bass' ? 'scale-heatmap' : trainer;
}

/** Keep the public Heatmap route stable, but store different settings for each collection. */
export function trainerForMode(tab: ExerciseTabId, mode: ResolvedWorkspaceMode): Trainer {
  if (tab !== 'scale-heatmap') return tab;
  if (mode.instrument.id === 'bass') return 'heatmap-bass';
  return mode.profile.id === 'advanced' ? tab : 'classic-heatmap';
}

const TRAINERS = new Set<string>([...INTERACTIVE_EXERCISES.map((spec) => spec.id), 'heatmap-bass', 'classic-heatmap']);

function isTrainer(value: unknown): value is Trainer {
  return typeof value === 'string' && TRAINERS.has(value);
}

export function isExerciseDefinitionId(value: unknown): value is string {
  return isTrainer(value) || (typeof value === 'string' && /^(custom|study)-[a-z0-9-]{1,64}$/.test(value));
}

function createDefinition(
  common: Pick<ExerciseDefinition, 'id' | 'title' | 'cues'>,
  trainer: Trainer,
  settings?: unknown,
): ExerciseDefinition {
  const prefs = <K extends keyof ExercisePreferences>(key: K) => settings === undefined
    ? DEFAULT_EXERCISE_PREFS[key]
    : normalizeExercisePreferences({ [key]: settings })[key];
  switch (trainer) {
    case 'gallop-sync': {
      const pattern = settings && typeof settings === 'object' && 'patternId' in settings
        ? settings.patternId : null;
      const patternId = parseRhythmPatternParam(typeof pattern === 'string' ? pattern : null);
      return { ...common, trainer, settings: { patternId } };
    }
    case 'scale-heatmap':
    case 'heatmap-bass':
      return { ...common, trainer, settings: normalizeAdvancedHeatmapSettings(settings) };
    case 'guide-tones':
      return { ...common, trainer, settings: normalizeGuideTonesSettings(settings) };
    case 'rhythmic-displacement':
      return { ...common, trainer, settings: normalizeDisplacementSettings(settings) };
    case 'call-response':
      return { ...common, trainer, settings: prefs('callResponse') };
    case 'open-chords':
    case 'barre-chords':
      return { ...common, trainer, settings: prefs(trainer === 'barre-chords' ? 'barreChords' : 'openChords') };
    case 'strumming':
      return { ...common, trainer, settings: prefs('strumming') };
    case 'bending':
      return { ...common, trainer, settings: prefs('bending') };
    case 'legato':
      return { ...common, trainer, settings: prefs('legato') };
    case 'caged-shapes':
    case 'classic-heatmap':
      return { ...common, trainer, settings: prefs('caged') };
    default:
      return { ...common, trainer, settings: normalizeBassExerciseSettings(settings, trainer) };
  }
}

export function updateExerciseSettings(
  { id, title, cues, trainer }: ExerciseDefinition,
  settings: unknown,
): ExerciseDefinition {
  return createDefinition({ id, title, cues }, trainer, settings);
}

export function normalizeExerciseDefinition(raw: unknown): ExerciseDefinition | undefined {
  if (!raw || typeof raw !== 'object') return;
  const { id, title, cues, trainer, settings } = raw as Partial<ExerciseDefinition>;
  if (!isExerciseDefinitionId(id) || !isTrainer(trainer)) return;
  if (!id.startsWith('custom-') && id !== trainer) return;
  if (typeof title !== 'string' || !title.trim()) return;
  return createDefinition({
    id,
    title: title.trim().slice(0, 100),
    cues: typeof cues === 'string' ? cues.trim().slice(0, 1000) : '',
  }, trainer, settings);
}

export function normalizeExerciseLibrary(value: unknown): ExerciseLibrary {
  if (!Array.isArray(value)) return [];
  const records: ExerciseLibraryRecord[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const { id, updatedAtIso } = raw;
    if (!isExerciseDefinitionId(id) || typeof updatedAtIso !== 'string') continue;
    const time = Date.parse(updatedAtIso);
    if (!Number.isFinite(time)) continue;
    const definition = raw.definition === null ? null : normalizeExerciseDefinition(raw.definition);
    if (definition === undefined || (definition && definition.id !== id)) continue;
    records.push({ id, definition, updatedAtIso: new Date(time).toISOString() });
  }
  return mergeExerciseLibraries([], records);
}

// Match the paired-device merge, including clocks that agree to the millisecond.
function tieBreakKey(definition: ExerciseDefinition): string {
  return JSON.stringify(definition, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1))
      : value,
  );
}

// Advance past edits from a device whose clock runs ahead of ours.
export function revisionTime(prior: { updatedAtIso: string } | undefined, nowMs: number) {
  return new Date(prior ? Math.max(nowMs, Date.parse(prior.updatedAtIso) + 1) : nowMs).toJSON();
}

export function mergeRevisions<T extends ExerciseRevision>(
  local: readonly T[],
  incoming: readonly T[],
  winsTie: (candidate: T, current: T) => boolean,
): readonly T[] {
  if (!incoming.length) return local;
  const winners = new Map(local.map((entry) => [entry.id, entry]));
  let changed = false;
  for (const record of incoming) {
    const current = winners.get(record.id);
    if (current && current.updatedAtIso > record.updatedAtIso) continue;
    if (current && current.updatedAtIso === record.updatedAtIso && !winsTie(record, current)) continue;
    winners.set(record.id, record);
    changed = true;
  }
  if (!changed) return local;
  return [...winners.values()].sort((a, b) =>
    a.updatedAtIso === b.updatedAtIso
      ? (a.id < b.id ? -1 : 1)
      : a.updatedAtIso < b.updatedAtIso ? 1 : -1,
  );
}

export function mergeExerciseLibraries(a: ExerciseLibrary, b: ExerciseLibrary): ExerciseLibrary {
  return mergeRevisions(a, b, (candidate, current) => {
    if (!current.definition) return false;
    return !candidate.definition || tieBreakKey(candidate.definition) > tieBreakKey(current.definition);
  });
}

export function mergeExerciseVisibility(a: ExerciseVisibility, b: ExerciseVisibility): ExerciseVisibility {
  return mergeRevisions(a, b, (candidate, current) => candidate.hidden && !current.hidden);
}

export function normalizeExerciseVisibility(value: unknown): ExerciseVisibility {
  if (!Array.isArray(value)) return [];
  const records: ExerciseVisibilityRecord[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const { id, hidden, updatedAtIso } = raw;
    if (!isExerciseDefinitionId(id) || typeof hidden !== 'boolean' || typeof updatedAtIso !== 'string') continue;
    const time = Date.parse(updatedAtIso);
    if (Number.isFinite(time)) records.push({ id, hidden, updatedAtIso: new Date(time).toISOString() });
  }
  return mergeExerciseVisibility([], records);
}

export function hiddenExerciseIds(visibility: ExerciseVisibility): ReadonlySet<string> {
  return new Set(visibility.filter((entry) => entry.hidden).map((entry) => entry.id));
}

export function resolveExerciseDefinition(
  library: ExerciseLibrary, id: string, t: TranslateFn,
): ExerciseDefinition | undefined {
  const saved = library.find((record) => record.id === id)?.definition;
  if (saved) return saved;
  if (!isTrainer(id)) return;
  return createDefinition({ id, title: t(EXERCISE_LABEL_KEYS[exerciseTab(id)]), cues: '' }, id);
}

export function getLibraryDefinitions(
  library: ExerciseLibrary, mode: ResolvedWorkspaceMode, t: TranslateFn,
): ExerciseDefinition[] {
  if (mode.profile.id === 'advanced') return [];
  const trainers = INTERACTIVE_EXERCISES
    .filter((spec) => isCapabilityVisibleInMode(spec.requirement, mode))
    .map((spec) => trainerForMode(spec.id, mode));
  const definitions = trainers.map((trainer) => resolveExerciseDefinition(library, trainer, t)!);
  for (const { definition } of library) {
    if (definition && definition.id !== definition.trainer && trainers.includes(definition.trainer)) {
      definitions.push(definition);
    }
  }
  return definitions;
}
