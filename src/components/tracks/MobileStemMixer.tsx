import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveSongRig } from '../../audio/liveSongRigController';
import { usePracticeActivityTracker } from '../../hooks/usePracticeActivityTracker';
import { usePractice } from '../../state/store';
import { computeMasterWaveformPeaks } from '../../tracks/audioWaveforms';
import {
  computeMixPresetTargets,
  detectActiveMixPreset,
  getVisibleMobileStems,
  MOBILE_MIX_PRESETS,
  type MobileMixPresetId,
} from '../../tracks/mobileMixPresets';
import { useMobileLoopController } from '../../tracks/useMobileLoopController';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { SmartMetronomeSettings, TrackJobRecord } from '../../tracks/types';
import { useMultiTrackAudio } from '../../tracks/useMultiTrackAudio';
import { useTrackBeatMap } from '../../tracks/useTrackBeatMap';
import { useMobileImmersive } from '../layout/mobileImmersiveContext';
import { LiveRigPicker } from './LiveRigPicker';
import { MobileLoopSheet } from './MobileLoopSheet';
import {
  MobileClickSheet,
  MobileMixerOverflowSheet,
  MobileSpeedSheet,
} from './MobileStemMixerSheets';
import { MobileVerticalFader } from './MobileVerticalFader';
import { MobileWaveformBar } from './MobileWaveformBar';
import styles from './MobileStemMixer.module.css';

interface MobileStemMixerProps {
  readonly apiBaseUrl: string;
  readonly job: TrackJobRecord;
  readonly onBackToLibrary: () => void;
  readonly onRequestDelete?: (job: TrackJobRecord) => void;
}

const DEFAULT_STEM_STATE = { volume: 1, isMuted: false, isSolo: false } as const;

/**
 * Full-bleed, Moises-inspired mobile stem player & practice mixer.
 * Adapts seamlessly between iPhone portrait (`393×852`) and landscape (`852×393`)
 * with zero-lag vertical faders, draggable A-B waveform handles, and bottom-sheet tools.
 */
export function MobileStemMixer({
  apiBaseUrl,
  job,
  onBackToLibrary,
  onRequestDelete,
}: MobileStemMixerProps) {
  useMobileImmersive(true);

  const { data: practiceData } = usePractice();
  const liveRig = useLiveSongRig(practiceData.savedRigs);
  const displayMeta = useMemo(() => getTrackDisplayMetadata(job), [job]);
  const beatMapState = useTrackBeatMap(apiBaseUrl, job.id, job.beat_map_status);

  const [metronome, setMetronome] = useState<SmartMetronomeSettings>(() => ({
    enabled: false,
    volume: 0.7,
    soundType: practiceData.metronomeSound,
    subdivision: 1,
    accentDownbeat: true,
  }));
  const [countInBars, setCountInBars] = useState(0);
  const [activeSheet, setActiveSheet] = useState<
    'speed' | 'click' | 'loop' | 'more' | 'rig' | null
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
    countInBars,
    job.median_bpm,
    job.dominant_beats_per_bar,
  );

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
    (presetId: MobileMixPresetId) => {
      const targets = computeMixPresetTargets(presetId, visibleStems);
      for (const target of targets) {
        const cur = audio.mixState[target.stemId] ?? DEFAULT_STEM_STATE;
        if (cur.isSolo) audio.toggleSolo(target.stemId);
        if (cur.isMuted !== target.muted) audio.toggleMute(target.stemId);
        if (!target.muted && Math.abs(cur.volume - target.volume) > 0.02) {
          audio.setVolume(target.stemId, target.volume);
        }
      }
    },
    [audio, visibleStems],
  );

  const bpmNum = job.median_bpm ? Math.round(job.median_bpm * audio.playbackRate) : null;
  const metaSubtitle = [
    displayMeta.artist,
    bpmNum ? `${bpmNum} BPM` : null,
    job.dominant_beats_per_bar ? `${job.dominant_beats_per_bar}/4` : null,
    liveRig.activeRig ? liveRig.activeRig.name : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className={styles.studio}>
      <header className={styles.headerGroup}>
        <div className={styles.topBar}>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label="Back to Songs"
            onClick={() => {
              audio.stop(0);
              onBackToLibrary();
            }}
          >
            <span className="material-symbols-outlined" aria-hidden="true">arrow_back</span>
          </button>

          <div className={styles.titleBlock}>
            <h1 className={styles.songTitle}>{displayMeta.title}</h1>
            {metaSubtitle && <span className={styles.songSub}>{metaSubtitle}</span>}
          </div>

          <div className={styles.portraitHeaderActions}>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.rigIconBtn} ${liveRig.activeRig ? styles.rigIconBtnActive : ''}`}
              aria-label={
                liveRig.activeRig
                  ? `Play-through rig: ${liveRig.activeRig.name}`
                  : 'Play-through rig: Bypass'
              }
              aria-haspopup="dialog"
              onClick={() => setActiveSheet('rig')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">speaker</span>
              {liveRig.activeRig && <span className={styles.rigLiveDot} aria-hidden="true" />}
            </button>

            <button
              type="button"
              className={styles.iconBtn}
              aria-label="Mix options"
              aria-haspopup="dialog"
              onClick={() => setActiveSheet('more')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">more_horiz</span>
            </button>
          </div>
        </div>

        <div className={styles.presetsBar} role="group" aria-label="Quick guitar mix presets">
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
                <span>{preset.shortLabel}</span>
              </button>
            );
          })}
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.landscapeActionBtn} ${styles.rigIconBtn} ${liveRig.activeRig ? styles.rigIconBtnActive : ''}`}
            aria-label={
              liveRig.activeRig
                ? `Play-through rig: ${liveRig.activeRig.name}`
                : 'Play-through rig: Bypass'
            }
            aria-haspopup="dialog"
            onClick={() => setActiveSheet('rig')}
          >
            <span className="material-symbols-outlined" aria-hidden="true">speaker</span>
            {liveRig.activeRig && <span className={styles.rigLiveDot} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.landscapeActionBtn}`}
            aria-label="Mix options"
            aria-haspopup="dialog"
            onClick={() => setActiveSheet('more')}
          >
            <span className="material-symbols-outlined" aria-hidden="true">more_horiz</span>
          </button>
        </div>

        {(audio.loadError || audio.isLoading) && (
          <div
            className={`${styles.audioStatusBanner} ${audio.loadError ? styles.audioStatusError : ''}`}
            role={audio.loadError ? 'alert' : 'status'}
            aria-live="polite"
          >
            {audio.loadError ?? 'Decoding stems…'}
          </div>
        )}
      </header>

      <section className={styles.faderRack} aria-label="Stem faders">
        {visibleStems.map((stem) => {
          const st = audio.mixState[stem.id] ?? DEFAULT_STEM_STATE;
          return (
            <MobileVerticalFader
              key={stem.id}
              stem={stem}
              state={st}
              isSilencedBySolo={hasAnySolo && !st.isSolo}
              onVolumeChange={(v) => audio.setVolume(stem.id, v)}
              onToggleMute={() => audio.toggleMute(stem.id)}
              onToggleSolo={() => audio.toggleSolo(stem.id)}
            />
          );
        })}
      </section>

      <section className={styles.timelineSection} aria-label="Timeline and loop">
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
            aria-label="Adjust A-B loop"
            aria-haspopup="dialog"
            onClick={() => {
              loop.ensureLoopCreated();
              setActiveSheet('loop');
            }}
          >
            <span>A–B</span>
            <span className="material-symbols-outlined" aria-hidden="true">tune</span>
          </button>
          {loop.loopRange && (
            <button
              type="button"
              className={styles.pinClearBtn}
              aria-label="Clear A-B loop"
              onClick={loop.clearLoop}
            >
              <span className="material-symbols-outlined" aria-hidden="true">close</span>
            </button>
          )}
        </div>
      </section>

      <footer className={styles.transportDock}>
        <button
          type="button"
          className={`${styles.dockPill} ${audio.playbackRate !== 1 ? styles.dockPillActive : ''}`}
          aria-haspopup="dialog"
          onClick={() => setActiveSheet('speed')}
        >
          <span className="material-symbols-outlined" aria-hidden="true">speed</span>
          <span className="mono-tabular">{Math.round(audio.playbackRate * 100)}%</span>
        </button>

        <div className={styles.transportCenter}>
          <button
            type="button"
            className={styles.secondaryTransportBtn}
            aria-label="Rewind 5 seconds"
            onClick={() => audio.seek(Math.max(0, audio.getCurrentTime() - 5))}
          >
            <span className="material-symbols-outlined" aria-hidden="true">replay_5</span>
          </button>

          <button
            type="button"
            className={styles.playBtn}
            aria-label={audio.isPlaying ? 'Pause' : 'Play'}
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

          <button
            type="button"
            className={`${styles.secondaryTransportBtn} ${loop.loopEnabled ? styles.secondaryTransportActive : ''}`}
            aria-label="Toggle loop"
            aria-pressed={loop.loopEnabled}
            onClick={loop.toggleLoop}
          >
            <span className="material-symbols-outlined" aria-hidden="true">repeat</span>
          </button>
        </div>

        <button
          type="button"
          className={`${styles.dockPill} ${metronome.enabled || countInBars > 0 ? styles.dockPillActive : ''}`}
          aria-haspopup="dialog"
          onClick={() => setActiveSheet('click')}
        >
          <span className="material-symbols-outlined" aria-hidden="true">timer</span>
          <span>{metronome.enabled ? 'On' : 'Click'}</span>
        </button>
      </footer>

      <MobileSpeedSheet
        open={activeSheet === 'speed'}
        playbackRate={audio.playbackRate}
        onChangeRate={audio.setPlaybackRate}
        onClose={() => setActiveSheet(null)}
      />

      <MobileClickSheet
        open={activeSheet === 'click'}
        bpmLabel={bpmNum ? `${bpmNum} BPM` : null}
        hasBeatMap={beatMapState.effectiveBeats.length > 0}
        metronome={metronome}
        countInBars={countInBars}
        onToggleClick={() => setMetronome((prev) => ({ ...prev, enabled: !prev.enabled }))}
        onChangeVolume={(volume) => setMetronome((prev) => ({ ...prev, volume }))}
        onChangeCountIn={setCountInBars}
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
        activeRigLabel={liveRig.activeRig ? liveRig.activeRig.name : 'Bypass (Amp Modeler / Direct)'}
        onOpenRigPicker={() => setActiveSheet('rig')}
        onToggleGuitarMode={() =>
          audio.setGuitarMode(audio.guitarMode === 'split' ? 'combined' : 'split')
        }
        onResetMix={() => applyPreset('full')}
        onRequestDelete={onRequestDelete ? () => onRequestDelete(job) : undefined}
        onClose={() => setActiveSheet(null)}
      />

      <LiveRigPicker open={activeSheet === 'rig'} onClose={() => setActiveSheet(null)} />
    </div>
  );
}
