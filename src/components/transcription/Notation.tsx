import renderAbc from 'abcjs/src/api/abc_tunebook_svg.js';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { TabMaterial } from '../../domain/studies';
import { transcriptionScore } from '../../domain/transcriptionScore';
import { formatMidiNoteName } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import styles from './Notation.module.css';

interface Props {
  tab: TabMaterial;
  barIndex: number;
  step: number;
  onSeek: (barIndex: number, step: number) => void;
  label: string;
}

function engrave(node: HTMLDivElement, width: number, score: ReturnType<typeof transcriptionScore>) {
  renderAbc(node, score.abc, {
    add_classes: true, selectTypes: false, ariaLabel: '', foregroundColor: 'currentColor',
    scale: Math.min(1.25, Math.max(1, width / 360)),
    staffwidth: Math.max(240, width - 24), paddingleft: 10, paddingright: 10, paddingtop: 16, paddingbottom: 16,
    wrap: { preferredMeasuresPerLine: 4, minSpacing: 1.65, maxSpacing: 3 },
    afterParsing: score.afterParsing,
  });
  const bounds = node.getBoundingClientRect();
  const scale = bounds.width > 0 ? node.offsetWidth / bounds.width : 1;
  const glyphs = node.querySelectorAll<SVGGElement>('g.abcjs-note, g.abcjs-rest');
  const positions = Array.from(glyphs, glyph => {
    const heads = glyph.querySelectorAll('.abcjs-notehead');
    const head = heads[0] ?? glyph;
    const rect = head.getBoundingClientRect();
    const stack = heads.length > 1 ? glyph.getBoundingClientRect() : rect;
    return { left: (rect.left + rect.width / 2 - bounds.left) * scale,
      top: (stack.top + stack.height / 2 - bounds.top) * scale,
      height: Math.max(46, stack.height * scale + 12) };
  });
  return { positions, overflows: node.offsetWidth > width };
}

export function Notation({ tab: { bars, capo, instrument }, barIndex, step, onSeek, label }: Props) {
  const { t } = useI18n();
  const sheet = useRef<HTMLDivElement>(null);
  const staff = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const score = useMemo(() => transcriptionScore({ bars, capo, instrument }), [bars, capo, instrument]);
  const [layout, setLayout] = useState<{ score: typeof score } & ReturnType<typeof engrave>>();
  const active = useMemo(() => score.events.findIndex((event, i) => {
    const next = score.events[i + 1];
    return event.bar === barIndex && step >= event.step && (next?.bar !== barIndex || next.step > step);
  }), [score, barIndex, step]);

  // Resize or edit the music to engrave it again. Playback only moves the cursor.
  useLayoutEffect(() => {
    const node = staff.current!;
    const viewport = sheet.current!;
    let lastWidth = 0;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      const width = Math.min(viewport.clientWidth, bars.length * 500);
      if (width === lastWidth || !width) return;
      lastWidth = width;
      // Engraving changes the observed height. Write after the current
      // ResizeObserver delivery so WebKit doesn't drop resize notifications.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setLayout({ score, ...engrave(node, width, score) }));
    });
    observer.observe(viewport);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [score, bars.length]);

  useLayoutEffect(() => {
    const node = sheet.current!;
    const marker = current.current;
    if (!marker) return;
    const x = marker.offsetLeft;
    const y = marker.offsetTop + (staff.current?.parentElement?.offsetTop ?? 0);
    if (x - 14 < node.scrollLeft || x + 14 > node.scrollLeft + node.clientWidth) {
      node.scrollLeft = Math.max(0, x - node.clientWidth / 3);
    }
    if (y - 56 < node.scrollTop || y + 56 > node.scrollTop + node.clientHeight) {
      node.scrollTop = Math.max(0, y - node.clientHeight / 2);
    }
  }, [active, layout]);

  const activeLayout = layout?.score === score ? layout : undefined;

  const targets = useMemo(() => activeLayout?.positions.map((pos, i) => {
    const event = score.events[i];
    if (!event) return null;
    const pitches = event.notes.map(n => n.dead ? '×' : formatMidiNoteName(n.midiNote + capo));
    const bar = t('callResp.barLabel', { n: bars[event.bar]?.barNumber ?? event.bar + 1 });
    const title = bar + ' · ' + (event.step + 1) + ' · ' + (pitches.join(' ') || t('displacement.rest'));
    return <button key={i} type="button" aria-label={title} title={title}
      ref={i === active ? current : undefined} className={styles.event} aria-current={i === active || undefined}
      tabIndex={i === Math.max(0, active) ? 0 : -1} data-event={i} style={pos} />;
  }), [active, activeLayout, bars, capo, score, t]);

  return <div role="group" aria-label={label} ref={sheet} className={styles.sheet}
    onClick={e => {
      const event = score.events[Number((e.target as HTMLElement).dataset.event)];
      if (event) onSeek(event.bar, event.step);
    }}
    onKeyDown={e => {
      if (!(e.target instanceof HTMLButtonElement)) return;
      const next = e.key === 'ArrowLeft' ? e.target.previousElementSibling :
        e.key === 'ArrowRight' ? e.target.nextElementSibling : null;
      if (next instanceof HTMLButtonElement) {
        e.preventDefault();
        next.focus();
      }
    }}>
    {activeLayout?.overflows && <span className={styles.hint}>{t('study.scrollTab')} ↔</span>}
    <div className={styles.score}>
      <div ref={staff} className={styles.staff} aria-hidden="true" />
      {targets}
    </div>
  </div>;
}
