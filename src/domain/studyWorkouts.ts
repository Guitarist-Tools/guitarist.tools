import { getCachedDictionary, translateFromDict } from '../i18n/loader';
import { en } from '../i18n/locales/en';
import { resolveWorkspaceMode } from './modes/specs';
import type { InstrumentFamily } from './modes/types';
import { getStudies, studyAlias, studyCollection, type Study, type StudyLibrary } from './studies';
import type { TranslateFn } from '../i18n/useI18n';
import type { StudyWidgetConfig } from './routineWidgets';
import type { PracticeData, WorkoutBlock } from './types';

export function studyWidget(study: Study): StudyWidgetConfig {
  return { type: 'study', studyId: study.id, revision: study.revision, instrument: study.instrument };
}

/** Keep large scores in the append-only study library. An unlinked block keeps its exact revision. */
export function resolveWorkoutStudy(widget: StudyWidgetConfig, library: StudyLibrary, t: TranslateFn): Study | undefined {
  const match = (entry: { id: string; revision: string }) =>
    entry.id === widget.studyId && entry.revision === widget.revision;
  const saved = library.find(match)?.value;
  if (saved?.kind === 'study' && saved.instrument === widget.instrument) return saved;
  return studyCollection(widget.instrument, t).find(match)
    ?? studyCollection(widget.instrument, t, 1).find(match);
}

type StudyTempoMode = NonNullable<StudyWidgetConfig['tempoMode']>;

/** Older versions set useBlockTempo on every study. Compare against the original revision. */
export function studyTempoMode(block: WorkoutBlock, study: Study): StudyTempoMode {
  const widget = block.widget;
  if (!block.libraryExerciseId || widget?.type !== 'study') return 'custom';
  if (widget.tempoMode === 'exercise' || widget.tempoMode === 'custom') return widget.tempoMode;
  return widget.studyId === study.id && widget.revision === study.revision && block.defaultBpm === study.bpm
    ? 'exercise' : 'custom';
}

function studyTiming(block: WorkoutBlock, study: Study, tempoMode: StudyTempoMode) {
  return {
    defaultBpm: tempoMode === 'exercise' ? study.bpm : block.defaultBpm,
    useBlockTempo: tempoMode === 'custom',
  };
}

export function applyStudy(block: WorkoutBlock, study: Study, tempoMode = studyTempoMode(block, study)): WorkoutBlock {
  return {
    ...block,
    libraryExerciseId: study.id,
    exerciseId: study.id,
    category: 'custom',
    title: study.title,
    subtitle: study.cues,
    cues: study.cues.split('\n').filter(Boolean),
    ...studyTiming(block, study, tempoMode),
    widget: { ...studyWidget(study), tempoMode },
  };
}

function isStudyLink(block: WorkoutBlock): boolean {
  const widget = block?.widget;
  if (widget?.type === 'study') return true;
  if (!block?.libraryExerciseId || block.libraryExerciseId === 'heatmap-bass') return false;
  if (widget?.type === 'scale-heatmap') return true;
  return widget?.type === 'exercise' &&
    (widget.definition?.trainer === 'guide-tones' || widget.definition?.trainer === 'rhythmic-displacement');
}

/** Refresh linked scores and inherited BPM without changing local overrides or edit timestamps. */
export function refreshStudyWorkouts(data: PracticeData): PracticeData {
  const library = data.studies;
  if (!library) return data; // Portable study documents can arrive after practice.json.
  const dict = getCachedDictionary(data.language ?? 'en');
  const t: TranslateFn = (key, vars) => translateFromDict(dict ?? en, key, vars);
  const catalogs = new Map<InstrumentFamily, Map<string, Study>>();
  const resolve = (instrument: InstrumentFamily, id: string) => {
    if (!catalogs.has(instrument)) {
      const mode = resolveWorkspaceMode({ instrument, profile: 'advanced' });
      const studies = getStudies(library, mode, t);
      catalogs.set(instrument, new Map(studies.map((study) => [study.id, study])));
    }
    return catalogs.get(instrument)?.get(id);
  };
  const refresh = (block: WorkoutBlock, study: Study): WorkoutBlock => {
    const snapshot = block.widget;
    if (snapshot?.type !== 'study') return applyStudy(block, study, 'custom');
    const current = study.revision === snapshot.revision && study.id === snapshot.studyId;
    const pinned = current || snapshot.tempoMode ? study : resolveWorkoutStudy(snapshot, library, t);
    const tempoMode = pinned ? studyTempoMode(block, pinned) : 'custom';
    if (current && (study.title === block.title || !dict)) {
      const { defaultBpm, useBlockTempo } = studyTiming(block, study, tempoMode);
      if (snapshot.tempoMode === tempoMode && block.defaultBpm === defaultBpm &&
          block.useBlockTempo === useBlockTempo) return block;
      return { ...block, defaultBpm, useBlockTempo, widget: { ...snapshot, tempoMode } };
    }
    return applyStudy(block, study, tempoMode);
  };
  let changed = false;
  const customWorkouts = data.customWorkouts.map((workout) => {
    if (!Array.isArray(workout?.blocks) || !workout.blocks.some(isStudyLink)) return workout;
    const instrument = workout.instrument ?? 'guitar';
    const blocks = workout.blocks.map((block) => {
      if (!isStudyLink(block)) return block;
      const id = block.libraryExerciseId && studyAlias(block.libraryExerciseId, instrument);
      const study = id && resolve(instrument, id);
      if (study) return refresh(block, study);
      if (block.widget?.type !== 'study' || !id) return block;
      const removed = library.find((entry) => entry.id === id);
      if (!removed || removed.value) return block; // The block can arrive before the score.
      const previous = library.find((entry) => entry.id === id && entry.value?.kind === 'study')?.value;
      const last = previous?.kind === 'study' ? refresh(block, previous) : block;
      return {
        ...last, libraryExerciseId: undefined, useBlockTempo: true,
        widget: { ...(last.widget?.type === 'study' ? last.widget : block.widget), tempoMode: 'custom' as const },
        updatedAt: removed.updatedAtIso > (block.updatedAt ?? '') ? removed.updatedAtIso : block.updatedAt,
      };
    });
    if (blocks.every((block, index) => block === workout.blocks[index])) return workout;
    changed = true;
    return { ...workout, blocks };
  });
  return changed ? { ...data, customWorkouts } : data;
}
