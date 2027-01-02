import { createStudyBlock } from '../domain/linkedWorkouts';
import type { Study } from '../domain/studies';
import { LEGATO_DRILLS } from '../domain/legato';
import type { ResolvedWorkspaceMode } from '../domain/modes/types';
import {
  createWidgetBlock,
  getVisibleExercisePresets,
  resolveBlockWidget,
  widgetToCagedConfig,
} from '../domain/routineWidgets';
import { METRONOME_BPM_RANGE } from '../domain/studioMetronome';
import { tabBarsToAsciiSnippet } from '../domain/tabBuilder';
import { copyExcerpt } from '../domain/studyTab';
import { getEffectiveBpmAtBar } from '../domain/tabModel';
import { MAX_SONG_PLAYBACK_RATE, MIN_SONG_PLAYBACK_RATE } from '../domain/trackStudioPrefs';
import type { GuitarTuningConfig } from '../domain/tuning';
import type { Workout, WorkoutBlock } from '../domain/types';
import { applyMcpExerciseSettings, exerciseUsesMcpTempo } from './exerciseSettings';
import { McpLibraryError, resolveStudioSong, resolveTabExcerpt, type McpLibrary } from './library';

interface RoutineContext {
  mode: ResolvedWorkspaceMode;
  tuning: GuitarTuningConfig;
  library: McpLibrary;
  studies?: readonly Study[];
}

const MAX_BLOCKS = 24;
const TAB_RATE_MIN = 0.25;
const TAB_RATE_MAX = 1.5;
const COMMON_BLOCK_KEYS = ['type', 'title', 'durationMin', 'bpm', 'cues'];

function objectValue(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${field} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function validateKeys(value: Record<string, unknown>, allowed: readonly string[]): void {
  const unknownField = Object.keys(value).find((key) => !allowed.includes(key));
  if (unknownField !== undefined) throw new Error(`Unexpected field "${unknownField}".`);
}

function boundedText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    throw new Error(`${field} must contain 1–${maxLength} characters.`);
  }
  return value.trim();
}

function optionalText(value: unknown, field: string, maxLength: number): string | undefined {
  return value === undefined ? undefined : boundedText(value, field, maxLength);
}

function boundedNumber(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${field} must be between ${min} and ${max}.`);
  }
  return value;
}

function optionalBar(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${field} must be a one-based bar number.`);
  }
  return value;
}

function coachingCues(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 12) {
    throw new Error('cues must be an array of up to 12 coaching cues.');
  }
  return value.map((cue) => boundedText(cue, 'Each cue', 500));
}

function descriptionText(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length > 1000) {
    throw new Error('Routine description must be a string of at most 1000 characters.');
  }
  return value.trim();
}

function blockDuration(value: unknown): number {
  const minutes = boundedNumber(value, 'durationMin', 1, 90);
  if (Math.abs(minutes * 60 - Math.round(minutes * 60)) > 1e-8) {
    throw new Error('durationMin must correspond to a whole number of seconds.');
  }
  return minutes;
}

function optionalTempo(raw: Record<string, unknown>, study = false): number | undefined {
  if (raw.bpm === undefined) return undefined;
  if (raw.playbackRate !== undefined) throw new Error('Supply bpm or playbackRate.');
  if (study) return boundedNumber(raw.bpm, 'bpm', 20, 400);
  return boundedNumber(raw.bpm, 'bpm', METRONOME_BPM_RANGE.min, METRONOME_BPM_RANGE.max);
}

export function getMcpRoutineId(input: unknown): string {
  const { requestId } = objectValue(input, 'Routine');
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(requestId)) {
    throw new Error('requestId must contain 1–128 ASCII letters, digits, dots, colons, underscores or hyphens and begin with a letter or digit.');
  }
  return `mcp-routine-${requestId}`;
}

function prepareExercise(
  raw: Record<string, unknown>,
  context: RoutineContext,
  overrides: Partial<WorkoutBlock>,
): WorkoutBlock {
  if (raw.libraryExerciseId !== undefined) {
    validateKeys(raw, ['type', 'libraryExerciseId', 'bpm', 'durationMin']);
    const study = context.studies?.find((entry) => entry.id === raw.libraryExerciseId);
    if (!study) throw new Error('Choose a compatible libraryExerciseId from list_exercises.');
    return createStudyBlock(study, overrides);
  }
  validateKeys(raw, [...COMMON_BLOCK_KEYS, 'exerciseId', 'settings']);
  const exerciseId = boundedText(raw.exerciseId, 'exerciseId', 100);
  const presets = context.mode.profile.id === 'advanced' ? [] : getVisibleExercisePresets(context.mode).filter((preset) => preset.id !== 'song');
  const preset = presets.find((candidate) => candidate.id === exerciseId);
  const widget = exerciseId === 'timer' ? { type: 'timer' } as const : preset?.buildWidget();
  if (!widget) {
    throw new Error(`Exercise "${exerciseId}" is unavailable in the current workspace. Available exercise IDs: ${[...presets.map(({ id }) => id), 'timer'].join(', ')}.`);
  }
  if (overrides.defaultBpm !== undefined && !exerciseUsesMcpTempo(exerciseId)) {
    throw new Error(`${exerciseId} does not use a tempo setting.`);
  }
  const settings = raw.settings === undefined ? {} : objectValue(raw.settings, 'settings');
  const configured = applyMcpExerciseSettings(exerciseId, widget, settings, context.tuning);
  const defaultBpm = overrides.defaultBpm;
  const legatoDrill = configured.type === 'legato'
    ? LEGATO_DRILLS.find((drill) => drill.id === configured.drillId)
    : undefined;
  return createWidgetBlock(
    configured.type === 'gallop' && defaultBpm !== undefined ? { ...configured, bpm: defaultBpm } : configured,
    {
      ...overrides,
      title: overrides.title ?? preset?.label,
      subtitle: preset?.subtitle,
      defaultBpm: defaultBpm ?? legatoDrill?.defaultBpm,
    },
  );
}

function prepareTabBlock(
  raw: Record<string, unknown>,
  library: McpLibrary,
  overrides: Partial<WorkoutBlock>,
): WorkoutBlock {
  validateKeys(raw, [...COMMON_BLOCK_KEYS, 'tabId', 'section', 'startBar', 'endBar', 'playbackRate']);
  const tabId = boundedText(raw.tabId, 'tabId', 300);
  const section = optionalText(raw.section, 'section', 300);
  const startBar = optionalBar(raw.startBar, 'startBar');
  const endBar = optionalBar(raw.endBar, 'endBar');
  const excerpt = resolveTabExcerpt(library, { tabId, section, startBar, endBar });
  const sourceBpm = excerpt.bpm;
  const defaultBpm = overrides.defaultBpm ?? sourceBpm * (
    raw.playbackRate === undefined ? 1 : boundedNumber(raw.playbackRate, 'playbackRate', TAB_RATE_MIN, TAB_RATE_MAX)
  );
  boundedNumber(defaultBpm, 'Excerpt practice tempo (BPM)', METRONOME_BPM_RANGE.min, METRONOME_BPM_RANGE.max);
  boundedNumber(defaultBpm / sourceBpm, 'Excerpt playback rate', TAB_RATE_MIN, TAB_RATE_MAX);
  const bars = copyExcerpt(excerpt.candidate.bars, excerpt.startBar, excerpt.bars);
  const { candidate, tuning } = excerpt;
  const passage = excerpt.startBar === excerpt.endBar
    ? `bar ${excerpt.startBar}`
    : `bars ${excerpt.startBar}–${excerpt.endBar}`;
  return createWidgetBlock({ type: 'timer' }, {
    ...overrides,
    title: overrides.title ?? [candidate.title, excerpt.section ?? candidate.trackName].filter(Boolean).join(' · '),
    subtitle: [candidate.artist, candidate.trackName, passage].filter(Boolean).join(' · '),
    defaultBpm,
    beatsPerBar: bars[0]?.beats ?? 4,
    cues: overrides.cues ?? [],
    tabBars: bars,
    tab: tabBarsToAsciiSnippet(bars, tuning),
    tabTuning: structuredClone(tuning),
    tabSourceBpm: sourceBpm,
    tabCapo: candidate.capo,
  });
}

function prepareSongBlock(
  raw: Record<string, unknown>,
  library: McpLibrary,
  overrides: Partial<WorkoutBlock>,
): WorkoutBlock {
  validateKeys(raw, [...COMMON_BLOCK_KEYS, 'songId', 'section', 'playbackRate']);
  const songId = boundedText(raw.songId, 'songId', 300);
  const section = optionalText(raw.section, 'section', 300);
  const song = resolveStudioSong(library, songId, section);
  const sourceBpm = song.job.median_bpm;
  if (overrides.defaultBpm !== undefined && (!sourceBpm || sourceBpm <= 0)) {
    throw new Error('This track has no detected tempo. Set playbackRate to control its speed.');
  }
  const requestedRate = overrides.defaultBpm === undefined
    ? raw.playbackRate ?? 1
    : overrides.defaultBpm / (sourceBpm ?? 1);
  const playbackRate = boundedNumber(requestedRate, 'Song playback rate', MIN_SONG_PLAYBACK_RATE, MAX_SONG_PLAYBACK_RATE);
  return createWidgetBlock({
    type: 'song',
    trackJobId: song.job.id,
    strictTrackJobId: true,
    songTitle: song.title,
    sourceBpm: sourceBpm && sourceBpm > 0 ? sourceBpm : undefined,
    artist: song.artist,
    sectionQuery: song.section,
    sectionRange: song.sectionRange,
    autoLoop: Boolean(song.sectionRange),
    playbackRate,
  }, {
    ...overrides,
    title: overrides.title ?? song.title,
    subtitle: [song.artist, song.section].filter(Boolean).join(' · '),
    defaultBpm: sourceBpm ? sourceBpm * playbackRate : undefined,
    cues: overrides.cues ?? [],
  });
}

function prepareBlock(input: unknown, context: RoutineContext, id: string): WorkoutBlock {
  const raw = objectValue(input, 'Block');
  const overrides: Partial<WorkoutBlock> = {
    id,
    title: optionalText(raw.title, 'Block title', 160),
    durationMin: blockDuration(raw.durationMin),
    defaultBpm: optionalTempo(raw, raw.type === 'exercise' && raw.libraryExerciseId !== undefined),
    useBlockTempo: raw.bpm !== undefined ? true : undefined,
    cues: coachingCues(raw.cues),
  };
  switch (raw.type) {
    case 'exercise': return prepareExercise(raw, context, overrides);
    case 'tab': return prepareTabBlock(raw, context.library, overrides);
    case 'song': return prepareSongBlock(raw, context.library, overrides);
    default: throw new Error('Block type must be exercise, tab, or song.');
  }
}

function indexedBlock<T>(index: number, prepare: () => T): T {
  try {
    return prepare();
  } catch (error) {
    const message = `Block ${index + 1}: ${error instanceof Error ? error.message : String(error)}`;
    if (error instanceof McpLibraryError) throw new McpLibraryError(message, error.details);
    throw new Error(message, { cause: error });
  }
}

export function prepareMcpRoutine(input: unknown, context: RoutineContext): Workout {
  const raw = objectValue(input, 'Routine');
  validateKeys(raw, ['requestId', 'name', 'description', 'blocks']);
  const id = getMcpRoutineId(raw);
  const name = boundedText(raw.name, 'Routine name', 160);
  const description = raw.description === undefined ? '' : descriptionText(raw.description);
  if (!Array.isArray(raw.blocks) || raw.blocks.length === 0 || raw.blocks.length > MAX_BLOCKS) {
    throw new Error(`blocks must contain 1–${MAX_BLOCKS} exercises, tab excerpts, or Songs Studio tracks.`);
  }
  const updatedAt = new Date().toISOString();
  const blocks = raw.blocks.map((inputBlock, index) =>
    indexedBlock(index, () => ({ ...prepareBlock(inputBlock, context, `${id}-block-${index + 1}`), updatedAt })),
  );
  return { id, name, description, blocks, updatedAt, source: 'custom', instrument: context.mode.instrument.id, isPinned: true };
}

function editBlock(
  input: Record<string, unknown>,
  current: WorkoutBlock,
  tuning: GuitarTuningConfig,
  updatedAt: string,
): WorkoutBlock {
  validateKeys(input, ['blockId', 'title', 'durationMin', 'bpm', 'playbackRate', 'settings', 'cues']);
  let widget = resolveBlockWidget(current);
  const exerciseId = widget.type === 'gallop' ? 'galloping' : widget.type;
  const bpm = optionalTempo(input, widget.type === 'study' || widget.type === 'tab');
  let defaultBpm = bpm ?? current.defaultBpm;
  let tabSourceBpm = current.tabSourceBpm;
  const cues = coachingCues(input.cues);
  const cuesChanged = cues !== undefined && (cues.length !== current.cues.length ||
    cues.some((cue, index) => cue !== current.cues[index]));
  const title = optionalText(input.title, 'Block title', 160) ?? current.title;
  const settings = input.settings === undefined ? {} : objectValue(input.settings, 'settings');
  const hasSettings = Object.keys(settings).length > 0;
  if (current.libraryExerciseId && (title !== current.title || cuesChanged || hasSettings)) {
    throw new Error('This block follows a library exercise. In Workout Builder, choose Configure → Unlink before changing its title, cues or settings.');
  }
  if (hasSettings) widget = applyMcpExerciseSettings(exerciseId, widget, settings, tuning);

  if (bpm !== undefined || input.playbackRate !== undefined) {
    if (widget.type === 'song') {
      if (bpm !== undefined && !widget.sourceBpm) {
        throw new Error('This block has no saved source tempo. Set playbackRate to control the speed.');
      }
      const requestedRate = bpm === undefined ? input.playbackRate : bpm / (widget.sourceBpm ?? 1);
      const playbackRate = boundedNumber(requestedRate, 'Song playback rate', MIN_SONG_PLAYBACK_RATE, MAX_SONG_PLAYBACK_RATE);
      if (widget.sourceBpm) defaultBpm = widget.sourceBpm * playbackRate;
      widget = { ...widget, playbackRate };
    } else if (current.tabSourceBpm || input.playbackRate !== undefined) {
      if (!current.tabBars?.length && !current.tab?.trim()) {
        throw new Error('playbackRate applies to tab excerpts and Songs Studio tracks.');
      }
      tabSourceBpm ??= getEffectiveBpmAtBar(current.tabBars ?? [], current.defaultBpm, 0);
      const rate = bpm === undefined
        ? boundedNumber(input.playbackRate, 'Excerpt playback rate', TAB_RATE_MIN, TAB_RATE_MAX)
        : boundedNumber(bpm / tabSourceBpm, 'Excerpt playback rate', TAB_RATE_MIN, TAB_RATE_MAX);
      defaultBpm = boundedNumber(tabSourceBpm * rate, 'Excerpt practice tempo (BPM)', METRONOME_BPM_RANGE.min, METRONOME_BPM_RANGE.max);
    } else if (!exerciseUsesMcpTempo(exerciseId)) {
      throw new Error(`${exerciseId} does not use a tempo setting.`);
    } else if (widget.type === 'gallop') {
      widget = { ...widget, bpm };
    } else if (widget.type === 'study') {
      widget = { ...widget, tempoMode: 'custom' };
    }
  }

  const durationMin = input.durationMin === undefined ? current.durationMin : blockDuration(input.durationMin);
  const originalWidget = resolveBlockWidget(current);
  const widgetChanged = JSON.stringify(widget) !== JSON.stringify(originalWidget);
  const useBlockTempo = bpm !== undefined ? true : current.useBlockTempo;
  if (!widgetChanged && !cuesChanged && useBlockTempo === current.useBlockTempo &&
    title === current.title && durationMin === current.durationMin &&
    defaultBpm === current.defaultBpm && tabSourceBpm === current.tabSourceBpm) {
    return current;
  }
  return {
    ...current,
    ...(widgetChanged ? { widget } : {}),
    ...(widgetChanged && widget.type === 'caged' ? { caged: widgetToCagedConfig(widget, current.caged) } : {}),
    title,
    durationMin,
    defaultBpm,
    useBlockTempo,
    tabSourceBpm,
    cues: cues ?? current.cues,
    updatedAt,
  };
}

export function prepareMcpRoutineEdit(input: unknown, current: Workout, context: RoutineContext): Workout {
  const raw = objectValue(input, 'Routine edit');
  validateKeys(raw, ['routineId', 'expectedUpdatedAt', 'name', 'description', 'blocks']);
  if (raw.routineId !== current.id) throw new Error('The routine ID does not match the selected routine.');
  if (typeof raw.expectedUpdatedAt !== 'string' || raw.expectedUpdatedAt !== (current.updatedAt ?? '')) {
    throw new Error('The routine has changed. Read it again before editing.');
  }
  const name = optionalText(raw.name, 'Routine name', 160) ?? current.name;
  const description = raw.description === undefined ? current.description : descriptionText(raw.description);
  const priorStamp = Date.parse(current.updatedAt);
  const updatedAt = new Date(Math.max(Date.now(), Number.isFinite(priorStamp) ? priorStamp + 1 : 0)).toISOString();
  let blocks = current.blocks;
  if (raw.blocks !== undefined) {
    const maxBlocks = Math.max(MAX_BLOCKS, current.blocks.length);
    if (!Array.isArray(raw.blocks) || raw.blocks.length < 1 || raw.blocks.length > maxBlocks) {
      throw new Error(`blocks must be an ordered array of 1–${maxBlocks} blocks.`);
    }
    const byId = new Map(current.blocks.map((block) => [block.id, block]));
    const retained = new Set<string>();
    blocks = raw.blocks.map((inputBlock, index) => indexedBlock(index, () => {
      const block = objectValue(inputBlock, 'Block');
      if (!Object.hasOwn(block, 'blockId')) {
        const uniqueId = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
        return { ...prepareBlock(block, context, `mcp-block-${uniqueId}`), updatedAt };
      }
      const blockId = boundedText(block.blockId, 'blockId', 300);
      if (retained.has(blockId)) throw new Error(`Block "${blockId}" appears more than once.`);
      const existing = byId.get(blockId);
      if (!existing) throw new Error(`Block "${blockId}" is unavailable in this routine. Read the routine again.`);
      retained.add(blockId);
      return editBlock(block, existing, context.tuning, updatedAt);
    }));
  }

  if (name === current.name && description === current.description &&
    blocks.length === current.blocks.length && blocks.every((block, index) => block === current.blocks[index])) {
    return current;
  }
  const retainedIds = new Set(blocks.map((block) => block.id));
  const deletedBlockIds = { ...current.deletedBlockIds };
  for (const { id } of current.blocks) {
    if (!retainedIds.has(id)) deletedBlockIds[id] = updatedAt;
  }
  return {
    ...current,
    name,
    description,
    blocks,
    ...(Object.keys(deletedBlockIds).length > 0 ? { deletedBlockIds } : {}),
    updatedAt,
  };
}
