import { useEffect, useReducer, useRef, type RefObject } from 'react';
import {
  deleteLocalModel,
  downloadLocalModel,
  useModelCompletedRevision,
  useModelDownloadProgress,
  useModelOperations,
} from '../../audio/localModelsApi';
import { useI18n } from '../../i18n/useI18n';
import type { JamEngineStatus } from '../../jam/types';
import { usePractice } from '../../state/store';
import type { TracksEngineStatus } from '../../tracks/types';
import { showAppToast } from '../ui/AppToast';
import {
  startJamRuntimeSetup,
  startTracksRuntimeSetup,
  useRuntimeSetupState,
} from './runtimeSetupStore';
import {
  formatModelError,
  handledOperationPromises,
  useEngineProbes,
  useExternalFailureToasts,
  useExternalSetupListeners,
  useInventoryProbe,
  useLatestTranslate,
  useRetryFocusRestore,
  type TranslateFn,
} from './useModelManagerProbes';

export interface ModelManagerFocusRefs {
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly retryBtnRef: RefObject<HTMLButtonElement | null>;
  readonly refreshBtnRef: RefObject<HTMLButtonElement | null>;
}

function createRuntimeSetupActions(
  tRef: RefObject<TranslateFn>,
  setEngineStatus: (next: TracksEngineStatus | null | undefined) => void,
  setJamStatus: (next: JamEngineStatus | null | undefined) => void,
) {
  const handleInstallRuntimePack = async () => {
    try {
      const next = await startTracksRuntimeSetup();
      setEngineStatus(next);
      showAppToast({ tone: 'success', message: tRef.current('settings.models.ready') });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message:
          err instanceof Error && err.message ? err.message : tRef.current('settings.models.failed'),
      });
    }
  };

  const handleInstallJamRuntime = async () => {
    try {
      const next = await startJamRuntimeSetup(tRef.current('settings.models.installingJam'));
      setJamStatus(next);
      showAppToast({ tone: 'success', message: tRef.current('jam.runtimeInstalledToast') });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message:
          err instanceof Error && err.message
            ? err.message
            : tRef.current('settings.models.jamFailed'),
      });
    }
  };

  return { handleInstallRuntimePack, handleInstallJamRuntime };
}

function createModelFileActions(tRef: RefObject<TranslateFn>) {
  const handleDownloadModel = async (modelId: string) => {
    const operation = downloadLocalModel(modelId);
    handledOperationPromises.add(operation);
    try {
      const updated = await operation;
      showAppToast({
        tone: 'success',
        message: tRef.current('settings.models.downloaded', { name: updated.name }),
      });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: formatModelError(err, 'settings.models.downloadFailed', tRef.current),
      });
    }
  };

  const handleDeleteModel = async (modelId: string) => {
    const operation = deleteLocalModel(modelId);
    handledOperationPromises.add(operation);
    try {
      const updated = await operation;
      showAppToast({
        tone: 'info',
        message: tRef.current('settings.models.removed', { name: updated.name }),
      });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: formatModelError(err, 'settings.models.removeFailed', tRef.current),
      });
    }
  };

  return { handleDownloadModel, handleDeleteModel };
}

/** Coordinates model inventory, engine status probes, runtime setup persistence, and actions. */
export function useModelManagerState({
  headingRef,
  retryBtnRef,
  refreshBtnRef,
}: ModelManagerFocusRefs) {
  const { t } = useI18n();
  const tRef = useLatestTranslate(t);
  const { data } = usePractice();
  const experimentalAiJam = data.experimentalAiJam === true;

  const operations = useModelOperations();
  const downloadProgress = useModelDownloadProgress();
  const completedRevision = useModelCompletedRevision();
  const runtimeSetup = useRuntimeSetupState();
  const [revision, bumpRevision] = useReducer((n: number) => n + 1, 0);

  const { summary, resetForRetry, lastConfirmedRevision, isInventoryProbing } = useInventoryProbe(
    revision,
    completedRevision,
    tRef,
  );
  const hasInstalledJamModel = summary?.models.some((m) => m.category === 'ai-jam' && m.installed);
  const showJamSection = experimentalAiJam || Boolean(hasInstalledJamModel);

  const { engineStatus, setEngineStatus, jamStatus, setJamStatus, isEngineProbing, isJamProbing } =
    useEngineProbes(revision, showJamSection, runtimeSetup.tracksRevision, runtimeSetup.jamRevision);

  const { externalRuntimeProgress, externalJamLog } = useExternalSetupListeners(
    Boolean(engineStatus?.isSettingUp && !runtimeSetup.tracksInstalling),
    Boolean(jamStatus?.isSettingUp && !runtimeSetup.jamInstalling),
  );
  useExternalFailureToasts(tRef);

  const pendingRetryFocusRef = useRef(false);
  const refreshLockRef = useRef(false);
  useRetryFocusRestore(summary, pendingRetryFocusRef, headingRef, retryBtnRef, refreshBtnRef);

  const isProbing = isInventoryProbing || isEngineProbing || isJamProbing;
  useEffect(() => {
    if (!isProbing) refreshLockRef.current = false;
  }, [isProbing]);

  const runtimeActions = createRuntimeSetupActions(tRef, setEngineStatus, setJamStatus);
  const modelActions = createModelFileActions(tRef);
  const isInstallingRuntime = runtimeSetup.tracksInstalling || engineStatus?.isSettingUp === true;
  const isInstallingJam = runtimeSetup.jamInstalling || jamStatus?.isSettingUp === true;
  const busy =
    isInstallingRuntime ||
    isInstallingJam ||
    operations.size > 0 ||
    lastConfirmedRevision !== completedRevision;

  const handleRefresh = () => {
    if (isProbing || refreshLockRef.current) return;
    refreshLockRef.current = true;
    setEngineStatus(undefined);
    if (showJamSection) setJamStatus(undefined);
    bumpRevision();
  };

  const handleRetry = () => {
    pendingRetryFocusRef.current = true;
    headingRef.current?.focus();
    resetForRetry();
    setEngineStatus(undefined);
    setJamStatus(undefined);
    bumpRevision();
  };

  return {
    experimentalAiJam,
    showJamSection,
    summary,
    engineStatus,
    jamStatus,
    operations,
    downloadProgress,
    busy,
    isProbing,
    isInstallingRuntime,
    isInstallingJam,
    runtimeProgress: runtimeSetup.tracksProgress ?? externalRuntimeProgress,
    jamSetupLog: runtimeSetup.jamLog ?? externalJamLog,
    ...runtimeActions,
    ...modelActions,
    handleRefresh,
    handleRetry,
  };
}
