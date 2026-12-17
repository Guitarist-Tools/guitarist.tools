import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { getStudies, studyAlias, type Study } from '../domain/studies';
import { resolveWorkspaceMode } from '../domain/modes/specs';
import type { InstrumentFamily, PracticeProfileId } from '../domain/modes/types';
import { moduleKinds } from '../domain/studyModules';
import { studyIcon } from '../domain/studyIcons';
import { resolveAdvancedHeatmap } from '../domain/advancedHeatmap';
import { formatChordSymbol } from '../domain/chordCatalog';
import { ModuleBadges } from '../components/studies/ModuleBadges';
import { ExerciseFilters } from '../components/exercises/ExerciseOrganization';
import { useExerciseFilter, type ExerciseFilter } from '../components/exercises/useExerciseFilter';
import { ExerciseActions } from '../components/exercises/ExerciseActions';
import { ExerciseNotes } from '../components/exercises/ExerciseNotes';
import { ExerciseIdentity } from '../hooks/usePracticeActivityTracker';
import {
  getLibraryDefinitions,
  hiddenExerciseIds,
  exerciseTab,
  trainerForMode,
  resolveExerciseDefinition,
  type ExerciseDefinition,
} from '../domain/exerciseLibrary';
import { Button, Card, ModalDialog } from '../components/ui/Primitives';
import {
  EXERCISE_LABEL_KEYS,
  type InteractiveExerciseSpec,
  INTERACTIVE_EXERCISES,
  knownExerciseTab,
  parseRhythmPatternParam,
  resolveExerciseTabForMode,
  type ExerciseCategoryId,
  type ExerciseTabId,
} from '../domain/exercisesCatalog';
import type { TranslationKey } from '../i18n/locales/en';
import { useI18n } from '../i18n/useI18n';
import { usePractice } from '../state/store';
import { useWorkspaceMode } from '../state/useWorkspaceMode';
import { PageHeader } from '../components/ui/PageHeader';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import styles from './ExercisesPage.module.css';

const StudyEditor = lazy(() => import('../components/studies/StudyEditor'));
const Transcription = lazy(() => import('../components/transcription/Transcription'));
const StudyPlayer = lazyWithRetry(
  () => import('../components/studies/StudyPlayer').then((m) => ({ default: m.StudyPlayer })),
  'study-player',
);
const ExerciseTrainer = lazyWithRetry(
  () => import('../components/exercises/ExerciseTrainer').then((m) => ({ default: m.ExerciseTrainer })),
  'exercise-trainer',
);

const CATEGORY_KEYS: Readonly<Record<ExerciseCategoryId, TranslationKey>> = {
  chords: 'exercises.cat.chords',
  rhythm: 'exercises.cat.rhythm',
  lead: 'exercises.cat.lead',
  fretboard: 'exercises.cat.fretboard',
};

const EXERCISE_DESC_KEYS: Readonly<Record<ExerciseTabId, TranslationKey>> = {
  'gallop-sync': 'exercises.desc.gallopSync',
  'guide-tones': 'exercises.desc.guideTones',
  'rhythmic-displacement': 'exercises.desc.displacement',
  'call-response': 'exercises.desc.callResponse',
  'open-chords': 'exercises.desc.openChords',
  'barre-chords': 'exercises.desc.barreChords',
  strumming: 'exercises.desc.strumming',
  bending: 'exercises.desc.bending',
  legato: 'exercises.desc.legato',
  'caged-shapes': 'exercises.desc.cagedShapes',
  'scale-heatmap': 'exercises.desc.scaleHeatmap',
  'bass-patterns': 'exercises.desc.bassPatterns',
  'bass-arpeggios': 'exercises.desc.bassArpeggios',
  'bass-3nps': 'exercises.desc.bass3nps',
  'bass-horizontal': 'exercises.desc.bassHorizontal',
  'bass-berklee': 'exercises.desc.bassBerklee',
};

interface LibraryRow {
  id: string;
  spec?: InteractiveExerciseSpec;
  study?: Study;
  title: string;
  description: string;
  definition?: ExerciseDefinition;
  hidden: boolean;
}

function ExerciseList({ rows, query, activeId, onSelect, showHidden, filter }: {
  filter: ExerciseFilter;
  showHidden?: boolean;
  rows: readonly LibraryRow[];
  query: string;
  activeId?: string;
  onSelect: (id: string) => void;
}) {
  const { t } = useI18n();
  const { setExerciseHidden } = usePractice();
  const search = query.trim().toLocaleLowerCase();
  // A public route can name different trainers on guitar and bass.
  const key = (row: LibraryRow) => row.definition?.id ?? row.id;
  const candidates = rows.filter(row => (!row.hidden || showHidden) && [
    row.title, row.description, filter.index.keywords(key(row)),
    row.spec ? t(CATEGORY_KEYS[row.spec.category]) : '', row.spec ? t(EXERCISE_LABEL_KEYS[row.spec.id]) : '',
  ].some(text => text.toLocaleLowerCase().includes(search)));
  const filtered = candidates.filter(row => filter.matches(key(row)));

  const toggleVisibility = (row: LibraryRow) => {
    setExerciseHidden(row.definition?.id ?? row.id, !row.hidden);
    if (row.hidden || showHidden) return;
    // Leave keyboard focus near the row that just disappeared.
    const index = filtered.indexOf(row);
    const next = filtered[index + 1] ?? filtered[index - 1];
    requestAnimationFrame(() => {
      const target = next ? `exercise-${next.id}` : 'show-hidden-exercises';
      document.getElementById(target)?.focus({ preventScroll: true });
    });
  };

  const list = (items: LibraryRow[]) => items.length > 0 && (
    <ul className={styles.list}>
      {items.map((row) => {
        const { id, title, description, spec, definition, study, hidden } = row;
        const tags = filter.index.tagsOf(key(row));
        const folder = filter.index.locations.get(key(row));
        const hasOrganization = Boolean(folder || tags.length > 0);
        // The group label alone would announce only "Modules".
        const badgeId = (kind: string) => `module-${kind}-${id}`;
        const describedBy = [
          hidden ? `hidden-${id}` : '',
          ...moduleKinds.filter(kind => study?.[kind]).map(badgeId),
          `description-${id}`,
          hasOrganization ? `organization-${id}` : '',
        ].filter(Boolean).join(' ');
        return (
          <li key={id} className={styles.row}>
            <div className={styles.open}>
              <span className={`material-symbols-outlined ${styles.icon}`} aria-hidden="true">{study ? studyIcon(study) : spec?.icon}</span>
              <span className={styles.copy}>
                <span className={styles.exerciseTitle}>
                <button
                  id={`exercise-${id}`}
                  type="button"
                  aria-current={activeId === id ? 'true' : undefined}
                  aria-describedby={describedBy}
                  onClick={() => onSelect(id)}
                >
                  {title}
                </button>
                {study && <ModuleBadges idFor={badgeId} study={study} />}
                </span>
                <span id={`description-${id}`}>{description}</span>
                {hasOrganization && <span id={`organization-${id}`} className={styles.organization}>
                  {folder && <span><span aria-hidden="true" className="material-symbols-outlined">folder</span>{folder.name}</span>}
                  {tags.map(tag => <span className={styles.tag} key={tag.id}>#{tag.name}</span>)}
                </span>}
              </span>
              {hidden && (
                <span id={`hidden-${id}`} className={styles.hiddenLabel}>
                  <span className="material-symbols-outlined" aria-hidden="true">visibility_off</span>
                  {t('exercises.library.hidden')}
                </span>
              )}
              {!activeId && !hidden && <span className={styles.category}>{spec ? t(CATEGORY_KEYS[spec.category]) : study?.template ? t('study.template') : ''}</span>}
              {activeId && (
                <span className={`material-symbols-outlined ${styles.indicator}`} aria-hidden="true">
                  {activeId === id ? 'check' : 'chevron_right'}
                </span>
              )}
            </div>
            {!activeId && <ExerciseActions study={study} definition={definition} hidden={hidden} onToggleVisibility={() => toggleVisibility(row)} />}
          </li>
        );
      })}
    </ul>
  );
  const personal = filtered.filter(({ id }) => id.startsWith('custom-'));
  return (
    <>
      <ExerciseFilters filter={filter} ids={candidates.map(key)} manage={!activeId} />
      {!filtered.length && <p role="status">{t('exercises.library.none')}</p>}
      {list(filtered.filter(({ id }) => !id.startsWith('custom-')))}
      {personal.length > 0 && (
        <section className={styles.personal}>
          <h2>{t('exercises.library.mine')}</h2>
          {list(personal)}
        </section>
      )}
    </>
  );
}

function ExerciseSearch({ query, onChange, onDismiss, inputRef }: {
  inputRef?: Ref<HTMLInputElement>;
  query: string;
  onChange: (query: string) => void;
  onDismiss?: () => void;
}) {
  const { t } = useI18n();
  return (
    <label className={styles.search}>
      <span className="material-symbols-outlined" aria-hidden="true">search</span>
      <input
        ref={inputRef}
        type="search"
        aria-label={t('exercises.library.search')}
        placeholder={t('exercises.library.search')}
        value={query}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(event) => {
          if (onDismiss && event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onDismiss();
          }
        }}
      />
    </label>
  );
}

function ChangeExercise({ rows, activeId, onClose, onSelect }: {
  rows: readonly LibraryRow[];
  activeId: string;
  onClose: () => void;
  onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const rowKeys = useMemo(() => rows.map(row => row.definition?.id ?? row.id), [rows]);
  const filter = useExerciseFilter(rowKeys);
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  // The dialog must be open before its search field can receive focus.
  useEffect(() => { input.current?.focus(); }, []);
  return (
    <ModalDialog open title={t('exercises.library.change')} onClose={onClose} dialogClassName={styles.picker}>
      <ExerciseSearch inputRef={input} query={query} onChange={setQuery} onDismiss={onClose} />
      <ExerciseList filter={filter} rows={rows} query={query} activeId={activeId} onSelect={onSelect} />
    </ModalDialog>
  );
}

interface DeepLinkNotice {
  targetInstrument?: InstrumentFamily;
  targetProfile?: PracticeProfileId;
  clearParams: readonly ('tab' | 'pattern' | 'edit' | 'duplicate')[];
  message: string;
  actionLabel?: string;
}

function formatWorkspaceLabel(
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string,
  instrument: InstrumentFamily,
  profile?: PracticeProfileId,
): string {
  return [
    t(instrument === 'bass' ? 'settings.workspace.bass' : 'settings.workspace.guitar'),
    profile ? t(profile === 'advanced' ? 'settings.workspace.advanced' : 'settings.workspace.classic') : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export default function ExercisesPage() {
  const { t } = useI18n();
  const { data, desktopReady, setPracticeProfile, setWorkspaceInstrument } = usePractice();
  const mode = useWorkspaceMode();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const libraryReturn = useRef<{ id: string; top: number } | null>(null);
  const nextExercise = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  const pickerWasOpen = useRef(false);
  const pickerOpen = location.state?.exercisePicker === true;
  const fromLibrary = location.state?.fromLibrary === true;
  const instrument = params.get('instrument');

  useEffect(() => {
    if (instrument !== 'guitar' && instrument !== 'bass') return;
    if (mode.instrument.id !== instrument) {
      setWorkspaceInstrument(instrument);
      return;
    }
    const next = new URLSearchParams(params);
    next.delete('instrument');
    setParams(next, { replace: true });
  }, [instrument, mode.instrument.id, setWorkspaceInstrument, params, setParams]);

  const hiddenIds = useMemo(() => hiddenExerciseIds(data.exerciseVisibility), [data.exerciseVisibility]);
  const advanced = mode.profile.id === 'advanced';
  const otherInstrument: InstrumentFamily = mode.instrument.id === 'guitar' ? 'bass' : 'guitar';
  const studies = useMemo(() => getStudies(data.studies ?? [], mode, t), [data.studies, mode, t]);
  const currentAdvancedStudies = useMemo(
    () => (advanced ? studies : getStudies(data.studies ?? [], resolveWorkspaceMode({ instrument: mode.instrument.id, profile: 'advanced' }), t)),
    [advanced, data.studies, mode.instrument.id, studies, t],
  );
  const otherAdvancedStudies = useMemo(
    () => getStudies(data.studies ?? [], resolveWorkspaceMode({ instrument: otherInstrument, profile: 'advanced' }), t),
    [data.studies, otherInstrument, t],
  );
  const rows = useMemo<LibraryRow[]>(() => [
    ...getLibraryDefinitions(data.exerciseLibrary, mode, t).map((definition) => {
      const tab = exerciseTab(definition.trainer);
      const spec = INTERACTIVE_EXERCISES.find((item) => item.id === tab)!;
      return {
        id: definition.id === definition.trainer ? tab : definition.id,
        spec,
        definition,
        hidden: hiddenIds.has(definition.id),
        title: definition.title,
        description: definition.cues || (tab === 'scale-heatmap' && definition.trainer !== 'classic-heatmap'
          ? t('exercises.library.heatmap') : t(EXERCISE_DESC_KEYS[tab])),
      };
    }),
    ...studies.map(study => ({
      id: study.id, study, title: study.title, hidden: hiddenIds.has(study.id),
      description: study.cues || [
        study.harmony?.sequence.chords.slice(0, 6).map(c => formatChordSymbol(c.spec)).join(' → '),
        study.tab && study.tab.bars.length + ' ' + t(study.tab.bars.length === 1 ? 'ramp.bar' : 'ramp.bars'),
        study.scale && resolveAdvancedHeatmap(study.scale.settings, study.tuning.stringCount, 24).collection.displayTitle,
        study.meters[0]!.beats + '/' + study.meters[0]!.unit,
        study.bpm + ' BPM',
      ].filter(Boolean).join(' · '),
    })),
  ], [studies, data.exerciseLibrary, hiddenIds, mode, t]);
  const rowKeys = useMemo(() => rows.map(row => row.definition?.id ?? row.id), [rows]);
  const filter = useExerciseFilter(rowKeys);
  const hasHidden = rows.some((row) => row.hidden);
  if (!hasHidden && showHidden) setShowHidden(false);

  const rawTab = params.get('tab') ?? (params.has('pattern') ? 'gallop-sync' : null);
  const personal = rawTab?.startsWith('custom-') && !data.studies?.some(row => row.id === rawTab)
    ? resolveExerciseDefinition(data.exerciseLibrary, rawTab, t) : undefined;
  const personalTab = personal ? exerciseTab(personal.trainer) : undefined;
  const personalSpec = personalTab ? INTERACTIVE_EXERCISES.find((item) => item.id === personalTab) : undefined;
  const personalSupportsCurrentInstrument =
    !personalSpec?.requirement?.instruments ||
    personalSpec.requirement.instruments.includes(mode.instrument.id);
  const { tab: activeTab, outsideCurrentMode } = resolveExerciseTabForMode(
    mode, personal ? exerciseTab(personal.trainer) : rawTab, data.exercisePrefs.exercisesNav.lastTab,
  );
  const knownTab = rawTab ? knownExerciseTab(rawTab) : undefined;
  const knownSpec = knownTab ? INTERACTIVE_EXERCISES.find((item) => item.id === knownTab) : undefined;
  const knownTabSupportsCurrentInstrument =
    !knownSpec?.requirement?.instruments ||
    knownSpec.requirement.instruments.includes(mode.instrument.id);
  const requested =
    advanced && rawTab && knownTabSupportsCurrentInstrument
      ? studyAlias(knownTab ?? rawTab, mode.instrument.id)
      : rawTab;
  const [playing, setPlaying] = useState<Study>();
  const pinned = playing && playing.id === requested && playing.instrument === mode.instrument.id
    && (advanced || playing.id.startsWith('custom-'));
  if (playing && !pinned) setPlaying(undefined);
  const study = pinned ? playing : studies.find(s => s.id === requested);
  const activeId = study?.id ?? (
    !rawTab ||
    advanced ||
    rawTab.startsWith('study-') ||
    (rawTab.startsWith('custom-') && !personal) ||
    !knownTabSupportsCurrentInstrument ||
    !personalSupportsCurrentInstrument ||
    ['guide-tones', 'rhythmic-displacement'].includes(rawTab)
      ? null
      : personal?.id ?? activeTab
  );
  const definition = !study && activeId ? personal ?? rows.find((row) => row.id === activeId)?.definition ??
    resolveExerciseDefinition(data.exerciseLibrary, trainerForMode(activeTab, mode), t) : undefined;

  const hasEditParam = params.has('edit') || params.has('duplicate');
  const editId = params.get('edit') ?? params.get('duplicate');
  const editSource = editId && editId !== 'new' ? studies.find((s) => s.id === editId) : undefined;
  const editCurrentAdvancedStudy = useMemo(
    () => (hasEditParam && editId && editId !== 'new' && !editSource && !advanced
      ? currentAdvancedStudies.find((s) => s.id === editId)
      : undefined),
    [advanced, currentAdvancedStudies, editId, editSource, hasEditParam],
  );
  const editOtherStudy = useMemo(
    () => (hasEditParam && editId && editId !== 'new' && !editSource && !editCurrentAdvancedStudy
      ? otherAdvancedStudies.find((s) => s.id === editId)
      : undefined),
    [editCurrentAdvancedStudy, editId, editSource, hasEditParam, otherAdvancedStudies],
  );
  const hasInvalidEditParam =
    hasEditParam &&
    editId !== 'new' &&
    !editSource &&
    !editCurrentAdvancedStudy &&
    !editOtherStudy;

  const outOfModeNotice = useMemo<DeepLinkNotice | null>(() => {
    if (editCurrentAdvancedStudy) {
      return {
        targetProfile: 'advanced',
        clearParams: ['edit', 'duplicate'],
        message: t('exercises.advancedOnlyNotice', { name: editCurrentAdvancedStudy.title }),
        actionLabel: t('palette.switchAdvanced'),
      };
    }
    if (editOtherStudy) {
      const needsAdvanced = !advanced && !editOtherStudy.id.startsWith('custom-');
      const targetProfile: PracticeProfileId | undefined = needsAdvanced ? 'advanced' : undefined;
      return {
        targetInstrument: otherInstrument,
        targetProfile,
        clearParams: ['edit', 'duplicate'],
        message: t('exercises.otherWorkspaceNotice', {
          name: editOtherStudy.title,
          workspace: formatWorkspaceLabel(t, otherInstrument, targetProfile),
        }),
        actionLabel: t(otherInstrument === 'bass' ? 'palette.switchBass' : 'palette.switchGuitar'),
      };
    }
    if (activeId || !rawTab) return null;

    const otherStudy = otherAdvancedStudies.find((s) => s.id === rawTab);
    if (otherStudy) {
      const needsAdvanced = !advanced && !otherStudy.id.startsWith('custom-');
      const targetProfile: PracticeProfileId | undefined = needsAdvanced ? 'advanced' : undefined;
      return {
        targetInstrument: otherInstrument,
        targetProfile,
        clearParams: ['tab', 'pattern'],
        message: t('exercises.otherWorkspaceNotice', {
          name: otherStudy.title,
          workspace: formatWorkspaceLabel(t, otherInstrument, targetProfile),
        }),
        actionLabel: t(otherInstrument === 'bass' ? 'palette.switchBass' : 'palette.switchGuitar'),
      };
    }

    if (personal && !personalSupportsCurrentInstrument) {
      const targetInstrument = personalSpec?.requirement?.instruments?.[0] ?? otherInstrument;
      const targetProfile: PracticeProfileId | undefined = advanced ? 'classic' : undefined;
      return {
        targetInstrument,
        targetProfile,
        clearParams: ['tab', 'pattern'],
        message: t('exercises.otherWorkspaceNotice', {
          name: personal.title,
          workspace: formatWorkspaceLabel(t, targetInstrument, targetProfile),
        }),
        actionLabel: t(targetInstrument === 'bass' ? 'palette.switchBass' : 'palette.switchGuitar'),
      };
    }

    if (knownTab && !knownTabSupportsCurrentInstrument) {
      const targetInstrument = knownSpec?.requirement?.instruments?.[0] ?? otherInstrument;
      const requiresAdvanced = knownSpec?.requirement?.profile === 'advanced';
      const hasAdvancedStudyAlias = studyAlias(knownTab, targetInstrument) !== knownTab;
      const targetProfile: PracticeProfileId | undefined = requiresAdvanced
        ? (!advanced ? 'advanced' : undefined)
        : (advanced && !hasAdvancedStudyAlias ? 'classic' : undefined);
      return {
        targetInstrument,
        targetProfile,
        clearParams: ['tab', 'pattern'],
        message: t('exercises.otherWorkspaceNotice', {
          name: t(EXERCISE_LABEL_KEYS[knownTab]),
          workspace: formatWorkspaceLabel(t, targetInstrument, targetProfile),
        }),
        actionLabel: t(targetInstrument === 'bass' ? 'palette.switchBass' : 'palette.switchGuitar'),
      };
    }

    if (advanced && knownTab) {
      return {
        targetProfile: 'classic',
        clearParams: ['tab', 'pattern'],
        message: t('exercises.classicOnlyNotice', { name: t(EXERCISE_LABEL_KEYS[knownTab]) }),
        actionLabel: t('palette.switchClassic'),
      };
    }

    if (!advanced && (rawTab.startsWith('study-') || knownSpec?.requirement?.profile === 'advanced')) {
      const targetStudy = currentAdvancedStudies.find((s) => s.id === rawTab);
      const targetName = targetStudy?.title ?? (knownTab ? t(EXERCISE_LABEL_KEYS[knownTab]) : null);
      if (targetName) {
        return {
          targetProfile: 'advanced',
          clearParams: ['tab', 'pattern'],
          message: t('exercises.advancedOnlyNotice', { name: targetName }),
          actionLabel: t('palette.switchAdvanced'),
        };
      }
    }
    return null;
  }, [
    activeId,
    advanced,
    currentAdvancedStudies,
    editCurrentAdvancedStudy,
    editOtherStudy,
    knownSpec,
    knownTab,
    knownTabSupportsCurrentInstrument,
    otherAdvancedStudies,
    otherInstrument,
    personal,
    personalSpec,
    personalSupportsCurrentInstrument,
    rawTab,
    t,
  ]);

  const waitingInstrumentSync =
    (instrument === 'guitar' || instrument === 'bass') && instrument !== mode.instrument.id;

  useEffect(() => {
    if (desktopReady === false || waitingInstrumentSync) return;
    if (activeId || !rawTab || outOfModeNotice || hasEditParam) return;
    const next = new URLSearchParams(params);
    next.delete('tab');
    next.delete('pattern');
    setParams(next, { replace: true });
  }, [activeId, desktopReady, hasEditParam, outOfModeNotice, params, rawTab, setParams, waitingInstrumentSync]);

  useEffect(() => {
    if (desktopReady === false || waitingInstrumentSync || !hasInvalidEditParam) return;
    const next = new URLSearchParams(params);
    next.delete('edit');
    next.delete('duplicate');
    setParams(next, {
      replace: true,
      state: { ...(location.state ?? {}), invalidStudyNotice: true },
    });
  }, [desktopReady, hasInvalidEditParam, location.state, params, setParams, waitingInstrumentSync]);

  // The picker owns one history entry. Pop it before replacing the drill so Back
  // always returns to the original library, even after several quick switches.
  useLayoutEffect(() => {
    const dismissed = pickerWasOpen.current && !pickerOpen;
    pickerWasOpen.current = pickerOpen;
    if (!dismissed) return;
    if (!nextExercise.current) {
      changeButton.current?.focus({ preventScroll: true });
      return;
    }
    const id = nextExercise.current;
    nextExercise.current = null;
    void navigate(`/exercises?tab=${id}`, { replace: true, state: { fromLibrary } });
  }, [pickerOpen, navigate, fromLibrary]);

  useLayoutEffect(() => {
    if (activeId) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      heading.current?.focus({ preventScroll: true });
    } else if (libraryReturn.current) {
      const { id, top } = libraryReturn.current;
      window.scrollTo({ top, behavior: 'instant' });
      document.getElementById(`exercise-${id}`)?.focus({ preventScroll: true });
    }
  }, [activeId]);

  if (waitingInstrumentSync) {
    return <div aria-busy="true">{t('common.loading')}</div>;
  }
  if (params.has('transcription')) {
    return <Suspense fallback={<p role="status">{t('common.loading')}</p>}>
      <Transcription key={mode.instrument.id} id={params.get('transcription')!} />
    </Suspense>;
  }
  if (editId === 'new' || editSource) {
    return <Suspense fallback={<p>{t('common.loading')}</p>}>
      <StudyEditor key={mode.instrument.id + editId} source={editSource} duplicate={params.has('duplicate')} studies={studies} />
    </Suspense>;
  }
  const showInvalidStudyNotice =
    !outOfModeNotice && (hasInvalidEditParam || location.state?.invalidStudyNotice === true);
  if (!activeId || (!definition && !study) || outOfModeNotice) {
    return (
      <>
        <PageHeader
          title={t('exercises.title')}
          subtitle={advanced ? t('study.subtitle') : t('exercises.library.subtitle')}
          actions={
            <>
              <ExerciseSearch query={query} onChange={setQuery} />
              <Button icon="voicemail_2" onClick={() => navigate('/exercises?transcription')}>{t('transcription.title')}</Button>
              <Button icon="add" variant="primary" onClick={() => navigate('/exercises?edit=new')}>{t('study.new')}</Button>
              {hasHidden && (
                <label className={styles.showHidden}>
                  <input
                    id="show-hidden-exercises"
                    type="checkbox"
                    checked={showHidden}
                    onChange={(e) => setShowHidden(e.target.checked)}
                  />
                  {t('exercises.library.showHidden')}
                </label>
              )}
            </>
          }
          stackActionsOnPhone
        />
        {(outOfModeNotice || showInvalidStudyNotice) && (
          <Card>
            <div role="status" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
                {outOfModeNotice ? outOfModeNotice.message : t('exercises.invalidStudyNotice')}
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                {outOfModeNotice?.actionLabel && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      if (outOfModeNotice.targetInstrument) {
                        setWorkspaceInstrument(outOfModeNotice.targetInstrument);
                      }
                      if (outOfModeNotice.targetProfile) {
                        setPracticeProfile(outOfModeNotice.targetProfile);
                      }
                    }}
                  >
                    {outOfModeNotice.actionLabel}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    if (outOfModeNotice) {
                      const next = new URLSearchParams(params);
                      for (const key of outOfModeNotice.clearParams) next.delete(key);
                      setParams(next, { replace: true });
                      return;
                    }
                    void navigate(location.pathname + location.search, {
                      replace: true,
                      state: { ...(location.state ?? {}), invalidStudyNotice: false },
                    });
                  }}
                >
                  {t('common.close')}
                </Button>
              </div>
            </div>
          </Card>
        )}
        <ExerciseList
          filter={filter}
          rows={rows}
          showHidden={showHidden}
          query={query}
          onSelect={(id) => {
            libraryReturn.current = { id, top: window.scrollY };
            void navigate(`/exercises?tab=${id}`, { state: { fromLibrary: true } });
          }}
        />
      </>
    );
  }

  const initialPattern = params.has('pattern') ? parseRhythmPatternParam(params.get('pattern')) : undefined;
  const title = study?.title ?? definition!.title;
  const outside = outsideCurrentMode || (personal && !rows.some((row) => row.id === activeId));

  return (
    <div className={styles.practice}>
      <header className={styles.practiceHeader}>
        <Button
          icon="chevron_left"
          variant="ghost"
          aria-label={t('exercises.library.back')}
          onClick={() => fromLibrary ? navigate(-1) : navigate('/exercises', { replace: true })}
        >
          <span className={styles.controlLabel}>{t('exercises.library.back')}</span>
        </Button>
        <div className={styles.activeTitle}>
          <h1 tabIndex={-1} ref={heading} title={title}>{title}</h1>
          {study && <ModuleBadges study={study} />}
        </div>
        {study && <Button icon="edit" aria-label={t('common.edit')} onClick={() => navigate('/exercises?edit=' + study.id)}>
          <span className={styles.controlLabel}>{t('common.edit')}</span>
        </Button>}
        <Button
          ref={changeButton}
          icon="swap_horiz"
          aria-haspopup="dialog"
          aria-label={t('exercises.library.change')}
          onClick={event => {
            // WebKit leaves focus on the previous control after a pointer click.
            // Let the dialog restore focus to its actual opener.
            event.currentTarget.focus({preventScroll: true});
            void navigate(location.pathname + location.search, { state: { fromLibrary, exercisePicker: true } });
          }}
        >
          <span className={styles.controlLabel}>{t('exercises.library.change')}</span>
        </Button>
        {definition && <ExerciseNotes key={definition.id} exerciseId={definition.id} description={definition.cues} />}
      </header>
      {!study && outside && <p className={styles.note} role="status">{t('exercises.outsideMode.banner')}</p>}
      <ExerciseIdentity.Provider value={definition} key={activeId}>
        <Suspense fallback={<div role="status" aria-busy="true">{t('common.loading')}</div>}>
          {study ? <StudyPlayer study={study} showNotes onPlayingChange={setPlaying} onEdit={() => navigate('/exercises?edit=' + study.id)} /> : <ExerciseTrainer definition={definition!} pattern={initialPattern} />}
        </Suspense>
      </ExerciseIdentity.Provider>
      {pickerOpen && (
        <ChangeExercise
          rows={rows}
          activeId={activeId}
          onClose={() => navigate(-1)}
          onSelect={(id) => {
            if (id !== activeId) nextExercise.current = id;
            void navigate(-1);
          }}
        />
      )}
    </div>
  );
}
