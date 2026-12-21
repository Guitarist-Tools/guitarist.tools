import renderAbc from 'abcjs/src/api/abc_tunebook_svg.js';
import { useId, useLayoutEffect, useMemo, useRef } from 'react';
import { chordStaff, type ChordStaffClef } from '../../domain/chordStaff';
import type { StudyTimeline } from '../../domain/studyTimeline';
import { useI18n } from '../../i18n/useI18n';
import styles from './ChordStaff.module.css';

interface Props {
  cards: readonly { item: StudyTimeline['chords'][number]; index: number; bar?: number; startsPass?: boolean }[];
  clef: ChordStaffClef;
  activeIndex: number;
  onSelect?: (index: number) => void;
}

export default function ChordStaff({ cards, clef, activeIndex, onSelect }: Props) {
  const { t } = useI18n();
  const row = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const systemId = useId();
  const { abc, labels } = useMemo(() => chordStaff(cards, clef), [cards, clef]);

  useLayoutEffect(() => {
    const viewport = row.current!;
    const node = sheet.current!;
    let lastWidth = 0;
    const engrave = () => {
      // Fill a short row without stretching a handful of chords across a wide screen.
      const width = Math.max(cards.length * 100 + 40,
        Math.min(viewport.clientWidth - 12, cards.length * 156 + 40));
      if (width === lastWidth) return;
      lastWidth = width;
      const [tune] = renderAbc(node, abc, {
        add_classes: true, selectTypes: false, ariaLabel: '', foregroundColor: 'currentColor',
        paddingtop: 0, paddingbottom: 0, paddingleft: 0, paddingright: 0, staffwidth: width,
        timeBasedLayout: { minWidth: width, minPadding: 0, align: 'center' },
      });
      const layout = tune?.lines[0]?.staffGroup;
      const svg = node.querySelector('svg');
      const system = node.querySelector('.abcjs-staff-wrapper');
      if (!svg || !system || !layout?.gridStart || !layout.gridEnd) return;
      // The grand staff's brace adds width outside the requested grid.
      svg.setAttribute('width', String(layout.gridEnd));
      system.id = systemId;
      viewport.style.setProperty('--clef-width', layout.gridStart + 'px');
      viewport.style.setProperty('--score-width', layout.gridEnd + 'px');
      viewport.style.setProperty('--score-height', svg.height.baseVal.value + 'px');
      viewport.scrollLeft = current.current ? current.current.offsetLeft - layout.gridStart : 0;
    };
    engrave();
    const observer = new ResizeObserver(engrave);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [abc, cards.length, systemId]);

  useLayoutEffect(() => {
    const viewport = row.current!;
    const active = current.current;
    if (active) viewport.scrollLeft = active.offsetLeft - gutter.current!.offsetWidth;
  }, [activeIndex]);

  return <div ref={row} className={styles.viewport} role="group" aria-label={t('study.chart')}>
    <div className={styles.system}>
      <div ref={sheet} className={styles.sheet} aria-hidden="true" />
      {/* A clipped reference keeps the clef and brace in view as the notes scroll. */}
      <div className={styles.clef} ref={gutter} aria-hidden="true">
        <svg><use href={'#' + systemId} /></svg>
      </div>
      {cards.map(({ item, index, bar }, i) => {
        const active = i === activeIndex;
        const location = bar === undefined ? index + 1 : t('callResp.barLabel', { n: bar + 1 });
        const rootless = item.chord.rootless && t('chords.editor.rootless');
        return <button key={i} ref={active ? current : undefined} type="button"
          aria-pressed={active} aria-disabled={!onSelect} tabIndex={onSelect ? 0 : -1}
          aria-label={[location, item.symbol, rootless, labels[i]].filter(Boolean).join(' · ')}
          title={labels[i]} onClick={() => onSelect?.(index)}>
          <small>{location}</small>
          <b>{item.symbol}</b>
          {rootless && <small>{rootless}</small>}
        </button>;
      })}
    </div>
  </div>;
}
