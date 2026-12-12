import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  createBlankRoutine,
  createLinkedBlock,
  createStudyBlock,
  formatBlockSummary,
  getBuilderPresets,
  type BuilderPreset,
} from '../domain/linkedWorkouts';
import type { Workout, WorkoutBlock } from '../domain/types';
import { getRoutinePlayStats, getWorkoutExactDurationMin } from '../domain/routineStats';
import {
  createBlockFromPresetId,
  createWidgetBlock,
  getWidgetBadgeLabel,
  resolveBlockWidget,
  type ExerciseWidgetConfig,
  type SongWidgetConfig,
} from '../domain/routineWidgets';
import { visibleTabLibrary } from '../domain/studyTab';
import { filterWorkoutsByInstrument } from '../domain/todayWorkout';
import { getPreferredScrollBehavior } from '../utils/scrollBehavior';
import { usePractice } from '../state/store';
import { useWorkspaceMode } from '../state/useWorkspaceMode';
import { useI18n } from '../i18n/useI18n';
import { songSectionLabel } from '../i18n/songSectionLabels';
import { useTabLibrary } from '../state/tabLibraryDb';
import { STANDARD_SONG_SECTION_OPTIONS } from '../tracks/songSectionMath';
import {
  collectAvailableTabCandidates,
  collectSongSectionOptions,
  normalizeSongTokens,
} from '../tracks/tabSyncMath';
import { getTrackDisplayMetadata } from '../tracks/trackMetadata';
import { useAvailableSongs } from '../tracks/useAvailableSongs';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { Badge, Button, Card, ModalDialog } from '../components/ui/Primitives';
import { MobileDisclosure } from '../components/ui/MobileDisclosure';
import { MobileActionSheet, type MobileSheetAction } from '../components/ui/MobileActionSheet';
import { useIsPhone } from '../hooks/useIsPhone';
import { BlockEditorModal } from '../components/builder/BlockEditorModal';
import { ExerciseLibraryPalette } from '../components/builder/ExerciseLibraryPalette';
import { NumericDraftInput } from '../components/builder/NumericDraftInput';
import { useBuilderPointerDrag } from '../components/builder/useBuilderPointerDrag';
import { DeviceSyncTrigger } from '../components/settings/DeviceSyncTrigger';
import { PageHeader } from '../components/ui/PageHeader';
import styles from './WorkoutsPage.module.css';

const DEFAULT_NEW_ROUTINE_NAME = 'New Practice Routine';

function registerElementRef<T>(map: Map<string, T>, id: string, el: T | null): void {
  if (el) {
    map.set(id, el);
  } else {
    map.delete(id);
  }
}

export default function WorkoutsPage() {
  const { t } = useI18n();
  const {
    data,
    upsertCustomWorkout,
    deleteCustomWorkout,
    setActiveTodayWorkout,
    setWorkspaceInstrument,
    setPracticeProfile,
  } = usePractice();
  const mode = useWorkspaceMode();
  const activeInstrument = mode.instrument.id;
  const presets = useMemo(
    () => getBuilderPresets(mode, data.exerciseLibrary, t, data.exerciseVisibility, data.studies),
    [mode, data.exerciseLibrary, data.exerciseVisibility, data.studies, t],
  );
  const visibleWorkouts = useMemo(
    () => filterWorkoutsByInstrument(data.customWorkouts, activeInstrument, mode.profile.id),
    [data.customWorkouts, activeInstrument, mode.profile.id],
  );
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { extractedJobs, isLoading: isLoadingSongs } = useAvailableSongs(true);
  const { library: allTabs } = useTabLibrary();
  const tabLibrary = useMemo(() => visibleTabLibrary(allTabs, mode.profile.id), [allTabs, mode.profile.id]);

  const tabCandidates = useMemo(
    () => collectAvailableTabCandidates(data.tabSongs, tabLibrary.tabs),
    [data.tabSongs, tabLibrary.tabs],
  );

  const tabOnlySongs = useMemo(() => {
    const extractedNorms = new Set(
      extractedJobs.map((job) => normalizeSongTokens(getTrackDisplayMetadata(job).title).join(' ')),
    );
    const seen = new Set<string>();
    const out: Array<{ key: string; title: string; artist: string }> = [];
    for (const cand of tabCandidates) {
      const norm = normalizeSongTokens(cand.title).join(' ');
      if (!norm || extractedNorms.has(norm) || seen.has(norm)) continue;
      seen.add(norm);
      out.push({ key: `tab:${cand.songId}`, title: cand.title, artist: cand.artist });
    }
    return out;
  }, [extractedJobs, tabCandidates]);

  const requestedId = searchParams.get('id');
  const [trackedRequestedId, setTrackedRequestedId] = useState<string | null>(requestedId);
  const [selectedId, setSelectedId] = useState<string>(
    () => requestedId || data.activeTodayWorkoutId || visibleWorkouts[0]?.id || '',
  );
  if (trackedRequestedId !== requestedId) {
    setTrackedRequestedId(requestedId);
    if (requestedId) {
      setSelectedId(requestedId);
    }
  }
  const isPhone = useIsPhone();
  const caps = getRuntimeCapabilities();
  const isMobileNativeApp = caps.isMobileNativeApp;
  const [editingBlock, setEditingBlock] = useState<WorkoutBlock | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [routineSheetOpen, setRoutineSheetOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const announceRafRef = useRef<number | null>(null);
  const announce = useCallback((message: string) => {
    if (announceRafRef.current !== null) {
      window.cancelAnimationFrame(announceRafRef.current);
    }
    setLiveAnnouncement('');
    announceRafRef.current = window.requestAnimationFrame(() => {
      announceRafRef.current = null;
      setLiveAnnouncement(message);
    });
  }, []);

  useEffect(
    () => () => {
      if (announceRafRef.current !== null) {
        window.cancelAnimationFrame(announceRafRef.current);
      }
    },
    [],
  );

  const handleRoutineSynced = useCallback(() => {
    announce(t('sync.syncedAnnouncement'));
  }, [announce, t]);

  const tabIdPrefix = useId();
  const routinePanelId = `${tabIdPrefix}-panel`;
  const dropZoneRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const libraryWrapRef = useRef<HTMLDivElement | null>(null);
  const routineTitleInputRef = useRef<HTMLInputElement | null>(null);
  const newRoutineBtnRef = useRef<HTMLButtonElement | null>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const moveUpRefs = useRef(new Map<string, HTMLButtonElement>());
  const moveDownRefs = useRef(new Map<string, HTMLButtonElement>());
  const removeBtnRefs = useRef(new Map<string, HTMLButtonElement>());
  const handledNewParamRef = useRef(false);

  const clearIdParamIfPresent = useCallback(() => {
    if (!searchParams.has('id')) return;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('id');
    setSearchParams(nextParams, { replace: true });
  }, [searchParams, setSearchParams]);

  const handleCreateNewRoutine = useCallback(() => {
    const fresh = createBlankRoutine(activeInstrument, DEFAULT_NEW_ROUTINE_NAME);
    upsertCustomWorkout(fresh);
    setSelectedId(fresh.id);
    clearIdParamIfPresent();
    announce(t('builder.created'));
  }, [activeInstrument, announce, clearIdParamIfPresent, t, upsertCustomWorkout]);

  // Honor /workouts?new=1 from Today by immediately creating a fresh routine on canvas
  useEffect(() => {
    if (searchParams.get('new') !== '1') {
      handledNewParamRef.current = false;
      return;
    }
    if (handledNewParamRef.current) return;
    handledNewParamRef.current = true;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('new');
    nextParams.delete('id');
    setSearchParams(nextParams, { replace: true });
    window.queueMicrotask(() => {
      handleCreateNewRoutine();
    });
  }, [handleCreateNewRoutine, searchParams, setSearchParams]);

  const crossModeTarget = useMemo(() => {
    if (!requestedId || selectedId !== requestedId) return null;
    if (visibleWorkouts.some((w) => w.id === requestedId)) return null;
    return data.customWorkouts.find((w) => w.id === requestedId) ?? null;
  }, [data.customWorkouts, requestedId, selectedId, visibleWorkouts]);

  useEffect(() => {
    if (!requestedId || selectedId !== requestedId) return;
    if (visibleWorkouts.some((w) => w.id === requestedId) || crossModeTarget) return;
    clearIdParamIfPresent();
  }, [clearIdParamIfPresent, crossModeTarget, requestedId, selectedId, visibleWorkouts]);

  const selectedWorkout =
    visibleWorkouts.find((w) => w.id === selectedId) ??
    visibleWorkouts[0] ??
    null;

  const persistDraft = (next: Workout) => {
    upsertCustomWorkout(next);
  };

  const handleConfirmDeleteWorkout = () => {
    if (!selectedWorkout) return;
    const deletedName = selectedWorkout.name;
    deleteCustomWorkout(selectedWorkout.id);
    const remaining = visibleWorkouts.filter((w) => w.id !== selectedWorkout.id);
    const nextSelectedId = remaining[0]?.id ?? '';
    setSelectedId(nextSelectedId);
    clearIdParamIfPresent();
    setConfirmDeleteOpen(false);
    announce(t('builder.routineDeleted', { name: deletedName }));
    window.requestAnimationFrame(() => {
      const nextTarget = nextSelectedId
        ? tabRefs.current.get(nextSelectedId)
        : newRoutineBtnRef.current;
      nextTarget?.focus();
    });
  };

  const insertBlock = (block: WorkoutBlock, atIndex?: number) => {
    if (!selectedWorkout) return;
    const stampedBlock: WorkoutBlock = { ...block, updatedAt: new Date().toISOString() };
    const blocks = [...selectedWorkout.blocks];
    if (atIndex !== undefined && atIndex >= 0 && atIndex <= blocks.length) {
      blocks.splice(atIndex, 0, stampedBlock);
    } else {
      blocks.push(stampedBlock);
    }
    let nextDeleted = selectedWorkout.deletedBlockIds;
    if (nextDeleted && stampedBlock.id in nextDeleted) {
      const rest = { ...nextDeleted };
      delete rest[stampedBlock.id];
      nextDeleted = Object.keys(rest).length > 0 ? rest : undefined;
    }
    persistDraft({
      ...selectedWorkout,
      blocks,
      ...(nextDeleted ? { deletedBlockIds: nextDeleted } : { deletedBlockIds: undefined }),
    });
  };

  const handleAddPreset = (preset: BuilderPreset, atIndex?: number) => {
    const block = preset.study ? createStudyBlock(preset.study)
      : preset.definition ? createLinkedBlock(preset.definition)
      : preset.id === 'timer' ? createWidgetBlock({ type: 'timer' }, { title: preset.label, cues: [] })
      : createBlockFromPresetId(preset.id);
    if (!block) return;
    insertBlock(block, atIndex);
    if (atIndex === undefined) announce(t('builder.blockAdded', { name: block.title }));
  };

  const handleAddSongWidget = (
    widget: ExerciseWidgetConfig,
    title: string,
    durationMin: number,
    atIndex?: number,
  ) => {
    insertBlock(createWidgetBlock(widget, { title, durationMin }), atIndex);
    announce(t('builder.blockAdded', { name: title }));
  };

  const moveBlock = (
    from: number,
    to: number,
    options?: { silent?: boolean; trigger?: 'up' | 'down' },
  ) => {
    if (!selectedWorkout) return;
    if (to < 0 || to >= selectedWorkout.blocks.length || from === to) return;
    const blocks = [...selectedWorkout.blocks];
    const [moved] = blocks.splice(from, 1);
    if (!moved) return;
    blocks.splice(to, 0, moved);
    persistDraft({ ...selectedWorkout, blocks });
    if (!options?.silent) {
      announce(t('builder.blockMoved', { name: moved.title, position: to + 1 }));
    }
    if (options?.trigger) {
      const trigger = options.trigger;
      const lastIdx = blocks.length - 1;
      window.requestAnimationFrame(() => {
        const focusDown =
          (trigger === 'up' && to === 0 && lastIdx > 0) ||
          (trigger === 'down' && to < lastIdx);
        const target = focusDown
          ? moveDownRefs.current.get(moved.id)
          : moveUpRefs.current.get(moved.id);
        target?.focus();
      });
    }
  };

  const removeBlock = (blockId: string) => {
    if (!selectedWorkout) return;
    const removedIdx = selectedWorkout.blocks.findIndex((b) => b.id === blockId);
    const removedBlock = removedIdx >= 0 ? selectedWorkout.blocks[removedIdx] : undefined;
    const remaining = selectedWorkout.blocks.filter((b) => b.id !== blockId);
    const deletedAtIso = new Date().toISOString();
    persistDraft({
      ...selectedWorkout,
      blocks: remaining,
      deletedBlockIds: {
        ...(selectedWorkout.deletedBlockIds ?? {}),
        [blockId]: deletedAtIso,
      },
    });
    if (removedBlock) {
      announce(t('builder.blockRemoved', { name: removedBlock.title }));
    }
    window.requestAnimationFrame(() => {
      const adjacent = remaining[Math.min(Math.max(removedIdx, 0), remaining.length - 1)];
      if (adjacent) {
        removeBtnRefs.current.get(adjacent.id)?.focus();
      } else {
        routineTitleInputRef.current?.focus();
      }
    });
  };

  const updateBlock = (updated: WorkoutBlock) => {
    if (!selectedWorkout) return;
    const stamped: WorkoutBlock = { ...updated, updatedAt: new Date().toISOString() };
    persistDraft({
      ...selectedWorkout,
      blocks: selectedWorkout.blocks.map((b) => (b.id === stamped.id ? stamped : b)),
    });
  };

  const { activeDrag, startPointerDrag } = useBuilderPointerDrag({
    dropZoneRef,
    listRef,
    blockCount: selectedWorkout?.blocks.length ?? 0,
    onDropPreset: (presetId, idx) => {
      const preset = presets.find((item) => item.id === presetId);
      if (preset) handleAddPreset(preset, idx);
    },
    onDropExtractedSong: (jobId, idx) => {
      const job = extractedJobs.find((j) => j.id === jobId);
      if (!job) return;
      const meta = getTrackDisplayMetadata(job);
      insertBlock(
        createWidgetBlock(
          {
            type: 'song',
            trackJobId: job.id,
            songTitle: meta.title,
            artist: meta.artist ?? undefined,
            playbackRate: 1.0,
          },
          { title: meta.title, durationMin: 15 },
        ),
        idx,
      );
    },
    onReorderBlock: (from, to) => moveBlock(from, to, { silent: true }),
    onAnnounce: announce,
  });

  const activeStats = selectedWorkout
    ? getRoutinePlayStats(selectedWorkout.id, data.sessions)
    : null;
  const activeExactMin = selectedWorkout ? getWorkoutExactDurationMin(selectedWorkout) : 0;
  const isSelectedToday = Boolean(
    selectedWorkout && data.activeTodayWorkoutId === selectedWorkout.id,
  );
  const blockCount = selectedWorkout?.blocks.length ?? 0;

  useEffect(() => {
    if (!isPhone || !selectedWorkout || blockCount !== 0) return;
    const details = libraryWrapRef.current?.querySelector('details');
    if (details) {
      details.open = true;
    }
  }, [blockCount, isPhone, selectedWorkout]);

  const openMobileLibrary = () => {
    const details = libraryWrapRef.current?.querySelector('details');
    if (!details) return;
    details.open = true;
    details.scrollIntoView({ behavior: getPreferredScrollBehavior(), block: 'nearest' });
  };

  const activeTabIdx = visibleWorkouts.findIndex((w) => w.id === selectedWorkout?.id);
  const focusableTabIdx = activeTabIdx >= 0 ? activeTabIdx : 0;
  const selectedTabId =
    activeTabIdx >= 0 ? `${tabIdPrefix}-tab-${visibleWorkouts[activeTabIdx]!.id}` : undefined;

  const selectTabAtIndex = (nextIdx: number) => {
    if (visibleWorkouts.length === 0) return;
    const wrapped = ((nextIdx % visibleWorkouts.length) + visibleWorkouts.length) % visibleWorkouts.length;
    const target = visibleWorkouts[wrapped];
    if (!target) return;
    setSelectedId(target.id);
    clearIdParamIfPresent();
    const tabBtn = tabRefs.current.get(target.id);
    tabBtn?.focus();
    tabBtn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const handleTabKeyDown = (idx: number, e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      selectTabAtIndex(idx + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      selectTabAtIndex(idx - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      selectTabAtIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      selectTabAtIndex(visibleWorkouts.length - 1);
    }
  };

  return (
    <div className={styles.page}>
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </span>

      <PageHeader
        title={t('builder.title')}
        subtitle={t('builder.subtitle')}
        stackActionsOnPhone
        actions={
          <>
            <DeviceSyncTrigger
              modalOpen={syncModalOpen}
              onModalOpenChange={setSyncModalOpen}
              onSynced={handleRoutineSynced}
            />
            <Button
              ref={newRoutineBtnRef}
              variant="secondary"
              icon="add"
              onClick={handleCreateNewRoutine}
            >
              {t('builder.newRoutine')}
            </Button>
          </>
        }
      />

      {visibleWorkouts.length > 0 && (
        <div className={styles.savedStrip} role="tablist" aria-label={t('today.savedRoutines')}>
          {visibleWorkouts.map((w, idx) => {
            const isCurrent = selectedWorkout?.id === w.id;
            const isToday = data.activeTodayWorkoutId === w.id;
            const stats = getRoutinePlayStats(w.id, data.sessions);
            const mins = getWorkoutExactDurationMin(w);
            return (
              <button
                key={w.id}
                ref={(el) => registerElementRef(tabRefs.current, w.id, el)}
                id={`${tabIdPrefix}-tab-${w.id}`}
                type="button"
                role="tab"
                aria-selected={isCurrent}
                aria-controls={routinePanelId}
                tabIndex={idx === focusableTabIdx ? 0 : -1}
                className={`${styles.savedTab} ${isCurrent ? styles.savedTabActive : ''}`}
                onClick={(e) => {
                  setSelectedId(w.id);
                  clearIdParamIfPresent();
                  e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                }}
                onKeyDown={(e) => handleTabKeyDown(idx, e)}
              >
                <span className={styles.savedNameRow}>
                  {isToday && <span className={styles.todayDot} title={t('today.activeToday')} aria-hidden="true" />}
                  <span className={styles.savedName}>{w.name}</span>
                </span>
                <span className={`${styles.savedMeta} mono-tabular`}>
                  {mins} {t('common.min')} · {stats.playCount}{' '}
                  {stats.playCount === 1 ? t('common.playSingular') : t('common.playPlural')}
                  {isToday ? ` · ${t('nav.today')}` : ''}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {crossModeTarget && (() => {
        const targetInstrument = crossModeTarget.instrument ?? 'guitar';
        const needsInstrumentSwitch = targetInstrument !== activeInstrument;
        const needsClassicSwitch =
          mode.profile.id === 'advanced' &&
          filterWorkoutsByInstrument([crossModeTarget], targetInstrument, 'advanced').length === 0;
        const workspaceLabel = [
          t(targetInstrument === 'bass' ? 'settings.workspace.bass' : 'settings.workspace.guitar'),
          needsClassicSwitch ? t('settings.workspace.classic') : null,
        ]
          .filter(Boolean)
          .join(' · ');
        const switchLabel = needsInstrumentSwitch
          ? t(targetInstrument === 'bass' ? 'palette.switchBass' : 'palette.switchGuitar')
          : t('palette.switchClassic');
        return (
          <Card>
            <div role="status" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              <strong>{t('workouts.wrongWorkspaceTitle')}</strong>
              <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
                {t('workouts.wrongWorkspaceBody', {
                  name: crossModeTarget.name,
                  workspace: workspaceLabel,
                })}
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    if (needsInstrumentSwitch) setWorkspaceInstrument(targetInstrument);
                    if (needsClassicSwitch) setPracticeProfile('classic');
                  }}
                >
                  {switchLabel}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSelectedId(visibleWorkouts[0]?.id ?? '');
                    clearIdParamIfPresent();
                  }}
                >
                  {t('common.close')}
                </Button>
              </div>
            </div>
          </Card>
        );
      })()}

      <div className={styles.builderLayout}>
        <Card className={styles.canvasCard}>
          <div
            id={routinePanelId}
            role={selectedTabId ? 'tabpanel' : undefined}
            aria-labelledby={selectedTabId}
            className={styles.canvasPanel}
          >
          {selectedWorkout ? (
            <>
              <div
                className={styles.canvasHeader}
                data-routine-id={selectedWorkout.id}
                data-editing-block={editingBlock?.id}
              >
                <div className={styles.canvasTopRow}>
                  <div className={styles.titleInputWrap}>
                    <input
                      ref={routineTitleInputRef}
                      type="text"
                      aria-label={t('builder.routineName')}
                      className={styles.titleInput}
                      value={selectedWorkout.name}
                      onChange={(e) => persistDraft({ ...selectedWorkout, name: e.target.value })}
                      onBlur={() => {
                        if (!selectedWorkout.name.trim()) {
                          persistDraft({ ...selectedWorkout, name: 'Untitled Routine' });
                        }
                      }}
                    />
                    <span className={`material-symbols-outlined ${styles.titleEditIcon}`} aria-hidden="true">
                      edit
                    </span>
                  </div>

                  <div className={styles.canvasActions}>
                    {!isPhone && !isSelectedToday && (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="today"
                        onClick={() => setActiveTodayWorkout(selectedWorkout.id)}
                      >
                        {t('today.useToday')}
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      icon="play_arrow"
                      disabled={blockCount === 0}
                      onClick={() => navigate(`/session/${selectedWorkout.id}`)}
                    >
                      {t('today.run')}
                      {activeExactMin > 0 ? ` (${activeExactMin}m)` : ''}
                    </Button>
                    {isPhone ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="more_horiz"
                        aria-label={t('builder.actions')}
                        onClick={() => setRoutineSheetOpen(true)}
                      />
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        icon="delete"
                        onClick={() => setConfirmDeleteOpen(true)}
                        aria-label={t('builder.deleteRoutine')}
                      />
                    )}
                  </div>
                </div>

                <div className={`${styles.metaLine} mono-tabular`}>
                  <span>
                    {blockCount} {blockCount === 1 ? t('common.exercise') : t('common.exercises')}
                  </span>
                  <span className={styles.metaSep} aria-hidden="true">·</span>
                  <span>{activeExactMin} {t('common.min')}</span>
                  <span className={styles.metaSep} aria-hidden="true">·</span>
                  <span>
                    {t('today.played', {
                      count: activeStats?.playCount ?? 0,
                      unit:
                        (activeStats?.playCount ?? 0) === 1
                          ? t('common.timeSingular')
                          : t('common.timePlural'),
                    })}
                  </span>
                  {isSelectedToday && <Badge tone="success">{t('today.activeToday')}</Badge>}
                </div>
              </div>

              <div
                ref={dropZoneRef}
                className={[
                  styles.dropZone,
                  activeDrag ? styles.dropZoneReady : '',
                  activeDrag?.isOverCanvas ? styles.dropZoneActive : '',
                ].join(' ')}
              >
                {blockCount === 0 ? (
                  <div className={styles.emptyDrop}>
                    <span
                      className={`material-symbols-outlined ${styles.emptyDropIcon}`}
                      aria-hidden="true"
                    >
                      {activeDrag?.isOverCanvas || isPhone ? 'add_circle' : 'drag_pan'}
                    </span>
                    <p className={activeDrag?.isOverCanvas ? styles.emptyDropActiveText : undefined}>
                      {activeDrag?.isOverCanvas
                        ? t('builder.drop', { name: activeDrag.payload.label })
                        : t(isPhone ? 'ui.addToRoutineTouch' : 'ui.addToRoutine')}
                    </p>
                    {isPhone && (
                      <Button variant="secondary" size="sm" icon="add" onClick={openMobileLibrary}>
                        {t('builder.addItems')}
                      </Button>
                    )}
                  </div>
                ) : (
                  <ul ref={listRef} className={styles.blockList}>
                    {selectedWorkout.blocks.map((blk, idx) => {
                      const widget = resolveBlockWidget(blk);
                      const isDraggingThis =
                        activeDrag?.payload.kind === 'reorder' &&
                        activeDrag.payload.fromIndex === idx;
                      const showInsertBefore =
                        activeDrag?.isOverCanvas && activeDrag.insertIndex === idx;
                      const showInsertAfter =
                        activeDrag?.isOverCanvas &&
                        idx === blockCount - 1 &&
                        activeDrag.insertIndex === blockCount;

                      return (
                        <li
                          key={blk.id}
                          className={[
                            styles.blockItem,
                            isDraggingThis ? styles.dragging : '',
                            showInsertBefore ? styles.insertBefore : '',
                            showInsertAfter ? styles.insertAfter : '',
                          ].join(' ')}
                        >
                          <span
                            className={styles.dragHandle}
                            title={t('builder.reorder')}
                            aria-hidden="true"
                            onPointerDown={(e) =>
                              startPointerDrag(
                                { kind: 'reorder', fromIndex: idx, label: blk.title },
                                e,
                              )
                            }
                          >
                            <span className="material-symbols-outlined">drag_indicator</span>
                          </span>

                          <div className={styles.blkInfo}>
                            <div className={styles.blkTitleRow}>
                              <span className={styles.blkTitle}>{blk.title}</span>
                              <Badge tone="accent">{getWidgetBadgeLabel(widget, blk, t)}</Badge>
                              {blk.libraryExerciseId && (
                                <Badge title={t('builder.linkedHint')}>{t('builder.linked')}</Badge>
                              )}
                            </div>
                            <div className={`${styles.paletteMeta} mono-tabular`}>
                              {formatBlockSummary(blk, t)}
                            </div>
                            <div className={styles.blkQuickRow}>
                              <label className={styles.miniInput}>
                                <span>{t('common.min')}</span>
                                <NumericDraftInput
                                  value={blk.durationMin}
                                  min={1}
                                  max={90}
                                  fallback={10}
                                  allowDecimal
                                  ariaLabel={`${t('common.min')} · ${blk.title}`}
                                  onCommit={(durationMin) => updateBlock({ ...blk, durationMin })}
                                />
                              </label>
                              {widget.type === 'song' ? (
                                (() => {
                                  const songWidget: SongWidgetConfig = widget;
                                  const matchedJob = songWidget.trackJobId
                                    ? extractedJobs.find((j) => j.id === songWidget.trackJobId)
                                    : undefined;
                                  const hasSong = Boolean(songWidget.trackJobId || songWidget.songTitle?.trim());
                                  const lookupTitle = matchedJob
                                    ? `${getTrackDisplayMetadata(matchedJob).title} ${matchedJob.original_filename}`
                                    : songWidget.songTitle ?? '';
                                  const lookupArtist = matchedJob
                                    ? getTrackDisplayMetadata(matchedJob).artist ?? songWidget.artist ?? ''
                                    : songWidget.artist ?? '';
                                  const tabSections = collectSongSectionOptions(
                                    lookupTitle,
                                    lookupArtist,
                                    tabCandidates,
                                  );
                                  const songSelectValue = songWidget.trackJobId
                                    ? `job:${songWidget.trackJobId}`
                                    : tabOnlySongs.find(
                                          (s) =>
                                            normalizeSongTokens(s.title).join(' ') ===
                                            normalizeSongTokens(songWidget.songTitle ?? '').join(' '),
                                        )?.key ?? '';
                                  const activePart = songWidget.sectionQuery?.trim() ?? '';
                                  const partPool =
                                    tabSections.length > 0
                                      ? tabSections
                                      : hasSong
                                        ? STANDARD_SONG_SECTION_OPTIONS
                                        : [];
                                  const matchedPartValue =
                                    partPool.find((p) => p.value.toLowerCase() === activePart.toLowerCase())
                                      ?.value ?? activePart;
                                  const hasActivePartInPool =
                                    !activePart ||
                                    partPool.some((p) => p.value.toLowerCase() === activePart.toLowerCase());

                                  return (
                                    <>
                                      <label className={styles.miniSelect}>
                                        <span>{t('stats.source.song')}</span>
                                        <select
                                          aria-label={`${t('stats.source.song')} · ${blk.title}`}
                                          value={songSelectValue}
                                          onChange={(e) => {
                                            const rawVal = e.target.value;
                                            if (!rawVal) {
                                              updateBlock({
                                                ...blk,
                                                title: t('builder.songPlayer'),
                                                widget: {
                                                  ...songWidget,
                                                  trackJobId: undefined,
                                                  strictTrackJobId: undefined,
                                                  sourceBpm: undefined,
                                                  songTitle: undefined,
                                                  artist: undefined,
                                                  sectionQuery: undefined,
                                                  sectionRange: undefined,
                                                  autoLoop: false,
                                                },
                                              });
                                              return;
                                            }
                                            let nextJobId: string | undefined;
                                            let nextSourceBpm: number | undefined;
                                            let nextTitle = '';
                                            let nextArtist: string | undefined;
                                            let nextLookup = '';
                                            if (rawVal.startsWith('job:')) {
                                              const job = extractedJobs.find((j) => j.id === rawVal.slice(4));
                                              if (!job) return;
                                              const meta = getTrackDisplayMetadata(job);
                                              nextJobId = job.id;
                                              nextSourceBpm = job.median_bpm ?? undefined;
                                              nextTitle = meta.title;
                                              nextArtist = meta.artist ?? undefined;
                                              nextLookup = `${meta.title} ${job.original_filename}`;
                                            } else if (rawVal.startsWith('tab:')) {
                                              const tabSong = tabOnlySongs.find((s) => s.key === rawVal);
                                              if (!tabSong) return;
                                              nextTitle = tabSong.title;
                                              nextArtist = tabSong.artist || undefined;
                                              nextLookup = tabSong.title;
                                            }
                                            const nextSecs = collectSongSectionOptions(
                                              nextLookup,
                                              nextArtist ?? '',
                                              tabCandidates,
                                            );
                                            const keepSec =
                                              activePart &&
                                              (nextSecs.length > 0 ? nextSecs : STANDARD_SONG_SECTION_OPTIONS).some(
                                                (s) => s.value.toLowerCase() === activePart.toLowerCase(),
                                              );
                                            const nextSection = keepSec ? songWidget.sectionQuery : undefined;
                                            updateBlock({
                                              ...blk,
                                              title: nextSection ? `${nextTitle} — ${nextSection}` : nextTitle,
                                              widget: {
                                                ...songWidget,
                                                trackJobId: nextJobId,
                                                strictTrackJobId: nextJobId ? songWidget.strictTrackJobId : undefined,
                                                sourceBpm: nextSourceBpm,
                                                songTitle: nextTitle,
                                                artist: nextArtist,
                                                sectionQuery: nextSection,
                                                sectionRange: undefined,
                                                autoLoop: Boolean(nextSection),
                                                autoCountIn: nextSection ? true : songWidget.autoCountIn,
                                              },
                                            });
                                          }}
                                        >
                                          <option value="">{t('builder.chooseSong')}</option>
                                          {extractedJobs.length > 0 && (
                                            <optgroup label={t('builder.stems')}>
                                              {extractedJobs.map((job) => {
                                                const meta = getTrackDisplayMetadata(job);
                                                return (
                                                  <option key={job.id} value={`job:${job.id}`}>
                                                    {meta.title}
                                                  </option>
                                                );
                                              })}
                                            </optgroup>
                                          )}
                                          {tabOnlySongs.length > 0 && (
                                            <optgroup label={t('tabs.myTabs')}>
                                              {tabOnlySongs.map((song) => (
                                                <option key={song.key} value={song.key}>
                                                  {song.title}
                                                </option>
                                              ))}
                                            </optgroup>
                                          )}
                                        </select>
                                      </label>

                                      <label className={styles.miniSelect}>
                                        <span>{t('markers.section')}</span>
                                        <select
                                          aria-label={`${t('markers.section')} · ${blk.title}`}
                                          value={matchedPartValue}
                                          disabled={!hasSong}
                                          onChange={(e) => {
                                            const nextSection = e.target.value;
                                            const baseTitle = songWidget.songTitle?.trim() || blk.title;
                                            updateBlock({
                                              ...blk,
                                              title: nextSection ? `${baseTitle} — ${nextSection}` : baseTitle,
                                              widget: {
                                                ...songWidget,
                                                sectionQuery: nextSection || undefined,
                                                sectionRange: undefined,
                                                autoLoop: Boolean(nextSection),
                                                autoCountIn: nextSection ? true : songWidget.autoCountIn,
                                              },
                                            });
                                          }}
                                        >
                                          <option value="">
                                            {t(hasSong ? 'builder.fullSong' : 'builder.chooseSong')}
                                          </option>
                                          {tabSections.length > 0 ? (
                                            <optgroup label={t('builder.tabSections')}>
                                              {tabSections.map((opt) => (
                                                <option key={opt.value} value={opt.value}>
                                                  {songSectionLabel(t, opt)}
                                                </option>
                                              ))}
                                            </optgroup>
                                          ) : hasSong ? (
                                            <optgroup label={t('builder.estimatedSections')}>
                                              {STANDARD_SONG_SECTION_OPTIONS.map((opt) => (
                                                <option key={opt.value} value={opt.value}>
                                                  {songSectionLabel(t, opt)}
                                                </option>
                                              ))}
                                            </optgroup>
                                          ) : null}
                                          {!hasActivePartInPool && activePart && (
                                            <option value={activePart}>{activePart}</option>
                                          )}
                                        </select>
                                      </label>
                                    </>
                                  );
                                })()
                              ) : (
                                <label className={styles.miniInput}>
                                  <span>BPM</span>
                                  <NumericDraftInput
                                    value={blk.defaultBpm}
                                    min={
                                      widget.type === 'study'
                                        ? 20
                                        : Math.max(30, (blk.tabSourceBpm ?? 0) * 0.25)
                                    }
                                    max={
                                      widget.type === 'study'
                                        ? 400
                                        : Math.min(300, (blk.tabSourceBpm ?? 300) * 1.5)
                                    }
                                    fallback={120}
                                    ariaLabel={`BPM · ${blk.title}`}
                                    onCommit={(nextBpm) =>
                                      updateBlock({
                                        ...blk,
                                        defaultBpm: nextBpm,
                                        widget:
                                          widget.type === 'gallop'
                                            ? { ...widget, bpm: nextBpm }
                                            : blk.widget,
                                      })
                                    }
                                  />
                                </label>
                              )}
                            </div>
                          </div>

                          <div className={styles.blkActions}>
                            <div className={styles.blkReorderGroup}>
                              <button
                                ref={(el) => registerElementRef(moveUpRefs.current, blk.id, el)}
                                type="button"
                                className={styles.iconAction}
                                disabled={idx === 0}
                                onClick={() => moveBlock(idx, idx - 1, { trigger: 'up' })}
                                aria-label={`${t('builder.moveUp')} · ${blk.title}`}
                              >
                                <span className="material-symbols-outlined" aria-hidden="true">
                                  arrow_upward
                                </span>
                              </button>
                              <button
                                ref={(el) => registerElementRef(moveDownRefs.current, blk.id, el)}
                                type="button"
                                className={styles.iconAction}
                                disabled={idx === blockCount - 1}
                                onClick={() => moveBlock(idx, idx + 1, { trigger: 'down' })}
                                aria-label={`${t('builder.moveDown')} · ${blk.title}`}
                              >
                                <span className="material-symbols-outlined" aria-hidden="true">
                                  arrow_downward
                                </span>
                              </button>
                            </div>
                            <div className={styles.blkEndActions}>
                              <Button
                                variant="secondary"
                                size="sm"
                                aria-label={`${t('builder.configure')} · ${blk.title}`}
                                onClick={() => setEditingBlock(blk)}
                              >
                                {t('builder.configure')}
                              </Button>
                              <button
                                ref={(el) => registerElementRef(removeBtnRefs.current, blk.id, el)}
                                type="button"
                                className={styles.iconAction}
                                onClick={() => removeBlock(blk.id)}
                                aria-label={`${t('settings.models.remove')} · ${blk.title}`}
                              >
                                <span className="material-symbols-outlined" aria-hidden="true">
                                  close
                                </span>
                              </button>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className={styles.canvasFooter}>
                <span className={styles.autoSaveHint}>{t('builder.autoSaveHint')}</span>
              </div>
            </>
          ) : (
            <div className={styles.emptyDrop}>
              <p>{t('builder.emptyCanvas')}</p>
              <Button variant="primary" icon="add" onClick={handleCreateNewRoutine}>
                {t('builder.newRoutine')}
              </Button>
            </div>
          )}
          </div>
        </Card>

        <div ref={libraryWrapRef}>
          <MobileDisclosure
            label={t('builder.addItems')}
            icon="add_circle"
          >
            <ExerciseLibraryPalette
              presets={presets}
              extractedSongs={extractedJobs}
              isLoadingSongs={isLoadingSongs}
              embedded={isPhone}
              onAddPreset={(preset) => handleAddPreset(preset)}
              onAddSongWidget={(widget, title, durationMin) =>
                handleAddSongWidget(widget, title, durationMin)
              }
              onStartDrag={startPointerDrag}
            />
          </MobileDisclosure>
        </div>
      </div>

      {selectedWorkout && (
        <MobileActionSheet
          open={routineSheetOpen}
          title={selectedWorkout.name}
          actions={[
            ...(!isSelectedToday
              ? [
                  {
                    id: 'use-today',
                    label: t('today.useToday'),
                    icon: 'today',
                    onSelect: () => setActiveTodayWorkout(selectedWorkout.id),
                  } satisfies MobileSheetAction,
                ]
              : []),
            ...(isMobileNativeApp
              ? [
                  {
                    id: 'sync-settings',
                    label: t('sync.manageAction'),
                    icon: 'sync',
                    onSelect: () => setSyncModalOpen(true),
                  } satisfies MobileSheetAction,
                ]
              : []),
            {
              id: 'delete',
              label: t('builder.deleteRoutine'),
              icon: 'delete',
              tone: 'danger',
              onSelect: () => setConfirmDeleteOpen(true),
            },
          ]}
          onClose={() => setRoutineSheetOpen(false)}
        />
      )}

      {activeDrag && (
        <div
          className={styles.dragGhost}
          style={{
            transform: `translate3d(${activeDrag.clientX + 14}px, ${activeDrag.clientY + 14}px, 0)`,
          }}
          aria-hidden="true"
        >
          <span className="material-symbols-outlined" style={{ fontSize: '1rem' }}>
            {activeDrag.isOverCanvas ? 'add_circle' : 'drag_indicator'}
          </span>
          <span>{activeDrag.payload.label}</span>
        </div>
      )}

      <BlockEditorModal
        key={editingBlock?.id ?? 'closed'}
        block={editingBlock}
        instrument={selectedWorkout?.instrument ?? activeInstrument}
        onClose={() => setEditingBlock(null)}
        onSave={(updated) => {
          updateBlock(updated);
          setEditingBlock(null);
        }}
      />

      <ModalDialog
        open={confirmDeleteOpen}
        title={t('builder.deleteModalTitle')}
        onClose={() => setConfirmDeleteOpen(false)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setConfirmDeleteOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={handleConfirmDeleteWorkout}>
              {t('builder.deleteRoutine')}
            </Button>
          </>
        }
      >
        <p className={styles.subtitle}>
          {t('builder.deleteBody', { name: selectedWorkout?.name ?? '', count: blockCount })}
        </p>
      </ModalDialog>
    </div>
  );
}
