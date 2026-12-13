import { useEffect, useId, useRef, useState } from 'react';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { useI18n } from '../../i18n/useI18n';
import { useTauriFileDrop } from '../../hooks/useTauriFileDrop';
import {
  getInitialMetadataFormValues,
  validateArtworkImageFile,
} from '../../tracks/trackMetadata';
import { trackArtworkUrl } from '../../tracks/tracksApi';
import type { TrackJobMetadataPatch, TrackJobRecord } from '../../tracks/types';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from './TrackJobContextMenu.module.css';

const ACCEPTED_ARTWORK_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'] as const;

export type TrackArtworkChange =
  | { readonly kind: 'keep' }
  | { readonly kind: 'upload'; readonly file: File }
  | { readonly kind: 'remove' };

interface EditTrackMetadataModalProps {
  readonly apiBaseUrl: string | null;
  readonly job: TrackJobRecord | null;
  readonly onClose: () => void;
  readonly onSave: (
    jobId: string,
    patch: TrackJobMetadataPatch,
    artworkChange: TrackArtworkChange,
  ) => Promise<void>;
}

/**
 * Dialog for editing song metadata (Cover Artwork, Song Title, Artist, Album) on an extracted track.
 * Mounts an inner keyed form per `job.id` so switching tracks cleanly resets inputs.
 */
export function EditTrackMetadataModal({
  apiBaseUrl,
  job,
  onClose,
  onSave,
}: EditTrackMetadataModalProps) {
  if (!job) return null;
  return (
    <EditTrackMetadataFormDialog
      key={job.id}
      apiBaseUrl={apiBaseUrl}
      job={job}
      onClose={onClose}
      onSave={onSave}
    />
  );
}

function EditTrackMetadataFormDialog({
  apiBaseUrl,
  job,
  onClose,
  onSave,
}: {
  readonly apiBaseUrl: string | null;
  readonly job: TrackJobRecord;
  readonly onClose: () => void;
  readonly onSave: (
    jobId: string,
    patch: TrackJobMetadataPatch,
    artworkChange: TrackArtworkChange,
  ) => Promise<void>;
}) {
  const { t } = useI18n();
  const classic = useWorkspaceMode().state.profile === 'classic';
  const defaults = getInitialMetadataFormValues(job);
  const [songTitle, setSongTitle] = useState(defaults.songTitle);
  const [artist, setArtist] = useState(defaults.artist);
  const [album, setAlbum] = useState(defaults.album);
  const [artworkChange, setArtworkChange] = useState<TrackArtworkChange>({ kind: 'keep' });
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null);
  const [failedExistingSrc, setFailedExistingSrc] = useState<string | null>(null);
  const [isDraggingArt, setIsDraggingArt] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const formId = useId();
  const titleInputId = useId();
  const artistInputId = useId();
  const albumInputId = useId();
  const artworkInputId = useId();

  // StrictMode-safe object URL lifecycle: create and revoke strictly inside the same effect
  useEffect(() => {
    let active = true;
    if (artworkChange.kind !== 'upload') {
      Promise.resolve().then(() => {
        if (active) setPreviewObjectUrl(null);
      });
      return () => {
        active = false;
      };
    }
    const url = URL.createObjectURL(artworkChange.file);
    Promise.resolve().then(() => {
      if (active) setPreviewObjectUrl(url);
    });
    return () => {
      active = false;
      URL.revokeObjectURL(url);
    };
  }, [artworkChange]);

  const rawExistingArtworkSrc =
    apiBaseUrl && job.has_artwork ? trackArtworkUrl(apiBaseUrl, job.id, job.updated_at) : null;
  const existingArtworkSrc =
    rawExistingArtworkSrc && failedExistingSrc !== rawExistingArtworkSrc
      ? rawExistingArtworkSrc
      : null;

  const displayedArtworkSrc =
    artworkChange.kind === 'upload'
      ? previewObjectUrl
      : artworkChange.kind === 'remove'
        ? null
        : existingArtworkSrc;

  const hasVisibleArtwork = Boolean(displayedArtworkSrc);

  const selectArtworkFile = (file: File | null | undefined) => {
    if (!file || isSaving) return;
    const validationError = validateArtworkImageFile(file);
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    setArtworkChange({ kind: 'upload', file });
  };

  useTauriFileDrop({
    enabled: !isSaving,
    acceptedExtensions: ACCEPTED_ARTWORK_EXTENSIONS,
    onFileDrop: (file) => selectArtworkFile(file),
    onRejectedFile: () => setError(t('songs.artworkInvalidType')),
    onError: (message) => setError(message),
    onDragActiveChange: setIsDraggingArt,
  });

  const handleRemoveArtwork = () => {
    if (isSaving) return;
    setError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    if (job.has_artwork) {
      setArtworkChange({ kind: 'remove' });
    } else {
      setArtworkChange({ kind: 'keep' });
    }
  };

  const handleSafeClose = () => {
    if (!isSaving) onClose();
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      await onSave(
        job.id,
        {
          song_title: songTitle.trim() || null,
          artist: artist.trim() || null,
          album: album.trim() || null,
        },
        artworkChange,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('songs.metadataSaveFailed'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <ModalDialog
      open
      dismissible={!isSaving}
      title={t('songs.editMetadataTitle')}
      onClose={handleSafeClose}
      footer={
        <>
          <Button variant="secondary" disabled={isSaving} onClick={handleSafeClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" disabled={isSaving}>
            {t(isSaving ? 'recordings.saving' : 'songs.saveMetadata')}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.metaForm} onSubmit={(e) => void handleSubmit(e)}>
        <div className={styles.metaField}>
          <span className={styles.metaLabel}>{t('songs.coverArtwork')}</span>
          <div
            className={`${styles.artworkRow} ${isDraggingArt ? styles.artworkRowDragging : ''}`}
            onDragOver={(e) => {
              if (isSaving) return;
              e.preventDefault();
              setIsDraggingArt(true);
            }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
              setIsDraggingArt(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingArt(false);
              if (isSaving) return;
              selectArtworkFile(e.dataTransfer.files?.[0]);
            }}
          >
            <button
              type="button"
              className={styles.artworkPreviewBtn}
              disabled={isSaving}
              aria-label={t(hasVisibleArtwork ? 'songs.replaceArtworkAria' : 'songs.chooseArtworkAria')}
              onClick={() => fileInputRef.current?.click()}
            >
              {displayedArtworkSrc ? (
                <img
                  src={displayedArtworkSrc}
                  alt={t('songs.artworkPreviewAlt')}
                  className={styles.artworkPreviewImg}
                  onError={() => {
                    if (artworkChange.kind === 'upload') {
                      setError(t('songs.artworkDecodeError'));
                      setArtworkChange({ kind: 'keep' });
                    } else if (rawExistingArtworkSrc) {
                      setFailedExistingSrc(rawExistingArtworkSrc);
                    }
                  }}
                />
              ) : (
                <span
                  className={`material-symbols-outlined ${styles.artworkFallbackIcon}`}
                  aria-hidden="true"
                >
                  album
                </span>
              )}
            </button>

            <div className={styles.artworkControls}>
              <input
                ref={fileInputRef}
                id={artworkInputId}
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                className="sr-only"
                tabIndex={-1}
                aria-label={t('songs.chooseArtworkInputAria')}
                onChange={(e) => {
                  selectArtworkFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <div className={styles.artworkButtons}>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  icon="image"
                  disabled={isSaving}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {t(hasVisibleArtwork ? 'songs.replaceArtwork' : 'songs.addArtwork')}
                </Button>
                {hasVisibleArtwork && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    icon="delete"
                    disabled={isSaving}
                    onClick={handleRemoveArtwork}
                  >
                    {t('songs.removeArtwork')}
                  </Button>
                )}
              </div>
              {artworkChange.kind === 'upload' ? (
                <span
                  role="status"
                  aria-live="polite"
                  className={styles.artworkPendingBadge}
                  title={artworkChange.file.name}
                >
                  {t('songs.readyToUpload', { name: artworkChange.file.name })}
                </span>
              ) : artworkChange.kind === 'remove' ? (
                <span role="status" aria-live="polite" className={styles.artworkPendingBadge}>
                  {t('songs.artworkRemovePending')}
                </span>
              ) : (
                <p className={styles.artworkHint}>
                  {t('songs.artworkDropHint')}
                </p>
              )}
            </div>
          </div>
        </div>

        <div className={styles.metaField}>
          <label htmlFor={titleInputId} className={styles.metaLabel}>
            {t('songs.songTitleField')}
          </label>
          <input
            id={titleInputId}
            type="text"
            className={styles.metaInput}
            value={songTitle}
            maxLength={200}
            placeholder={classic ? t('songs.exampleTitle') : undefined}
            autoFocus
            onChange={(e) => setSongTitle(e.target.value)}
          />
        </div>

        <div className={styles.metaField}>
          <label htmlFor={artistInputId} className={styles.metaLabel}>
            {t('ui.artist')}
          </label>
          <input
            id={artistInputId}
            type="text"
            className={styles.metaInput}
            value={artist}
            maxLength={200}
            placeholder={classic ? t('songs.exampleArtist') : undefined}
            onChange={(e) => setArtist(e.target.value)}
          />
        </div>

        <div className={styles.metaField}>
          <label htmlFor={albumInputId} className={styles.metaLabel}>
            {t('songs.albumOptional')}
          </label>
          <input
            id={albumInputId}
            type="text"
            className={styles.metaInput}
            value={album}
            maxLength={200}
            placeholder={classic ? t('songs.exampleAlbum') : undefined}
            onChange={(e) => setAlbum(e.target.value)}
          />
        </div>

        {error && (
          <div role="alert" className={styles.metaError}>
            {error}
          </div>
        )}

        <div className={`${styles.metaSourceNote} mono-tabular`}>
          {t('songs.sourceFile', { name: job.original_filename })}
        </div>
      </form>
    </ModalDialog>
  );
}
