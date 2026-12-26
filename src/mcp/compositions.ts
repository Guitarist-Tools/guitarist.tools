import { DEFAULT_ADVANCED_HEATMAP } from '../domain/advancedHeatmap';
import { hiddenExerciseIds } from '../domain/exerciseLibrary';
import { indexOrganization, organizeExercises, type NamedItem } from '../domain/exerciseOrganization';
import {
  deleteStudy, duplicateStudy, fromSequence, getMaterials, getStudies, makeMetronome, makeSong, materialHeader,
  mergeStudies, newStudy, reviseStudy, validateMaterial, validateStudy,
  type Material, type Study, type TabMaterial,
} from '../domain/studies';
import { moduleKinds, moduleViews, newBlankStudy } from '../domain/studyModules';
import { copyExcerpt } from '../domain/studyTab';
import { refreshStudyWorkouts } from '../domain/studyWorkouts';
import { inferTuningInstrument } from '../domain/tuning';
import type { PracticeData } from '../domain/types';
import { en } from '../i18n/locales/en';
import type { TranslateFn } from '../i18n/useI18n';
import { assertArgumentKeys, boundedInteger, creationId, McpToolError, objectField, optionalInteger, optionalString } from './arguments';
import { loadMcpLibrary, resolveTabExcerpt } from './library';
import { findOrgItem } from './organization';
import type { ToolContext, ToolRequest } from './tools';

type Draft = Study | Material;
type Fields = Record<string, unknown>;
const materialFields = {
  rhythm: ['steps'],
  melody: ['mode', 'values'],
  harmony: ['sequence', 'sequenceId', 'durations', 'source', 'showChordTab', 'voicingOptions', 'variationCycles'],
  scale: ['settings'],
  metronome: ['note', 'accent', 'sound', 'accentSound', 'overrides', 'groupsByMeter', 'ramp'],
  tab: ['tuning', 'capo', 'bpm', 'bars', 'source'],
  song: ['trackJobId', 'strictTrackJobId', 'songTitle', 'artist', 'sourceBpm', 'playbackRate', 'sectionQuery', 'sectionRange', 'autoLoop', 'autoCountIn'],
} as const;
const kinds = Object.keys(materialFields) as Material['kind'][];
const headerKeys = ['kind', 'version', 'instrument', 'title', 'revision', 'id', 'basedOnRevision'];
const fallbackT: TranslateFn = (key) => en[key];

export function visibleStudies({ data, mode, t }: ToolContext) {
  const hidden = hiddenExerciseIds(data.exerciseVisibility);
  return getStudies(data.studies ?? [], mode, t ?? fallbackT).filter(({ id }) => !hidden.has(id));
}

function catalog(context: ToolContext, exercise: boolean): Draft[] {
  return exercise ? visibleStudies(context) : getMaterials(context.data.studies ?? [], context.mode.instrument.id);
}

function list(context: ToolContext, exercise: boolean, args: Fields) {
  assertArgumentKeys(args, exercise ? ['query', 'folder', 'tag', 'offset', 'limit'] : ['query', 'offset', 'limit']);
  const query = optionalString(args.query, 'query')?.toLowerCase().trim() ?? '';
  const offset = boundedInteger(optionalInteger(args.offset, 'offset') ?? 0, 'offset', 0);
  const limit = boundedInteger(optionalInteger(args.limit, 'limit') ?? 20, 'limit', 1, 50);
  const orgIndex = exercise ? indexOrganization(context.data.exerciseOrganization) : undefined;
  let folderFilter: NamedItem | null | undefined;
  let tagFilter: NamedItem | undefined;
  let missingFilter = false;
  if (exercise && orgIndex) {
    if (args.folder === null) {
      folderFilter = null;
    } else if (args.folder !== undefined) {
      const raw = optionalString(args.folder, 'folder');
      if (!raw?.trim()) throw new McpToolError('folder must be a non-empty string or null.');
      folderFilter = findOrgItem(orgIndex, 'folder', raw);
      if (!folderFilter) missingFilter = true;
    }
    if (args.tag !== undefined) {
      const raw = optionalString(args.tag, 'tag');
      if (!raw?.trim()) throw new McpToolError('tag must be a non-empty string.');
      tagFilter = findOrgItem(orgIndex, 'tag', raw);
      if (!tagFilter) missingFilter = true;
    }
  }
  const choices = missingFilter
    ? []
    : catalog(context, exercise).filter(({ id, title }) => {
        if (query && !title.toLowerCase().includes(query)) return false;
        if (orgIndex && folderFilter !== undefined) {
          const current = orgIndex.locations.get(id) ?? null;
          if (folderFilter === null ? current !== null : current?.id !== folderFilter.id) return false;
        }
        if (orgIndex && tagFilter && !orgIndex.tagsOf(id).some((item) => item.id === tagFilter.id)) return false;
        return true;
      });
  const page = choices.slice(offset, offset + limit).map(({ id, revision, kind, title }) => ({
    id, revision, kind, title,
    ...(orgIndex ? { folder: orgIndex.locations.get(id) ?? null, tags: orgIndex.tagsOf(id) } : {}),
  }));
  const instrument = context.mode.instrument.id;
  return {
    instrument, total: choices.length, nextOffset: offset + limit < choices.length ? offset + limit : null,
    ...(exercise ? { exercises: page } : {
      materials: page,
      chordSequences: context.data.chordSequences.filter((s) => inferTuningInstrument(s.tuning) === instrument)
        .filter((s) => s.name.toLowerCase().includes(query)).map(({ id, name }) => ({ sequenceId: id, name })),
    }),
  };
}

function find(context: ToolContext, exercise: boolean, args: Fields): Draft {
  const value = catalog(context, exercise).find(({ id }) => id === args.id);
  if (!value) throw new McpToolError(`Choose a current ID from ${exercise ? 'list_exercises' : 'list_materials'}.`);
  return value;
}

async function importTab(context: ToolContext, input: unknown): Promise<TabMaterial> {
  const fields = objectField(input, 'tabSource');
  assertArgumentKeys(fields, ['tabId', 'startBar', 'endBar', 'section']);
  const tabId = optionalString(fields.tabId, 'tabId');
  if (!tabId) throw new McpToolError('tabSource.tabId is required. Use search_library.');
  // Read the full selected range, independent of the read_tab_excerpt pagination window.
  const source = await loadMcpLibrary(context.data, { includeSongs: false });
  const { candidate, tuning, bpm, startBar, endBar, bars } = resolveTabExcerpt(source, {
    tabId, section: optionalString(fields.section, 'section'),
    startBar: optionalInteger(fields.startBar, 'startBar'), endBar: optionalInteger(fields.endBar, 'endBar'),
  });
  const instrument = context.mode.instrument.id;
  if (inferTuningInstrument(tuning) !== instrument) throw new McpToolError('Choose a tab for the active instrument.');
  return {
    ...materialHeader(instrument, candidate.title), kind: 'tab', tuning, bpm, capo: candidate.capo ?? 0,
    bars: copyExcerpt(candidate.bars, startBar, bars),
    source: { id: candidate.songId, trackId: candidate.trackId, updatedAt: candidate.updatedAt ?? '', from: startBar, to: endBar },
  };
}

function deepEqualJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, idx) => deepEqualJson(item, b[idx]));
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const objA = a as Record<string, unknown>;
    const objB = b as Record<string, unknown>;
    const keysA = Object.keys(objA).filter((k) => objA[k] !== undefined);
    const keysB = Object.keys(objB).filter((k) => objB[k] !== undefined);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => Object.hasOwn(objB, k) && deepEqualJson(objA[k], objB[k]));
  }
  return false;
}

function buildMaterial(context: ToolContext, input: Fields, base?: Material): Material {
  const kind = base?.kind ?? input.kind;
  if (!kinds.some((key) => key === kind) || (input.kind !== undefined && input.kind !== kind)) {
    throw new McpToolError('Choose a material kind from rhythm, harmony, melody, scale, tab, metronome or song.');
  }
  const name = kind as Material['kind'];
  assertArgumentKeys(input, [...headerKeys, ...materialFields[name]]);
  const { sequenceId, ...fields } = input;
  const instrument = context.mode.instrument.id;
  if (input.instrument !== undefined && input.instrument !== instrument) throw new McpToolError('Use the active instrument.');
  if (input.version !== undefined && input.version !== 1) throw new McpToolError('Unsupported material version.');
  if (name === 'scale' && fields.settings !== undefined) {
    const defaults = base?.kind === 'scale' ? base.settings : DEFAULT_ADVANCED_HEATMAP;
    const settings = objectField(fields.settings, 'settings');
    assertArgumentKeys(settings, [...Object.keys(defaults), 'symmetricRootPc']);
    fields.settings = { ...defaults, ...settings };
  }
  let original = base;
  if (name === 'metronome') {
    if (fields.accentSound === null) fields.accentSound = undefined;
    if (fields.ramp === null) fields.ramp = undefined;
    if (fields.ramp !== undefined) {
      assertArgumentKeys(objectField(fields.ramp, 'ramp'), ['startBpm', 'targetBpm', 'stepBpm', 'every', 'unit']);
    }
    if (!base) original = makeMetronome(instrument, '', context.data.metronomeSound, context.data.metronomeAccentSound);
  }
  if (name === 'song' && !base) original = makeSong(instrument, '');
  if (sequenceId !== undefined) {
    if (fields.sequence !== undefined) throw new McpToolError('Supply sequenceId or sequence.');
    const sequence = context.data.chordSequences.find((item) => item.id === sequenceId);
    if (!sequence || inferTuningInstrument(sequence.tuning) !== instrument) {
      throw new McpToolError('Choose a compatible sequenceId from list_materials.');
    }
    original = fromSequence(newStudy(instrument), sequence);
  }
  const header = materialHeader(instrument, optionalString(input.title, 'title') ?? original?.title ?? '');
  const draft = { ...original, ...fields, ...header, kind: name };
  if (!validateMaterial(draft)) throw new McpToolError(`Invalid ${name} material. Supply a title and valid ${materialFields[name].join(', ')} fields.`);
  return draft;
}

function pinMaterials(data: PracticeData, study: Study, fields: Fields, refs: unknown) {
  if (!Array.isArray(refs) || refs.length > kinds.length) throw new McpToolError('Use at most one reference per material kind.');
  for (const ref of refs) {
    const entry = objectField(ref, 'Material reference');
    assertArgumentKeys(entry, ['id', 'revision']);
    const saved = data.studies?.find((row) => row.id === entry.id && row.revision === entry.revision)?.value;
    if (!saved || saved.kind === 'study' || saved.instrument !== study.instrument) {
      throw new McpToolError('Choose an exact material ID and revision from list_materials.');
    }
    if (Object.hasOwn(fields, saved.kind)) throw new McpToolError(`Multiple sources for ${saved.kind}.`);
    fields[saved.kind] = saved;
  }
}

/** Follow module changes, leaving manual display choices alone on unrelated edits. */
function updatedViews(base: Study, study: Study): Study['views'] {
  const defaults = (source: Study) => moduleKinds.flatMap(kind => {
    const view = moduleViews[kind];
    return view && source[kind] ? [view] : [];
  });
  const before = defaults(base);
  const after = defaults(study);
  if (before.length && !after.length) return [];
  const views = base.views.filter(view => !before.includes(view) || after.includes(view));
  for (const view of after) {
    if (!before.includes(view) && !views.includes(view)) views.push(view);
  }
  return views;
}

async function draft(
  context: ToolContext, args: Fields, exercise: boolean, id: string, prior?: Draft,
): Promise<Draft> {
  const fields = args.definition === undefined ? {} : { ...objectField(args.definition, 'definition') };
  const instrument = context.mode.instrument.id;
  if (fields.instrument !== undefined && fields.instrument !== instrument) throw new McpToolError('Use the active instrument.');
  if (fields.version !== undefined && fields.version !== 1) throw new McpToolError('Unsupported definition version.');
  const tab = args.tabSource === undefined ? undefined : await importTab(context, args.tabSource);
  if (!exercise) {
    if (tab && fields.bars) throw new McpToolError('Supply tabSource or bars.');
    const priorMaterial = prior?.kind !== 'study' ? prior : undefined;
    const nextFields =
      tab && priorMaterial?.kind === 'tab' && fields.title === undefined
        ? { title: priorMaterial.title, ...fields }
        : fields;
    const material = buildMaterial(context, nextFields, tab ?? priorMaterial);
    if (prior && prior.kind !== material.kind) throw new McpToolError('A material cannot change kind.');
    return { ...material, id };
  }
  const defaults = newBlankStudy(instrument, id);
  const tuning = context.data.guitarTuning;
  if (inferTuningInstrument(tuning) === instrument) {
    defaults.tuning = tuning;
    defaults.strings = tuning.midiNotes.map((_, i) => i + 1);
  }
  const base = prior?.kind === 'study' ? prior : defaults;
  assertArgumentKeys(fields, [...Object.keys(defaults), 'icon', ...kinds]);
  if (fields.icon === null) fields.icon = undefined;
  if (fields.kind !== undefined && fields.kind !== 'study') throw new McpToolError('An exercise must have kind "study".');
  const inline = kinds.filter(kind => fields[kind] !== undefined);
  if (args.materials !== undefined) pinMaterials(context.data, base, fields, args.materials);
  // Inline modules without titles inherit the exercise name, including an imported TAB's name.
  if (!prior && (tab || fields.tab)) fields.title ??= (tab ?? fields.tab as TabMaterial).title;
  for (const kind of inline) {
    if (fields[kind] === null) fields[kind] = undefined;
    else {
      const patch = objectField(fields[kind], kind);
      if (patch.kind && patch.kind !== kind) throw new McpToolError(`Expected ${kind} material.`);
      // A validated draft may be submitted verbatim. Retain an unchanged pinned revision.
      const saved = typeof patch.id === 'string'
        ? context.data.studies?.find(row => row.id === patch.id && row.revision === patch.revision)?.value : undefined;
      const original = saved || base[kind];
      fields[kind] = original?.kind === kind && original.instrument === instrument &&
        deepEqualJson(patch, original)
        ? original
        : buildMaterial(context, { title: base[kind]?.title ?? fields.title ?? base.title, ...patch, kind }, base[kind]);
    }
  }
  if (tab) {
    if (fields.tab !== undefined) throw new McpToolError('Supply tabSource or definition.tab.');
    fields.tab = tab;
  }
  const requestedBpm = fields.bpm;
  if (fields.tab && !base.tab) {
    const imported = fields.tab as TabMaterial;
    fields.tuning ??= imported.tuning;
    fields.bpm ??= Math.max(20, Math.min(imported.bpm, 400));
  }
  if (fields.harmony && !base.harmony && !base.tab) fields.tuning ??= (fields.harmony as Study['harmony'])?.sequence.tuning;
  if (fields.tuning && !fields.strings && !base.tab) {
    const current = fields.tuning as Study['tuning'];
    if (Array.isArray(current.midiNotes)) fields.strings = current.midiNotes.map((_, i) => i + 1);
  }
  if (Object.hasOwn(fields, 'metronome') && !!fields.metronome !== !!base.metronome) {
    fields.click ??= !!fields.metronome;
  }
  const study = { ...base, ...fields, id, revision: base.revision };
  if (study.metronome?.ramp) {
    const { startBpm } = study.metronome.ramp;
    if (requestedBpm !== undefined && requestedBpm !== startBpm) {
      throw new McpToolError('Exercise bpm must match metronome.ramp.startBpm. Set the start tempo in the ramp.');
    }
    study.bpm = startBpm;
  }
  if (fields.views === undefined) study.views = updatedViews(base, study);
  if (!validateStudy(study)) throw new McpToolError('Invalid exercise. Check title, tuning, meters, durations, display and playback fields.');
  return study;
}

export async function compositionTool({ tool, arguments: args }: Pick<ToolRequest, 'tool' | 'arguments'>, context: ToolContext) {
  const exercise = tool.endsWith('exercise') || tool.endsWith('exercises');
  const action = tool.split('_')[0];
  if (action === 'list') return list(context, exercise, args);
  if (action === 'read') {
    assertArgumentKeys(args, ['id']);
    return find(context, exercise, args);
  }
  if (action === 'delete') {
    assertArgumentKeys(args, ['id', 'expectedRevision']);
    const prior = find(context, exercise, args);
    if (args.expectedRevision !== prior.revision) {
      throw new McpToolError('The definition changed. Read it again before deleting.');
    }
    const stored = context.data.studies?.find((row) => row.id === prior.id)?.value;
    if (!stored) {
      throw new McpToolError('Built-in definitions cannot be deleted. Hide them with set_exercise_visibility instead.');
    }
    let removedRevision = '';
    await context.persistPracticeChange((latest) => {
      if (latest.workspaceMode !== context.data.workspaceMode) {
        throw new McpToolError('The instrument changed. Refresh the catalog.');
      }
      if (find({ ...context, data: latest }, exercise, args).revision !== prior.revision) {
        throw new McpToolError('The definition changed. Read it again before deleting.');
      }
      const removal = deleteStudy(prior.id, latest.studies);
      removedRevision = removal.revision;
      const next = refreshStudyWorkouts({ ...latest, studies: mergeStudies(latest.studies ?? [], [removal]) });
      return exercise && prior.id.startsWith('custom-')
        ? organizeExercises(next, { action: 'purge', id: prior.id }, Date.now())
        : next;
    });
    return { deleted: true, id: prior.id, revision: removedRevision, kind: prior.kind, title: prior.title };
  }
  const needsPrior = action === 'edit' || action === 'duplicate';
  const creates = action === 'create' || action === 'duplicate';
  assertArgumentKeys(args, ['definition', 'tabSource', ...(exercise ? ['materials'] : []),
    ...(needsPrior ? ['id', 'expectedRevision'] : []), ...(creates ? ['requestId'] : [])]);
  const id = creates ? await creationId(args.requestId, exercise ? 'custom' : 'material') : String(args.id ?? 'custom-validation');
  const existing = (state: PracticeData) => state.studies?.find((entry) => entry.id === id);
  const saved = (state: PracticeData) => {
    const value = existing(state)?.value;
    if (!value || value.instrument !== context.mode.instrument.id || (value.kind === 'study') !== exercise) {
      throw new McpToolError('This requestId is unavailable. Choose a new requestId.');
    }
    return value;
  };
  if (creates && existing(context.data)) return saved(context.data);
  const prior = needsPrior ? find(context, exercise, args) : undefined;
  if (prior && args.expectedRevision !== prior.revision) throw new McpToolError('The definition changed. Read it again before editing.');
  const base = action === 'duplicate' && prior ? duplicateStudy(prior, prior.title) : prior;
  const value = await draft(context, args, exercise, id, base);
  if (action === 'validate') return { valid: true, definition: value };
  const revision = reviseStudy(value, context.data.studies);
  const committed = await context.persistPracticeChange((latest) => {
    if (creates && existing(latest)) return latest;
    if (latest.workspaceMode !== context.data.workspaceMode || latest.guitarTuning !== context.data.guitarTuning) {
      throw new McpToolError('The instrument or tuning changed. Refresh the catalog.');
    }
    if (prior && find({ ...context, data: latest }, exercise, args).revision !== prior.revision) {
      throw new McpToolError('The definition changed. Read it again before editing.');
    }
    return refreshStudyWorkouts({ ...latest, studies: mergeStudies(latest.studies ?? [], [revision]) });
  });
  return saved(committed);
}
