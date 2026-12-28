import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import { useStickyStuckState } from '../../utils/useStickyStuckState';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import { MobileTransportBar } from '../tabs/MobilePlaybackPrimitives';
import type { TabBuilderToolbarProps } from './TabBuilderToolbar';
import {
  MobileTabEditPanel,
  MobileTabPlaybackPanel,
  MobileTabToolsPanel,
} from './MobileTabToolbarPanels';
import styles from './TabBuilder.module.css';

type MobileDrawerTab = 'playback' | 'edit' | 'tools';

const DRAWER_TABS: readonly { id: MobileDrawerTab; labelKey: TranslationKey; icon: string }[] = [
  { id: 'playback', labelKey: 'tabStrip.playbackTab', icon: 'speed' },
  { id: 'edit', labelKey: 'tabs.edit', icon: 'edit_note' },
  { id: 'tools', labelKey: 'common.more', icon: 'construction' },
];

/**
 * Reader-first mobile Tab Authoring toolbar: collapses to a compact single-row sticky bar
 * (Play, Stop, Loop, Controls) so tablature fills the screen, expanding into cleanly gridded
 * Playback / Edit / More trays on demand.
 */
export function MobileTabToolbar(props: TabBuilderToolbarProps) {
  const { t } = useI18n();
  const [openTab, setOpenTab] = useState<MobileDrawerTab | null>(null);
  const tabsBaseId = useId();
  const drawerId = useId();
  const speedSliderId = useId();
  const stickyHostRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const drawerBodyRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollHeightRef = useRef<number | null>(null);
  const isStuck = useStickyStuckState(stickyHostRef);

  const updateOpenTab = (
    next: MobileDrawerTab | null | ((prev: MobileDrawerTab | null) => MobileDrawerTab | null),
  ) => {
    const resolvedNext = typeof next === 'function' ? next(openTab) : next;
    pendingScrollHeightRef.current = null;
    if (resolvedNext === openTab) return;

    if (typeof window !== 'undefined' && window.scrollY > 0) {
      const host = stickyHostRef.current;
      const surface = surfaceRef.current;
      if (host && surface && host.closest('dialog') === null) {
        const stickyTopPx = Math.max(0, parseFloat(getComputedStyle(host).top) || 0);
        if (host.getBoundingClientRect().top <= stickyTopPx + 4) {
          pendingScrollHeightRef.current = surface.getBoundingClientRect().height;
        }
      }
    }
    setOpenTab(resolvedNext);
  };

  useViewportClearanceMaxHeight({
    active: openTab !== null,
    scrollContainerRef: drawerBodyRef,
    surfaceRef,
    stickyHostRef,
    dependencyKey: `${openTab ?? ''}:${props.matchEnabled ? '1' : '0'}:${props.countInStatus ? '1' : '0'}:${props.sections.length > 0 ? '1' : '0'}`,
  });

  // When the sticky toolbar is pinned above the tab canvas, expanding/collapsing or switching
  // tabs changes its in-flow height above the canvas; compensate window.scrollY before paint
  // so the visible bar (e.g. after jumping to a section in Playback and tapping Hide) stays put.
  useIsomorphicLayoutEffect(() => {
    const prevHeight = pendingScrollHeightRef.current;
    pendingScrollHeightRef.current = null;
    if (prevHeight === null || typeof window === 'undefined' || window.scrollY <= 0) return;
    const host = stickyHostRef.current;
    const surface = surfaceRef.current;
    if (!host || !surface || host.closest('dialog') !== null) return;
    const nextHeight = surface.getBoundingClientRect().height;
    const delta = Math.round(nextHeight - prevHeight);
    if (Math.abs(delta) >= 4) {
      window.scrollTo({ top: Math.max(0, window.scrollY + delta), behavior: 'instant' });
    }
  }, [openTab]);
  const tabRefs = useRef<Partial<Record<MobileDrawerTab, HTMLButtonElement | null>>>({});
  const controlsBtnRef = useRef<HTMLButtonElement | null>(null);
  const speedPct = Math.max(25, Math.min(150, Math.round(props.speedRatio * 100)));

  const handleSurfaceKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (
      (e.target instanceof Element && e.target.closest('[popover]:popover-open')) ||
      e.currentTarget.querySelector('[popover]:popover-open')
    ) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    updateOpenTab(null);
    controlsBtnRef.current?.focus({ preventScroll: true });
  };

  const handleTabListKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!openTab) return;
    const currentIdx = DRAWER_TABS.findIndex((item) => item.id === openTab);
    if (currentIdx < 0) return;

    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    let nextIdx: number;
    if (e.key === 'ArrowRight') nextIdx = (currentIdx + (rtl ? -1 : 1) + DRAWER_TABS.length) % DRAWER_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx + (rtl ? 1 : -1) + DRAWER_TABS.length) % DRAWER_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = DRAWER_TABS.length - 1;
    else return;

    e.preventDefault();
    const nextTab = DRAWER_TABS[nextIdx]!.id;
    updateOpenTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  return (
    <div
      ref={stickyHostRef}
      data-mobile-tab-toolbar="true"
      className={`${styles.mobileToolbarHost} ${isStuck ? styles.mobileToolbarHostStuck : ''}`}
    >
      <div
        ref={surfaceRef}
        data-mobile-tab-toolbar-surface="true"
        className={styles.mobileToolbarSurface}
        onKeyDown={openTab !== null ? handleSurfaceKeyDown : undefined}
      >
        <div className={styles.mobileToolbarHeader} data-mobile-tab-toolbar-header="true">
          <MobileTransportBar
            toolbarLabel={t('tabStrip.builderControlsAria')}
            toolbarControlsId={props.canvasId}
            running={props.isPlaying}
            canStop={props.canStop}
            looping={props.loopEnabled}
            controlsOpen={openTab !== null}
            controlsDrawerId={drawerId}
            controlsBtnRef={controlsBtnRef}
            onPlayPause={props.onTogglePlay}
            onStop={props.onStop}
            onToggleLoop={props.onToggleLoop}
            onToggleControls={() => {
              updateOpenTab((prev) => (prev === null ? 'playback' : null));
            }}
          />
        </div>

        {openTab !== null && (
          <div id={drawerId} className={styles.mobileDrawer}>
            <div
              className={styles.mobileDrawerTabs}
              role="tablist"
              aria-label={t('tabStrip.controlSectionsAria')}
              onKeyDown={handleTabListKeyDown}
            >
              {DRAWER_TABS.map((tab) => {
                const isSelected = openTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      tabRefs.current[tab.id] = el;
                    }}
                    id={`${tabsBaseId}-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    aria-controls={`${tabsBaseId}-panel-${tab.id}`}
                    tabIndex={isSelected ? 0 : -1}
                    className={`${styles.mobileDrawerTab} ${isSelected ? styles.mobileDrawerTabActive : ''}`}
                    onClick={() => updateOpenTab(tab.id)}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      {tab.icon}
                    </span>
                    <span>{t(tab.labelKey)}</span>
                  </button>
                );
              })}
            </div>

            <div
              ref={drawerBodyRef}
              id={`${tabsBaseId}-panel-${openTab}`}
              role="tabpanel"
              aria-labelledby={`${tabsBaseId}-tab-${openTab}`}
              className={styles.mobileDrawerBody}
            >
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

        {(props.matchEnabled || props.countInStatus !== null) && (
          <div className={styles.toolbarStatusRow} data-mobile-tab-toolbar-status="true">
            <div className={styles.matchStatusGroup} role="status" aria-live="polite">
              {props.countInStatus && (
                <span className={`${styles.matchPill} ${styles.matchPillAccent} mono-tabular`}>
                  {t('tabMet.liveCountIn', {
                    beat: props.countInStatus.beat,
                    total: props.countInStatus.total,
                  })}
                </span>
              )}
              {props.matchEnabled && (
                <>
                  <span
                    className={`${styles.matchPill} ${props.matchNoteLabel ? styles.matchPillNote : ''} mono-tabular`}
                  >
                    {props.matchNoteLabel
                      ? t('tabStrip.noteLabel', { note: props.matchNoteLabel })
                      : t('common.listening')}
                  </span>
                  <span
                    className={`${styles.matchPill} ${props.matchTotalCount > 0 && props.matchAccuracyPct >= 80 ? styles.matchPillSuccess : styles.matchPillAccent} mono-tabular`}
                  >
                    {props.matchAccuracyPct}% ({props.matchHitCount}/{props.matchTotalCount})
                  </span>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
