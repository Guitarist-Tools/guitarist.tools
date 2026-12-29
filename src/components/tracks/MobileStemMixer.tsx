import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  clampSongPitchSemitones,
  formatSemitoneShift,
} from '../../domain/trackStudioPrefs';
import { useLiveSongRig } from '../../audio/liveSongRigController';
import { getSharedNativeLiveRig } from '../../audio/nativeLiveRig';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { usePracticeActivityTracker } from '../../hooks/usePracticeActivityTracker';
import { useI18n } from '../../i18n/useI18n';
import {
  listMobileRecordings,
  subscribeMobileRecordingsChanged,
} from '../../recordings/mobileRecordingApi';
import {
  buildRecordingAudioUrl,
  isMobileRecordingEnabled,
} from '../../recordings/mobileRecordingMath';
import { ensureSongRigArmedForRecording } from '../../recordings/songRigGuard';
import type { CaptureMode, RecordingTake, StemMixEntry } from '../../recordings/mobileRecordingTypes';
import { useMobileRecorder } from '../../recordings/useMobileRecorder';
import { useNavigationGuard } from '../../state/navigationGuard';
import { usePractice } from '../../state/store';
import type { TrackMixPresetPatch } from '../../state/practiceContext';
import { findBeatStateAtTime, type ActiveBeatState, type EffectiveBeat } from '../../tracks/beatMapMath';
import { computeMasterWaveformPeaks } from '../../tracks/audioWaveforms';
import {
  decodeDiEnvelopeFromUrl,
  type CapturedDiEnvelope,
} from '../../tracks/diEnvelopeRecorder';
import {
  computeMixPresetTargets,
  detectActiveMixPreset,
  getVisibleMobileStems,
  MOBILE_MIX_PRESETS,
  type MobileMixPresetId,
} from '../../tracks/mobileMixPresets';
import { normalizeTrackLoopRange } from '../../tracks/trackLoopMath';
import { useMobileLoopController } from '../../tracks/useMobileLoopController';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { GuitarMixMode, SmartMetronomeSettings, TrackJobRecord } from '../../tracks/types';
import { buildSeparationToken } from '../../tracks/audioWaveforms';
import { useMultiTrackAudio, type MultiTrackAudioController } from '../../tracks/useMultiTrackAudio';
import { useSongAutoBalance } from '../../tracks/useSongAutoBalance';
import { useTrackBeatMap } from '../../tracks/useTrackBeatMap';
import { useMobileImmersive } from '../layout/mobileImmersiveContext';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import {
  MobileRecordingBanner,
  MobileRecordingDock,
} from '../recordings/MobileRecordingDock';
import { MobileRecordSetupSheet } from '../recordings/MobileRecordSetupSheet';
import { MobileTakesSheet } from '../recordings/MobileTakesSheet';
import { showAppToast } from '../ui/AppToast';
import { LiveRigPicker } from './LiveRigPicker';
import { MobileLoopSheet } from './MobileLoopSheet';
import { MobileMasterFader } from './MobileMasterFader';
import {
  MobileClickSheet,
  MobileMixerOverflowSheet,
  MobileSpeedSheet,
} from './MobileStemMixerSheets';
import { MobileVerticalFader } from './MobileVerticalFader';
import { MobileWaveformBar } from './MobileWaveformBar';
import { MetronomeIcon } from '../metronome/MetronomeControls';
import styles from './MobileStemMixer.module.css';

interface MobileStemMixerProps {
  readonly apiBaseUrl: string;
  readonly job: TrackJobRecord;
  readonly onBackToLibrary: () => void;
  readonly onOpenRecordings?: (songId: string, songTitle: string) => void;
  readonly onRequestDelete?: (job: TrackJobRecord) => void;
}

function playbackBpm(beat: ActiveBeatState | null, median: number | null | undefined, rate: number) {
  const bpm = beat?.localBpm ?? median;
  return bpm ? bpm * rate : undefined;
}

/** Keep live meter changes local to the subtitle, away from the stem faders. */
function MobileSongSubtitle({
  audio,
  beats,
  job,
  artist,
  rigName,
}: {
  readonly audio: MultiTrackAudioController;
  readonly beats: readonly EffectiveBeat[];
  readonly job: TrackJobRecord;
  readonly artist?: string | null;
  readonly rigName?: string;
}) {
  const { t } = useI18n();
  const readBeat = () => findBeatStateAtTime(beats, audio.getCurrentTime());
  const active = useSyncExternalStore(audio.subscribeTime, readBeat, readBeat);
  const bpm = playbackBpm(active, job.median_bpm, audio.playbackRate);
  const meter = active?.beatsPerBar ?? job.dominant_beats_per_bar;
  const unit = active?.beatUnit ?? job.dominant_beat_unit ?? 4;
  const pitchLabel =
    audio.pitchSemitones !== 0
      ? formatSemitoneShift(audio.pitchSemitones, t('songs.pitchUnit'))
      : null;
  const label = [
    artist,
    bpm ? t('songs.bpmValue', { bpm: Math.round(bpm) }) : null,
    pitchLabel,
    !active?.unmeasured && meter ? `${meter}/${unit}` : null,
    rigName,
  ].filter(Boolean).join(' · ');
  return label ? <span className={styles.songSub}>{label}</span> : null;
}

const DEFAULT_STEM_STATE = { volume: 1, isMuted: false, isSolo: false } as const;
const MIX_SAVE_DEBOUNCE_MS = 220;
const MOBILE_MIXER_RECORDING_GUARD_OWNER = 'stem-mixer-recording';

const TakeAnalysisPanel = lazyWithRetry(
  () => import('./TakeAnalysisPanel').then((m) => ({ default: m.TakeAnalysisPanel })),
  'take-analysis-panel',
);

/**
 * Full-bleed, Moises-inspired mobile stem player & practice mixer.
 * Adapts seamlessly between iPhone portrait (`393×852`) and landscape (`852×393`)
 * with zero-lag vertical faders, draggable A-B waveform handles, and bottom-sheet tools.
 */
export function MobileStemMixer({
  apiBaseUrl,
  job,
  onBackToLibrary,
  onOpenRecordings,
  onRequestDelete,
}: MobileStemMixerProps) {
  useMobileImmersive(true);
  const { t } = useI18n();
  const { setGuard, guardAction } = useNavigationGuard();

  const { data: practiceData, saveTrackMixPreset, setCountInEnabled } = usePractice();
  const savedMixPreset = practiceData.trackStudio.trackMixByJobId[job.id];
  const liveRig = useLiveSongRig(practiceData.savedRigs);
  const mobileRecordingEnabled = isMobileRecordingEnabled(getRuntimeCapabilities(), true);
  const displayMeta = useMemo(() => getTrackDisplayMetadata(job), [job]);
  const beatMapState = useTrackBeatMap(apiBaseUrl, job.id, job.beat_map_status);

  const [songTakes, setSongTakes] = useState<RecordingTake[]>([]);
  const [captureMode, setCaptureMode] = useState<CaptureMode>('rig_mix');
  const [guitarGainDb, setGuitarGainDb] = useState(0);
  const [recCountInBars, setRecCountInBars] = useState(1);
  const [fadersLocked, setFadersLocked] = useState(true);
  const [reviewTake, setReviewTake] = useState<RecordingTake | null>(null);
  const [analyzedEnvelope, setAnalyzedEnvelope] = useState<CapturedDiEnvelope | null>(null);
  const [isRecAudioLocked, setIsRecAudioLocked] = useState(false);

  const [autoBalanceEnabled, setAutoBalanceEnabled] = useState(
    () => savedMixPreset?.autoBalance === true,
  );
  const lastNonZeroMasterRef = useRef(
    savedMixPreset?.masterVolume && savedMixPreset.masterVolume > 0.001
      ? savedMixPreset.masterVolume
      : 1.0,
  );

  const pendingMixPatchRef = useRef<TrackMixPresetPatch | null>(null);
  const mixSaveTimerRef = useRef<number | null>(null);

  const flushPendingMixSave = useCallback(() => {
    if (mixSaveTimerRef.current !== null) {
      window.clearTimeout(mixSaveTimerRef.current);
      mixSaveTimerRef.current = null;
    }
    const patch = pendingMixPatchRef.current;
    if (!patch) return;
    pendingMixPatchRef.current = null;
    saveTrackMixPreset(job.id, patch);
  }, [job.id, saveTrackMixPreset]);

  const scheduleMixPresetSave = useCallback(
    (patch: TrackMixPresetPatch, immediate = false) => {
      const prev = pendingMixPatchRef.current ?? {};
      pendingMixPatchRef.current = {
        ...prev,
        ...patch,
        ...(prev.stemVolumes || patch.stemVolumes
          ? { stemVolumes: { ...prev.stemVolumes, ...patch.stemVolumes } }
          : {}),
        ...(prev.stemMuted || patch.stemMuted
          ? { stemMuted: { ...prev.stemMuted, ...patch.stemMuted } }
          : {}),
        ...(prev.stemSolo || patch.stemSolo
          ? { stemSolo: { ...prev.stemSolo, ...patch.stemSolo } }
          : {}),
      };
      if (immediate) {
        flushPendingMixSave();
        return;
      }
      if (mixSaveTimerRef.current !== null) {
        window.clearTimeout(mixSaveTimerRef.current);
      }
      mixSaveTimerRef.current = window.setTimeout(flushPendingMixSave, MIX_SAVE_DEBOUNCE_MS);
    },
    [flushPendingMixSave],
  );

  useEffect(() => () => flushPendingMixSave(), [flushPendingMixSave]);

  const [metronome, setMetronome] = useState<SmartMetronomeSettings>(() => ({
    enabled: false,
    volume: 0.7,
    soundType: practiceData.metronomeSound,
    accentSound: practiceData.metronomeAccentSound,
    subdivision: 1,
    accentDownbeat: true,
  }));
  const [preferredCountInBars, setPreferredCountInBars] = useState<1 | 2>(1);
  const countInBars = practiceData.trackStudio.countInEnabled ? preferredCountInBars : 0;
  const handleChangeCountIn = useCallback(
    (bars: number) => {
      if (bars <= 0) {
        setCountInEnabled?.(false);
        return;
      }
      setPreferredCountInBars(bars >= 2 ? 2 : 1);
      setCountInEnabled?.(true);
    },
    [setCountInEnabled],
  );
  const [activeSheet, setActiveSheet] = useState<
    'speed' | 'click' | 'loop' | 'more' | 'rig' | 'record-setup' | 'take-analysis' | null
  >(null);

  const audioActionsRef = useRef<{
    getCurrentTime: () => number;
    seek: (timeSec: number) => void;
    duration: number;
  }>({
    getCurrentTime: () => 0,
    seek: () => {},
    duration: job.duration_seconds ?? 180,
  });

  const loop = useMobileLoopController({
    getDuration: () => audioActionsRef.current.duration,
    effectiveBeats: beatMapState.effectiveBeats,
    getCurrentTime: () => audioActionsRef.current.getCurrentTime(),
    onSeek: (t) => audioActionsRef.current.seek(t),
  });

  const audio = useMultiTrackAudio(
    apiBaseUrl,
    job.id,
    job.stems,
    beatMapState.effectiveBeats,
    metronome,
    loop.activeLoopRange,
    isRecAudioLocked ? 0 : countInBars,
    job.median_bpm,
    job.dominant_beats_per_bar,
    savedMixPreset,
    buildSeparationToken(job),
  );

  const {
    setMasterVolume: setAudioMasterVolume,
    setVolume: setAudioStemVolume,
    toggleMute: toggleAudioStemMute,
    toggleSolo: toggleAudioStemSolo,
    setPlaybackRate: setAudioPlaybackRate,
    setPitchSemitones: setAudioPitchSemitones,
    setGuitarMode: setAudioGuitarMode,
    getMasterRms,
  } = audio;

  const mixStateRef = useRef(audio.mixState);
  useEffect(() => {
    mixStateRef.current = audio.mixState;
  }, [audio.mixState]);

  const handleAutoAdjustMaster = useCallback(
    (nextVolume: number) => {
      if (nextVolume > 0.001) {
        lastNonZeroMasterRef.current = nextVolume;
      }
      setAudioMasterVolume(nextVolume);
    },
    [setAudioMasterVolume],
  );

  const handleCommitSettledMaster = useCallback(
    (settledVolume: number) => {
      scheduleMixPresetSave({ masterVolume: settledVolume }, true);
    },
    [scheduleMixPresetSave],
  );

  const autoBalance = useSongAutoBalance({
    enabled: autoBalanceEnabled,
    isPlaying: audio.isPlaying,
    masterVolume: audio.masterVolume,
    getMasterRms,
    onAdjustMasterVolume: handleAutoAdjustMaster,
    onCommitSettledMasterVolume: handleCommitSettledMaster,
  });
  const notifyManualMasterChange = autoBalance.notifyManualMasterChange;

  const handleManualMasterVolume = useCallback(
    (nextVolume: number) => {
      notifyManualMasterChange();
      if (nextVolume > 0.001) {
        lastNonZeroMasterRef.current = nextVolume;
      }
      setAudioMasterVolume(nextVolume);
      scheduleMixPresetSave({ masterVolume: nextVolume });
    },
    [notifyManualMasterChange, scheduleMixPresetSave, setAudioMasterVolume],
  );

  const handleToggleMasterMute = useCallback(() => {
    notifyManualMasterChange();
    if (audio.masterVolume > 0.001) {
      lastNonZeroMasterRef.current = audio.masterVolume;
      setAudioMasterVolume(0);
      scheduleMixPresetSave({ masterVolume: 0 }, true);
    } else {
      const restored = lastNonZeroMasterRef.current || 1.0;
      setAudioMasterVolume(restored);
      scheduleMixPresetSave({ masterVolume: restored }, true);
    }
  }, [audio.masterVolume, notifyManualMasterChange, scheduleMixPresetSave, setAudioMasterVolume]);

  const handleToggleAutoBalance = useCallback(() => {
    const next = !autoBalanceEnabled;
    setAutoBalanceEnabled(next);
    if (next && audio.masterVolume <= 0.001) {
      const restored = lastNonZeroMasterRef.current || 1.0;
      setAudioMasterVolume(restored);
      scheduleMixPresetSave({ autoBalance: next, masterVolume: restored }, true);
    } else {
      scheduleMixPresetSave({ autoBalance: next }, true);
    }
  }, [audio.masterVolume, autoBalanceEnabled, scheduleMixPresetSave, setAudioMasterVolume]);

  const handleStemVolumeChange = useCallback(
    (stemId: string, volume: number) => {
      setAudioStemVolume(stemId, volume);
      scheduleMixPresetSave({ stemVolumes: { [stemId]: volume } });
    },
    [scheduleMixPresetSave, setAudioStemVolume],
  );

  const handleToggleStemMute = useCallback(
    (stemId: string) => {
      const cur = mixStateRef.current[stemId] ?? DEFAULT_STEM_STATE;
      const nextMuted = !cur.isMuted;
      mixStateRef.current = { ...mixStateRef.current, [stemId]: { ...cur, isMuted: nextMuted } };
      toggleAudioStemMute(stemId);
      scheduleMixPresetSave({ stemMuted: { [stemId]: nextMuted } });
    },
    [scheduleMixPresetSave, toggleAudioStemMute],
  );

  const handleToggleStemSolo = useCallback(
    (stemId: string) => {
      const cur = mixStateRef.current[stemId] ?? DEFAULT_STEM_STATE;
      const nextSolo = !cur.isSolo;
      mixStateRef.current = { ...mixStateRef.current, [stemId]: { ...cur, isSolo: nextSolo } };
      toggleAudioStemSolo(stemId);
      scheduleMixPresetSave({ stemSolo: { [stemId]: nextSolo } });
    },
    [scheduleMixPresetSave, toggleAudioStemSolo],
  );

  const handleChangePlaybackRate = useCallback(
    (rate: number) => {
      setAudioPlaybackRate(rate);
      scheduleMixPresetSave({ playbackRate: rate });
    },
    [scheduleMixPresetSave, setAudioPlaybackRate],
  );

  const handleChangePitchSemitones = useCallback(
    (semitones: number) => {
      const clamped = clampSongPitchSemitones(semitones);
      setAudioPitchSemitones(clamped);
      scheduleMixPresetSave({ pitchSemitones: clamped }, true);
    },
    [scheduleMixPresetSave, setAudioPitchSemitones],
  );

  const handleToggleGuitarMode = useCallback(() => {
    const next: GuitarMixMode = audio.guitarMode === 'split' ? 'combined' : 'split';
    setAudioGuitarMode(next);
    scheduleMixPresetSave({ guitarMode: next }, true);
  }, [audio.guitarMode, scheduleMixPresetSave, setAudioGuitarMode]);

  const effectiveDuration = Math.max(audio.duration, job.duration_seconds ?? 0) || 180;
  useEffect(() => {
    audioActionsRef.current = {
      getCurrentTime: audio.getCurrentTime,
      seek: audio.seek,
      duration: effectiveDuration,
    };
  }, [audio.getCurrentTime, audio.seek, effectiveDuration]);

  const visibleStems = useMemo(
    () => getVisibleMobileStems(job.stems, audio.hasSplitGuitar, audio.guitarMode),
    [job.stems, audio.hasSplitGuitar, audio.guitarMode],
  );
  const hasAnySolo = useMemo(
    () => visibleStems.some((s) => audio.mixState[s.id]?.isSolo),
    [visibleStems, audio.mixState],
  );
  const activePreset = useMemo(
    () => detectActiveMixPreset(visibleStems, audio.mixState),
    [visibleStems, audio.mixState],
  );
  const masterPeaks = useMemo(
    () =>
      computeMasterWaveformPeaks(
        audio.waveforms,
        job.stems,
        audio.guitarMode,
        audio.hasSplitGuitar,
        audio.mixState,
      ),
    [audio.waveforms, job.stems, audio.guitarMode, audio.hasSplitGuitar, audio.mixState],
  );

  const activitySpec = useMemo(
    () => ({
      source: 'song' as const,
      category: 'songs' as const,
      itemId: `song:${job.id}`,
      title: displayMeta.title,
      subtitle: displayMeta.artist || undefined,
      route: '/track-extraction',
    }),
    [job.id, displayMeta.title, displayMeta.artist],
  );

  usePracticeActivityTracker({
    isActive: audio.isPlaying,
    spec: activitySpec,
    sessionKey: job.id,
    getMetrics: () => ({
      bpm: job.median_bpm ? Math.round(job.median_bpm * audio.playbackRate) : undefined,
      playbackRate: Number(audio.playbackRate.toFixed(2)),
    }),
  });

  const applyPreset = useCallback(
    (presetId: MobileMixPresetId, resetAll = false) => {
      const nextVolumes: Record<string, number> = {};
      const nextMuted: Record<string, boolean> = {};
      const nextSolo: Record<string, boolean> = {};

      if (resetAll) {
        notifyManualMasterChange();
        for (const stem of job.stems) {
          const cur = mixStateRef.current[stem.id] ?? DEFAULT_STEM_STATE;
          if (cur.isSolo) toggleAudioStemSolo(stem.id);
          if (cur.isMuted) toggleAudioStemMute(stem.id);
          setAudioStemVolume(stem.id, 1.0);
          nextVolumes[stem.id] = 1.0;
          nextMuted[stem.id] = false;
          nextSolo[stem.id] = false;
        }
        lastNonZeroMasterRef.current = 1.0;
        setAudioMasterVolume(1.0);
        scheduleMixPresetSave(
          {
            masterVolume: 1.0,
            stemVolumes: nextVolumes,
            stemMuted: nextMuted,
            stemSolo: nextSolo,
          },
          true,
        );
        return;
      }

      const targets = computeMixPresetTargets(presetId, visibleStems);
      for (const target of targets) {
        const cur = mixStateRef.current[target.stemId] ?? DEFAULT_STEM_STATE;
        if (cur.isSolo) toggleAudioStemSolo(target.stemId);
        nextSolo[target.stemId] = false;
        if (cur.isMuted !== target.muted) toggleAudioStemMute(target.stemId);
        nextMuted[target.stemId] = target.muted;
        // Preserve custom non-zero stem balances when toggling quick mix presets;
        // only restore unity if an unmuted stem was sitting at 0.
        if (!target.muted && cur.volume <= 0.01) {
          setAudioStemVolume(target.stemId, target.volume);
          nextVolumes[target.stemId] = target.volume;
        } else {
          nextVolumes[target.stemId] = cur.volume;
        }
      }
      scheduleMixPresetSave(
        {
          stemVolumes: nextVolumes,
          stemMuted: nextMuted,
          stemSolo: nextSolo,
        },
        true,
      );
    },
    [
      job.stems,
      notifyManualMasterChange,
      scheduleMixPresetSave,
      setAudioMasterVolume,
      setAudioStemVolume,
      toggleAudioStemMute,
      toggleAudioStemSolo,
      visibleStems,
    ],
  );

  useEffect(() => {
    if (!mobileRecordingEnabled) return;
    let active = true;
    const refreshTakes = () => {
      void listMobileRecordings()
        .then((list) => {
          if (active) setSongTakes(list.filter((item) => item.songId === job.id));
        })
        .catch(() => {});
    };
    refreshTakes();
    const unsub = subscribeMobileRecordingsChanged(refreshTakes);
    return () => {
      active = false;
      unsub();
    };
  }, [job.id, mobileRecordingEnabled]);

  const audioPlayRef = useRef(audio.play);
  const audioStopRef = useRef(audio.stop);
  const audioSeekRef = useRef(audio.seek);
  const loopAnchorRef = useRef<number>(0);
  useEffect(() => {
    audioPlayRef.current = audio.play;
    audioStopRef.current = audio.stop;
    audioSeekRef.current = audio.seek;
  }, [audio.play, audio.stop, audio.seek]);

  const ensureRigArmedForSong = useCallback(
    () =>
      ensureSongRigArmedForRecording(
        {
          ...liveRig,
          getEngineSnapshot: () => getSharedNativeLiveRig().getSnapshot(),
          onRequireHeadphones: () => setActiveSheet('rig'),
        },
        practiceData.savedRigs,
        practiceData.activeRigId,
      ),
    [liveRig, practiceData.activeRigId, practiceData.savedRigs],
  );

  const recorder = useMobileRecorder({
    ensureRigArmed: ensureRigArmedForSong,
    onRecordingStarted: () => {
      setIsRecAudioLocked(true);
      setFadersLocked(true);
      audioSeekRef.current(loopAnchorRef.current);
      audioPlayRef.current();
    },
    onRecordingStopped: (take) => {
      setIsRecAudioLocked(false);
      audioStopRef.current();
      setReviewTake(take);
      showAppToast({ tone: 'success', message: t('songs.savedToast', { title: take.title }) });
    },
    onRecordingDiscarded: () => {
      setIsRecAudioLocked(false);
      audioStopRef.current();
    },
    onError: (message) => {
      setIsRecAudioLocked(false);
      audioStopRef.current();
      showAppToast({ tone: 'danger', message });
    },
  });

  const {
    isRecording: isRecLive,
    stopRecording: stopRecNow,
    discardRecording: discardMobileRecording,
    getLiveStatus: getRecLiveStatus,
  } = recorder;
  const getRecElapsedSec = useCallback(() => getRecLiveStatus().elapsedSec, [getRecLiveStatus]);
  const handleToggleFadersLocked = useCallback(() => setFadersLocked((prev) => !prev), []);
  const isRecActive = recorder.isRecording || recorder.isCountIn || recorder.phase === 'starting';
  const isRecordingGuardActive = isRecActive || recorder.isStopping;
  useScreenShortcuts('song', audio.togglePlay, !isRecActive && !isRecAudioLocked && !audio.isLoading && !audio.loadError);

  useEffect(() => {
    if (!isRecordingGuardActive) {
      setGuard(null, MOBILE_MIXER_RECORDING_GUARD_OWNER);
      return;
    }
    setGuard(
      {
        isDirty: true,
        title: t('guard.recordingTitle'),
        message: t('guard.recordingMessage'),
        keepLabel: t('guard.keepRecording'),
        discardLabel: t('guard.discardRecording'),
        onSave: null,
        onDiscard: () => {
          setIsRecAudioLocked(false);
          audioStopRef.current(0);
          void discardMobileRecording();
        },
      },
      MOBILE_MIXER_RECORDING_GUARD_OWNER,
    );
    return () => {
      setGuard(null, MOBILE_MIXER_RECORDING_GUARD_OWNER);
    };
  }, [discardMobileRecording, isRecordingGuardActive, setGuard, t]);

  // Auto-stop loop punch-in recording cleanly when playhead reaches loop B end.
  useEffect(() => {
    if (!isRecLive || !loop.loopEnabled || !loop.loopRange) return;
    const endBoundary = loop.loopRange.endTime;
    let triggered = false;
    return audio.subscribeTime((t) => {
      if (!triggered && t >= endBoundary - 0.08) {
        triggered = true;
        void stopRecNow();
      }
    });
  }, [audio, isRecLive, loop.loopEnabled, loop.loopRange, stopRecNow]);

  const handleStartSongRecording = useCallback(() => {
    setIsRecAudioLocked(true);
    const startSec =
      loop.loopEnabled && loop.loopRange ? loop.loopRange.startTime : audio.getCurrentTime();
    const startBeat = findBeatStateAtTime(beatMapState.effectiveBeats, startSec);
    loopAnchorRef.current = startSec;

    const stemMix: StemMixEntry[] = visibleStems.map((stem) => {
      const st = audio.mixState[stem.id] ?? DEFAULT_STEM_STATE;
      const silenced = st.isMuted || (hasAnySolo && !st.isSolo);
      return {
        stemId: stem.id,
        filename: stem.filename,
        effectiveGain: silenced ? 0 : st.volume * audio.masterVolume,
      };
    });

    const activeRigLabel =
      liveRig.activeRig?.name ??
      practiceData.savedRigs.find((r) => r.id === practiceData.activeRigId)?.name ??
      t('songs.liveRigFallback');

    void recorder.startRecording(
      {
        source: 'song_take',
        captureMode,
        songId: job.id,
        songTitle: displayMeta.title,
        songArtist: displayMeta.artist || undefined,
        songStartSec: startSec,
        playbackRate: audio.playbackRate,
        rigName: activeRigLabel,
        bpm: playbackBpm(startBeat, job.median_bpm, audio.playbackRate),
        guitarGainDb,
        backingGainDb: 0,
        stemMix,
      },
      recCountInBars,
      startBeat?.beatsPerBar ?? job.dominant_beats_per_bar ?? 4,
    );
  }, [
    audio,
    beatMapState.effectiveBeats,
    captureMode,
    displayMeta.artist,
    displayMeta.title,
    guitarGainDb,
    hasAnySolo,
    job.dominant_beats_per_bar,
    job.id,
    job.median_bpm,
    liveRig.activeRig?.name,
    loop.loopEnabled,
    loop.loopRange,
    practiceData.activeRigId,
    practiceData.savedRigs,
    recCountInBars,
    recorder,
    t,
    visibleStems,
  ]);

  const handleAnalyzeTake = useCallback(
    async (take: RecordingTake) => {
      setReviewTake(null);
      const trackKind = take.hasDryDi ? 'dry_di' : take.hasWet ? 'wet' : 'mix';
      const audioUrl = buildRecordingAudioUrl(apiBaseUrl, take.id, trackKind);
      if (!audioUrl) {
        showAppToast({ tone: 'danger', message: t('takeAnalysis.importFailed') });
        setActiveSheet('take-analysis');
        return;
      }
      try {
        const envelope = await decodeDiEnvelopeFromUrl(audioUrl, {
          label: take.title,
          songStartSec: take.songStartSec ?? 0,
          playbackRate: take.playbackRate ?? 1.0,
        });
        if (envelope) {
          setAnalyzedEnvelope(envelope);
        } else {
          showAppToast({ tone: 'danger', message: t('takeAnalysis.importFailed') });
        }
      } catch {
        showAppToast({ tone: 'danger', message: t('takeAnalysis.importFailed') });
      }
      setActiveSheet('take-analysis');
    },
    [apiBaseUrl, t],
  );

  const handleOpenTakeAnalysis = useCallback(() => {
    const latestTake = songTakes[0] ?? null;
    if (latestTake && !analyzedEnvelope) {
      void handleAnalyzeTake(latestTake);
      return;
    }
    setActiveSheet('take-analysis');
  }, [analyzedEnvelope, handleAnalyzeTake, songTakes]);

  return (
    <div className={styles.studio}>
      <header className={styles.headerGroup}>
        <div className={styles.topBar}>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label={t('songs.backToSongs')}
            onClick={() => {
              guardAction(() => {
                audio.stop(0);
                onBackToLibrary();
              });
            }}
          >
            <span className="material-symbols-outlined" aria-hidden="true">arrow_back</span>
          </button>

          <div className={styles.titleBlock}>
            <h1 className={styles.songTitle}>{displayMeta.title}</h1>
            <MobileSongSubtitle
              audio={audio}
              beats={beatMapState.effectiveBeats}
              job={job}
              artist={displayMeta.artist}
              rigName={liveRig.activeRig?.name}
            />
          </div>

          <div className={styles.portraitHeaderActions}>
            {mobileRecordingEnabled && songTakes.length > 0 && (
              <button
                type="button"
                className={styles.takesHeaderPill}
                aria-label={t('songs.openSavedTakes', { count: songTakes.length })}
                onClick={() => setReviewTake(songTakes[0] ?? null)}
              >
                <span className="material-symbols-outlined" aria-hidden="true">graphic_eq</span>
                <span className="mono-tabular">{songTakes.length}</span>
              </button>
            )}
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.rigIconBtn} ${liveRig.activeRig ? styles.rigIconBtnActive : ''}`}
              aria-label={
                liveRig.activeRig
                  ? t('songs.playRig', { name: liveRig.activeRig.name })
                  : `${t('tabs.rig')}: ${t('songs.bypass')}`
              }
              aria-haspopup="dialog"
              aria-expanded={activeSheet === 'rig'}
              onClick={() => setActiveSheet('rig')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">speaker</span>
              {liveRig.activeRig && <span className={styles.rigLiveDot} aria-hidden="true" />}
            </button>

            <button
              type="button"
              className={styles.iconBtn}
              aria-label={t('songs.mixOptionsAria')}
              aria-haspopup="dialog"
              aria-expanded={activeSheet === 'more'}
              onClick={() => setActiveSheet('more')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">more_horiz</span>
            </button>
          </div>
        </div>

        {mobileRecordingEnabled && isRecActive ? (
          <MobileRecordingBanner
            isCountIn={recorder.isCountIn}
            countInBeat={recorder.countInBeat}
            getLiveStatus={recorder.getLiveStatus}
            subscribeLiveStatus={recorder.subscribeLiveStatus}
            fadersLocked={fadersLocked}
            onToggleFadersLocked={handleToggleFadersLocked}
            markerCount={recorder.markers.length}
          />
        ) : (
          <div className={styles.presetsBar} role="group" aria-label={t('songs.quickMixPresets')}>
            {MOBILE_MIX_PRESETS.map((preset) => {
              const active = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={active}
                  className={`${styles.presetPill} ${active ? styles.presetPillActive : ''}`}
                  onClick={() => applyPreset(preset.id)}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">{preset.icon}</span>
                  <span>{t(preset.shortLabelKey)}</span>
                </button>
              );
            })}
            {mobileRecordingEnabled && songTakes.length > 0 && (
              <button
                type="button"
                className={`${styles.takesHeaderPill} ${styles.landscapeActionBtn}`}
                aria-label={t('songs.openSavedTakes', { count: songTakes.length })}
                onClick={() => setReviewTake(songTakes[0] ?? null)}
              >
                <span className="material-symbols-outlined" aria-hidden="true">graphic_eq</span>
                <span className="mono-tabular">{songTakes.length}</span>
              </button>
            )}
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.landscapeActionBtn} ${styles.rigIconBtn} ${liveRig.activeRig ? styles.rigIconBtnActive : ''}`}
              aria-label={
                liveRig.activeRig
                  ? t('songs.playRig', { name: liveRig.activeRig.name })
                  : `${t('tabs.rig')}: ${t('songs.bypass')}`
              }
              aria-haspopup="dialog"
              aria-expanded={activeSheet === 'rig'}
              onClick={() => setActiveSheet('rig')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">speaker</span>
              {liveRig.activeRig && <span className={styles.rigLiveDot} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.landscapeActionBtn}`}
              aria-label={t('songs.mixOptionsAria')}
              aria-haspopup="dialog"
              aria-expanded={activeSheet === 'more'}
              onClick={() => setActiveSheet('more')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">more_horiz</span>
            </button>
          </div>
        )}
      </header>

      <section
        className={`${styles.faderRack} ${isRecActive && fadersLocked ? styles.faderRackLocked : ''}`}
        aria-label={t('songs.stemAndMasterFaders')}
      >
        {(audio.loadError || audio.isLoading) && (
          <div
            className={`${styles.audioStatusBanner} ${audio.loadError ? styles.audioStatusError : ''}`}
            role={audio.loadError ? 'alert' : 'status'}
            aria-live="polite"
          >
            {audio.loadError ?? t('songs.decodingStems')}
          </div>
        )}
        <div className={styles.stemScrollArea}>
          <MobileMasterFader
            volume={audio.masterVolume}
            autoBalanceEnabled={autoBalanceEnabled}
            isAutoAdjusting={autoBalance.isAdjusting}
            onVolumeChange={handleManualMasterVolume}
            onToggleMute={handleToggleMasterMute}
            onToggleAutoBalance={handleToggleAutoBalance}
          />
          {visibleStems.map((stem) => {
            const st = audio.mixState[stem.id] ?? DEFAULT_STEM_STATE;
            return (
              <MobileVerticalFader
                key={stem.id}
                stem={stem}
                state={st}
                isSilencedBySolo={hasAnySolo && !st.isSolo}
                onVolumeChange={handleStemVolumeChange}
                onToggleMute={handleToggleStemMute}
                onToggleSolo={handleToggleStemSolo}
              />
            );
          })}
        </div>
      </section>

      <section className={styles.timelineSection} aria-label={t('songs.timelineAndLoop')}>
        <MobileWaveformBar
          peaks={masterPeaks}
          currentTime={audio.currentTime}
          duration={effectiveDuration}
          getCurrentTime={audio.getCurrentTime}
          subscribeTime={audio.subscribeTime}
          loopEnabled={loop.loopEnabled}
          loopRange={loop.loopRange}
          disabled={audio.isLoading && !job.duration_seconds}
          onSeek={audio.seek}
          onChangeLoopRange={loop.updateRange}
        />
        <div className={styles.loopPins}>
          <button
            type="button"
            className={`${styles.loopTuneBtn} ${loop.loopRange && loop.loopEnabled ? styles.pinBtnSet : ''}`}
            aria-label={t('songs.adjustLoop')}
            aria-haspopup="dialog"
            aria-expanded={activeSheet === 'loop'}
            onClick={() => {
              loop.ensureLoopCreated();
              setActiveSheet('loop');
            }}
          >
            <span>{t('songs.abShort')}</span>
            <span className="material-symbols-outlined" aria-hidden="true">tune</span>
          </button>
          {loop.loopRange && (
            <button
              type="button"
              className={styles.pinClearBtn}
              aria-label={t('songs.clearLoop')}
              onClick={loop.clearLoop}
            >
              <span className="material-symbols-outlined" aria-hidden="true">close</span>
            </button>
          )}
        </div>
      </section>

      <footer
        className={`${styles.transportDock} ${isRecActive ? styles.transportDockRecording : ''}`}
      >
        {mobileRecordingEnabled && isRecActive ? (
          <MobileRecordingDock
            getElapsedSec={getRecElapsedSec}
            isStopping={recorder.isStopping}
            onMarkRiff={() => {
              recorder.addRiffMarker();
              showAppToast({
                tone: 'info',
                message: t('songs.markedRiff', { index: recorder.markers.length + 1 }),
              });
            }}
            onDiscard={() => void recorder.discardRecording()}
            onStopAndSave={() =>
              void recorder.stopRecording().then((take) => {
                if (!take) setIsRecAudioLocked(false);
              })
            }
            onRetry={() => void recorder.retryRecording()}
          />
        ) : (
          <>
            <button
              type="button"
              className={`${styles.dockPill} ${styles.speedPitchPill} ${
                audio.playbackRate !== 1 || audio.pitchSemitones !== 0 ? styles.dockPillActive : ''
              }`}
              aria-haspopup="dialog"
              aria-expanded={activeSheet === 'speed'}
              onClick={() => setActiveSheet('speed')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                {audio.pitchSemitones !== 0 && audio.playbackRate === 1 ? 'music_note' : 'speed'}
              </span>
              <span className={styles.speedPitchStack}>
                <span className={`${styles.speedPitchPrimary} mono-tabular`}>
                  {Math.round(audio.playbackRate * 100)}%
                </span>
                <span
                  className={`${styles.speedPitchSub} ${
                    audio.pitchSemitones !== 0 ? styles.speedPitchSubActive : ''
                  } mono-tabular`}
                >
                  {formatSemitoneShift(audio.pitchSemitones, t('songs.pitchUnit'))}
                </span>
              </span>
              <span className="sr-only">{t('songs.speedAndPitchSr')}</span>
            </button>

            <div className={styles.transportCenter}>
              <button
                type="button"
                className={styles.secondaryTransportBtn}
                aria-label={t('songs.rewind5s')}
                onClick={() => audio.seek(Math.max(0, audio.getCurrentTime() - 5))}
              >
                <span className="material-symbols-outlined" aria-hidden="true">replay_5</span>
              </button>

              <button
                type="button"
                className={styles.playBtn}
                aria-label={audio.isPlaying ? t('common.pause') : t('common.play')}
                disabled={audio.isLoading}
                onClick={audio.togglePlay}
              >
                <span
                  className={`material-symbols-outlined ${!audio.isPlaying ? styles.playIconOptical : ''}`}
                  aria-hidden="true"
                >
                  {audio.isPlaying ? 'pause' : 'play_arrow'}
                </span>
              </button>

              {mobileRecordingEnabled && (
                <button
                  type="button"
                  className={styles.recTriggerBtn}
                  aria-label={t('songs.recordTake')}
                  aria-haspopup="dialog"
                  aria-expanded={activeSheet === 'record-setup'}
                  disabled={audio.isLoading}
                  onClick={() => {
                    if (audio.isPlaying) audio.stop();
                    setActiveSheet('record-setup');
                  }}
                >
                  <span className={styles.recTriggerDot} aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                className={`${styles.secondaryTransportBtn} ${loop.loopEnabled ? styles.secondaryTransportActive : ''}`}
                aria-label={t('songs.toggleLoop')}
                aria-pressed={loop.loopEnabled}
                onClick={loop.toggleLoop}
              >
                <span className="material-symbols-outlined" aria-hidden="true">repeat</span>
              </button>
            </div>

            <button
              type="button"
              className={`${styles.dockPill} ${metronome.enabled ? styles.dockPillActive : ''}`}
              aria-haspopup="dialog"
              title={t('tools.metronome')}
              aria-expanded={activeSheet === 'click'}
              onClick={() => setActiveSheet('click')}
            >
              <MetronomeIcon />
              <span className="sr-only">{t('tools.metronome')} </span>
              <span>{t(metronome.enabled ? 'common.on' : 'common.off')}</span>
            </button>
          </>
        )}
      </footer>

      <MobileSpeedSheet
        open={activeSheet === 'speed'}
        playbackRate={audio.playbackRate}
        pitchSemitones={audio.pitchSemitones}
        onChangeRate={handleChangePlaybackRate}
        onChangePitchSemitones={handleChangePitchSemitones}
        onClose={() => setActiveSheet(null)}
      />

      <MobileClickSheet
        open={activeSheet === 'click'}
        subscribeTime={audio.subscribeTime}
        getBpm={() => playbackBpm(
          findBeatStateAtTime(beatMapState.effectiveBeats, audio.getCurrentTime()),
          job.median_bpm,
          audio.playbackRate,
        )}
        hasBeatMap={beatMapState.effectiveBeats.length > 0}
        metronome={metronome}
        countInBars={countInBars}
        onToggleClick={() => setMetronome((prev) => ({ ...prev, enabled: !prev.enabled }))}
        onChangeSound={(soundType, accentSound) => setMetronome(prev => ({ ...prev, soundType, accentSound }))}
        onChangeVolume={(volume) => setMetronome((prev) => ({ ...prev, volume }))}
        onChangeCountIn={handleChangeCountIn}
        onClose={() => setActiveSheet(null)}
      />

      <MobileLoopSheet
        open={activeSheet === 'loop'}
        loopEnabled={loop.loopEnabled}
        loopRange={loop.loopRange}
        barRangeLabel={loop.barLabel}
        onToggleEnabled={() => loop.setLoopEnabled((prev) => !prev)}
        onSetStartNow={loop.setLoopA}
        onSetEndNow={loop.setLoopB}
        onNudgeEdge={loop.nudgeEdge}
        onShiftWindow={loop.shiftWindow}
        onScaleWindow={loop.scaleWindow}
        onJumpToStart={() => {
          if (loop.loopRange) audio.seek(loop.loopRange.startTime);
        }}
        onClearLoop={loop.clearLoop}
        onClose={() => setActiveSheet(null)}
      />

      <MobileMixerOverflowSheet
        open={activeSheet === 'more'}
        hasSplitGuitar={audio.hasSplitGuitar}
        guitarMode={audio.guitarMode}
        pitchSemitones={audio.pitchSemitones}
        activeRigLabel={liveRig.activeRig ? liveRig.activeRig.name : t('songs.bypassLabel')}
        hasActiveRig={Boolean(liveRig.activeRig)}
        autoBalanceEnabled={autoBalanceEnabled}
        isAutoAdjusting={autoBalance.isAdjusting}
        onOpenSpeedPitch={() => setActiveSheet('speed')}
        onOpenTakeAnalysis={handleOpenTakeAnalysis}
        onOpenRigPicker={() => setActiveSheet('rig')}
        onToggleAutoBalance={handleToggleAutoBalance}
        onToggleGuitarMode={handleToggleGuitarMode}
        onResetMix={() => applyPreset('full', true)}
        onRequestDelete={onRequestDelete ? () => onRequestDelete(job) : undefined}
        onClose={() => setActiveSheet(null)}
      />

      {activeSheet === 'take-analysis' && (
        <Suspense fallback={null}>
          <TakeAnalysisPanel
            open
            onClose={() => setActiveSheet(null)}
            songTitle={displayMeta.title}
            capturedEnvelope={analyzedEnvelope}
            effectiveBeats={beatMapState.effectiveBeats}
            onLoopRange={(startSec, endSec, startBar, endBar) => {
              const clamped = normalizeTrackLoopRange(startSec, endSec, effectiveDuration);
              if (clamped) {
                loop.updateRange(clamped);
                audio.seek(clamped.startTime);
              }
              showAppToast({
                tone: 'info',
                message: t('takeAnalysis.loopedToast', {
                  bars: startBar === endBar ? `${startBar}` : `${startBar}-${endBar}`,
                }),
              });
            }}
          />
        </Suspense>
      )}

      <LiveRigPicker open={activeSheet === 'rig'} onClose={() => setActiveSheet(null)} />

      {mobileRecordingEnabled && (
        <>
          <MobileRecordSetupSheet
            open={activeSheet === 'record-setup'}
            onClose={() => setActiveSheet(null)}
            songTitle={displayMeta.title}
            activeRigName={
              liveRig.activeRig?.name ??
              practiceData.savedRigs.find((r) => r.id === practiceData.activeRigId)?.name ??
              null
            }
            isRigLive={liveRig.isLive}
            isNativeRigAvailable={liveRig.isNativeAvailable}
            captureMode={captureMode}
            onChangeCaptureMode={setCaptureMode}
            guitarGainDb={guitarGainDb}
            onChangeGuitarGainDb={setGuitarGainDb}
            countInBars={recCountInBars}
            onChangeCountInBars={setRecCountInBars}
            loopRangeLabel={loop.loopEnabled && loop.loopRange ? (loop.barLabel ?? 'A–B') : null}
            onOpenRigPicker={() => setActiveSheet('rig')}
            onStartRecording={handleStartSongRecording}
          />

          <MobileTakesSheet
            open={Boolean(reviewTake)}
            take={reviewTake}
            takes={songTakes}
            apiBaseUrl={apiBaseUrl}
            onClose={() => setReviewTake(null)}
            onSelectTake={(nextTake) => setReviewTake(nextTake)}
            onAnalyzeTake={(take) => void handleAnalyzeTake(take)}
            onViewAllTakes={
              onOpenRecordings
                ? () => {
                    audio.stop(0);
                    setReviewTake(null);
                    onOpenRecordings(job.id, displayMeta.title);
                  }
                : undefined
            }
            onTakeUpdated={(updated) => {
              setReviewTake((cur) => (cur?.id === updated.id ? updated : cur));
              setSongTakes((prev) =>
                prev.map((item) => (item.id === updated.id ? updated : item)),
              );
            }}
            onTakeDeleted={(deletedId) => {
              setSongTakes((prev) => prev.filter((item) => item.id !== deletedId));
              setReviewTake(null);
            }}
          />
        </>
      )}
    </div>
  );
}
