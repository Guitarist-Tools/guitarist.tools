import { useEffect, useLayoutEffect, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import { NavLink } from 'react-router-dom';
import {
  activateGlobalLiveRig,
  subscribeExternalGlobalRigStop,
  useLiveSongRig,
} from '../../audio/liveSongRigController';
import type { PedalboardConfig, SavedRigPreset } from '../../domain/pedalboard';
import { useI18n } from '../../i18n/useI18n';
import { SYNC_RIG_ASSETS_UPDATED_EVENT } from '../../sync/rigAssetSync';
import styles from './AppShell.module.css';

interface GlobalRigBridgeProps {
  readonly activeRigId: string | null;
  readonly pedalboard: PedalboardConfig;
  readonly savedRigs: readonly SavedRigPreset[];
  readonly showStatusBar: boolean;
  readonly skipBoardSync: boolean;
  readonly onBypass: () => void;
  readonly onExternalStop: () => void;
  readonly onOpenRigBuilder: (e: ReactMouseEvent<HTMLAnchorElement>) => void;
}

/**
 * Lazily loaded app-wide Global Rig runtime bridge + compact status bar.
 * Mounted only while `globalRigEnabled === true` so the initial app entry bundle
 * never eagerly loads `nativeLiveRig` or `namLibraryDb`.
 */
export default function GlobalRigBridge({
  activeRigId,
  pedalboard,
  savedRigs,
  showStatusBar,
  skipBoardSync,
  onBypass,
  onExternalStop,
  onOpenRigBuilder,
}: GlobalRigBridgeProps) {
  const { t } = useI18n();
  const globalRig = useLiveSongRig(savedRigs);
  const pedalboardRef = useRef(pedalboard);
  useLayoutEffect(() => {
    pedalboardRef.current = pedalboard;
  }, [pedalboard]);

  // Always activate on mount and whenever the chosen rig changes — including on Rig Builder —
  // so reloading/restarting or switching presets keeps the persisted global rig live.
  useEffect(() => {
    if (!activeRigId) return;
    void activateGlobalLiveRig(activeRigId, pedalboardRef.current, { retryIfError: true });
  }, [activeRigId]);

  // Sync live pedalboard edits outside Rig Builder (LiveInputPanel handles knob edits inside it).
  useEffect(() => {
    if (!activeRigId || skipBoardSync) return;
    void activateGlobalLiveRig(activeRigId, pedalboard, { retryIfError: false });
  }, [activeRigId, pedalboard, skipBoardSync]);

  // Re-sync after disk-mirrored custom NAM/IR assets finish hydrating into IndexedDB at startup.
  useEffect(() => {
    const onAssetsUpdated = () => {
      if (!activeRigId) return;
      void activateGlobalLiveRig(activeRigId, pedalboardRef.current, { retryIfError: false });
    };
    window.addEventListener(SYNC_RIG_ASSETS_UPDATED_EVENT, onAssetsUpdated);
    return () => window.removeEventListener(SYNC_RIG_ASSETS_UPDATED_EVENT, onAssetsUpdated);
  }, [activeRigId]);

  useEffect(() => {
    return subscribeExternalGlobalRigStop(onExternalStop);
  }, [onExternalStop]);

  if (!showStatusBar) return null;

  const activeName =
    globalRig.activeRig?.name ??
    savedRigs.find((r) => r.id === activeRigId)?.name ??
    t('tabs.rig');

  const errorText = globalRig.error ?? globalRig.loadError;
  const barToneClass = errorText
    ? styles.globalRigBarDanger
    : globalRig.awaitingHeadphones
      ? styles.globalRigBarWarn
      : globalRig.isLive
        ? styles.globalRigBarLive
        : styles.globalRigBarNeutral;

  const statusLabel = errorText
    ? t('ui.error')
    : globalRig.awaitingHeadphones
      ? t('ui.headphones')
      : globalRig.isLive
        ? globalRig.latencyMs !== null
          ? `${t('rhythm.live')} · ${globalRig.latencyMs.toFixed(1)} ms`
          : t('rhythm.live')
        : globalRig.isConnecting
          ? t('ui.starting')
          : t('ui.activePreset');

  return (
    <div
      className={`${styles.globalRigBar} ${barToneClass}`}
      role="region"
      aria-label={t('ui.globalRig')}
    >
      <NavLink
        to="/rig-builder"
        onClick={onOpenRigBuilder}
        className={styles.globalRigInfo}
        title={t('palette.goRig')}
      >
        <span
          className={`${styles.globalRigDot} ${
            errorText
              ? styles.globalRigDotDanger
              : globalRig.awaitingHeadphones
                ? styles.globalRigDotWarn
                : globalRig.isLive
                  ? styles.globalRigDotLive
                  : ''
          }`}
          aria-hidden="true"
        />
        <span className={styles.globalRigName}>{activeName}</span>
        <span className={`${styles.globalRigMeta} mono-tabular`}>{statusLabel}</span>
        <span className="sr-only">. {t('palette.goRig')}</span>
      </NavLink>

      {(globalRig.awaitingHeadphones || errorText) && (
        <span className={styles.globalRigAlert} role="alert">
          {errorText ?? t('ui.micNotice')}
        </span>
      )}

      <div className={styles.globalRigActions}>
        {globalRig.awaitingHeadphones && (
          <button
            type="button"
            className={styles.globalRigConfirmBtn}
            onClick={globalRig.confirmHeadphones}
          >
            {t('rig.live.headphonesConfirm')}
          </button>
        )}
        {errorText && activeRigId && (
          <button
            type="button"
            className={styles.globalRigConfirmBtn}
            onClick={() =>
              void activateGlobalLiveRig(activeRigId, pedalboard, { retryIfError: true })
            }
          >
            {t('common.retry')}
          </button>
        )}
        <button
          type="button"
          className={styles.globalRigBypassBtn}
          onClick={onBypass}
        >
          {t('ui.bypass')}
        </button>
      </div>
    </div>
  );
}
