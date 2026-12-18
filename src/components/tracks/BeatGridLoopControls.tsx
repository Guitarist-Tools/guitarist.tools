import { useMemo, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import { parseBeatTime } from '../../tracks/beatGridEdits';
import { type BeatLoop, setLoopEdge, snapLoopEdge, stepLoopEdge } from '../../tracks/beatGridLoop';
import { MIN_TRACK_LOOP_SEC } from '../../tracks/trackLoopMath';
import styles from './BeatGridWaveform.module.css';

interface Props {
  times: readonly number[];
  loop: BeatLoop | null;
  onChange: (range: BeatLoop, edge: keyof BeatLoop) => void;
}

function LoopEdge({ edge, loop, times, onChange }: Props & { edge: keyof BeatLoop }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string | null>(null);
  const label = t(edge === 'start' ? 'songs.loopStartAAria' : 'songs.loopEndBAria');
  const start = loop?.start ?? times[0]!;
  const end = loop?.end ?? times.at(-1)!;
  const stamp = formatTrackTime(edge === 'start' ? start : end, { showMilliseconds: true });
  const parsed = draft == null ? null : parseBeatTime(draft);
  const next = parsed == null ? null : setLoopEdge(times, { start, end }, edge, parsed);
  const [earlier, later] = useMemo(() => [
    stepLoopEdge(times, { start, end }, edge, -1),
    stepLoopEdge(times, { start, end }, edge, 1),
  ], [start, end, times, edge]);

  function change(value: BeatLoop | null) {
    setDraft(null);
    if (value && (!loop || value[edge] !== loop[edge])) onChange(value, edge);
  }

  function nudge(forward: boolean) {
    const range = forward ? later : earlier;
    const title = t(forward ? 'songs.gridLater' : 'songs.gridEarlier', { label });
    return (
      <button type="button" aria-label={title} title={title} disabled={!range}
        onClick={() => change(range)}>
        <span aria-hidden="true" className="material-symbols-outlined">
          {forward ? 'chevron_right' : 'chevron_left'}
        </span>
      </button>
    );
  }

  return (
    <div className={styles.loopPoint}>
      <span aria-hidden="true">{edge === 'start' ? 'A' : 'B'}</span>
      {nudge(false)}
      <input aria-label={label} placeholder={stamp} aria-invalid={draft != null && !next}
        value={draft ?? (loop ? stamp : '')} inputMode="decimal"
        onChange={e => setDraft(e.target.value)}
        onFocus={e => e.target.select()}
        onBlur={() => change(next)}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            e.preventDefault();
            setDraft(null);
          }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            change(e.key === 'ArrowUp' ? later : earlier);
          }
        }} />
      {nudge(true)}
    </div>
  );
}

interface HandleProps extends Props {
  loop: BeatLoop;
  width: number;
  startX: number;
  endX: number;
}

export function BeatGridLoopHandles({ loop, times, width, startX, endX, onChange }: HandleProps) {
  const { t } = useI18n();
  // Separate the grips when zoomed out. The selection itself stays sample accurate.
  const gap = 36;
  const center = Math.max(gap, Math.min(width - gap, (startX + endX) / 2));
  const crowded = startX >= 0 && endX <= width && endX - startX < gap;

  function handle(edge: keyof BeatLoop, x: number) {
    if (x < 0 || x > width) return null;
    const first = edge === 'start';
    const preferred = crowded ? center + (first ? -gap : gap) / 2 : x;
    const left = Math.max(14, Math.min(width - 14, preferred));
    const min = first ? 0 : loop.start + MIN_TRACK_LOOP_SEC;
    const max = first ? loop.end - MIN_TRACK_LOOP_SEC : times.at(-1)!;
    return (
      <div role="slider" tabIndex={0} className={styles.loopGrip} data-loop-edge={edge}
        style={{ left }}
        aria-label={t(first ? 'songs.loopStartAAria' : 'songs.loopEndBAria')}
        title={t(first ? 'tabMeasure.loopStartTitle' : 'tabMeasure.loopEndTitle')}
        aria-valuemin={min} aria-valuemax={max} aria-valuenow={loop[edge]}
        aria-valuetext={formatTrackTime(loop[edge], { showMilliseconds: true })}
        onKeyDown={e => {
          let next: BeatLoop | null;
          switch (e.key) {
            case 'ArrowRight': case 'ArrowUp': next = stepLoopEdge(times, loop, edge, 1); break;
            case 'ArrowLeft': case 'ArrowDown': next = stepLoopEdge(times, loop, edge, -1); break;
            case 'Home': next = snapLoopEdge(times, loop, edge, min); break;
            case 'End': next = snapLoopEdge(times, loop, edge, max); break;
            default: return;
          }
          e.preventDefault();
          e.stopPropagation();
          if (next && next[edge] !== loop[edge]) onChange(next, edge);
        }}>
        {Math.abs(x - left) > 11 && (
          <span aria-hidden="true" className={styles.gripLine}
            style={{ left: gap / 2 + Math.min(0, x - left), width: Math.abs(x - left) }} />
        )}
        <span aria-hidden="true" className={styles.gripLabel}>{first ? 'A' : 'B'}</span>
      </div>
    );
  }
  return <>{handle('start', startX)}{handle('end', endX)}</>;
}

export function BeatGridLoopControls(props: Props) {
  const { t } = useI18n();
  return (
    <div className={styles.loopControls} role="group" aria-label={t('common.loop')} data-active={!!props.loop}>
      <LoopEdge edge="start" {...props} />
      <LoopEdge edge="end" {...props} />
    </div>
  );
}
