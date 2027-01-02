import glyphs from 'abcjs/src/write/creation/glyphs.js';
import { memo, type ReactNode } from 'react';
import {
  computeBarColumnGeometry,
  measureInsets,
  measureNoteBounds,
  TAB_STAFF_PADDING_PX,
} from '../../domain/tabSheetLayout';
import { signatureCount, STAFF_STEP as step, type TabStaffLayout } from '../../domain/tabStaffLayout';
import { computeTupletLabelY, tabStaffEvents, type StaffEvent } from '../../domain/tabStaffEvents';
import { measureEvents } from '../../domain/transcriptionScore';
import type { StaffMeasureProps } from './TabStaff';

const paths = new Map<string, string>();
function symbol(name: string, x: number, y: number, scale = 1) {
  let d = paths.get(name);
  if (!d) {
    const commands = glyphs.getPathForSymbol(0, 0, name, 1, 1);
    if (!commands) return null;
    d = commands.map(c => c.join(' ')).join(' ');
    paths.set(name, d);
  }
  return <path transform={`translate(${x - glyphs.getSymbolWidth(name) * scale / 2} ${y}) scale(${scale})`} d={d} />;
}

function clef(staff: TabStaffLayout, width: number) {
  const bass = staff.instrument === 'bass';
  const flat = staff.key.id.includes('b') || staff.key.id === 'F';
  const signs = flat ? [0, -3, 1, -2] : [-4, -1, -5, -2, 1];
  const count = signatureCount(staff.key);
  const meterX = (width + 25 + 10 * count) / 2;
  return <>
    {symbol(bass ? 'clefs.F' : 'clefs.G', 13, (bass ? -2 : 2) * step)}
    {symbol('8', 13, bass ? 25 : 36, 0.53)}
    {signs.slice(0, count).map((offset, i) =>
      <g key={i}>{symbol(flat ? 'accidentals.flat' : 'accidentals.sharp', 30 + 10 * i,
        (offset + (bass ? 2 : 0)) * step)}</g>)}
    {staff.timeSignature && <g data-staff-meter={staff.timeSignature}>
      {[staff.beats, staff.beatType].map((n, row) => <g key={row}>
        {String(n).split('').map((digit, i, digits) =>
          <g key={i}>{symbol(digit, meterX + 11 * (i - (digits.length - 1) / 2), row * 4 * step)}</g>)}
      </g>)}
    </g>}
  </>;
}

const accidentals: Record<string, string> = { '^': 'sharp', '_': 'flat', '=': 'nat' };
const durations: Record<number, string> = {
  128: 'whole', 64: 'half', 32: 'quarter', 16: '8th', 8: '16th', 4: '32nd', 2: '64th', 1: '128th',
};

function dots(count: number, x: number, y: number) {
  const cy = y % (2 * step) === 0 ? y - step : y;
  return Array.from({ length: count }, (_, i) => <circle key={i} cx={x + i * 4} cy={cy} r={1.35} />);
}

function tie(x1: number, x2: number, y: number, direction: number) {
  if (x2 <= x1) return null;
  const mid = (x1 + x2) / 2;
  const edge = y + 3 * direction;
  const arch = edge + Math.min(9, (x2 - x1) / 3) * direction;
  return <path d={`M${x1} ${edge} Q${mid} ${arch} ${x2} ${edge} Q${mid} ${arch + 2.6 * direction} ${x1} ${edge}`} />;
}

function placeEventHeads(event: StaffEvent) {
  const drawX = event.x + (event.xOffset ?? 0);
  const direction = event.stemUp ? 1 : -1;
  const dispStep = event.base === 128 ? 14.5 : 9.4;
  const tieInset = event.base === 128 ? 8 : 5;
  let displaced = false;
  const ordered = event.stemUp ? event.heads : [...event.heads].reverse();
  const placed = ordered.map((head, j) => {
    displaced = !displaced && j > 0 && Math.abs(head.y - ordered[j - 1]!.y) <= step;
    return { ...head, cx: displaced ? drawX + direction * dispStep : drawX };
  });
  return { drawX, direction, tieInset, placed };
}

function crossBarTieDirection(y: number, srcEvent?: StaffEvent, dstEvent?: StaffEvent): number {
  if (srcEvent?.voice === 1 || dstEvent?.voice === 1) return -1;
  if (srcEvent?.voice === 2 || dstEvent?.voice === 2) return 1;
  const chordEvent =
    dstEvent && dstEvent.heads.length > 1
      ? dstEvent
      : srcEvent && srcEvent.heads.length > 1
        ? srcEvent
        : undefined;
  if (chordEvent) {
    return y <= (chordEvent.top + chordEvent.bottom) / 2 ? -1 : 1;
  }
  return y > 0 ? 1 : -1;
}

// Split a single proportional quadratic crescent across the barline so tangent
// slope and thickness match on both measures. On system wraps, leave an open
// half-arch with a horizontal tangent at the margin.
function crossBarTie(
  head: number,
  barline: number,
  y: number,
  direction: number,
  side: 'in' | 'out',
  localSpan: number,
  otherSpan?: number,
) {
  const edge = y + 3 * direction;
  const midX = (head + barline) / 2;
  if (otherSpan === undefined) {
    const lift = Math.min(6, Math.max(3.2, localSpan * 0.22)) * direction;
    const inner = edge + lift;
    const outer = inner + 1.3 * direction;
    return <path d={`M${head} ${edge} Q${midX} ${inner} ${barline} ${inner} L${barline} ${outer} Q${midX} ${outer} ${head} ${edge} Z`} />;
  }
  const left = side === 'out' ? localSpan : otherSpan;
  const right = side === 'in' ? localSpan : otherSpan;
  const span = left + right;
  const t = left / span;
  const liftMag = Math.min(9.5, Math.max(3.6, span * 0.18));
  const innerLift = liftMag * direction;
  const outerLift = (liftMag + 2.6) * direction;
  const innerJoin = edge + 2 * t * (1 - t) * innerLift;
  const outerJoin = edge + 2 * t * (1 - t) * outerLift;
  if (side === 'out') {
    const innerCtrl = edge + t * innerLift;
    const outerCtrl = edge + t * outerLift;
    return <path d={`M${head} ${edge} Q${midX} ${innerCtrl} ${barline} ${innerJoin} L${barline} ${outerJoin} Q${midX} ${outerCtrl} ${head} ${edge} Z`} />;
  }
  const overlap = 0.25;
  const innerSlope = (2 * (1 - 2 * t) * innerLift) / span;
  const outerSlope = (2 * (1 - 2 * t) * outerLift) / span;
  const joinX = barline - overlap;
  const innerJoinAdj = innerJoin - overlap * innerSlope;
  const outerJoinAdj = outerJoin - overlap * outerSlope;
  const innerCtrl = edge + (1 - t) * innerLift;
  const outerCtrl = edge + (1 - t) * outerLift;
  return <path d={`M${joinX} ${innerJoinAdj} Q${midX} ${innerCtrl} ${head} ${edge} Q${midX} ${outerCtrl} ${joinX} ${outerJoinAdj} Z`} />;
}

function findMatchingNeighborHead(
  events: readonly StaffEvent[] | undefined,
  predicate: (event: StaffEvent, idx: number) => boolean,
  midiNote: number,
  stringIndex: number,
  voice: 1 | 2 | undefined,
  requireTied: boolean,
): { event: StaffEvent; cx: number; tieInset: number } | undefined {
  if (!events) return undefined;
  let fallback: { event: StaffEvent; cx: number; tieInset: number } | undefined;
  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i]!;
    if (!predicate(ev, i)) continue;
    if (voice !== undefined && ev.voice !== undefined && ev.voice !== voice) continue;
    const { placed, tieInset } = placeEventHeads(ev);
    for (const h of placed) {
      if (h.note.dead || h.note.midiNote !== midiNote) continue;
      if (requireTied && !h.note.tied) continue;
      if (h.note.stringIndex === stringIndex) {
        return { event: ev, cx: h.cx, tieInset };
      }
      fallback ??= { event: ev, cx: h.cx, tieInset };
    }
  }
  return fallback;
}

function repeatMark(x: number, direction: number) {
  return <g>
    <path stroke="currentColor" strokeWidth="2.4" d={`M${x + direction * 1.2} ${-4 * step} v${8 * step}`} />
    <path stroke="currentColor" d={`M${x + direction * 4} ${-4 * step} v${8 * step}`} />
    {[-step, step].map(y => <circle key={y} cx={x + direction * 7.5} cy={y} r={1.4} />)}
  </g>;
}

function measure(
  {
    bar,
    staff,
    geometry,
    prevBar,
    nextBarFirstCol,
    tieSourceBar,
    tieSourceWidthPx,
    tieSourceLeadPadPx,
    tieTargetBar,
    tieTargetWidthPx,
    tieTargetLeadPadPx,
  }: StaffMeasureProps,
  start: number,
  end: number,
) {
  const events = tabStaffEvents(bar, staff, geometry, prevBar);
  const prevBarLastNotes = prevBar ? (measureEvents(prevBar).at(-1)?.notes ?? []) : null;
  let sourceEvents: readonly StaffEvent[] | undefined;
  let sourceEnd = 0;
  if (tieSourceBar && tieSourceWidthPx !== undefined) {
    const sourceInsets = measureInsets(tieSourceBar, staff.zoom, tieSourceLeadPadPx ?? 0);
    const sourceNoteWidthPx = measureNoteBounds(
      { left: 0, width: tieSourceWidthPx },
      sourceInsets.leadPadPx,
      sourceInsets.trailPadPx,
    ).width;
    const sourceGeom = computeBarColumnGeometry(tieSourceBar.columns, sourceNoteWidthPx);
    sourceEvents = tabStaffEvents(tieSourceBar, staff, sourceGeom);
    sourceEnd = (sourceNoteWidthPx + sourceInsets.trailPadPx + TAB_STAFF_PADDING_PX) / staff.zoom;
  }
  let targetEvents: readonly StaffEvent[] | undefined;
  let targetStart = 0;
  if (tieTargetBar && tieTargetWidthPx !== undefined) {
    const targetInsets = measureInsets(tieTargetBar, staff.zoom, tieTargetLeadPadPx ?? 0);
    const targetNoteWidthPx = measureNoteBounds(
      { left: 0, width: tieTargetWidthPx },
      targetInsets.leadPadPx,
      targetInsets.trailPadPx,
    ).width;
    const targetGeom = computeBarColumnGeometry(tieTargetBar.columns, targetNoteWidthPx);
    targetEvents = tabStaffEvents(tieTargetBar, staff, targetGeom, bar);
    targetStart = -(targetInsets.leadPadPx + TAB_STAFF_PADDING_PX) / staff.zoom;
  }
  // Pre-compute shared accidental X anchor and horizontal lanes per step so
  // Voice 1 and Voice 2 accidentals at the same column never overlap.
  const stepSignRows = new Map<number, number[]>();
  const stepAccidentalX = new Map<number, number>();
  for (const event of events) {
    const drawX = event.x + (event.xOffset ?? 0);
    const direction = event.stemUp ? 1 : -1;
    const dispStep = event.base === 128 ? 14.5 : 9.4;
    const ordered = event.stemUp ? event.heads : [...event.heads].reverse();
    let displaced = false;
    const hasLeftDisplaced = !event.stemUp && ordered.some((head, j) => {
      displaced = !displaced && j > 0 && Math.abs(head.y - ordered[j - 1]!.y) <= step;
      return displaced && drawX + direction * dispStep < event.x;
    });
    const candidateAccX = event.x - (hasLeftDisplaced ? (event.base === 128 ? 24.5 : 19.4) : event.base === 128 ? 12 : 10);
    const prevAccX = stepAccidentalX.get(event.step);
    if (prevAccX === undefined || candidateAccX < prevAccX) {
      stepAccidentalX.set(event.step, candidateAccX);
    }
    if (!stepSignRows.has(event.step)) {
      stepSignRows.set(event.step, []);
    }
  }

  return events.map((event, index) => {
    const { heads, base, x, stemUp, stemEnd, flags, beamLeft, beamRight, top, bottom } = event;
    const drawX = x + (event.xOffset ?? 0);
    const nextInVoice = events[index + 1]?.voice === event.voice ? events[index + 1] : undefined;
    const nextDrawX = nextInVoice ? nextInVoice.x + (nextInVoice.xOffset ?? 0) : 0;
    const isFirstInVoice = index === 0 || events[index - 1]?.voice !== event.voice;
    const direction = stemUp ? 1 : -1;
    const tieDirection = event.voice === 1 ? -1 : event.voice === 2 ? 1 : direction;
    const stemX = drawX + direction * 4.65;
    const stemStart = stemUp ? bottom : top;
    const beamed = beamRight || beamLeft;
    const tuplet = event.tuplet?.slice(1).split(':').map(Number);
    const lastCandidate = tuplet ? events[index + tuplet[2]! - 1] : undefined;
    const last = lastCandidate && lastCandidate.voice === event.voice ? lastCandidate : undefined;
    const lastDrawX = last ? last.x + (last.xOffset ?? 0) : 0;
    const level = Math.max(beamLeft, beamRight);
    const signRows = stepSignRows.get(event.step)!;
    const { tieInset, placed } = placeEventHeads(event);
    const nextTieInset = nextInVoice?.base === 128 ? 8 : 5;
    const anyRightDisplaced = placed.some(p => p.cx > drawX);
    const accidentalX = stepAccidentalX.get(event.step)!;
    const dotX = drawX + (anyRightDisplaced ? (base === 128 ? 22.5 : 17.4) : base === 128 ? 11 : 8);
    const ledgerPad = base === 128 ? 10 : 8;
    const ledgerLines: ReactNode[] = [];
    for (const side of [-1, 1]) {
      for (let line = 6 * step; line <= (side === -1 ? -top : bottom); line += 2 * step) {
        let minCx = drawX;
        let maxCx = drawX;
        for (const p of placed) {
          if (side === -1 ? p.y <= -line : p.y >= line) {
            if (p.cx < minCx) minCx = p.cx;
            if (p.cx > maxCx) maxCx = p.cx;
          }
        }
        const left = minCx - ledgerPad;
        const span = maxCx - minCx + ledgerPad * 2;
        ledgerLines.push(<path key={side * line} stroke="currentColor" strokeWidth="0.85"
          d={`M${left} ${side * line} h${span}`} />);
      }
    }
    return <g key={event.voice ? `${event.voice}-${index}` : index} data-staff-step={event.step} data-staff-voice={event.voice}>
      {ledgerLines}
      {!heads.length && <>
        {symbol('rests.' + durations[base], drawX, base === 128 ? -2 * step : 0)}
        {dots(event.dots, drawX + 9, 0)}
      </>}
      {placed.map(({ note, y, accidental, cx }) => {
        const pitch = note.midiNote + staff.capo;
        const sign = accidentals[accidental];
        let lane = 0;
        if (sign) {
          while (lane < signRows.length && Math.abs(y - signRows[lane]!) < 6 * step) lane++;
          signRows[lane] = y;
        }
        const held = !note.dead && (
          nextInVoice
            ? nextInVoice.heads.some(h => h.note === note ||
                (!h.note.dead && h.note.tied && h.note.midiNote === note.midiNote && h.note.stringIndex === note.stringIndex))
            : nextBarFirstCol?.stepInBar === 0 && nextBarFirstCol.notes.some(n =>
                !n.dead && n.tied && n.midiNote === note.midiNote &&
                (n.voice === undefined || event.voice === undefined || n.voice === event.voice) &&
                (n.stringIndex === note.stringIndex || bar.columns.some(c =>
                  c.notes.some(bn => !bn.dead && bn.midiNote === note.midiNote && bn.stringIndex === n.stringIndex))))
        );
        const incomingTie =
          !note.dead &&
          note.tied &&
          isFirstInVoice &&
          event.step === 0 &&
          cx - tieInset > start &&
          (prevBar === undefined ||
            (prevBarLastNotes !== null &&
              prevBarLastNotes.some(n => !n.dead && n.midiNote === note.midiNote)));
        const glyph = note.dead ? 'indeterminate' : base >= 64 ? durations[base] : 'quarter';
        return <g key={note.stringIndex} data-staff-midi={pitch} data-staff-string={note.stringIndex}
          data-harmonic={note.harmonic} opacity={note.ghost ? 0.6 : 1}>
          {sign && symbol('accidentals.' + sign, accidentalX - lane * 7, y, 0.87)}
          {note.harmonic === 'natural'
            ? <path d={`M${cx - 4.8} ${y}l4.8 -4.7 4.8 4.7 -4.8 4.7Z`} stroke="currentColor"
                strokeWidth="1.2" fill={base >= 64 ? 'none' : 'currentColor'} />
            : symbol('noteheads.' + glyph, cx, y)}
          {dots(event.dots, dotX, y)}
          {held && (nextInVoice
            ? tie(cx + tieInset, nextDrawX - nextTieInset, y, tieDirection)
            : (() => {
                const leftSpan = Math.max(2, end - (cx + tieInset));
                const dst = findMatchingNeighborHead(
                  targetEvents,
                  ev => ev.step === 0,
                  note.midiNote,
                  note.stringIndex,
                  event.voice,
                  true,
                );
                const rightSpan = dst ? Math.max(2, (dst.cx - dst.tieInset) - targetStart) : undefined;
                return crossBarTie(
                  cx + tieInset,
                  end,
                  y,
                  crossBarTieDirection(y, event, dst?.event),
                  'out',
                  leftSpan,
                  rightSpan,
                );
              })())}
          {incomingTie && (() => {
            const rightSpan = Math.max(2, (cx - tieInset) - start);
            const src = findMatchingNeighborHead(
              sourceEvents,
              (ev, idx) => idx === sourceEvents!.length - 1 || sourceEvents![idx + 1]?.voice !== ev.voice,
              note.midiNote,
              note.stringIndex,
              event.voice,
              false,
            );
            const leftSpan = src ? Math.max(2, sourceEnd - (src.cx + src.tieInset)) : undefined;
            return crossBarTie(
              cx - tieInset,
              start,
              y,
              crossBarTieDirection(y, src?.event, event),
              'in',
              rightSpan,
              leftSpan,
            );
          })()}
        </g>;
      })}
      {heads.length > 0 && base < 128 && <>
        <path stroke="currentColor" strokeWidth="1.15" d={`M${stemX} ${stemStart} V${stemEnd}`} />
        {flags > 0 && !beamed && symbol(`flags.${stemUp ? 'u' : 'd'}${durations[Math.max(2, base)]}`,
          stemX + (stemUp ? 3 : 4), stemEnd)}
        {beamed > 0 && Array.from({length: flags}, (_, n) => {
          const length = n < beamRight && nextInVoice ? nextDrawX - drawX : n >= level ? (beamRight ? 7 : -7) : 0;
          return length ? <path key={n} stroke="currentColor" strokeWidth="3.4"
            d={`M${stemX} ${stemEnd + direction * (1.7 + 5 * n)} h${length}`} /> : null;
        })}
      </>}
      {last && <text textAnchor="middle" x={(drawX + lastDrawX) / 2} y={computeTupletLabelY(events, index, tuplet![2]!)}
        fontSize="11" fontWeight="bold" fontStyle="italic">{tuplet![0]}</text>}
    </g>;
  });
}

export default memo(function TabStaffSvg(props: StaffMeasureProps | { staff: TabStaffLayout }) {
  const { staff } = props;
  const isBar = 'bar' in props;
  const leadPx = isBar ? (props.leadPadPx ?? 0) : 0;
  const trailPx = isBar ? measureInsets(props.bar, staff.zoom).trailPadPx : 0;
  const lead = leadPx / staff.zoom;
  const trail = trailPx / staff.zoom;
  const width = (isBar ? props.geometry.widths.reduce((sum, w) => sum + w, 0) : staff.clefWidthPx) / staff.zoom;
  const edge = isBar ? TAB_STAFF_PADDING_PX / staff.zoom : 0;
  const start = -lead - edge;
  const end = width + trail + edge;
  const isFinal = isBar && Boolean(props.isLastBar) && !props.bar.repeatEnd;
  return <svg data-tab-staff={isBar ? 'measure' : 'clef'} aria-hidden="true"
    height={staff.heightPx} fill="currentColor"
    viewBox={`${-lead} ${-staff.centerY} ${width + lead + trail} ${staff.heightPx / staff.zoom}`} preserveAspectRatio="none"
    style={{
      flexShrink: 0, overflow: 'visible', pointerEvents: 'none', color: 'var(--tab-ink)', position: 'relative', zIndex: 2,
      blockSize: staff.heightPx, maxInlineSize: 'none',
      marginInlineStart: -leadPx, inlineSize: `calc(100% + ${leadPx + trailPx}px)`,
    }}>
    <g fill="none" stroke="currentColor" strokeWidth="0.85" opacity="0.62">
      {[-4,-2,0,2,4].map(i => <path key={i} d={`M${start} ${i * step} H${end}`} />)}
      {!isFinal && !(isBar && props.bar.repeatEnd) && <path d={`M${isBar ? end : 0} ${-4 * step} v${8 * step}`} />}
      {isBar && !props.bar.repeatEnd && (props.bar.doubleBarline || isFinal) &&
        <path d={`M${end - 3.2} ${-4 * step} v${8 * step}`} />}
    </g>
    {isFinal && <path stroke="currentColor" strokeWidth="2.4" d={`M${end - 0.8} ${-4 * step} v${8 * step}`} />}
    {isBar && props.bar.repeatStart && repeatMark(start, 1)}
    {isBar && Boolean(props.bar.repeatEnd) && repeatMark(end, -1)}
    {isBar ? measure(props, start, end) : clef(staff, width)}
  </svg>;
});
