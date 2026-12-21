import {
  clampSongPitchSemitones,
  DEFAULT_SONG_PITCH_SEMITONES,
  formatSemitoneShift,
  MAX_SONG_PITCH_SEMITONES,
  MIN_SONG_PITCH_SEMITONES,
} from '../../domain/trackStudioPrefs';
import { useI18n } from '../../i18n/useI18n';
import { LevelResetButton } from './PercentLevelInput';
import styles from './SongPitchControl.module.css';

export interface SongPitchControlProps {
  readonly semitones: number;
  readonly disabled?: boolean;
  readonly onChange: (nextSemitones: number) => void;
}

/** Compact semitone transpose stepper (`−`, signed readout, `+`, and reset) for Songs Studio. */
export function SongPitchControl({
  semitones,
  disabled = false,
  onChange,
}: SongPitchControlProps) {
  const { t } = useI18n();
  const clamped = clampSongPitchSemitones(semitones);
  const isModified = clamped !== DEFAULT_SONG_PITCH_SEMITONES;
  const formatted = formatSemitoneShift(clamped, t('songs.pitchUnit'));

  return (
    <div
      className={styles.tray}
      role="group"
      aria-label={t('songs.pitchGroupAria')}
    >
      <span
        className={`${styles.leadingIcon} ${isModified ? styles.leadingIconActive : ''}`}
        aria-hidden="true"
      >
        <span className="material-symbols-outlined">music_note</span>
      </span>
      <span className={styles.label}>{t('songs.pitch')}</span>
      <div className={styles.stepper}>
        <button
          type="button"
          className={styles.stepBtn}
          disabled={disabled || clamped <= MIN_SONG_PITCH_SEMITONES}
          aria-label={t('songs.pitchDecreaseAria')}
          title={t('songs.pitchDecreaseAria')}
          onClick={() => onChange(clamped - 1)}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            remove
          </span>
        </button>
        <output
          className={`${styles.valuePill} ${isModified ? styles.valuePillModified : ''} mono-tabular`}
          aria-live="polite"
          data-modified={isModified ? 'true' : 'false'}
        >
          {formatted}
        </output>
        <button
          type="button"
          className={styles.stepBtn}
          disabled={disabled || clamped >= MAX_SONG_PITCH_SEMITONES}
          aria-label={t('songs.pitchIncreaseAria')}
          title={t('songs.pitchIncreaseAria')}
          onClick={() => onChange(clamped + 1)}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            add
          </span>
        </button>
      </div>
      <LevelResetButton
        disabled={disabled || !isModified}
        ariaLabel={t('songs.resetPitchAria')}
        title={t('songs.resetPitchTitle')}
        onReset={() => onChange(DEFAULT_SONG_PITCH_SEMITONES)}
      />
    </div>
  );
}
