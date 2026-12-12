import { useI18n } from '../../i18n/useI18n';
import {
  DEFAULT_SONG_PLAYBACK_RATE,
  MAX_SONG_PLAYBACK_RATE,
  MIN_SONG_PLAYBACK_RATE,
} from '../../domain/trackStudioPrefs';
import type { SmartMetronomeSettings } from '../../tracks/types';
import { MobileActionSheet, type MobileSheetAction } from '../ui/MobileActionSheet';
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
  const pct = Math.round(playbackRate * 100);
  return (
    <MobileActionSheet open={open} onClose={onClose} title={`Playback Speed · ${pct}%`}>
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
          <span className={styles.sheetLabel}>Fine</span>
          <input
            type="range"
            min={MIN_SONG_PLAYBACK_RATE}
            max={MAX_SONG_PLAYBACK_RATE}
            step={0.05}
            value={playbackRate}
            aria-label="Playback speed"
            className={styles.sheetSlider}
            onChange={(e) => onChangeRate(Number(e.target.value))}
          />
          <button
            type="button"
            className={styles.sheetResetBtn}
            onClick={() => onChangeRate(DEFAULT_SONG_PLAYBACK_RATE)}
          >
            Reset
          </button>
        </div>
      </div>
    </MobileActionSheet>
  );
}

interface ClickSheetProps {
  readonly open: boolean;
  readonly bpmLabel: string | null;
  readonly hasBeatMap: boolean;
  readonly metronome: SmartMetronomeSettings;
  readonly countInBars: number;
  readonly onToggleClick: () => void;
  readonly onChangeVolume: (vol: number) => void;
  readonly onChangeCountIn: (bars: number) => void;
  readonly onClose: () => void;
}

/** Slide-up bottom sheet for Smart Click metronome and bar count-in settings. */
export function MobileClickSheet({
  open,
  bpmLabel,
  hasBeatMap,
  metronome,
  countInBars,
  onToggleClick,
  onChangeVolume,
  onChangeCountIn,
  onClose,
}: ClickSheetProps) {
  return (
    <MobileActionSheet
      open={open}
      onClose={onClose}
      title={bpmLabel ? `Smart Click · ${bpmLabel}` : 'Smart Click & Count-in'}
    >
      <div className={styles.sheetSection}>
        <div className={styles.sheetToggleRow}>
          <span className={styles.sheetLabel}>
            {hasBeatMap ? 'Smart Beat-Synced Click' : 'Beat Map Unavailable'}
          </span>
          <button
            type="button"
            disabled={!hasBeatMap}
            aria-pressed={metronome.enabled}
            className={`${styles.sheetPill} ${metronome.enabled ? styles.sheetPillActive : ''}`}
            onClick={onToggleClick}
          >
            {metronome.enabled ? 'On' : 'Off'}
          </button>
        </div>

        <div className={styles.sheetSliderRow}>
          <span className={styles.sheetLabel}>Volume</span>
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            value={metronome.volume}
            aria-label="Click volume"
            className={styles.sheetSlider}
            onChange={(e) => onChangeVolume(Number(e.target.value))}
          />
          <span className={`${styles.sheetValue} mono-tabular`}>
            {Math.round(metronome.volume * 100)}%
          </span>
        </div>

        <div className={styles.sheetToggleRow}>
          <span className={styles.sheetLabel}>Count-in</span>
          <div className={styles.countInGroup}>
            {COUNT_IN_OPTIONS.map((bars) => (
              <button
                key={bars}
                type="button"
                className={`${styles.sheetPill} ${countInBars === bars ? styles.sheetPillActive : ''}`}
                onClick={() => onChangeCountIn(bars)}
              >
                {bars === 0 ? 'Off' : `${bars} bar${bars > 1 ? 's' : ''}`}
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
      label: 'Play-Through NAM Rig',
      subtitle: activeRigLabel,
      icon: 'speaker',
      tone: hasActiveRig ? 'accent' : 'default',
      active: hasActiveRig,
      onSelect: onOpenRigPicker,
    },
    {
      id: 'auto-balance',
      label: autoBalanceEnabled
        ? 'Auto-Balance Song & Guitar: On'
        : 'Auto-Balance Song & Guitar',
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
            label: guitarMode === 'split' ? 'Combine Guitar Stems' : 'Split Lead & Rhythm Guitar',
            icon: 'call_split',
            onSelect: onToggleGuitarMode,
          },
        ]
      : []),
    {
      id: 'reset-mix',
      label: 'Reset Mix & Master to 100%',
      icon: 'restart_alt',
      onSelect: onResetMix,
    },
    ...(onRequestDelete
      ? [
          {
            id: 'delete-song',
            label: 'Remove Song from Phone',
            icon: 'delete',
            tone: 'danger' as const,
            onSelect: onRequestDelete,
          },
        ]
      : []),
  ];

  return <MobileActionSheet open={open} onClose={onClose} title="Mix Options" actions={actions} />;
}
