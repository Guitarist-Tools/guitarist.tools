import { useSavedTunings, useTabPlaybackCursor } from '../../state/practiceContext';
import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import type { StudyRange } from '../../domain/studyTimeline';
import type { TabMaterial } from '../../domain/studies';
import { barHasHeadroomArticulations } from '../../domain/tabArticulationGeometry';
import { resolveTabBarNumber, tabTimeSignatureLabel } from '../../domain/tabBars';
import {
  computeBarColumnGeometry,
  packBarsIntoFixedSystems,
  tabTieNeighbors,
  type TabTieNeighbors,
} from '../../domain/tabSheetLayout';
import { formatTuningSummary, getTuningStringLabels } from '../../domain/tuning';
import { useGlobalTabZoom } from '../../hooks/useGlobalTabZoom';
import { useI18n } from '../../i18n/useI18n';
import { TabArticulationOverlay } from '../tabs/TabArticulationOverlay';
import { TabRhythmSvg } from '../tabs/TabRhythmSvg';
import { TabZoomControl } from '../tabs/TabZoomControl';
import { computeLookaheadScrollTop } from '../../utils/tabScrollFollow';
import { computeAvailableScoreSpace } from './compactTabLayout';
import { BeatNoteIcon } from './StudyTempo';
import { useBarSelection } from './useBarSelection';
import styles from './CompactTab.module.css';

interface Props {
  tab: TabMaterial;
  label?: string;
  headerTools?: ReactNode;
  bar: number;
  step: number;
  range?: StudyRange;
  isPlaying?: boolean;
  onRange?: (range: StudyRange) => void;
  onSelect?: (bar: number) => void;
}

const BASE_ROW = 16;
const BASE_GUTTER = 32;
const INSET = 12;
const SCORE_SPACE_EPSILON_PX = 2;

function formatChordColumnFrets(
  column: TabMaterial['bars'][number]['columns'][number],
  stringCount: number,
): string {
  return Array.from({ length: stringCount }, (_, string) => {
    const note = column.notes.find(item => item.stringIndex === string);
    return !note || note.dead ? '×' : String(note.fret);
  }).reverse().join(' ');
}

type StaffProps = TabTieNeighbors & Pick<CompactTabMeasureProps, 'tab' | 'width' | 'fingering'> & {
  bar: number; rowHeight: number; zoom: number;
};

const Staff = memo(function Staff({ tab, bar, width, fingering, rowHeight, zoom, ...tieNeighbors }: StaffProps) {
  const measure = tab.bars[bar]!;
  const count = tab.tuning.stringCount;
  const { centers } = computeBarColumnGeometry(measure.columns, width);
  return <>
    <span className={styles.staff} style={{ height: rowHeight * count }} aria-hidden="true">
      {tab.tuning.midiNotes.map((_, index) => (
        <span key={index} className={styles.string} style={{ top: (index + 0.5) * rowHeight }} />
      ))}
      {measure.columns.map((column, index) => (
        <span className={styles.column} key={index} style={{ left: centers[index] }}>
          <span className={styles.mark}>
            {column.isPalmMuted && 'PM '}
            {column.pickStroke === 'down' ? '⊓' : column.pickStroke === 'up' ? 'V' : ''}
          </span>
          {column.notes.map((note, n) => (
            <span className={styles.note} data-fret={note.fret} key={n} style={{ top: (note.stringIndex + 0.5) * rowHeight }}>
              {note.dead ? '×' : note.ghost ? '(' + note.fret + ')' : note.fret}
              {fingering && column.notes.length > 1 && note.finger && <sup>{note.finger}</sup>}
            </span>
          ))}
        </span>
      ))}
      <TabArticulationOverlay bar={measure} prevBar={bar > 0 ? tab.bars[bar - 1]! : null}
        {...tieNeighbors} nextBarFirstCol={tab.bars[bar + 1]?.columns[0]}
        measureWidthPx={width} horizontalPaddingPx={0} rowHeightPx={rowHeight} stringCount={count}
        zoom={zoom} className={styles.effects} />
    </span>
    <TabRhythmSvg columns={measure.columns} stepsPerBar={measure.stepsPerBar}
      beats={measure.beats} beatType={measure.beatType}
      measureWidthPx={width} horizontalPaddingPx={0} zoom={zoom} showPickStrokes={false} className={styles.rhythm} />
    {fingering && <span className={styles.fingers} aria-hidden>
      {measure.columns.map((column, i) => column.notes.length === 1 && column.notes[0]!.finger &&
        <span key={i} style={{ left: centers[i] }}>{column.notes[0]!.finger}</span>)}
    </span>}
  </>;
});

export interface CompactTabMeasureProps extends TabTieNeighbors {
  readonly tab: TabMaterial;
  readonly measure: TabMaterial['bars'][number];
  readonly index: number;
  readonly width: number;
  readonly rowHeight?: number;
  readonly zoom?: number;
  readonly fingering: boolean;
  readonly isActive: boolean;
  readonly barPlayhead?: boolean;
  readonly activeStep: number;
  readonly isEnd: boolean;
  readonly isTouchAnchor: boolean;
  readonly isSelected: boolean | undefined;
  readonly isFocused: boolean;
  readonly interactive: boolean;
  readonly activeButtonRef?: RefObject<HTMLButtonElement | null>;
}

export const CompactTabMeasure = memo(function CompactTabMeasure({
  tab,
  measure,
  index,
  width,
  rowHeight = BASE_ROW,
  zoom = 1,
  fingering,
  isActive,
  barPlayhead,
  activeStep,
  isEnd,
  isTouchAnchor,
  isSelected,
  isFocused,
  interactive,
  activeButtonRef,
  ...tieNeighbors
}: CompactTabMeasureProps) {
  const { t } = useI18n();
  const geo = useMemo(
    () => (isActive && !barPlayhead ? computeBarColumnGeometry(measure.columns, width) : undefined),
    [isActive, barPlayhead, measure.columns, width],
  );
  const center = isActive && activeStep >= 0 ? geo?.centers[activeStep] : undefined;
  const markWidth = center !== undefined && geo ? Math.max(15, geo.widths[activeStep]!) : undefined;
  const timeSignature = tabTimeSignatureLabel(measure, tab.bars[index - 1]);

  return (
    <button
      type="button"
      className={styles.measure}
      data-bar-index={index}
      data-bar-playhead={barPlayhead || undefined}
      data-end={isEnd}
      data-touch-anchor={isTouchAnchor ? 'true' : undefined}
      ref={activeButtonRef}
      style={{ width }}
      aria-current={isActive ? 'true' : undefined}
      aria-pressed={isSelected}
      tabIndex={interactive ? (isFocused ? 0 : -1) : undefined}
      disabled={!interactive}
    >
      <span className={styles.heading}>
        <b>{t('callResp.barLabel', { n: measure.barNumber ?? index + 1 })}</b>
        {timeSignature && ' · ' + timeSignature}
        {measure.bpm && (
          <>
            {' · '}
            <span aria-hidden="true"><BeatNoteIcon base="quarter" dotted={false} /> = </span>
            {measure.bpm} BPM
          </>
        )}
        {measure.section && ' · ' + measure.section}
      </span>
      {measure.columns.map(column => column.chordName && (
        <span key={column.id} className="sr-only">
          {' · '}{column.chordName}
          {column.notes.length > 0 && ' ' + formatChordColumnFrets(column, tab.tuning.midiNotes.length)}
        </span>
      ))}
      {center !== undefined && markWidth !== undefined && (
        <mark style={{ left: center, width: markWidth }} />
      )}
      <Staff tab={tab} bar={index} {...tieNeighbors} width={width} fingering={fingering} rowHeight={rowHeight} zoom={zoom} />
    </button>
  );
});

export const CompactTab = memo(function CompactTab({
  tab,
  label,
  headerTools,
  bar,
  step,
  range,
  isPlaying = false,
  onRange,
  onSelect,
}: Props) {
  const savedTunings = useSavedTunings();
  const playbackCursor = useTabPlaybackCursor();
  const barPlayhead = isPlaying && playbackCursor === 'bar' && step >= 0;
  const visibleStep = barPlayhead ? -1 : step;
  const { t } = useI18n();
  const { zoom: tabZoom } = useGlobalTabZoom();
  const rowHeight = Math.round(BASE_ROW * tabZoom);
  const gutter = Math.round(BASE_GUTTER * tabZoom);
  const panelRef = useRef<HTMLDivElement>(null);
  const infoRef = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const lastSpaceRef = useRef<number | undefined>(undefined);
  const isDraggingRef = useRef(false);
  const domOverflowsRef = useRef(false);
  const resyncBudgetRef = useRef(0);
  const [width, setWidth] = useState(0);
  const [showFingers, setShowFingers] = useState(true);
  const hasFingers = useMemo(() => tab.bars.some(measure =>
    measure.columns.some(column => column.notes.some(note => note.finger))), [tab]);
  const labels = useMemo(() => getTuningStringLabels(tab.tuning), [tab.tuning]);
  const systems = useMemo(() => {
    // Keep complete bars together at equal measure width across every system row, matching global tab zoom.
    const available = Math.min(width - INSET * 2 - gutter, tab.bars.length * Math.round(420 * tabZoom));
    return packBarsIntoFixedSystems(tab.bars, available + gutter, tabZoom, gutter).map(system => ({
      ...system,
      // A single mark above the staff needs clearance across the whole row.
      headroom: system.bars.some(bar => barHasHeadroomArticulations(bar)
        || bar.columns.some(column => column.pickStroke || column.isPalmMuted)),
    }));
  }, [gutter, tab, tabZoom, width]);
  const systemStarts = useMemo(() => systems.map(s => s.startOffset), [systems]);
  const activeSystemIdx = useMemo(() => {
    for (let i = systems.length - 1; i >= 0; i -= 1) {
      if (bar >= systems[i]!.startOffset) return i;
    }
    return 0;
  }, [systems, bar]);
  const interactive = Boolean(onRange || onSelect);
  const { isDragging, touchAnchor, focusedBar, isBarSelected, containerProps } = useBarSelection({
    sheet,
    barCount: tab.bars.length,
    systemStarts,
    range,
    isPlaying,
    onRange,
    onSelect,
  });
  const overflows = useMemo(
    () =>
      width > 0 &&
      systems.some(system =>
        system.barWidths.reduce((sum, w) => sum + w, gutter + INSET * 2) > width),
    [gutter, systems, width],
  );

  // Screen-reader polite status announcement for touch anchor, selection changes, and clear.
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const [prevAnnounced, setPrevAnnounced] = useState<{ range?: StudyRange; touchAnchor?: number }>({
    range,
    touchAnchor,
  });
  if (
    prevAnnounced.touchAnchor !== touchAnchor ||
    prevAnnounced.range?.from !== range?.from ||
    prevAnnounced.range?.to !== range?.to
  ) {
    setPrevAnnounced({ range, touchAnchor });
    if (touchAnchor !== undefined) {
      setLiveAnnouncement(t('study.rangeAnchorArmed', { n: resolveTabBarNumber(tab.bars, touchAnchor) }));
    } else if (range) {
      setLiveAnnouncement(
        range.from === range.to
          ? t('study.rangeSingleSelected', { n: resolveTabBarNumber(tab.bars, range.from) })
          : t('study.rangeSelected', {
              from: resolveTabBarNumber(tab.bars, range.from),
              to: resolveTabBarNumber(tab.bars, range.to),
            }),
      );
    } else if (prevAnnounced.range) {
      setLiveAnnouncement(t('study.rangeCleared'));
    }
  }

  useLayoutEffect(() => {
    const node = sheet.current;
    const panel = panelRef.current;
    const info = infoRef.current;
    if (!node || !panel) return;

    // Observe only the header strip and preceding siblings (never `sheet` or
    // its ancestors) so writing `--score-space` cannot trigger a ResizeObserver loop.
    const measure = () => {
      const nextWidth = node.clientWidth;
      domOverflowsRef.current = node.scrollWidth > nextWidth + 1;
      setWidth(prev => (prev === nextWidth ? prev : nextWidth));
      const { spacePx, contained } = computeAvailableScoreSpace(node);
      if (contained) {
        node.dataset.contained = 'true';
      } else {
        delete node.dataset.contained;
      }
      if (
        lastSpaceRef.current === undefined ||
        Math.abs(spacePx - lastSpaceRef.current) >= SCORE_SPACE_EPSILON_PX
      ) {
        const shrinking = lastSpaceRef.current !== undefined && spacePx < lastSpaceRef.current;
        const previousHeight = node.clientHeight;
        lastSpaceRef.current = spacePx;
        node.style.setProperty('--score-space', `${spacePx}px`);
        // Opening a panel can clip a row at the bottom. Leave manual scrolling alone.
        if (shrinking && !isDraggingRef.current && current.current) {
          const row = current.current.closest<HTMLElement>(`.${styles.system}`);
          if (!row || row.offsetTop < node.scrollTop) return;
          const bottom = row.offsetTop + row.offsetHeight;
          if (bottom <= node.scrollTop + previousHeight && bottom > node.scrollTop + node.clientHeight) {
            node.scrollTop = Math.min(row.offsetTop - 4, bottom - node.clientHeight + 4);
          }
        }
      }
    };

    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    const syncSiblings = () => {
      if (!observer) return;
      observer.disconnect();
      if (info) observer.observe(info);
      for (let sib = panel.previousElementSibling; sib; sib = sib.previousElementSibling) {
        observer.observe(sib);
      }
    };

    syncSiblings();
    measure();

    const parent = panel.parentElement;
    const mutationObserver =
      parent && typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => {
            syncSiblings();
            measure();
          })
        : null;
    if (mutationObserver && parent) {
      mutationObserver.observe(parent, { childList: true });
    }

    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
    };
  }, []);

  useLayoutEffect(() => {
    resyncBudgetRef.current = 1;
  }, [tab, showFingers]);

  // Re-sync width symmetrically when vertical scrollbars appear or disappear after packing.
  useLayoutEffect(() => {
    const node = sheet.current;
    if (!node || width === 0) return;
    const nextWidth = node.clientWidth;
    domOverflowsRef.current = node.scrollWidth > nextWidth + 1;
    if (nextWidth <= 0 || Math.abs(nextWidth - width) < SCORE_SPACE_EPSILON_PX) return;
    if (nextWidth < width || resyncBudgetRef.current > 0) {
      if (nextWidth > width) resyncBudgetRef.current -= 1;
      setWidth(nextWidth);
    }
  }, [width, tab, showFingers]);

  const scrollVerticalToActive = useCallback(() => {
    const node = sheet.current;
    const active = current.current;
    if (!node || !active) return;
    const activeSystem = active.closest<HTMLElement>(`.${styles.system}`) ?? active;
    const nextSystem = activeSystem.nextElementSibling as HTMLElement | null;
    const top = activeSystem.offsetTop;
    const bottom = top + activeSystem.offsetHeight;
    const nextBottom = nextSystem ? nextSystem.offsetTop + nextSystem.offsetHeight : null;
    const targetTop = computeLookaheadScrollTop({
      viewportTop: node.scrollTop + 4,
      viewportBottom: node.scrollTop + node.clientHeight - 4,
      activeTop: top,
      activeBottom: bottom,
      nextBottom,
      hasNextSystem: Boolean(nextSystem),
      currentScrollTop: node.scrollTop,
      requireLookahead: isPlaying,
    });
    if (targetTop !== null) {
      node.scrollTop = targetTop;
    }
  }, [isPlaying]);

  const scrollHorizontalToActive = useCallback(() => {
    const node = sheet.current;
    const active = current.current;
    if (!node || !active) return;
    const marker = active.querySelector<HTMLElement>('mark');
    const x = active.offsetLeft + (marker?.offsetLeft ?? 0);
    if (x < node.scrollLeft || x + 24 > node.scrollLeft + node.clientWidth) {
      node.scrollLeft = Math.max(0, x - node.clientWidth / 3);
    }
  }, []);

  useLayoutEffect(() => {
    isDraggingRef.current = isDragging;
    if (!isDragging && isPlaying) {
      scrollVerticalToActive();
      if (overflows || domOverflowsRef.current) scrollHorizontalToActive();
    }
  }, [isDragging, isPlaying, overflows, scrollHorizontalToActive, scrollVerticalToActive]);

  // Vertical follow runs ONLY when the active system row or layout changes,
  // avoiding forced layout reflows on every step tick within the same system.
  useLayoutEffect(() => {
    if (isDraggingRef.current) return;
    scrollVerticalToActive();
  }, [activeSystemIdx, width, showFingers, tab, isPlaying, scrollVerticalToActive]);

  // Horizontal follow runs ONLY when the score overflows horizontally.
  useLayoutEffect(() => {
    if (isDraggingRef.current) return;
    if (!overflows && !domOverflowsRef.current) return;
    scrollHorizontalToActive();
  }, [bar, visibleStep, width, showFingers, overflows, scrollHorizontalToActive]);

  const showMeasureFingering = hasFingers && showFingers;
  const lastBarIndex = tab.bars.length - 1;
  const scoreLabel = label ?? t('study.bars');

  return <div className={styles.panel} ref={panelRef} style={{ '--tab-zoom': tabZoom } as CSSProperties}>
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {liveAnnouncement}
    </div>
    <div className={styles.info} ref={infoRef}>
      <span>{formatTuningSummary(tab.tuning, savedTunings)}
        {tab.capo > 0 && ' · ' + t('studyTab.capo') + ' ' + tab.capo}</span>
      {hasFingers && <label>
        <input type="checkbox" checked={showFingers} onChange={e => setShowFingers(e.target.checked)} />
        {t('bass.drill.showFingering')}
      </label>}
      {overflows && <span>{t('study.scrollTab')} <span aria-hidden="true">↔</span></span>}
      <div className={styles.infoTools}>
        {headerTools}
        <TabZoomControl compact />
      </div>
    </div>
    <div
      className={styles.sheet}
      ref={sheet}
      tabIndex={interactive ? undefined : 0}
      role={interactive ? undefined : 'region'}
      aria-label={interactive ? undefined : scoreLabel}
      {...containerProps}
    >
      <div
        className={styles.score}
        style={{ paddingInline: INSET }}
        role={interactive ? 'group' : undefined}
        aria-label={interactive ? scoreLabel : undefined}
      >
        {systems.map(system => <div className={styles.system} key={system.startOffset} data-headroom={system.headroom}>
          <span className={styles.labels} style={{ width: gutter }} aria-hidden>
            {labels.map((label, index) => <span key={index} style={{ height: rowHeight }}>{label}</span>)}
          </span>
          {system.bars.map((measure, i) => {
            const index = system.startOffset + i;
            const isActive = bar === index;
            return (
              <CompactTabMeasure
                key={index}
                tab={tab}
                {...tabTieNeighbors(system, i)}
                measure={measure}
                index={index}
                width={system.barWidths[i]!}
                rowHeight={rowHeight}
                zoom={tabZoom}
                fingering={showMeasureFingering}
                isActive={isActive}
                barPlayhead={isActive && barPlayhead}
                activeStep={isActive ? visibleStep : -1}
                isEnd={index === lastBarIndex}
                isTouchAnchor={touchAnchor === index}
                isSelected={isBarSelected(index)}
                isFocused={index === focusedBar}
                interactive={interactive}
                activeButtonRef={isActive ? current : undefined}
              />
            );
          })}
        </div>)}
      </div>
    </div>
  </div>;
});
