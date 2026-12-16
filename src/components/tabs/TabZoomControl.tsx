import { memo, useState } from 'react';
import {
  clampSyncedTabZoom,
  DEFAULT_SYNCED_TAB_ZOOM,
  SYNCED_TAB_ZOOM_STEP,
} from '../../domain/trackStudioPrefs';
import { useGlobalTabZoom } from '../../hooks/useGlobalTabZoom';
import { useI18n } from '../../i18n/useI18n';
import styles from './TabZoomControl.module.css';

export interface TabZoomControlProps {
  /** Optional controlled zoom value; defaults to the global `syncedTabZoom` preference. */
  readonly zoom?: number;
  /** Optional controlled zoom callback; defaults to persisting global `syncedTabZoom`. */
  readonly onZoomChange?: (nextZoom: number) => void;
  /** Show a leading "Tab Zoom" label before the capsule. */
  readonly showLabel?: boolean;
  /** Slightly tighter horizontal footprint for dense headers. */
  readonly compact?: boolean;
  readonly className?: string;
}

/**
 * Shared `− [100%] +` tablature zoom control backed by the global `syncedTabZoom` preference.
 * Visually compact on phones (with expanded vertical tap area) so it sits cleanly in every
 * tab score header without crowding playback transport controls.
 */
export const TabZoomControl = memo(function TabZoomControl({
  zoom: controlledZoom,
  onZoomChange,
  showLabel = false,
  compact = false,
  className,
}: TabZoomControlProps) {
  const { t } = useI18n();
  const { zoom, zoomPct, canZoomOut, canZoomIn, isDefault, zoomOut, zoomIn, resetZoom } =
    useGlobalTabZoom(controlledZoom, onZoomChange);
  const [liveStatus, setLiveStatus] = useState('');

  const announceZoom = (nextZoom: number) => {
    setLiveStatus(`${t('syncedTab.tabZoom')} ${Math.round(clampSyncedTabZoom(nextZoom) * 100)}%`);
  };

  const handleZoomOut = () => {
    if (!canZoomOut) return;
    zoomOut();
    announceZoom(zoom - SYNCED_TAB_ZOOM_STEP);
  };

  const handleZoomIn = () => {
    if (!canZoomIn) return;
    zoomIn();
    announceZoom(zoom + SYNCED_TAB_ZOOM_STEP);
  };

  const handleReset = () => {
    if (isDefault) return;
    resetZoom();
    announceZoom(DEFAULT_SYNCED_TAB_ZOOM);
  };

  const readoutLabel = `${t('syncedTab.tabZoom')} ${zoomPct}%, ${t('syncedTab.zoomResetTitle')}`;

  return (
    <div
      className={[styles.wrapper, compact ? styles.compact : '', className ?? '']
        .filter(Boolean)
        .join(' ')}
      data-tab-zoom-control="true"
    >
      {showLabel && <span className={styles.label}>{t('syncedTab.tabZoom')}</span>}
      <div
        className={styles.capsule}
        role="group"
        aria-label={t('syncedTab.zoomControlsAria')}
      >
        <button
          type="button"
          className={`${styles.btn} ${styles.stepBtn}`}
          disabled={!canZoomOut}
          aria-label={t('syncedTab.zoomOutAria')}
          title={t('syncedTab.zoomOutGlobalTitle')}
          onClick={handleZoomOut}
        >
          −
        </button>
        <button
          type="button"
          className={`${styles.btn} ${styles.readoutBtn} ${!isDefault ? styles.readoutModified : ''} mono-tabular`}
          aria-label={readoutLabel}
          title={t('syncedTab.zoomResetTitle')}
          onClick={handleReset}
        >
          {zoomPct}%
        </button>
        <button
          type="button"
          className={`${styles.btn} ${styles.stepBtn}`}
          disabled={!canZoomIn}
          aria-label={t('syncedTab.zoomInAria')}
          title={t('syncedTab.zoomInGlobalTitle')}
          onClick={handleZoomIn}
        >
          +
        </button>
      </div>
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </span>
    </div>
  );
});
