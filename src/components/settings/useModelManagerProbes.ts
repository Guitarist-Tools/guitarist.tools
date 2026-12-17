import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  isModelOperationInProgressError,
  listLocalModels,
  subscribeModelDownloadProgress,
  subscribeModelOperationFailure,
  type ModelDownloadProgress,
  type StandaloneEnvironmentSummary,
} from '../../audio/localModelsApi';
import type { TranslationKey } from '../../i18n/locales/en';
import { getJamEngineStatus, subscribeJamSetupLogs } from '../../jam/jamApi';
import type { JamEngineStatus } from '../../jam/types';
import { getTracksEngineStatus } from '../../tracks/tracksApi';
import type { TracksEngineStatus } from '../../tracks/types';
import { showAppToast } from '../ui/AppToast';
import { STUDIO_RUNTIME_PACK_ID } from './runtimeSetupStore';

export type TranslateFn = (key: TranslationKey, vars?: Record<string, string | number>) => string;

export const handledOperationPromises = new WeakSet<Promise<unknown>>();

export function formatModelError(
  error: unknown,
  fallbackKey: TranslationKey,
  t: TranslateFn,
): string {
  if (isModelOperationInProgressError(error)) {
    return t('settings.models.operationInProgress');
  }
  return error instanceof Error && error.message ? error.message : t(fallbackKey);
}

export function useLatestTranslate(t: TranslateFn): RefObject<TranslateFn> {
  const ref = useRef<TranslateFn>(t);
  useEffect(() => {
    ref.current = t;
  }, [t]);
  return ref;
}

export function useInventoryProbe(
  revision: number,
  completedRevision: number,
  tRef: RefObject<TranslateFn>,
) {
  const [summary, setSummary] = useState<StandaloneEnvironmentSummary | null>();
  const [lastConfirmedRevision, setLastConfirmedRevision] = useState(completedRevision);
  const probeKey = `${revision}:${completedRevision}`;
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);

  useEffect(() => {
    let active = true;

    const handleFailure = () => {
      if (hasLoadedRef.current) {
        showAppToast({ tone: 'danger', message: tRef.current('settings.models.loadFailed') });
      } else {
        setSummary(null);
      }
      setLastConfirmedRevision(completedRevision);
    };

    void listLocalModels()
      .then((next) => {
        if (!active) return;
        if (next) {
          hasLoadedRef.current = true;
          setSummary(next);
          setLastConfirmedRevision(completedRevision);
        } else {
          handleFailure();
        }
      })
      .catch(() => {
        if (active) handleFailure();
      })
      .finally(() => {
        if (active) setSettledKey(probeKey);
      });

    return () => {
      active = false;
    };
  }, [probeKey, completedRevision, tRef]);

  const resetForRetry = () => {
    hasLoadedRef.current = false;
    setSummary(undefined);
  };

  return {
    summary,
    resetForRetry,
    lastConfirmedRevision,
    isInventoryProbing: settledKey !== probeKey,
  };
}

export function useEngineProbes(
  revision: number,
  showJamSection: boolean,
  tracksRevision: number,
  jamRevision: number,
) {
  const [engineStatus, setEngineStatus] = useState<TracksEngineStatus | null>();
  const [jamStatus, setJamStatus] = useState<JamEngineStatus | null>();
  const engineKey = `${revision}:${tracksRevision}`;
  const jamKey = showJamSection ? `${revision}:${jamRevision}` : null;
  const [settledEngineKey, setSettledEngineKey] = useState<string | null>(null);
  const [settledJamKey, setSettledJamKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getTracksEngineStatus()
      .catch(() => null)
      .then((next) => {
        if (active) setEngineStatus(next);
      })
      .finally(() => {
        if (active) setSettledEngineKey(engineKey);
      });
    return () => {
      active = false;
    };
  }, [engineKey]);

  useEffect(() => {
    if (!showJamSection || jamKey === null) return;
    let active = true;
    void getJamEngineStatus()
      .catch(() => null)
      .then((next) => {
        if (active) setJamStatus(next);
      })
      .finally(() => {
        if (active) setSettledJamKey(jamKey);
      });
    return () => {
      active = false;
      setJamStatus(undefined);
      setSettledJamKey(null);
    };
  }, [showJamSection, jamKey]);

  return {
    engineStatus,
    setEngineStatus,
    jamStatus: showJamSection ? jamStatus : undefined,
    setJamStatus,
    isEngineProbing: settledEngineKey !== engineKey,
    isJamProbing: jamKey !== null && settledJamKey !== jamKey,
  };
}

export function useExternalSetupListeners(
  isExternalTracksSetup: boolean,
  isExternalJamSetup: boolean,
) {
  const [externalRuntimeProgress, setExternalRuntimeProgress] =
    useState<ModelDownloadProgress | null>(null);
  const [externalJamLog, setExternalJamLog] = useState<string | null>(null);

  useEffect(() => {
    if (!isExternalTracksSetup) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void subscribeModelDownloadProgress((ev) => {
      if (!disposed && ev.id === STUDIO_RUNTIME_PACK_ID) setExternalRuntimeProgress(ev);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
      setExternalRuntimeProgress(null);
    };
  }, [isExternalTracksSetup]);

  useEffect(() => {
    if (!isExternalJamSetup) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void subscribeJamSetupLogs((line) => {
      if (!disposed) setExternalJamLog(line);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
      setExternalJamLog(null);
    };
  }, [isExternalJamSetup]);

  return {
    externalRuntimeProgress: isExternalTracksSetup ? externalRuntimeProgress : null,
    externalJamLog: isExternalJamSetup ? externalJamLog : null,
  };
}

export function useExternalFailureToasts(tRef: RefObject<TranslateFn>) {
  useEffect(() => {
    return subscribeModelOperationFailure(({ kind, error, promise }) => {
      if (handledOperationPromises.has(promise)) return;
      handledOperationPromises.add(promise);
      const fallbackKey =
        kind === 'download' ? 'settings.models.downloadFailed' : 'settings.models.removeFailed';
      showAppToast({ tone: 'danger', message: formatModelError(error, fallbackKey, tRef.current) });
    });
  }, [tRef]);
}

export function useRetryFocusRestore(
  summary: StandaloneEnvironmentSummary | null | undefined,
  pendingRef: RefObject<boolean>,
  headingRef: RefObject<HTMLHeadingElement | null>,
  retryBtnRef: RefObject<HTMLButtonElement | null>,
  refreshBtnRef: RefObject<HTMLButtonElement | null>,
) {
  useEffect(() => {
    if (!pendingRef.current) return;
    if (summary === undefined) {
      headingRef.current?.focus();
      return;
    }
    pendingRef.current = false;
    if (summary === null) {
      retryBtnRef.current?.focus();
    } else {
      refreshBtnRef.current?.focus();
    }
  }, [summary, pendingRef, headingRef, retryBtnRef, refreshBtnRef]);
}
