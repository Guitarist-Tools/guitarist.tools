import { useCallback, useMemo, useState } from 'react';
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
import { normalizeTrackLoopRange, type TrackLoopRange } from '../../tracks/trackLoopMath';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { SmartMetronomeSettings, TrackJobRecord } from '../../tracks/types';
import { useMultiTrackAudio } from '../../tracks/useMultiTrackAudio';
import { useTrackBeatMap } from '../../tracks/useTrackBeatMap';
import { useMobileImmersive } from '../layout/mobileImmersiveContext';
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
const QUICK_LOOP_FALLBACK_SEC = 12;

/**
 * Full-bleed, Moises-inspired mobile stem player & practice mixer.
 * Adapts seamlessly between iPhone portrait (`393×852`) and landscape (`852×393`)
 * with vertical stem faders, one-tap guitar presets, waveform A-B loop, and bottom-sheet tools.
 */
export function MobileStemMixer({
  apiBaseUrl,
  job,
  onBackToLibrary,
  onRequestDelete,
}: MobileStemMixerProps) {
  useMobileImmersive(true);

  const { data: practiceData } = usePractice();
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
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [loopRange, setLoopRange] = useState<TrackLoopRange | null>(null);
  const [activeSheet, setActiveSheet] = useState<'speed' | 'click' | 'more' | null>(null);

  const activeLoopRange = loopEnabled ? loopRange : null;
  const audio = useMultiTrackAudio(
    apiBaseUrl,
    job.id,
    job.stems,
    beatMapState.effectiveBeats,
    metronome,
    activeLoopRange,
    countInBars,
    job.median_bpm,
    job.dominant_beats_per_bar,
  );

  const effectiveDuration = Math.max(audio.duration, job.duration_seconds ?? 0) || 180;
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

  const handleSetLoopA = () => {
    const now = audio.getCurrentTime();
    const end = loopRange && loopRange.endTime > now + 1
      ? loopRange.endTime
      : Math.min(effectiveDuration, now + QUICK_LOOP_FALLBACK_SEC);
    const next = normalizeTrackLoopRange(now, end, effectiveDuration);
    if (next) {
      setLoopRange(next);
      setLoopEnabled(true);
    }
  };

  const handleSetLoopB = () => {
    const now = audio.getCurrentTime();
    const start = loopRange && loopRange.startTime < now - 1
      ? loopRange.startTime
      : Math.max(0, now - QUICK_LOOP_FALLBACK_SEC);
    const next = normalizeTrackLoopRange(start, now, effectiveDuration);
    if (next) {
      setLoopRange(next);
      setLoopEnabled(true);
    }
  };

  const handleToggleLoop = () => {
    if (loopRange) {
      setLoopEnabled((prev) => !prev);
      return;
    }
    const now = audio.getCurrentTime();
    const next = normalizeTrackLoopRange(
      now,
      Math.min(effectiveDuration, now + QUICK_LOOP_FALLBACK_SEC),
      effectiveDuration,
    );
    if (next) {
      setLoopRange(next);
      setLoopEnabled(true);
    }
  };

  const bpmNum = job.median_bpm ? Math.round(job.median_bpm * audio.playbackRate) : null;
  const metaSubtitle = [
    displayMeta.artist,
    bpmNum ? `${bpmNum} BPM` : null,
    job.dominant_beats_per_bar ? `${job.dominant_beats_per_bar}/4` : null,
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

          <button
            type="button"
            className={`${styles.iconBtn} ${styles.portraitMoreBtn}`}
            aria-label="Mix options"
            aria-haspopup="dialog"
            onClick={() => setActiveSheet('more')}
          >
            <span className="material-symbols-outlined" aria-hidden="true">more_horiz</span>
          </button>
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
            className={`${styles.iconBtn} ${styles.landscapeMoreBtn}`}
            aria-label="Mix options"
            aria-haspopup="dialog"
            onClick={() => setActiveSheet('more')}
          >
            <span className="material-symbols-outlined" aria-hidden="true">more_horiz</span>
          </button>
        </div>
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
          loopEnabled={loopEnabled}
          loopRange={loopRange}
          disabled={audio.isLoading && !job.duration_seconds}
          onSeek={audio.seek}
        />
        <div className={styles.loopPins}>
          <button
            type="button"
            className={`${styles.pinBtn} ${loopRange ? styles.pinBtnSet : ''}`}
            onClick={handleSetLoopA}
          >
            A
          </button>
          <button
            type="button"
            className={`${styles.pinBtn} ${loopRange ? styles.pinBtnSet : ''}`}
            onClick={handleSetLoopB}
          >
            B
          </button>
          {loopRange && (
            <button
              type="button"
              className={styles.pinClearBtn}
              aria-label="Clear A-B loop"
              onClick={() => {
                setLoopRange(null);
                setLoopEnabled(false);
              }}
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
            className={`${styles.secondaryTransportBtn} ${loopEnabled ? styles.secondaryTransportActive : ''}`}
            aria-label="Toggle loop"
            aria-pressed={loopEnabled}
            onClick={handleToggleLoop}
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

      <MobileMixerOverflowSheet
        open={activeSheet === 'more'}
        hasSplitGuitar={audio.hasSplitGuitar}
        guitarMode={audio.guitarMode}
        onToggleGuitarMode={() =>
          audio.setGuitarMode(audio.guitarMode === 'split' ? 'combined' : 'split')
        }
        onResetMix={() => applyPreset('full')}
        onRequestDelete={onRequestDelete ? () => onRequestDelete(job) : undefined}
        onClose={() => setActiveSheet(null)}
      />
    </div>
  );
}
