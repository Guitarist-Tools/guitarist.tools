import {
  memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type PointerEvent, type ReactNode,
} from 'react';
import { useI18n } from '../../i18n/useI18n';
import { useTheme } from '../../state/useTheme';
import { nearestPulse } from '../../tracks/beatGridEdits';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import {
  waveEnvelope, waveTicks, waveWheel, waveWindow, zoomWaveWindow, type WaveWindow,
} from '../../tracks/beatGridWaveformMath';
import { loopTargets, snapBeatLoop, snapLoopEdge, type BeatLoop } from '../../tracks/beatGridLoop';
import { BeatGridLoopControls, BeatGridLoopHandles } from './BeatGridLoopControls';
import type { BeatMarker, GridPulse } from '../../tracks/types';
import { buildMinimapStaticLayer, compositeMinimapFrame, readTimelinePalette } from './timelineCanvasRenderer';
import timeline from './TrackLoopTimeline.module.css';
import type { BeatGridTarget } from './BeatGridPopover';
import styles from './BeatGridWaveform.module.css';

interface Props {
  duration: number;
  subscribeTime: (listener: (time: number) => void) => () => void;
  getCurrentTime: () => number;
  buffers: readonly AudioBuffer[];
  overview: Float32Array | undefined;
  pulses: readonly GridPulse[];
  beats: readonly BeatMarker[];
  focus: number;
  proposed?: readonly { at: number }[];
  selected: number;
  onSelect: (index: number) => void;
  onMove: (index: number, time: number) => void;
  onMoveBar: (fromIndex: number, toIndex: number) => void;
  onContext?: (target: BeatGridTarget) => void;
  onSeek: (time: number) => void;
  loop: BeatLoop | null;
  onLoop: (start: number, end: number) => void;
  guides: readonly { time: number; label: string }[];
  boundaries: readonly number[];
  playing: boolean;
  children: ReactNode;
}

const precise = (time: number) => formatTrackTime(time, { showMilliseconds: true });
const ratio = (offset: number, width: number) => Math.max(0, Math.min(1, offset / width));
const pct = (fraction: number) => `${fraction * 100}%`;
const heightLimit = (px: number) => Math.max(140, Math.min(800, px));

type CanvasProps = Pick<Props, 'duration' | 'buffers' | 'overview'> & {
  view: WaveWindow;
  width: number;
  height: number;
};

// Keep the two expensive layers independent of the playhead and dragged markers.
const AudioLayers = memo(function AudioLayers({ duration, view, buffers, overview, width, height }: CanvasProps) {
  const overviewRef = useRef<HTMLCanvasElement>(null);
  const waveRef = useRef<HTMLCanvasElement>(null);
  const { preference, accent, resolvedScheme } = useTheme();
  useEffect(() => {
    const canvas = overviewRef.current;
    if (!canvas || width <= 0 || duration <= 0) return;
    const cache = buildMinimapStaticLayer(width, canvas.clientHeight, window.devicePixelRatio, overview, [], {
      startRatio: view.start / duration,
      spanRatio: view.span / duration,
      endRatio: (view.start + view.span) / duration,
    }, undefined, readTimelinePalette(canvas));
    if (cache) compositeMinimapFrame(canvas, cache, 0);
  }, [view, overview, duration, width, preference, accent, resolvedScheme]);

  useEffect(() => {
    const canvas = waveRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !width || !height) return;
    const frame = requestAnimationFrame(() => {
      const dpr = window.devicePixelRatio;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const peaks = waveEnvelope(buffers, view, canvas.width);
      let peak = 0.01;
      for (const value of peaks) peak = Math.max(peak, Math.abs(value));
      const mid = canvas.height / 2;
      const gain = (mid * 0.94) / peak;
      ctx.fillStyle = readTimelinePalette(canvas).accent;
      ctx.globalAlpha = 0.78;
      for (let x = 0; x < canvas.width; x++) {
        const low = peaks[2 * x]!;
        const high = peaks[2 * x + 1]!;
        ctx.fillRect(x, mid - high * gain, 1, Math.max(1, (high - low) * gain));
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [buffers, view, width, height, preference, accent, resolvedScheme]);

  return (
    <>
      <canvas aria-hidden ref={overviewRef} className={styles.overview} />
      <canvas aria-hidden ref={waveRef} className={styles.wave} />
    </>
  );
});

type Drag = {
  mode: 'beat' | 'bar' | 'loop' | 'pan' | keyof BeatLoop;
  index: number;
  startX: number;
  from: number;
  view: WaveWindow;
};

type Preview = { time: number; target?: number; loop?: Props['loop'] };

type RailProps = Pick<Props, 'pulses' | 'beats' | 'selected' | 'onSelect' | 'boundaries' | 'guides'> & {
  changes: ReadonlySet<number>;
  view: WaveWindow;
  width: number;
};

const Markers = memo(function Markers({ pulses, beats, changes, selected, onSelect, guides, boundaries, view, width }: RailProps) {
  const { t } = useI18n();
  const visible = (time: number) => time >= view.start && time <= view.start + view.span;
  const position = (time: number) => (time - view.start) / view.span;
  const markers = new Map(beats.map((b) => [b.time, b]));
  const actual = new Set(pulses.map((p) => p.time));
  const barLabels = new Map<number, number>();
  let lastLabel = -Infinity;
  for (const p of pulses) {
    if (!visible(p.time) || !p.downbeat) continue;
    const gap = (p.time - lastLabel) * width / view.span;
    if (gap < 42) continue;
    if (barLabels.has(lastLabel)) barLabels.set(lastLabel, gap);
    barLabels.set(p.time, width * (1 - position(p.time)));
    lastLabel = p.time;
  }
  return (
    <>
      {guides.map(({ time, label }, i) => {
        const end = guides[i + 1]?.time ?? Infinity;
        if (end <= view.start || position(time) >= 1) return null;
        return (
          <span key={i} className={styles.guide} title={label}
            style={{ left: pct(Math.max(0, position(time))), right: pct(Math.max(0, 1 - position(end))) }}>
            {label}
          </span>
        );
      })}
      {boundaries.filter(visible).map((time) =>
        <span key={time} className={styles.boundary} style={{ left: pct(position(time)) }} />)}
      {beats.map((beat, i) => {
        if (!visible(beat.time) || actual.has(beat.time)) return null;
        const gap = (beat.time - (beats[i - 1]?.time ?? 0)) * width / view.span;
        return gap >= 6 && (
          <span key={beat.time} className={styles.subdivision} style={{ left: pct(position(beat.time)) }}>
            {gap >= 24 && beat.beat_in_bar}
          </span>
        );
      })}
      {pulses.map((pulse, i) => {
        if (!visible(pulse.time)) return null;
        const previousTime = pulses[i - 1]?.time ?? -Infinity;
        const nextTime = pulses[i + 1]?.time ?? Infinity;
        const space = Math.min(pulse.time - previousTime, nextTime - pulse.time) * width / view.span;
        const active = selected === i;
        const proposed = changes.has(pulse.time);
        if (space < 5 && !pulse.downbeat && !active && !pulse.pinned && !proposed) return null;
        const marker = markers.get(pulse.time);
        const barNumber = marker ? marker.bar_index + 1 : '–';
        // The last pinned start is beat one even before we know the bar length.
        const unassigned = marker?.unmeasured && !pulse.downbeat;
        const beatNumber = pulse.downbeat ? 1 : unassigned ? '·' : marker?.beat_in_bar ?? '·';
        const room = barLabels.get(pulse.time) ?? 0;
        const x = width * position(pulse.time);
        const label = t('tabs.barScopeSingle', { bar: barNumber });
        const stamp = precise(pulse.time);
        const pinned = pulse.pinned ? t('songs.gridYes') : undefined;
        const tip = [stamp, pinned, t('tabs.dragToMove')].filter(Boolean).join(' · ');
        return (
          <div key={i} className={styles.mark} style={{ left: pct(position(pulse.time)) }}
            data-down={pulse.downbeat} data-selected={active} data-pinned={pulse.pinned} data-proposed={proposed}>
            {room >= 12 && (
              <button type="button" className={styles.bar} data-bar={i} tabIndex={-1}
                aria-label={t('timeline.markerAtTimeAria', { label, time: stamp })}
                aria-description={pinned} title={label + ' · ' + tip}
                onClick={() => onSelect(i)}>
                {barNumber}
                {marker && !marker.unmeasured && room >= 72 && <span>{marker.beats_per_bar}/{marker.beat_unit ?? 4}</span>}
              </button>
            )}
            {(space >= 19 || active || pulse.pinned || proposed) && (
              <button type="button" className={styles.handle} data-beat={i} tabIndex={active ? 0 : -1}
                style={{ transform: x < 10 ? 'none' : x > width - 10 ? 'translateX(-100%)' : undefined }}
                aria-pressed={active}
                aria-label={unassigned ? t('songs.gridPulseAt', { time: stamp }) :
                  t('timeline.markerAtTimeAria', {
                    label: t('songs.gridBarBeat', { bar: barNumber, beat: beatNumber }), time: stamp,
                  })}
                aria-description={pinned} title={tip}
                onFocus={() => { if (!active) onSelect(i); }}
                onClick={() => onSelect(i)}>
                {pulse.pinned ? '◆' : proposed ? '◇' : ''}{beatNumber}
              </button>
            )}
          </div>
        );
      })}
    </>
  );
});

export function BeatGridWaveform({
  duration, subscribeTime, getCurrentTime, buffers, overview, pulses, beats, focus, proposed, selected, onSelect,
  onMove, onMoveBar, onContext, onSeek, loop, onLoop, guides, boundaries, playing, children,
}: Props) {
  const { t } = useI18n();
  const currentTime = useSyncExternalStore(subscribeTime, getCurrentTime);
  const length = Math.max(0.001, duration);
  const [windowState, setWindow] = useState(() =>
    waveWindow(length, (pulses[selected]?.time ?? currentTime) - 3, 10));
  const view = windowState.span > length || windowState.start + windowState.span > length + 0.001
    ? waveWindow(length, windowState.start, windowState.span) : windowState;
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(() => typeof window === 'undefined' ? 240 : Math.max(176, Math.min(360, Math.round(window.innerHeight * 0.28))));
  const [follow, setFollow] = useState(true);
  const [preview, setPreview] = useState<Preview | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const resizeStart = useRef(0);
  const previousFocus = useRef<number | null>(null);
  const miniOffset = useRef(0);
  const zoom = length / view.span;
  const position = (time: number) => (time - view.start) / view.span;
  const stops = useMemo(() => loopTargets(pulses, length), [pulses, length]);
  const range = preview?.loop ?? loop;
  const changes = useMemo(() => new Set(proposed?.map(change => change.at)), [proposed]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(el);
    function wheel(event: WheelEvent) {
      if (!el || drag.current) return;
      const { left, width } = el.getBoundingClientRect();
      const gesture = waveWheel(event, width);
      if (!gesture) return;
      event.preventDefault();
      if ('pan' in gesture) {
        setFollow(false);
        setWindow((w) => waveWindow(length, w.start + gesture.pan * w.span / width, w.span));
      } else {
        const anchor = ratio(event.clientX - left, width);
        setWindow((w) => zoomWaveWindow(length, w, gesture.factor, anchor));
      }
    }
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener('wheel', wheel);
    };
  }, [length]);

  // Page by viewport instead of moving the entire waveform on every audio frame.
  useEffect(() => {
    if (!playing || !follow || drag.current || (currentTime >= view.start && currentTime <= view.start + view.span)) return;
    const frame = requestAnimationFrame(() => setWindow(waveWindow(length, currentTime - view.span * 0.12, view.span)));
    return () => cancelAnimationFrame(frame);
  }, [playing, follow, currentTime, length, view]);

  useEffect(() => {
    if (selected < 0 || previousFocus.current === focus) return;
    if (playing) {
      previousFocus.current = focus;
      return;
    }
    const frame = requestAnimationFrame(() => {
      previousFocus.current = focus;
      setWindow((w) => focus >= w.start && focus <= w.start + w.span ? w : waveWindow(length, focus - w.span / 2, w.span));
    });
    return () => cancelAnimationFrame(frame);
  }, [selected, focus, length, playing]);

  const changeZoom = (factor: number) => {
    const anchor = position(playing ? currentTime : focus);
    setWindow(zoomWaveWindow(length, view, factor, anchor < 0 || anchor > 1 ? 0.5 : anchor));
  };

  const panOverview = (e: PointerEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const time = ratio(e.clientX - rect.left, rect.width) * length;
    if (zoom <= 1) {
      onSeek(time);
      return;
    }
    if (e.type === 'pointerdown') {
      miniOffset.current = position(time) >= 0 && position(time) <= 1 ? time - view.start : view.span / 2;
    }
    setFollow(false);
    setWindow(waveWindow(length, time - miniOffset.current, view.span));
  };

  const openContext = (e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!onContext || !width) return;
    const button = (e.target as HTMLElement).closest<HTMLElement>('[data-beat], [data-bar]');
    const index = button?.dataset.beat ?? button?.dataset.bar;
    const rect = e.currentTarget.getBoundingClientRect();
    const keyboard = !e.clientX && !e.clientY;
    const anchor = button?.getBoundingClientRect() ?? rect;
    const x = keyboard ? anchor.left + anchor.width / 2 : e.clientX;
    const y = keyboard ? anchor.bottom : e.clientY;
    const time = view.start + ratio(x - rect.left, rect.width) * view.span;
    const nearest = nearestPulse(pulses, time);
    // The vertical rule is also a target, even when its number is hidden at low zoom.
    const nearLine = Math.abs(pulses[nearest]!.time - time) * rect.width / view.span <= 5;
    onContext({ x, y, time, index: index != null ? Number(index) : nearLine ? nearest : null });
  };

  const updateLoopEdge = (next: BeatLoop, edge: keyof BeatLoop) => {
    onLoop(next.start, next.end);
    const at = next[edge];
    if (position(at) < 0 || position(at) > 1) setWindow(waveWindow(length, at - view.span / 2, view.span));
  };

  const begin = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0 || e.ctrlKey || !width) return;
    const target = e.target as Element;
    const edge = target.closest<HTMLElement>('[data-loop-edge]')?.dataset.loopEdge;
    const button = target.closest('button');
    const mode = edge === 'start' || edge === 'end' ? edge :
      e.shiftKey ? 'loop' : button?.dataset.bar ? 'bar' : button?.dataset.beat ? 'beat' : 'pan';
    const index = Number(button?.dataset.bar ?? button?.dataset.beat);
    const startX = e.clientX;
    const from = view.start + view.span * ratio(startX - e.currentTarget.getBoundingClientRect().left, width);
    drag.current = { mode, startX, index, from, view };
    e.currentTarget.setPointerCapture(e.pointerId);
    if (mode === 'bar' || mode === 'beat') onSelect(index);
  };

  const dragPreview = (d: Drag, delta: number): Preview | null => {
    const time = Math.max(0, Math.min(length, d.from + delta));
    if (d.mode === 'start' || d.mode === 'end') {
      // Move relative to the actual edge, even if the grip is inset at the viewport limit.
      if (!loop) return null;
      const snapped = snapLoopEdge(stops, loop, d.mode, loop[d.mode] + delta);
      return snapped && { time: snapped[d.mode], loop: snapped };
    }
    if (d.mode === 'loop') {
      const snapped = snapBeatLoop(stops, d.from, time);
      return snapped && { time: time >= d.from ? snapped.end : snapped.start, loop: snapped };
    }
    if (d.mode === 'pan' || !pulses[d.index]) return null;
    if (d.mode === 'bar') {
      const target = nearestPulse(pulses, pulses[d.index]!.time + delta);
      return { time: pulses[target]!.time, target };
    }
    const first = (pulses[d.index - 1]?.time ?? -0.001) + 0.001;
    const last = (pulses[d.index + 1]?.time ?? length) - 0.001;
    return { time: Math.max(first, Math.min(last, pulses[d.index]!.time + delta)) };
  };

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const delta = (e.clientX - d.startX) * d.view.span / width;
    if (d.mode === 'pan') {
      if (Math.abs(e.clientX - d.startX) <= 2) return;
      setFollow(false);
      setWindow(waveWindow(length, d.view.start - delta, d.view.span));
    } else {
      setPreview(dragPreview(d, delta));
    }
  };

  const end = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    drag.current = null;
    setPreview(null);
    if (d.mode === 'pan' && Math.abs(e.clientX - d.startX) <= 2) onSeek(d.from);
    if (Math.abs(e.clientX - d.startX) < (d.mode === 'bar' ? 3 : 1)) return;
    const final = dragPreview(d, (e.clientX - d.startX) * d.view.span / width);
    if (!final) return;
    if (d.mode === 'beat') onMove(d.index, final.time);
    if (final.target !== undefined && final.target !== d.index) onMoveBar(d.index, final.target);
    if (final.loop) {
      if (d.mode === 'start' || d.mode === 'end') {
        if (final.loop[d.mode] !== loop?.[d.mode]) updateLoopEdge(final.loop, d.mode);
      } else onLoop(final.loop.start, final.loop.end);
    }
  };

  return (
    <div className={styles.root}>
      <div className={styles.frame} ref={root} style={{ height: height + (guides.length ? 148 : 124) }}>
        <AudioLayers duration={length} buffers={buffers} overview={overview} view={view} width={width} height={height} />
        <div className={styles.minimap} title={zoom > 1 ? t('timeline.minimapPanTitle') : t('timeline.minimapFullTitle')}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); panOverview(e); }}
          onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) panOverview(e); }}>
          {range && <span className={styles.loopOverview} style={{
            left: pct(range.start / length), width: pct((range.end - range.start) / length),
          }} />}
          {pulses.map(({ time, pinned }) => (pinned || changes.has(time)) && (
            <span key={time} className={styles.flag} data-pinned={pinned} style={{ left: pct(time / length) }}
              title={t('timeline.markerAtTimeAria', {
                label: t(pinned ? 'songs.gridYes' : 'songs.gridProposed'), time: precise(time),
              })} />
          ))}
          <span className={styles.head} style={{ left: pct(currentTime / length) }} />
        </div>
        <input type="range" className="sr-only" aria-label={t('timeline.playbackPositionLabel')}
          min={0} max={length} step={0.001} value={currentTime}
          aria-valuetext={t('timeline.timeOfTotal', { current: precise(currentTime), total: precise(length) })}
          onChange={(e) => {
            const time = Number(e.target.value);
            if (position(time) < 0 || position(time) > 1) setWindow(waveWindow(length, time - view.span / 2, view.span));
            onSeek(time);
          }} />
        <div className={styles.track} data-guides={!!guides.length}
          onContextMenu={e => {
            // A press can dismiss its own popover on release. Also handle keyboard menus.
            if (e.buttons) e.preventDefault();
            else openContext(e);
          }}
          onKeyDown={e => {
            if (!onContext || !(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
            const button = (e.target as HTMLElement).closest<HTMLElement>('[data-beat], [data-bar]');
            if (!button) return;
            e.preventDefault();
            const rect = button.getBoundingClientRect();
            const index = Number(button.dataset.beat ?? button.dataset.bar);
            onContext({ x: rect.left, y: rect.bottom, index, time: pulses[index]!.time });
          }}
          onPointerDown={begin} onPointerMove={move} onPointerUp={e => {
            if (e.button === 2 || (e.button === 0 && e.ctrlKey && !drag.current)) openContext(e);
            else end(e);
          }}
          onLostPointerCapture={(e) => {
            if (e.target === e.currentTarget) { drag.current = null; setPreview(null); }
          }}>
          <Markers pulses={pulses} beats={beats} changes={changes}
            selected={pulses[selected]?.time === focus ? selected : -1} onSelect={onSelect}
            boundaries={boundaries} guides={guides} view={view} width={width} />
          {range && (
            <span className={styles.loop} style={{ left: pct(position(range.start)), width: pct((range.end - range.start) / view.span) }} />
          )}
          {range && width > 0 && (
            <BeatGridLoopHandles times={stops} loop={range} width={width} onChange={updateLoopEdge}
              startX={position(range.start) * width} endX={position(range.end) * width} />
          )}
          <div className={styles.ruler}>
            {waveTicks(view, width).map((tick) => (
              <span key={tick} style={{ left: pct(position(tick)) }}>
                {view.span <= 12 ? precise(tick) : formatTrackTime(tick)}
              </span>
            ))}
          </div>
          <span className={styles.head} style={{ left: pct(position(currentTime)) }} />
          {preview && <span className={styles.cursor} style={{ left: pct(position(preview.time)) }}>
            <span style={{ right: position(preview.time) > 0.72 ? 0 : undefined }}>{precise(preview.time)}</span>
          </span>}
        </div>
      </div>
      <div role="separator" aria-label={t('songs.gridResize')} aria-valuemin={140} aria-valuemax={800}
        aria-valuenow={height} tabIndex={0} title={t('songs.gridResize')} className={styles.resize}
        onPointerDown={(e) => { resizeStart.current = e.clientY - height; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setHeight(heightLimit(e.clientY - resizeStart.current)); }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          e.stopPropagation();
          setHeight(heightLimit(height + (e.key === 'ArrowUp' ? -20 : 20)));
        }} />
      <div className={styles.tools}>
        <div className={timeline.zoomControls} role="group" aria-label={t('timeline.zoomControlsAria')}>
          <button type="button" className={timeline.zoomIconBtn} title={t('timeline.zoomOutTitle')}
            aria-label={t('timeline.zoomOutAria')} disabled={zoom <= 1} onClick={() => changeZoom(0.5)}>
            <span className="material-symbols-outlined" aria-hidden="true">zoom_out</span>
          </button>
          <div className={timeline.zoomPresets}>
            {[1, 2, 4, 8, 16, 32, 64].filter((z) => z === 1 || z <= length).map((z) => (
              <button type="button" key={z}
                className={`${timeline.zoomPresetBtn} ${Math.abs(zoom - z) < 0.01 ? timeline.zoomPresetActive : ''}`}
                aria-pressed={Math.abs(zoom - z) < 0.01} onClick={() => changeZoom(z / zoom)}>
                {z === 1 ? t('timeline.fit') : `${z}×`}
              </button>
            ))}
          </div>
          <button type="button" className={timeline.zoomIconBtn} title={t('timeline.zoomInTitle')}
            aria-label={t('timeline.zoomInAria')} disabled={view.span <= 1} onClick={() => changeZoom(2)}>
            <span className="material-symbols-outlined" aria-hidden="true">zoom_in</span>
          </button>
          <button type="button" className={timeline.loopBtn} disabled={!loop}
            onClick={() => loop && setWindow(waveWindow(length, loop.start - (loop.end - loop.start) / 10, (loop.end - loop.start) * 1.2))}>
            {t('timeline.zoomToLoop')}
          </button>
          <button type="button" className={`${timeline.loopBtn} ${follow ? timeline.loopBtnActive : ''}`}
            title={t('timeline.followTitle')} aria-pressed={follow} onClick={() => setFollow(!follow)}>
            {t('timeline.follow')}
          </button>
        </div>
        <BeatGridLoopControls times={stops} loop={range} onChange={updateLoopEdge} />
        {children}
      </div>
    </div>
  );
}
