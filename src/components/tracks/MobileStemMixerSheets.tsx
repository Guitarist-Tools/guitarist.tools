import { useSyncExternalStore } from 'react';
import type { MetronomeSound } from '../../domain/types';
import { useI18n } from '../../i18n/useI18n';
import {
  clampSongPitchSemitones,
  DEFAULT_SONG_PITCH_SEMITONES,
  DEFAULT_SONG_PLAYBACK_RATE,
  formatSemitoneShift,
  MAX_SONG_PITCH_SEMITONES,
  MAX_SONG_PLAYBACK_RATE,
  MIN_SONG_PITCH_SEMITONES,
  MIN_SONG_PLAYBACK_RATE,
} from '../../domain/trackStudioPrefs';
import type { SmartMetronomeSettings } from '../../tracks/types';
import type { MultiTrackAudioController } from '../../tracks/useMultiTrackAudio';
import { MobileActionSheet, type MobileSheetAction } from '../ui/MobileActionSheet';
import { MetronomeSoundPicker } from '../metronome/MetronomeControls';
import { LevelResetButton, PercentLevelInput } from './PercentLevelInput';
import styles from './MobileStemMixer.module.css';

const SPEED_PRESETS = [0.6, 0.75, 0.85, 1.0, 1.1] as const;
const PITCH_PRESETS = [-2, -1, 0, 1, 2] as const;
const COUNT_IN_OPTIONS = [0, 1, 2] as const;

interface SpeedSheetProps {
  readonly open: boolean;
  readonly playbackRate: number;
  readonly pitchSemitones?: number;
  readonly onChangeRate: (rate: number) => void;
  readonly onChangePitchSemitones?: (semitones: number) => void;
  readonly onClose: () => void;
}

/** Slide-up bottom sheet for playback speed and semitone pitch transpose. */
export function MobileSpeedSheet({
  open,
  playbackRate,
  pitchSemitones = DEFAULT_SONG_PITCH_SEMITONES,
  onChangeRate,
  onChangePitchSemitones,
  onClose,
}: SpeedSheetProps) {
  const { t } = useI18n();
  const pct = Math.round(playbackRate * 100);
  const clampedPitch = clampSongPitchSemitones(pitchSemitones);
  const pitchModified = clampedPitch !== DEFAULT_SONG_PITCH_SEMITONES;
  const pitchUnit = t('songs.pitchUnit');
  const pitchDisplay = formatSemitoneShift(clampedPitch, pitchUnit);

  return (
    <MobileActionSheet
      open={open}
      onClose={onClose}
      title={t('songs.speedAndPitchTitle')}
    >
      <div className={styles.sheetSection}>
        <div className={styles.sheetSectionHead}>
          <span className={styles.sheetSectionTitle}>{t('common.speed')}</span>
          <span
            className={`${styles.sheetSectionValue} ${
              Math.abs(playbackRate - DEFAULT_SONG_PLAYBACK_RATE) > 0.005
                ? styles.sheetSectionValueActive
                : ''
            } mono-tabular`}
          >
            {pct}%
          </span>
        </div>
        <div className={styles.presetGrid}>
          {SPEED_PRESETS.map((rate) => {
            const active = Math.abs(playbackRate - rate) < 0.015;
            return (
              <button
                key={rate}
                type="button"
                aria-pressed={active}
                className={`${styles.sheetPill} ${active ? styles.sheetPillActive : ''}`}
                onClick={() => onChangeRate(rate)}
              >
                {Math.round(rate * 100)}%
              </button>
            );
          })}
        </div>
        <div className={styles.sheetSliderRow}>
          <span className={styles.sheetLabel}>{t('songs.fineSpeed')}</span>
          <input
            type="range"
            min={MIN_SONG_PLAYBACK_RATE}
            max={MAX_SONG_PLAYBACK_RATE}
            step={0.01}
            value={playbackRate}
            aria-label={t('songs.playbackSpeedAria')}
            className={styles.sheetSlider}
            onChange={(e) => onChangeRate(Number(e.target.value))}
          />
          <PercentLevelInput
            value={pct}
            min={Math.round(MIN_SONG_PLAYBACK_RATE * 100)}
            max={Math.round(MAX_SONG_PLAYBACK_RATE * 100)}
            defaultValue={Math.round(DEFAULT_SONG_PLAYBACK_RATE * 100)}
            ariaLabel={t('songs.speedPctAria')}
            onCommit={(nextPct) => onChangeRate(nextPct / 100)}
            onReset={() => onChangeRate(DEFAULT_SONG_PLAYBACK_RATE)}
            resetAriaLabel={t('songs.resetSpeedAria')}
            resetTitle={t('songs.resetSpeedTitle')}
          />
        </div>

        {onChangePitchSemitones && (
          <div
            className={styles.sheetDividerBlock}
            role="group"
            aria-label={t('songs.pitchGroupAria')}
          >
            <div className={styles.sheetSectionHead}>
              <span className={styles.sheetSectionTitle}>{t('songs.pitch')}</span>
              <output
                className={`${styles.sheetSectionValue} ${
                  pitchModified ? styles.sheetSectionValueActive : ''
                } mono-tabular`}
                aria-live="polite"
              >
                {pitchModified ? pitchDisplay : `${pitchDisplay} · ${t('songs.pitchOriginal')}`}
              </output>
            </div>
            <div className={styles.presetGrid}>
              {PITCH_PRESETS.map((st) => {
                const active = clampedPitch === st;
                return (
                  <button
                    key={st}
                    type="button"
                    aria-pressed={active}
                    className={`${styles.sheetPill} ${active ? styles.sheetPillActive : ''} mono-tabular`}
                    onClick={() => onChangePitchSemitones(st)}
                  >
                    {st > 0 ? `+${st}` : String(st)}
                  </button>
                );
              })}
            </div>
            <div className={styles.pitchStepperRow}>
              <button
                type="button"
                className={styles.pitchStepBtn}
                disabled={clampedPitch <= MIN_SONG_PITCH_SEMITONES}
                aria-label={t('songs.pitchDecreaseAria')}
                onClick={() => onChangePitchSemitones(clampedPitch - 1)}
              >
                <span className="material-symbols-outlined" aria-hidden="true">remove</span>
              </button>
              <span
                className={`${styles.pitchReadout} ${
                  pitchModified ? styles.pitchReadoutActive : ''
                } mono-tabular`}
              >
                {pitchDisplay}
              </span>
              <button
                type="button"
                className={styles.pitchStepBtn}
                disabled={clampedPitch >= MAX_SONG_PITCH_SEMITONES}
                aria-label={t('songs.pitchIncreaseAria')}
                onClick={() => onChangePitchSemitones(clampedPitch + 1)}
              >
                <span className="material-symbols-outlined" aria-hidden="true">add</span>
              </button>
              <LevelResetButton
                disabled={!pitchModified}
                ariaLabel={t('songs.resetPitchAria')}
                title={t('songs.resetPitchTitle')}
                onReset={() => onChangePitchSemitones(DEFAULT_SONG_PITCH_SEMITONES)}
              />
            </div>
          </div>
        )}
      </div>
    </MobileActionSheet>
  );
}

interface ClickSheetProps {
  readonly open: boolean;
  readonly subscribeTime: MultiTrackAudioController['subscribeTime'];
  readonly getBpm: () => number | undefined;
  readonly hasBeatMap: boolean;
  readonly metronome: SmartMetronomeSettings;
  readonly countInBars: number;
  readonly onToggleClick: () => void;
  readonly onChangeSound: (sound: MetronomeSound, accentSound?: MetronomeSound) => void;
  readonly onChangeVolume: (vol: number) => void;
  readonly onChangeCountIn: (bars: number) => void;
  readonly onClose: () => void;
}

/** Slide-up bottom sheet for metronome and bar count-in settings. */
export function MobileClickSheet({
  open,
  subscribeTime,
  getBpm,
  hasBeatMap,
  metronome,
  countInBars,
  onToggleClick,
  onChangeSound,
  onChangeVolume,
  onChangeCountIn,
  onClose,
}: ClickSheetProps) {
  const { t } = useI18n();
  const readBpm = () => open ? getBpm() : undefined;
  const bpm = useSyncExternalStore(subscribeTime, readBpm, readBpm);
  return (
    <MobileActionSheet
      open={open}
      onClose={onClose}
      title={bpm
        ? `${t('tools.metronome')} · ${t('songs.bpmValue', { bpm: Math.round(bpm) })}`
        : t('tools.metronome')}
    >
      <div className={styles.sheetSection}>
        <div className={styles.sheetToggleRow}>
          <span className={styles.sheetLabel}>
            {hasBeatMap ? t('songs.clickShort') : t('songs.beatMapUnavailable')}
          </span>
          <button
            type="button"
            disabled={!hasBeatMap}
            aria-pressed={metronome.enabled}
            className={`${styles.sheetPill} ${metronome.enabled ? styles.sheetPillActive : ''}`}
            onClick={onToggleClick}
          >
            {metronome.enabled ? t('common.on') : t('common.off')}
          </button>
        </div>

        <MetronomeSoundPicker
          value={metronome.soundType}
          accentSound={metronome.accentSound}
          onChange={onChangeSound}
        />

        <div className={styles.sheetSliderRow}>
          <span className={styles.sheetLabel}>{t('songs.volume')}</span>
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.01}
            value={metronome.volume}
            aria-label={t('songs.clickVolume')}
            className={styles.sheetSlider}
            onChange={(e) => onChangeVolume(Number(e.target.value))}
          />
          <PercentLevelInput
            value={Math.round(metronome.volume * 100)}
            min={10}
            max={100}
            defaultValue={70}
            ariaLabel={t('songs.metronomeVolPctAria')}
            onCommit={(nextPct) => onChangeVolume(nextPct / 100)}
            onReset={() => onChangeVolume(0.7)}
            resetAriaLabel={t('songs.resetMetronomeVolAria')}
          />
        </div>

        <div className={styles.sheetToggleRow}>
          <span className={styles.sheetLabel}>{t('songs.countInLabel')}</span>
          <div className={styles.countInGroup} role="group" aria-label={t('songs.countInLabel')}>
            {COUNT_IN_OPTIONS.map((bars) => (
              <button
                key={bars}
                type="button"
                aria-pressed={countInBars === bars}
                className={`${styles.sheetPill} ${countInBars === bars ? styles.sheetPillActive : ''}`}
                onClick={() => onChangeCountIn(bars)}
              >
                {bars === 0
                  ? t('common.off')
                  : t(bars > 1 ? 'songs.countInPlural' : 'songs.countInSingular', { bars })}
              </button>
            ))}
          </div>
        </div>
      </div>
    </MobileActionSheet>
  );
}

interface OverflowSheetProps {
  readonly open: boolean;
  readonly hasSplitGuitar: boolean;
  readonly guitarMode: 'split' | 'combined';
  readonly pitchSemitones?: number;
  readonly activeRigLabel: string;
  readonly hasActiveRig: boolean;
  readonly autoBalanceEnabled: boolean;
  readonly isAutoAdjusting: boolean;
  readonly onOpenSpeedPitch?: () => void;
  readonly onOpenTakeAnalysis?: () => void;
  readonly onOpenRigPicker: () => void;
  readonly onToggleAutoBalance: () => void;
  readonly onToggleGuitarMode: () => void;
  readonly onResetMix: () => void;
  readonly onRequestDelete?: () => void;
  readonly onClose: () => void;
}

/** Overflow `⋯` menu sheet for secondary Song Studio actions. */
export function MobileMixerOverflowSheet({
  open,
  hasSplitGuitar,
  guitarMode,
  pitchSemitones = DEFAULT_SONG_PITCH_SEMITONES,
  activeRigLabel,
  hasActiveRig,
  autoBalanceEnabled,
  isAutoAdjusting,
  onOpenSpeedPitch,
  onOpenTakeAnalysis,
  onOpenRigPicker,
  onToggleAutoBalance,
  onToggleGuitarMode,
  onResetMix,
  onRequestDelete,
  onClose,
}: OverflowSheetProps) {
  const { t } = useI18n();
  const clampedPitch = clampSongPitchSemitones(pitchSemitones);
  const actions: MobileSheetAction[] = [
    ...(onOpenSpeedPitch
      ? [
          {
            id: 'pitch-transpose',
            label: t('songs.pitchOverflowLabel'),
            subtitle:
              clampedPitch === 0
                ? t('songs.pitchOriginal')
                : formatSemitoneShift(clampedPitch, t('songs.pitchUnit')),
            icon: 'music_note',
            tone: clampedPitch !== 0 ? ('accent' as const) : ('default' as const),
            active: clampedPitch !== 0,
            onSelect: onOpenSpeedPitch,
          },
        ]
      : []),
    ...(onOpenTakeAnalysis
      ? [
          {
            id: 'analyze-take',
            label: t('takeAnalysis.analyzeBtn'),
            subtitle: t('takeAnalysis.openBtnTitle'),
            icon: 'graphic_eq',
            tone: 'accent' as const,
            onSelect: onOpenTakeAnalysis,
          },
        ]
      : []),
    {
      id: 'play-through-rig',
      label: t('songs.playThroughNamRig'),
      subtitle: activeRigLabel,
      icon: 'speaker',
      tone: hasActiveRig ? 'accent' : 'default',
      active: hasActiveRig,
      onSelect: onOpenRigPicker,
    },
    {
      id: 'auto-balance',
      label: autoBalanceEnabled
        ? t('songs.autoBalanceOn')
        : t('songs.autoBalanceOff'),
      subtitle: autoBalanceEnabled
        ? isAutoAdjusting
          ? t('songs.adjustingLevel')
          : t('songs.listeningLevel')
        : t('songs.autoBalance'),
      icon: 'auto_fix_high',
      tone: autoBalanceEnabled ? 'accent' : 'default',
      active: autoBalanceEnabled,
      onSelect: onToggleAutoBalance,
    },
    ...(hasSplitGuitar
      ? [
          {
            id: 'guitar-mode',
            label:
              guitarMode === 'split'
                ? t('songs.combineGuitarStems')
                : t('songs.splitGuitarStems'),
            icon: 'call_split',
            onSelect: onToggleGuitarMode,
          },
        ]
      : []),
    {
      id: 'reset-mix',
      label: t('songs.resetMixAndMaster'),
      icon: 'restart_alt',
      onSelect: onResetMix,
    },
    ...(onRequestDelete
      ? [
          {
            id: 'delete-song',
            label: t('songs.removeSongFromPhone'),
            icon: 'delete',
            tone: 'danger' as const,
            onSelect: onRequestDelete,
          },
        ]
      : []),
  ];

  return (
    <MobileActionSheet
      open={open}
      onClose={onClose}
      title={t('songs.mixOptions')}
      actions={actions}
    />
  );
}
