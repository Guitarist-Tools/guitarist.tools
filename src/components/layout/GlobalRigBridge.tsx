import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  DEFAULT_OUTPUT_VOLUME_PCT,
  OUTPUT_VOLUME_MAX_PCT,
  OUTPUT_VOLUME_MIN_PCT,
} from '../../audio/liveMonitorMath';
import {
  activateGlobalLiveRig,
  bypassGlobalLiveRig,
  subscribeExternalGlobalRigStop,
  useLiveSongRig,
} from '../../audio/liveSongRigController';
import type { PedalboardConfig, SavedRigPreset } from '../../domain/pedalboard';
import { useI18n } from '../../i18n/useI18n';
import { useNavigationGuard } from '../../state/navigationGuard';
import { SYNC_RIG_ASSETS_UPDATED_EVENT } from '../../sync/rigAssetSync';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import { ChromaticTuner } from '../tuner/ChromaticTuner';
import styles from './GlobalRigBridge.module.css';

function GlobalRigTunerPopover() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { guardAction } = useNavigationGuard();
  const [open, setOpen] = useState(false);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);

  const closePopover = (restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus());
    }
  };

  useLayoutEffect(() => {
    if (!open || !hostRef.current || !panelRef.current) return;
    const syncTop = () => {
      const host = hostRef.current;
      const panel = panelRef.current;
      if (!host || !panel) return;
      const rect = host.getBoundingClientRect();
      panel.style.top = `max(calc(var(--safe-top) + 0.5rem), ${Math.max(8, Math.round(rect.bottom + 6))}px)`;
    };
    syncTop();
    window.addEventListener('resize', syncTop, { passive: true });
    window.addEventListener('scroll', syncTop, { passive: true });
    return () => {
      window.removeEventListener('resize', syncTop);
      window.removeEventListener('scroll', syncTop);
    };
  }, [open]);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      panelRef.current?.focus();
    }
    wasOpenRef.current = open;
  }, [open]);

  useViewportClearanceMaxHeight({
    active: open,
    scrollContainerRef: panelRef,
  });

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closePopover(true);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && hostRef.current && !hostRef.current.contains(target)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  return (
    <div ref={hostRef} className={styles.globalRigTunerHost}>
      <button
        ref={triggerRef}
        type="button"
        className={`${styles.globalRigTunerBtn} ${open ? styles.globalRigTunerBtnActive : ''}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
      >
        {t('tuner.navButton')}
      </button>
      {open && (
        <div
          ref={panelRef}
          tabIndex={-1}
          className={styles.globalRigTunerPopover}
          role="dialog"
          aria-label={t('tuner.title')}
        >
          <ChromaticTuner
            variant="popover"
            autoStart
            onClose={() => closePopover(true)}
            onOpenFullTuner={() => {
              guardAction(() => {
                setOpen(false);
                navigate('/tools?tool=tuner');
              });
            }}
          />
        </div>
      )}
    </div>
  );
}

interface GlobalRigBridgeProps {
  readonly activeRigId: string | null;
  readonly pedalboard: PedalboardConfig;
  readonly savedRigs: readonly SavedRigPreset[];
  readonly bypassed?: boolean;
  readonly showStatusBar: boolean;
  readonly skipBoardSync: boolean;
  readonly onToggleBypass: () => void;
  readonly onRemove: () => void;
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
  bypassed = false,
  showStatusBar,
  skipBoardSync,
  onToggleBypass,
  onRemove,
  onExternalStop,
  onOpenRigBuilder,
}: GlobalRigBridgeProps) {
  const { t } = useI18n();
  const globalRig = useLiveSongRig(savedRigs);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const volumeHostRef = useRef<HTMLDivElement | null>(null);
  const volumeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const volumePanelRef = useRef<HTMLLabelElement | null>(null);
  const pedalboardRef = useRef(pedalboard);
  useLayoutEffect(() => {
    pedalboardRef.current = pedalboard;
  }, [pedalboard]);

  // Activate on mount / preset switch when not bypassed; stop live DSP while keeping the bar
  // mounted when temporarily bypassed.
  useEffect(() => {
    if (bypassed) {
      void bypassGlobalLiveRig();
      return;
    }
    if (!activeRigId) return;
    void activateGlobalLiveRig(activeRigId, pedalboardRef.current, { retryIfError: true });
  }, [activeRigId, bypassed]);

  // Sync live pedalboard edits outside Rig Builder (LiveInputPanel handles knob edits inside it).
  useEffect(() => {
    if (!activeRigId || skipBoardSync || bypassed) return;
    void activateGlobalLiveRig(activeRigId, pedalboard, { retryIfError: false });
  }, [activeRigId, bypassed, pedalboard, skipBoardSync]);

  // Re-sync after disk-mirrored custom NAM/IR assets finish hydrating into IndexedDB at startup.
  useEffect(() => {
    const onAssetsUpdated = () => {
      if (!activeRigId || bypassed) return;
      void activateGlobalLiveRig(activeRigId, pedalboardRef.current, { retryIfError: false });
    };
    window.addEventListener(SYNC_RIG_ASSETS_UPDATED_EVENT, onAssetsUpdated);
    return () => window.removeEventListener(SYNC_RIG_ASSETS_UPDATED_EVENT, onAssetsUpdated);
  }, [activeRigId, bypassed]);

  useEffect(() => {
    return subscribeExternalGlobalRigStop(onExternalStop);
  }, [onExternalStop]);

  const isLive = !bypassed && globalRig.isLive;
  const isConnecting = !bypassed && globalRig.isConnecting;
  const awaitingHeadphones = !bypassed && globalRig.awaitingHeadphones;
  const errorText = bypassed ? null : (globalRig.error ?? globalRig.loadError);

  const canControlVolume =
    showStatusBar &&
    isLive &&
    !awaitingHeadphones &&
    typeof globalRig.setOutputVolumePct === 'function';
  const isVolumeOpen = volumeOpen && canControlVolume;

  useLayoutEffect(() => {
    if (!isVolumeOpen || !volumeHostRef.current || !volumePanelRef.current) return;
    const syncTop = () => {
      const host = volumeHostRef.current;
      const panel = volumePanelRef.current;
      if (!host || !panel) return;
      const rect = host.getBoundingClientRect();
      panel.style.top = `max(calc(var(--safe-top) + 0.5rem), ${Math.max(8, Math.round(rect.bottom + 6))}px)`;
    };
    syncTop();
    window.addEventListener('resize', syncTop, { passive: true });
    window.addEventListener('scroll', syncTop, { passive: true });
    return () => {
      window.removeEventListener('resize', syncTop);
      window.removeEventListener('scroll', syncTop);
    };
  }, [isVolumeOpen]);

  useEffect(() => {
    if (!isVolumeOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setVolumeOpen(false);
        window.requestAnimationFrame(() => volumeTriggerRef.current?.focus());
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && volumeHostRef.current && !volumeHostRef.current.contains(target)) {
        setVolumeOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [isVolumeOpen]);

  if (!showStatusBar) return null;

  const activeName =
    globalRig.activeRig?.name ??
    savedRigs.find((r) => r.id === activeRigId)?.name ??
    t('tabs.rig');

  const barToneClass = errorText
    ? styles.globalRigBarDanger
    : awaitingHeadphones
      ? styles.globalRigBarWarn
      : isLive
        ? styles.globalRigBarLive
        : styles.globalRigBarNeutral;

  const statusLabel = bypassed
    ? t('ui.bypassed')
    : errorText
      ? t('ui.error')
      : awaitingHeadphones
        ? t('ui.headphones')
        : isLive
          ? globalRig.latencyMs !== null
            ? `${t('rhythm.live')} · ${globalRig.latencyMs.toFixed(1)} ms`
            : t('rhythm.live')
          : isConnecting
            ? t('ui.starting')
            : t('ui.activePreset');

  return (
    <div
      data-global-rig-bar="true"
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
            bypassed
              ? styles.globalRigDotBypassed
              : errorText
                ? styles.globalRigDotDanger
                : awaitingHeadphones
                  ? styles.globalRigDotWarn
                  : isLive
                    ? styles.globalRigDotLive
                    : ''
          }`}
          aria-hidden="true"
        />
        <span className={styles.globalRigInfoText}>
          <span className={styles.globalRigName}>{activeName}</span>
          <span className={`${styles.globalRigMeta} mono-tabular`}>{statusLabel}</span>
        </span>
        <span className="sr-only">. {t('palette.goRig')}</span>
      </NavLink>

      {(awaitingHeadphones || errorText) && (
        <span className={styles.globalRigAlert} role="alert">
          {errorText ?? t('ui.micNotice')}
        </span>
      )}

      <div className={styles.globalRigActions}>
        {isLive && !awaitingHeadphones && typeof globalRig.setOutputVolumePct === 'function' && (() => {
          const volumePct = globalRig.outputVolumePct ?? DEFAULT_OUTPUT_VOLUME_PCT;
          const volumeIcon = volumePct === 0 ? 'volume_off' : 'volume_up';
          return (
            <div ref={volumeHostRef} className={styles.globalRigVolumeHost}>
              <button
                ref={volumeTriggerRef}
                type="button"
                className={`${styles.globalRigVolumeToggle} ${isVolumeOpen ? styles.globalRigTunerBtnActive : ''}`}
                aria-expanded={isVolumeOpen}
                aria-label={`${t('rig.live.volumeAria')}: ${volumePct}%`}
                title={t('rig.live.volumeHint')}
                onClick={() => setVolumeOpen((open) => !open)}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  {volumeIcon}
                </span>
              </button>
              <label
                ref={volumePanelRef}
                className={`${styles.globalRigVolume} ${isVolumeOpen ? styles.globalRigVolumeOpen : ''}`}
                title={t('rig.live.volumeHint')}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  {volumeIcon}
                </span>
                <input
                  type="range"
                  className={styles.globalRigVolumeSlider}
                  min={OUTPUT_VOLUME_MIN_PCT}
                  max={OUTPUT_VOLUME_MAX_PCT}
                  step={1}
                  value={volumePct}
                  aria-label={t('rig.live.volumeAria')}
                  aria-valuetext={`${volumePct}%`}
                  onChange={(e) => globalRig.setOutputVolumePct(Number(e.target.value))}
                />
                <span className={`${styles.globalRigVolumeValue} mono-tabular`}>
                  {volumePct}%
                </span>
              </label>
            </div>
          );
        })()}
        {awaitingHeadphones && (
          <button
            type="button"
            className={styles.globalRigConfirmBtn}
            onClick={() => globalRig.confirmHeadphones()}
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
        <GlobalRigTunerPopover />
        <button
          type="button"
          aria-pressed={bypassed}
          className={`${styles.globalRigBypassBtn} ${
            bypassed ? styles.globalRigBypassBtnActive : ''
          }`}
          onClick={onToggleBypass}
        >
          {t(bypassed ? 'ui.bypassed' : 'ui.bypass')}
        </button>
        <button
          type="button"
          className={styles.globalRigCloseBtn}
          aria-label={t('rig.globalOff')}
          title={t('rig.globalOff')}
          onClick={onRemove}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            close
          </span>
        </button>
      </div>
    </div>
  );
}
