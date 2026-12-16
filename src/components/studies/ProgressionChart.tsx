import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { formatFretTab } from '../../domain/chordCatalog';
import { resolveStudy, type StudyRange, type StudyTimeline } from '../../domain/studyTimeline';
import type { Study } from '../../domain/studies';
import { useI18n } from '../../i18n/useI18n';
import { chordDiagram } from '../chords/chordDiagram';
import { ChordShapeThumbnail } from '../chords/ChordShapeThumbnail';
import styles from './Study.module.css';

interface Props {
  study: Study;
  timeline: StudyTimeline;
  selected: number;
  pass?: number;
  range?: StudyRange;
  looping: boolean;
  leftHanded: boolean;
  onSelect: (index: number) => void;
}

/** A single row keeps the next fingering in view even on small screens. */
export const ProgressionChart = memo(function ProgressionChart({
  study, timeline, selected, pass, range, looping, leftHanded, onSelect,
}: Props) {
  const { t } = useI18n();
  const row = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const harmony = study.harmony!;
  const cards = useMemo(() => {
    const changes = new Map<number, number>();
    for (const frame of timeline.frames) {
      if (frame.change !== undefined && !changes.has(frame.change)) changes.set(frame.change, frame.bar);
    }
    const makeCard = (item: StudyTimeline['chords'][number], index: number, bar?: number) => {
      const { chord, frets, symbol } = item;
      const diagram = frets && chordDiagram(frets, harmony.sequence.tuning, { leftHanded, chord });
      return { index, bar, symbol, diagram, rootless: chord.rootless, tab: frets && formatFretTab(frets) };
    };
    const result = timeline.chords.map((item, i) => makeCard(item, i, changes.get(i)));
    // Include the next downbeat in the preview, also when the key rotates.
    if (pass !== undefined && (looping || pass + 1 < study.repeats * (study.echo ? 2 : 1))) {
      const next = resolveStudy(study, pass + 1, range);
      const first = next.frames.find(frame => frame.change !== undefined);
      if (first?.change !== undefined) result.push(makeCard(next.chords[first.change]!, first.change, first.bar));
    }
    return result;
  }, [harmony, timeline, leftHanded, looping, pass, range, study]);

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
  }, [selected, pass]);

  return <div className={styles.progression}>
    <div className={`${styles.chart} ${styles.strip}`} ref={row} role="group" aria-label={t('study.chart')}>
      {cards.map(({ index, bar, symbol, diagram, tab, rootless }, i) => {
        const active = i === selected;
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
