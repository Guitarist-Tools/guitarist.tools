import { visibleTabLibrary } from '../../domain/studyTab';
import { useMemo, useRef, useState } from 'react';
import { exerciseTab } from '../../domain/exerciseLibrary';
import { EXERCISE_LABEL_KEYS } from '../../domain/exercisesCatalog';
import { formatBlockSummary } from '../../domain/linkedWorkouts';
import { resolveWorkoutStudy, studyTempoMode } from '../../domain/studyWorkouts';
import type { InstrumentFamily } from '../../domain/modes/types';
import type { Subdivision, WorkoutBlock } from '../../domain/types';
import {
  createDefaultWidgetConfig,
  resolveBlockWidget,
  WIDGET_META_MAP,
  WIDGET_TYPE_LIST,
  widgetToCagedConfig,
  type ExerciseWidgetConfig,
  type ExerciseWidgetType,
} from '../../domain/routineWidgets';
import { parseAsciiTabToBars, recomputeBarsMidiForTuning, type TabBar } from '../../domain/tabModel';
import {
  formatTuningSummary,
  normalizeGuitarTuning,
  resolveBlockTabTuning,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import { exportTabDocumentToPdf } from '../../domain/pdf/exportTabPdf';
import {
  createEmptyBar,
  createUid,
  getFolderBreadcrumbs,
  tabBarsToAsciiSnippet,
  type CustomTabDocument,
} from '../../domain/tabBuilder';
import {
  getActiveDocumentTrack,
  updateActiveTrackBars,
  updateActiveTrackTuning,
  updateTrackProps,
} from '../../domain/tabTracks';
import { isCapabilityVisibleInMode } from '../../domain/modes/specs';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { usePractice } from '../../state/store';
import { useTabLibrary } from '../../state/tabLibraryDb';
import { useAvailableSongs } from '../../tracks/useAvailableSongs';
import { collectAvailableTabCandidates } from '../../tracks/tabSyncMath';
import { Button, ModalDialog } from '../ui/Primitives';
import { showAppToast } from '../ui/AppToast';
import { TabTuningControl } from '../tabs/TabTuningControl';
import { TabBuilderEditor } from '../tabBuilder/TabBuilderEditor';
import { NumericDraftInput } from './NumericDraftInput';
import { commitNumericDraft } from './numericDraftUtils';
import { filterBoilerplateSessionBlock } from '../session/sessionBlockText';
import { WidgetConfigFields } from './WidgetConfigFields';
import { useI18n } from '../../i18n/useI18n';
import styles from './BlockEditorModal.module.css';

export interface BlockEditorModalProps {
  block: WorkoutBlock | null;
  instrument?: InstrumentFamily;
  onClose: () => void;
  onSave: (updated: WorkoutBlock) => void;
  onEditLinkedExercise?: (block: WorkoutBlock) => void;
}

function initializeBlockBars(block: WorkoutBlock | null, tuning: GuitarTuningConfig): TabBar[] {
  if (block?.tabBars && block.tabBars.length > 0) return block.tabBars;
  if (block?.tab && block.tab.trim().length > 0) {
    const parsed = parseAsciiTabToBars(block.tab, tuning);
    if (parsed.length > 0) return parsed;
  }
  return [createEmptyBar(0, 4, 16), createEmptyBar(1, 4, 16)];
}

function hasAnyNotes(bars: readonly TabBar[]): boolean {
  return bars.some((b) => b.columns.some((c) => c.notes.length > 0));
}

function tuningsEqual(a: GuitarTuningConfig, b: GuitarTuningConfig): boolean {
  return (
    a.stringCount === b.stringCount &&
    a.presetId === b.presetId &&
    a.midiNotes.length === b.midiNotes.length &&
    a.midiNotes.every((midi, idx) => midi === b.midiNotes[idx])
  );
}

/**
 * Builds the `CustomTabDocument` to save to Tab Library from the block editor,
 * preserving secondary tracks and document/track metadata when updating an existing tab.
 */
function buildSavedBlockTabDocument(params: {
  existing: CustomTabDocument | undefined;
  docId: string;
  title: string;
  defaultArtist: string;
  bpm: number;
  tuning: GuitarTuningConfig;
  capo: number | undefined;
  bars: TabBar[];
  instrument: InstrumentFamily;
  now: string;
}): CustomTabDocument {
  const { existing, docId, title, defaultArtist, bpm, tuning, capo, bars, instrument, now } = params;
  if (!existing) {
    return {
      id: docId,
      title,
      artist: defaultArtist,
      folderId: null,
      bpm,
      tuning,
      capo,
      bars,
      createdAt: now,
      updatedAt: now,
    };
  }

  const activeTrack = getActiveDocumentTrack(existing);
  const existingTuning = normalizeGuitarTuning(activeTrack.tuning ?? existing.tuning, instrument);
  let updated = tuningsEqual(existingTuning, tuning)
    ? updateActiveTrackBars(existing, bars)
    : updateActiveTrackTuning(existing, tuning, bars);

  if (updated.tracks && updated.tracks.length > 0) {
    updated = updateTrackProps(updated, getActiveDocumentTrack(updated).id, { capo });
  } else {
    updated = { ...updated, capo };
  }

  return {
    ...updated,
    title,
    bpm,
    updatedAt: now,
  };
}

/**
 * Full configuration modal for an individual workout block — widget type & options,
 * duration, BPM, coaching cues, and optional Tab Builder tablature.
 */
export function BlockEditorModal({
  block,
  instrument,
  onClose,
  onSave,
  onEditLinkedExercise,
}: BlockEditorModalProps) {
  const { t } = useI18n();
  const { data } = usePractice();
  const mode = useWorkspaceMode();
  const effectiveInstrument = instrument ?? mode.instrument.id;
  const [linked, setLinked] = useState(Boolean(block?.libraryExerciseId));
  const { library: allTabs, upsertTab } = useTabLibrary();
  const library = useMemo(() => visibleTabLibrary(allTabs, mode.profile.id), [allTabs, mode.profile.id]);
  const { extractedJobs } = useAvailableSongs(Boolean(block));
  const tabCandidates = useMemo(
    () => collectAvailableTabCandidates(data.tabSongs, library.tabs),
    [data.tabSongs, library.tabs],
  );

  const [title, setTitle] = useState(block?.title ?? '');
  const [durationMin, setDurationMin] = useState(block?.durationMin ?? 10);
  const [defaultBpm, setDefaultBpm] = useState(block?.defaultBpm ?? 120);
  const durationDraftRef = useRef<string | null>(null);
  const bpmDraftRef = useRef<string | null>(null);
  const [subdivision, setSubdivision] = useState<Subdivision>(block?.subdivision ?? 2);
  const [widget, setWidget] = useState<ExerciseWidgetConfig>(() =>
    block ? resolveBlockWidget(block) : { type: 'timer' },
  );
  const [cuesText, setCuesText] = useState(
    () => (block ? filterBoilerplateSessionBlock(block, t('builder.defaultCue')).cues.join('\n') : ''),
  );
  const linkedStudy = useMemo(
    () => linked && widget.type === 'study' ? resolveWorkoutStudy(widget, data.studies ?? [], t) : undefined,
    [linked, widget, data.studies, t],
  );
  const [tempoOverride, setTempoOverride] = useState<boolean>();

  const [tabTuning, setTabTuning] = useState<GuitarTuningConfig>(() =>
    resolveBlockTabTuning(block, data.guitarTuning, effectiveInstrument),
  );
  const [tabBars, setTabBars] = useState<TabBar[]>(() =>
    initializeBlockBars(
      block,
      resolveBlockTabTuning(block, data.guitarTuning, effectiveInstrument),
    ),
  );
  const [linkedTabId, setLinkedTabId] = useState<string>(block?.tabId ?? '');
  const [tabSourceBpm, setTabSourceBpm] = useState(block?.tabSourceBpm);
  const [tabCapo, setTabCapo] = useState(block?.tabCapo);

  if (!block) return null;

  const useBlockTempo = tempoOverride ?? (linkedStudy
    ? studyTempoMode(block, linkedStudy) === 'custom'
    : Boolean(block.useBlockTempo));
  const followsStudy = linked && widget.type === 'study' &&
    (linkedStudy ? !useBlockTempo : widget.tempoMode === 'exercise');
  const displayedBpm = followsStudy ? linkedStudy?.bpm ?? block.defaultBpm : defaultBpm;
  const snapshot = block.widget?.type === 'exercise' ? block.widget : undefined;
  const handleWidgetTypeChange = (nextType: ExerciseWidgetType) => {
    if (nextType === 'study') {
      if (block.widget?.type === 'study') setWidget(block.widget);
      return;
    }
    if (nextType === 'tab') {
      if (block.widget?.type === 'tab') setWidget(block.widget);
      return;
    }
    if (nextType === 'exercise') {
      if (snapshot) setWidget(snapshot);
      return;
    }
    const nextConfig = createDefaultWidgetConfig(nextType);
    setWidget(nextConfig);
    if (nextType === 'gallop' && nextConfig.type === 'gallop' && nextConfig.bpm) {
      setDefaultBpm(nextConfig.bpm);
    }
  };

  const handleChangeTabTuning = (nextTuning: GuitarTuningConfig) => {
    setTabTuning(nextTuning);
    setTabBars((prev) => recomputeBarsMidiForTuning(prev, nextTuning));
  };

  const handleLoadFromLibrary = (tabId: string) => {
    setLinkedTabId(tabId);
    if (!tabId) return;
    const found = library.tabs.find((t) => t.id === tabId);
    if (!found) return;
    const activeTrack = getActiveDocumentTrack(found);
    setTabTuning(normalizeGuitarTuning(activeTrack.tuning ?? found.tuning, effectiveInstrument));
    setTabBars(activeTrack.bars);
    setTabCapo(activeTrack.capo ?? found.capo);
    setDefaultBpm(found.bpm);
    setTabSourceBpm(undefined);
    if (!title.trim() || title === t('builder.customDrill') || title === 'Custom Technique Drill') {
      setTitle(found.title);
    }
  };

  const handleSaveToLibrary = () => {
    const now = new Date().toISOString();
    const docId = linkedTabId || createUid('tabdoc');
    const existing = allTabs.tabs.find((tab) => tab.id === docId);
    upsertTab(
      buildSavedBlockTabDocument({
        existing,
        docId,
        title: title.trim() || block.title || t('builder.routineExerciseTab'),
        defaultArtist: t('builder.routineBuilder'),
        bpm: tabSourceBpm ?? defaultBpm,
        tuning: tabTuning,
        capo: tabCapo,
        bars: tabBars,
        instrument: effectiveInstrument,
        now,
      }),
    );
    setLinkedTabId(docId);
    showAppToast({ tone: 'success', message: t('common.saved') });
  };

  const isWideBpm = widget.type === 'study' || widget.type === 'tab';
  const minBpm = isWideBpm ? 20 : tabSourceBpm ? Math.max(30, tabSourceBpm * 0.25) : 30;
  const maxBpm = isWideBpm ? 400 : tabSourceBpm ? Math.min(300, tabSourceBpm * 1.5) : 300;
  const handleSubmit = () => {
    const cues = cuesText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const hasTab = hasAnyNotes(tabBars) || (tabSourceBpm !== undefined && tabBars.length > 0);
    const clampedBpm = commitNumericDraft(
      bpmDraftRef.current ?? String(defaultBpm),
      120,
      minBpm,
      maxBpm,
    );
    const clampedDuration = commitNumericDraft(
      durationDraftRef.current ?? String(durationMin),
      10,
      1,
      90,
      true,
    );
    const savedTitle = title.trim() || block.title;
    let normalizedWidget = widget;
    let savedUseBlockTempo = block.useBlockTempo;
    if (widget.type === 'tab' || widget.type === 'song') savedUseBlockTempo = useBlockTempo;
    if (widget.type === 'study' && (linkedStudy || !linked || clampedBpm !== block.defaultBpm)) {
      savedUseBlockTempo = !followsStudy;
      normalizedWidget = { ...widget, tempoMode: followsStudy ? 'exercise' : 'custom' };
    }
    if (widget.type === 'gallop') normalizedWidget = { ...widget, bpm: clampedBpm };
    if (widget.type === 'exercise' && !linked) {
      normalizedWidget = {
        ...widget,
        definition: { ...widget.definition, title: savedTitle, cues: cues.join('\n') },
      };
    }

    const defaultCueText = t('builder.defaultCue');
    const savedSubtitle = linked
      ? block.subtitle
      : normalizedWidget.type === 'exercise' || normalizedWidget.type === 'study'
        ? cues.join('\n')
        : (filterBoilerplateSessionBlock(block, defaultCueText).subtitle ?? '');

    onSave({
      ...block,
      libraryExerciseId: linked ? block.libraryExerciseId : undefined,
      // A replacement trainer starts its own history. Timing edits keep the exercise identity.
      exerciseId: block.widget && normalizedWidget.type !== block.widget.type &&
          (block.widget.type === 'study' || block.exerciseId?.startsWith('custom-'))
        ? `widget-${normalizedWidget.type}-${block.id}`
        : block.exerciseId,
      title: savedTitle,
      subtitle: savedSubtitle,
      category: WIDGET_META_MAP[normalizedWidget.type].defaultCategory,
      durationMin: clampedDuration,
      defaultBpm: followsStudy ? displayedBpm : clampedBpm,
      useBlockTempo: savedUseBlockTempo,
      subdivision,
      mode: normalizedWidget.type === 'caged' ? 'caged-stepper' : 'timer',
      widget: normalizedWidget,
      caged:
        normalizedWidget.type === 'caged'
          ? widgetToCagedConfig(normalizedWidget, block.caged)
          : undefined,
      cues,
      tabBars: hasTab ? tabBars : undefined,
      tabTuning: hasTab ? tabTuning : undefined,
      tabSourceBpm: hasTab ? tabSourceBpm : undefined,
      tabCapo: hasTab ? tabCapo : undefined,
      tab: hasTab ? tabBarsToAsciiSnippet(tabBars, tabTuning) : undefined,
      tabId: linkedTabId || undefined,
    });
  };

  const widgetLabels: Record<ExerciseWidgetType, string> = {
    study: t('stats.source.exercise'),
    exercise: snapshot ? t(EXERCISE_LABEL_KEYS[exerciseTab(snapshot.definition.trainer)]) : t('ui.exerciseLibrary'),
    caged: `CAGED · ${t('exercises.tab.scaleHeatmap')}`,
    'scale-heatmap': t('exercises.tab.scaleHeatmap'),
    gallop: t('exercises.tab.gallopSync'),
    bending: t('exercises.tab.bending'),
    legato: t('exercises.tab.legato'),
    tab: t('stats.source.tab'),
    song: t('builder.songPlayer'),
    timer: t('builder.timer'),
  };

  const formatTabOptionLabel = (tab: (typeof library.tabs)[number]) => {
    const crumbs = getFolderBreadcrumbs(library.folders, tab.folderId);
    const prefix = crumbs.length > 0 ? `${crumbs.map((f) => f.name).join(' / ')} / ` : '';
    const barLabel = t(tab.bars.length === 1 ? 'ramp.bar' : 'ramp.bars');
    return `${prefix}${tab.title} (${tab.bars.length} ${barLabel} · ${tab.bpm} BPM)`;
  };

  return (
    <ModalDialog
      open={Boolean(block)}
      size="xl"
      title={`${t('builder.configure')} · ${block.title}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="save" onClick={handleSubmit}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      {linked ? (
        <div className={styles.cagedBox}>
          <div className={styles.cagedHeaderRow}>
            <strong>{formatBlockSummary({ ...block, defaultBpm: displayedBpm }, t)}</strong>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
              {onEditLinkedExercise && (
                <Button size="sm" variant="secondary" icon="edit" onClick={() => onEditLinkedExercise(block)}>
                  {t('builder.editExercise')}
                </Button>
              )}
              <Button size="sm" icon="link_off" onClick={() => {
                if (followsStudy) setDefaultBpm(displayedBpm);
                setLinked(false);
              }}>
                {t('builder.unlink')}
              </Button>
            </div>
          </div>
          <p className={styles.sectionSub}>
            {t(widget.type === 'study' ? 'builder.linkedStudyHint' : 'builder.linkedHint')}
          </p>
        </div>
      ) : (
        <div className={styles.gridTwo}>
          <label className={styles.field}>
            <span>{t('builder.exerciseTitle')}</span>
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>

          <label className={styles.field}>
            <span>{t('builder.exerciseType')}</span>
            <select
              value={widget.type}
              onChange={(e) => handleWidgetTypeChange(e.target.value as ExerciseWidgetType)}
            >
              {WIDGET_TYPE_LIST.filter((item) =>
                item.type === 'study' ? block.widget?.type === 'study'
                  : item.type === 'tab' ? widget.type === 'tab'
                  : item.type === 'exercise' ? Boolean(snapshot)
                  : item.type === 'timer' ? widget.type === 'timer'
                  : mode.profile.id === 'advanced' ? item.type === 'song' && widget.type === 'song'
                  : item.type === widget.type || isCapabilityVisibleInMode(item.requirement, mode),
              ).map((item) => (
                <option key={item.type} value={item.type}>
                  {widgetLabels[item.type]}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      <div className={linked || isWideBpm ? styles.gridTwo : styles.gridThree}>
        <label className={styles.field}>
          <span>{t('builder.duration')}</span>
          <NumericDraftInput
            value={durationMin}
            min={1}
            max={90}
            fallback={10}
            allowDecimal
            ariaLabel={t('builder.duration')}
            onCommit={setDurationMin}
            onDraftChange={(next) => {
              durationDraftRef.current = next;
            }}
          />
        </label>

        <label className={styles.field}>
          <span>{t('builder.tempo')}</span>
          <NumericDraftInput
            value={displayedBpm}
            disabled={followsStudy}
            min={minBpm}
            max={maxBpm}
            fallback={120}
            ariaLabel={t('builder.tempo')}
            onCommit={setDefaultBpm}
            onDraftChange={(next) => {
              bpmDraftRef.current = next;
            }}
          />
        </label>

        {!linked && !isWideBpm && (
          <label className={styles.field}>
            <span>{t('builder.subdivision')}</span>
            <select value={subdivision} onChange={(e) => setSubdivision(Number(e.target.value) as Subdivision)}>
              <option value={1}>{t('metronome.quarter')}</option>
              <option value={2}>{t('metronome.eighth')}</option>
              <option value={3}>{t('metronome.triplet')}</option>
              <option value={4}>{t('metronome.sixteenth')}</option>
            </select>
          </label>
        )}
      </div>

      {linkedStudy && (
        <label className={styles.checkboxLabel}>
          <input type="checkbox" checked={useBlockTempo} onChange={(event) => setTempoOverride(event.target.checked)} />
          <span>{t('builder.overrideExerciseTempo')}</span>
        </label>
      )}

      {!linked && (
        <>
          <WidgetConfigFields
            legend={widgetLabels[widget.type]}
            widget={widget}
            extractedSongs={extractedJobs}
            tabCandidates={tabCandidates}
            libraryTabs={library.tabs}
            tabFolders={library.folders}
            onChange={setWidget}
          />

          {(widget.type === 'tab' || widget.type === 'song') && (
            <div className={styles.sharedSettingsRow}>
              <label className={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={useBlockTempo}
                  onChange={(e) => setTempoOverride(e.target.checked)}
                />
                <span>
                  {t(widget.type === 'tab' ? 'builder.overrideTabTempo' : 'builder.overrideSongSpeed')}
                </span>
              </label>
              <p className={styles.sectionSub}>
                {t(widget.type === 'tab' ? 'builder.sharedTabSettingsHint' : 'builder.sharedSongSettingsHint')}
              </p>
            </div>
          )}

          <label className={styles.field}>
            <span>{t('builder.cues')}</span>
            <textarea
              className={styles.cuesTextarea}
              rows={Math.max(3, Math.min(6, cuesText.split('\n').length))}
              placeholder={t('builder.cuesPlaceholder')}
              value={cuesText}
              onChange={(e) => setCuesText(e.target.value)}
            />
          </label>
        </>
      )}

      {widget.type === 'timer' && (
        <section className={styles.tabBuilderSection} aria-label={t('nav.tabs')}>
          <div className={styles.tabBuilderHeader}>
            <div>
              <span className={styles.sectionHeading}>{t('nav.tabs')}</span>
              <p className={styles.sectionSub}>
                {t('ui.tabEntry')}
              </p>
            </div>

            <div className={styles.tabLibraryControls}>
              <TabTuningControl value={tabTuning} onChange={handleChangeTabTuning} />

              <select
                className={styles.librarySelect}
                value={linkedTabId}
                onChange={(e) => handleLoadFromLibrary(e.target.value)}
                aria-label={t('ui.loadTab')}
              >
                <option value="">{t('ui.loadTab')}…</option>
                {library.tabs.map((tab) => (
                  <option key={tab.id} value={tab.id}>
                    {formatTabOptionLabel(tab)}
                  </option>
                ))}
              </select>

              <Button
                variant="secondary"
                size="sm"
                icon="bookmark_add"
                disabled={!hasAnyNotes(tabBars)}
                onClick={handleSaveToLibrary}
              >
                {t('ui.saveLibrary')}
              </Button>

              <Button
                variant="secondary"
                size="sm"
                icon="picture_as_pdf"
                disabled={!hasAnyNotes(tabBars)}
                onClick={() => {
                  const cues = cuesText
                    .split('\n')
                    .map((line) => line.trim())
                    .filter(Boolean);
                  void exportTabDocumentToPdf({
                    title: title.trim() || block.title || t('builder.exerciseTab'),
                    subtitle: block.subtitle,
                    tuning: formatTuningSummary(tabTuning, data.savedTunings),
                    guitarTuning: tabTuning,
                    bpm: defaultBpm,
                    notes: cues,
                    tracks: [
                      {
                        name: title.trim() || block.title || t('builder.exerciseTab'),
                        bpm: defaultBpm,
                        guitarTuning: tabTuning,
                        bars: tabBars,
                      },
                    ],
                  });
                }}
              >
                {t('ui.exportPdf')}
              </Button>

              {(tabSourceBpm !== undefined || hasAnyNotes(tabBars)) && (
                <Button
                  variant="ghost"
                  size="sm"
                  icon="delete_sweep"
                  onClick={() => {
                    setTabBars([createEmptyBar(0, 4, 16), createEmptyBar(1, 4, 16)]);
                    setLinkedTabId('');
                    setTabSourceBpm(undefined);
                    setTabCapo(undefined);
                  }}
                >
                  {t('common.clear')}
                </Button>
              )}
            </div>
          </div>

          <TabBuilderEditor
            bars={tabBars}
            bpm={defaultBpm}
            tuning={tabTuning}
            capo={tabCapo ?? 0}
            compact
            onChangeBars={setTabBars}
            onChangeBpm={setDefaultBpm}
            onChangeCapo={setTabCapo}
          />
        </section>
      )}
    </ModalDialog>
  );
}
