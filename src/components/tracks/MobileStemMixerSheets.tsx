import { useSyncExternalStore } from 'react';
import { useI18n } from '../../i18n/useI18n';
import {
  DEFAULT_SONG_PLAYBACK_RATE,
  MAX_SONG_PLAYBACK_RATE,
  MIN_SONG_PLAYBACK_RATE,
} from '../../domain/trackStudioPrefs';
import type { SmartMetronomeSettings } from '../../tracks/types';
import type { MultiTrackAudioController } from '../../tracks/useMultiTrackAudio';
import { MobileActionSheet, type MobileSheetAction } from '../ui/MobileActionSheet';
import { MetronomeSoundPicker } from '../metronome/MetronomeControls';
import { PercentLevelInput } from './PercentLevelInput';
import styles from './MobileStemMixer.module.css';

const SPEED_PRESETS = [0.6, 0.75, 0.85, 1.0, 1.1] as const;
const COUNT_IN_OPTIONS = [0, 1, 2] as const;

interface SpeedSheetProps {
  readonly open: boolean;
  readonly playbackRate: number;
  readonly onChangeRate: (rate: number) => void;
  readonly onClose: () => void;
}

/** Slide-up bottom sheet for playback tempo/speed presets and fine slider. */
export function MobileSpeedSheet({ open, playbackRate, onChangeRate, onClose }: SpeedSheetProps) {
  const { t } = useI18n();
  const pct = Math.round(playbackRate * 100);
  return (
    <MobileActionSheet
      open={open}
      onClose={onClose}
      title={t('songs.speedTitle', { pct })}
    >
      <div className={styles.sheetSection}>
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
  readonly onChangeSound: (sound: SmartMetronomeSettings['soundType']) => void;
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

        <div className={styles.sheetToggleRow}>
          <span className={styles.sheetLabel}>{t('metronome.sound')}</span>
          <MetronomeSoundPicker value={metronome.soundType} onChange={onChangeSound} />
        </div>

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
  readonly activeRigLabel: string;
  readonly hasActiveRig: boolean;
  readonly autoBalanceEnabled: boolean;
  readonly isAutoAdjusting: boolean;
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
  activeRigLabel,
  hasActiveRig,
  autoBalanceEnabled,
  isAutoAdjusting,
  onOpenRigPicker,
  onToggleAutoBalance,
  onToggleGuitarMode,
  onResetMix,
  onRequestDelete,
  onClose,
}: OverflowSheetProps) {
  const { t } = useI18n();
  const actions: MobileSheetAction[] = [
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
