import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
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
  DEFAULT_BASS_TUNING_CONFIG,
  formatTuningShortName,
  inferTuningInstrument,
  normalizeGuitarTuning,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import {
  GEMINI_TAB_MODEL,
  resolveImportedBpm,
  type PdfImportProgress,
} from '../../audio/pdfTabImporter';
import {
  importTabFromFile,
  isSupportedTabFileName,
  SUPPORTED_TAB_FILE_ACCEPT,
  type ImportedTabTrack,
} from '../../audio/tabImport';
import { useTauriFileDrop } from '../../hooks/useTauriFileDrop';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { usePractice } from '../../state/store';
import { Button, ModalDialog, SegmentedControl } from '../ui/Primitives';
import { TabTuningControl } from './TabTuningControl';
import styles from './UploadTabModal.module.css';

interface TrackRoleOption {
  value: TabTrackRole;
  label: string;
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
  { value: 'rhythm', label: 'Rhythm', defaultName: 'Rhythm Guitar', icon: 'graphic_eq' },
  { value: 'lead', label: 'Lead', defaultName: 'Lead Guitar', icon: 'bolt' },
  { value: 'solo', label: 'Solo', defaultName: 'Solo Section', icon: 'auto_awesome' },
  { value: 'clean', label: 'Clean / Intro', defaultName: 'Clean / Intro', icon: 'music_note' },
  { value: 'bass', label: 'Bass', defaultName: 'Bass', icon: 'waves' },
  { value: 'custom', label: 'Custom', defaultName: 'Custom Track', icon: 'tune' },
];

function formatFolderOptionPath(folders: readonly TabFolder[], folderId: string): string {
  const trail = getFolderBreadcrumbs(folders, folderId);
  return ['My Tabs', ...trail.map((f) => f.name)].join(' / ');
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
  const { data } = usePractice();
  const mode = useWorkspaceMode();
  const idPrefix = useId();
  const isBassWorkspace = mode.instrument.id === 'bass';

  const [targetFolderId, setTargetFolderId] = useState<string>(defaultFolderId ?? '');
  const [songTitle, setSongTitle] = useState('');
  const [songArtist, setSongArtist] = useState('');
  const [trackName, setTrackName] = useState(() => (isBassWorkspace ? 'Bass' : 'Rhythm Guitar'));
  const [trackRole, setTrackRole] = useState<TabTrackRole>(() =>
    isBassWorkspace ? 'bass' : 'rhythm',
  );
  const [bpmInput, setBpmInput] = useState('');
  const [tabTuning, setTabTuning] = useState<GuitarTuningConfig>(() =>
    normalizeGuitarTuning(data.guitarTuning, mode.instrument.id),
  );

  const [sourceMode, setSourceMode] = useState<'pdf' | 'ascii'>('pdf');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [asciiInput, setAsciiInput] = useState('');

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
      setError('Please select a .pdf, tab image (.png / .jpg / .webp), Guitar Pro (.gp), or MusicXML (.musicxml / .xml) file.');
      return;
    }
    setSelectedFile(file);
    if (!songTitle) setSongTitle(file.name.replace(/\.(pdf|png|jpe?g|webp|gp|gpx|musicxml|xml)$/i, ''));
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
    onRejectedFile: () =>
      setError(
        'Please select a .pdf, tab image (.png / .jpg / .webp), Guitar Pro (.gp), or MusicXML (.musicxml / .xml) file.',
      ),
    onError: (message) => setError(message),
    onDragActiveChange: setIsDraggingFile,
  });

  const handleRoleChange = (role: TabTrackRole) => {
    setTrackRole(role);
    const matched = TRACK_ROLE_OPTIONS.find((opt) => opt.value === role);
    if (matched) setTrackName(matched.defaultName);
    if (role === 'bass' && inferTuningInstrument(tabTuning) !== 'bass') {
      setTabTuning(DEFAULT_BASS_TUNING_CONFIG);
    } else if (role !== 'bass' && role !== 'custom' && inferTuningInstrument(tabTuning) === 'bass') {
      setTabTuning(normalizeGuitarTuning(data.guitarTuning, 'guitar'));
    }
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
      setProgress({ phase: 'encoding', message: 'Preparing import…', logs: ['Preparing local zero-Python import…'] });

      if (sourceMode === 'pdf') {
        if (!selectedFile) {
          setError('Choose a tab file (.pdf, .gp, or .musicxml) to upload.');
          return;
        }
        sourceFileName = selectedFile.name;
        const preferredInstrument: InstrumentFamily =
          trackRole === 'bass' || inferTuningInstrument(tabTuning) === 'bass'
            ? 'bass'
            : mode.instrument.id;
        const result = await importTabFromFile(
          selectedFile,
          geminiApiKey,
          setProgress,
          preferredInstrument,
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
          setError(`Paste a ${tabTuning.stringCount}-string ASCII tab.`);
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
        setError(`Could not detect any ${effectiveTuning.stringCount}-string tab bars.`);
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
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsParsing(false);
    }
  };

  const bpmHelpId = `${idPrefix}-bpm-help`;
  const folderSelectId = `${idPrefix}-folder-select`;

  return (
    <ModalDialog
      open={open}
      title="Upload Tab (PDF, Image, Guitar Pro, MusicXML, or ASCII)"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon="upload_file" disabled={isParsing} onClick={() => void handleImport()}>
            {isParsing
              ? progress?.phase === 'streaming'
                ? 'Receiving Response…'
                : 'Importing…'
              : 'Import & Edit Tab'}
          </Button>
        </>
      }
    >
      <div className={styles.row}>
        <SegmentedControl<'pdf' | 'ascii'>
          ariaLabel="Tab input source"
          value={sourceMode}
          onChange={setSourceMode}
          options={[
            { value: 'pdf', label: 'Upload File' },
            { value: 'ascii', label: 'Paste ASCII' },
          ]}
        />
        <TabTuningControl value={tabTuning} onChange={setTabTuning} showLabel />
      </div>

      <div className={styles.field}>
        <label htmlFor={folderSelectId}>Save to Folder</label>
        <select
          id={folderSelectId}
          name="targetFolder"
          className={styles.brandedSelect}
          value={targetFolderId}
          onChange={(e) => setTargetFolderId(e.target.value)}
        >
          <option value="">My Tabs (Root)</option>
          {folders.map((folder) => (
            <option key={folder.id} value={folder.id}>
              {formatFolderOptionPath(folders, folder.id)}
            </option>
          ))}
        </select>
      </div>

      <div className={styles.gridTwo}>
        <label className={styles.field}>
          <span>
            Tab Title <span className={styles.optionalTag}>(optional)</span>
          </span>
          <input
            type="text"
            name="songTitle"
            value={songTitle}
            onChange={(e) => setSongTitle(e.target.value)}
            placeholder={sourceMode === 'pdf' ? 'Auto from PDF or filename' : 'e.g. Seek & Destroy'}
          />
        </label>
        <label className={styles.field}>
          <span>
            Artist <span className={styles.optionalTag}>(optional)</span>
          </span>
          <input
            type="text"
            name="songArtist"
            value={songArtist}
            onChange={(e) => setSongArtist(e.target.value)}
            placeholder={sourceMode === 'pdf' ? 'Auto from PDF' : 'e.g. Metallica'}
          />
        </label>
      </div>

      <fieldset className={styles.partFieldset}>
        <legend className={styles.partLegend}>Track Part</legend>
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
                  <span>{opt.label}</span>
                </label>
              </div>
            );
          })}
        </div>
      </fieldset>

      <div className={styles.gridTwo}>
        <label className={styles.field}>
          <span>Track Label</span>
          <input
            type="text"
            name="trackName"
            value={trackName}
            onChange={(e) => setTrackName(e.target.value)}
          />
        </label>

        <label className={styles.field}>
          <span>
            Base BPM <span className={styles.optionalTag}>(optional)</span>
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
            placeholder={sourceMode === 'pdf' ? 'Auto from PDF' : 'e.g. 140'}
            aria-describedby={bpmHelpId}
            aria-invalid={error?.includes('BPM') ? 'true' : undefined}
          />
          <span id={bpmHelpId} className={styles.fieldHint}>
            {sourceMode === 'pdf'
              ? 'Leave blank to read tempo from the PDF (40–260).'
              : 'Optional override (40–260, defaults to 120).'}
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
            className="sr-only"
            tabIndex={-1}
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
                  {(selectedFile.size / 1024).toFixed(0)} KB · Click or drop another file to replace
                </span>
              </>
            ) : (
              <span>Click to choose or drop a PDF (.pdf), Tab Image (.png/.jpg/.webp), Guitar Pro (.gp), or MusicXML</span>
            )}
          </button>

          <div className={styles.field}>
            <span>
              Tab Importer Engine{' '}
              <span className={styles.optionalTag}>
                {data.geminiApiKey?.trim()
                  ? `(Gemini Vision ${GEMINI_TAB_MODEL} + local OMR context for Ultimate Guitar, scanned PDFs & tab images · instant offline parser for Vector PDF, .gp/.gpx & MusicXML)`
                  : `(Gemini API key required for Ultimate Guitar, raster PDFs & tab images · .gp/.gpx, MusicXML & Vector PDFs work offline)`}
              </span>
            </span>
            <Link to="/settings" onClick={onClose} style={{ fontSize: 'var(--text-xs)', color: 'var(--accent-primary)' }}>
              {data.geminiApiKey?.trim() ? 'Manage Gemini Vision API key in Settings →' : 'Add Gemini API key in Settings for Ultimate Guitar PDFs →'}
            </Link>
          </div>
        </>
      ) : (
        <label className={styles.field}>
          <span>
            {tabTuning.stringCount}-String ASCII{' '}
            {inferTuningInstrument(tabTuning) === 'bass' ? 'Bass' : 'Guitar'} Tab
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
                  {progress.barsDetected ? ` · ~${progress.barsDetected} bars` : ''}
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
