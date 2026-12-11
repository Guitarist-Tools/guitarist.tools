import { useId, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { TabBuilderToolbarProps } from './TabBuilderToolbar';
import {
  MobileTabEditPanel,
  MobileTabPlaybackPanel,
  MobileTabToolsPanel,
} from './MobileTabToolbarPanels';
import styles from './TabBuilder.module.css';

type MobileDrawerTab = 'playback' | 'edit' | 'tools';

const DRAWER_TABS: readonly { id: MobileDrawerTab; label: string; icon: string }[] = [
  { id: 'edit', label: 'Edit', icon: 'edit_note' },
  { id: 'playback', label: 'Playback', icon: 'speed' },
  { id: 'tools', label: 'More', icon: 'construction' },
];

/**
 * Reader-first mobile Tab Authoring toolbar: collapses to a single compact essential bar
 * (Play, Stop, Loop, Speed, Controls) by default so tablature fills the screen, expanding
 * into cleanly gridded Edit / Playback / More trays on demand.
 */
export function MobileTabToolbar(props: TabBuilderToolbarProps) {
  const { t } = useI18n();
  const [openTab, setOpenTab] = useState<MobileDrawerTab | null>(null);
  const speedSliderId = useId();
  const speedPct = Math.max(25, Math.min(150, Math.round(props.speedRatio * 100)));
  const isSpeedModified = Math.abs(props.speedRatio - 1) > 0.005;

  const toggleTab = (tab: MobileDrawerTab) => {
    setOpenTab((prev) => (prev === tab ? null : tab));
  };

  return (
    <div className={styles.mobileToolbarHost}>
      <div
        role="toolbar"
        aria-label="Tab builder controls"
        aria-controls={props.canvasId}
        className={styles.mobileEssentialRow}
      >
        <button
          type="button"
          className={`${styles.tbBtn} ${styles.tbBtnPrimary} ${styles.mobilePlayBtn}`}
          onClick={props.onTogglePlay}
          aria-label={props.isPlaying ? t('common.pause') : t('common.play')}
        >
          <span
            className={`material-symbols-outlined ${styles.mobileIconFill}`}
            aria-hidden="true"
          >
            {props.isPlaying ? 'pause' : 'play_arrow'}
          </span>
          <span>{props.isPlaying ? t('common.pause') : t('common.play')}</span>
        </button>

        <button
          type="button"
          className={`${styles.tbBtn} ${styles.mobileIconBtn}`}
          aria-disabled={!props.canStop}
          aria-label={t('common.stop')}
          onClick={() => props.canStop && props.onStop()}
        >
          <span
            className={`material-symbols-outlined ${styles.mobileIconFill}`}
            aria-hidden="true"
          >
            stop
          </span>
        </button>

        <button
          type="button"
          className={`${styles.tbBtn} ${styles.mobileIconBtn}`}
          aria-pressed={props.loopEnabled}
          aria-label={t('common.loop')}
          onClick={props.onToggleLoop}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            repeat
          </span>
        </button>

        <button
          type="button"
          className={`${styles.tbBtn} ${styles.tbMono} ${styles.mobileCompactPill}`}
          aria-expanded={openTab === 'playback'}
          aria-pressed={openTab === 'playback' || isSpeedModified || props.metronome.enabled}
          aria-label={`${t('common.speed')} ${speedPct}%`}
          onClick={() => toggleTab('playback')}
        >
          <span>{speedPct}%</span>
        </button>

        <button
          type="button"
          className={`${styles.tbBtn} ${styles.mobileExpandBtn}`}
          aria-expanded={openTab !== null}
          aria-pressed={openTab !== null}
          onClick={() => setOpenTab((prev) => (prev === null ? 'edit' : null))}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            {openTab !== null ? 'expand_less' : 'tune'}
          </span>
          <span>{openTab !== null ? 'Hide' : 'Controls'}</span>
        </button>
      </div>

      {openTab !== null && (
        <div className={styles.mobileDrawer}>
          <div className={styles.mobileDrawerTabs} role="tablist" aria-label="Tab control sections">
            {DRAWER_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={openTab === tab.id}
                className={`${styles.mobileDrawerTab} ${openTab === tab.id ? styles.mobileDrawerTabActive : ''}`}
                onClick={() => setOpenTab(tab.id)}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  {tab.icon}
                </span>
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          <div className={styles.mobileDrawerBody}>
            {openTab === 'playback' && (
              <MobileTabPlaybackPanel
                {...props}
                speedPct={speedPct}
                speedSliderId={speedSliderId}
              />
            )}
            {openTab === 'edit' && <MobileTabEditPanel {...props} />}
            {openTab === 'tools' && <MobileTabToolsPanel {...props} />}
          </div>
        </div>
      )}

      {props.matchEnabled && (
        <div className={styles.toolbarStatusRow}>
          <div className={styles.matchStatusGroup} role="status" aria-live="polite">
            <span
              className={`${styles.matchPill} ${props.matchNoteLabel ? styles.matchPillNote : ''} mono-tabular`}
            >
              {props.matchNoteLabel ? `Note: ${props.matchNoteLabel}` : 'Listening…'}
            </span>
            <span
              className={`${styles.matchPill} ${props.matchTotalCount > 0 && props.matchAccuracyPct >= 80 ? styles.matchPillSuccess : styles.matchPillAccent} mono-tabular`}
            >
              {props.matchAccuracyPct}% ({props.matchHitCount}/{props.matchTotalCount})
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
