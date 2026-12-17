import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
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
  getTuningStringsLowToHigh,
  getDefaultTuningForStringCount,
  sameTuning,
  inferTuningInstrument,
  normalizeGuitarTuning,
  resolveTuningForTabRole,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import {
  GEMINI_TAB_MODEL,
  MissingStripsError,
  TabKeyRequiredError,
  previewVectorPdf,
  resolveImportedBpm,
  retuneVectorPdfResult,
  type VectorPdfPreview,
  type PdfImportProgress,
} from '../../audio/pdfTabImporter';
import {
  importTabFromFile,
  isSupportedTabFileName,
  SUPPORTED_TAB_FILE_ACCEPT,
  type ImportedTabTrack,
} from '../../audio/tabImport';
import {
  canReadHeader, configuredProviders, OPENAI_TAB_MODEL, PROVIDER_NAME, type TabProvider,
} from '../../audio/tabImport/tabAiTransport';
import { readTabHeader } from '../../audio/tabImport/tabAiTuning';
import { detectTabTuning, isTabPdf, type TabTuningDetection } from '../../audio/tabImport/tabTuningDetection';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
import { useTauriFileDrop } from '../../hooks/useTauriFileDrop';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { useNavigationGuard } from '../../state/navigationGuard';
import { useSavedTunings } from '../../state/practiceContext';
import { usePractice } from '../../state/store';
import { Button, ModalDialog, SegmentedControl } from '../ui/Primitives';
import { UpdateProgressBar } from '../ui/UpdateProgressBar';
import { showAppToast } from '../ui/AppToast';
import { TabImportStatus } from './TabImportStatus';
import { StripRecoveryPanel } from './StripRecoveryPanel';
import { useStripRecovery } from './useStripRecovery';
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
  hidden?: boolean;
  hideBanner?: boolean;
  onHide?: () => void;
  onRestore?: () => void;
  onParsingChange?: (running: boolean) => void;
  onAnnounce?: (message: string) => void;
  defaultFolderId: string | null;
  folders: readonly TabFolder[];
  onClose: () => void;
  onImported: (doc: CustomTabDocument) => void;
}

/** Modal to upload & parse a tab PDF or paste ASCII into an editable tab inside any library folder. */
export function UploadTabModal({
  open,
  hidden = false,
  hideBanner = false,
  onHide,
  onRestore,
  onParsingChange,
  onAnnounce,
  defaultFolderId,
  folders,
  onClose,
  onImported,
}: UploadTabModalProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { guardAction } = useNavigationGuard();
  const { data } = usePractice();
  const savedTunings = useSavedTunings();
  const mode = useWorkspaceMode();
  // Changes to the workspace while a PDF is running must not switch its checkpoint.
  const [instrument] = useState(mode.instrument.id);
  const [workspaceTuning] = useState(() => normalizeGuitarTuning(data.guitarTuning, instrument));
  const idPrefix = useId();
  const imported = useRef(onImported);
  useLayoutEffect(() => { imported.current = onImported; }, [onImported]);

  const [targetFolderId, setTargetFolderId] = useState<string>(defaultFolderId ?? '');
  const [prevDefaultFolderId, setPrevDefaultFolderId] = useState(defaultFolderId);
  const [songTitle, setSongTitle] = useState('');
  const [songArtist, setSongArtist] = useState('');
  const [nameOverride, setTrackName] = useState<string | null>(null);
  const [roleOverride, setTrackRole] = useState<TabTrackRole | null>(null);
  const [bpmInput, setBpmInput] = useState('');
  const [manualTuning, setTabTuning] = useState<GuitarTuningConfig>();
  const [preview, setPreview] = useState<{
    file: File;
    result: TabTuningDetection;
    attempted?: TabProvider;
    readBy?: TabProvider;
  }>();
  const [available, setProviders] = useState<TabProvider[]>();
  const providers = available ?? [];
  const [choice, setChoice] = useState<TabProvider | 'offline'>();
  const [forceAi, setForceAi] = useState(false);
  const provider = choice === 'offline'
    ? undefined
    : (choice && providers.includes(choice) ? choice : providers[0]);
  const importController = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => importController.current?.abort(), []);
  useEffect(() => {
    if (!open) {
      importController.current?.abort();
    }
  }, [open]);
  const close = () => {
    importController.current?.abort();
    setError(null);
    setProgress(null);
    setScore(undefined);
    setPreview(undefined);
    onClose();
  };

  const [sourceMode, setSourceMode] = useState<'pdf' | 'ascii'>('pdf');
  const [prevOpen, setPrevOpen] = useState(open);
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

  // Keep an existing suggestion when the user adjusts a string. A manual choice
  // on a new file must not start a paid header read.
  const currentPreview = preview?.file === visualFile ? preview : undefined;
  const readWith = provider && (!manualTuning || currentPreview?.attempted === provider)
    ? provider : undefined;
  const detection = currentPreview?.attempted === readWith ? currentPreview?.result : undefined;
  const pdf = visualFile && isTabPdf(visualFile);
  const offlineImage = choice === 'offline' && visualFile && !pdf;
  const detected = detection?.conflict ? undefined : detection?.tuning;
  const count = detection?.stringCount;
  const tabTuning = useMemo(() => {
    if (manualTuning) return manualTuning;
    if (detected) return detected;
    const workspace = workspaceTuning;
    return count && count !== workspace.stringCount
      ? getDefaultTuningForStringCount(count, count === 6 ? instrument : undefined)
      : workspace;
  }, [manualTuning, detected, count, workspaceTuning, instrument]);
  const vectorFile = detection?.vector && !forceAi ? visualFile : null;
  const [score, setScore] = useState<VectorPdfPreview>();
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (!open) {
      setScore(undefined);
      setPreview(undefined);
    }
  }
  const vector = useMemo<VectorPdfPreview | undefined>(() => {
    if (!vectorFile || !score || score.file !== vectorFile) return undefined;
    if (score.tuning.stringCount !== tabTuning.stringCount) return undefined;
    if (sameTuning(score.tuning, tabTuning)) return score;
    return {
      file: vectorFile,
      tuning: tabTuning,
      result: score.result ? retuneVectorPdfResult(score.result, tabTuning) : null,
    };
  }, [vectorFile, score, tabTuning]);
  const checkingScore = Boolean(vectorFile && !vector);
  const recovery = useStripRecovery(provider && detection ? visualFile : null, tabTuning, detection?.staffPage);
  const { checkpoint, differentTuning, lookupFailed } = recovery;
  const inspecting = Boolean(visualFile && (!available || !detection || checkingScore || recovery.loading));
  const resumeLabel = checkpoint && (Object.keys(checkpoint.failures).length
    ? t('tabs.retryGaps') : t('tabs.resumeAi'));
  // A restored AI run never preempts a valid offline preview.
  const resumeInFooter = Boolean(resumeLabel && !vector?.result);
  const selectedStringCount = tabTuning.stringCount;
  const hasCachedStringCount = Boolean(
    vectorFile && score?.file === vectorFile && score.tuning.stringCount === selectedStringCount,
  );

  useEffect(() => {
    if (!vectorFile || hasCachedStringCount) return;
    const controller = new AbortController();
    const { signal } = controller;
    const previewTuning = getDefaultTuningForStringCount(selectedStringCount);
    void previewVectorPdf(vectorFile, previewTuning, signal).then(result => {
      if (!signal.aborted) setScore(result);
    }).catch(() => {
      if (!signal.aborted) setScore({ file: vectorFile, tuning: previewTuning, result: null });
    });
    return () => controller.abort();
  }, [vectorFile, selectedStringCount, hasCachedStringCount]);

  const bass = inferTuningInstrument(tabTuning) === 'bass';
  const trackRole = roleOverride ?? (bass ? 'bass' : 'rhythm');
  const trackName = nameOverride ?? (bass ? 'Bass' : 'Rhythm Guitar');
  const conflict = detection?.conflict || (detected
    ? !sameTuning(detected, tabTuning)
    : Boolean(count && count !== tabTuning.stringCount));

  useEffect(() => {
    if (!visualFile || !available) return;
    const controller = new AbortController();
    const { signal } = controller;
    const file = visualFile;
    async function inspect() {
      const local = await detectTabTuning(file, instrument, signal);
      if (signal.aborted) return;
      // Changing Settings while an import runs must not trigger a second header scan.
      if (readWith && canReadHeader(readWith) && !local.conflict && !local.tuning && !local.vector) {
        const result = await readTabHeader(readWith, file, local, instrument, signal).catch(() => local);
        if (!signal.aborted) setPreview({ file, result, attempted: readWith, readBy: result.tuning || result.candidate ? readWith : undefined });
      } else {
        setPreview({ file, result: local, attempted: readWith });
      }
    }
    void inspect().catch(() => {
      if (!signal.aborted) setPreview({ file, result: {}, attempted: readWith });
    });
    return () => controller.abort();
  }, [visualFile, instrument, readWith, available]);

  const selectTuning = (next: GuitarTuningConfig, useDetected = false) => {
    if (inferTuningInstrument(next) !== inferTuningInstrument(tabTuning)) {
      setTrackRole(null);
      if (TRACK_ROLE_OPTIONS.some(opt => opt.defaultName === nameOverride)) setTrackName(null);
    }
    setTabTuning(useDetected ? undefined : next);
  };

  const [isParsing, setIsParsing] = useState(false);
  if (prevDefaultFolderId !== defaultFolderId) {
    setPrevDefaultFolderId(defaultFolderId);
    if (!isParsing) {
      setTargetFolderId(defaultFolderId ?? '');
    }
  }
  const [progress, setProgress] = useState<PdfImportProgress | null>(null);
  const [reused, setReused] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const statusButtonRef = useRef<HTMLButtonElement | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const backgroundButtonRef = useRef<HTMLButtonElement | null>(null);
  const startedAtRef = useRef<number | null>(null);
  const prevHiddenRef = useRef(hidden);
  const prevParsingRef = useRef(isParsing);

  useEffect(() => {
    onParsingChange?.(isParsing);
  }, [isParsing, onParsingChange]);

  useEffect(() => {
    if (!open || hidden || isParsing) return;
    let active = true;
    void configuredProviders().then(keys => {
      if (active) setProviders(keys);
    }).catch(() => {
      if (active) setProviders([]);
    });
    return () => {
      active = false;
    };
  }, [open, hidden, isParsing]);

  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'nearest' });
    else if (isParsing) statusRef.current?.scrollIntoView({ block: 'nearest' });
  }, [isParsing, error, hidden]);

  useEffect(() => {
    if (!isParsing) {
      startedAtRef.current = null;
      return;
    }
    if (startedAtRef.current === null) {
      startedAtRef.current = Date.now();
    }
    if (hidden) return;
    const updateElapsed = () => {
      if (startedAtRef.current !== null) {
        setElapsedSec(Math.floor((Date.now() - startedAtRef.current) / 1000));
      }
    };
    const syncId = window.setTimeout(updateElapsed, 0);
    const intervalId = window.setInterval(updateElapsed, 500);
    return () => {
      window.clearTimeout(syncId);
      window.clearInterval(intervalId);
    };
  }, [isParsing, hidden]);

  useEffect(() => {
    const wasVisible = !prevHiddenRef.current;
    prevHiddenRef.current = hidden;
    if (wasVisible && hidden && !hideBanner) {
      statusButtonRef.current?.focus();
    }
  }, [hidden, hideBanner]);

  useEffect(() => {
    const startedParsing = !prevParsingRef.current && isParsing;
    prevParsingRef.current = isParsing;
    if (!startedParsing || hidden) return;
    const active = document.activeElement;
    const focusLost =
      !(active instanceof HTMLElement) ||
      active === document.body ||
      active.tagName === 'DIALOG' ||
      Boolean(active.closest('[hidden]')) ||
      ('disabled' in active && Boolean((active as HTMLButtonElement).disabled));
    if (focusLost) {
      (backgroundButtonRef.current ?? cancelButtonRef.current ?? statusRef.current)?.focus({
        preventScroll: true,
      });
    }
  }, [isParsing, hidden]);

  const acceptTabFile = (file: File | null) => {
    setError(null);
    setScore(undefined);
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
    setForceAi(false);
    setProgress(null);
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
    enabled: open && !hidden && sourceMode === 'pdf' && !isParsing,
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
    const nextTuning = resolveTuningForTabRole(role, tabTuning, workspaceTuning);
    if (nextTuning !== tabTuning) setTabTuning(nextTuning);
  };

  const handleImport = async (retryWithAi = false, only?: number) => {
    if (isParsing || inspecting) return;
    setError(null);
    const precheckBpm = resolveImportedBpm(bpmInput);
    if ('error' in precheckBpm) {
      setError(precheckBpm.error);
      return;
    }

    const controller = new AbortController();
    importController.current = controller;
    const { signal } = controller;

    let usedAi = false;
    let reviewJoins: number[] | undefined;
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
      startedAtRef.current = Date.now();
      setIsParsing(true);
      setElapsedSec(0);
      setReused(checkpoint && (resumeInFooter || retryWithAi || forceAi)
        ? Object.keys(checkpoint.completed).length : 0);
      setProgress({ phase: 'encoding', message: t('ui.importing'), logs: [] });

      if (sourceMode === 'pdf') {
        if (!selectedFile) {
          setError(t('ui.tabFiles'));
          return;
        }
        if (retryWithAi && provider) setForceAi(true);
        sourceFileName = selectedFile.name;
        const preferredInstrument: InstrumentFamily = inferTuningInstrument(tabTuning);
        const useAi = Boolean(provider && (forceAi || retryWithAi));
        const result = await importTabFromFile(selectedFile, {
          provider, preferredInstrument, tuning: tabTuning, signal, staffPage: detection?.staffPage,
          recovery: recovery.begin(signal, only),
          vectorPreview: useAi ? undefined : vector, forceAi: useAi,
          onProgress: next => { if (!signal.aborted) setProgress(next); },
        });
        if (signal.aborted) return;
        usedAi = result.method === 'openai' || result.method === 'gemini-ai';
        reviewJoins = result.reviewJoins;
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
        artist: songArtist.trim() || detectedArtist || formatTuningShortName(effectiveTuning, savedTunings),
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

      imported.current(freshDoc);
      if (usedAi) recovery.clear();
      if (reviewJoins?.length) {
        showAppToast({ tone: 'info', message: t('tabs.reviewJoin', { bars: reviewJoins.join(', ') }) });
      }
    } catch (err) {
      if (signal.aborted) return;
      if (err instanceof MissingStripsError) return;
      if (err instanceof TabKeyRequiredError) {
        setError(t(providers.length ? 'tabs.offlineFailed' : 'ui.geminiRequired'));
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (importController.current === controller) {
        importController.current = null;
        setIsParsing(false);
      }
    }
  };

  const done = checkpoint ? Object.keys(checkpoint.completed).length : 0;
  const total = checkpoint?.labels.length ?? progress?.totalStrips;
  const importDisplayName = selectedFile?.name || songTitle.trim() || t('tabs.newTab');
  const backgroundMilestone = useMemo(() => {
    if (!hidden) return '';
    const stateText = isParsing
      ? total !== undefined && total > 1 && done > 0
        ? t('tabs.stripsComplete', { done, total })
        : t('tabs.importRunning')
      : t('tabs.importAttention');
    return [t('tabs.importActivity'), importDisplayName, stateText].filter(Boolean).join(' · ');
  }, [hidden, isParsing, done, total, importDisplayName, t]);

  useEffect(() => {
    onAnnounce?.(backgroundMilestone);
  }, [backgroundMilestone, onAnnounce]);

  if (hidden && onRestore) {
    if (hideBanner) return null;
    return (
      <TabImportStatus
        state={isParsing ? 'running' : 'attention'}
        name={importDisplayName}
        current={progress?.currentStrip}
        done={done}
        total={total}
        onOpen={onRestore}
        openButtonRef={statusButtonRef}
      />
    );
  }

  const bpmHelpId = `${idPrefix}-bpm-help`;
  const folderSelectId = `${idPrefix}-folder-select`;

  return (
    <ModalDialog
      open={open}
      title={t('tabs.uploadTab')}
      onClose={isParsing && onHide ? onHide : close}
      footer={
        <>
          <Button ref={cancelButtonRef} variant="ghost" onClick={close}>
            {t('common.cancel')}
          </Button>
          {isParsing && onHide ? (
            <Button ref={backgroundButtonRef} variant="primary" icon="expand_more" onClick={onHide}>
              {t('tabs.importBackground')}
            </Button>
          ) : (
            <Button variant="primary" icon={resumeInFooter ? 'refresh' : 'upload_file'}
              disabled={isParsing || inspecting || Boolean(offlineImage)} onClick={() => void handleImport(Boolean(resumeInFooter))}>
              {resumeInFooter ? resumeLabel : t('ui.importTab')}
            </Button>
          )}
        </>
      }
    >
      <div hidden={isParsing} className={styles.fields}>
        <div ref={tuningRow} className={styles.row}>
          <SegmentedControl<'pdf' | 'ascii'>
            ariaLabel={t('ui.tabSource')}
            value={sourceMode}
            onChange={(next) => {
              setSourceMode(next);
              if (next === 'ascii') {
                setScore(undefined);
                setPreview(undefined);
              }
            }}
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
            readBy={currentPreview?.readBy}
            conflict={conflict}
            onUseSuggestion={() => detected && selectTuning(detected, true)}
            checkingScore={checkingScore}
            vector={vector}
            provider={provider}
            hasProviders={providers.length > 0}
            forceAi={forceAi}
            canRetryWithAi={!isParsing && !inspecting && Boolean(provider)}
            onRetryWithAi={checkpoint ? undefined : () => {
              if (!provider || isParsing || inspecting) return;
              void handleImport(true);
            }}
          />
        )}

        {!isParsing && !inspecting && differentTuning && (
          <div className={styles.preview} role="status">
            <div className={styles.evidence}>
              <p><strong>{t('tabs.stripsComplete', { done: differentTuning.done, total: differentTuning.total })}</strong></p>
              <p>{t('tabs.importOtherTuning')}</p>
              <p>{formatTuningShortName(differentTuning.tuning, savedTunings)} · {' '}
                {getTuningStringsLowToHigh(differentTuning.tuning).map(s => s.label).join(' ')}</p>
            </div>
            <Button size="sm" onClick={() => selectTuning(differentTuning.tuning)}>
              {t('tabs.importUseTuning')}
            </Button>
          </div>
        )}
        {!isParsing && !inspecting && lookupFailed && !differentTuning && (
          <div className={styles.errorBox} role="alert">{t('tabs.importLookupFailed')}</div>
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
                  <span className={styles.fileDropName}>{selectedFile.name}</span>{' '}
                  <span className={styles.fileDropMeta}>
                    {(selectedFile.size / 1024).toFixed(0)} KB · {t('ui.replaceFile')}
                  </span>
                </>
              ) : (
                <>
                  <span>{t('ui.tabFiles')}</span>{' '}
                  <span className={styles.fileDropMeta}>{ACCEPTED_TAB_EXTENSIONS.join(' · ')}</span>
                </>
              )}
            </button>

            <div className={styles.field}>
              {providers.length > 0 && (!selectedFile || visualFile) && (
                <>
                  <label className={styles.field}>
                    {t('tabs.aiProvider')}
                    <select className={styles.brandedSelect} value={provider ?? 'offline'}
                      onChange={event => {
                        setChoice(event.target.value as TabProvider | 'offline');
                        setForceAi(false);
                        setError(null);
                      }}>
                      {providers.map(id => <option key={id} value={id}>{PROVIDER_NAME[id]}</option>)}
                      <option value="offline">{t('tabs.localOnly')}</option>
                    </select>
                  </label>
                  {provider && pdf && (
                    <label className={styles.aiOverride}>
                      <input type="checkbox" checked={forceAi} onChange={event => setForceAi(event.target.checked)} />
                      {t('tabs.forceAi')}
                    </label>
                  )}
                </>
              )}
              <span className={styles.fieldHint}>
                {!forceAi && t('ui.offlineImport')}{' '}
                {provider
                  ? t('ui.geminiImport', { model: provider === 'openai' ? OPENAI_TAB_MODEL : GEMINI_TAB_MODEL })
                  : (!providers.length || offlineImage) && t('ui.geminiRequired')}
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
                    close();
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
      </div>
      {progress && isParsing && (
        <div
          ref={statusRef}
          tabIndex={-1}
          className={styles.running}
        >
          <div className={styles.evidence}>
            <strong>{importDisplayName}</strong>
            {visualFile && (
              <span>{formatTuningShortName(tabTuning, savedTunings)} · {getTuningStringsLowToHigh(tabTuning).map(s => s.label).join(' ')}</span>
            )}
          </div>
          {total !== undefined && total > 1 && (
            <UpdateProgressBar value={100 * done / total} ariaLabel={t('ui.progress')} />
          )}
          <div className={styles.statusTop}>
            <div className={styles.statusLeft}>
              <span
                className={styles.statusDot + ' ' + styles.statusDotLive}
                aria-hidden="true"
              />
              <span
                className={styles.statusMessage}
                role="status"
                aria-live="polite"
                aria-atomic="true"
              >
                {progress.message}
              </span>
            </div>
            <div className={`${styles.statusMeta} mono-tabular`} aria-live="off">
              {progress.model && <span className={styles.modelPill}>{progress.model}</span>}
              {typeof progress.charsReceived === 'number' && progress.charsReceived > 0 && (
                <span>
                  {(progress.charsReceived / 1024).toFixed(1)} KB
                  {progress.barsDetected ? ` ${t('tabs.barsDetected', { count: progress.barsDetected })}` : ''}
                </span>
              )}
              <span>{elapsedSec}s</span>
            </div>
          </div>

          {reused > 0 && (
            <strong className={styles.statusMessage}>
              {reused === 1 ? t('tabs.importReusingOne') : t('tabs.importReusing', { count: reused })}
            </strong>
          )}
          {progress.logs.length > 0 && (
            <ul className={`${styles.statusLog} mono-tabular`} aria-live="off">
              {progress.logs.slice(-4).map((line, idx) => (
                <li key={idx}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {checkpoint && provider && (
        <StripRecoveryPanel
          checkpoint={checkpoint}
          persistent={recovery.persistent}
          provider={provider}
          busy={isParsing || inspecting}
          inlineAction={resumeInFooter ? undefined : resumeLabel}
          retry={index => void handleImport(true, index)}
          discard={() => {
            recovery.clear();
            setError(null);
          }}
        />
      )}
      {error && (
        <div ref={errorRef} className={styles.errorBox} role="alert">
          {error}
        </div>
      )}
    </ModalDialog>
  );
}
