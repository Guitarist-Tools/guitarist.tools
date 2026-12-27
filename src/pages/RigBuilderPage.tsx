import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  arePedalboardsEqual,
  clonePedalboardConfig,
  createBlankPedalboard,
  formatChainSummary,
  getRigVoicing,
  type PedalboardConfig,
  type SavedRigPreset,
} from '../domain/pedalboard';
import { TabPlaybackEngine, type RigAuditionControls } from '../audio/guitarSynth';
import { computeDspMeterSlots, getSharedNativeLiveRig } from '../audio/nativeLiveRig';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import {
  deleteDesktopUserPreset,
  overwriteDesktopUserPreset,
  parseRigPresetJson,
  pedalboardToRigPresetFile,
  rigPresetFileToSavedRig,
  saveNewDesktopUserPreset,
} from '../audio/rigPresetsBridge';
import { buildRigAssetBundleZip } from '../audio/rigBundleExport';
import { useI18n } from '../i18n/useI18n';
import { useNavigationGuard } from '../state/navigationGuard';
import { usePractice } from '../state/store';
import { useWorkspaceMode } from '../state/useWorkspaceMode';
import { RigBoardView, type RigDspBlockLoads } from '../components/rig/RigBoardView';
import type { DesktopRecorderHeaderState } from '../components/rig/RigDesktopRecorderHost';
import { RigPresetCatalogModal } from '../components/rig/RigPresetCatalogModal';
import { LiveInputPanel } from '../components/rig/LiveInputPanel';
import { MobileRigJamDock } from '../components/recordings/MobileRigJamDock';
import { useRigJamRecorder } from '../components/recordings/useRigJamRecorder';
import { RecorderElapsedText } from '../components/tracks/RecorderElapsedText';
import { Badge, Button, Card, ModalDialog } from '../components/ui/Primitives';
import { MobileActionSheet, type MobileSheetAction } from '../components/ui/MobileActionSheet';
import { showAppToast } from '../components/ui/AppToast';
import { useIsPhone } from '../hooks/useIsPhone';
import { isMobileRecordingEnabled } from '../recordings/mobileRecordingMath';
import { getDeviceSyncStatus } from '../sync/syncApi';
import { PageHeader } from '../components/ui/PageHeader';
import { downloadBlobFile } from '../utils/blobDownload';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import styles from '../components/rig/RigBuilder.module.css';

const Tone3000Modal = lazyWithRetry(
  () => import('../components/tabs/Tone3000Modal').then((m) => ({ default: m.Tone3000Modal })),
  'tone3000-modal',
);

const RigDesktopRecorderHost = lazyWithRetry(
  () =>
    import('../components/rig/RigDesktopRecorderHost').then((m) => ({
      default: m.RigDesktopRecorderHost,
    })),
  'rig-desktop-recorder',
);

export default function RigBuilderPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { setGuard, guardAction } = useNavigationGuard();
  const runtimeCaps = getRuntimeCapabilities();
  const { isTone3000Available } = runtimeCaps;
  const {
    data,
    setPedalboard,
    selectRigPreset,
    setGlobalRigEnabled,
    saveRigPreset,
    deleteRigPreset,
  } = usePractice();
  const globalRigEnabled = data.globalRigEnabled === true;
  const mode = useWorkspaceMode();
  const engineRef = useRef<TabPlaybackEngine | null>(null);
  const [namStatus, setNamStatus] = useState<{
    state: 'idle' | 'loading' | 'ready' | 'error';
    message?: string;
  }>({ state: 'idle' });

  const activeInstrument = mode.state.instrument;
  const boardVoicing = getRigVoicing(data.pedalboard);
  const isBassBoard = boardVoicing === 'bass';

  const { guitarRigs, bassRigs } = useMemo(() => {
    const guitar: SavedRigPreset[] = [];
    const bass: SavedRigPreset[] = [];
    for (const rig of data.savedRigs) {
      if (getRigVoicing(rig) === 'bass') bass.push(rig);
      else guitar.push(rig);
    }
    return { guitarRigs: guitar, bassRigs: bass };
  }, [data.savedRigs]);

  const visibleRigs = useMemo(() => {
    const primary = activeInstrument === 'bass' ? bassRigs : guitarRigs;
    const active = data.savedRigs.find((r) => r.id === data.activeRigId);
    if (active && !primary.some((r) => r.id === active.id)) {
      return [active, ...primary];
    }
    return primary.length > 0 ? primary : data.savedRigs;
  }, [activeInstrument, bassRigs, data.activeRigId, data.savedRigs, guitarRigs]);

  const activeSavedRig = visibleRigs.find((r) => r.id === data.activeRigId) ?? visibleRigs[0] ?? null;
  const activeSavedRigId = activeSavedRig?.id ?? null;
  const activeRigVoicing = activeSavedRig ? getRigVoicing(activeSavedRig) : activeInstrument;
  const isFactoryActive = Boolean(activeSavedRig?.isFactory);
  const [isBlankDraft, setIsBlankDraft] = useState(false);
  const canOverwriteActiveRig = Boolean(activeSavedRig && !isFactoryActive && !isBlankDraft);
  const canDeleteActiveRig = Boolean(activeSavedRig && !isFactoryActive && !isBlankDraft);
  const visibleUserRigs = useMemo(() => visibleRigs.filter((r) => !r.isFactory), [visibleRigs]);
  const visibleFactoryRigs = useMemo(() => visibleRigs.filter((r) => r.isFactory), [visibleRigs]);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const isPhone = useIsPhone();
  const mobileRecordingEnabled = isMobileRecordingEnabled(runtimeCaps, false);
  const [recordingsApiUrl, setRecordingsApiUrl] = useState<string | null>(null);
  const defaultCustomRigName = t('rig.customRigDefault');
  const [trackedRigId, setTrackedRigId] = useState<string | null>(activeSavedRigId);
  const [rigNameDraft, setRigNameDraft] = useState(activeSavedRig?.name ?? defaultCustomRigName);
  const [baselineBoard, setBaselineBoard] = useState<PedalboardConfig>(() =>
    clonePedalboardConfig(data.pedalboard),
  );
  const rigJam = useRigJamRecorder({
    enabled: mobileRecordingEnabled,
    rigName: activeSavedRig?.name ?? rigNameDraft,
    board: data.pedalboard,
  });
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [presetCatalogOpen, setPresetCatalogOpen] = useState(false);
  const [t3kModalOpen, setT3kModalOpen] = useState(false);
  const [presetSheetOpen, setPresetSheetOpen] = useState(false);
  const [phoneRenameOpen, setPhoneRenameOpen] = useState(false);
  const [recordSetupOpen, setRecordSetupOpen] = useState(false);
  const [isDesktopRecorderOpen, setIsDesktopRecorderOpen] = useState(false);
  const [desktopRecorderState, setDesktopRecorderState] =
    useState<DesktopRecorderHeaderState | null>(null);
  const [isDesktopRecorderActive, setIsDesktopRecorderActive] = useState(false);
  const [isPresetBusy, setIsPresetBusy] = useState(false);
  const [dspSnapshot, setDspSnapshot] = useState<{
    enabled: boolean;
    live: boolean;
    blocks: readonly number[];
  }>({ enabled: false, live: false, blocks: [] });

  useEffect(() => {
    if (!runtimeCaps.isDesktopApp) return;
    const rig = getSharedNativeLiveRig();
    const sync = () => {
      const snap = rig.getSnapshot();
      setDspSnapshot({
        enabled: snap.dspMetersEnabled,
        live: snap.status === 'live',
        blocks: snap.rig?.dspBlockCpuPercent ?? [],
      });
    };
    sync();
    return rig.subscribe(sync);
  }, [runtimeCaps.isDesktopApp]);

  const dspBlockLoads = useMemo<RigDspBlockLoads | null>(() => {
    if (!dspSnapshot.enabled || !dspSnapshot.live || dspSnapshot.blocks.length < 2) return null;
    const slotMap = computeDspMeterSlots(data.pedalboard);
    const byPedalId = new Map<string, number>();
    for (const [pedalId, slotIdx] of slotMap.entries()) {
      const val = dspSnapshot.blocks[slotIdx];
      if (typeof val === 'number' && Number.isFinite(val)) {
        byPedalId.set(pedalId, val);
      }
    }
    return {
      amp: dspSnapshot.blocks[0] ?? null,
      cab: dspSnapshot.blocks[1] ?? null,
      byPedalId,
    };
  }, [data.pedalboard, dspSnapshot]);
  const presetBusyRef = useRef(false);

  const activeRigDisplayName = activeSavedRig?.name ?? rigNameDraft;
  const { discardRecording: discardMobileJamRecording } = rigJam.recorder;
  const isDesktopRecorderRecording = desktopRecorderState?.status === 'recording';
  const isDesktopRecorderSaving = desktopRecorderState?.status === 'saving';
  const isDesktopRecorderBusy =
    isDesktopRecorderActive || isDesktopRecorderRecording || isDesktopRecorderSaving;

  const handleToggleDesktopRecorder = useCallback(() => {
    if (isDesktopRecorderBusy) return;
    if (isDesktopRecorderOpen) {
      desktopRecorderState?.resetPreview();
      setIsDesktopRecorderOpen(false);
      setDesktopRecorderState(null);
      setIsDesktopRecorderActive(false);
    } else {
      setIsDesktopRecorderOpen(true);
    }
  }, [desktopRecorderState, isDesktopRecorderBusy, isDesktopRecorderOpen]);

  const handleCloseDesktopRecorder = useCallback(() => {
    if (isDesktopRecorderBusy) return;
    setIsDesktopRecorderOpen(false);
    setDesktopRecorderState(null);
    setIsDesktopRecorderActive(false);
  }, [isDesktopRecorderBusy]);

  if (trackedRigId !== activeSavedRigId) {
    setTrackedRigId(activeSavedRigId);
    setRigNameDraft(activeSavedRig?.name ?? defaultCustomRigName);
    setBaselineBoard(
      clonePedalboardConfig(activeSavedRig?.board ?? data.pedalboard),
    );
  }

  useEffect(() => {
    if (!mobileRecordingEnabled) return;
    let active = true;
    void getDeviceSyncStatus()
      .then((st) => {
        if (active && st?.syncedTracksApiUrl) {
          setRecordingsApiUrl(st.syncedTracksApiUrl);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [mobileRecordingEnabled]);

  useEffect(() => {
    const engine = new TabPlaybackEngine();
    engine.onNamStatus = setNamStatus;
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.configure({
      bars: [],
      baseBpm: 120,
      speedRatio: 1.0,
      pedalboard: data.pedalboard,
      volume: 0.85,
      loopEnabled: false,
      loopRange: null,
    });
  }, [data.pedalboard]);

  const auditionControls = useMemo<RigAuditionControls>(
    () => ({
      prepare: () => engineRef.current?.prepareAudio(),
      play: (sample, boardOverride) => engineRef.current?.auditionSample(sample, boardOverride),
      stop: () => engineRef.current?.stop(),
    }),
    [],
  );

  const applySelectRig = useCallback(
    (rigId: string) => {
      setIsBlankDraft(false);
      selectRigPreset(rigId);
      const chosen = data.savedRigs.find((r) => r.id === rigId);
      if (chosen) {
        setRigNameDraft(chosen.name);
        setBaselineBoard(clonePedalboardConfig(chosen.board));
      }
    },
    [data.savedRigs, selectRigPreset, setIsBlankDraft],
  );

  const applyNewBlankRig = useCallback(() => {
    const blank = createBlankPedalboard(activeInstrument);
    setIsBlankDraft(true);
    setPedalboard(blank);
    setBaselineBoard(clonePedalboardConfig(blank));
    setRigNameDraft(t('rig.blankRigDefault'));
    showAppToast({ tone: 'info', message: t('rig.blankRigToast') });
  }, [activeInstrument, setIsBlankDraft, setPedalboard, t]);

  const handleSaveCurrent = useCallback(async (): Promise<boolean> => {
    if (presetBusyRef.current) return false;
    if (!activeSavedRig || activeSavedRig.isFactory) {
      showAppToast({
        tone: 'info',
        message: t('rig.factoryReadOnly'),
      });
      return false;
    }
    presetBusyRef.current = true;
    setIsPresetBusy(true);
    try {
      const trimmed = rigNameDraft.trim() || t('rig.untitledRig');
      const voicing = getRigVoicing(data.pedalboard);
      const boardClone = { ...clonePedalboardConfig(data.pedalboard), voicing };
      let externalPresetPath = activeSavedRig.externalPresetPath ?? null;
      try {
        if (externalPresetPath) {
          await overwriteDesktopUserPreset(externalPresetPath, trimmed, boardClone);
        } else {
          const entry = await saveNewDesktopUserPreset(trimmed, boardClone);
          if (entry) externalPresetPath = entry.path;
        }
      } catch (err) {
        showAppToast({
          tone: 'danger',
          message: err instanceof Error ? err.message : String(err),
        });
        return false;
      }
      const next: SavedRigPreset = {
        id: activeSavedRig.id,
        name: trimmed,
        tagline: formatChainSummary(boardClone),
        isFactory: false,
        voicing,
        board: boardClone,
        updatedAt: new Date().toISOString(),
        ...(externalPresetPath ? { externalPresetPath } : {}),
      };
      saveRigPreset(next);
      setRigNameDraft(trimmed);
      setBaselineBoard(boardClone);
      showAppToast({
        tone: 'success',
        message: t('ui.savedRig', { name: trimmed }),
      });
      return true;
    } finally {
      presetBusyRef.current = false;
      setIsPresetBusy(false);
    }
  }, [activeSavedRig, data.pedalboard, rigNameDraft, saveRigPreset, t]);

  const handleSaveAsNew = useCallback(async (): Promise<boolean> => {
    if (presetBusyRef.current) return false;
    presetBusyRef.current = true;
    setIsPresetBusy(true);
    try {
      const baseName = rigNameDraft.trim() || t('rig.customRigSuffix');
      const existingNames = new Set(data.savedRigs.map((r) => r.name.trim().toLowerCase()));
      let uniqueName = baseName;
      if (existingNames.has(uniqueName.toLowerCase())) {
        const customWord = t('rig.customCopyWord');
        const escapedCustom = customWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const suffixRe = new RegExp(`\\s+(Custom|Copy|${escapedCustom})(\\s+\\d+)?$`, 'i');
        const copyBase = baseName.replace(suffixRe, '');
        uniqueName = `${copyBase} ${customWord}`;
        let suffix = 2;
        while (existingNames.has(uniqueName.toLowerCase())) {
          uniqueName = `${copyBase} ${customWord} ${suffix}`;
          suffix += 1;
        }
      }
      const voicing = getRigVoicing(data.pedalboard);
      const boardClone = { ...clonePedalboardConfig(data.pedalboard), voicing };
      let externalPresetPath: string | null = null;
      try {
        const entry = await saveNewDesktopUserPreset(uniqueName, boardClone);
        if (entry) externalPresetPath = entry.path;
      } catch (err) {
        showAppToast({
          tone: 'danger',
          message: err instanceof Error ? err.message : String(err),
        });
        return false;
      }
      const next: SavedRigPreset = {
        id: `rig-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: uniqueName,
        tagline: formatChainSummary(boardClone),
        isFactory: false,
        voicing,
        board: boardClone,
        updatedAt: new Date().toISOString(),
        ...(externalPresetPath ? { externalPresetPath } : {}),
      };
      saveRigPreset(next);
      setIsBlankDraft(false);
      setRigNameDraft(uniqueName);
      setBaselineBoard(boardClone);
      showAppToast({ tone: 'success', message: t('ui.savedRig', { name: uniqueName }) });
      return true;
    } finally {
      presetBusyRef.current = false;
      setIsPresetBusy(false);
    }
  }, [data.pedalboard, data.savedRigs, rigNameDraft, saveRigPreset, t]);

  const isNameDirty = rigNameDraft !== (activeSavedRig?.name ?? defaultCustomRigName);
  const isBoardDirty = !arePedalboardsEqual(data.pedalboard, baselineBoard);
  const isMobileRecorderActive =
    rigJam.recorder.isRecording ||
    rigJam.recorder.isCountIn ||
    rigJam.recorder.phase === 'starting' ||
    rigJam.recorder.isStopping;
  const isRecordingActive = isDesktopRecorderBusy || isMobileRecorderActive;
  const isRigDirty = isNameDirty || isBoardDirty || isRecordingActive;

  const saveUnsavedRig = useCallback(
    () => (canOverwriteActiveRig ? handleSaveCurrent() : handleSaveAsNew()),
    [canOverwriteActiveRig, handleSaveAsNew, handleSaveCurrent],
  );

  const discardUnsavedRig = useCallback(() => {
    setRigNameDraft(activeSavedRig?.name ?? defaultCustomRigName);
    if (isBoardDirty && activeSavedRig) {
      selectRigPreset(activeSavedRig.id);
      setBaselineBoard(clonePedalboardConfig(activeSavedRig.board));
    }
    if (isDesktopRecorderBusy) {
      desktopRecorderState?.resetPreview();
      setIsDesktopRecorderOpen(false);
      setDesktopRecorderState(null);
      setIsDesktopRecorderActive(false);
    }
    if (isMobileRecorderActive) {
      void discardMobileJamRecording();
    }
  }, [
    activeSavedRig,
    defaultCustomRigName,
    desktopRecorderState,
    discardMobileJamRecording,
    isBoardDirty,
    isDesktopRecorderBusy,
    isMobileRecorderActive,
    selectRigPreset,
  ]);

  useEffect(() => {
    if (!isRigDirty) {
      setGuard(null);
      return;
    }
    if (isRecordingActive) {
      setGuard({
        isDirty: true,
        title: t('guard.recordingTitle'),
        message: t('guard.recordingMessage'),
        keepLabel: t('guard.keepRecording'),
        discardLabel: t('guard.discardRecording'),
        onSave: null,
        onDiscard: discardUnsavedRig,
      });
    } else {
      setGuard({
        isDirty: true,
        title: t('rig.unsavedTitle'),
        message: t('rig.unsavedMessage'),
        onSave: isNameDirty || isBoardDirty ? saveUnsavedRig : null,
        onDiscard: discardUnsavedRig,
      });
    }
    return () => setGuard(null);
  }, [
    discardUnsavedRig,
    isBoardDirty,
    isNameDirty,
    isRecordingActive,
    isRigDirty,
    saveUnsavedRig,
    setGuard,
    t,
  ]);

  const handleSelectRig = (rigId: string) => {
    if (!rigId || rigId === activeSavedRigId) return;
    if (!isRigDirty) {
      applySelectRig(rigId);
      return;
    }
    guardAction(() => applySelectRig(rigId));
  };

  const handleExportJson = () => {
    const exportName = rigNameDraft.trim() || activeSavedRig?.name || t('rig.customRigSuffix');
    const presetFile = pedalboardToRigPresetFile(exportName, data.pedalboard);
    const json = JSON.stringify(presetFile, null, 2);
    const slug = exportName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'guitarist-rig';
    const blob = new Blob([json], { type: 'application/json' });
    downloadBlobFile(blob, `${slug}.json`);
    showAppToast({
      tone: 'success',
      message: t('ui.exportedFile', { file: `${slug}.json` }),
    });
  };

  const handleExportBundle = async () => {
    if (presetBusyRef.current) return;
    presetBusyRef.current = true;
    setIsPresetBusy(true);
    try {
      const exportName = rigNameDraft.trim() || activeSavedRig?.name || t('rig.customRigSuffix');
      const result = await buildRigAssetBundleZip(exportName, data.pedalboard);
      downloadBlobFile(result.blob, result.filename);
      showAppToast({
        tone: result.missingAssets.length > 0 ? 'info' : 'success',
        message:
          result.missingAssets.length > 0
            ? t('rig.bundleExportedMissing', {
                file: result.filename,
                models: result.includedModels,
                irs: result.includedIrs,
                missing: result.missingAssets.length,
              })
            : t('rig.bundleExported', {
                file: result.filename,
                models: result.includedModels,
                irs: result.includedIrs,
              }),
      });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      presetBusyRef.current = false;
      setIsPresetBusy(false);
    }
  };

  const runImportJson = async (file: File) => {
    if (presetBusyRef.current) return;
    presetBusyRef.current = true;
    setIsPresetBusy(true);
    try {
      const text = await file.text();
      const parsed = parseRigPresetJson(text);
      const imported = rigPresetFileToSavedRig(parsed);
      const diskEntry = await saveNewDesktopUserPreset(imported.name, imported.board);
      const finalPreset: SavedRigPreset = diskEntry
        ? { ...imported, externalPresetPath: diskEntry.path }
        : imported;
      saveRigPreset(finalPreset);
      setIsBlankDraft(false);
      setRigNameDraft(finalPreset.name);
      setBaselineBoard(clonePedalboardConfig(finalPreset.board));
      showAppToast({ tone: 'success', message: t('rig.imported', { name: finalPreset.name }) });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      presetBusyRef.current = false;
      setIsPresetBusy(false);
    }
  };

  const handleImportJson = (file: File | null) => {
    if (!file || presetBusyRef.current) return;
    if (!isRigDirty) {
      void runImportJson(file);
      return;
    }
    guardAction(() => {
      void runImportJson(file);
    });
  };

  const handleConfirmDelete = async () => {
    if (presetBusyRef.current || !activeSavedRig || !canDeleteActiveRig) return;
    presetBusyRef.current = true;
    setIsPresetBusy(true);
    try {
      const deletedName = activeSavedRig.name;
      const diskPath = activeSavedRig.externalPresetPath;
      if (diskPath) {
        try {
          await deleteDesktopUserPreset(diskPath);
        } catch (err) {
          showAppToast({
            tone: 'danger',
            message: err instanceof Error ? err.message : String(err),
          });
          return;
        }
      }
      const sameVoicingRemaining = data.savedRigs.filter(
        (r) => r.id !== activeSavedRig.id && getRigVoicing(r) === activeRigVoicing,
      );
      deleteRigPreset(activeSavedRig.id);
      if (sameVoicingRemaining[0]) {
        selectRigPreset(sameVoicingRemaining[0].id);
        setRigNameDraft(sameVoicingRemaining[0].name);
        setBaselineBoard(clonePedalboardConfig(sameVoicingRemaining[0].board));
      }
      setConfirmDeleteOpen(false);
      showAppToast({ tone: 'info', message: t('rig.deleted', { name: deletedName }) });
    } finally {
      presetBusyRef.current = false;
      setIsPresetBusy(false);
    }
  };

  const handleToggleGlobalRig = () => {
    const next = !globalRigEnabled;
    setGlobalRigEnabled(next);
    if (next && activeSavedRig?.id) {
      void import('../audio/liveSongRigController').then((m) =>
        m.activateGlobalLiveRig(activeSavedRig.id, data.pedalboard, { retryIfError: true }),
      );
    } else if (!next) {
      void import('../audio/liveSongRigController').then((m) => m.bypassGlobalLiveRig());
    }
  };

  const presetSheetActions: MobileSheetAction[] = [
    {
      id: 'catalog',
      label: t('rig.catalog'),
      subtitle: t('rig.catalogHint'),
      icon: 'library_music',
      onSelect: () => setPresetCatalogOpen(true),
    },
    {
      id: 'tone3000',
      label: t('rig.browseTone'),
      icon: 'cloud_download',
      onSelect: () => setT3kModalOpen(true),
    },
    ...(canOverwriteActiveRig
      ? [
          {
            id: 'save',
            label: t('rig.saveRig'),
            icon: 'save',
            onSelect: () => {
              void handleSaveCurrent();
            },
          },
        ]
      : []),
    {
      id: 'save-as-new',
      label: t('rig.saveAsNew'),
      icon: 'content_copy',
      onSelect: () => {
        void handleSaveAsNew();
      },
    },
    {
      id: 'rename',
      label: t('ui.rename'),
      subtitle: canOverwriteActiveRig ? activeSavedRig?.name : t('rig.saveAsNew'),
      icon: 'edit',
      onSelect: () => setPhoneRenameOpen((prev) => !prev),
    },
    {
      id: 'blank-rig',
      label: t('rig.blankRig'),
      icon: 'add_circle',
      onSelect: () => {
        if (!isRigDirty) applyNewBlankRig();
        else guardAction(applyNewBlankRig);
      },
    },
    {
      id: 'import',
      label: t('rig.importJson'),
      icon: 'upload_file',
      onSelect: () => importInputRef.current?.click(),
    },
    {
      id: 'export',
      label: t('rig.exportJson'),
      icon: 'download',
      onSelect: handleExportJson,
    },
    {
      id: 'export-bundle',
      label: t('rig.exportBundle'),
      icon: 'inventory_2',
      onSelect: () => void handleExportBundle(),
    },
    ...(canDeleteActiveRig
      ? [
          {
            id: 'delete',
            label: t('common.delete'),
            icon: 'delete',
            tone: 'danger' as const,
            onSelect: () => setConfirmDeleteOpen(true),
          },
        ]
      : []),
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title={t('rig.title')}
        subtitle={t('rig.subtitle')}
        stackActionsOnPhone
        badges={
          <Badge
            title={namStatus.message}
            tone={
              namStatus.state === 'ready'
                ? 'success'
                : namStatus.state === 'error'
                  ? 'danger'
                  : namStatus.state === 'loading'
                    ? 'accent'
                    : 'neutral'
            }
          >
            {namStatus.state === 'ready'
              ? t('rig.namActive')
              : namStatus.state === 'loading'
                ? t('common.loading')
                : namStatus.state === 'error'
                  ? t('rig.namError')
                  : t('rig.namReady')}
          </Badge>
        }
        actions={
          <div className={styles.headerActions}>
            {isBassBoard ? (
              <Button
                variant="primary"
                size="sm"
                icon="graphic_eq"
                onClick={() => engineRef.current?.auditionBassGroove()}
              >
                {t('rig.auditionBass')}
              </Button>
            ) : (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="music_note"
                  onClick={() => engineRef.current?.auditionCleanChord()}
                >
                  {t('rig.auditionChord')}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  icon="electric_bolt"
                  onClick={() => engineRef.current?.auditionMetalRiff()}
                >
                  {t('rig.auditionRiff')}
                </Button>
              </>
            )}
            {mobileRecordingEnabled && (
              <Button
                variant={rigJam.recorder.isRecording ? 'danger' : 'secondary'}
                size="sm"
                icon={rigJam.recorder.isRecording ? 'stop' : 'fiber_manual_record'}
                className={rigJam.recorder.isRecording ? undefined : styles.recordHeaderBtn}
                disabled={rigJam.recorder.phase === 'starting' || rigJam.recorder.isStopping}
                aria-haspopup={rigJam.recorder.isRecording ? undefined : 'dialog'}
                aria-expanded={rigJam.recorder.isRecording ? undefined : recordSetupOpen}
                onClick={() => {
                  if (rigJam.recorder.isRecording) {
                    void rigJam.recorder.stopRecording();
                  } else {
                    setRecordSetupOpen(true);
                  }
                }}
              >
                {rigJam.recorder.isStopping
                  ? t('recordings.saving')
                  : rigJam.recorder.isRecording
                    ? t('common.stop')
                    : rigJam.recorder.phase === 'starting'
                      ? t('rig.arming')
                      : t('rig.recordBtn')}
              </Button>
            )}
            {!mobileRecordingEnabled && (
              <Button
                variant={
                  isDesktopRecorderRecording
                    ? 'danger'
                    : isDesktopRecorderOpen
                      ? 'primary'
                      : 'secondary'
                }
                size="sm"
                icon={
                  isDesktopRecorderRecording
                    ? 'radio_button_checked'
                    : desktopRecorderState?.recordingMode === 'audio'
                      ? 'mic'
                      : 'videocam'
                }
                className="mono-tabular"
                disabled={isDesktopRecorderBusy}
                aria-expanded={isDesktopRecorderOpen}
                title={t(
                  isDesktopRecorderOpen ? 'rig.closeRecorderTitle' : 'rig.openRecorderTitle',
                )}
                onClick={handleToggleDesktopRecorder}
              >
                {isDesktopRecorderSaving ? (
                  t('recordings.saving')
                ) : isDesktopRecorderRecording && desktopRecorderState ? (
                  <RecorderElapsedText
                    getElapsedSec={desktopRecorderState.getElapsedSec}
                    subscribeElapsed={desktopRecorderState.subscribeElapsed}
                    prefix={t('recorder.recPrefix')}
                  />
                ) : (
                  t('rig.recordBtn')
                )}
              </Button>
            )}
          </div>
        }
      />

      {!mobileRecordingEnabled && isDesktopRecorderOpen && (
        <Suspense
          fallback={
            <div role="status" aria-busy="true" style={{ padding: 'var(--space-4)' }}>
              {t('common.loading')}
            </div>
          }
        >
          <RigDesktopRecorderHost
            activeRigDisplayName={activeRigDisplayName}
            board={data.pedalboard}
            onClose={handleCloseDesktopRecorder}
            onRecorderStateChange={setDesktopRecorderState}
            onRecordingActiveChange={setIsDesktopRecorderActive}
          />
        </Suspense>
      )}

      <LiveInputPanel board={data.pedalboard} />

      <Card>
        {isPhone ? (
          <div className={styles.phonePresetBar}>
            <div className={styles.phonePresetRow}>
              <label className={styles.phonePresetSelectWrap}>
                <span className="sr-only">{t('rig.presets')}</span>
                <select
                  value={activeSavedRig?.id ?? ''}
                  onChange={(e) => handleSelectRig(e.target.value)}
                  aria-label={t('rig.presets')}
                >
                  {visibleUserRigs.length > 0 && (
                    <optgroup label={t('rig.userPresets')}>
                      {visibleUserRigs.map((rig) => (
                        <option key={rig.id} value={rig.id}>
                          ★ {rig.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {visibleFactoryRigs.length > 0 && (
                    <optgroup label={t('rig.factoryPresets')}>
                      {visibleFactoryRigs.map((rig) => (
                        <option key={rig.id} value={rig.id}>
                          {rig.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>
              <Button
                variant="secondary"
                size="sm"
                icon="add_circle"
                title={t('rig.blankRigHint')}
                onClick={() => {
                  if (!isRigDirty) applyNewBlankRig();
                  else guardAction(applyNewBlankRig);
                }}
              >
                {t('rig.blankRig')}
              </Button>

              <Button
                variant="secondary"
                size="sm"
                icon="cloud_download"
                className={styles.phoneT3kBtn}
                aria-label={`T3K — ${t('rig.browseTone')}`}
                title={t('rig.browseTone')}
                onClick={() => setT3kModalOpen(true)}
              >
                T3K
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="more_horiz"
                aria-label={t('rig.presetActions')}
                aria-haspopup="dialog"
                aria-expanded={presetSheetOpen}
                onClick={() => setPresetSheetOpen(true)}
              />
            </div>

            <div className={styles.phoneGlobalRigRow}>
              <button
                type="button"
                role="switch"
                aria-checked={globalRigEnabled}
                className={`${styles.globalToggleBtn} ${styles.globalToggleBtnFull} ${
                  globalRigEnabled ? styles.globalToggleBtnActive : ''
                }`}
                onClick={handleToggleGlobalRig}
              >
                <span className={styles.globalToggleLead}>
                  <span>{t('rig.global')}</span>
                </span>
                <span className={styles.globalToggleTrailing} aria-hidden="true">
                  <span className={styles.globalToggleState}>
                    {globalRigEnabled ? t('common.on') : t('common.off')}
                  </span>
                  <span className={styles.globalToggleTrack}>
                    <span className={styles.globalToggleThumb} />
                  </span>
                </span>
              </button>
            </div>

            {phoneRenameOpen && (
              <>
                <div className={styles.phoneRenameRow}>
                  <input
                    type="text"
                    value={rigNameDraft}
                    data-unsaved={rigNameDraft !== (activeSavedRig?.name ?? defaultCustomRigName) || undefined}
                    aria-label={t('rig.rigName')}
                    placeholder={t('rig.rigName')}
                    onChange={(e) => setRigNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (canOverwriteActiveRig) {
                          void handleSaveCurrent();
                        } else {
                          void handleSaveAsNew();
                        }
                        setPhoneRenameOpen(false);
                      }
                    }}
                  />
                  <Button
                    variant="primary"
                    size="sm"
                    icon={canOverwriteActiveRig ? 'save' : 'content_copy'}
                    disabled={isPresetBusy}
                    onClick={() => {
                      if (canOverwriteActiveRig) {
                        void handleSaveCurrent();
                      } else {
                        void handleSaveAsNew();
                      }
                      setPhoneRenameOpen(false);
                    }}
                  >
                    {canOverwriteActiveRig ? t('rig.saveRig') : t('rig.saveAsNew')}
                  </Button>
                </div>
                {!canOverwriteActiveRig && (
                  <p className={styles.phoneRenameHint}>{t('rig.factoryReadOnly')}</p>
                )}
              </>
            )}
          </div>
        ) : (
          <div className={styles.presetBar}>
            <label className={styles.fieldCol}>
              <span>
                {t('rig.presets')} ({visibleRigs.length})
              </span>
              <span className={styles.selectWrap}>
                <select
                  value={activeSavedRig?.id ?? ''}
                  onChange={(e) => handleSelectRig(e.target.value)}
                >
                  {visibleUserRigs.length > 0 && (
                    <optgroup label={t('rig.userPresets')}>
                      {visibleUserRigs.map((rig) => (
                        <option key={rig.id} value={rig.id}>
                          ★ {rig.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {visibleFactoryRigs.length > 0 && (
                    <optgroup label={t('rig.factoryPresets')}>
                      {visibleFactoryRigs.map((rig) => (
                        <option key={rig.id} value={rig.id}>
                          {rig.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </span>
            </label>

            <div className={styles.presetBrowseActions}>
              <Button
                variant="secondary"
                size="sm"
                icon="library_music"
                title={t('rig.catalogHint')}
                onClick={() => setPresetCatalogOpen(true)}
              >
                {t('rig.catalog')}
              </Button>

              <Button
                variant="secondary"
                size="sm"
                icon="add_circle"
                title={t('rig.blankRigHint')}
                onClick={() => {
                  if (!isRigDirty) applyNewBlankRig();
                  else guardAction(applyNewBlankRig);
                }}
              >
                {t('rig.blankRig')}
              </Button>

              <Button
                variant="secondary"
                size="sm"
                icon="cloud_download"
                title={t('rig.browseTone')}
                onClick={() => setT3kModalOpen(true)}
              >
                {t('rig.browseTone')}
              </Button>

              <button
                type="button"
                role="switch"
                aria-checked={globalRigEnabled}
                className={`${styles.globalToggleBtn} ${styles.globalTogglePush} ${
                  globalRigEnabled ? styles.globalToggleBtnActive : ''
                }`}
                title={globalRigEnabled ? t('rig.globalOff') : t('rig.globalHint')}
                onClick={handleToggleGlobalRig}
              >
                <span>{t('rig.global')}</span>
                <span className={styles.globalToggleTrack} aria-hidden="true">
                  <span className={styles.globalToggleThumb} />
                </span>
              </button>
            </div>

            <label className={styles.fieldCol}>
              <span>{t('rig.rigName')}</span>
              <input
                type="text"
                value={rigNameDraft}
                data-unsaved={rigNameDraft !== (activeSavedRig?.name ?? defaultCustomRigName) || undefined}
                placeholder={mode.state.profile === 'advanced' ? t('rig.rigName') : t('rig.placeholderExamples')}
                onChange={(e) => setRigNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (canOverwriteActiveRig) {
                      void handleSaveCurrent();
                    } else {
                      void handleSaveAsNew();
                    }
                  }
                }}
              />
            </label>

            <div className={styles.presetActions}>
              <Button
                variant={canOverwriteActiveRig ? 'primary' : 'secondary'}
                size="sm"
                icon="save"
                disabled={!canOverwriteActiveRig || isPresetBusy}
                title={
                  canOverwriteActiveRig
                    ? t('rig.overwrite', { name: activeSavedRig?.name ?? '' })
                    : t('rig.factoryReadOnly')
                }
                onClick={() => void handleSaveCurrent()}
              >
                {t('rig.saveRig')}
              </Button>
              <Button
                variant={canOverwriteActiveRig ? 'secondary' : 'primary'}
                size="sm"
                icon="content_copy"
                disabled={isPresetBusy}
                onClick={() => void handleSaveAsNew()}
              >
                {t('rig.saveAsNew')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="upload_file"
                disabled={isPresetBusy}
                title={t('rig.importJson')}
                onClick={() => importInputRef.current?.click()}
              >
                {t('common.import')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="download"
                title={
                  isTone3000Available
                    ? `${t('rig.exportJson')} (${t('rig.withIds')})`
                    : t('rig.exportJson')
                }
                onClick={handleExportJson}
              >
                {t('common.export')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="inventory_2"
                disabled={isPresetBusy}
                title={t('rig.exportBundleHint')}
                onClick={() => void handleExportBundle()}
              >
                {t('rig.exportBundle')}
              </Button>
              <Button
                variant="danger"
                size="sm"
                icon="delete"
                disabled={!canDeleteActiveRig || isPresetBusy}
                title={canDeleteActiveRig ? t('rig.deleteRig') : t('rig.cannotDelete')}
                onClick={() => setConfirmDeleteOpen(true)}
              >
                {t('common.delete')}
              </Button>
            </div>
          </div>
        )}
        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          className="sr-only"
          tabIndex={-1}
          aria-label={t('rig.importJson')}
          onChange={(e) => {
            handleImportJson(e.target.files?.[0] ?? null);
            e.target.value = '';
          }}
        />
        {isTone3000Available &&
          (data.pedalboard.nam.modelTone3000 || data.pedalboard.nam.irTone3000) && (
            <div className={styles.provenanceStrip}>
              {data.pedalboard.nam.modelTone3000 && (
                <span className={styles.provenanceItem}>
                  <span className="material-symbols-outlined" aria-hidden="true">
                    cloud_done
                  </span>
                  <span>
                    {t('rig.t3kAmpLabel')}{' '}
                    <strong>
                      {data.pedalboard.nam.modelTone3000.tone_title ||
                        data.pedalboard.nam.activeProfileName ||
                        t('rig.namCaptureFallback')}
                    </strong>
                  </span>
                  <span className={styles.provenanceId}>
                    #{data.pedalboard.nam.modelTone3000.tone_id}
                  </span>
                </span>
              )}
              {data.pedalboard.nam.irTone3000 && (
                <span className={styles.provenanceItem}>
                  <span className="material-symbols-outlined" aria-hidden="true">
                    speaker
                  </span>
                  <span>
                    {t('rig.t3kIrLabel')}{' '}
                    <strong>
                      {data.pedalboard.nam.irTone3000.tone_title ||
                        data.pedalboard.nam.activeIrName ||
                        t('rig.cabIrFallback')}
                    </strong>
                  </span>
                  <span className={styles.provenanceId}>
                    #{data.pedalboard.nam.irTone3000.tone_id}
                  </span>
                </span>
              )}
            </div>
          )}
      </Card>

      <RigBoardView
        board={data.pedalboard}
        namStatus={namStatus}
        dspBlockLoads={dspBlockLoads}
        onChangeBoard={setPedalboard}
      />

      {mobileRecordingEnabled && (
        <MobileRigJamDock
          recorder={rigJam.recorder}
          rigName={activeSavedRig?.name ?? rigNameDraft}
          captureMode={rigJam.captureMode}
          onChangeCaptureMode={rigJam.setCaptureMode}
          setupOpen={recordSetupOpen}
          onCloseSetup={() => setRecordSetupOpen(false)}
          onStartRecording={rigJam.startJam}
          jamTakesCount={rigJam.jamTakesCount}
          onOpenRecordings={() =>
            guardAction(() => navigate('/track-extraction?view=recordings&filter=rig_jam'))
          }
          reviewTake={rigJam.reviewTake}
          onReviewTakeChange={rigJam.setReviewTake}
          apiBaseUrl={recordingsApiUrl}
        />
      )}

      <RigPresetCatalogModal
        open={presetCatalogOpen}
        rigs={data.savedRigs}
        activeRigId={activeSavedRigId}
        auditionControls={auditionControls}
        onSelectRig={handleSelectRig}
        onClose={() => setPresetCatalogOpen(false)}
      />

      {t3kModalOpen && (
        <Suspense fallback={null}>
          <Tone3000Modal
            open={t3kModalOpen}
            board={data.pedalboard}
            engineStatus={namStatus}
            auditionControls={auditionControls}
            onChangeBoard={setPedalboard}
            onClose={() => setT3kModalOpen(false)}
          />
        </Suspense>
      )}

      <MobileActionSheet
        open={presetSheetOpen}
        title={activeSavedRig?.name ?? t('rig.presets')}
        actions={presetSheetActions}
        onClose={() => setPresetSheetOpen(false)}
      />

      <ModalDialog
        open={confirmDeleteOpen}
        title={t('rig.deleteModalTitle')}
        onClose={() => setConfirmDeleteOpen(false)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setConfirmDeleteOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" disabled={isPresetBusy} onClick={() => void handleConfirmDelete()}>
              {t('rig.deleteRig')}
            </Button>
          </>
        }
      >
        <p className={styles.subtitle}>
          {t('ui.deleteItem', { name: activeSavedRig?.name ?? '' })}{' '}
          {t('ui.deleteWarning')}
        </p>
      </ModalDialog>
    </div>
  );
}
