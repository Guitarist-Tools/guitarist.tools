import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
import { useId, useState } from 'react';
import { hasAcceptedExtension, useTauriFileDrop } from '../../hooks/useTauriFileDrop';
import { usePractice } from '../../state/store';
import {
  getSeparationModelSubtitle,
  isStudioSeparationSelection,
  resolveEffectiveSeparationMode,
  resolveStudioSeparationMode,
} from '../../tracks/separationModes';
import type { OutputFormat, SeparationMode, TrackUploadOptions } from '../../tracks/types';
import { Badge, Button, Card } from '../ui/Primitives';
import { SeparationTradeoffsTooltip } from './SeparationTradeoffsTooltip';
import styles from '../../pages/TrackExtractionPage.module.css';

interface TrackUploadDropzoneProps {
  readonly isUploading: boolean;
  readonly isEngineReady: boolean;
  readonly supportsSixStemRoformer?: boolean;
  readonly supportsStemFission?: boolean;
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

const AUDIO_FORMAT_LIST = ACCEPTED_AUDIO_EXTENSIONS.map((extension) => extension.slice(1).toUpperCase()).join(', ');

interface UploadModeOption {
  readonly value: SeparationMode;
  readonly titleKey: TranslationKey;
  readonly detailKey: TranslationKey;
  readonly recommended?: boolean;
}

function resolveStudioDetailKey(studioMode: SeparationMode): TranslationKey {
  if (studioMode === 'stem_fission') return 'songs.studioDetail';
  if (studioMode === 'ultra_roformer_6s') return 'songs.roformerSixStemDetail';
  return 'songs.ensembleDetail';
}

function buildModeOptions(studioMode: SeparationMode): readonly UploadModeOption[] {
  return [
    {
      value: 'fast_6stem',
      titleKey: 'songs.modeFastTitle',
      detailKey: 'songs.fastDetail',
    },
    {
      value: studioMode,
      titleKey: 'songs.modeStudioTitle',
      detailKey: resolveStudioDetailKey(studioMode),
      recommended: true,
    },
  ];
}

export function TrackUploadDropzone({
  isUploading,
  isEngineReady,
  supportsSixStemRoformer = true,
  supportsStemFission = true,
  errorMessage,
  onSubmit,
}: TrackUploadDropzoneProps) {
  const { t } = useI18n();
  const fileInputId = useId();
  const modeHintId = useId();
  const formatSelectId = useId();
  const splitCheckboxId = useId();

  const { data, updateTrackStudioPrefs } = usePractice();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);

  const studioMode = resolveStudioSeparationMode(supportsStemFission, supportsSixStemRoformer);
  const mode = resolveEffectiveSeparationMode(
    data.trackStudio.defaultSeparationMode,
    supportsSixStemRoformer,
    supportsStemFission,
  );
  const outputFormat = data.trackStudio.defaultOutputFormat;
  const splitGuitar = data.trackStudio.defaultSplitGuitar;
  const isStudioSelected = isStudioSeparationSelection(mode);
  const modeOptions = buildModeOptions(studioMode);

  const acceptAudioFile = (file: File | null) => {
    if (!file) return;
    if (!hasAcceptedExtension(file.name, ACCEPTED_AUDIO_EXTENSIONS)) {
      setDropError(
        t('songs.invalidFormat', { name: file.name, formats: AUDIO_FORMAT_LIST }),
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
        t('songs.invalidFormat', { name: fileName, formats: AUDIO_FORMAT_LIST }),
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
                {t('songs.sizeMb', { mb: (selectedFile.size / (1024 * 1024)).toFixed(2) })}
              </span>
            </>
          ) : (
            <>
              <span className={styles.dropTitle}>{t('songs.dropRecording')}</span>
              <span className={styles.dropSub}>{AUDIO_FORMAT_LIST}</span>
            </>
          )}
          <label htmlFor={fileInputId} className={styles.browseLabel}>
            <span className="material-symbols-outlined" aria-hidden="true">
              folder_open
            </span>
            <span>{selectedFile ? t('songs.changeFile') : t('songs.browseFiles')}</span>
          </label>
        </div>

        <fieldset className={styles.fieldset}>
          <legend className="sr-only">{t('songs.separationOptions')}</legend>

          <div>
            <div className={styles.sectionLabelRow}>
              <span className={styles.sectionLabel} id={modeHintId}>
                {t('songs.separationModel')}
              </span>
              <SeparationTradeoffsTooltip
                supportsSixStemRoformer={supportsSixStemRoformer}
                supportsStemFission={supportsStemFission}
              />
            </div>
            <div className={styles.modeGrid} role="radiogroup" aria-labelledby={modeHintId}>
              {modeOptions.map((option) => {
                const isSelected =
                  option.value === 'fast_6stem' ? !isStudioSelected : isStudioSelected;
                return (
                  <label
                    key={option.value}
                    className={`${styles.modeCard} ${isSelected ? styles.modeCardActive : ''}`}
                  >
                    <input
                      type="radio"
                      name="separation-mode"
                      value={option.value}
                      checked={isSelected}
                      onChange={() =>
                        updateTrackStudioPrefs({ defaultSeparationMode: option.value })
                      }
                    />
                    <span className={styles.modeCardCopy}>
                      <span className={styles.modeCardHeading}>
                        <strong>{t(option.titleKey)}</strong>
                        {option.recommended && (
                          <Badge tone="accent">{t('songs.recommendedBadge')}</Badge>
                        )}
                      </span>
                      <span className={styles.modeModelSubtitle}>
                        {getSeparationModelSubtitle(option.value)}
                      </span>
                      <small>{t(option.detailKey)}</small>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className={styles.fieldRow}>
            <div className={styles.fieldGroup}>
              <label className={styles.sectionLabel} htmlFor={formatSelectId}>
                {t('songs.exportFormat')}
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
                <option value="wav">{t('songs.formatWav')}</option>
                <option value="mp3">{t('songs.formatMp3')}</option>
              </select>
            </div>

            <div className={styles.fieldGroup}>
              <span className={styles.sectionLabel}>{t('songs.guitarTracks')}</span>
              <label className={styles.checkboxLabel} htmlFor={splitCheckboxId}>
                <input
                  id={splitCheckboxId}
                  type="checkbox"
                  className={styles.accentCheckbox}
                  checked={splitGuitar}
                  onChange={(event) =>
                    updateTrackStudioPrefs({ defaultSplitGuitar: event.target.checked })
                  }
                />
                <span>{t('songs.splitGuitar')}</span>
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
            {isUploading ? t('songs.uploading') : t('songs.extract')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
