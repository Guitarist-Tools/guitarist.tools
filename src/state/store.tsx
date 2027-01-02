import { normalizeStudies, migrateStudies, type StudyLibrary } from '../domain/studies';
import { refreshStudyWorkouts } from '../domain/studyWorkouts';
import { withoutProviderKeys } from '../domain/practiceNormalization';
import { loadWebStudies, saveWebStudies } from './studyLibraryDb';
import { organizeExercises, type OrganizationChange } from '../domain/exerciseOrganization';
import { applyExerciseNote, sanitizeExerciseNoteInput } from '../domain/exerciseNotes';
import type { PracticeRoadmap, SongSectionPlan } from '../domain/roadmap';
import type { ExerciseDefinition } from '../domain/exerciseLibrary';
import type { ChordSequence } from '../domain/chordSequence';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type {
  BpmLogEntry,
  MetronomeSound,
  PracticeData,
  RoutineLength,
  SessionRecord,
  SongProgressState,
  StageBlockOverride,
  Subdivision,
  Workout,
} from '../domain/types';
import type { UploadedTabSong } from '../domain/tabModel';
import { applyTabPractice, mergeTabPractice, type TabPracticeSettings } from '../domain/tabPractice';
import {
  normalizeAccidentalStyle,
  normalizeChordChartView,
  normalizeExercisePreferences,
  normalizeSubdivision,
  syncStudioSubdivision,
  type ExercisePreferences,
} from '../domain/exercisePrefs';
import {
  clonePedalboardConfig,
  type PedalboardConfig,
  type SavedRigPreset,
} from '../domain/pedalboard';
import {
  upsertPracticeActivityList,
  type PracticeActivityEntry,
} from '../domain/practiceActivity';
import {
  EMPTY_SONG_PRACTICE_MAP,
  normalizeSongPracticeMap,
  type SongPracticeMap,
} from '../tracks/songMarkersMath';
import { sanitizeSpeedRampConfig, SONG_SPEED_RAMP_BOUNDS } from '../domain/speedRamp';
import {
  clampSongPitchSemitones,
  clampSongPlaybackRate,
  normalizeTrackStudioPreferences,
  type TrackStudioPreferences,
} from '../domain/trackStudioPrefs';
import type { HandSpanCalibration } from '../domain/handSpan';
import { normalizeGuitarTuning, type GuitarTuningConfig } from '../domain/tuning';
import { applySavedTunings, mergePendingSavedTunings, type SavedTuning } from '../domain/savedTunings';
import {
  DEFAULT_WORKSPACE_MODE,
  normalizeWorkspaceMode,
} from '../domain/modes/specs';
import type {
  FretCountOption,
  InstrumentFamily,
  PracticeProfileId,
} from '../domain/modes/types';
import {
  applyFretCountOverride,
  applyHandSpan,
  applyPracticeProfile,
  scrubDeletedRigFromParked,
  switchInstrumentWorkspace,
} from '../domain/modes/workspace';
import { normalizeLocale, type LocaleCode } from '../i18n/catalog';
import { isJamModelId, type JamModelId } from '../audio/localModelsApi';
import { MASTERY_STAGES } from '../data/stages';
import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { readDesktopDocument, writeDesktopDocument } from './desktopStorage';
import {
  registerPracticeAutosaveCanceller,
  registerPracticeDiskFlusher,
} from './practiceFlush';
import { SYNC_RELOAD_EVENT, subscribeSyncDataUpdated } from '../sync/syncEvents';
import {
  applyExerciseRevision,
  applyExerciseVisibility,
  createInitialPracticeData,
  loadPracticeData,
  MAX_LOG_HISTORY,
  mergePracticeExercises,
  mergePracticeStudies,
  readPracticeSnapshot,
  removeCustomWorkout,
  serializePracticeMetadata,
  normalizePracticeData,
  savePracticeData,
} from './storage';
import {
  createExerciseNotesStore,
  ExerciseNotesStoreContext,
  PracticeActionsContext,
  PracticeContext,
  PracticeInstrumentContext,
  SavedTuningsContext,
  TabPlaybackCursorContext,
  type ExerciseNotesStore,
  type ExercisePrefsSection,
  type PracticeActionsValue,
  type PracticeContextValue,
  type TrackMixPresetPatch,
} from './practiceContext';

// eslint-disable-next-line react-refresh/only-export-components
export { useExerciseNote, useExerciseNotesSnapshot, useHasExerciseNote, usePractice, usePracticeActions } from './practiceContext';

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

type InstrumentEdit = (state: PracticeData) => PracticeData;

export function PracticeProvider({ children }: { children: ReactNode }) {
  const [rawData, setData] = useState<PracticeData>(createInitialPracticeData);
  const [notesStore] = useState<ExerciseNotesStore>(() =>
    createExerciseNotesStore(rawData.exerciseNotes ?? []),
  );
  const [webAutosavePaused, setWebAutosavePaused] = useState(false);
  const [desktopReady, setDesktopReady] = useState(false);
  const persistedStudies = useRef<StudyLibrary>([]);
  const replaceWebStudies = useRef(false);
  const forceWriteStudiesRef = useRef(false);
  const diskReadable = useRef(false);

  // Guard trackStudio & exercisePrefs across live HMR or partial snapshots
  const data = useMemo(() => {
    const chords = rawData.exercisePrefs?.chords;
    const needsTrackStudioNorm =
      !rawData.trackStudio ||
      !Number.isFinite(rawData.trackStudio.syncedTabZoom) ||
      !rawData.trackStudio.fixedMetronomeByJobId ||
      !rawData.trackStudio.syncedTabOffsetByJobId ||
      !rawData.trackStudio.syncedTabPins ||
      !rawData.trackStudio.syncedTabKeyByJobId ||
      !rawData.trackStudio.syncedTabScoreViewByJobId ||
      !rawData.trackStudio.songPracticeByJobId ||
      !rawData.trackStudio.defaultSeparationMode ||
      !rawData.trackStudio.songSpeedRamp;
    const needsExerciseNorm =
      !Array.isArray(rawData.exerciseLibrary) ||
      !Array.isArray(rawData.exerciseVisibility) ||
      !Array.isArray(rawData.exerciseOrganization) ||
      !Array.isArray(rawData.exerciseNotes) ||
      !rawData.exercisePrefs ||
      !rawData.exercisePrefs.exercisesNav ||
      !rawData.exercisePrefs.gallop ||
      !rawData.exercisePrefs.gallop.speedRamp ||
      !rawData.exercisePrefs.callResponse ||
      !rawData.exercisePrefs.openChords ||
      !rawData.exercisePrefs.barreChords ||
      !rawData.exercisePrefs.strumming ||
      !rawData.exercisePrefs.strumming.practiceMode ||
      !rawData.exercisePrefs.bending ||
      !rawData.exercisePrefs.bending.curveShape ||
      typeof chords?.showFourNoteSources !== 'boolean' ||
      normalizeAccidentalStyle(chords.accidentalStyle) !== chords.accidentalStyle ||
      normalizeChordChartView(chords.chartView) !== chords.chartView ||
      !rawData.exercisePrefs.scaleExplorer ||
      !rawData.exercisePrefs.bassPatterns ||
      !Array.isArray(rawData.exercisePrefs.tools?.visiblePanels) ||
      !rawData.exercisePrefs.tools?.metronomePattern ||
      !rawData.exercisePrefs.tabPlayer ||
      typeof rawData.exercisePrefs.tabPlayer.countInOnLoopDefault !== 'boolean' ||
      (rawData.exercisePrefs.tabPlayer.playbackCursor !== 'note' &&
        rawData.exercisePrefs.tabPlayer.playbackCursor !== 'bar') ||
      !rawData.exercisePrefs.tabPlayer.speedRamp ||
      !rawData.workspaceMode ||
      !rawData.lastSubdivisionByExercise ||
      !(
        rawData.metronomeSubdivision === 1 ||
        rawData.metronomeSubdivision === 2 ||
        rawData.metronomeSubdivision === 3 ||
        rawData.metronomeSubdivision === 4
      );
    if (!needsTrackStudioNorm && !needsExerciseNorm) return rawData;
    return {
      ...rawData,
      exerciseLibrary: rawData.exerciseLibrary ?? [],
      exerciseVisibility: rawData.exerciseVisibility ?? [],
      exerciseOrganization: rawData.exerciseOrganization ?? [],
      exerciseNotes: rawData.exerciseNotes ?? [],
      workspaceMode: normalizeWorkspaceMode(rawData.workspaceMode, DEFAULT_WORKSPACE_MODE),
      metronomeSubdivision: normalizeSubdivision(rawData.metronomeSubdivision, 1),
      lastSubdivisionByExercise: rawData.lastSubdivisionByExercise ?? {},
      trackStudio: normalizeTrackStudioPreferences(rawData.trackStudio),
      exercisePrefs: normalizeExercisePreferences(rawData.exercisePrefs, rawData.metronomeSubdivision),
    };
  }, [rawData]);

  const rawDataRef = useRef(rawData);
  const latestDataRef = useRef(data);
  const lastSyncedDataRef = useRef(data);
  const lastRawNotesRef = useRef(data.exerciseNotes);
  const desktopReadyRef = useRef(desktopReady);
  const webAutosavePausedRef = useRef(webAutosavePaused);
  const resetGenerationRef = useRef(0);
  const autosaveTimerRef = useRef<number | null>(null);
  const autosaveIdleRef = useRef<number | null>(null);
  const suppressNextDiskWriteRef = useRef(false);
  const flushImmediatelyRef = useRef(false);
  const pendingInstrumentEdits = useRef(new Set<InstrumentEdit[]>());
  useLayoutEffect(() => {
    rawDataRef.current = rawData;
    desktopReadyRef.current = desktopReady;
    webAutosavePausedRef.current = webAutosavePaused;
    if (data !== lastSyncedDataRef.current) {
      lastSyncedDataRef.current = data;
      if (data.exerciseNotes !== lastRawNotesRef.current) {
        lastRawNotesRef.current = data.exerciseNotes;
        notesStore.setSnapshot(data.exerciseNotes);
        latestDataRef.current = data;
      } else {
        const currentNotes = notesStore.getSnapshot();
        latestDataRef.current =
          data.exerciseNotes === currentNotes ? data : { ...data, exerciseNotes: currentNotes };
      }
    }
  }, [rawData, data, desktopReady, webAutosavePaused, notesStore]);

  const cancelScheduledAutosave = useCallback(() => {
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    if (autosaveIdleRef.current !== null) {
      if (typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(autosaveIdleRef.current);
      } else {
        window.clearTimeout(autosaveIdleRef.current);
      }
      autosaveIdleRef.current = null;
    }
  }, []);

  // Serialize confirmed saves, autosaves and sync reloads. A timer queued before
  // an MCP save must never write its older snapshot after that save completes.
  const diskQueue = useRef(Promise.resolve());
  const onDisk = useCallback(<T,>(operation: () => Promise<T>) => {
    const task = diskQueue.current.then(operation);
    diskQueue.current = task.then(() => {}, () => {});
    return task;
  }, []);

  // On Desktop, hydrate from portable practice.json first, then reconcile shared user presets
  // from `%LOCALAPPDATA%/guitarist-tools/presets/` so disk presets are never overwritten by
  // practice.json hydration and presets deleted in standalone `rig` do not linger as ghosts.
  useEffect(() => {
    let active = true;
    if (!isTauriRuntime()) {
      void loadWebStudies().then((studies) => {
        if (!active) return;
        persistedStudies.current = studies;
        const snapshot = readPracticeSnapshot(studies);
        setData(snapshot.data);
        webAutosavePausedRef.current = snapshot.unreadable;
        setWebAutosavePaused(snapshot.unreadable);
        setDesktopReady(true);
      });
      return () => { active = false; };
    }
    const hydrateDesktop = async () => {
      try {
        const raw = await readDesktopDocument('practice');
        if (!active) return;
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<PracticeData>;
          const normalized = normalizePracticeData(parsed);
          if (normalized.studies?.length === (parsed.studies?.length ?? 0)) {
            persistedStudies.current = normalized.studies ?? [];
          }
          setData(normalized);
        } else {
          setData(loadPracticeData());
        }
        diskReadable.current = true;
      } catch (err) {
        diskReadable.current = false;
        webAutosavePausedRef.current = true;
        setWebAutosavePaused(true);
        setData(loadPracticeData());
        console.warn('[PracticeProvider] Failed to load practice.json:', err);
      } finally {
        if (active) setDesktopReady(true);
      }

      if (!active) return;
      if (!getRuntimeCapabilities().isMobileNativeApp) {
        try {
          const { listDesktopUserPresets } = await import('../audio/rigPresetsBridge');
          const diskPresets = await listDesktopUserPresets();
          if (!active) return;
          setData((prev) => {
            const normPath = (p?: string | null) =>
              p ? p.replace(/\\/g, '/').toLowerCase() : '';
            const byPath = new Map(diskPresets.map((p) => [normPath(p.externalPresetPath), p]));
            const seenPaths = new Set<string>();
            const merged: SavedRigPreset[] = [];
            const deletedRigIds: string[] = [];
            let changed = false;

            for (const existing of prev.savedRigs) {
              const key = normPath(existing.externalPresetPath);
              if (!key) {
                merged.push(existing);
                continue;
              }
              const fresh = byPath.get(key);
              if (fresh) {
                merged.push({ ...fresh, id: existing.id });
                seenPaths.add(key);
                changed = true;
              } else {
                // Preset was deleted on disk (e.g. from standalone `rig`) — drop ghost entry.
                deletedRigIds.push(existing.id);
                changed = true;
              }
            }

            const added = diskPresets.filter((p) => !seenPaths.has(normPath(p.externalPresetPath)));
            if (added.length === 0 && !changed) return prev;

            const nextSavedRigs = [...added, ...merged];
            const activeInstrument = prev.workspaceMode?.instrument ?? 'guitar';
            const activeStillPresent = nextSavedRigs.some((r) => r.id === prev.activeRigId);
            const fallbackActive = activeStillPresent
              ? null
              : (nextSavedRigs.find(
                  (r) => (r.voicing ?? r.board.voicing ?? 'guitar') === activeInstrument,
                ) ??
                  nextSavedRigs[0] ??
                  null);
            let nextParked = prev.parkedWorkspaces;
            for (const deletedId of deletedRigIds) {
              nextParked = scrubDeletedRigFromParked(nextParked, deletedId, nextSavedRigs);
            }
            return {
              ...prev,
              savedRigs: nextSavedRigs,
              ...(fallbackActive
                ? {
                    activeRigId: fallbackActive.id,
                    pedalboard: clonePedalboardConfig(fallbackActive.board),
                  }
                : {}),
              ...(nextParked !== prev.parkedWorkspaces ? { parkedWorkspaces: nextParked } : {}),
            };
          });
        } catch {
          // Non-fatal: keep hydrated presets if disk preset scan fails
        }
      }

      if (!active) return;
      const rigAssetSync = await import('../sync/rigAssetSync').catch(() => null);
      if (!active || !rigAssetSync) return;
      await rigAssetSync.hydrateDiskRigAssetsToIndexedDb().catch(() => 0);
      if (!getRuntimeCapabilities().isMobileNativeApp) {
        void rigAssetSync.mirrorAllIndexedDbRigAssetsToDisk().catch(() => 0);
      }
    };
    void hydrateDesktop();
    return () => {
      active = false;
    };
  }, []);

  // Live reload after two-way LAN sync merges practice.json on disk.
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let assetReload: Promise<unknown> | undefined;
    const reloadMergedPractice = async () => {
      // Cancel any pending debounced autosave synchronously before awaiting disk I/O so
      // stale pre-sync React state can never overwrite freshly merged `practice.json`.
      cancelScheduledAutosave();
      // Every merge must enqueue a read, even during a previous asset import.
      const edits: InstrumentEdit[] = [];
      pendingInstrumentEdits.current.add(edits);
      try {
        await onDisk(async () => {
          const diskJson = await readDesktopDocument('practice');
          pendingInstrumentEdits.current.delete(edits);
          if (!active || !diskJson) return;
          const parsed = JSON.parse(diskJson) as Partial<PracticeData>;
          const latest = latestDataRef.current;
          const stored = normalizeStudies(parsed.studies);
          const normalized = normalizePracticeData(parsed, undefined, latest.studies);
          diskReadable.current = true;
          webAutosavePausedRef.current = false;
          setWebAutosavePaused(false);
          const withEdits = edits.reduce((state, edit) => edit(state), normalized);
          const withPractice = mergeTabPractice(mergePendingSavedTunings(withEdits, latest), latest.tabPracticeById);
          const merged = refreshStudyWorkouts(migrateStudies(
            mergePracticeExercises(withPractice, latest.exerciseLibrary, latest.exerciseVisibility,
              latest.exerciseOrganization, latest.exerciseNotes),
          ));
          const unchanged = stored.length === merged.studies?.length;
          persistedStudies.current = unchanged ? merged.studies ?? stored : stored;
          savePracticeData(merged);
          suppressNextDiskWriteRef.current = merged === normalized && unchanged;
          flushSync(() => setData(merged));
        });
        assetReload ??= import('../sync/rigAssetSync')
          .then((sync) => sync.hydrateDiskRigAssetsToIndexedDb())
          .finally(() => { assetReload = undefined; });
        await assetReload;
      } catch {
        pendingInstrumentEdits.current.delete(edits);
        // Ignore malformed disk read; keep in-memory state intact.
      }
    };
    const onLocalReload = () => {
      void reloadMergedPractice();
    };
    window.addEventListener(SYNC_RELOAD_EVENT, onLocalReload);
    let unsubEvent: (() => void) | null = null;
    void subscribeSyncDataUpdated(() => {
      void reloadMergedPractice();
    }).then((fn) => {
      if (active) unsubEvent = fn;
      else fn();
    });
    return () => {
      active = false;
      window.removeEventListener(SYNC_RELOAD_EVENT, onLocalReload);
      unsubEvent?.();
    };
  }, [cancelScheduledAutosave, onDisk]);

  const reloadFromDesktopStorage = useCallback(async () => {
    if (!isTauriRuntime()) return;
    cancelScheduledAutosave();
    flushImmediatelyRef.current = false;
    await onDisk(async () => {
      try {
        const raw = await readDesktopDocument('practice');
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<PracticeData>;
          const normalized = normalizePracticeData(parsed);
          persistedStudies.current =
            normalized.studies?.length === (parsed.studies?.length ?? 0)
              ? (normalized.studies ?? [])
              : [];
          diskReadable.current = true;
          forceWriteStudiesRef.current = false;
          webAutosavePausedRef.current = false;
          setWebAutosavePaused(false);
          savePracticeData(normalized);
          suppressNextDiskWriteRef.current = true;
          flushSync(() => setData(normalized));
        } else {
          const fresh: PracticeData = {
            ...createInitialPracticeData(),
            language: latestDataRef.current.language,
          };
          persistedStudies.current = [];
          diskReadable.current = true;
          forceWriteStudiesRef.current = false;
          webAutosavePausedRef.current = false;
          setWebAutosavePaused(false);
          savePracticeData(fresh);
          suppressNextDiskWriteRef.current = true;
          flushSync(() => setData(fresh));
        }
      } catch (err) {
        diskReadable.current = false;
        webAutosavePausedRef.current = true;
        setWebAutosavePaused(true);
        console.warn('[PracticeProvider] Failed to reload practice.json from data dir:', err);
      }
    });
  }, [cancelScheduledAutosave, onDisk]);

  const saveSnapshot = useCallback((): Promise<void> => {
    if (!desktopReadyRef.current || webAutosavePausedRef.current) return Promise.resolve();
    const snapshot = latestDataRef.current;
    const serialized = savePracticeData(snapshot);
    if (!isTauriRuntime()) {
      return onDisk(async () => {
        const startGen = resetGenerationRef.current;
        const latest = latestDataRef.current;
        const previous = persistedStudies.current;
        const studies = latest.studies ?? [];
        const replace = replaceWebStudies.current;
        if (studies === previous && !replace) return;
        await saveWebStudies(studies, previous, replace);
        if (resetGenerationRef.current !== startGen) return;
        replaceWebStudies.current = false;
        persistedStudies.current = studies;
      }).catch((error) => {
        console.warn('[PracticeProvider] Failed to persist studies:', error);
      });
    }
    if (diskReadable.current) {
      return onDisk(async () => {
        if (webAutosavePausedRef.current || !diskReadable.current) return;
        const latest = latestDataRef.current;
        // The desktop storage layer splits the combined payload into two portable files.
        const includeStudies =
          forceWriteStudiesRef.current || latest.studies !== persistedStudies.current;
        const json = includeStudies
          ? JSON.stringify({ ...withoutProviderKeys(latest), studies: latest.studies ?? [] })
          : latest === snapshot
            ? serialized
            : serializePracticeMetadata(latest);
        await writeDesktopDocument('practice', json);
        forceWriteStudiesRef.current = false;
        persistedStudies.current = latest.studies ?? [];
      }).catch((err) => console.warn('[PracticeProvider] Failed to write practice.json:', err));
    }
    return Promise.resolve();
  }, [onDisk]);

  useEffect(() => {
    const unregisterFlusher = registerPracticeDiskFlusher(async () => {
      cancelScheduledAutosave();
      await saveSnapshot();
    });
    const unregisterCanceller = registerPracticeAutosaveCanceller(() => {
      cancelScheduledAutosave();
      flushImmediatelyRef.current = false;
    });
    return () => {
      unregisterFlusher();
      unregisterCanceller();
    };
  }, [cancelScheduledAutosave, saveSnapshot]);

  const scheduleDebouncedAutosave = useCallback(() => {
    if (!desktopReadyRef.current || webAutosavePausedRef.current) return;
    const writeNow = () => {
      autosaveTimerRef.current = null;
      autosaveIdleRef.current = null;
      saveSnapshot();
    };
    cancelScheduledAutosave();
    autosaveTimerRef.current = window.setTimeout(() => {
      autosaveTimerRef.current = null;
      if (typeof window.requestIdleCallback === 'function') {
        autosaveIdleRef.current = window.requestIdleCallback(writeNow, { timeout: 1000 });
      } else {
        autosaveIdleRef.current = window.setTimeout(writeNow, 0);
      }
    }, 250);
  }, [cancelScheduledAutosave, saveSnapshot]);

  useEffect(() => {
    if (!desktopReady) return;
    if (suppressNextDiskWriteRef.current) {
      suppressNextDiskWriteRef.current = false;
      cancelScheduledAutosave();
      return;
    }
    if (flushImmediatelyRef.current) {
      flushImmediatelyRef.current = false;
      cancelScheduledAutosave();
      saveSnapshot();
      return;
    }
    scheduleDebouncedAutosave();
    return cancelScheduledAutosave;
  }, [cancelScheduledAutosave, data, desktopReady, saveSnapshot, scheduleDebouncedAutosave]);

  // Flush the latest snapshot synchronously if the window closes or backgrounds before the debounce fires
  useEffect(() => {
    const flushOnExit = () => {
      cancelScheduledAutosave();
      saveSnapshot();
    };
    const flushOnHide = () => {
      if (
        document.visibilityState === 'hidden' &&
        (autosaveTimerRef.current !== null || autosaveIdleRef.current !== null)
      ) {
        flushOnExit();
      }
    };
    window.addEventListener('pagehide', flushOnExit);
    window.addEventListener('beforeunload', flushOnExit);
    document.addEventListener('visibilitychange', flushOnHide);
    return () => {
      window.removeEventListener('pagehide', flushOnExit);
      window.removeEventListener('beforeunload', flushOnExit);
      document.removeEventListener('visibilitychange', flushOnHide);
    };
  }, [cancelScheduledAutosave, saveSnapshot]);

  // Automatically migrate any legacy practice.json tabSongs into the unified Tabs → Songs folder
  useEffect(() => {
    if (!desktopReady || rawData.tabSongs.length === 0) return;
    let active = true;
    const pendingSongs = rawData.tabSongs;
    void import('./tabLibraryDb')
      .then(({ migrateLegacyTabSongsIntoLibrary }) => migrateLegacyTabSongsIntoLibrary(pendingSongs))
      .then(() => {
        if (!active) return;
        setData((prev) => (prev.tabSongs.length > 0 ? { ...prev, tabSongs: [] } : prev));
      });
    return () => {
      active = false;
    };
  }, [desktopReady, rawData.tabSongs]);

  const setActiveStage = useCallback((stageId: string) => {
    setData((prev) => ({ ...prev, activeStageId: stageId }));
  }, []);

  const graduateStage = useCallback((stageId: string) => {
    setData((prev) => {
      const graduated = prev.graduatedStageIds.includes(stageId)
        ? prev.graduatedStageIds
        : [...prev.graduatedStageIds, stageId];
      const currentIdx = MASTERY_STAGES.findIndex((s) => s.id === stageId);
      const nextStage = MASTERY_STAGES[currentIdx + 1];
      return {
        ...prev,
        graduatedStageIds: graduated,
        activeStageId: nextStage ? nextStage.id : prev.activeStageId,
      };
    });
  }, []);

  const setActiveSong = useCallback((songId: string, part?: 'rhythm' | 'solo') => {
    setData((prev) => ({
      ...prev,
      activeSongId: songId,
      activeSongPart: part ?? prev.activeSongPart,
    }));
  }, []);

  const setRoutineLength = useCallback((routineLength: RoutineLength) => {
    setData((prev) => ({ ...prev, routineLength }));
  }, []);

  const setMetronomeSound = useCallback((metronomeSound: MetronomeSound, metronomeAccentSound?: MetronomeSound) => {
    setData((prev) => ({ ...prev, metronomeSound, metronomeAccentSound }));
  }, []);

  const setMetronomeSubdivision = useCallback((subdivision: Subdivision) => {
    const normalized = normalizeSubdivision(subdivision, 1);
    setData((prev) => {
      if (prev.metronomeSubdivision === normalized) return prev;
      return {
        ...prev,
        metronomeSubdivision: normalized,
        exercisePrefs: syncStudioSubdivision(prev.exercisePrefs, normalized),
        trackStudio: {
          ...prev.trackStudio,
          smartMetronomeSubdivision: normalized,
        },
      };
    });
  }, []);

  const rememberExerciseSubdivision = useCallback((exerciseId: string, subdivision: Subdivision) => {
    const normalized = normalizeSubdivision(subdivision, 1);
    setData((prev) => ({
      ...prev,
      metronomeSubdivision: normalized,
      exercisePrefs: syncStudioSubdivision(prev.exercisePrefs, normalized),
      lastSubdivisionByExercise: {
        ...(prev.lastSubdivisionByExercise ?? {}),
        [exerciseId]: normalized,
      },
    }));
  }, []);

  const updateExercisePrefs = useCallback(
    <K extends ExercisePrefsSection>(section: K, patch: Partial<ExercisePreferences[K]>) => {
      setData((prev) => {
        const current = normalizeExercisePreferences(prev.exercisePrefs, prev.metronomeSubdivision);
        return {
          ...prev,
          exercisePrefs: normalizeExercisePreferences({
            ...current,
            [section]: {
              ...current[section],
              ...patch,
            },
          }),
        };
      });
    },
    [],
  );

  // A write queued behind a sync reload sees the new snapshot. Replay just the
  // actions taken while reading it, keeping neck edits on their original instrument.
  const editInstrument = useCallback((edit: InstrumentEdit, onCurrentInstrument = false) => {
    const family = latestDataRef.current.workspaceMode?.instrument ?? 'guitar';
    for (const edits of pendingInstrumentEdits.current) {
      edits.push(onCurrentInstrument ? state => edit(switchInstrumentWorkspace(state, family)) : edit);
    }
    setData((prev) => {
      const next = edit(prev);
      if (next !== prev) flushImmediatelyRef.current = true;
      return next;
    });
  }, []);

  const setGuitarTuning = useCallback((guitarTuning: GuitarTuningConfig) => {
    editInstrument((prev) => {
      const activeInstrument = prev.workspaceMode?.instrument ?? 'guitar';
      return { ...prev, guitarTuning: normalizeGuitarTuning(guitarTuning, activeInstrument) };
    }, true);
  }, [editInstrument]);

  const setSavedTunings = useCallback((next: readonly SavedTuning[]) => {
    const now = Date.now();
    setData(prev => applySavedTunings(prev, next, now));
  }, []);

  const setWorkspaceInstrument = useCallback((instrument: InstrumentFamily) => {
    editInstrument((prev) => switchInstrumentWorkspace(prev, instrument));
  }, [editInstrument]);

  const setPracticeProfile = useCallback((profile: PracticeProfileId) => {
    editInstrument((prev) => applyPracticeProfile(prev, profile));
  }, [editInstrument]);

  const setFretCountOverride = useCallback((override: FretCountOption | undefined) => {
    editInstrument((prev) => applyFretCountOverride(prev, override), true);
  }, [editInstrument]);

  const setHandSpan = useCallback((handSpan: HandSpanCalibration | undefined) => {
    editInstrument((prev) => applyHandSpan(prev, handSpan), true);
  }, [editInstrument]);

  const setCountInEnabled = useCallback((countInEnabled: boolean) => {
    setData((prev) => {
      if (prev.trackStudio.countInEnabled === countInEnabled) return prev;
      flushImmediatelyRef.current = true;
      return {
        ...prev,
        trackStudio: { ...prev.trackStudio, countInEnabled },
      };
    });
  }, []);

  const updateTrackStudioPrefs = useCallback(
    (patch: Partial<Omit<TrackStudioPreferences, 'trackMixByJobId' | 'songPracticeByJobId'>>) => {
      setData((prev) => ({
        ...prev,
        trackStudio: normalizeTrackStudioPreferences({
          ...prev.trackStudio,
          ...patch,
          songPracticeByJobId: prev.trackStudio.songPracticeByJobId,
          trackMixByJobId: prev.trackStudio.trackMixByJobId,
        }),
      }));
    },
    [],
  );

  const saveSongPracticeMap = useCallback(
    (jobId: string, updater: (prev: SongPracticeMap) => SongPracticeMap) => {
      if (!jobId) return;
      flushImmediatelyRef.current = true;
      setData((prev) => {
        const current = prev.trackStudio.songPracticeByJobId[jobId] ?? EMPTY_SONG_PRACTICE_MAP;
        const nextRaw = updater(current);
        const normalized = normalizeSongPracticeMap(nextRaw);
        const nextMap = { ...prev.trackStudio.songPracticeByJobId };
        if (normalized) {
          nextMap[jobId] = normalized;
        } else {
          delete nextMap[jobId];
        }
        return {
          ...prev,
          trackStudio: {
            ...prev.trackStudio,
            songPracticeByJobId: nextMap,
          },
        };
      });
    },
    [],
  );

  const saveTrackMixPreset = useCallback((jobId: string, patch: TrackMixPresetPatch) => {
    if (!jobId) return;
    setData((prev) => {
      const existing = prev.trackStudio.trackMixByJobId[jobId] ?? {
        masterVolume: 1.0,
        stemVolumes: {},
      };
      const mergedStemVolumes = patch.stemVolumes
        ? { ...existing.stemVolumes, ...patch.stemVolumes }
        : existing.stemVolumes;
      const mergedStemMuted = patch.stemMuted
        ? { ...(existing.stemMuted ?? {}), ...patch.stemMuted }
        : existing.stemMuted;
      const mergedStemSolo = patch.stemSolo
        ? { ...(existing.stemSolo ?? {}), ...patch.stemSolo }
        : existing.stemSolo;
      const resolvedPlaybackRate =
        patch.playbackRate !== undefined
          ? clampSongPlaybackRate(patch.playbackRate)
          : existing.playbackRate;
      const resolvedPitchSemitones =
        patch.pitchSemitones !== undefined
          ? clampSongPitchSemitones(patch.pitchSemitones)
          : existing.pitchSemitones;
      const resolvedAutoBalance =
        patch.autoBalance !== undefined ? patch.autoBalance : existing.autoBalance;
      const resolvedCountInEnabled =
        patch.countInEnabled !== undefined ? patch.countInEnabled : existing.countInEnabled;
      const resolvedSmartMetronomeEnabled =
        patch.smartMetronomeEnabled !== undefined
          ? patch.smartMetronomeEnabled
          : existing.smartMetronomeEnabled;
      const resolvedSmartMetronomeSubdivision =
        patch.smartMetronomeSubdivision !== undefined
          ? patch.smartMetronomeSubdivision
          : existing.smartMetronomeSubdivision;
      const resolvedSmartMetronomeAccentDownbeat =
        patch.smartMetronomeAccentDownbeat !== undefined
          ? patch.smartMetronomeAccentDownbeat
          : existing.smartMetronomeAccentDownbeat;
      const resolvedSongSpeedRamp =
        patch.songSpeedRamp !== undefined
          ? sanitizeSpeedRampConfig(patch.songSpeedRamp, SONG_SPEED_RAMP_BOUNDS)
          : existing.songSpeedRamp;
      const resolvedNotes =
        patch.notes !== undefined
          ? sanitizeExerciseNoteInput(patch.notes) || undefined
          : existing.notes;
      const nextPreset = {
        masterVolume:
          patch.masterVolume !== undefined
            ? Math.max(0, Math.min(1.5, patch.masterVolume))
            : existing.masterVolume,
        ...(resolvedPlaybackRate !== undefined ? { playbackRate: resolvedPlaybackRate } : {}),
        ...(resolvedPitchSemitones !== undefined ? { pitchSemitones: resolvedPitchSemitones } : {}),
        ...(patch.guitarMode ?? existing.guitarMode
          ? { guitarMode: patch.guitarMode ?? existing.guitarMode }
          : {}),
        ...(resolvedAutoBalance !== undefined ? { autoBalance: resolvedAutoBalance } : {}),
        ...(resolvedCountInEnabled !== undefined
          ? { countInEnabled: resolvedCountInEnabled }
          : {}),
        ...(resolvedSmartMetronomeEnabled !== undefined
          ? { smartMetronomeEnabled: resolvedSmartMetronomeEnabled }
          : {}),
        ...(resolvedSmartMetronomeSubdivision !== undefined
          ? { smartMetronomeSubdivision: resolvedSmartMetronomeSubdivision }
          : {}),
        ...(resolvedSmartMetronomeAccentDownbeat !== undefined
          ? { smartMetronomeAccentDownbeat: resolvedSmartMetronomeAccentDownbeat }
          : {}),
        ...(resolvedSongSpeedRamp !== undefined ? { songSpeedRamp: resolvedSongSpeedRamp } : {}),
        ...(resolvedNotes !== undefined ? { notes: resolvedNotes } : {}),
        stemVolumes: mergedStemVolumes,
        ...(mergedStemMuted && Object.keys(mergedStemMuted).length > 0
          ? { stemMuted: mergedStemMuted }
          : {}),
        ...(mergedStemSolo && Object.keys(mergedStemSolo).length > 0
          ? { stemSolo: mergedStemSolo }
          : {}),
        updatedAt: new Date().toISOString(),
      };
      return {
        ...prev,
        trackStudio: {
          ...prev.trackStudio,
          trackMixByJobId: {
            ...prev.trackStudio.trackMixByJobId,
            [jobId]: nextPreset,
          },
        },
      };
    });
  }, []);

  const clearTrackMixPresets = useCallback(() => {
    setData((prev) => ({
      ...prev,
      trackStudio: { ...prev.trackStudio, trackMixByJobId: {} },
    }));
  }, []);

  const setStageBlockOverride = useCallback((exerciseId: string, patch: StageBlockOverride) => {
    setData((prev) => ({
      ...prev,
      stageOverrides: {
        ...prev.stageOverrides,
        [exerciseId]: { ...prev.stageOverrides[exerciseId], ...patch },
      },
    }));
  }, []);

  const rememberExerciseBpm = useCallback((exerciseId: string, bpm: number) => {
    setData((prev) => {
      if (prev.lastBpmByExercise[exerciseId] === bpm) return prev;
      return {
        ...prev,
        lastBpmByExercise: { ...prev.lastBpmByExercise, [exerciseId]: bpm },
      };
    });
  }, []);

  const logBpm = useCallback((exerciseId: string, bpm: number, subdivision: Subdivision, note?: string) => {
    flushImmediatelyRef.current = true;
    const activeInstrument = latestDataRef.current.workspaceMode?.instrument;
    const entry: BpmLogEntry = {
      id: makeId('bpm'),
      exerciseId,
      bpm,
      subdivision,
      dateIso: new Date().toISOString(),
      note: note?.trim() || undefined,
      ...(activeInstrument ? { instrument: activeInstrument } : {}),
    };
    setData((prev) => ({
      ...prev,
      lastBpmByExercise: { ...prev.lastBpmByExercise, [exerciseId]: bpm },
      bpmLogs: [...prev.bpmLogs, entry].slice(-MAX_LOG_HISTORY),
    }));
    return entry;
  }, []);

  const recordSession = useCallback((record: Omit<SessionRecord, 'id' | 'dateIso'>) => {
    flushImmediatelyRef.current = true;
    const activeInstrument = record.instrument ?? latestDataRef.current.workspaceMode?.instrument;
    const entry: SessionRecord = {
      ...record,
      ...(activeInstrument ? { instrument: activeInstrument } : {}),
      id: makeId('sess'),
      dateIso: new Date().toISOString(),
    };
    setData((prev) => ({ ...prev, sessions: [entry, ...prev.sessions].slice(0, MAX_LOG_HISTORY) }));
  }, []);

  const upsertPracticeActivity = useCallback((entry: PracticeActivityEntry) => {
    flushImmediatelyRef.current = true;
    setData((prev) => {
      let nextDeleted = prev.deletedPracticeActivityIds;
      if (nextDeleted && entry.id in nextDeleted) {
        const rest = { ...nextDeleted };
        delete rest[entry.id];
        nextDeleted = Object.keys(rest).length > 0 ? rest : undefined;
      }
      return {
        ...prev,
        practiceActivities: upsertPracticeActivityList(prev.practiceActivities, entry),
        ...(nextDeleted !== prev.deletedPracticeActivityIds
          ? { deletedPracticeActivityIds: nextDeleted }
          : {}),
      };
    });
  }, []);

  const deletePracticeActivity = useCallback((entryId: string) => {
    flushImmediatelyRef.current = true;
    const deletedAtIso = new Date().toISOString();
    setData((prev) => ({
      ...prev,
      practiceActivities: prev.practiceActivities.filter((entry) => entry.id !== entryId),
      deletedPracticeActivityIds: {
        ...(prev.deletedPracticeActivityIds ?? {}),
        [entryId]: deletedAtIso,
      },
    }));
  }, []);

  const discardPracticeActivities = useCallback((entryIds: readonly string[]) => {
    if (entryIds.length === 0) return;
    flushImmediatelyRef.current = true;
    const idSet = new Set(entryIds);
    const deletedAtIso = new Date().toISOString();
    setData((prev) => {
      const nextDeleted: Record<string, string> = { ...(prev.deletedPracticeActivityIds ?? {}) };
      for (const id of idSet) {
        nextDeleted[id] = deletedAtIso;
      }
      return {
        ...prev,
        practiceActivities: prev.practiceActivities.filter((entry) => !idSet.has(entry.id)),
        deletedPracticeActivityIds: nextDeleted,
      };
    });
  }, []);

  const updateSongProgress = useCallback((songId: string, patch: Partial<SongProgressState>) => {
    setData((prev) => {
      const existing = prev.songProgress[songId] ?? { rhythmStatus: 'not-started', soloStatus: 'not-started' };
      return {
        ...prev,
        songProgress: {
          ...prev.songProgress,
          [songId]: { ...existing, ...patch },
        },
      };
    });
  }, []);

  // Confirm the disk write before publishing an external edit. Reapply it
  // against the latest state so unrelated edits made during I/O survive.
  const persistPracticeChange = useCallback((apply: (state: PracticeData) => PracticeData) => onDisk(async () => {
    if (!desktopReadyRef.current || !diskReadable.current) throw new Error('Desktop storage is unavailable.');
    const snapshot = latestDataRef.current;
    const applyChange = (state: PracticeData) => {
      const applied = withoutProviderKeys(apply(state));
      return applied === state ? state : refreshStudyWorkouts(migrateStudies(applied));
    };
    const next = applyChange(snapshot);
    if (next === snapshot) return snapshot;

    const write = async (state: PracticeData) => {
      try {
        const serialized = state.studies === persistedStudies.current
          ? serializePracticeMetadata(state) : JSON.stringify(withoutProviderKeys(state));
        await writeDesktopDocument('practice', serialized);
        persistedStudies.current = state.studies ?? [];
      } catch {
        throw new Error('Failed to save changes to desktop storage.');
      }
    };
    await write(next);
    const latest = latestDataRef.current;
    // A block editor can open during the write without changing practice data.
    let committed: PracticeData;
    try {
      committed = applyChange(latest);
    } catch (conflict) {
      await write(latest).catch((rollbackErr) => {
        console.warn('Failed to roll back desktop practice document after conflict:', rollbackErr);
      });
      throw conflict;
    }
    if (latest !== snapshot && committed !== next) {
      await write(committed);
    }
    if (committed !== rawDataRef.current) {
      suppressNextDiskWriteRef.current = true;
      flushSync(() => setData(committed));
    }
    savePracticeData(committed);
    return committed;
  }), [onDisk]);

  const upsertCustomWorkout = useCallback((workout: Workout) => {
    flushImmediatelyRef.current = true;
    const stamped: Workout = { ...workout, updatedAt: new Date().toISOString() };
    setData((prev) => {
      const exists = prev.customWorkouts.some((w) => w.id === stamped.id);
      const customWorkouts = exists
        ? prev.customWorkouts.map((w) => (w.id === stamped.id ? stamped : w))
        : [stamped, ...prev.customWorkouts];
      let nextDeleted = prev.deletedWorkoutIds;
      if (nextDeleted && stamped.id in nextDeleted) {
        const rest = { ...nextDeleted };
        delete rest[stamped.id];
        nextDeleted = Object.keys(rest).length > 0 ? rest : undefined;
      }
      const next = {
        ...prev,
        customWorkouts,
        ...(nextDeleted !== prev.deletedWorkoutIds ? { deletedWorkoutIds: nextDeleted } : {}),
      };
      // A library revision may have arrived while the Builder dialog was open.
      return stamped.blocks.some(block => block.libraryExerciseId && block.widget?.type === 'study')
        ? refreshStudyWorkouts(next) : next;
    });
  }, []);

  const deleteCustomWorkout = useCallback((workoutId: string) => {
    flushImmediatelyRef.current = true;
    const deletedAtIso = new Date().toISOString();
    setData((prev) => removeCustomWorkout(prev, workoutId, deletedAtIso));
  }, []);

  const toggleRoutinePin = useCallback((workoutId: string) => {
    flushImmediatelyRef.current = true;
    setData((prev) => {
      const pins = prev.pinnedRoutineIds ?? [];
      return {
        ...prev,
        pinnedRoutineIds: pins.includes(workoutId) ? pins.filter(id => id !== workoutId) : [...pins, workoutId],
      };
    });
  }, []);

  const setActiveTodayWorkout = useCallback((workoutId: string | undefined) => {
    flushImmediatelyRef.current = true;
    const updatedAt = new Date().toISOString();
    setData((prev) => ({
      ...prev,
      activeTodayWorkoutId: workoutId,
      activeTodayWorkoutUpdatedAt: updatedAt,
    }));
  }, []);

  const applyVoiceRoutine = useCallback((workout: Workout) => {
    const nowIso = new Date().toISOString();
    const stamped: Workout = {
      ...workout,
      source: workout.source ?? 'voice',
      isPinned: true,
      updatedAt: nowIso,
    };
    setData((prev) => {
      const exists = prev.customWorkouts.some((w) => w.id === stamped.id);
      const customWorkouts = exists
        ? prev.customWorkouts.map((w) => (w.id === stamped.id ? stamped : w))
        : [stamped, ...prev.customWorkouts];
      let nextDeleted = prev.deletedWorkoutIds;
      if (nextDeleted && stamped.id in nextDeleted) {
        const rest = { ...nextDeleted };
        delete rest[stamped.id];
        nextDeleted = Object.keys(rest).length > 0 ? rest : undefined;
      }
      return {
        ...prev,
        customWorkouts,
        activeTodayWorkoutId: stamped.id,
        activeTodayWorkoutUpdatedAt: nowIso,
        ...(nextDeleted !== prev.deletedWorkoutIds ? { deletedWorkoutIds: nextDeleted } : {}),
      };
    });
  }, []);

  const upsertTabSong = useCallback((song: UploadedTabSong) => {
    const stamped: UploadedTabSong = { ...song, updatedAt: new Date().toISOString() };
    setData((prev) => {
      const exists = prev.tabSongs.some((s) => s.id === stamped.id);
      const tabSongs = exists
        ? prev.tabSongs.map((s) => (s.id === stamped.id ? stamped : s))
        : [stamped, ...prev.tabSongs];
      return { ...prev, tabSongs };
    });
  }, []);

  const deleteTabSong = useCallback((songId: string) => {
    setData((prev) => ({
      ...prev,
      tabSongs: prev.tabSongs.filter((s) => s.id !== songId),
    }));
  }, []);

  const setTabPractice = useCallback((tabId: string, settings: TabPracticeSettings | null, deferSave = false) => {
    const now = Date.now();
    setData(prev => {
      const next = applyTabPractice(prev, tabId, settings, now);
      // The LAN host reads from disk. Only a speed drag waits for release or autosave.
      if (!deferSave && next !== prev) flushImmediatelyRef.current = true;
      return next;
    });
  }, []);

  // Only acknowledge an explicit save once its immutable revisions are durable.
  const saveStudies = useCallback(async (
    records: StudyLibrary, organization?: OrganizationChange, expectedHead?: string | null,
  ) => {
    const incoming = normalizeStudies(records);
    if (!desktopReadyRef.current || !incoming.length || incoming.length !== records.length) return false;
    const now = Date.now();
    const apply = (prev: PracticeData) => {
      // A session can outlive a library edit. Check again inside the serialized write.
      if (expectedHead !== undefined && (incoming.length !== 1 ||
        (prev.studies?.find(row => row.id === incoming[0]!.id)?.revision ?? null) !== expectedHead)) {
        throw new Error('Exercise revision changed.');
      }
      const next = mergePracticeStudies(prev, incoming);
      if (organization?.action === 'purge' && next.studies?.find(row => row.id === organization.id)?.value !== null) {
        throw new Error('Study deletion was superseded.');
      }
      return organization ? organizeExercises(next, organization, now) : next;
    };
    try {
      if (isTauriRuntime()) {
        await persistPracticeChange(apply);
      } else {
        if (webAutosavePausedRef.current) return false;
        const startGen = resetGenerationRef.current;
        let saved = false;
        await onDisk(async () => {
          if (resetGenerationRef.current !== startGen || webAutosavePausedRef.current) return;
          const snapshot = latestDataRef.current;
          const next = apply(snapshot);
          const studies = next.studies ?? [];
          await saveWebStudies(studies, persistedStudies.current, replaceWebStudies.current);
          if (resetGenerationRef.current !== startGen) return;
          replaceWebStudies.current = false;
          persistedStudies.current = studies;
          flushImmediatelyRef.current = true;
          flushSync(() =>
            setData((prev) => {
              const currentNotes = notesStore.getSnapshot();
              const base =
                prev.exerciseNotes === currentNotes ? prev : { ...prev, exerciseNotes: currentNotes };
              return base === snapshot ? next : apply(base);
            }),
          );
          saved = true;
        });
        return saved;
      }
      return true;
    } catch (error) {
      console.warn('[PracticeProvider] Failed to save studies:', error);
      return false;
    }
  }, [notesStore, onDisk, persistPracticeChange]);

  const writeExercise = useCallback(
    (id: string, definition: ExerciseDefinition | null) => {
      flushImmediatelyRef.current = true;
      const now = Date.now();
      setData((prev) => {
        const currentNotes = notesStore.getSnapshot();
        const base =
          prev.exerciseNotes === currentNotes ? prev : { ...prev, exerciseNotes: currentNotes };
        const next = applyExerciseRevision(base, id, definition, now);
        return next === base ? prev : next;
      });
    },
    [notesStore],
  );

  const organize = useCallback(
    (change: OrganizationChange) => {
      flushImmediatelyRef.current = true;
      const now = Date.now();
      setData((prev) => {
        const currentNotes = notesStore.getSnapshot();
        const base =
          prev.exerciseNotes === currentNotes ? prev : { ...prev, exerciseNotes: currentNotes };
        const next = organizeExercises(base, change, now);
        return next === base ? prev : next;
      });
    },
    [notesStore],
  );

  const setExerciseNote = useCallback(
    (id: string, text: string) => {
      const now = Date.now();
      const current = latestDataRef.current;
      const next = applyExerciseNote(current, id, text, now);
      if (next === current) return;
      latestDataRef.current = next;
      notesStore.setSnapshot(next.exerciseNotes);
      scheduleDebouncedAutosave();
    },
    [notesStore, scheduleDebouncedAutosave],
  );

  const setExerciseHidden = useCallback((id: string, hidden: boolean) => {
    flushImmediatelyRef.current = true;
    const now = Date.now();
    setData((prev) => applyExerciseVisibility(prev, id, hidden, now));
  }, []);

  const saveExerciseDefinition = useCallback(
    (definition: ExerciseDefinition) => writeExercise(definition.id, definition),
    [writeExercise],
  );

  const removeExerciseDefinition = useCallback((id: string) => writeExercise(id, null), [writeExercise]);

  const saveChordSequence = useCallback((sequence: ChordSequence) => {
    flushImmediatelyRef.current = true;
    const stamped: ChordSequence = { ...sequence, updatedAt: new Date().toISOString() };
    setData((prev) => {
      const exists = prev.chordSequences.some((entry) => entry.id === stamped.id);
      const chordSequences = exists
        ? prev.chordSequences.map((entry) => entry.id === stamped.id ? stamped : entry)
        : [stamped, ...prev.chordSequences];
      return { ...prev, chordSequences };
    });
  }, []);

  const deleteChordSequence = useCallback((sequenceId: string) => {
    setData((prev) => ({
      ...prev,
      chordSequences: prev.chordSequences.filter((entry) => entry.id !== sequenceId),
    }));
  }, []);

  const setPedalboard = useCallback((pedalboard: PedalboardConfig) => {
    setData((prev) => ({ ...prev, pedalboard }));
  }, []);

  const setGlobalRigEnabled = useCallback((enabled: boolean) => {
    setData((prev) => {
      const wasBypassed = prev.globalRigBypassed === true;
      if (prev.globalRigEnabled === enabled && !wasBypassed) return prev;
      flushImmediatelyRef.current = true;
      return { ...prev, globalRigEnabled: enabled, globalRigBypassed: false };
    });
  }, []);

  const setGlobalRigBypassed = useCallback((bypassed: boolean) => {
    setData((prev) => {
      if ((prev.globalRigBypassed === true) === bypassed) return prev;
      flushImmediatelyRef.current = true;
      return { ...prev, globalRigBypassed: bypassed };
    });
  }, []);

  const selectRigPreset = useCallback((rigId: string) => {
    setData((prev) => {
      const target = prev.savedRigs.find((r) => r.id === rigId);
      if (!target) return prev;
      flushImmediatelyRef.current = true;
      return {
        ...prev,
        activeRigId: target.id,
        pedalboard: clonePedalboardConfig(target.board),
      };
    });
  }, []);

  const saveRigPreset = useCallback((rig: SavedRigPreset) => {
    setData((prev) => {
      const existing = prev.savedRigs.find((r) => r.id === rig.id);
      // Never overwrite factory / checked-in presets: fork into a new user preset instead.
      const isOverwritingFactory = Boolean(existing?.isFactory || rig.isFactory);
      const stamped: SavedRigPreset = {
        ...rig,
        id: isOverwritingFactory
          ? `rig-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
          : rig.id,
        isFactory: false,
        board: clonePedalboardConfig(rig.board),
        updatedAt: new Date().toISOString(),
      };
      const exists = !isOverwritingFactory && prev.savedRigs.some((r) => r.id === stamped.id);
      const savedRigs = exists
        ? prev.savedRigs.map((r) => (r.id === stamped.id ? stamped : r))
        : [stamped, ...prev.savedRigs];
      flushImmediatelyRef.current = true;
      return {
        ...prev,
        savedRigs,
        activeRigId: stamped.id,
        pedalboard: clonePedalboardConfig(stamped.board),
      };
    });
  }, []);

  const deleteRigPreset = useCallback((rigId: string) => {
    setData((prev) => {
      const target = prev.savedRigs.find((r) => r.id === rigId);
      // Factory presets are strictly read-only and cannot be deleted.
      if (!target || target.isFactory) return prev;
      const targetVoicing = target.voicing ?? target.board.voicing ?? 'guitar';
      const remaining = prev.savedRigs.filter((r) => r.id !== rigId);
      if (remaining.length === 0) return prev;
      const remainingSameVoicing = remaining.filter(
        (r) => (r.voicing ?? r.board.voicing ?? 'guitar') === targetVoicing,
      );
      const nextTarget =
        prev.activeRigId === rigId
          ? (remainingSameVoicing[0] ?? remaining[0])
          : undefined;
      flushImmediatelyRef.current = true;
      return {
        ...prev,
        savedRigs: remaining,
        activeRigId: nextTarget ? nextTarget.id : prev.activeRigId,
        ...(nextTarget ? { pedalboard: clonePedalboardConfig(nextTarget.board) } : {}),
        parkedWorkspaces: scrubDeletedRigFromParked(prev.parkedWorkspaces, rigId, remaining),
      };
    });
  }, []);

  const setLanguage = useCallback((locale: LocaleCode) => {
    const safe = normalizeLocale(locale);
    setData((prev) => (prev.language === safe ? prev : { ...prev, language: safe }));
  }, []);

  const setCheckForUpdates = useCallback((enabled: boolean) => {
    setData((prev) => (prev.checkForUpdates === enabled ? prev : { ...prev, checkForUpdates: enabled }));
  }, []);

  const setLeftHandedMode = useCallback((enabled: boolean) => {
    editInstrument((prev) => (prev.leftHandedMode === enabled ? prev : { ...prev, leftHandedMode: enabled }));
  }, [editInstrument]);

  const setExperimentalAiJam = useCallback((enabled: boolean) => {
    setData((prev) =>
      prev.experimentalAiJam === enabled ? prev : { ...prev, experimentalAiJam: enabled },
    );
  }, []);

  const setExperimentalAiJamModel = useCallback((model: JamModelId) => {
    if (!isJamModelId(model)) return;
    setData((prev) =>
      prev.experimentalAiJamModel === model ? prev : { ...prev, experimentalAiJamModel: model },
    );
  }, []);

  const replaceAllData = useCallback((next: PracticeData) => {
    const restored = normalizePracticeData(next);
    resetGenerationRef.current += 1;
    diskReadable.current = true;
    forceWriteStudiesRef.current = true;
    suppressNextDiskWriteRef.current = false;
    flushImmediatelyRef.current = true;
    replaceWebStudies.current = true;
    webAutosavePausedRef.current = false;
    setWebAutosavePaused(false);
    setData(restored);
  }, []);

  const resetStatisticsOnly = useCallback(() => {
    setData((prev) => ({
      ...prev,
      sessions: [],
      bpmLogs: [],
      practiceActivities: [],
      lastBpmByExercise: {},
    }));
  }, []);

  const resetAllData = useCallback(() => {
    diskReadable.current = true;
    forceWriteStudiesRef.current = true;
    suppressNextDiskWriteRef.current = false;
    webAutosavePausedRef.current = false;
    setWebAutosavePaused(false);
    resetGenerationRef.current += 1;
    flushImmediatelyRef.current = true;
    replaceWebStudies.current = true;
    setData((prev) => ({
      ...createInitialPracticeData(),
      language: prev.language,
    }));
  }, []);

  const upsertPracticeRoadmap = useCallback(
    (roadmap: PracticeRoadmap) => {
      const nowIso = new Date().toISOString();
      const stamped: PracticeRoadmap = { ...roadmap, updatedAtIso: nowIso };
      setData((prev) => {
        const list = prev.practiceRoadmaps ?? [];
        const idx = list.findIndex((r) => r.id === stamped.id);
        const nextList =
          idx >= 0 ? list.map((r, i) => (i === idx ? stamped : r)) : [stamped, ...list];
        const shouldAutoActivate = idx < 0 && list.length === 0 && !prev.activeRoadmapId;
        return {
          ...prev,
          practiceRoadmaps: nextList,
          activeRoadmapId: shouldAutoActivate ? stamped.id : prev.activeRoadmapId,
          activeRoadmapUpdatedAt: shouldAutoActivate ? nowIso : prev.activeRoadmapUpdatedAt,
        };
      });
    },
    [],
  );

  const deletePracticeRoadmap = useCallback((roadmapId: string) => {
    const nowIso = new Date().toISOString();
    setData((prev) => {
      const nextList = (prev.practiceRoadmaps ?? []).filter((r) => r.id !== roadmapId);
      const nextActive = prev.activeRoadmapId === roadmapId ? undefined : prev.activeRoadmapId;
      return {
        ...prev,
        practiceRoadmaps: nextList.length > 0 ? nextList : undefined,
        activeRoadmapId: nextActive,
        activeRoadmapUpdatedAt: nowIso,
      };
    });
  }, []);

  const setActiveRoadmap = useCallback((roadmapId: string | undefined) => {
    const nowIso = new Date().toISOString();
    setData((prev) => ({
      ...prev,
      activeRoadmapId: roadmapId,
      activeRoadmapUpdatedAt: nowIso,
    }));
  }, []);

  const upsertSongSectionPlan = useCallback((plan: SongSectionPlan) => {
    const nowIso = new Date().toISOString();
    const stamped: SongSectionPlan = { ...plan, updatedAtIso: nowIso };
    setData((prev) => ({
      ...prev,
      songSectionPlans: {
        ...(prev.songSectionPlans ?? {}),
        [stamped.id]: stamped,
      },
    }));
  }, []);

  const deleteSongSectionPlan = useCallback((planId: string) => {
    setData((prev) => {
      const existing = prev.songSectionPlans;
      if (!existing || !Object.hasOwn(existing, planId)) return prev;
      const next = { ...existing };
      delete next[planId];
      return {
        ...prev,
        songSectionPlans: Object.keys(next).length > 0 ? next : undefined,
      };
    });
  }, []);

  const actionsValue = useMemo<PracticeActionsValue>(
    () => ({
      persistPracticeChange,
      setActiveStage,
      graduateStage,
      setActiveSong,
      setRoutineLength,
      setMetronomeSound,
      setMetronomeSubdivision,
      rememberExerciseSubdivision,
      updateExercisePrefs,
      setGuitarTuning,
      setSavedTunings,
      setWorkspaceInstrument,
      setPracticeProfile,
      setFretCountOverride,
      setHandSpan,
      setCountInEnabled,
      updateTrackStudioPrefs,
      saveTrackMixPreset,
      saveSongPracticeMap,
      clearTrackMixPresets,
      setStageBlockOverride,
      rememberExerciseBpm,
      logBpm,
      recordSession,
      upsertPracticeActivity,
      deletePracticeActivity,
      discardPracticeActivities,
      updateSongProgress,
      upsertPracticeRoadmap,
      deletePracticeRoadmap,
      setActiveRoadmap,
      upsertSongSectionPlan,
      deleteSongSectionPlan,
      upsertCustomWorkout,
      deleteCustomWorkout,
      toggleRoutinePin,
      setActiveTodayWorkout,
      applyVoiceRoutine,
      upsertTabSong,
      deleteTabSong,
      setTabPractice,
      saveStudies,
      saveExerciseDefinition,
      removeExerciseDefinition,
      setExerciseNote,
      setExerciseHidden,
      organize,
      saveChordSequence,
      deleteChordSequence,
      setPedalboard,
      selectRigPreset,
      setGlobalRigEnabled,
      setGlobalRigBypassed,
      saveRigPreset,
      deleteRigPreset,
      setLanguage,
      setCheckForUpdates,
      setLeftHandedMode,
      setExperimentalAiJam,
      setExperimentalAiJamModel,
      replaceAllData,
      resetStatisticsOnly,
      resetAllData,
      reloadFromDesktopStorage,
    }),
    [
      persistPracticeChange,
      setActiveStage,
      graduateStage,
      setActiveSong,
      setRoutineLength,
      setMetronomeSound,
      setMetronomeSubdivision,
      rememberExerciseSubdivision,
      updateExercisePrefs,
      setGuitarTuning,
      setSavedTunings,
      setWorkspaceInstrument,
      setPracticeProfile,
      setFretCountOverride,
      setHandSpan,
      setCountInEnabled,
      updateTrackStudioPrefs,
      saveTrackMixPreset,
      saveSongPracticeMap,
      clearTrackMixPresets,
      setStageBlockOverride,
      rememberExerciseBpm,
      logBpm,
      recordSession,
      upsertPracticeActivity,
      deletePracticeActivity,
      discardPracticeActivities,
      updateSongProgress,
      upsertPracticeRoadmap,
      deletePracticeRoadmap,
      setActiveRoadmap,
      upsertSongSectionPlan,
      deleteSongSectionPlan,
      upsertCustomWorkout,
      deleteCustomWorkout,
      toggleRoutinePin,
      setActiveTodayWorkout,
      applyVoiceRoutine,
      upsertTabSong,
      deleteTabSong,
      setTabPractice,
      saveStudies,
      saveExerciseDefinition,
      removeExerciseDefinition,
      setExerciseNote,
      setExerciseHidden,
      organize,
      saveChordSequence,
      deleteChordSequence,
      setPedalboard,
      selectRigPreset,
      setGlobalRigEnabled,
      setGlobalRigBypassed,
      saveRigPreset,
      deleteRigPreset,
      setLanguage,
      setCheckForUpdates,
      setLeftHandedMode,
      setExperimentalAiJam,
      setExperimentalAiJamModel,
      replaceAllData,
      resetStatisticsOnly,
      resetAllData,
      reloadFromDesktopStorage,
    ],
  );

  const activeInstrument: InstrumentFamily = data.workspaceMode?.instrument ?? 'guitar';

  const value = useMemo<PracticeContextValue>(
    () => ({
      data,
      desktopReady,
      webAutosavePaused,
      ...actionsValue,
    }),
    [data, desktopReady, webAutosavePaused, actionsValue],
  );

  if (!desktopReady) return null;
  return (
    <PracticeActionsContext.Provider value={actionsValue}>
      <PracticeInstrumentContext.Provider value={activeInstrument}>
        <ExerciseNotesStoreContext.Provider value={notesStore}>
          <SavedTuningsContext.Provider value={data.savedTunings}>
            <TabPlaybackCursorContext.Provider value={data.exercisePrefs.tabPlayer.playbackCursor}>
              <PracticeContext.Provider value={value}>{children}</PracticeContext.Provider>
            </TabPlaybackCursorContext.Provider>
          </SavedTuningsContext.Provider>
        </ExerciseNotesStoreContext.Provider>
      </PracticeInstrumentContext.Provider>
    </PracticeActionsContext.Provider>
  );
}
