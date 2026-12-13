import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { StudyRange } from '../../domain/studyTimeline';
import type { TabMaterial } from '../../domain/studies';
import {
  computeBarColumnGeometry,
  packBarsIntoFixedSystems,
  UNIFORM_MEASURE_MIN_WIDTH_PX,
} from '../../domain/tabSheetLayout';
import { formatTuningSummary, getTuningStringLabels } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { TabArticulationOverlay } from '../tabs/TabArticulationOverlay';
import { TabRhythmSvg } from '../tabs/TabRhythmSvg';
import { computeLookaheadScrollTop } from '../../utils/tabScrollFollow';
import { computeAvailableScoreSpace } from './compactTabLayout';
import { BeatNoteIcon } from './StudyTempo';
import { useBarSelection } from './useBarSelection';
import styles from './CompactTab.module.css';

interface Props {
  tab: TabMaterial;
  bar: number;
  step: number;
  range?: StudyRange;
  isPlaying?: boolean;
  onRange?: (range: StudyRange) => void;
  onSelect?: (bar: number) => void;
}

const ROW = 24;
const GUTTER = 36;
const INSET = 12;
const SCORE_SPACE_EPSILON_PX = 2;

type StaffProps = Pick<Props, 'tab' | 'bar'> & { width: number; fingering: boolean };

const Staff = memo(function Staff({ tab, bar, width, fingering }: StaffProps) {
  const measure = tab.bars[bar]!;
  const count = tab.tuning.stringCount;
  const { centers } = computeBarColumnGeometry(measure.columns, width);
  return <>
    <span className={styles.staff} style={{ height: ROW * count }} aria-hidden="true">
      {tab.tuning.midiNotes.map((_, index) => (
        <span key={index} className={styles.string} style={{ top: (index + 0.5) * ROW }} />
      ))}
      {measure.columns.map((column, index) => (
        <span className={styles.column} key={index} style={{ left: centers[index] }}>
          <span className={styles.mark}>
            {column.isPalmMuted && 'PM '}
            {column.pickStroke === 'down' ? '⊓' : column.pickStroke === 'up' ? 'V' : ''}
          </span>
          {column.notes.map((note, n) => (
            <span className={styles.note} data-fret={note.fret} key={n} style={{ top: (note.stringIndex + 0.5) * ROW }}>
              {note.dead ? '×' : note.ghost ? '(' + note.fret + ')' : note.fret}
              {fingering && column.notes.length > 1 && note.finger && <sup>{note.finger}</sup>}
            </span>
          ))}
        </span>
      ))}
      <TabArticulationOverlay bar={measure} nextBarFirstCol={tab.bars[bar + 1]?.columns[0]}
        measureWidthPx={width} horizontalPaddingPx={0} rowHeightPx={ROW} stringCount={count}
        zoom={1.15} className={styles.effects} />
    </span>
    <TabRhythmSvg columns={measure.columns} stepsPerBar={measure.stepsPerBar}
      beats={measure.beats} beatType={measure.beatType}
      measureWidthPx={width} horizontalPaddingPx={0} showPickStrokes={false} className={styles.rhythm} />
    {fingering && <span className={styles.fingers} aria-hidden>
      {measure.columns.map((column, i) => column.notes.length === 1 && column.notes[0]!.finger &&
        <span key={i} style={{ left: centers[i] }}>{column.notes[0]!.finger}</span>)}
    </span>}
  </>;
});

export function CompactTab({ tab, bar, step, range, isPlaying = false, onRange, onSelect }: Props) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement>(null);
  const infoRef = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const lastSpaceRef = useRef<number | undefined>(undefined);
  const isDraggingRef = useRef(false);
  const resyncBudgetRef = useRef(0);
  const [width, setWidth] = useState(0);
  const [showFingers, setShowFingers] = useState(true);
  const hasFingers = useMemo(() => tab.bars.some(measure =>
    measure.columns.some(column => column.notes.some(note => note.finger))), [tab]);
  const labels = getTuningStringLabels(tab.tuning);
  const systems = useMemo(() => {
    // Keep complete bars together at equal measure width across every system row.
    const available = Math.min(width - INSET * 2 - GUTTER, tab.bars.length * 520);
    const sparse = tab.bars.every(measure => measure.stepsPerBar <= 8 ||
      (tab.bars.length <= 2 && measure.stepsPerBar <= 16 &&
        measure.columns.filter(column => column.notes.length || column.restDurationSteps).length <= 8));
    const pair = sparse && tab.bars.length > 1 && available >= 2 * 280;
    const target = pair ? Math.floor(available / 2) : available;
    const zoom = sparse
      ? Math.max(1.1, Math.min(2.6, target / UNIFORM_MEASURE_MIN_WIDTH_PX))
      : 1.45;
    return packBarsIntoFixedSystems(tab.bars, available + GUTTER, zoom, GUTTER);
  }, [tab, width]);
  const systemStarts = useMemo(() => systems.map(s => s.startOffset), [systems]);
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
  const overflows = width > 0 && systems.some(system =>
    system.barWidths.reduce((sum, w) => sum + w, GUTTER + INSET * 2) > width);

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
      setLiveAnnouncement(t('study.rangeAnchorArmed', { n: touchAnchor + 1 }));
    } else if (range) {
      setLiveAnnouncement(
        range.from === range.to
          ? t('study.rangeSingleSelected', { n: range.from + 1 })
          : t('study.rangeSelected', { from: range.from + 1, to: range.to + 1 }),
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
        lastSpaceRef.current = spacePx;
        node.style.setProperty('--score-space', `${spacePx}px`);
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
    if (nextWidth <= 0 || Math.abs(nextWidth - width) < SCORE_SPACE_EPSILON_PX) return;
    if (nextWidth < width || resyncBudgetRef.current > 0) {
      if (nextWidth > width) resyncBudgetRef.current -= 1;
      setWidth(nextWidth);
    }
  }, [width, tab, showFingers]);

  const scrollToActive = useCallback(() => {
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
    const marker = active.querySelector<HTMLElement>('mark');
    const x = active.offsetLeft + (marker?.offsetLeft ?? 0);
    if (x < node.scrollLeft || x + 24 > node.scrollLeft + node.clientWidth) {
      node.scrollLeft = Math.max(0, x - node.clientWidth / 3);
    }
  }, [isPlaying]);

  useLayoutEffect(() => {
    isDraggingRef.current = isDragging;
    if (!isDragging && isPlaying) scrollToActive();
  }, [isDragging, isPlaying, scrollToActive]);

  // Follow the cursor inside the score only. Never move page controls out of reach,
  // and pause cursor auto-scroll while a pointer drag selection is active.
  useLayoutEffect(() => {
    if (isDraggingRef.current) return;
    scrollToActive();
  }, [bar, step, width, showFingers, scrollToActive]);

  return <div className={styles.panel} ref={panelRef}>
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {liveAnnouncement}
    </div>
    <div className={styles.info} ref={infoRef}>
      <span>{formatTuningSummary(tab.tuning)}
        {tab.capo > 0 && ' · ' + t('studyTab.capo') + ' ' + tab.capo}</span>
      {hasFingers && <label>
        <input type="checkbox" checked={showFingers} onChange={e => setShowFingers(e.target.checked)} />
        {t('bass.drill.showFingering')}
      </label>}
      {overflows && <span>{t('study.scrollTab')} <span aria-hidden="true">↔</span></span>}
    </div>
    <div
      className={styles.sheet}
      ref={sheet}
      tabIndex={interactive ? undefined : 0}
      role={interactive ? undefined : 'region'}
      aria-label={interactive ? undefined : t('study.bars')}
      {...containerProps}
    >
      <div
        className={styles.score}
        style={{ paddingInline: INSET }}
        role={interactive ? 'group' : undefined}
        aria-label={interactive ? t('study.bars') : undefined}
      >
        {systems.map(system => <div className={styles.system} key={system.startOffset}>
          <span className={styles.labels} style={{ width: GUTTER }} aria-hidden>
            {labels.map((label, index) => <span key={index} style={{ height: ROW }}>{label}</span>)}
          </span>
          {system.bars.map((measure, i) => {
            const index = system.startOffset + i;
            const active = bar === index;
            const size = system.barWidths[i]!;
            const geo = active && step >= 0 ? computeBarColumnGeometry(measure.columns, size) : undefined;
            const center = geo?.centers[step];
            return <button
              key={index}
              type="button"
              className={styles.measure}
              data-bar-index={index}
              data-end={index === tab.bars.length - 1}
              data-touch-anchor={touchAnchor === index ? 'true' : undefined}
              ref={active ? current : undefined}
              style={{ width: size }}
              aria-current={active ? 'true' : undefined}
              aria-pressed={isBarSelected(index)}
              tabIndex={interactive ? (index === focusedBar ? 0 : -1) : undefined}
              disabled={!interactive}
            >
              <span className={styles.heading}>
                <b>{t('callResp.barLabel', { n: measure.barNumber ?? index + 1 })}</b>
                {(!measure.section || measure.beats) && <> · {measure.beats ?? 4}/{measure.beatType ?? 4}</>}
                {measure.bpm && (
                  <>
                    {' · '}
                    <span aria-hidden="true"><BeatNoteIcon base="quarter" dotted={false} /> = </span>
                    {measure.bpm} BPM
                  </>
                )}
                {measure.section && ' · ' + measure.section}
              </span>
              {center !== undefined && <mark style={{ left: center, width: Math.max(15, geo!.widths[step]!) }} />}
              <Staff tab={tab} bar={index} width={size} fingering={hasFingers && showFingers} />
            </button>;
          })}
        </div>)}
      </div>
    </div>
  </div>;
}
