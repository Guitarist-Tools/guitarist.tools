import { useId, useState } from 'react';
import type { TransposeMode } from '../../domain/chordTranspose';
import { useI18n } from '../../i18n/useI18n';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { Button, ModalDialog, SegmentedControl } from '../ui/Primitives';
import type { TransposePreview } from './useSequenceTranspose';
import styles from './ChordSequenceBar.module.css';

const INTERVALS = ['1', '2', '3', '4', '5', '6'].map((value) => ({ value, label: value }));

function formatSigned(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

interface TransposeProps {
  readonly disabled: boolean;
  readonly transposition?: number;
  readonly error?: string;
  readonly onPreviewTranspose: (offset: number, mode: TransposeMode) => TransposePreview | null;
  readonly onConfirmTranspose: (pending: TransposePreview) => void;
}

export function ChordTransposeControls({
  disabled,
  transposition = 0,
  error,
  onPreviewTranspose,
  onConfirmTranspose,
}: TransposeProps) {
  const { t } = useI18n();
  const [interval, setInterval] = useState('1');
  const [mode, setMode] = useState<TransposeMode>('position');
  const [pending, setPending] = useState<TransposePreview | null>(null);
  const helpId = useId();
  const titleId = useId();

  const handleRequest = (offset: number) => {
    const next = onPreviewTranspose(offset, mode);
    if (next) setPending(next);
  };

  const handleConfirm = () => {
    if (!pending) return;
    onConfirmTranspose(pending);
    setPending(null);
  };

  const summaryHint = transposition !== 0
    ? `${formatSigned(transposition)} · ±${interval} · ${t(`chords.transpose.${mode}`)}`
    : `±${interval} · ${t(`chords.transpose.${mode}`)}`;

  return (
    <MobileDisclosure
      className={styles.transposeDisclosure}
      label={t('chords.transpose.title')}
      summaryHint={summaryHint}
      icon="swap_vert"
    >
      <div className={styles.transpose} role="group" aria-labelledby={titleId}>
        <div className={styles.transposeControls}>
          <div className={styles.transposeTitle}>
            <strong id={titleId}>{t('chords.transpose.title')}</strong>
            {transposition !== 0 && (
              <span className="mono-tabular" aria-label={t('chords.transpose.title')}>
                ({formatSigned(transposition)})
              </span>
            )}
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
            <Button size="sm" icon="arrow_downward" disabled={disabled} onClick={() => handleRequest(-Number(interval))}>
              {t('chords.transpose.down')}
            </Button>
            <Button size="sm" icon="arrow_upward" disabled={disabled} onClick={() => handleRequest(Number(interval))}>
              {t('chords.transpose.up')}
            </Button>
          </div>
        </div>
        {error && <p className={styles.status} role="alert">{error}</p>}
      </div>

      <ModalDialog
        open={pending !== null}
        title={t('chords.transpose.confirmTitle')}
        onClose={() => setPending(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPending(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" autoFocus onClick={handleConfirm}>
              {t('chords.transpose.confirmAction')}
            </Button>
          </>
        }
      >
        {pending && (
          <div>
            <p>
              {pending.nextTransposition === 0
                ? t('chords.transpose.confirmReset', { chord: pending.firstChord })
                : t('chords.transpose.confirmBody', {
                  delta: formatSigned(pending.semitones),
                  total: formatSigned(pending.nextTransposition),
                  mode: t(`chords.transpose.${pending.mode}`),
                  chord: pending.firstChord,
                })}
            </p>
            {pending.missingCount > 0 && (
              <p>{t('chords.transposeMissing', { count: pending.missingCount })}</p>
            )}
          </div>
        )}
      </ModalDialog>
    </MobileDisclosure>
  );
}
