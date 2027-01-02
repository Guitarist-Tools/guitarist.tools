import { memo, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { TabLoopRange, TabPos } from '../../audio/guitarSynth';
import type { TabMaterial } from '../../domain/studies';
import type { TabScoreView } from '../../domain/tabScoreView';
import { formatTuningSummary } from '../../domain/tuning';
import { useGlobalTabZoom } from '../../hooks/useGlobalTabZoom';
import { useI18n } from '../../i18n/useI18n';
import { useSavedTunings } from '../../state/practiceContext';
import { TabScoreViewControl } from '../tabs/TabScoreViewControl';
import { TabSheetView } from '../tabs/TabSheetView';
import { TabZoomControl } from '../tabs/TabZoomControl';
import { Card } from '../ui/Primitives';
import { computeAvailableScoreSpace } from './compactTabLayout';
import styles from './StudyToolbar.module.css';

const EMPTY_MATCH_MAP: Record<string, 'hit' | 'miss'> = {};
const SCORE_SPACE_EPSILON_PX = 2;

export interface StudyTabScoreCardProps {
  readonly tab: TabMaterial;
  readonly scoreView?: TabScoreView;
  readonly onScoreViewChange?: (view: TabScoreView) => void;
  readonly bpm: number;
  readonly activeCursor: TabPos | null;
  readonly subscribeCursor?: (listener: (pos: TabPos | null) => void) => () => void;
  readonly loopEnabled: boolean;
  readonly loopRange: TabLoopRange | null;
  readonly wholeBarLoop?: boolean;
  readonly isPlaying: boolean;
  readonly contained?: boolean;
  readonly readerScrollRef?: React.Ref<(barIndex: number) => void>;
  readonly headerTools?: ReactNode;
  readonly onLoopRangeChange: (next: TabLoopRange) => void;
  readonly onJumpToPos: (pos: TabPos) => void;
}

/**
 * Engraved tablature card for Tabs Exercises & Tab Reader. Uses `TabSheetView` so tab size,
 * density, and loop-handle interactions match Tab Builder, Tab Player, and Synced Tabs,
 * with a canvas-anchored global TabZoomControl (`− 100% +`) in the score header.
 */
export const StudyTabScoreCard = memo(function StudyTabScoreCard({
  tab,
  scoreView = 'tab',
  onScoreViewChange,
  bpm,
  activeCursor,
  subscribeCursor,
  loopEnabled,
  loopRange,
  wholeBarLoop = false,
  isPlaying,
  contained = false,
  readerScrollRef,
  headerTools,
  onLoopRangeChange,
  onJumpToPos,
}: StudyTabScoreCardProps) {
  const { t } = useI18n();
  const savedTunings = useSavedTunings();
  const { zoom } = useGlobalTabZoom();
  const headerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const lastSpaceRef = useRef<number | undefined>(undefined);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const inDialog = Boolean(viewport.closest('dialog'));
    const shouldContain = contained || inDialog;
    if (!shouldContain) {
      delete viewport.dataset.contained;
      viewport.dataset.scrollFlow = 'page';
      viewport.style.removeProperty('--score-space');
      lastSpaceRef.current = undefined;
      return;
    }

    delete viewport.dataset.scrollFlow;
    const measure = () => {
      const { spacePx } = computeAvailableScoreSpace(viewport);
      viewport.dataset.contained = 'true';
      if (
        lastSpaceRef.current === undefined ||
        Math.abs(spacePx - lastSpaceRef.current) >= SCORE_SPACE_EPSILON_PX
      ) {
        lastSpaceRef.current = spacePx;
        viewport.style.setProperty('--score-space', `${spacePx}px`);
      }
    };

    // Changing the available score height can resize the observed controls.
    // Apply their next measurement outside the current observer delivery.
    let frame: number | undefined;
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      frame ??= window.requestAnimationFrame(() => {
        frame = undefined;
        measure();
      });
    }) : null;
    const card = viewport.parentElement;
    if (observer) {
      if (headerRef.current) observer.observe(headerRef.current);
      for (let sib = card?.previousElementSibling ?? null; sib; sib = sib.previousElementSibling) {
        observer.observe(sib);
      }
    }
    measure();

    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
    };
  }, [contained, headerTools]);

  const tuningLabel =
    formatTuningSummary(tab.tuning, savedTunings) +
    (tab.capo > 0 ? ` · ${t('studyTab.capo')} ${tab.capo}` : '');

  return (
    <Card className={styles.scoreCard}>
      <div ref={headerRef} className={styles.scoreHeader} data-study-score-header="true">
        <div className={styles.scoreHeaderLeft}>
          <span className={styles.scoreTuning} data-study-score-tuning="true" title={tuningLabel}>
            {tuningLabel}
          </span>
          <span className={styles.scoreHint} aria-hidden="true">
            ·
          </span>
          <span className={styles.scoreHint}>
            {readerScrollRef
              ? t(loopEnabled ? 'tabs.readerSeekLoop' : 'tabs.readerSeek')
              : t(loopEnabled ? 'ui.dragLoop' : 'ui.seek')}
          </span>
        </div>

        <div className={styles.scoreHeaderRight}>
          {onScoreViewChange && <TabScoreViewControl value={scoreView} onChange={onScoreViewChange} />}
          <TabZoomControl compact />
        </div>

        {headerTools}
      </div>

      <div
        ref={viewportRef}
        className={`${styles.scoreViewport} ${contained ? styles.scoreViewportContained : ''}`}
        data-tab-scroll-viewport="true"
        data-contained={contained ? 'true' : undefined}
        data-scroll-flow={contained ? undefined : 'page'}
        role="region"
        aria-label={t('study.bars')}
        tabIndex={readerScrollRef ? -1 : undefined}
        onClickCapture={readerScrollRef ? event => {
          // Loop sweeps prevent default pointer focus. Space after a click should
          // play the score, even if the last focused control was a switch.
          if (event.detail && !(event.target as Element).closest('[data-loop-handle]')) {
            event.currentTarget.focus({ preventScroll: true });
          }
        } : undefined}
      >
        <TabSheetView
          bars={tab.bars}
          bpm={Math.round(bpm)}
          tuning={tab.tuning}
          scoreView={scoreView}
          capo={tab.capo}
          instrument={tab.instrument}
          activeCursor={activeCursor}
          subscribeCursor={subscribeCursor}
          matchMap={EMPTY_MATCH_MAP}
          loopEnabled={loopEnabled}
          loopRange={loopRange}
          wholeBarLoop={wholeBarLoop}
          isPlaying={isPlaying}
          zoom={zoom}
          showTopMeta={false}
          autoScrollMode="container-top"
          revealBarRef={readerScrollRef}
          onLoopRangeChange={onLoopRangeChange}
          onJumpToPos={onJumpToPos}
        />
      </div>
    </Card>
  );
});
