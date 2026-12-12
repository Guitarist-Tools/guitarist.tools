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

export function applyStudy(block: WorkoutBlock, study: Study): WorkoutBlock {
  return {
    ...block,
    libraryExerciseId: study.id,
    exerciseId: study.id,
    category: 'custom',
    title: study.title,
    subtitle: study.cues,
    cues: study.cues.split('\n').filter(Boolean),
    useBlockTempo: true,
    widget: studyWidget(study),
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

/** Update the revision link without changing the block’s tempo, duration or edit timestamp. */
export function refreshStudyWorkouts(data: PracticeData): PracticeData {
  const library = data.studies;
  if (!library) return data; // Portable study documents can arrive after practice.json.
  const dict = getCachedDictionary(data.language ?? 'en');
  const catalogs = new Map<InstrumentFamily, Map<string, Study>>();
  const resolve = (instrument: InstrumentFamily, id: string) => {
    if (!catalogs.has(instrument)) {
      const mode = resolveWorkspaceMode({ instrument, profile: 'advanced' });
      const studies = getStudies(library, mode, (key, vars) => translateFromDict(dict ?? en, key, vars));
      catalogs.set(instrument, new Map(studies.map((study) => [study.id, study])));
    }
    return catalogs.get(instrument)?.get(id);
  };
  let changed = false;
  const customWorkouts = data.customWorkouts.map((workout) => {
    if (!Array.isArray(workout?.blocks) || !workout.blocks.some(isStudyLink)) return workout;
    const instrument = workout.instrument ?? 'guitar';
    const blocks = workout.blocks.map((block) => {
      if (!isStudyLink(block)) return block;
      const id = block.libraryExerciseId && studyAlias(block.libraryExerciseId, instrument);
      const study = id && resolve(instrument, id);
      const snapshot = block.widget?.type === 'study' ? block.widget : undefined;
      if (study) {
        if (snapshot && study.revision === snapshot.revision && study.id === snapshot.studyId &&
            (study.title === block.title || !dict)) return block;
        return applyStudy(block, study);
      }
      if (!snapshot || !id) return block;
      const removed = library.find((entry) => entry.id === id);
      if (!removed || removed.value) return block; // The block can arrive before the score.
      const previous = library.find((entry) => entry.id === id && entry.value?.kind === 'study')?.value;
      const last = previous?.kind === 'study' ? applyStudy(block, previous) : block;
      return {
        ...last, libraryExerciseId: undefined,
        updatedAt: removed.updatedAtIso > (block.updatedAt ?? '') ? removed.updatedAtIso : block.updatedAt,
      };
    });
    if (blocks.every((block, index) => block === workout.blocks[index])) return workout;
    changed = true;
    return { ...workout, blocks };
  });
  return changed ? { ...data, customWorkouts } : data;
}
