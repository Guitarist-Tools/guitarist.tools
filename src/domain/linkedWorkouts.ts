import { getStudies, type Study, type StudyLibrary } from './studies';
import { applyStudy, studyWidget } from './studyWorkouts';
import type { TranslateFn } from '../i18n/useI18n';
import { getBarreChordProgression } from './barreChords';
import { BASS_ARPEGGIOS, BASS_PATTERNS } from './bassCatalog';
import { getBendIntervalSpec } from './bending';
import { getLibraryDefinitions, hiddenExerciseIds, type ExerciseDefinition, type ExerciseLibrary, type ExerciseVisibility } from './exerciseLibrary';
import { NOTES } from './music';
import { getOpenChordProgression } from './openChordCatalog';
import { getStrummingPattern } from './strummingPatterns';
import { applyDefinition, libraryWidget } from './workoutSnapshots';
import { buildHarmonicFromExplorerPrefs } from './fretboardExplorerHelpers';
import { resolveHarmonicCollection } from './scaleCatalog';
import type { InstrumentFamily, ResolvedWorkspaceMode } from './modes/types';
import {
  createWidgetBlock,
  formatWidgetSummary,
  getVisibleExercisePresets,
  WIDGET_META_MAP,
  type HighLevelExercisePreset,
} from './routineWidgets';
import type { Workout, WorkoutBlock } from './types';

export function createBlankRoutine(instrument: InstrumentFamily, name: string): Workout {
  return {
    id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    name,
    description: 'Custom widget practice routine',
    source: 'custom',
    instrument,
    isPinned: true,
    blocks: [],
    updatedAt: new Date().toISOString(),
  };
}

export function getLinkedDefaults(definition: ExerciseDefinition) {
  const meta = WIDGET_META_MAP[libraryWidget(definition).type];
  const { settings, trainer } = definition;
  const defaultBpm = 'bpm' in settings ? settings.bpm :
    trainer === 'guide-tones' ? 80 :
    trainer === 'rhythmic-displacement' ? 90 :
    trainer.startsWith('bass-') ? 96 : meta.defaultBpm;
  return { ...meta, defaultBpm };
}

export function createLinkedBlock(
  definition: ExerciseDefinition,
  overrides?: Pick<WorkoutBlock, 'defaultBpm' | 'durationMin'>,
): WorkoutBlock {
  return applyDefinition(createWidgetBlock(libraryWidget(definition), {
    defaultBpm: getLinkedDefaults(definition).defaultBpm, ...overrides,
  }), definition);
}

export function createStudyBlock(study: Study, overrides: Partial<WorkoutBlock> = {}): WorkoutBlock {
  return applyStudy(createWidgetBlock(studyWidget(study), {
    ...overrides, defaultBpm: overrides.defaultBpm ?? study.bpm,
  }), study);
}

export type BuilderPreset = Pick<HighLevelExercisePreset, 'id' | 'label' | 'subtitle' | 'defaultDurationMin'> & {
  readonly definition?: ExerciseDefinition;
  readonly study?: Study;
};

function describeSettings({ trainer, settings }: ExerciseDefinition, t: TranslateFn): string {
  switch (trainer) {
    case 'gallop-sync': return t(`builder.rhythm.${settings.patternId}`);
    case 'scale-heatmap':
    case 'heatmap-bass': return resolveHarmonicCollection(buildHarmonicFromExplorerPrefs(settings)).displayTitle;
    case 'guide-tones': {
      const shift = settings.transpose;
      return shift ? `${settings.name} · ${shift > 0 ? '+' : ''}${shift}` : settings.name;
    }
    case 'rhythmic-displacement': {
      const meter = settings.meter === '4/4' ? settings.meter : `${settings.meter} (${settings.grouping})`;
      return `${meter} · ${t(settings.mode === 'echo' ? 'displacement.echo' : 'common.loop')}`;
    }
    case 'open-chords': return getOpenChordProgression(settings.progressionId).chords.join(' → ');
    case 'barre-chords': return getBarreChordProgression(settings.progressionId).chords.join(' → ');
    case 'strumming': return getStrummingPattern(settings.patternId).name;
    case 'call-response': return t(`callResp.${settings.difficulty}`);
    case 'legato': return t(`builder.legato.${settings.drillId}`);
    case 'bending': {
      const interval = settings.intervalId === 'mix' ? t('bend.randomMix') : getBendIntervalSpec(settings.intervalId).shortLabel;
      return `${t(`bend.mode.${settings.mode}`)} · ${interval}`;
    }
    case 'classic-heatmap':
    case 'caged-shapes': return `${NOTES[settings.keyIndex]} ${t(`builder.scale.${settings.scaleType}`)}`;
    case 'bass-patterns':
    case 'bass-arpeggios': {
      const options = trainer === 'bass-patterns' ? BASS_PATTERNS : BASS_ARPEGGIOS;
      const spec = options.find((option) => option.id === settings.selectedId) ?? options[0]!;
      return `${NOTES[settings.rootIndex]} · ${spec.name}`;
    }
    case 'bass-horizontal':
    case 'bass-3nps':
    case 'bass-berklee': return `${NOTES[settings.rootIndex]} ${t(`builder.scale.${settings.scaleType}`)}`;
  }
}

// Coaching notes can span several lines. Keep cards focused on the playable settings.
function exerciseSummary(definition: ExerciseDefinition, bpm: number, t: TranslateFn): string {
  const summary = describeSettings(definition, t);
  return summary === definition.title ? `${bpm} BPM` : summary;
}

export function formatBlockSummary(block: WorkoutBlock, t: TranslateFn): string {
  return block.widget?.type === 'exercise'
    ? exerciseSummary(block.widget.definition, block.defaultBpm, t)
    : formatWidgetSummary(block);
}

export function getBuilderPresets(
  mode: ResolvedWorkspaceMode,
  library: ExerciseLibrary,
  t: TranslateFn,
  visibility: ExerciseVisibility = [],
  studies: StudyLibrary = [],
): BuilderPreset[] {
  const hidden = hiddenExerciseIds(visibility);
  const composed = getStudies(studies, mode, t).filter(({ id }) => !hidden.has(id)).map((study) => ({
    id: study.id,
    label: study.title,
    subtitle: [study.category, `${study.bpm} BPM`].filter(Boolean).join(' · '),
    defaultDurationMin: WIDGET_META_MAP.study.defaultDurationMin,
    study,
  }));
  const definitions = getLibraryDefinitions(library, mode, t).filter(({ id }) => !hidden.has(id));
  const linked = definitions.map((definition) => {
    const { defaultBpm, defaultDurationMin } = getLinkedDefaults(definition);
    return {
      id: definition.id,
      label: definition.title,
      subtitle: exerciseSummary(definition, defaultBpm, t),
      defaultDurationMin,
      definition,
    };
  });
  const other = getVisibleExercisePresets(mode).filter((preset) => preset.id === 'song');
  const timer = {
    id: 'timer', label: t('builder.timer'), subtitle: t('nav.tabs'),
    defaultDurationMin: WIDGET_META_MAP.timer.defaultDurationMin,
  };
  return [...linked, ...composed, ...(mode.profile.id === 'advanced' ? [timer] : []), ...other];
}
