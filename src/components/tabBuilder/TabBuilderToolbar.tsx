import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from 'react';
import { useIsPhone } from '../../hooks/useIsPhone';
import type { TranslationKey } from '../../i18n/locales/en';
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
import { TimeSignatureSelect } from './TimeSignatureSelect';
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
  timeSignature: string;
  timeSignatureScope?: string;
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
  revoiceMenuSlot?: ReactNode;
  validationSlot?: ReactNode;
  exerciseSlot?: ReactNode;
  mobileExerciseSlot?: ReactNode;
}

const MIN_TAB_SPEED_PCT = 25;
const MAX_TAB_SPEED_PCT = 150;
const DEFAULT_TAB_SPEED_RATIO = 1.0;

const BEND_PITCH_OPTIONS: readonly { semitones: number; label: string; titleKey: TranslationKey }[] = [
  { semitones: 1, label: '½', titleKey: 'tabStrip.bendHalfTitle' },
  { semitones: 2, label: '1', titleKey: 'tabStrip.bendFullTitle' },
  { semitones: 3, label: '1½', titleKey: 'tabStrip.bendOneHalfTitle' },
];

const BEND_STYLE_OPTIONS: readonly { style: BendStyle; label: string; titleKey: TranslationKey }[] = [
  { style: 'bend', label: '↗', titleKey: 'tabStrip.bendUpTitle' },
  { style: 'bend-release', label: '↗↘', titleKey: 'tabStrip.bendReleaseTitle' },
  { style: 'pre-bend', label: '↑', titleKey: 'tabStrip.preBendTitle' },
  { style: 'pre-bend-release', label: '↑↘', titleKey: 'tabStrip.preBendReleaseTitle' },
];

type TechniqueOption =
  | { id: TabTechniqueId; label: string; titleKey: TranslationKey }
  | { id: TabTechniqueId; labelKey: TranslationKey; titleKey: TranslationKey };

const TECHNIQUES: readonly TechniqueOption[] = [
  { id: 'h', label: 'H', titleKey: 'tabStrip.techHTitle' },
  { id: 'p', label: 'P', titleKey: 'tabStrip.techPTitle' },
  { id: 'b', labelKey: 'tabs.bend', titleKey: 'tabStrip.techBTitle' },
  { id: 's', labelKey: 'tabs.slide', titleKey: 'tabStrip.techSTitle' },
  { id: 'v', labelKey: 'tabs.vib', titleKey: 'tabStrip.techVTitle' },
  { id: 'pm', label: 'P.M.', titleKey: 'tabStrip.techPmTitle' },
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
  timeSignature,
  timeSignatureScope,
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
  revoiceMenuSlot,
  validationSlot,
  exerciseSlot,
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
          aria-label={t('tabStrip.builderControlsAria')}
          aria-controls={canvasId}
          className={styles.toolbarBands}
          {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
        >
          {/* Band 1 — Transport, Timing & Tone */}
          <div className={styles.toolbarBand}>
            <div role="group" aria-label={t('tabStrip.transportClusterAria')} className={styles.toolbarCluster}>
              <button
                type="button"
                className={`${styles.tbBtn} ${styles.tbBtnPrimary}`}
                onClick={onTogglePlay}
                title={isPlaying ? t('tabStrip.pauseTitle') : t('tabStrip.playTitle')}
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
                loopEnabled={loopEnabled}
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
                <BpmInput value={bpm} onChange={onChangeBpm} ariaLabel={t('tabStrip.tempoBpmAria')} />
              </label>

              <div className={styles.speedControl} title={t('tabStrip.speedControlTitle')}>
                <button
                  type="button"
                  className={styles.speedIconBtn}
                  onClick={() => onChangeSpeedRatio(DEFAULT_TAB_SPEED_RATIO)}
                  aria-label={t('tabStrip.resetSpeedAria')}
                  title={t('tabStrip.resetSpeedTitle')}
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
                  aria-valuetext={t('songs.speedValueText', { pct: speedPct })}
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
                  aria-label={`${speedPct}% — ${t('songs.clickResetSpeedTitle')}`}
                  title={t('songs.clickResetSpeedTitle')}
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

              <label
                className={styles.inlineSelect}
                title={
                  timeSignatureScope
                    ? `${t('tabs.measureTimeSignature')} (${timeSignatureScope})`
                    : t('tabs.measureTimeSignature')
                }
              >
                <span>{t('tabs.time')}</span>
                <TimeSignatureSelect
                  value={timeSignature}
                  title={
                    timeSignatureScope
                      ? `${t('tabs.measureTimeSignature')} (${timeSignatureScope})`
                      : undefined
                  }
                  onChange={onChangeTimeSig}
                />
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
              <div className={styles.volumeControl} title={t('tabStrip.volumeTitle', { pct: Math.round(volume * 100) })}>
                <button
                  type="button"
                  className={styles.volumeMuteBtn}
                  onClick={handleToggleMute}
                  aria-label={volume <= 0.01 ? t('tabStrip.unmuteAria') : t('tabStrip.mutePlaybackAria')}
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
                  aria-valuetext={t('tabStrip.volumeValueText', { pct: Math.round(volume * 100) })}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (next > 0.01) lastNonZeroVolumeRef.current = next;
                    onChangeVolume(next);
                  }}
                  aria-label={t('tabStrip.volumeAria')}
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
                    title={selection ? t('tabStrip.setSelectionDurationTitle', { label: opt.label }) : opt.label}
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
                  title={selection ? t('tabStrip.toggleTieSelTitle') : t('tabStrip.tieSustainTitle')}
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
                  const techTitle = t(tech.titleKey);
                  const techLabel = 'labelKey' in tech ? t(tech.labelKey) : tech.label;
                  return (
                    <span key={tech.id} className={styles.toolGroup}>
                      <button
                        type="button"
                        className={`${styles.tbBtn} ${styles.tbMono}`}
                        aria-pressed={pressed}
                        onClick={() => onToggleTechnique(tech.id)}
                        title={selection ? t('tabStrip.applyTechSelTitle', { title: techTitle }) : techTitle}
                      >
                        {techLabel}
                      </button>
                      {tech.id === 'b' && !selection && activeNote?.technique === 'b' && (
                        <div className={styles.bendPitchGroup} role="group" aria-label={t('tabStrip.bendPitchAria')}>
                          {BEND_PITCH_OPTIONS.map((opt) => (
                            <button
                              key={opt.semitones}
                              type="button"
                              className={`${styles.bendPitchBtn} ${styles.tbMono}`}
                              aria-pressed={(activeNote.bendSemitones ?? 2) === opt.semitones}
                              onClick={() => onSetBendSemitones(opt.semitones)}
                              title={t(opt.titleKey)}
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
                              title={t(opt.titleKey)}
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
                  aria-label={t('tabStrip.deadNoteAria')}
                  onClick={onToggleDeadNote}
                  title={t('tabStrip.deadNoteTitle')}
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
                  aria-label={t('tabStrip.accentAria')}
                  onClick={onToggleAccent}
                  title={t('tabStrip.accentTitle')}
                >
                  &gt;
                </button>
              </div>
            </div>

            {/* Score Utilities Cluster */}
            <div role="group" aria-label={t('tabs.tools')} className={styles.toolbarCluster}>
              {effectsMenuSlot}
              {toolsMenuSlot}
              {revoiceMenuSlot}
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

            {exerciseSlot}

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
                  aria-label={selection ? t('tabStrip.clearSelAria') : t('tabStrip.clearNoteAria')}
                  onClick={onClearSelectionOrNote}
                  title={selection ? t('tabStrip.clearSelTitle') : t('tabStrip.clearNoteTitle')}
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
                  aria-label={t('tabStrip.shortcutsAria')}
                  onClick={onOpenShortcuts}
                  title={t('tabStrip.shortcutsTitle')}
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
