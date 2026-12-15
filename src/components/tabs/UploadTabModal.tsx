import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { InstrumentFamily } from '../../domain/modes/types';
import {
  parseAsciiTabToBars,
  recomputeBarsMidiForTuning,
  type TabTrackRole,
} from '../../domain/tabModel';
import {
  createUid,
  getFolderBreadcrumbs,
  type CustomTabDocument,
  type TabEditorTrack,
  type TabFolder,
} from '../../domain/tabBuilder';
import {
  formatTuningShortName,
  getDefaultTuningForStringCount,
  sameTuning,
  inferTuningInstrument,
  normalizeGuitarTuning,
  resolveTuningForTabRole,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import {
  GEMINI_TAB_MODEL,
  GeminiKeyRequiredError,
  resolveImportedBpm,
  type PdfImportProgress,
} from '../../audio/pdfTabImporter';
import {
  importTabFromFile,
  isSupportedTabFileName,
  SUPPORTED_TAB_FILE_ACCEPT,
  type ImportedTabTrack,
} from '../../audio/tabImport';
import { detectTabTuning, type TabTuningDetection } from '../../audio/tabImport/tabTuningDetection';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
import { useTauriFileDrop } from '../../hooks/useTauriFileDrop';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { useNavigationGuard } from '../../state/navigationGuard';
import { usePractice } from '../../state/store';
import { Button, ModalDialog, SegmentedControl } from '../ui/Primitives';
import { TabImportPreview } from './TabImportPreview';
import { TabTuningControl } from './TabTuningControl';
import styles from './UploadTabModal.module.css';

interface TrackRoleOption {
  value: TabTrackRole;
  label: TranslationKey;
  defaultName: string;
  icon: string;
}

const ACCEPTED_TAB_EXTENSIONS = [
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gp',
  '.gpx',
  '.xml',
  '.musicxml',
] as const;

const TRACK_ROLE_OPTIONS: readonly TrackRoleOption[] = [
  { value: 'rhythm', label: 'tabs.rhythm', defaultName: 'Rhythm Guitar', icon: 'graphic_eq' },
  { value: 'lead', label: 'ui.lead', defaultName: 'Lead Guitar', icon: 'bolt' },
  { value: 'solo', label: 'ui.solo', defaultName: 'Solo Section', icon: 'auto_awesome' },
  { value: 'clean', label: 'ui.clean', defaultName: 'Clean / Intro', icon: 'music_note' },
  { value: 'bass', label: 'settings.workspace.bass', defaultName: 'Bass', icon: 'waves' },
  { value: 'custom', label: 'settings.tuning.custom', defaultName: 'Custom Track', icon: 'tune' },
];

function formatFolderOptionPath(root: string, folders: readonly TabFolder[], folderId: string): string {
  const trail = getFolderBreadcrumbs(folders, folderId);
  return [root, ...trail.map((f) => f.name)].join(' / ');
}

export interface UploadTabModalProps {
  open: boolean;
  defaultFolderId: string | null;
  folders: readonly TabFolder[];
  onClose: () => void;
  onImported: (doc: CustomTabDocument) => void;
}

/** Modal to upload & parse a tab PDF or paste ASCII into an editable tab inside any library folder. */
export function UploadTabModal({
  open,
  defaultFolderId,
  folders,
  onClose,
  onImported,
}: UploadTabModalProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { guardAction } = useNavigationGuard();
  const { data } = usePractice();
  const mode = useWorkspaceMode();
  const idPrefix = useId();

  const [targetFolderId, setTargetFolderId] = useState<string>(defaultFolderId ?? '');
  const [songTitle, setSongTitle] = useState('');
  const [songArtist, setSongArtist] = useState('');
  const [nameOverride, setTrackName] = useState<string | null>(null);
  const [roleOverride, setTrackRole] = useState<TabTrackRole | null>(null);
  const [bpmInput, setBpmInput] = useState('');
  const [manualTuning, setTabTuning] = useState<GuitarTuningConfig>();
  const [preview, setPreview] = useState<{ file: File; result: TabTuningDetection }>();

  const [sourceMode, setSourceMode] = useState<'pdf' | 'ascii'>('pdf');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [asciiInput, setAsciiInput] = useState('');

  const visualFile = open && sourceMode === 'pdf' && selectedFile &&
    (/\.(pdf|png|jpe?g|webp)$/i.test(selectedFile.name) || /^(application\/pdf|image\/)/.test(selectedFile.type))
    ? selectedFile : null;
  const tuningRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (visualFile) tuningRow.current?.scrollIntoView({ block: 'nearest' });
  }, [visualFile]);

  const detection = preview && preview.file === visualFile ? preview.result : undefined;
  const inspecting = Boolean(visualFile && !detection);
  const workspaceTuning = normalizeGuitarTuning(data.guitarTuning, mode.instrument.id);
  const detected = detection?.conflict ? undefined : detection?.tuning;
  const tabTuning = manualTuning ?? detected ?? (detection?.stringCount && detection.stringCount !== workspaceTuning.stringCount
    ? getDefaultTuningForStringCount(detection.stringCount, detection.stringCount === 6 ? mode.instrument.id : undefined)
    : workspaceTuning);
  const bass = inferTuningInstrument(tabTuning) === 'bass';
  const trackRole = roleOverride ?? (bass ? 'bass' : 'rhythm');
  const trackName = nameOverride ?? (bass ? 'Bass' : 'Rhythm Guitar');
  const conflict = detection?.conflict || (detected
    ? !sameTuning(detected, tabTuning)
    : Boolean(detection?.stringCount && detection.stringCount !== tabTuning.stringCount));

  useEffect(() => {
    if (!visualFile) return;
    const controller = new AbortController();
    const { signal } = controller;
    void detectTabTuning(visualFile, mode.instrument.id, signal)
      .catch(() => ({}))
      .then(result => {
        if (!signal.aborted) setPreview({ file: visualFile, result });
      });
    return () => controller.abort();
  }, [visualFile, mode.instrument.id]);

  const selectTuning = (next: GuitarTuningConfig, useDetected = false) => {
    if (inferTuningInstrument(next) !== inferTuningInstrument(tabTuning)) {
      setTrackRole(null);
      if (TRACK_ROLE_OPTIONS.some(opt => opt.defaultName === nameOverride)) setTrackName(null);
    }
    setTabTuning(useDetected ? undefined : next);
  };

  const [isParsing, setIsParsing] = useState(false);
  const [progress, setProgress] = useState<PdfImportProgress | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isParsing) return;
    const started = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [isParsing]);

  const acceptTabFile = (file: File | null) => {
    setError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const ok =
      file.type === 'application/pdf' ||
      file.type.startsWith('image/') ||
      isSupportedTabFileName(file.name);
    if (!ok) {
      setError(t('ui.tabFiles'));
      return;
    }
    setSelectedFile(file);
    if (!songTitle || songTitle === selectedFile?.name.replace(/\.[^.]+$/, '')) setSongTitle(file.name.replace(/\.(pdf|png|jpe?g|webp|gp|gpx|musicxml|xml)$/i, ''));
  };

  const handleDropPdf = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    acceptTabFile(file);
  };

  useTauriFileDrop({
    enabled: open && sourceMode === 'pdf' && !isParsing,
    acceptedExtensions: ACCEPTED_TAB_EXTENSIONS,
    onFileDrop: (file) => acceptTabFile(file),
    onRejectedFile: () => setError(t('ui.tabFiles')),
    onError: (message) => setError(message),
    onDragActiveChange: setIsDraggingFile,
  });

  const handleRoleChange = (role: TabTrackRole) => {
    setTrackRole(role);
    const matched = TRACK_ROLE_OPTIONS.find((opt) => opt.value === role);
    if (matched) setTrackName(matched.defaultName);
    const nextTuning = resolveTuningForTabRole(role, tabTuning, data.guitarTuning);
    if (nextTuning !== tabTuning) setTabTuning(nextTuning);
  };

  const handleImport = async () => {
    setError(null);
    const precheckBpm = resolveImportedBpm(bpmInput);
    if ('error' in precheckBpm) {
      setError(precheckBpm.error);
      return;
    }

    const geminiApiKey = data.geminiApiKey?.trim() || undefined;

    let ascii: string;
    let parsedBars: ReturnType<typeof parseAsciiTabToBars> | null = null;
    let detectedBpm: number | undefined;
    let detectedTitle: string | undefined;
    let detectedArtist: string | undefined;
    let detectedTuning: GuitarTuningConfig | undefined;
    let detectedInstrument: InstrumentFamily | undefined;
    let importedTracks: readonly ImportedTabTrack[] | undefined;
    let sourceFileName: string | undefined;

    try {
      setIsParsing(true);
      setElapsedSec(0);
      setProgress({ phase: 'encoding', message: t('ui.importing'), logs: [] });

      if (sourceMode === 'pdf') {
        if (!selectedFile) {
          setError(t('ui.tabFiles'));
          return;
        }
        sourceFileName = selectedFile.name;
        const preferredInstrument: InstrumentFamily = inferTuningInstrument(tabTuning);
        const result = await importTabFromFile(
          selectedFile,
          geminiApiKey,
          setProgress,
          preferredInstrument,
          tabTuning,
        );
        ascii = result.ascii;
        parsedBars = result.bars;
        detectedBpm = result.bpm;
        detectedTitle = result.title;
        detectedArtist = result.artist;
        detectedTuning = result.tuning;
        detectedInstrument = result.instrument;
        importedTracks = result.tracks;
      } else {
        ascii = asciiInput.trim();
        if (!ascii) {
          setError(t('ui.pasteStrings', { count: tabTuning.stringCount }));
          return;
        }
      }

      const resolvedBpm = resolveImportedBpm(bpmInput, detectedBpm);
      if ('error' in resolvedBpm) {
        setError(resolvedBpm.error);
        return;
      }

      const effectiveTuning = detectedTuning ?? tabTuning;
      const rawBars =
        parsedBars && parsedBars.length > 0 ? parsedBars : parseAsciiTabToBars(ascii, effectiveTuning);
      const bars = recomputeBarsMidiForTuning(rawBars, effectiveTuning);
      if (bars.length === 0) {
        setError(t('ui.noBars', { count: effectiveTuning.stringCount }));
        return;
      }

      const now = new Date().toISOString();
      const finalTitle =
        songTitle.trim() ||
        detectedTitle ||
        selectedFile?.name.replace(/\.(pdf|png|jpe?g|webp|gp|gpx|musicxml|xml)$/i, '') ||
        'Untitled Tab';

      // Preserve all fretted tracks when importing multi-track Guitar Pro / MusicXML files
      const multiTracks: TabEditorTrack[] | undefined =
        importedTracks && importedTracks.length > 1
          ? importedTracks
              .filter((trk) => trk.bars.length > 0)
              .map((trk) => ({
                id: createUid('trk'),
                name: trk.name,
                role: trk.role,
                instrument: trk.instrument,
                tuning: trk.tuning,
                bars: recomputeBarsMidiForTuning(trk.bars, trk.tuning),
                volume: 0.9,
              }))
          : undefined;
      const effectiveInstrument: InstrumentFamily =
        detectedInstrument ?? inferTuningInstrument(effectiveTuning);
      const primaryMultiTrack =
        multiTracks && multiTracks.length > 1
          ? (multiTracks.find(
              (trk) =>
                trk.tuning?.stringCount === effectiveTuning.stringCount &&
                trk.instrument === effectiveInstrument,
            ) ?? multiTracks[0]!)
          : undefined;

      const resolvedRole: TabTrackRole =
        primaryMultiTrack?.role ??
        (effectiveInstrument === 'bass'
          ? 'bass'
          : trackRole === 'bass'
            ? 'rhythm'
            : trackRole);
      const trimmedTrackName = trackName.trim();
      const isUntouchedDefaultName = TRACK_ROLE_OPTIONS.some(
        (opt) => opt.defaultName.toLowerCase() === trimmedTrackName.toLowerCase(),
      );
      const defaultNameForResolvedRole =
        TRACK_ROLE_OPTIONS.find((opt) => opt.value === resolvedRole)?.defaultName ??
        (resolvedRole === 'bass' ? 'Bass' : 'Guitar Track');
      const resolvedTrackName =
        primaryMultiTrack?.name ??
        (!trimmedTrackName || (isUntouchedDefaultName && resolvedRole !== trackRole)
          ? defaultNameForResolvedRole
          : trimmedTrackName);

      const freshDoc: CustomTabDocument = {
        id: createUid('tabdoc'),
        title: finalTitle,
        artist: songArtist.trim() || detectedArtist || formatTuningShortName(effectiveTuning),
        folderId: targetFolderId || null,
        bpm: resolvedBpm.bpm,
        tuning: primaryMultiTrack?.tuning ?? effectiveTuning,
        role: resolvedRole,
        trackName: resolvedTrackName,
        ...(sourceFileName ? { sourceFileName } : {}),
        bars: primaryMultiTrack?.bars ?? bars,
        ...(multiTracks && multiTracks.length > 1 && primaryMultiTrack
          ? { tracks: multiTracks, activeTrackId: primaryMultiTrack.id }
          : {}),
        createdAt: now,
        updatedAt: now,
      };

      onImported(freshDoc);
      onClose();
    } catch (err) {
      if (err instanceof GeminiKeyRequiredError) {
        setProgress(null);
        setError(t('ui.geminiRequired'));
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setIsParsing(false);
    }
  };

  const bpmHelpId = `${idPrefix}-bpm-help`;
  const folderSelectId = `${idPrefix}-folder-select`;

  return (
    <ModalDialog
      open={open}
      title={t('tabs.uploadTab')}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="upload_file" disabled={isParsing || inspecting} onClick={() => void handleImport()}>
            {isParsing
              ? progress?.phase === 'streaming'
                ? t('ui.receiving')
                : t('ui.importing')
              : t('ui.importTab')}
          </Button>
        </>
      }
    >
      <div ref={tuningRow} className={styles.row}>
        <SegmentedControl<'pdf' | 'ascii'>
          ariaLabel={t('ui.tabSource')}
          value={sourceMode}
          onChange={setSourceMode}
          options={[
            { value: 'pdf', label: t('ui.chooseFile') },
            { value: 'ascii', label: t('ui.pasteAscii') },
          ]}
        />
        <TabTuningControl value={tabTuning} onChange={selectTuning} showLabel />
      </div>
      {visualFile && (
        <TabImportPreview
          detection={detection}
          conflict={conflict}
          onUseSuggestion={() => detected && selectTuning(detected, true)}
        />
      )}

      <div className={styles.field}>
        <label htmlFor={folderSelectId}>{t('ui.folderPath')}</label>
        <select
          id={folderSelectId}
          name="targetFolder"
          className={styles.brandedSelect}
          value={targetFolderId}
          onChange={(e) => setTargetFolderId(e.target.value)}
        >
          <option value="">{t('tabs.myTabs')}</option>
          {folders.map((folder) => (
            <option key={folder.id} value={folder.id}>
              {formatFolderOptionPath(t('tabs.myTabs'), folders, folder.id)}
            </option>
          ))}
        </select>
      </div>

      <div className={styles.gridTwo}>
        <label className={styles.field}>
          <span>
            {t('ui.tabName')} <span className={styles.optionalTag}>({t('ui.optional')})</span>
          </span>
          <input
            type="text"
            name="songTitle"
            value={songTitle}
            onChange={(e) => setSongTitle(e.target.value)}
            placeholder={sourceMode === 'pdf' ? t('ui.fromFile') : t('tabs.titleInput')}
          />
        </label>
        <label className={styles.field}>
          <span>
            {t('ui.artist')} <span className={styles.optionalTag}>({t('ui.optional')})</span>
          </span>
          <input
            type="text"
            name="songArtist"
            value={songArtist}
            onChange={(e) => setSongArtist(e.target.value)}
            placeholder={sourceMode === 'pdf' ? t('ui.fromFile') : t('ui.artist')}
          />
        </label>
      </div>

      <fieldset className={styles.partFieldset}>
        <legend className={styles.partLegend}>{t('ui.trackPart')}</legend>
        <div className={styles.partGrid}>
          {TRACK_ROLE_OPTIONS.map((opt) => {
            const radioId = `${idPrefix}-role-${opt.value}`;
            return (
              <div key={opt.value} className={styles.partOption}>
                <input
                  id={radioId}
                  type="radio"
                  name={`${idPrefix}-trackRole`}
                  value={opt.value}
                  checked={trackRole === opt.value}
                  onChange={() => handleRoleChange(opt.value)}
                  className={styles.partRadio}
                />
                <label htmlFor={radioId} className={styles.partChip}>
                  <span className={`material-symbols-outlined ${styles.partChipIcon}`} aria-hidden="true">
                    {opt.icon}
                  </span>
                  <span>{t(opt.label)}</span>
                </label>
              </div>
            );
          })}
        </div>
      </fieldset>

      <div className={styles.gridTwo}>
        <label className={styles.field}>
          <span>{t('ui.trackName')}</span>
          <input
            type="text"
            name="trackName"
            value={trackName}
            onChange={(e) => setTrackName(e.target.value)}
          />
        </label>

        <label className={styles.field}>
          <span>
            BPM <span className={styles.optionalTag}>({t('ui.optional')})</span>
          </span>
          <input
            type="text"
            name="baseBpm"
            inputMode="numeric"
            pattern="\d{2,3}"
            value={bpmInput}
            onChange={(e) => {
              setBpmInput(e.target.value);
              if (error) setError(null);
            }}
            placeholder={sourceMode === 'pdf' ? t('ui.fromFile') : 'e.g. 140'}
            aria-describedby={bpmHelpId}
            aria-invalid={error?.includes('BPM') ? 'true' : undefined}
          />
          <span id={bpmHelpId} className={styles.fieldHint}>
            {t(sourceMode === 'pdf' ? 'ui.fileTempo' : 'ui.asciiTempo')}
          </span>
        </label>
      </div>

      {sourceMode === 'pdf' ? (
        <>
          <input
            ref={fileInputRef}
            type="file"
            name="tabPdf"
            accept={SUPPORTED_TAB_FILE_ACCEPT}
            hidden
            aria-label={t('tabs.uploadTab')}
            onChange={(e) => {
              acceptTabFile(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className={`${styles.fileDrop} ${isDraggingFile ? styles.fileDropActive : ''}`}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingFile(true);
            }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
              setIsDraggingFile(false);
            }}
            onDrop={handleDropPdf}
          >
            <span
              className={`material-symbols-outlined ${styles.fileDropIcon}`}
              aria-hidden="true"
            >
              upload_file
            </span>
            {selectedFile ? (
              <>
                <span className={styles.fileDropName}>{selectedFile.name}</span>
                <span className={styles.fileDropMeta}>
                  {(selectedFile.size / 1024).toFixed(0)} KB · {t('ui.replaceFile')}
                </span>
              </>
            ) : (
              <>
                <span>{t('ui.tabFiles')}</span>
                <span className={styles.fileDropMeta}>{ACCEPTED_TAB_EXTENSIONS.join(' · ')}</span>
              </>
            )}
          </button>

          <div className={styles.field}>
            <span className={styles.fieldHint}>
              {t('ui.offlineImport')}{' '}
              {data.geminiApiKey?.trim()
                ? t('ui.geminiImport', { model: GEMINI_TAB_MODEL })
                : t('ui.geminiRequired')}
            </span>
            <Link
              to="/settings#gemini"
              onClick={(event) => {
                if (
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey ||
                  event.button !== 0
                ) {
                  return;
                }
                event.preventDefault();
                guardAction(() => {
                  onClose();
                  navigate('/settings#gemini');
                });
              }}
              className={styles.settingsLink}
            >
              {t('nav.settings')} · {t('settings.gemini.title')}
            </Link>
          </div>
        </>
      ) : (
        <label className={styles.field}>
          <span>
            {t('ui.personalTab')} ·{' '}
            {t(inferTuningInstrument(tabTuning) === 'bass' ? 'settings.workspace.bass' : 'settings.workspace.guitar')} ·{' '}
            {t('settings.tuning.strings', { count: tabTuning.stringCount })}
          </span>
          <textarea
            rows={8}
            name="asciiTab"
            className="mono-tabular"
            value={asciiInput}
            onChange={(e) => setAsciiInput(e.target.value)}
            placeholder={
              inferTuningInstrument(tabTuning) === 'bass'
                ? `G|----------------|\nD|--------5---7---|\nA|----3---3---5---|\nE|0-0-------------|`
                : `e|----------------|\nB|----------------|\nG|----------------|\nD|--------5---7---|\nA|----3---3---5---|\nE|0-0-------------|`
            }
          />
        </label>
      )}

      {progress && (isParsing || error) && (
        <div className={styles.statusPanel} role="status" aria-live="polite">
          <div className={styles.statusTop}>
            <div className={styles.statusLeft}>
              <span
                className={[
                  styles.statusDot,
                  isParsing ? styles.statusDotLive : error ? styles.statusDotErr : styles.statusDotDone,
                ].join(' ')}
                aria-hidden="true"
              />
              <span className={styles.statusMessage}>{progress.message}</span>
            </div>
            <div className={`${styles.statusMeta} mono-tabular`}>
              {progress.model && <span className={styles.modelPill}>{progress.model}</span>}
              {typeof progress.charsReceived === 'number' && progress.charsReceived > 0 && (
                <span>
                  {(progress.charsReceived / 1024).toFixed(1)} KB
                  {progress.barsDetected ? ` ${t('tabs.barsDetected', { count: progress.barsDetected })}` : ''}
                </span>
              )}
              {isParsing && <span>{elapsedSec}s</span>}
            </div>
          </div>

          {progress.logs.length > 0 && (
            <ul className={`${styles.statusLog} mono-tabular`}>
              {progress.logs.slice(-4).map((line, idx) => (
                <li key={idx}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && (
        <div className={styles.errorBox} role="alert">
          {error}
        </div>
      )}
    </ModalDialog>
  );
}
