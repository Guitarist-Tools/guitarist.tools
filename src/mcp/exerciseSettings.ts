import { BEND_INTERVALS, getAvailableBendNoteOptions, normalizeBendStringFilter } from '../domain/bending';
import { BEND_CURVE_SHAPES } from '../domain/bendCurve';
import { LEGATO_DRILLS } from '../domain/legato';
import { SCALE_DEFINITIONS } from '../domain/music';
import { RHYTHM_PATTERNS } from '../domain/rhythm';
import type { ExerciseWidgetConfig } from '../domain/routineWidgets';
import type { GuitarTuningConfig } from '../domain/tuning';

type SettingValue = string | number | boolean | null;
type SettingDefinition =
  | { readonly enum: readonly SettingValue[]; readonly description: string }
  | { readonly type: 'integer'; readonly minimum: number; readonly maximum: number; readonly description: string }
  | { readonly type: 'boolean'; readonly description: string }
  | { readonly anyOf: readonly SettingDefinition[]; readonly description: string }
  | { readonly type: 'array'; readonly items: SettingDefinition; readonly minItems: number; readonly maxItems: number; readonly description: string };

function choices(values: readonly SettingValue[], description: string): SettingDefinition {
  return { enum: values, description };
}

const scaleSettings = {
  keyIndex: { type: 'integer', minimum: 0, maximum: 11, description: 'Root pitch class. C = 0, B = 11.' },
  scaleType: choices(Object.keys(SCALE_DEFINITIONS), 'Scale to highlight.'),
} as const;
const bendString = choices([0, 1, 2, 3], 'Index 0 is the highest string.');
const bendMidi = {
  anyOf: [
    { type: 'integer', minimum: 0, maximum: 127, description: 'MIDI note number.' },
    choices([null], 'Any available note.'),
  ],
  description: 'A playable starting note for this bend configuration, or null for any note.',
} as const;

export function exerciseUsesMcpTempo(exerciseId: string): boolean {
  return exerciseId !== 'bending' && exerciseId !== 'song';
}

export function getMcpExerciseSettingDefinitions(
  exerciseId: string,
  tuning: GuitarTuningConfig,
): Readonly<Record<string, SettingDefinition>> {
  switch (exerciseId) {
    case 'galloping':
      return { patternId: choices(RHYTHM_PATTERNS.map((pattern) => pattern.id), 'Rhythm pattern.') };
    case 'legato':
      return {
        drillId: choices(LEGATO_DRILLS.map((drill) => drill.id), 'Legato drill.'),
        baseFret: choices([5, 7, 9, 12], 'Starting fret.'),
        stringIndex: {
          type: 'integer',
          minimum: 0,
          maximum: tuning.stringCount - 1,
          description: 'String for single-string drills. Index 0 is the highest string.',
        },
      };
    case 'bending':
      return {
        mode: choices(['regular', 'unison', 'curve'], 'Bending drill mode.'),
        intervalId: choices([...BEND_INTERVALS.map((interval) => interval.id), 'mix'], 'Bend interval. Unison supports half, full, one-half, and mix.'),
        stringFilter: {
          anyOf: [
            choices(['all'], 'All bendable strings.'),
            bendString,
            { type: 'array', items: bendString, minItems: 1, maxItems: 4, description: 'Selected string indices.' },
          ],
          description: 'All bendable strings, one index, or a list of indices. Unison uses indices 1–3.',
        },
        precision: choices(['standard', 'studio'], 'Pitch tolerance.'),
        orderMode: choices(['random', 'sequential'], 'Order of bend prompts.'),
        autoAdvance: { type: 'boolean', description: 'Advance once the bend locks in tune.' },
        startMidi: bendMidi,
        endMidi: bendMidi,
        curveShape: choices(BEND_CURVE_SHAPES.map((shape) => shape.id), 'Bend contour for curve mode.'),
        curveDurationMs: choices([2200, 3000, 4000], 'Time to follow the bend contour in milliseconds.'),
      };
    case 'caged':
    case 'caged-shapes':
    case 'caged-heatmap':
      return {
        ...scaleSettings,
        drillMode: choices(['shapes', 'heatmap'], 'CAGED shapes or live scale heatmap.'),
        showPentatonic: { type: 'boolean', description: 'Overlay pentatonic positions.' },
        showChord: { type: 'boolean', description: 'Overlay chord tones.' },
        showBluesNote: { type: 'boolean', description: 'Overlay the blue note.' },
      };
    case 'scale-heatmap':
      return scaleSettings;
    default:
      return {};
  }
}

function matchesSetting(value: unknown, definition: SettingDefinition): boolean {
  if ('enum' in definition) return definition.enum.some((choice) => choice === value);
  if ('anyOf' in definition) return definition.anyOf.some((item) => matchesSetting(value, item));
  if (definition.type === 'boolean') return typeof value === 'boolean';
  if (definition.type === 'array') {
    return Array.isArray(value) && value.length >= definition.minItems && value.length <= definition.maxItems &&
      value.every((item) => matchesSetting(item, definition.items));
  }
  return typeof value === 'number' && Number.isInteger(value) &&
    value >= definition.minimum && value <= definition.maximum;
}

export function applyMcpExerciseSettings(
  exerciseId: string,
  widget: ExerciseWidgetConfig,
  settings: Record<string, unknown>,
  tuning: GuitarTuningConfig,
): ExerciseWidgetConfig {
  const definitions = getMcpExerciseSettingDefinitions(exerciseId, tuning);
  for (const [name, value] of Object.entries(settings)) {
    const definition = Object.hasOwn(definitions, name) ? definitions[name] : undefined;
    if (!definition) {
      throw new Error(`Unknown setting "${name}" for ${exerciseId}. Available settings: ${Object.keys(definitions).join(', ') || 'none'}.`);
    }
    if (!matchesSetting(value, definition)) {
      throw new Error(`Invalid setting "${name}" for ${exerciseId}. ${definition.description}`);
    }
  }

  // Every supplied field was checked against this preset's configuration.
  const configured = { ...widget, ...settings } as ExerciseWidgetConfig;
  if (configured.type === 'scale-heatmap' && (settings.keyIndex !== undefined || settings.scaleType !== undefined)) {
    if (configured.advanced) {
      throw new Error('This Heatmap uses advanced settings. Change its key or scale in Workout Builder under Configure.');
    }
    return { ...configured, harmonic: undefined };
  }
  if (configured.type === 'bending') {
    const mode = configured.mode ?? 'regular';
    const intervalId = configured.intervalId ?? 'full';
    const interval = BEND_INTERVALS.find((item) => item.id === intervalId);
    const filter = configured.stringFilter;
    if (mode === 'unison' && interval && !interval.supportedInUnison) {
      throw new Error('Unison bends support half, full, one-half, and mix intervals.');
    }
    if (mode === 'unison' && (filter === 0 || (Array.isArray(filter) && filter.includes(0)))) {
      throw new Error('Unison bends require string indices 1–3.');
    }
    const stringFilter = normalizeBendStringFilter(filter);
    if (typeof configured.startMidi === 'number' || typeof configured.endMidi === 'number') {
      const pitches = getAvailableBendNoteOptions({ mode, intervalId, stringFilter, tuning }).map(({ midi }) => midi);
      for (const bound of ['startMidi', 'endMidi'] as const) {
        const midi = configured[bound];
        if (typeof midi === 'number' && !pitches.includes(midi)) {
          throw new Error(`${bound} must be a playable note for this bend: ${pitches.join(', ')}.`);
        }
      }
    }
    return filter !== undefined ? { ...configured, stringFilter } : configured;
  }
  return configured;
}
