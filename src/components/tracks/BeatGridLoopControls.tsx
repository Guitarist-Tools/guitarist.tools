import { useMemo, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import { parseBeatTime } from '../../tracks/beatGridEdits';
import { type BeatLoop, setLoopEdge, stepLoopEdge } from '../../tracks/beatGridLoop';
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

export function BeatGridLoopControls(props: Props) {
  const { t } = useI18n();
  return (
    <div className={styles.loopControls} role="group" aria-label={t('common.loop')} data-active={!!props.loop}>
      <LoopEdge edge="start" {...props} />
      <LoopEdge edge="end" {...props} />
    </div>
  );
}
