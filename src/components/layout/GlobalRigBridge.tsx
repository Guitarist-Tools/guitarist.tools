import { useEffect, type MouseEvent as ReactMouseEvent } from 'react';
import { NavLink } from 'react-router-dom';
import {
  activateGlobalLiveRig,
  subscribeExternalGlobalRigStop,
  useLiveSongRig,
} from '../../audio/liveSongRigController';
import type { PedalboardConfig, SavedRigPreset } from '../../domain/pedalboard';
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
  const globalRig = useLiveSongRig(savedRigs);

  useEffect(() => {
    if (!activeRigId || skipBoardSync) return;
    void activateGlobalLiveRig(activeRigId, pedalboard);
  }, [activeRigId, pedalboard, skipBoardSync]);

  useEffect(() => {
    return subscribeExternalGlobalRigStop(onExternalStop);
  }, [onExternalStop]);

  if (!showStatusBar) return null;

  const activeName =
    globalRig.activeRig?.name ??
    savedRigs.find((r) => r.id === activeRigId)?.name ??
    'Global Rig';

  const errorText = globalRig.error ?? globalRig.loadError;
  const barToneClass = errorText
    ? styles.globalRigBarDanger
    : globalRig.awaitingHeadphones
      ? styles.globalRigBarWarn
      : globalRig.isLive
        ? styles.globalRigBarLive
        : styles.globalRigBarNeutral;

  const statusLabel = errorText
    ? 'Error'
    : globalRig.awaitingHeadphones
      ? 'Headphones needed'
      : globalRig.isLive
        ? globalRig.latencyMs !== null
          ? `Live · ${globalRig.latencyMs.toFixed(1)} ms`
          : 'Live'
        : globalRig.isConnecting
          ? 'Starting…'
          : 'Active preset';

  return (
    <div
      className={`${styles.globalRigBar} ${barToneClass}`}
      role="region"
      aria-label="Active global rig"
    >
      <NavLink
        to="/rig-builder"
        onClick={onOpenRigBuilder}
        className={styles.globalRigInfo}
        title="Open Rig Builder"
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
        <span className="sr-only"> — Open Rig Builder</span>
      </NavLink>

      {(globalRig.awaitingHeadphones || errorText) && (
        <span className={styles.globalRigAlert} role="alert">
          {errorText ?? 'Built-in mic detected — put on headphones before enabling output.'}
        </span>
      )}

      <div className={styles.globalRigActions}>
        {globalRig.awaitingHeadphones && (
          <button
            type="button"
            className={styles.globalRigConfirmBtn}
            onClick={globalRig.confirmHeadphones}
          >
            Confirm Headphones
          </button>
        )}
        <button
          type="button"
          className={styles.globalRigBypassBtn}
          onClick={onBypass}
        >
          Bypass
        </button>
      </div>
    </div>
  );
}
