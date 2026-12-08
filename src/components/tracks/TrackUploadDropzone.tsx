import { useId, useState } from 'react';
import { hasAcceptedExtension, useTauriFileDrop } from '../../hooks/useTauriFileDrop';
import { usePractice } from '../../state/store';
import type { OutputFormat, SeparationMode, TrackUploadOptions } from '../../tracks/types';
import { Button, Card } from '../ui/Primitives';
import styles from '../../pages/TrackExtractionPage.module.css';

interface TrackUploadDropzoneProps {
  readonly isUploading: boolean;
  readonly isEngineReady: boolean;
  readonly errorMessage: string | null;
  readonly onSubmit: (file: File, options: TrackUploadOptions) => void;
}

const ACCEPTED_AUDIO_EXTENSIONS = [
  '.mp3',
  '.wav',
  '.flac',
  '.ogg',
  '.oga',
  '.opus',
  '.m4a',
  '.mp4',
] as const;

const ACCEPTED_EXTENSIONS =
  '.mp3,.wav,.flac,.ogg,.oga,.opus,.m4a,.mp4,audio/mpeg,audio/wav,audio/flac,audio/x-flac,audio/ogg,audio/opus,audio/mp4,video/mp4';

const MODE_OPTIONS: readonly {
  readonly value: SeparationMode;
  readonly title: string;
  readonly detail: string;
}[] = [
  {
    value: 'ensemble',
    title: 'Studio Ensemble',
    detail: 'MDX-Net HQ4 vocal removal + HT-Demucs 6-stem instruments',
  },
  {
    value: 'fast_6stem',
    title: 'Fast 6-Stem',
    detail: 'Single-pass HT-Demucs 6-stem (~1 min per song on Apple Silicon)',
  },
  {
    value: 'ultra_roformer',
    title: 'Ultra BS-RoFormer',
    detail: 'Maximum vocal isolation via BS-RoFormer + HT-Demucs 6-stem',
  },
];

export function TrackUploadDropzone({
  isUploading,
  isEngineReady,
  errorMessage,
  onSubmit,
}: TrackUploadDropzoneProps) {
  const fileInputId = useId();
  const modeHintId = useId();
  const guitarHintId = useId();
  const formatSelectId = useId();
  const splitCheckboxId = useId();

  const { data, updateTrackStudioPrefs } = usePractice();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);
  const mode = data.trackStudio.defaultSeparationMode;
  const outputFormat = data.trackStudio.defaultOutputFormat;
  const splitGuitar = data.trackStudio.defaultSplitGuitar;

  const acceptAudioFile = (file: File | null) => {
    if (!file) return;
    if (!hasAcceptedExtension(file.name, ACCEPTED_AUDIO_EXTENSIONS)) {
      setDropError(
        `Unsupported file "${file.name}". Please choose an MP3, WAV, FLAC, OGG, Opus, M4A, or MP4 file.`,
      );
      return;
    }
    setDropError(null);
    setSelectedFile(file);
  };

  useTauriFileDrop({
    enabled: !isUploading,
    acceptedExtensions: ACCEPTED_AUDIO_EXTENSIONS,
    onFileDrop: (file) => acceptAudioFile(file),
    onRejectedFile: (fileName) =>
      setDropError(
        `Unsupported file "${fileName}". Please drop an MP3, WAV, FLAC, OGG, Opus, M4A, or MP4 file.`,
      ),
    onError: (message) => setDropError(message),
    onDragActiveChange: setIsDragOver,
  });

  const handleFileChange = (fileList: FileList | null) => {
    acceptAudioFile(fileList?.[0] ?? null);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragOver(false);
    handleFileChange(event.dataTransfer.files);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setIsDragOver(false);
  };

  const handleFormSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedFile || isUploading || !isEngineReady) return;
    onSubmit(selectedFile, { mode, outputFormat, splitGuitar });
  };

  const visibleError = dropError ?? errorMessage;

  return (
    <Card>
      <form className={styles.uploadForm} onSubmit={handleFormSubmit}>
        <div
          className={`${styles.fileDrop} ${isDragOver || selectedFile ? styles.fileDropActive : ''}`}
          onDragOver={(event) => {
            event.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <input
            id={fileInputId}
            type="file"
            accept={ACCEPTED_EXTENSIONS}
            className="sr-only"
            onChange={(event) => {
              handleFileChange(event.target.files);
              event.target.value = '';
            }}
          />
          <span className={`material-symbols-outlined ${styles.dropIcon}`} aria-hidden="true">
            {selectedFile ? 'audio_file' : 'upload_file'}
          </span>
          {selectedFile ? (
            <>
              <span className={styles.dropTitle}>{selectedFile.name}</span>
              <span className={`${styles.dropSub} mono-tabular`}>
                {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB &middot; ready to separate
              </span>
            </>
          ) : (
            <>
              <span className={styles.dropTitle}>Drop an MP3, WAV, FLAC, OGG, Opus, or MP4 track here</span>
              <span className={styles.dropSub}>
                Audio is decoded locally and saved to your portable Desktop data folder
              </span>
            </>
          )}
          <label htmlFor={fileInputId} className={styles.browseLabel}>
            <span className="material-symbols-outlined" aria-hidden="true">
              folder_open
            </span>
            <span>{selectedFile ? 'Change File' : 'Browse Files'}</span>
          </label>
        </div>

        <fieldset className={styles.fieldset}>
          <legend className="sr-only">Separation options</legend>

          <div>
            <span className={styles.sectionLabel} id={modeHintId}>
              Separation Pipeline
            </span>
            <div className={styles.modeGrid} role="radiogroup" aria-labelledby={modeHintId}>
              {MODE_OPTIONS.map((option) => (
                <label
                  key={option.value}
                  className={`${styles.modeCard} ${mode === option.value ? styles.modeCardActive : ''}`}
                >
                  <input
                    type="radio"
                    name="separation-mode"
                    value={option.value}
                    checked={mode === option.value}
                    onChange={() =>
                      updateTrackStudioPrefs({ defaultSeparationMode: option.value })
                    }
                  />
                  <span className={styles.modeCardCopy}>
                    <strong>{option.title}</strong>
                    <small>{option.detail}</small>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className={styles.fieldRow}>
            <div className={styles.fieldGroup}>
              <label className={styles.sectionLabel} htmlFor={formatSelectId}>
                Export Format
              </label>
              <select
                id={formatSelectId}
                value={outputFormat}
                onChange={(event) =>
                  updateTrackStudioPrefs({
                    defaultOutputFormat: event.target.value as OutputFormat,
                  })
                }
              >
                <option value="wav">WAV — Lossless 16-bit PCM</option>
                <option value="mp3">MP3 — 320 kbps High Quality</option>
              </select>
            </div>

            <div className={styles.fieldGroup}>
              <span className={styles.sectionLabel}>Guitar Sub-Splitting</span>
              <span id={guitarHintId} className={styles.fieldHint}>
                Splits the isolated guitar stem into Lead Guitar and Rhythm Guitar using mid/side + spectral salience.
              </span>
              <label className={styles.checkboxLabel} htmlFor={splitCheckboxId}>
                <input
                  id={splitCheckboxId}
                  type="checkbox"
                  className={styles.accentCheckbox}
                  checked={splitGuitar}
                  aria-describedby={guitarHintId}
                  onChange={(event) =>
                    updateTrackStudioPrefs({ defaultSplitGuitar: event.target.checked })
                  }
                />
                <span>Extract Lead &amp; Rhythm Guitar tracks</span>
              </label>
            </div>
          </div>
        </fieldset>

        {visibleError && (
          <div role="alert" className={styles.errorBox}>
            <span className="material-symbols-outlined" aria-hidden="true">
              error
            </span>
            <span>{visibleError}</span>
          </div>
        )}

        <div className={styles.formFooter}>
          <Button
            type="submit"
            variant="primary"
            icon="auto_awesome"
            disabled={!selectedFile || isUploading || !isEngineReady}
          >
            {isUploading ? 'Uploading…' : 'Extract Tracks'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
