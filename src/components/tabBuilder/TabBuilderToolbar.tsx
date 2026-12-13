import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from 'react';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useI18n } from '../../i18n/useI18n';
import type { TabMetronomeConfig } from '../../audio/guitarSynth';
import {
  PRIMARY_DURATION_OPTIONS,
  type NoteDurationId,
  type SelectionSummary,
  type TabSelectionRange,
  type TabTechniqueId,
} from '../../domain/tabBuilder';
import type { BendStyle, TabBar, TabNote } from '../../domain/tabModel';
import {
  TAB_SPEED_RAMP_BOUNDS,
  type SpeedRampConfig,
  type SpeedRampState,
} from '../../domain/speedRamp';
import { useStickyStuckState } from '../../utils/useStickyStuckState';
import { isMacKeyboard } from '../../utils/keyboardShortcuts';
import { RigPresetPicker } from '../rig/RigPresetPicker';
import { BpmInput } from '../tabs/BpmInput';
import { MetronomePopoverControl } from '../tabs/MetronomePopoverControl';
import { SpeedRampControl } from '../ui/SpeedRampControl';
import { MobileTabToolbar } from './MobileTabToolbar';
import styles from './TabBuilder.module.css';

export interface TabSectionAnchor {
  readonly barIndex: number;
  readonly barNumber: number;
  readonly label: string;
}

export interface TabBuilderToolbarProps {
  isPlaying: boolean;
  canStop: boolean;
  loopEnabled: boolean;
  metronome: TabMetronomeConfig;
  countInStatus: { beat: number; total: number } | null;
  bpm: number;
  speedRatio: number;
  speedRampConfig: SpeedRampConfig;
  speedRampState: SpeedRampState;
  isBarTempoOverride?: boolean;
  volume: number;
  sections: readonly TabSectionAnchor[];
  activeDuration: NoteDurationId;
  activeNote: TabNote | null;
  activeColumnPm: boolean;
  activeBar: TabBar | null;
  selection: TabSelectionRange | null;
  selectionSummary: SelectionSummary | null;
  autoAdvance: boolean;
  guitarInputEnabled: boolean;
  guitarInputNoteLabel: string | null;
  matchEnabled: boolean;
  matchConnecting: boolean;
  matchInputLabel: string;
  matchDriverLabel: string | null;
  matchNoteLabel: string | null;
  matchHitCount: number;
  matchTotalCount: number;
  matchAccuracyPct: number;
  matchLoopPass: number;
  canUndo: boolean;
  canRedo: boolean;
  canvasId: string;
  onTogglePlay: () => void;
  onStop: () => void;
  onToggleLoop: () => void;
  onToggleMatch: () => void;
  onChangeMetronome: (next: TabMetronomeConfig) => void;
  onChangeBpm: (bpm: number) => void;
  onChangeSpeedRatio: (ratio: number) => void;
  onChangeSpeedRamp: (next: SpeedRampConfig) => void;
  onResetSpeedRamp: () => void;
  onChangeVolume: (volume: number) => void;
  onJumpToSection: (barIndex: number) => void;
  onChangeTimeSig: (beats: number, beatType: 4 | 8) => void;
  onOpenPedalboard: () => void;
  onSelectDuration: (dur: NoteDurationId) => void;
  onToggleDotted: () => void;
  onToggleTriplet: () => void;
  onToggleTechnique: (tech: TabTechniqueId) => void;
  onSetBendSemitones: (semitones: number) => void;
  onSetBendStyle: (style: BendStyle) => void;
  onToggleDeadNote: () => void;
  onToggleGhostNote: () => void;
  onToggleLetRing: () => void;
  onToggleAccent: () => void;
  onToggleTie: () => void;
  onEnterFret?: (fret: number) => void;
  onInsertRest?: () => void;
  onClearSelectionOrNote: () => void;
  onToggleAutoAdvance: () => void;
  onToggleGuitarInput: () => void;
  onOpenCommandPalette: () => void;
  onOpenShortcuts: () => void;
  onUndo: () => void;
  onRedo: () => void;
  effectsMenuSlot?: ReactNode;
  toolsMenuSlot?: ReactNode;
  validationSlot?: ReactNode;
}

const TIME_SIGNATURES: readonly { readonly value: string; readonly beats: number; readonly beatType: 4 | 8; readonly label: string }[] = [
  { value: '4/4', beats: 4, beatType: 4, label: '4/4' },
  { value: '3/4', beats: 3, beatType: 4, label: '3/4' },
  { value: '2/4', beats: 2, beatType: 4, label: '2/4' },
  { value: '5/4', beats: 5, beatType: 4, label: '5/4' },
  { value: '6/4', beats: 6, beatType: 4, label: '6/4' },
  { value: '7/4', beats: 7, beatType: 4, label: '7/4' },
  { value: '6/8', beats: 6, beatType: 8, label: '6/8' },
  { value: '7/8', beats: 7, beatType: 8, label: '7/8' },
  { value: '9/8', beats: 9, beatType: 8, label: '9/8' },
  { value: '12/8', beats: 12, beatType: 8, label: '12/8' },
];

const MIN_TAB_SPEED_PCT = 25;
const MAX_TAB_SPEED_PCT = 150;
const DEFAULT_TAB_SPEED_RATIO = 1.0;

const BEND_PITCH_OPTIONS: readonly { semitones: number; label: string; title: string }[] = [
  { semitones: 1, label: '½', title: 'Half-step bend (½)' },
  { semitones: 2, label: '1', title: 'Full-step bend (1)' },
  { semitones: 3, label: '1½', title: '1½-step bend' },
];

const BEND_STYLE_OPTIONS: readonly { style: BendStyle; label: string; title: string }[] = [
  { style: 'bend', label: '↗', title: 'Bend up' },
  { style: 'bend-release', label: '↗↘', title: 'Bend & release' },
  { style: 'pre-bend', label: '↑', title: 'Pre-bend (hold)' },
  { style: 'pre-bend-release', label: '↑↘', title: 'Pre-bend & release' },
];

const TECHNIQUES: readonly { id: TabTechniqueId; label: string; title: string }[] = [
  { id: 'h', label: 'H', title: 'Smart Hammer-On / Pull-Off (H)' },
  { id: 'p', label: 'P', title: 'Pull-off (P)' },
  { id: 'b', label: 'Bend', title: 'Bend (B)' },
  { id: 's', label: 'Slide', title: 'Slide (S)' },
  { id: 'v', label: 'Vib', title: 'Vibrato (V)' },
  { id: 'pm', label: 'P.M.', title: 'Palm Mute (M)' },
];

/**
 * Compact sticky Guitar-Pro-parity notation & transport toolbar adhering to WAI-ARIA `role="toolbar"`
 * with native `focusgroup="toolbar wrap"`, progressive roving-tabindex fallback, and flush-top sticky state.
 */
export function TabBuilderToolbar(props: TabBuilderToolbarProps) {
  const isPhone = useIsPhone();
  if (isPhone) {
    return <MobileTabToolbar {...props} />;
  }
  return <DesktopTabBuilderToolbar {...props} />;
}

function DesktopTabBuilderToolbar({
  isPlaying,
  canStop,
  loopEnabled,
  metronome,
  countInStatus,
  bpm,
  speedRatio,
  speedRampConfig,
  speedRampState,
  isBarTempoOverride = false,
  volume,
  sections,
  activeDuration,
  activeNote,
  activeColumnPm,
  activeBar,
  selection,
  selectionSummary,
  autoAdvance,
  guitarInputEnabled,
  guitarInputNoteLabel,
  matchEnabled,
  matchConnecting,
  matchInputLabel,
  matchDriverLabel,
  matchNoteLabel,
  matchHitCount,
  matchTotalCount,
  matchAccuracyPct,
  matchLoopPass,
  canUndo,
  canRedo,
  canvasId,
  onTogglePlay,
  onStop,
  onToggleLoop,
  onToggleMatch,
  onChangeMetronome,
  onChangeBpm,
  onChangeSpeedRatio,
  onChangeSpeedRamp,
  onResetSpeedRamp,
  onChangeVolume,
  onJumpToSection,
  onChangeTimeSig,
  onOpenPedalboard,
  onSelectDuration,
  onToggleDotted,
  onToggleTriplet,
  onToggleTechnique,
  onSetBendSemitones,
  onSetBendStyle,
  onToggleDeadNote,
  onToggleGhostNote,
  onToggleLetRing,
  onToggleAccent,
  onToggleTie,
  onClearSelectionOrNote,
  onToggleAutoAdvance,
  onToggleGuitarInput,
  onOpenCommandPalette,
  onOpenShortcuts,
  onUndo,
  onRedo,
  effectsMenuSlot,
  toolsMenuSlot,
  validationSlot,
}: TabBuilderToolbarProps) {
  const { t } = useI18n();
  const stickyHostRef = useRef<HTMLDivElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const speedSliderId = useId();
  const lastNonZeroVolumeRef = useRef(0.82);
  const isStuck = useStickyStuckState(stickyHostRef);
  const speedPct = Math.max(MIN_TAB_SPEED_PCT, Math.min(MAX_TAB_SPEED_PCT, Math.round(speedRatio * 100)));
  const isSpeedModified = Math.abs(speedRatio - DEFAULT_TAB_SPEED_RATIO) > 0.005;

  const handleToggleMute = () => {
    if (volume > 0.01) {
      lastNonZeroVolumeRef.current = volume;
      onChangeVolume(0);
    } else {
      onChangeVolume(lastNonZeroVolumeRef.current || 0.82);
    }
  };

  // Roving-tabindex fallback ONLY when browser lacks native `focusgroup` support
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar || 'focusGroup' in HTMLElement.prototype) return;

    const getItems = () =>
      Array.from(bar.querySelectorAll<HTMLElement>('button, input, select')).filter(
        (el) => !el.closest('[popover]'),
      );

    const items = getItems();
    items.forEach((el, idx) => {
      el.tabIndex = idx === 0 ? 0 : -1;
    });

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      const list = getItems();
      if (target && list.includes(target)) {
        list.forEach((el) => {
          el.tabIndex = el === target ? 0 : -1;
        });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || target.tagName === 'INPUT' || target.tagName === 'SELECT') return;
      const list = getItems();
      const idx = list.indexOf(target);
      if (idx < 0) return;

      const rtl = getComputedStyle(bar).direction === 'rtl';
      let nextIdx: number;
      if (e.key === 'ArrowRight') nextIdx = (idx + (rtl ? -1 : 1) + list.length) % list.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx + (rtl ? 1 : -1) + list.length) % list.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = list.length - 1;
      else return;

      e.preventDefault();
      list[nextIdx]?.focus();
    };

    bar.addEventListener('focusin', onFocusIn);
    bar.addEventListener('keydown', onKeyDown);
    return () => {
      bar.removeEventListener('focusin', onFocusIn);
      bar.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const currentBeats = activeBar?.beats ?? 4;
  const currentBeatType = activeBar?.beatType ?? 4;
  const currentTimeSigValue = `${currentBeats}/${currentBeatType}`;
  const activeSectionBar = activeBar?.index ?? 0;

  return (
    <div
      ref={stickyHostRef}
      className={`${styles.toolbarStickyHost} ${isStuck ? styles.toolbarStickyHostStuck : ''}`}
    >
      <div className={styles.toolbarStack}>
        <div
          ref={toolbarRef}
          role="toolbar"
          aria-label="Tab builder controls"
          aria-controls={canvasId}
          className={styles.toolbarBands}
          {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
        >
          {/* Band 1 — Transport, Timing & Tone */}
          <div className={styles.toolbarBand}>
            <div role="group" aria-label="Playback transport" className={styles.toolbarCluster}>
              <button
                type="button"
                className={`${styles.tbBtn} ${styles.tbBtnPrimary}`}
                onClick={onTogglePlay}
                title={isPlaying ? 'Pause playback (Space)' : 'Play tab (Space)'}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  {isPlaying ? 'pause' : 'play_arrow'}
                </span>
                <span>{isPlaying ? t('common.pause') : t('common.play')}</span>
              </button>

              <button
                type="button"
                className={styles.tbBtn}
                aria-disabled={!canStop}
                onClick={() => {
                  if (canStop) onStop();
                }}
                title={t('common.stop')}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  stop
                </span>
                <span>{t('common.stop')}</span>
              </button>

              <button
                type="button"
                className={styles.tbBtn}
                aria-pressed={loopEnabled}
                onClick={onToggleLoop}
                title={t('common.loop')}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  repeat
                </span>
                <span>{t('common.loop')}</span>
              </button>

              <MetronomePopoverControl
                value={metronome}
                countInStatus={countInStatus}
                onChange={onChangeMetronome}
              />
            </div>

            <div role="group" aria-label={t('tabStrip.tempoClusterAria')} className={styles.toolbarCluster}>
              <label
                className={`${styles.inlineField} ${isBarTempoOverride ? styles.inlineFieldTempoActive : ''}`}
                title={
                  isBarTempoOverride
                    ? t('ui.barTempo', { bpm })
                    : `${t('common.tempo')} (BPM)`
                }
              >
                <span>BPM</span>
                <BpmInput value={bpm} onChange={onChangeBpm} ariaLabel="Tempo BPM" />
              </label>

              <div className={styles.speedControl} title="Playback practice speed (non-destructive)">
                <button
                  type="button"
                  className={styles.speedIconBtn}
                  onClick={() => onChangeSpeedRatio(DEFAULT_TAB_SPEED_RATIO)}
                  aria-label="Reset tab playback speed to 100 percent"
                  title="Reset speed to 100%"
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    speed
                  </span>
                </button>
                <label htmlFor={speedSliderId} className={styles.speedLabel}>
                  {t('common.speed')}
                </label>
                <input
                  id={speedSliderId}
                  type="range"
                  min={MIN_TAB_SPEED_PCT}
                  max={MAX_TAB_SPEED_PCT}
                  step={1}
                  value={speedPct}
                  aria-valuetext={`${speedPct} percent speed`}
                  className={styles.speedSlider}
                  style={
                    {
                      '--attr-min': MIN_TAB_SPEED_PCT,
                      '--attr-max': MAX_TAB_SPEED_PCT,
                      '--control-value': speedPct,
                    } as CSSProperties
                  }
                  onChange={(e) => onChangeSpeedRatio(Number(e.target.value) / 100)}
                />
                <button
                  type="button"
                  className={`${styles.speedPctBtn} ${isSpeedModified ? styles.speedPctBtnModified : ''}`}
                  title="Click to reset speed to 100%"
                  onClick={() => onChangeSpeedRatio(DEFAULT_TAB_SPEED_RATIO)}
                >
                  {speedPct}%
                </button>
              </div>

              <SpeedRampControl
                config={speedRampConfig}
                state={speedRampState}
                bounds={TAB_SPEED_RAMP_BOUNDS}
                passNoun="loops"
                supportsAccuracyGate
                onChangeConfig={onChangeSpeedRamp}
                onResetRamp={onResetSpeedRamp}
              />

              <label className={styles.inlineSelect} title={t('tabs.time')}>
                <span>{t('tabs.time')}</span>
                <select
                  value={currentTimeSigValue}
                  onChange={(e) => {
                    const chosen = TIME_SIGNATURES.find((t) => t.value === e.target.value);
                    if (chosen) onChangeTimeSig(chosen.beats, chosen.beatType);
                  }}
                  aria-label="Measure time signature"
                >
                  {!TIME_SIGNATURES.some(ts => ts.value === currentTimeSigValue) &&
                    <option value={currentTimeSigValue}>{currentTimeSigValue}</option>}
                  {TIME_SIGNATURES.map((ts) => (
                    <option key={ts.value} value={ts.value}>
                      {ts.label}
                    </option>
                  ))}
                </select>
              </label>

              {sections.length > 0 && (
                <label className={styles.inlineSelect} title={t('tabStrip.jumpSectionAria')}>
                  <select
                    value={
                      [...sections].reverse().find((s) => s.barIndex <= activeSectionBar)?.barIndex ??
                      sections[0]!.barIndex
                    }
                    onChange={(e) => onJumpToSection(Number(e.target.value))}
                    aria-label={t('tabStrip.jumpSectionAria')}
                  >
                    {sections.map((sec) => (
                      <option key={`${sec.barIndex}-${sec.label}`} value={sec.barIndex}>
                        {t('tabStrip.barNumberInline', { label: sec.label, bar: sec.barNumber })}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <div role="group" aria-label={t('tabStrip.audioClusterAria')} className={`${styles.toolbarCluster} ${styles.toolbarClusterEnd}`}>
              <div className={styles.volumeControl} title={`Playback volume (${Math.round(volume * 100)}%)`}>
                <button
                  type="button"
                  className={styles.volumeMuteBtn}
                  onClick={handleToggleMute}
                  aria-label={volume <= 0.01 ? 'Unmute tab playback' : 'Mute tab playback'}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    {volume <= 0.01 ? 'volume_off' : volume < 0.5 ? 'volume_down' : 'volume_up'}
                  </span>
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={volume}
                  aria-valuetext={`${Math.round(volume * 100)} percent volume`}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (next > 0.01) lastNonZeroVolumeRef.current = next;
                    onChangeVolume(next);
                  }}
                  aria-label="Tab playback volume"
                  className={styles.volumeSlider}
                  style={
                    {
                      '--attr-min': 0,
                      '--attr-max': 100,
                      '--control-value': Math.round(volume * 100),
                    } as CSSProperties
                  }
                />
              </div>

              <RigPresetPicker
                onOpenEditor={onOpenPedalboard}
                editorButtonLabel={t('tabs.rig')}
                buttonClassName={styles.tbBtn}
              />

              <button
                type="button"
                className={`${styles.tbBtn} ${matchEnabled ? styles.tbBtnMatchActive : ''}`}
                aria-pressed={matchEnabled}
                onClick={onToggleMatch}
                title={t('tabs.matchGuitar')}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  {matchEnabled ? 'mic' : 'mic_off'}
                </span>
                <span>
                  {matchConnecting
                    ? t('bend.connecting', { input: matchInputLabel })
                    : matchEnabled
                      ? t('bend.listening', { input: matchInputLabel })
                      : t('tabs.matchGuitar')}
                </span>
              </button>
            </div>
          </div>

          {/* Band 2 — Structured Guitar Pro Notation Palette */}
          <div className={`${styles.toolbarBand} ${styles.toolbarBandNotation}`}>
            {/* Rhythm & Duration Cluster */}
            <div role="group" aria-label={t('tabs.rhythm')} className={styles.paletteCluster}>
              <span className={styles.clusterTag} aria-hidden="true">
                {t('tabs.rhythm')}
              </span>
              <div className={styles.clusterButtons}>
                {PRIMARY_DURATION_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`${styles.tbBtn} ${styles.tbMono}`}
                    aria-pressed={
                      selection
                        ? selectionSummary?.uniformDuration === opt.id
                        : activeDuration === opt.id
                    }
                    onClick={() => onSelectDuration(opt.id)}
                    title={selection ? `Set all selected notes to ${opt.label}` : opt.label}
                  >
                    {opt.shortLabel}
                  </button>
                ))}
                <span className={styles.clusterDiv} aria-hidden="true" />
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={Boolean(activeNote?.dotted)}
                  aria-label={t('tabStrip.dottedAria')}
                  onClick={onToggleDotted}
                  title={`${t('tabStrip.dottedAria')} (.)`}
                >
                  ·
                </button>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={activeNote?.tuplet === 3}
                  aria-label={t('tabStrip.tripletAria')}
                  onClick={onToggleTriplet}
                  title={`${t('tabStrip.tripletAria')} (/)`}
                >
                  3
                </button>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={
                    selection ? Boolean(selectionSummary?.allTied) : Boolean(activeNote?.tied)
                  }
                  onClick={onToggleTie}
                  title={selection ? 'Toggle tie across selection (L)' : 'Tie note sustain (L)'}
                >
                  ⌒ {t('tabs.tie')}
                </button>
              </div>
            </div>

            {/* Technique Cluster */}
            <div role="group" aria-label={t('tabs.technique')} className={styles.paletteCluster}>
              <span className={styles.clusterTag} aria-hidden="true">
                {t('tabs.technique')}
              </span>
              <div className={styles.clusterButtons}>
                {TECHNIQUES.map((tech) => {
                  const pressed = selection
                    ? tech.id === 'pm'
                      ? Boolean(selectionSummary?.allPalmMuted)
                      : selectionSummary?.uniformTechnique === tech.id
                    : tech.id === 'pm'
                      ? activeColumnPm || activeNote?.technique === 'pm'
                      : activeNote?.technique === tech.id;
                  return (
                    <span key={tech.id} className={styles.toolGroup}>
                      <button
                        type="button"
                        className={`${styles.tbBtn} ${styles.tbMono}`}
                        aria-pressed={pressed}
                        onClick={() => onToggleTechnique(tech.id)}
                        title={selection ? `Apply ${tech.title} to selection` : tech.title}
                      >
                        {tech.label}
                      </button>
                      {tech.id === 'b' && !selection && activeNote?.technique === 'b' && (
                        <div className={styles.bendPitchGroup} role="group" aria-label="Bend pitch">
                          {BEND_PITCH_OPTIONS.map((opt) => (
                            <button
                              key={opt.semitones}
                              type="button"
                              className={`${styles.bendPitchBtn} ${styles.tbMono}`}
                              aria-pressed={(activeNote.bendSemitones ?? 2) === opt.semitones}
                              onClick={() => onSetBendSemitones(opt.semitones)}
                              title={opt.title}
                            >
                              {opt.label}
                            </button>
                          ))}
                          <span className={styles.bendGroupDivider} aria-hidden="true" />
                          {BEND_STYLE_OPTIONS.map((opt) => (
                            <button
                              key={opt.style}
                              type="button"
                              className={`${styles.bendPitchBtn} ${styles.tbMono}`}
                              aria-pressed={(activeNote.bendStyle ?? 'bend') === opt.style}
                              onClick={() => onSetBendStyle(opt.style)}
                              title={opt.title}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* Dynamics Cluster */}
            <div role="group" aria-label={t('tabs.dynamics')} className={styles.paletteCluster}>
              <span className={styles.clusterTag} aria-hidden="true">
                {t('tabs.dynamics')}
              </span>
              <div className={styles.clusterButtons}>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={Boolean(activeNote?.dead)}
                  aria-label="X Dead note"
                  onClick={onToggleDeadNote}
                  title="Dead / muted note (X)"
                >
                  X
                </button>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={Boolean(activeNote?.ghost)}
                  aria-label={`(n) ${t('ui.ghost')}`}
                  onClick={onToggleGhostNote}
                  title={`${t('ui.ghost')} (O)`}
                >
                  (n)
                </button>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={Boolean(activeNote?.letRing)}
                  aria-label={`L.R. ${t('ui.letRing')}`}
                  onClick={onToggleLetRing}
                  title={`${t('ui.letRing')} (I)`}
                >
                  L.R.
                </button>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={Boolean(activeNote?.accent)}
                  aria-label="> Accent"
                  onClick={onToggleAccent}
                  title="Accented note (;)"
                >
                  &gt;
                </button>
              </div>
            </div>

            {/* Score Utilities Cluster */}
            <div role="group" aria-label={t('tabs.tools')} className={styles.toolbarCluster}>
              {effectsMenuSlot}
              {toolsMenuSlot}
              {validationSlot}
              <button
                type="button"
                className={`${styles.tbBtn} ${styles.tbMono}`}
                onClick={onOpenCommandPalette}
                title={`${t('ui.tabCommands')} (${isMacKeyboard ? '⌘E' : 'Ctrl+E'})`}
              >
                {isMacKeyboard ? '⌘E' : 'Ctrl+E'}
              </button>
            </div>

            {/* Entry Mode & History Cluster */}
            <div role="group" aria-label={t('tabs.edit')} className={`${styles.paletteCluster} ${styles.toolbarClusterEnd}`}>
              <span className={styles.clusterTag} aria-hidden="true">
                {t('tabs.edit')}
              </span>
              <div className={styles.clusterButtons}>
                <button
                  type="button"
                  className={styles.tbBtn}
                  aria-pressed={autoAdvance}
                  onClick={onToggleAutoAdvance}
                  title={t('tabs.autoAdvance')}
                >
                  <span>{t('tabs.autoAdvance')}</span>
                </button>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono} ${guitarInputEnabled ? styles.tbBtnListening : ''}`}
                  style={{ minInlineSize: '6.6rem' }}
                  aria-pressed={guitarInputEnabled}
                  onClick={onToggleGuitarInput}
                  title={t('tabs.guitarIn')}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    {guitarInputEnabled ? 'mic' : 'mic_none'}
                  </span>
                  <span>
                    {guitarInputEnabled ? (guitarInputNoteLabel ?? t('common.loading')) : t('tabs.guitarIn')}
                  </span>
                </button>
                <span className={styles.clusterDiv} aria-hidden="true" />
                <button
                  type="button"
                  className={styles.tbBtn}
                  aria-label={selection ? 'Clear selected notes' : 'Clear note at cursor'}
                  onClick={onClearSelectionOrNote}
                  title={selection ? 'Clear selected range (Backspace / Delete)' : 'Clear note (Backspace / Delete)'}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    backspace
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.tbBtn}
                  aria-label={t('common.undo')}
                  aria-disabled={!canUndo}
                  onClick={() => canUndo && onUndo()}
                  title={`${t('common.undo')} (${isMacKeyboard ? '⌘Z' : 'Ctrl+Z'})`}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    undo
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.tbBtn}
                  aria-label={t('common.redo')}
                  aria-disabled={!canRedo}
                  onClick={() => canRedo && onRedo()}
                  title={`${t('common.redo')} (${isMacKeyboard ? '⇧⌘Z / ⌘Y' : 'Ctrl+Shift+Z / Ctrl+Y'})`}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    redo
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.tbBtn}
                  aria-label="Guitar Pro keyboard shortcuts"
                  onClick={onOpenShortcuts}
                  title="Keyboard shortcuts (?)"
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    keyboard
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Contextual Status Strip (only rendered when live guitar matching is active) */}
          {matchEnabled && (
            <div className={styles.toolbarStatusRow}>
              <div className={styles.matchStatusGroup} role="status" aria-live="polite">
                {matchDriverLabel && (
                  <span className={`${styles.matchPill} mono-tabular`}>{matchDriverLabel}</span>
                )}
                <span
                  className={`${styles.matchPill} ${matchNoteLabel ? styles.matchPillNote : ''} mono-tabular`}
                  style={{ minInlineSize: '6.8rem', justifyContent: 'center' }}
                >
                  {matchNoteLabel
                    ? t('tabStrip.noteLabel', { note: matchNoteLabel })
                    : t('common.listening')}
                </span>
                <span
                  className={`${styles.matchPill} ${matchTotalCount > 0 && matchAccuracyPct >= 80 ? styles.matchPillSuccess : styles.matchPillAccent} mono-tabular`}
                  style={{ minInlineSize: '10.5rem', justifyContent: 'center' }}
                >
                  {loopEnabled ? t('tabStrip.passLabel', { pass: matchLoopPass }) : ''}
                  {matchAccuracyPct}% ({matchHitCount}/{matchTotalCount})
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
