import glyphs from 'abcjs/src/write/creation/glyphs.js';
import { memo, type ReactNode } from 'react';
import { signatureCount, STAFF_STEP as step, type TabStaffLayout } from '../../domain/tabStaffLayout';
import { tabStaffEvents } from '../../domain/tabStaffEvents';
import { formatMidiNoteName } from '../../domain/tuning';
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
    {symbol('8', 13, bass ? 19 : 36, 0.53)}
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

// Meet the adjoining half horizontally, even if the stems change direction
// or the measures have different column widths. Leave the end open on a wrap.
function barlineTie(head: number, barline: number, y: number) {
  const direction = y > 0 ? 1 : -1;
  const mid = (head + barline) / 2;
  const edge = y + 3 * direction;
  const inner = edge + 4 * direction;
  const outer = inner + 1.3 * direction;
  return <path d={`M${head} ${edge} Q${mid} ${inner} ${barline} ${inner} V${outer} Q${mid} ${outer} ${head} ${edge}`} />;
}

function repeatMark(x: number, direction: number) {
  return <g>
    <path stroke="currentColor" strokeWidth="2" d={`M${x} ${-4 * step} v${8 * step}`} />
    {[-step, step].map(y => <circle key={y} cx={x + direction * 6} cy={y} r={1.4} />)}
  </g>;
}

function measure({ bar, staff, geometry, nextBarFirstCol }: StaffMeasureProps, start: number, end: number) {
  const events = tabStaffEvents(bar, staff, geometry);
  return events.map((event, index) => {
    const { heads, base, x, stemUp, stemEnd, flags, beamLeft, beamRight, top, bottom } = event;
    const next = events[index + 1];
    const direction = stemUp ? 1 : -1;
    const stemX = x + direction * 4.65;
    const stemStart = stemUp ? bottom : top;
    const beamed = beamRight || beamLeft;
    const ledgerLines: ReactNode[] = [];
    for (const side of [-1, 1]) {
      for (let line = 6 * step; line <= (side === -1 ? -top : bottom); line += 2 * step) {
        ledgerLines.push(<path key={side * line} stroke="currentColor" strokeWidth="0.85"
          d={`M${x - 8} ${side * line} h16`} />);
      }
    }
    const tuplet = event.tuplet?.slice(1).split(':').map(Number);
    const last = tuplet ? events[index + tuplet[2]! - 1] : undefined;
    const level = Math.max(beamLeft, beamRight);
    const signRows: number[] = [];
    // Seconds use opposite sides of the stem. Work in stem order, so the
    // outer note stays in its column regardless of the chord's direction.
    let displaced = false;
    const ordered = stemUp ? heads : [...heads].reverse();
    const wideLeft = !stemUp && ordered.some((h, i) => i > 0 && h.y - ordered[i - 1]!.y <= step);
    const accidentalX = x - (wideLeft ? 19.4 : base === 128 ? 12 : 10);
    return <g key={index} data-staff-step={event.step}>
      {ledgerLines}
      {!heads.length && <>
        {symbol('rests.' + durations[base], x, base === 128 ? -2 * step : 0)}
        {dots(event.dots, x + 9, 0)}
      </>}
      {ordered.map(({ note, y, accidental }, j) => {
        const pitch = note.midiNote + staff.capo;
        displaced = !displaced && j > 0 && Math.abs(y - ordered[j - 1]!.y) <= step;
        const cx = displaced ? x + direction * 9.4 : x;
        const sign = accidentals[accidental];
        let lane = 0;
        if (sign) {
          while (lane < signRows.length && Math.abs(y - signRows[lane]!) < 6 * step) lane++;
          signRows[lane] = y;
        }
        const held = (next?.heads.map(h => h.note) ?? nextBarFirstCol?.notes)?.some(n => n === note ||
          (n.tied && n.midiNote === note.midiNote && n.stringIndex === note.stringIndex));
        const glyph = note.dead ? 'indeterminate' : base >= 64 ? durations[base] : 'quarter';
        return <g key={note.stringIndex} data-staff-midi={pitch} data-staff-string={note.stringIndex}
          data-harmonic={note.harmonic} opacity={note.ghost ? 0.6 : 1}>
          <title>{formatMidiNoteName(pitch)}</title>
          {sign && symbol('accidentals.' + sign, accidentalX - lane * 7, y, 0.87)}
          {note.harmonic === 'natural'
            ? <path d={`M${cx - 4.8} ${y}l4.8 -4.7 4.8 4.7 -4.8 4.7Z`} stroke="currentColor"
                strokeWidth="1.2" fill={base >= 64 ? 'none' : 'currentColor'} />
            : symbol('noteheads.' + glyph, cx, y)}
          {dots(event.dots, cx + (base === 128 ? 11 : 8), y)}
          {held && (next ? tie(cx + 5, next.x - 5, y, direction) : barlineTie(cx + 5, end, y))}
          {note.tied && index === 0 && barlineTie(cx - 5, start, y)}
        </g>;
      })}
      {heads.length > 0 && base < 128 && <>
        <path stroke="currentColor" strokeWidth="1.15" d={`M${stemX} ${stemStart} V${stemEnd}`} />
        {flags > 0 && !beamed && symbol(`flags.${stemUp ? 'u' : 'd'}${durations[Math.max(2, base)]}`,
          stemX + (stemUp ? 3 : 4), stemEnd)}
        {beamed > 0 && Array.from({length: flags}, (_, n) => {
          const length = n < beamRight && next ? next.x - x : n >= level ? (beamRight ? 7 : -7) : 0;
          return length ? <path key={n} stroke="currentColor" strokeWidth="3.4"
            d={`M${stemX} ${stemEnd + direction * (1.7 + 5 * n)} h${length}`} /> : null;
        })}
      </>}
      {last && <text textAnchor="middle" x={(x + last.x) / 2} y={Math.min(-22, top - 8, stemEnd - 4)}
        fontSize="11" fontWeight="bold" fontStyle="italic">{tuplet![0]}</text>}
    </g>;
  });
}

export default memo(function TabStaffSvg(props: StaffMeasureProps | { staff: TabStaffLayout }) {
  const { staff } = props;
  const isBar = 'bar' in props;
  const width = (isBar ? props.geometry.widths.reduce((sum, w) => sum + w, 0) : staff.clefWidthPx) / staff.zoom;
  const edge = isBar ? 2 / staff.zoom : 0;
  const end = width + edge;
  return <svg data-tab-staff={isBar ? 'measure' : 'clef'} aria-hidden="true"
    width="100%" height={staff.heightPx} fill="currentColor"
    viewBox={`0 ${-staff.centerY} ${width} ${staff.heightPx / staff.zoom}`} preserveAspectRatio="none"
    style={{ flexShrink: 0, overflow: 'visible', pointerEvents: 'none', color: 'var(--tab-ink)', position: 'relative', zIndex: 2 }}>
    <g fill="none" stroke="currentColor" strokeWidth="0.85" opacity="0.62">
      {[-4,-2,0,2,4].map(i => <path key={i} d={`M${-edge} ${i * step} H${end}`} />)}
      <path d={`M${isBar ? end : 0} ${-4 * step} v${8 * step}`} />
      {isBar && (props.bar.doubleBarline || props.bar.repeatEnd) &&
        <path d={`M${end - 3} ${-4 * step} v${8 * step}`} />}
    </g>
    {isBar && props.bar.repeatStart && repeatMark(-edge, 1)}
    {isBar && Boolean(props.bar.repeatEnd) && repeatMark(end, -1)}
    {isBar ? measure(props, -edge, end) : clef(staff, width)}
  </svg>;
});
