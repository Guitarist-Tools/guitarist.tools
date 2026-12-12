import { useId, useState } from 'react';
import type { TransposeMode } from '../../domain/chordTranspose';
import { useI18n } from '../../i18n/useI18n';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { Button, SegmentedControl } from '../ui/Primitives';
import styles from './ChordSequenceBar.module.css';

const INTERVALS = ['1', '2', '3', '4', '5', '6'].map((value) => ({ value, label: value }));

interface TransposeProps {
  readonly disabled: boolean;
  readonly status?: string;
  readonly onTranspose: (offset: number, mode: TransposeMode) => void;
}

export function ChordTransposeControls({ disabled, status, onTranspose }: TransposeProps) {
  const { t } = useI18n();
  const [interval, setInterval] = useState('1');
  const [mode, setMode] = useState<TransposeMode>('position');
  const helpId = useId();
  const titleId = useId();

  return (
    <MobileDisclosure
      className={styles.transposeDisclosure}
      label={t('chords.transpose.title')}
      summaryHint={`±${interval} · ${t(`chords.transpose.${mode}`)}`}
      icon="swap_vert"
    >
      <div className={styles.transpose} role="group" aria-labelledby={titleId}>
        <div className={styles.transposeControls}>
          <div className={styles.transposeTitle}>
            <strong id={titleId}>{t('chords.transpose.title')}</strong>
            <button
              type="button"
              className={styles.helpButton}
              popoverTarget={helpId}
              aria-label={t('chords.transpose.helpLabel')}
              title={t('chords.transpose.helpLabel')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">help</span>
            </button>
            <p id={helpId} popover="auto" className={styles.popover}>{t('chords.transpose.help')}</p>
          </div>

          <div className={styles.field}>
            <span>{t('chords.transpose.interval')}</span>
            <SegmentedControl
              options={INTERVALS}
              value={interval}
              onChange={setInterval}
              ariaLabel={t('chords.transpose.interval')}
              ariaDescribedBy={helpId}
            />
          </div>
          <div className={styles.field}>
            <span>{t('chords.transpose.mode')}</span>
            <SegmentedControl<TransposeMode>
              options={[
                { value: 'position', label: t('chords.transpose.position') },
                { value: 'shape', label: t('chords.transpose.shape') },
              ]}
              value={mode}
              onChange={setMode}
              ariaLabel={t('chords.transpose.mode')}
            />
          </div>
          <div className={styles.actions}>
            <Button size="sm" icon="arrow_downward" disabled={disabled} onClick={() => onTranspose(-Number(interval), mode)}>
              {t('chords.transpose.down')}
            </Button>
            <Button size="sm" icon="arrow_upward" disabled={disabled} onClick={() => onTranspose(Number(interval), mode)}>
              {t('chords.transpose.up')}
            </Button>
          </div>
        </div>
        <p className={styles.status} role="status">{status}</p>
      </div>
    </MobileDisclosure>
  );
}
