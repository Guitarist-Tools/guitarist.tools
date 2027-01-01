import type { TranslateFn } from '../i18n/useI18n';
import { compositionTool, visibleStudies } from './compositions';
import type { ResolvedWorkspaceMode } from '../domain/modes/types';
import { getWorkoutExactDurationMin } from '../domain/routineStats';
import { resolveBlockWidget } from '../domain/routineWidgets';
import { filterWorkoutsByInstrument } from '../domain/todayWorkout';
import type { PracticeData, Workout, WorkoutBlock } from '../domain/types';
import type { PracticeContextValue } from '../state/practiceContext';
import { removeCustomWorkout } from '../state/storage';
import { assertArgumentKeys, boundedInteger, McpToolError, optionalInteger, optionalString } from './arguments';
import { chordSequenceTool } from './chordSequences';
import { getBuilderCatalog, loadMcpLibrary, readTabExcerpt, searchLibrary } from './library';
import { getMetronome, setMetronome } from './metronome';
import { organizationTool } from './organization';
import { getMcpRoutineId, prepareMcpRoutine, prepareMcpRoutineEdit } from './routine';
import { statsTool } from './stats';
import { tabTool } from './tabs';
import { lookupChords, lookupScales, solveChordVoicings } from './theory';

type Arguments = Record<string, unknown>;

export interface ToolRequest {
  id: string;
  tool: string;
  arguments: Arguments;
}

export interface ToolContext extends Pick<PracticeContextValue, 'data' | 'persistPracticeChange'> {
  mode: ResolvedWorkspaceMode;
  t?: TranslateFn;
  openRoutine: (routine: Workout) => Promise<boolean>;
  hasUnsavedTab?: (id: string) => boolean;
  editingBlock: (routineId: string) => string | undefined;
}

function summary(workout: Workout) {
  return {
    routineId: workout.id,
    name: workout.name,
    instrument: workout.instrument ?? 'guitar',
    updatedAt: workout.updatedAt ?? '',
    totalDurationMin: getWorkoutExactDurationMin(workout),
    blockCount: workout.blocks.length,
  };
}

function describeBlock(block: WorkoutBlock) {
  const widget = resolveBlockWidget(block);
  const directTab = widget.type === 'tab';
  const legacyTab = widget.type === 'timer' && Boolean(block.tabBars?.length || block.tab);
  const tab = directTab || legacyTab;
  const songBpm = widget.type === 'song' && widget.sourceBpm
    ? widget.sourceBpm * (widget.playbackRate ?? 1)
    : undefined;
  return {
    blockId: block.id,
    ...(block.libraryExerciseId ? { libraryExerciseId: block.libraryExerciseId } : {}),
    title: block.title,
    subtitle: block.subtitle,
    durationMin: block.durationMin,
    cues: block.cues,
    bpm: widget.type === 'song' ? songBpm : widget.type === 'bending' ? undefined : block.defaultBpm,
    type: tab ? 'tab' : widget.type === 'song' ? 'song' : 'exercise',
    widget,
    ...(directTab ? {
      tabId: widget.tabId,
      ...(widget.trackId ? { trackId: widget.trackId } : {}),
      ...(widget.sourceBpm !== undefined ? { sourceBpm: widget.sourceBpm } : {}),
    } : {}),
    ...(legacyTab ? {
      barCount: block.tabBars?.length,
      tuning: block.tabTuning,
      capo: block.tabCapo ?? 0,
      sourceBpm: block.tabSourceBpm,
      playbackRate: block.tabSourceBpm ? block.defaultBpm / block.tabSourceBpm : undefined,
    } : {}),
  };
}

function availableRoutines(context: ToolContext) {
  return filterWorkoutsByInstrument(context.data.customWorkouts, context.mode.instrument.id, context.mode.profile.id);
}

function findRoutine(context: ToolContext, routineId: unknown) {
  const choices = availableRoutines(context);
  const found = choices.find((workout) => workout.id === routineId);
  if (!found) {
    throw new McpToolError('Choose a routine in the active instrument from get_routines.', {
      choices: choices.slice(0, 20).map(summary),
    });
  }
  return found;
}

function getRoutines(context: ToolContext, args: Arguments) {
  if (args.routineId !== undefined) {
    if (Object.keys(args).length !== 1) throw new Error('Supply only routineId for routine details.');
    const workout = findRoutine(context, args.routineId);
    return { ...summary(workout), description: workout.description, blocks: workout.blocks.map(describeBlock) };
  }
  assertArgumentKeys(args, ['query', 'offset', 'limit']);
  const offset = boundedInteger(optionalInteger(args.offset, 'offset') ?? 0, 'offset', 0);
  const limit = boundedInteger(optionalInteger(args.limit, 'limit') ?? 20, 'limit', 1, 50);
  const match = optionalString(args.query, 'query')?.trim().toLowerCase() ?? '';
  const routines = availableRoutines(context).filter((routine) => routine.name.toLowerCase().includes(match));
  return {
    routines: routines.slice(offset, offset + limit).map(summary),
    total: routines.length,
    nextOffset: offset + limit < routines.length ? offset + limit : null,
  };
}

async function saveRoutine(context: ToolContext, args: Arguments, edit: boolean) {
  const { data, mode, persistPracticeChange, openRoutine } = context;
  const previous = edit ? findRoutine(context, args.routineId) : undefined;
  const id = previous?.id ?? getMcpRoutineId(args);
  const find = (state: PracticeData) => state.customWorkouts.find((item) => item.id === id);
  const existing = find(data);
  if (!edit && existing) {
    if (!availableRoutines(context).includes(existing)) {
      throw new McpToolError('That requestId was already used in a different workspace. Use a new requestId.');
    }
    return reportSaved(existing, openRoutine);
  }
  const blocks: unknown[] = Array.isArray(args.blocks) ? args.blocks : [];
  const includes = (type: string) => blocks.some((block) => block && typeof block === 'object' &&
    'type' in block && block.type === type);
  const includeSongs = includes('song');
  const library = includeSongs || includes('tab')
    ? await loadMcpLibrary(data, { includeSongs })
    : { tabs: [], songs: [], songsStatus: 'not_requested' as const };
  const builder = { mode, tuning: data.guitarTuning, library, studies: visibleStudies(context) };
  const workout = previous
    ? prepareMcpRoutineEdit(args, previous, builder)
    : prepareMcpRoutine(args, builder);
  const saved = await persistPracticeChange((latest) => {
    const current = find(latest);
    if (!previous && current) {
      if (!availableRoutines({ ...context, data: latest }).includes(current)) {
        throw new McpToolError('That requestId was already used in a different workspace. Use a new requestId.');
      }
      return latest;
    }
    if (previous !== current) throw new Error('The routine changed. Read it again before editing.');
    const editing = previous && context.editingBlock(id);
    if (editing && !workout.blocks.some((block) => block.id === editing && previous.blocks.includes(block))) {
      throw new Error('This block is open in the Builder. Finish editing it before retrying.');
    }
    if (latest.deletedWorkoutIds?.[id]) throw new Error('This routine was deleted. Use a new requestId.');
    if (latest.workspaceMode !== data.workspaceMode || latest.guitarTuning !== data.guitarTuning) {
      throw new Error('The instrument or tuning changed. Refresh the Builder catalog and retry.');
    }
    if (workout === previous) return latest;
    if (workout.blocks.some((block) => block.libraryExerciseId) &&
        (latest.studies !== data.studies || latest.exerciseVisibility !== data.exerciseVisibility)) {
      throw new Error('The exercise library changed. Read it again before linking a study.');
    }
    const customWorkouts = previous
      ? latest.customWorkouts.map((item) => item === previous ? workout : item)
      : [workout, ...latest.customWorkouts];
    return { ...latest, customWorkouts };
  });
  return reportSaved(find(saved) ?? workout, openRoutine);
}

async function reportSaved(workout: Workout, openRoutine: ToolContext['openRoutine']) {
  const opened = await openRoutine(workout);
  return { ...summary(workout), opened, status: opened ? 'saved, opened' : 'saved, opening deferred' };
}

async function deleteRoutine(context: ToolContext, args: Arguments) {
  assertArgumentKeys(args, ['routineId', 'expectedUpdatedAt']);
  const previous = findRoutine(context, args.routineId);
  if (typeof args.expectedUpdatedAt !== 'string' || args.expectedUpdatedAt !== (previous.updatedAt ?? '')) {
    throw new McpToolError('The routine changed. Read it again before deleting.');
  }
  if (context.editingBlock(previous.id)) {
    throw new McpToolError('This routine is open in the Builder. Finish editing it before deleting.');
  }
  await context.persistPracticeChange((latest) => {
    const current = latest.customWorkouts.find((item) => item.id === previous.id);
    if (!current || (current.updatedAt ?? '') !== (previous.updatedAt ?? '')) {
      throw new McpToolError('The routine changed. Read it again before deleting.');
    }
    if (context.editingBlock(previous.id)) {
      throw new McpToolError('This routine is open in the Builder. Finish editing it before deleting.');
    }
    return removeCustomWorkout(latest, previous.id, new Date().toISOString());
  });
  return { deleted: true, routineId: previous.id, name: previous.name };
}

async function runTool({ tool, arguments: args }: ToolRequest, context: ToolContext) {
  const { data, mode, persistPracticeChange } = context;
  if ((tool === 'get_builder_catalog' || tool === 'get_metronome') && Object.keys(args).length) {
    throw new Error(`${tool} takes no arguments.`);
  }
  if (/^(?:list_(?:exercises|materials)|(?:read|validate|create|edit|duplicate|delete)_(?:exercise|material))$/.test(tool)) {
    return compositionTool({ tool, arguments: args }, context);
  }
  switch (tool) {
    case 'get_builder_catalog': return {
      ...getBuilderCatalog(mode, data.guitarTuning, data.handSpan),
      libraryExercises: visibleStudies(context).map(({ id, revision, title, bpm }) =>
        ({ libraryExerciseId: id, revision, title, defaultBpm: bpm })),
    };
    case 'lookup_scales': return lookupScales(mode, data, args);
    case 'lookup_chords': return lookupChords(mode, data, args);
    case 'solve_chord_voicings': return solveChordVoicings(mode, data, args);
    case 'get_metronome': return getMetronome(data);
    case 'set_metronome': return getMetronome(await persistPracticeChange((state) => setMetronome(state, args)));
    case 'list_tab_folders':
    case 'create_tab_folder':
    case 'read_tab':
    case 'create_tab':
    case 'edit_tab': return tabTool(tool, args, context);
    case 'list_exercise_organization':
    case 'organize_exercises':
    case 'edit_exercise_organization':
    case 'set_exercise_visibility':
    case 'get_exercise_note':
    case 'set_exercise_note': return organizationTool(tool, args, context);
    case 'list_chord_sequences':
    case 'read_chord_sequence':
    case 'create_chord_sequence':
    case 'edit_chord_sequence':
    case 'delete_chord_sequence': return chordSequenceTool(tool, args, context);
    case 'get_practice_stats':
    case 'list_practice_history': return statsTool(tool, args, context);
    case 'search_library': return searchLibrary(await loadMcpLibrary(data), args);
    case 'read_tab_excerpt': {
      const trimmedTabId = typeof args.tabId === 'string' ? args.tabId.trim() : '';
      const includeSongs = trimmedTabId.length > 0 && !/^(builder|tabs):/.test(trimmedTabId);
      return readTabExcerpt(await loadMcpLibrary(data, { includeSongs }), args);
    }
    case 'get_routines': return getRoutines(context, args);
    case 'create_routine': return saveRoutine(context, args, false);
    case 'edit_routine': return saveRoutine(context, args, true);
    case 'delete_routine': return deleteRoutine(context, args);
    default: throw new Error('Unknown MCP tool.');
  }
}

export async function handleTool(request: ToolRequest, context: ToolContext) {
  try {
    return { ok: true, data: await runTool(request, context) };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'The tool could not complete the request.',
      details: error instanceof McpToolError ? error.details : undefined,
    };
  }
}
