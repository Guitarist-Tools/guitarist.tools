import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useBarSelection } from './useBarSelection';
import type { StudyRange } from '../../domain/studyTimeline';
import type { TabMaterial } from '../../domain/studies';
import { computeBarColumnGeometry, computeCompactMeasureWidthPx, packBarsIntoFixedSystems } from '../../domain/tabSheetLayout';
import { formatTuningSummary, getTuningStringLabels } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { TabArticulationOverlay } from '../tabs/TabArticulationOverlay';
import { TabRhythmSvg } from '../tabs/TabRhythmSvg';
import styles from './CompactTab.module.css';

interface Props {
  tab: TabMaterial;
  bar: number;
  step: number;
  range?: StudyRange;
  onRange?: (range: StudyRange) => void;
}

const ROW = 24;
const GUTTER = 36;
const INSET = 12;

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

export function CompactTab({ tab, bar, step, range, onRange }: Props) {
  const { t } = useI18n();
  const sheet = useRef<HTMLDivElement>(null);
  const { handlers } = useBarSelection(sheet, range, onRange);
  const current = useRef<HTMLButtonElement>(null);
  const [width, setWidth] = useState(0);
  const [showFingers, setShowFingers] = useState(true);
  const hasFingers = useMemo(() => tab.bars.some(measure =>
    measure.columns.some(column => column.notes.some(note => note.finger))), [tab]);
  const labels = getTuningStringLabels(tab.tuning);
  const systems = useMemo(() => {
    // Keep complete bars together. A short line has a natural reading width
    // even on a widescreen display. Dense scores keep their existing spacing.
    const available = Math.min(width - INSET * 2 - GUTTER, tab.bars.length * 520);
    const sparse = tab.bars.every(measure => measure.stepsPerBar <= 8);
    const widest = tab.bars.reduce((max, b) => Math.max(max, computeCompactMeasureWidthPx(b)), 1);
    const pair = sparse && tab.bars.length > 1 && available >= 2 * 280;
    const target = pair ? Math.floor(available / 2) : available;
    const zoom = sparse ? Math.max(1.3, Math.min(3.3, target / widest)) : 1.45;
    return packBarsIntoFixedSystems(tab.bars, available + GUTTER, zoom, GUTTER);
  }, [tab, width]);
  const overflows = width > 0 && systems.some(system =>
    system.barWidths.reduce((sum, w) => sum + w, GUTTER + INSET * 2) > width);

  useLayoutEffect(() => {
    const node = sheet.current!;
    // Controls, headers and optional views wrap independently of viewport width.
    // Use the actual space left above the mobile navigation or safe area.
    const measure = () => {
      setWidth(node.clientWidth);
      const bottom = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 12;
      const top = node.getBoundingClientRect().top;
      node.style.setProperty('--score-space', Math.floor(window.innerHeight - Math.max(0, top) - bottom - 2) + 'px');
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (let parent: HTMLElement | null = node; parent; parent = parent.parentElement) observer.observe(parent);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  // Follow the cursor inside the score only. Never move page controls out of reach.
  useLayoutEffect(() => {
    const node = sheet.current;
    const active = current.current;
    if (!node || !active) return;
    const top = active.offsetTop;
    const bottom = top + active.offsetHeight;
    if (top < node.scrollTop || bottom > node.scrollTop + node.clientHeight) node.scrollTop = top;
    const marker = active.querySelector<HTMLElement>('mark');
    const x = active.offsetLeft + (marker?.offsetLeft ?? 0);
    if (x < node.scrollLeft || x + 24 > node.scrollLeft + node.clientWidth) {
      node.scrollLeft = Math.max(0, x - node.clientWidth / 3);
    }
  }, [bar, step, width, showFingers]);

  return <div className={styles.panel}>
    <div className={styles.info}>
      <span>{formatTuningSummary(tab.tuning)}
        {tab.capo > 0 && ' · ' + t('studyTab.capo') + ' ' + tab.capo}</span>
      {hasFingers && <label>
        <input type="checkbox" checked={showFingers} onChange={e => setShowFingers(e.target.checked)} />
        {t('bass.drill.showFingering')}
      </label>}
      {overflows && <span>{t('study.scrollTab')} ↔</span>}
    </div>
    <div className={styles.sheet} ref={sheet} tabIndex={onRange ? undefined : 0}>
      <div className={styles.score} style={{ paddingInline: INSET }}>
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
            return <button key={index} type="button" className={styles.measure} data-end={index === tab.bars.length - 1}
              ref={active ? current : undefined} style={{ width: size }}
              aria-current={active || undefined} disabled={!onRange} {...handlers(index)}>
              <span className={styles.heading}>
                <b>{t('callResp.barLabel', { n: measure.barNumber ?? index + 1 })}</b>
                {(!measure.section || measure.beats) && <> · {measure.beats ?? 4}/{measure.beatType ?? 4}</>}
                {measure.bpm && ' · ♩ = ' + measure.bpm + ' BPM'}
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
