import { useEffect, useId, useRef, useState } from 'react';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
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
    onRejectedFile: () => setError('Artwork must be a JPG, PNG, or WebP image.'),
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
      setError(err instanceof Error ? err.message : 'Failed to save track metadata.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <ModalDialog
      open
      dismissible={!isSaving}
      title="Edit Song Metadata"
      onClose={handleSafeClose}
      footer={
        <>
          <Button variant="secondary" disabled={isSaving} onClick={handleSafeClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" disabled={isSaving}>
            {isSaving ? 'Saving…' : 'Save Metadata'}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.metaForm} onSubmit={(e) => void handleSubmit(e)}>
        <div className={styles.metaField}>
          <span className={styles.metaLabel}>Cover Artwork</span>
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
              aria-label={hasVisibleArtwork ? 'Replace cover artwork' : 'Choose cover artwork'}
              onClick={() => fileInputRef.current?.click()}
            >
              {displayedArtworkSrc ? (
                <img
                  src={displayedArtworkSrc}
                  alt="Song cover artwork preview"
                  className={styles.artworkPreviewImg}
                  onError={() => {
                    if (artworkChange.kind === 'upload') {
                      setError('The selected image could not be decoded. Please choose a valid JPG, PNG, or WebP file.');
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
                aria-label="Choose cover artwork image"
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
                  {hasVisibleArtwork ? 'Replace Artwork' : 'Add Artwork'}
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
                    Remove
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
                  Ready to upload: {artworkChange.file.name}
                </span>
              ) : artworkChange.kind === 'remove' ? (
                <span role="status" aria-live="polite" className={styles.artworkPendingBadge}>
                  Artwork will be removed on save
                </span>
              ) : (
                <p className={styles.artworkHint}>
                  Drop an image here or browse · JPG, PNG, or WebP (max 10 MB)
                </p>
              )}
            </div>
          </div>
        </div>

        <div className={styles.metaField}>
          <label htmlFor={titleInputId} className={styles.metaLabel}>
            Song Title
          </label>
          <input
            id={titleInputId}
            type="text"
            className={styles.metaInput}
            value={songTitle}
            maxLength={200}
            placeholder={classic ? 'e.g. The Trooper' : undefined}
            autoFocus
            onChange={(e) => setSongTitle(e.target.value)}
          />
        </div>

        <div className={styles.metaField}>
          <label htmlFor={artistInputId} className={styles.metaLabel}>
            Artist
          </label>
          <input
            id={artistInputId}
            type="text"
            className={styles.metaInput}
            value={artist}
            maxLength={200}
            placeholder={classic ? 'e.g. Iron Maiden' : undefined}
            onChange={(e) => setArtist(e.target.value)}
          />
        </div>

        <div className={styles.metaField}>
          <label htmlFor={albumInputId} className={styles.metaLabel}>
            Album (optional)
          </label>
          <input
            id={albumInputId}
            type="text"
            className={styles.metaInput}
            value={album}
            maxLength={200}
            placeholder={classic ? 'e.g. Piece of Mind' : undefined}
            onChange={(e) => setAlbum(e.target.value)}
          />
        </div>

        {error && (
          <div role="alert" className={styles.metaError}>
            {error}
          </div>
        )}

        <div className={`${styles.metaSourceNote} mono-tabular`}>
          Source file: {job.original_filename}
        </div>
      </form>
    </ModalDialog>
  );
}
