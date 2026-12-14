import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import { MIN_TRACK_LOOP_SEC, normalizeTrackLoopRange } from '../../tracks/trackLoopMath';
import type { TranscriptionPositionListener } from '../../tracks/transcriptionAudio';
import { Button } from '../ui/Primitives';
import { LocationStrip } from './Locations';
import { type Location } from './locationsModel';
import styles from './Waveform.module.css';

interface Range { start: number; end: number }
interface Props extends Range {
  buffer: AudioBuffer;
  duration?: number;
  position: number;
  getPosition?: () => number;
  subscribePosition?: (listener: TranscriptionPositionListener) => () => void;
  onSeek: (time: number) => void;
  onRange: (start: number, end: number, newSelection?: boolean) => void;
  anchors?: readonly number[];
  rows: Location[];
  jump: (row: Location) => void;
  addMarker: () => void;
}
type Target = 'start' | 'end' | 'seek';

// Resample the visible window rather than stretching the whole-song envelope when zoomed in.
function drawWaveform(buffer: AudioBuffer, from: number, to: number) {
  const bins = 1024;
  const samples = (to - from) * buffer.sampleRate / bins;
  const offset = from * buffer.sampleRate;
  const peaks = new Float32Array(bins);
  const stride = Math.max(1, Math.floor(samples / 128));
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const pcm = buffer.getChannelData(channel);
    for (let i = 0; i < bins; i++) {
      const first = Math.floor(offset + i * samples);
      const last = Math.min(pcm.length, Math.floor(offset + (i + 1) * samples));
      for (let j = first; j < last; j += stride) peaks[i] = Math.max(peaks[i]!, Math.abs(pcm[j]!));
    }
  }
  const scale = 48 / Math.max(0.01, ...peaks);
  const edge = Array.from(peaks, (peak, i) => i + ',' + Math.max(0.5, Math.round(peak * scale)));
  return 'M0,0 L' + edge.join(' ') + ' 1024,0 Z';
}

function clock(seconds: number) {
  const ms = Math.round(seconds * 1000);
  return formatTrackTime(ms / 1000) + '.' + String(ms % 1000).padStart(3, '0');
}

function cursorTransformFor(time: number, left: number, right: number): string {
  const spanSec = right - left;
  const pct = spanSec > 0 ? (100 * (time - left)) / spanSec : 0;
  return `translate3d(${pct}%, 0, 0)`;
}

export const Waveform = memo(function Waveform({
  buffer,
  duration = buffer.duration,
  start,
  end,
  position,
  getPosition,
  subscribePosition,
  onSeek,
  onRange,
  anchors,
  rows,
  jump,
  addMarker,
}: Props) {
  const { t } = useI18n();
  const id = useId();
  const drag = useRef<{ target: Target; x: number; origin: number } | null>(null);
  const cursorTrackRef = useRef<HTMLDivElement | null>(null);
  const seekSliderRef = useRef<HTMLDivElement | null>(null);
  const [preview, setPreview] = useState<Range>();
  const [zoom, setZoom] = useState(false);
  const margin = (end - start) * 0.15;
  const left = zoom ? Math.max(0, start - margin) : 0;
  const right = zoom ? Math.min(duration, end + margin) : duration;
  const path = useMemo(() => drawWaveform(buffer, left, right), [buffer, left, right]);

  useLayoutEffect(() => {
    const syncCursor = (pos: number) => {
      if (zoom && (pos < start - margin || pos > end + margin)) {
        setZoom(false);
      }
      if (cursorTrackRef.current) {
        cursorTrackRef.current.style.transform = cursorTransformFor(pos, left, right);
      }
      if (seekSliderRef.current) {
        seekSliderRef.current.setAttribute('aria-valuenow', String(pos));
        seekSliderRef.current.setAttribute('aria-valuetext', clock(pos));
      }
    };
    syncCursor(getPosition ? getPosition() : position);
    if (!subscribePosition) return;
    return subscribePosition(syncCursor);
  }, [end, getPosition, left, margin, position, right, start, subscribePosition, zoom]);

  const percent = (time: number) => 100 * (time - left) / (right - left) + '%';
  const span = (a: number, b: number) => ({ left: percent(a), width: 100 * (b - a) / (right - left) + '%' });
  const timeAt = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    return left + ratio * (right - left);
  };
  const selection = (e: PointerEvent<HTMLDivElement>): Range | undefined => {
    const handle = drag.current;
    if (!handle) return;
    const delta = timeAt(e) - handle.origin;
    if (handle.target === 'start') {
      return { start: Math.max(left, Math.min(start + delta, end - MIN_TRACK_LOOP_SEC)), end };
    }
    if (handle.target === 'end') {
      return { start, end: Math.min(right, Math.max(end + delta, start + MIN_TRACK_LOOP_SEC)) };
    }
    if (Math.abs(e.clientX - handle.x) < 4) return;
    const next = normalizeTrackLoopRange(handle.origin, timeAt(e), duration);
    if (next) return { start: next.startTime, end: next.endTime };
  };

  function slider(target: Target, label: string, value: number, min: number, max: number) {
    return {
      role: 'slider',
      tabIndex: 0,
      'data-target': target,
      'aria-label': label,
      'aria-valuenow': value,
      'aria-valuetext': clock(value),
      'aria-valuemin': min,
      'aria-valuemax': max,
      onKeyDown(e: KeyboardEvent) {
        const currentVal = target === 'seek' && getPosition ? getPosition() : value;
        const step = e.shiftKey ? 0.1 : 0.01;
        const keys: Record<string, number> = {
          Home: min, End: max, ArrowRight: currentVal + step, ArrowUp: currentVal + step,
          ArrowLeft: currentVal - step, ArrowDown: currentVal - step,
          PageUp: currentVal + 1, PageDown: currentVal - 1,
        };
        if (!Object.hasOwn(keys, e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        const next = Math.max(min, Math.min(max, keys[e.key]!));
        if (target === 'seek') onSeek(next);
        if (target === 'start') onRange(next, end);
        if (target === 'end') onRange(start, next);
      },
    };
  }

  const a = preview?.start ?? start;
  const b = preview?.end ?? end;
  return <div className={styles.waveform}>
    {(rows.length > 1 || rows[0]?.name) && <LocationStrip rows={rows} jump={jump} left={left} right={right}/>}
    <div className={styles.track} dir="ltr"
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return;
        const target = (e.target as HTMLElement).dataset.target as Target;
        drag.current = { target, x: e.clientX, origin: timeAt(e) };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => {
        if (e.isPrimary && drag.current) setPreview(selection(e));
      }}
      onPointerUp={e => {
        if (!e.isPrimary || !drag.current) return;
        const range = selection(e);
        const newSelection = drag.current.target === 'seek';
        if (range && (newSelection || range.start !== start || range.end !== end)) {
          onRange(range.start, range.end, newSelection);
        }
        if (!range && drag.current.target === 'seek') onSeek(timeAt(e));
        drag.current = null;
        setPreview(undefined);
      }}
      onLostPointerCapture={() => { drag.current = null; setPreview(undefined); }}
    >
      <div className={styles.range} style={span(a, b)} />
      <svg viewBox="0 -50 1024 100" preserveAspectRatio="none" aria-hidden="true">
        <path id={id} d={path} />
        <use href={'#' + id} transform="scale(1 -1)" />
      </svg>
      {anchors?.map(time => <i key={time} className={styles.anchor} style={{ left: percent(time) }} />)}
      {rows.map(row => row.end === undefined
        ? <i key={row.id} className={styles.flag} style={{ left:percent(row.start) }}/>
        : <i key={row.id} className={row.complete ? styles.done : styles.region} style={span(row.start, row.end)} />)}
      <div
        ref={cursorTrackRef}
        className={styles.cursorTrack}
        style={subscribePosition ? undefined : { transform: cursorTransformFor(position, left, right) }}
        aria-hidden="true"
      >
        <i className={styles.cursor} />
      </div>
      <div
        ref={seekSliderRef}
        {...slider('seek', t('transcription.waveform'), position, 0, duration)}
        className={styles.seek}
      />
      <div {...slider('start', t('markers.from'), a, 0, end - MIN_TRACK_LOOP_SEC)}
        className={styles.start} style={{ left: 'min(' + percent(a) + ', 100% - 1.6rem)' }}>A</div>
      <div {...slider('end', t('markers.to'), b, start + MIN_TRACK_LOOP_SEC, duration)}
        className={styles.end} style={{ left: 'max(' + percent(b) + ', 1.6rem)' }}>B</div>
    </div>
    <div className={styles.times} aria-hidden="true" dir="ltr">
      <span>{clock(left)}</span><span>{clock((left + right) / 2)}</span><span>{clock(right)}</span>
    </div>
    <div className={styles.tools}>
      <span>{preview ? clock(a) + ' – ' + clock(b) : t('transcription.drag')}</span>
      <Button size="sm" icon="bookmark_add" variant="ghost" title={t('shortcuts.markerAdd')}
        onClick={addMarker}>{t('transcription.addMarker')}</Button>
      <Button size="sm" variant="ghost" icon={zoom ? 'zoom_out' : 'zoom_in'}
        disabled={!zoom && start <= margin && end + margin >= duration}
        onClick={() => {
          const currentPos = getPosition ? getPosition() : position;
          if (!zoom && (currentPos < start - margin || currentPos > end + margin)) onSeek(start);
          setZoom(!zoom);
        }}>{t(zoom ? 'shortcuts.zoomReset' : 'transcription.zoom')}</Button>
    </div>
  </div>;
});
