import { useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { formatTrackFileSize } from '../../tracks/audioWaveforms';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from '../../pages/TrackExtractionPage.module.css';

interface DeleteStemDialogProps {
  readonly label: string;
  readonly sizeBytes: number;
  readonly onCancel: () => void;
  readonly onConfirm: () => Promise<void>;
}

export function DeleteStemDialog({ label, sizeBytes, onCancel, onConfirm }: DeleteStemDialogProps) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('songs.unexpectedError'));
      setBusy(false);
    }
  }

  return (
    <ModalDialog
      open
      title={t('songs.deleteStemTitle', { stem: label })}
      onClose={onCancel}
      dismissible={!busy}
      footer={
        <>
          <Button variant="secondary" autoFocus disabled={busy} onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            aria-busy={busy}
            onClick={() => void confirm()}
          >
            {busy ? t('songs.deletingStem') : t('songs.deleteStem')}
          </Button>
        </>
      }
    >
      <p className={styles.dialogDescription}>
        {t('songs.deleteStemDetail', { size: formatTrackFileSize(sizeBytes) })}
      </p>
      {error && (
        <p className={styles.errorBox} role="alert">
          {error}
        </p>
      )}
    </ModalDialog>
  );
}
