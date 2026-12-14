import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { blocksAppShortcut } from '../../utils/keyboardShortcuts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  barsToAsciiTab,
  parseAsciiTabToBars,
  recomputeBarsMidiForTuning,
  type TabTrack,
} from '../../domain/tabModel';
import {
  inferTuningInstrument,
  normalizeGuitarTuning,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import { exportTabDocumentToPdf } from '../../domain/pdf/exportTabPdf';
import { tabTrackToPdfDocument } from '../../domain/pdf/types';
import {
  TabMatchSession,
  type NoteMatchStatus,
} from '../../domain/tabMatcher';
import { formatChainSummary } from '../../domain/pedalboard';
import {
  clampSyncedTabZoom,
  DEFAULT_SYNCED_TAB_ZOOM,
  MAX_SYNCED_TAB_ZOOM,
  MIN_SYNCED_TAB_ZOOM,
  SYNCED_TAB_ZOOM_STEP,
} from '../../domain/trackStudioPrefs';
import {
  isPosInLoopRange,
  resolvePlayStartPos,
  resolveSeekWithLoop,
  TabPlaybackEngine,
  type TabLoopRange,
  type TabMetronomeConfig,
  type TabPos,
} from '../../audio/guitarSynth';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { usePractice } from '../../state/store';
import { usePracticeActivityTracker } from '../../hooks/usePracticeActivityTracker';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useStickyStuckState } from '../../utils/useStickyStuckState';
import { Badge, Button, Card, ModalDialog } from '../ui/Primitives';
import { showAppToast } from '../ui/AppToast';
import { RigPresetPicker } from '../rig/RigPresetPicker';
import { BpmInput } from './BpmInput';
import { MetronomePopoverControl } from './MetronomePopoverControl';
import { MobileTabPlayerBar } from './MobileTabPlayerBar';
import { PedalboardModal } from './PedalboardModal';
import { createDefaultTabLoopRange } from './tabLoopKeyboard';
import { TabSheetView } from './TabSheetView';
import { TabTuningControl } from './TabTuningControl';
import { useI18n } from '../../i18n/useI18n';
import styles from './TabPlayer.module.css';

const SPEED_PRESETS = [0.5, 0.75, 0.9, 1.0, 1.15] as const;

interface TabPlayerProps {
  track: TabTrack;
  songTitle?: string;
  songArtist?: string;
  songSubtitle?: string;
  notes?: readonly string[];
  disableActivityTracking?: boolean;
  capo?: number;
  practiceSpeed?: { readonly ratio: number; readonly onChange: (ratio: number) => void };
  onUpdateTrack: (updated: TabTrack) => void;
}

/** Interactive guitar tab player with configurable Pedalboard/Amp rig, bar looping, speed %, and live matching. */
export function TabPlayer({
  track,
  songTitle,
  songArtist,
  songSubtitle,
  notes,
  disableActivityTracking = false,
  capo,
  practiceSpeed,
  onUpdateTrack,
}: TabPlayerProps) {
  const { t } = useI18n();
  useScreenShortcuts('player');
  const { data, setPedalboard, setCountInEnabled, updateTrackStudioPrefs, updateExercisePrefs } = usePractice();
  const tabPrefs = data.exercisePrefs.tabPlayer;
  const safeTabZoom = clampSyncedTabZoom(data.trackStudio.syncedTabZoom);
  const { inputShortLabel } = getRuntimeCapabilities();
  const engineRef = useRef<TabPlaybackEngine | null>(null);
  const stickyHostRef = useRef<HTMLDivElement | null>(null);
  const isPhone = useIsPhone();
  const isControlsStuck = useStickyStuckState(stickyHostRef);

  const [isPlaying, setIsPlaying] = useState(false);
  const [preferredSpeed, setPreferredSpeed] = useState<number>(tabPrefs.speedRatio);
  const speedRatio = practiceSpeed?.ratio ?? preferredSpeed;
  const changeSpeed = (ratio: number) => {
    if (practiceSpeed) {
      practiceSpeed.onChange(ratio);
    } else {
      setPreferredSpeed(ratio);
      updateExercisePrefs('tabPlayer', { speedRatio: ratio });
    }
  };
  const [volume, setVolume] = useState<number>(tabPrefs.playbackVolume);
  const [pedalboardOpen, setPedalboardOpen] = useState(false);
  const [namStatus, setNamStatus] = useState<{ state: 'idle' | 'loading' | 'ready' | 'error'; message?: string }>({
    state: 'idle',
  });

  const [loopEnabled, setLoopEnabled] = useState<boolean>(tabPrefs.loopEnabled);
  const [loopRange, setLoopRange] = useState<TabLoopRange | null>(() =>
    tabPrefs.loopEnabled ? createDefaultTabLoopRange(track.bars, 0) : null,
  );

  // Keep loopRange valid & in-bounds across track switches, bar deletions, and ASCII re-parses
  const effectiveLoopRange = useMemo<TabLoopRange | null>(() => {
    if (!loopEnabled || track.bars.length === 0) return null;
    if (!loopRange) return createDefaultTabLoopRange(track.bars, 0);
    const minBarIdx = track.bars[0]!.index;
    const maxBarIdx = track.bars[track.bars.length - 1]!.index;
    const startBar = Math.max(minBarIdx, Math.min(maxBarIdx, loopRange.startBar));
    const endBar = Math.max(startBar, Math.min(maxBarIdx, loopRange.endBar));
    const startBarObj = track.bars.find((b) => b.index === startBar) ?? track.bars[0]!;
    const endBarObj = track.bars.find((b) => b.index === endBar) ?? track.bars[track.bars.length - 1]!;
    const startMinStep = startBarObj.columns[0]?.stepInBar ?? 0;
    const startMaxStep =
      startBarObj.columns.length > 0
        ? startBarObj.columns[startBarObj.columns.length - 1]!.stepInBar
        : Math.max(0, startBarObj.stepsPerBar - 1);
    const endMinStep = endBarObj.columns[0]?.stepInBar ?? 0;
    const endMaxStep =
      endBarObj.columns.length > 0
        ? endBarObj.columns[endBarObj.columns.length - 1]!.stepInBar
        : Math.max(0, endBarObj.stepsPerBar - 1);
    const startStep = Math.max(startMinStep, Math.min(startMaxStep, loopRange.startStep));
    const endStep =
      startBar === endBar
        ? Math.max(startStep, Math.min(endMaxStep, loopRange.endStep))
        : Math.max(endMinStep, Math.min(endMaxStep, loopRange.endStep));
    return { startBar, startStep, endBar, endStep };
  }, [loopEnabled, loopRange, track.bars]);
  const [metronome, setMetronome] = useState<TabMetronomeConfig>(() => ({
    enabled: tabPrefs.metronomeEnabled,
    beatsPerBar: tabPrefs.metronomeBeatsPerBar,
    countInBeats: data.trackStudio.countInEnabled ? Math.max(1, tabPrefs.metronomeCountInBeats || 4) : 0,
  }));
  const handleMetronomeChange = useCallback(
    (next: TabMetronomeConfig) => {
      setMetronome(next);
      updateExercisePrefs('tabPlayer', {
        metronomeEnabled: next.enabled,
        metronomeBeatsPerBar: next.beatsPerBar,
        metronomeCountInBeats: next.countInBeats,
      });
      const nextCountIn = next.countInBeats > 0;
      if (nextCountIn !== data.trackStudio.countInEnabled) {
        setCountInEnabled(nextCountIn);
      }
    },
    [data.trackStudio.countInEnabled, setCountInEnabled, updateExercisePrefs],
  );
  const [countInStatus, setCountInStatus] = useState<{ beat: number; total: number } | null>(null);

  const cursorPosRef = useRef<TabPos | null>(null);
  const cursorListenersRef = useRef(new Set<(pos: TabPos | null) => void>());
  const [hasActiveCursor, setHasActiveCursor] = useState(false);

  const publishCursor = useCallback((pos: TabPos | null) => {
    cursorPosRef.current = pos;
    cursorListenersRef.current.forEach((fn) => fn(pos));
    const has = pos !== null;
    setHasActiveCursor((prev) => (prev === has ? prev : has));
  }, []);

  const subscribeCursor = useCallback((listener: (pos: TabPos | null) => void) => {
    cursorListenersRef.current.add(listener);
    listener(cursorPosRef.current);
    return () => {
      cursorListenersRef.current.delete(listener);
    };
  }, []);

  // Live guitar play-along matching (Fractal AM4 CoreAudio 32f Dry DI + latency-compensated window)
  const [matchEnabled, setMatchEnabled] = useState(false);
  const [matchMap, setMatchMap] = useState<Record<string, NoteMatchStatus>>({});
  const [loopPass, setLoopPass] = useState(1);

  const matchSessionRef = useRef(new TabMatchSession());
  const recentMidiRef = useRef<{ midi: number; atMs: number } | null>(null);
  const matchEnabledRef = useRef(false);
  useEffect(() => {
    matchEnabledRef.current = matchEnabled;
  }, [matchEnabled]);

  const resetMatchingState = useCallback(() => {
    matchSessionRef.current.reset();
    setMatchMap({});
    setLoopPass(1);
  }, []);

  const pitch = useLivePitch(matchEnabled, {
    onPitchSample: (midiNote, compensatedAtMs) => {
      recentMidiRef.current = { midi: midiNote, atMs: compensatedAtMs };
      const res = matchSessionRef.current.recordPitch(midiNote, compensatedAtMs);
      if (res.changed) {
        setMatchMap(res.visibleMap);
      }
    },
    onPickOnset: (compensatedAtMs) => {
      const recent = recentMidiRef.current;
      const validRecentMidi = recent && compensatedAtMs - recent.atMs < 260 ? recent.midi : null;
      const res = matchSessionRef.current.recordOnset(compensatedAtMs, validRecentMidi);
      if (res.changed) {
        setMatchMap(res.visibleMap);
      }
    },
  });

  // Inline ASCII editor
  const [isEditingAscii, setIsEditingAscii] = useState(false);
  const [asciiDraft, setAsciiDraft] = useState(track.rawAscii);

  useEffect(() => {
    const engine = new TabPlaybackEngine();
    engine.onColumnScheduled = (column, expectedOutputAtMs, iteration) => {
      if (!matchEnabledRef.current || column.notes.length === 0) return;
      matchSessionRef.current.scheduleTarget(column.id, expectedOutputAtMs, column.notes, iteration);
    };
    engine.onCursor = (bar, step, _column, iteration) => {
      publishCursor({ bar, step });
      if (matchEnabledRef.current) {
        const res = matchSessionRef.current.advanceCursor(iteration, performance.now());
        if (res.changed) {
          setMatchMap(res.visibleMap);
          setLoopPass(res.passNumber);
        }
      }
    };
    engine.onCountInBeat = (beat, total) => {
      setCountInStatus(beat !== null ? { beat, total } : null);
    };
    engine.onEnded = () => {
      setIsPlaying(false);
      publishCursor(null);
      setCountInStatus(null);
    };
    engine.onError = (message) => {
      showAppToast({ tone: 'danger', message });
    };
    engine.onNamStatus = (status) => {
      setNamStatus(status);
    };
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [publishCursor]);

  useEffect(() => {
    const resolvedTuning = normalizeGuitarTuning(track.tuning);
    const trackInstrument =
      track.role === 'bass' ? 'bass' : inferTuningInstrument(resolvedTuning);
    engineRef.current?.configure({
      bars: track.bars,
      activeTrackInstrument: trackInstrument,
      capo,
      baseBpm: track.bpm,
      speedRatio,
      pedalboard: data.pedalboard,
      volume,
      metronome,
      metronomeSound: data.metronomeSound,
      loopEnabled,
      loopRange: effectiveLoopRange,
    });
  }, [
    track.bars,
    track.bpm,
    track.role,
    track.tuning,
    capo,
    speedRatio,
    data.pedalboard,
    data.metronomeSound,
    volume,
    metronome,
    loopEnabled,
    effectiveLoopRange,
  ]);

  const togglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (isPlaying) {
      engine.stop();
      setIsPlaying(false);
      setCountInStatus(null);
    } else {
      resetMatchingState();
      const startPos = resolvePlayStartPos(cursorPosRef.current, loopEnabled, effectiveLoopRange);
      publishCursor(startPos);
      engine.setLoop(loopEnabled, effectiveLoopRange);
      engine.start(startPos);
      setIsPlaying(true);
    }
  }, [effectiveLoopRange, isPlaying, loopEnabled, publishCursor, resetMatchingState]);

  const handleStop = useCallback(() => {
    engineRef.current?.stop();
    setIsPlaying(false);
    publishCursor(null);
    setCountInStatus(null);
    resetMatchingState();
  }, [publishCursor, resetMatchingState]);

  const handleToggleLoop = () => {
    if (loopEnabled) {
      setLoopEnabled(false);
      setLoopRange(null);
      updateExercisePrefs('tabPlayer', { loopEnabled: false });
      engineRef.current?.setLoop(false, null);
    } else {
      const nextRange =
        loopRange ?? createDefaultTabLoopRange(track.bars, cursorPosRef.current?.bar ?? 0);
      setLoopEnabled(true);
      setLoopRange(nextRange);
      updateExercisePrefs('tabPlayer', { loopEnabled: true });
      engineRef.current?.setLoop(true, nextRange);
      if (nextRange && !isPlaying) {
        publishCursor({ bar: nextRange.startBar, step: nextRange.startStep });
      }
    }
  };

  const handleLoopRangeChange = useCallback(
    (next: TabLoopRange) => {
      setLoopRange(next);
      resetMatchingState();
      const loopStart: TabPos = { bar: next.startBar, step: next.startStep };
      const engine = engineRef.current;
      const curPos = cursorPosRef.current;
      if (engine) {
        engine.setLoop(true, next);
        if (isPlaying && (!curPos || !isPosInLoopRange(curPos, next))) {
          publishCursor(loopStart);
          engine.start(loopStart);
        }
      }
      if (!isPlaying) {
        publishCursor(loopStart);
      }
    },
    [isPlaying, publishCursor, resetMatchingState],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || blocksAppShortcut(e)) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'BUTTON') return;
      e.preventDefault();
      togglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay]);

  const handleJumpToPos = useCallback(
    (pos: TabPos) => {
      const engine = engineRef.current;
      if (!engine) return;
      const { startPos, nextLoopEnabled, nextLoopRange } = resolveSeekWithLoop(
        pos,
        loopEnabled,
        effectiveLoopRange,
      );
      if (nextLoopEnabled !== loopEnabled) setLoopEnabled(nextLoopEnabled);
      if (nextLoopRange !== effectiveLoopRange) setLoopRange(nextLoopRange);
      resetMatchingState();
      publishCursor(startPos);
      engine.setLoop(nextLoopEnabled, nextLoopRange);
      if (isPlaying) {
        engine.start(startPos);
      }
    },
    [effectiveLoopRange, isPlaying, loopEnabled, publishCursor, resetMatchingState],
  );

  const trackTuning = normalizeGuitarTuning(track.tuning);

  const handleChangeTuning = (nextTuning: GuitarTuningConfig) => {
    const nextBars = recomputeBarsMidiForTuning(track.bars, nextTuning);
    const nextAscii = nextBars.length > 0 ? barsToAsciiTab(nextBars, nextTuning) : track.rawAscii;
    setAsciiDraft(nextAscii);
    onUpdateTrack({
      ...track,
      tuning: nextTuning,
      bars: nextBars,
      rawAscii: nextAscii,
    });
  };

  const handleSaveAscii = () => {
    const bars = parseAsciiTabToBars(asciiDraft, trackTuning);
    onUpdateTrack({
      ...track,
      tuning: trackTuning,
      rawAscii: asciiDraft,
      bars,
    });
    setIsEditingAscii(false);
  };

  const effectiveBpm = Math.round(track.bpm * speedRatio);
  const matchEntries = Object.values(matchMap);
  const hitCount = matchEntries.filter((v) => v === 'hit').length;
  const accuracyPct = matchEntries.length > 0 ? Math.round((hitCount / matchEntries.length) * 100) : 0;

  const tabPlayerSpec = useMemo(
    () =>
      disableActivityTracking
        ? null
        : {
            source: 'tab' as const,
            category: 'tabs' as const,
            itemId: `tab-player:${track.id}`,
            title: songTitle || track.name || 'Tab Practice',
            subtitle: [songArtist, track.name].filter(Boolean).join(' · ') || songSubtitle,
            route: '/tabs',
          },
    [disableActivityTracking, songArtist, songSubtitle, songTitle, track.id, track.name],
  );

  usePracticeActivityTracker({
    isActive: !disableActivityTracking && (isPlaying || matchEnabled),
    spec: tabPlayerSpec,
    sessionKey: tabPlayerSpec?.itemId,
    getMetrics: () => {
      const speedPct = Math.round(speedRatio * 100);
      return {
        bpm: effectiveBpm,
        peakBpm: effectiveBpm,
        targetBpm: track.bpm,
        speedPct,
        accuracyPct: matchEntries.length > 0 ? accuracyPct : undefined,
        hits: matchEntries.length > 0 ? hitCount : undefined,
        misses: matchEntries.length > 0 ? Math.max(0, matchEntries.length - hitCount) : undefined,
        attempts: matchEntries.length > 0 ? matchEntries.length : undefined,
        completedCycles: loopPass > 0 ? loopPass : undefined,
        usedGuitarInput: matchEnabled,
        usedLoop: loopEnabled,
        detail: `${speedPct}% speed (${effectiveBpm} BPM)${matchEnabled ? ' · Match' : ''}`,
      };
    },
  });

  const canStop = isPlaying || hasActiveCursor || countInStatus !== null;

  const secondaryActionButtons = (
    <>
      <button
        type="button"
        className={`${styles.toolBtn} ${matchEnabled ? styles.toolBtnActive : ''}`}
        aria-pressed={matchEnabled}
        onClick={() => {
          primeLivePitchAudioContext();
          setMatchEnabled((v) => !v);
          resetMatchingState();
        }}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          {matchEnabled ? 'mic' : 'mic_off'}
        </span>
        <span>
          {pitch.isConnecting
            ? t('bend.connecting', { input: inputShortLabel })
            : matchEnabled
              ? t('tabPlayer.matchingInput', { input: inputShortLabel })
              : t('tabs.matchGuitar')}
        </span>
      </button>

      {!isPhone && (
        <button
          type="button"
          className={`${styles.toolBtn} ${loopEnabled ? styles.toolBtnActive : ''}`}
          aria-pressed={loopEnabled}
          onClick={handleToggleLoop}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            repeat
          </span>
          <span>{loopEnabled ? t('songs.loopOn') : t('common.loop')}</span>
        </button>
      )}

      <MetronomePopoverControl
        value={metronome}
        countInStatus={countInStatus}
        onChange={handleMetronomeChange}
      />

      <RigPresetPicker
        onOpenEditor={() => setPedalboardOpen(true)}
        editorButtonLabel={t('tabPlayer.editRig')}
        buttonClassName={styles.toolBtn}
      />
    </>
  );

  const matchStatusBadges = matchEnabled ? (
    <>
      {pitch.driverLabel && <Badge tone="neutral">{pitch.driverLabel}</Badge>}
      <Badge
        tone={pitch.noteName ? 'info' : 'neutral'}
        className={`${styles.matchNoteBadge} mono-tabular`}
      >
        {pitch.noteName ? t('tabStrip.noteLabel', { note: pitch.noteName }) : t('common.listening')}
      </Badge>
      <Badge
        tone={accuracyPct >= 80 ? 'success' : 'accent'}
        className={`${styles.matchAccuracyBadge} mono-tabular`}
      >
        {loopEnabled ? t('tabStrip.passLabel', { pass: loopPass }) : ''}
        {accuracyPct}% ({hitCount}/{matchEntries.length})
      </Badge>
    </>
  ) : null;

  const metaControls = (
    <>
      <div className={styles.speedCapsule} role="group" aria-label={t('syncedTab.zoomControlsAria')}>
        <button
          type="button"
          className={styles.speedPill}
          disabled={safeTabZoom <= MIN_SYNCED_TAB_ZOOM + 0.001}
          aria-label={t('syncedTab.zoomOutAria')}
          title={t('tabPlayer.zoomOutSharedTitle')}
          onClick={() =>
            updateTrackStudioPrefs({ syncedTabZoom: clampSyncedTabZoom(safeTabZoom - SYNCED_TAB_ZOOM_STEP) })
          }
        >
          −
        </button>
        <button
          type="button"
          className={`${styles.speedPill} ${styles.zoomReadoutPill} mono-tabular`}
          title={t('syncedTab.zoomResetTitle')}
          onClick={() => updateTrackStudioPrefs({ syncedTabZoom: DEFAULT_SYNCED_TAB_ZOOM })}
        >
          {Math.round(safeTabZoom * 100)}%
        </button>
        <button
          type="button"
          className={styles.speedPill}
          disabled={safeTabZoom >= MAX_SYNCED_TAB_ZOOM - 0.001}
          aria-label={t('syncedTab.zoomInAria')}
          title={t('tabPlayer.zoomInSharedTitle')}
          onClick={() =>
            updateTrackStudioPrefs({ syncedTabZoom: clampSyncedTabZoom(safeTabZoom + SYNCED_TAB_ZOOM_STEP) })
          }
        >
          +
        </button>
      </div>
      <TabTuningControl value={trackTuning} onChange={handleChangeTuning} />
      <button
        type="button"
        className={`${styles.toolBtn} ${styles.toolBtnGhost}`}
        disabled={track.bars.length === 0 && !track.rawAscii.trim()}
        onClick={() =>
          void exportTabDocumentToPdf(
            tabTrackToPdfDocument(track, {
              title: songTitle,
              artist: songArtist,
              subtitle: songSubtitle,
              notes,
              guitarTuning: trackTuning,
            }),
          )
        }
        title={t('tabPlayer.exportPdfTitle')}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          picture_as_pdf
        </span>
        <span>{t('ui.exportPdf')}</span>
      </button>
      <button
        type="button"
        className={`${styles.toolBtn} ${styles.toolBtnGhost} ${isEditingAscii ? styles.toolBtnActive : ''}`}
        onClick={() => {
          setAsciiDraft(track.rawAscii);
          setIsEditingAscii(true);
        }}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          edit_note
        </span>
        <span>{t('tabPlayer.editTabBtn')}</span>
      </button>
    </>
  );

  const settingsGridContent = (
    <div className={styles.settingsGrid}>
      <div className={styles.controlBlock}>
        <div className={styles.blockHead}>
          <span>{t('tabPlayer.tempoAndSpeed')}</span>
          <span className="mono-tabular">
            {Math.round(speedRatio * 100)}% · <strong>{effectiveBpm} BPM</strong>
          </span>
        </div>
        <div className={styles.speedBarRow}>
          <input
            type="range"
            className={styles.slimRange}
            min={0.25}
            max={1.5}
            step={0.05}
            value={speedRatio}
            onChange={(e) => changeSpeed(Number(e.target.value))}
            aria-label={t('tabPlayer.speedPctAria')}
          />
          <div className={styles.speedCapsule} role="group" aria-label={t('transcription.speedPresets')}>
            {SPEED_PRESETS.map((ratio) => (
              <button
                key={ratio}
                type="button"
                className={`${styles.speedPill} ${Math.abs(speedRatio - ratio) < 0.01 ? styles.speedPillActive : ''}`}
                onClick={() => changeSpeed(ratio)}
              >
                {Math.round(ratio * 100)}%
              </button>
            ))}
          </div>
          {practiceSpeed ? (
            <span className={styles.inlineBpm}>
              {t('tabPlayer.sourceBpm', { bpm: track.bpm })}
              {capo ? t('tabPlayer.capoSuffix', { capo }) : ''}
            </span>
          ) : (
            <label className={styles.inlineBpm}>
              <span>BPM</span>
              <BpmInput
                value={track.bpm}
                onChange={(nextBpm) => onUpdateTrack({ ...track, bpm: nextBpm })}
                ariaLabel={t('tabPlayer.trackTempoAria')}
              />
            </label>
          )}
        </div>
      </div>

      <div className={styles.controlBlock}>
        <div className={styles.blockHead}>
          <span>{t('tabPlayer.rigAndVolume')}</span>
          <span className="mono-tabular">{Math.round(volume * 100)}%</span>
        </div>
        <div className={styles.rigRow}>
          <span className={`${styles.rigChainPill} mono-tabular`} title={formatChainSummary(data.pedalboard)}>
            {formatChainSummary(data.pedalboard)}
          </span>
          <input
            type="range"
            className={styles.slimRange}
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => {
              const next = Number(e.target.value);
              setVolume(next);
              updateExercisePrefs('tabPlayer', { playbackVolume: next });
            }}
            aria-label={t('tabPlayer.guitarVolumeAria')}
          />
        </div>
        <p
          className={`${styles.loopHint} ${loopEnabled ? styles.loopHintActive : ''}`}
          title={loopEnabled && effectiveLoopRange ? t('ui.loopLeadIn') : undefined}
        >
          {loopEnabled
            ? effectiveLoopRange
              ? t('ui.loopRange', {
                  from: `${effectiveLoopRange.startBar + 1}.${effectiveLoopRange.startStep + 1}`,
                  to: `${effectiveLoopRange.endBar + 1}.${effectiveLoopRange.endStep + 1}`,
                })
              : t('ui.dragLoop')
            : t('ui.seek')}
        </p>
      </div>
    </div>
  );

  return (
    <div className={styles.player}>
      <div
        ref={stickyHostRef}
        data-tab-player-controls="true"
        className={`${styles.stickyControlsHost} ${isControlsStuck ? styles.stickyControlsHostStuck : ''}`}
      >
        <Card className={`${styles.controlsCard} ${isPhone ? styles.controlsCardMobile : ''}`}>
          {isPhone ? (
            <MobileTabPlayerBar
              isPlaying={isPlaying}
              canPlay={track.bars.length > 0}
              canStop={canStop}
              loopEnabled={loopEnabled}
              speedRatio={speedRatio}
              effectiveBpm={effectiveBpm}
              matchStatusSlot={
                matchStatusBadges ? (
                  <div className={styles.mobileMatchRow} role="status" aria-live="polite">
                    {matchStatusBadges}
                  </div>
                ) : undefined
              }
              onTogglePlay={togglePlay}
              onStop={handleStop}
              onToggleLoop={handleToggleLoop}
            >
              <div className={styles.mobileSecondaryRow}>
                {secondaryActionButtons}
                {metaControls}
              </div>
              {settingsGridContent}
            </MobileTabPlayerBar>
          ) : (
            <>
              <div className={styles.transportRow}>
                <div className={styles.leftTransport}>
                  <button
                    type="button"
                    className={`${styles.toolBtn} ${styles.toolBtnPrimary}`}
                    onClick={togglePlay}
                    disabled={track.bars.length === 0}
                    title={isPlaying ? t('tabStrip.pauseTitle') : t('tabStrip.playTitle')}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      {isPlaying ? 'pause' : 'play_arrow'}
                    </span>
                    <span>{isPlaying ? t('common.pause') : t('common.play')}</span>
                  </button>

                  <button
                    type="button"
                    className={styles.toolBtn}
                    onClick={handleStop}
                    disabled={!canStop}
                    title={t('tabStrip.stopTitle')}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      stop
                    </span>
                    <span>{t('common.stop')}</span>
                  </button>

                  {secondaryActionButtons}
                </div>

                <div className={styles.rightMeta}>
                  {matchStatusBadges}
                  {metaControls}
                </div>
              </div>

              {settingsGridContent}
            </>
          )}
        </Card>
      </div>

      <Card className={styles.scoreCard}>
        <div className={styles.scoreViewport} data-tab-scroll-viewport="true">
          <TabSheetView
            bars={track.bars}
            bpm={effectiveBpm}
            tuning={trackTuning}
            activeCursor={null}
            subscribeCursor={subscribeCursor}
            matchMap={matchMap}
            loopEnabled={loopEnabled}
            loopRange={effectiveLoopRange}
            isPlaying={isPlaying}
            zoom={safeTabZoom}
            autoScrollMode="container-top"
            onLoopRangeChange={handleLoopRangeChange}
            onJumpToPos={handleJumpToPos}
          />
        </div>
      </Card>

      <ModalDialog
        open={isEditingAscii}
        size="xl"
        title={`${t('ui.editTab')} · ${track.name}`}
        onClose={() => setIsEditingAscii(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setIsEditingAscii(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" icon="save" onClick={handleSaveAscii}>
              {t('ui.reparse')}
            </Button>
          </>
        }
      >
        <div className={styles.editorHead}>
          <span className={styles.emptyMsg}>
            {t('ui.tabReparse')}
          </span>
          <TabTuningControl value={trackTuning} onChange={handleChangeTuning} showLabel />
        </div>
        <textarea
          rows={12}
          className={`${styles.asciiTextarea} mono-tabular`}
          value={asciiDraft}
          onChange={(e) => setAsciiDraft(e.target.value)}
          aria-label={`${t('ui.personalTab')} · ${track.name}`}
        />
      </ModalDialog>
      <PedalboardModal
        open={pedalboardOpen}
        board={data.pedalboard}
        namStatus={namStatus}
        auditionControls={{
          prepare: () => engineRef.current?.prepareAudio(),
          play: (sample, boardOverride) => engineRef.current?.auditionSample(sample, boardOverride),
          stop: () => engineRef.current?.stop(),
        }}
        onChange={setPedalboard}
        onAuditionClean={() => engineRef.current?.auditionCleanChord()}
        onAuditionRiff={() => engineRef.current?.auditionMetalRiff()}
        onClose={() => setPedalboardOpen(false)}
      />
    </div>
  );
}
