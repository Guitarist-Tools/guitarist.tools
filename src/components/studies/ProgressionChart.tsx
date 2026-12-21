import { lazy, memo, Suspense, useLayoutEffect, useMemo, useRef } from 'react';
import type { ChordStaffClef } from '../../domain/chordStaff';
import { formatFretTab } from '../../domain/chordCatalog';
import { resolveStudy, type StudyRange, type StudyTimeline } from '../../domain/studyTimeline';
import type { Study } from '../../domain/studies';
import { withVariations, type VariationPlan } from '../../domain/studyVariations';
import { useI18n } from '../../i18n/useI18n';
import { chordDiagram } from '../chords/chordDiagram';
import { ChordShapeThumbnail } from '../chords/ChordShapeThumbnail';
import styles from './Study.module.css';

const ChordStaff = lazy(() => import('./ChordStaff'));

interface Props {
  staff?: ChordStaffClef;
  study: Study;
  timeline: StudyTimeline;
  selected: number;
  pass?: number;
  plan?: VariationPlan;
  occurrence?: number;
  range?: StudyRange;
  looping: boolean;
  leftHanded: boolean;
  onSelect: (index: number) => void;
}

/** A single row keeps the next fingering in view even on small screens. */
export const ProgressionChart = memo(function ProgressionChart({
  staff, study, timeline, selected, pass, range, looping, leftHanded, onSelect, plan, occurrence = 0,
}: Props) {
  const { t } = useI18n();
  const row = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const harmony = study.harmony!;
  const varying = !!plan && pass !== undefined;
  const start = varying ? Math.max(0, occurrence - selected) : 0;
  const activeIndex = varying ? occurrence - start : selected;
  const cards = useMemo(() => {
    const changes = new Map<number, number>();
    if (!varying) for (const { index, bar } of timeline.occurrences) {
      if (!changes.has(index)) changes.set(index, bar);
    }
    const makeCard = (item: StudyTimeline['chords'][number], index: number, bar?: number, startsPass = false) => {
      const { chord, frets, symbol } = item;
      const diagram = !staff && frets && chordDiagram(frets, harmony.sequence.tuning, { leftHanded, chord });
      return { item, index, bar, startsPass, symbol, diagram, rootless: chord.rootless,
        tab: !staff && frets && formatFretTab(frets) };
    };
    // Keep a single cycle visible even if a short progression repeats
    // many times inside this pass.
    const end = start + timeline.chords.length + 1;
    const result = varying
      ? timeline.occurrences.slice(start, end).map(({ chord, index, bar }) => makeCard(chord, index, bar))
      : timeline.chords.map((item, i) => makeCard(item, i, changes.get(i)));
    // Include the next downbeat in the preview, also when the key rotates.
    if (pass !== undefined && (!varying || end > timeline.occurrences.length)
      && (looping || pass + 1 < study.repeats * (study.echo ? 2 : 1))) {
      const next = withVariations(study, resolveStudy(study, pass + 1, range, () => 0), plan);
      const first = next.occurrences[0];
      if (first) result.push(makeCard(first.chord, first.index, first.bar, true));
    }
    return result;
  }, [staff, harmony, timeline, leftHanded, looping, pass, range, study, start, varying, plan]);

  useLayoutEffect(() => {
    const strip = row.current;
    const active = current.current;
    if (!strip || !active) return;
    // scrollIntoView would also move the page, hiding the transport.
    const follow = () => { strip.scrollLeft = active.offsetLeft; };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [activeIndex, pass, start, staff]);

  if (staff) return <Suspense fallback={<span>{t('study.chart')}</span>}>
    <ChordStaff cards={cards} clef={staff} activeIndex={activeIndex} onSelect={pass === undefined ? onSelect : undefined} />
  </Suspense>;

  return <div className={styles.progression}>
    <div className={`${styles.chart} ${styles.strip}`} ref={row} role="group" aria-label={t('study.chart')}>
      {cards.map(({ index, bar, symbol, diagram, tab, rootless }, i) => {
        const active = i === activeIndex;
        const showDiagram = diagram && diagram.rows <= 6;
        return <button key={i} type="button" aria-pressed={active} ref={active ? current : undefined}
          aria-disabled={pass !== undefined} tabIndex={pass === undefined ? 0 : -1}
          aria-label={[symbol, rootless && t('chords.editor.rootless'), tab, bar !== undefined && t('callResp.barLabel', { n: bar + 1 }), harmony.durations[index]!.join('/')].filter(Boolean).join(' · ')}
          onClick={() => { if (pass === undefined) onSelect(index); }}>
          <small className={styles.location}>
            <span>{bar === undefined ? index + 1 : t('callResp.barLabel', { n: bar + 1 })}</span>
            <span>{harmony.durations[index]!.join('/')}</span>
          </small>
          <b>{symbol}</b>
          {rootless && <small>{t('chords.editor.rootless')}</small>}
          {showDiagram && <span className={styles.diagram}><ChordShapeThumbnail diagram={diagram} /></span>}
          {tab && <span className={showDiagram ? styles.compactTab : styles.gripTab}>{tab}</span>}
        </button>;
      })}
    </div>
  </div>;
});
