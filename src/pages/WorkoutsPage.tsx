import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { InstrumentFamily } from '../domain/modes/types';
import type { Workout, WorkoutBlock } from '../domain/types';
import { getRoutinePlayStats, getWorkoutExactDurationMin } from '../domain/routineStats';
import {
  createBlockFromPresetId,
  createWidgetBlock,
  formatWidgetSummary,
  getWidgetBadgeLabel,
  resolveBlockWidget,
  type ExerciseWidgetConfig,
  type HighLevelExercisePreset,
  type SongWidgetConfig,
} from '../domain/routineWidgets';
import { filterWorkoutsByInstrument } from '../domain/todayWorkout';
import { usePractice } from '../state/store';
import { useWorkspaceMode } from '../state/useWorkspaceMode';
import { useI18n } from '../i18n/useI18n';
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
import { useBuilderPointerDrag } from '../components/builder/useBuilderPointerDrag';
import { DeviceSyncTrigger } from '../components/settings/DeviceSyncTrigger';
import styles from './WorkoutsPage.module.css';

const DEFAULT_NEW_ROUTINE_NAME = 'New Practice Routine';

function createBlankRoutine(instrument: InstrumentFamily): Workout {
  return {
    id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    name: DEFAULT_NEW_ROUTINE_NAME,
    description: 'Custom widget practice routine',
    source: 'custom',
    instrument,
    isPinned: true,
    blocks: [],
    updatedAt: new Date().toISOString(),
  };
}

export default function WorkoutsPage() {
  const { t } = useI18n();
  const {
    data,
    upsertCustomWorkout,
    deleteCustomWorkout,
    setActiveTodayWorkout,
  } = usePractice();
  const mode = useWorkspaceMode();
  const activeInstrument = mode.instrument.id;
  const visibleWorkouts = useMemo(
    () => filterWorkoutsByInstrument(data.customWorkouts, activeInstrument),
    [data.customWorkouts, activeInstrument],
  );
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { extractedJobs, isLoading: isLoadingSongs } = useAvailableSongs(true);
  const { library: tabLibrary } = useTabLibrary();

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
  const handleRoutineSynced = useCallback(() => {
    setLiveAnnouncement(t('sync.syncedAnnouncement'));
  }, [t]);

  const dropZoneRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const handledNewParamRef = useRef(false);

  const clearIdParamIfPresent = useCallback(() => {
    if (!searchParams.has('id')) return;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('id');
    setSearchParams(nextParams, { replace: true });
  }, [searchParams, setSearchParams]);

  const handleCreateNewRoutine = useCallback(() => {
    const fresh = createBlankRoutine(activeInstrument);
    upsertCustomWorkout(fresh);
    setSelectedId(fresh.id);
    clearIdParamIfPresent();
    setLiveAnnouncement('Created new practice routine.');
  }, [activeInstrument, clearIdParamIfPresent, upsertCustomWorkout]);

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

  const selectedWorkout =
    visibleWorkouts.find((w) => w.id === selectedId) ??
    (requestedId && selectedId === requestedId
      ? data.customWorkouts.find((w) => w.id === requestedId)
      : undefined) ??
    visibleWorkouts[0] ??
    null;

  const persistDraft = (next: Workout) => {
    upsertCustomWorkout(next);
  };

  const handleConfirmDeleteWorkout = () => {
    if (!selectedWorkout) return;
    deleteCustomWorkout(selectedWorkout.id);
    const remaining = visibleWorkouts.filter((w) => w.id !== selectedWorkout.id);
    setSelectedId(remaining[0]?.id ?? '');
    clearIdParamIfPresent();
    setConfirmDeleteOpen(false);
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

  const handleAddPreset = (preset: HighLevelExercisePreset, atIndex?: number) => {
    const block = createBlockFromPresetId(preset.id);
    if (block) insertBlock(block, atIndex);
  };

  const handleAddSongWidget = (
    widget: ExerciseWidgetConfig,
    title: string,
    durationMin: number,
    atIndex?: number,
  ) => {
    insertBlock(createWidgetBlock(widget, { title, durationMin }), atIndex);
  };

  const moveBlock = (from: number, to: number) => {
    if (!selectedWorkout) return;
    if (to < 0 || to >= selectedWorkout.blocks.length || from === to) return;
    const blocks = [...selectedWorkout.blocks];
    const [moved] = blocks.splice(from, 1);
    if (moved) blocks.splice(to, 0, moved);
    persistDraft({ ...selectedWorkout, blocks });
  };

  const removeBlock = (blockId: string) => {
    if (!selectedWorkout) return;
    const deletedAtIso = new Date().toISOString();
    persistDraft({
      ...selectedWorkout,
      blocks: selectedWorkout.blocks.filter((b) => b.id !== blockId),
      deletedBlockIds: {
        ...(selectedWorkout.deletedBlockIds ?? {}),
        [blockId]: deletedAtIso,
      },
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
      const block = createBlockFromPresetId(presetId);
      if (block) insertBlock(block, idx);
    },
    onDropExtractedSong: (jobId, idx) => {
      const job = extractedJobs.find((j) => j.id === jobId);
      if (!job) return;
      const meta = getTrackDisplayMetadata(job);
      handleAddSongWidget(
        {
          type: 'song',
          trackJobId: job.id,
          songTitle: meta.title,
          artist: meta.artist ?? undefined,
          playbackRate: 1.0,
        },
        meta.title,
        15,
        idx,
      );
    },
    onReorderBlock: moveBlock,
    onAnnounce: setLiveAnnouncement,
  });

  const activeStats = selectedWorkout
    ? getRoutinePlayStats(selectedWorkout.id, data.sessions)
    : null;
  const activeExactMin = selectedWorkout ? getWorkoutExactDurationMin(selectedWorkout) : 0;
  const isSelectedToday = Boolean(
    selectedWorkout && data.activeTodayWorkoutId === selectedWorkout.id,
  );
  const blockCount = selectedWorkout?.blocks.length ?? 0;

  return (
    <div className={styles.page}>
      <span className="sr-only" role="status" aria-live="polite">
        {liveAnnouncement}
      </span>

      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>{t('builder.kicker')}</span>
          <h1 className={styles.title}>{t('builder.title')}</h1>
          <p className={styles.subtitle}>{t('builder.emptyCanvas')}</p>
        </div>
        <div className={styles.headerActions}>
          <DeviceSyncTrigger
            modalOpen={syncModalOpen}
            onModalOpenChange={setSyncModalOpen}
            onSynced={handleRoutineSynced}
          />
          <Button variant="primary" icon="add" onClick={handleCreateNewRoutine}>
            {t('builder.newRoutine')}
          </Button>
        </div>
      </header>

      <div className={styles.savedStrip} role="tablist" aria-label={t('today.savedRoutines')}>
        {visibleWorkouts.map((w) => {
          const isCurrent = selectedWorkout?.id === w.id;
          const isToday = data.activeTodayWorkoutId === w.id;
          const stats = getRoutinePlayStats(w.id, data.sessions);
          const mins = getWorkoutExactDurationMin(w);
          return (
            <button
              key={w.id}
              type="button"
              role="tab"
              aria-selected={isCurrent}
              className={`${styles.savedTab} ${isCurrent ? styles.savedTabActive : ''}`}
              onClick={() => {
                setSelectedId(w.id);
                clearIdParamIfPresent();
              }}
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

      <div className={styles.builderLayout}>
        <Card className={styles.canvasCard}>
          {selectedWorkout ? (
            <>
              <div className={styles.canvasHeader}>
                <div className={styles.canvasTopRow}>
                  <div className={styles.titleInputWrap}>
                    <input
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
                        aria-label="Routine actions"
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
                      {activeDrag?.isOverCanvas ? 'add_circle' : 'drag_pan'}
                    </span>
                    <p className={activeDrag?.isOverCanvas ? styles.emptyDropActiveText : undefined}>
                      {activeDrag?.isOverCanvas
                        ? `Drop to add “${activeDrag.payload.label}”`
                        : 'Drag exercises or songs from the Exercise Library on the right, or click + Add.'}
                    </p>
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
                            title="Drag to reorder"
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
                              <Badge tone="accent">{getWidgetBadgeLabel(widget, blk)}</Badge>
                            </div>
                            <div className={`${styles.paletteMeta} mono-tabular`}>
                              {formatWidgetSummary(blk)}
                            </div>
                            <div className={styles.blkQuickRow}>
                              <label className={styles.miniInput}>
                                <span>Min</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={90}
                                  value={blk.durationMin}
                                  onChange={(e) =>
                                    updateBlock({
                                      ...blk,
                                      durationMin: Math.max(1, Number(e.target.value) || 10),
                                    })
                                  }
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
                                        <span>Song</span>
                                        <select
                                          aria-label={`Select song for ${blk.title}`}
                                          value={songSelectValue}
                                          onChange={(e) => {
                                            const rawVal = e.target.value;
                                            if (!rawVal) {
                                              updateBlock({
                                                ...blk,
                                                title: 'Song Practice',
                                                widget: {
                                                  ...songWidget,
                                                  trackJobId: undefined,
                                                  songTitle: undefined,
                                                  artist: undefined,
                                                  sectionQuery: undefined,
                                                  autoLoop: false,
                                                },
                                              });
                                              return;
                                            }
                                            let nextJobId: string | undefined;
                                            let nextTitle = '';
                                            let nextArtist: string | undefined;
                                            let nextLookup = '';
                                            if (rawVal.startsWith('job:')) {
                                              const job = extractedJobs.find((j) => j.id === rawVal.slice(4));
                                              if (!job) return;
                                              const meta = getTrackDisplayMetadata(job);
                                              nextJobId = job.id;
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
                                                songTitle: nextTitle,
                                                artist: nextArtist,
                                                sectionQuery: nextSection,
                                                autoLoop: Boolean(nextSection),
                                                autoCountIn: nextSection ? true : songWidget.autoCountIn,
                                              },
                                            });
                                          }}
                                        >
                                          <option value="">Choose song…</option>
                                          {extractedJobs.length > 0 && (
                                            <optgroup label="Extracted Songs">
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
                                            <optgroup label="Tabs Library">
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
                                        <span>Part</span>
                                        <select
                                          aria-label={`Select song part for ${blk.title}`}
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
                                                autoLoop: Boolean(nextSection),
                                                autoCountIn: nextSection ? true : songWidget.autoCountIn,
                                              },
                                            });
                                          }}
                                        >
                                          <option value="">
                                            {hasSong ? 'Full Song' : 'Select song first…'}
                                          </option>
                                          {tabSections.length > 0 ? (
                                            <optgroup label="Loaded from Song Tab">
                                              {tabSections.map((opt) => (
                                                <option key={opt.value} value={opt.value}>
                                                  {opt.label}
                                                </option>
                                              ))}
                                            </optgroup>
                                          ) : hasSong ? (
                                            <optgroup label="Estimated Song Parts">
                                              {STANDARD_SONG_SECTION_OPTIONS.map((opt) => (
                                                <option key={opt.value} value={opt.value}>
                                                  {opt.label}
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
                                  <input
                                    type="number"
                                    min={30}
                                    max={300}
                                    value={blk.defaultBpm}
                                    onChange={(e) => {
                                      const nextBpm = Math.max(
                                        30,
                                        Math.min(300, Number(e.target.value) || 120),
                                      );
                                      updateBlock({
                                        ...blk,
                                        defaultBpm: nextBpm,
                                        widget:
                                          widget.type === 'gallop'
                                            ? { ...widget, bpm: nextBpm }
                                            : blk.widget,
                                      });
                                    }}
                                  />
                                </label>
                              )}
                            </div>
                          </div>

                          <div className={styles.blkActions}>
                            <button
                              type="button"
                              className={styles.iconAction}
                              disabled={idx === 0}
                              onClick={() => moveBlock(idx, idx - 1)}
                              aria-label={`Move ${blk.title} up`}
                            >
                              <span className="material-symbols-outlined" aria-hidden="true">
                                arrow_upward
                              </span>
                            </button>
                            <button
                              type="button"
                              className={styles.iconAction}
                              disabled={idx === blockCount - 1}
                              onClick={() => moveBlock(idx, idx + 1)}
                              aria-label={`Move ${blk.title} down`}
                            >
                              <span className="material-symbols-outlined" aria-hidden="true">
                                arrow_downward
                              </span>
                            </button>
                            <Button variant="secondary" size="sm" onClick={() => setEditingBlock(blk)}>
                              {t('builder.configure')}
                            </Button>
                            <button
                              type="button"
                              className={styles.iconAction}
                              onClick={() => removeBlock(blk.id)}
                              aria-label={`Remove ${blk.title}`}
                            >
                              <span className="material-symbols-outlined" aria-hidden="true">
                                close
                              </span>
                            </button>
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
        </Card>

        <MobileDisclosure
          label="Add Exercises & Songs"
          summaryHint="Library"
          icon="add_circle"
        >
          <ExerciseLibraryPalette
            extractedSongs={extractedJobs}
            isLoadingSongs={isLoadingSongs}
            onAddPreset={(preset) => handleAddPreset(preset)}
            onAddSongWidget={(widget, title, durationMin) =>
              handleAddSongWidget(widget, title, durationMin)
            }
            onStartDrag={startPointerDrag}
          />
        </MobileDisclosure>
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
          Remove <strong>{selectedWorkout?.name}</strong> and its {blockCount} exercise blocks? Past session
          statistics will remain in Statistics.
        </p>
      </ModalDialog>
    </div>
  );
}
