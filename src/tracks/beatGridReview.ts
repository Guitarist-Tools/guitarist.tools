import type { BeatMap, BeatMarker } from './types';

type Layout = Pick<BeatMap, 'beats' | 'grid'>;

function indexBeats(beats: readonly BeatMarker[]) {
  const byTime = new Map<number, BeatMarker>();
  const bars = new Map<number, BeatMarker[]>();
  for (const beat of beats) {
    byTime.set(beat.time, beat);
    const bar = bars.get(beat.bar_index);
    if (bar) bar.push(beat);
    else bars.set(beat.bar_index, [beat]);
  }
  return { byTime, bars };
}

/** Re-analysis may insert bar starts between pulses. Later indices and bar numbers can all change. */
export function beatGridChanges(before: Layout, after: Layout) {
  const original = new Map(before.grid?.pulses.map(p => [p.time, p]));
  const a = indexBeats(before.beats);
  const b = indexBeats(after.beats);
  const pulses = after.grid?.pulses ?? [];
  const changes = pulses.flatMap(p => {
    const at = p.time;
    const previous = original.get(at);
    const from = a.byTime.get(at);
    const to = b.byTime.get(at);
    const change = { at, from, to, timingOnly: false, accentsOnly: false };
    if (p.downbeat !== !!previous?.downbeat) return [change];
    if (!p.downbeat || !from || !to) return [];
    if (from.beats_per_bar !== to.beats_per_bar || !!from.unmeasured !== !!to.unmeasured ||
      (from.beat_unit ?? previous?.inferred_unit ?? 4) !== (to.beat_unit ?? p.inferred_unit ?? 4)) return [change];

    // Group or click edits anywhere in a bar produce a single review item at beat one.
    const oldBar = a.bars.get(from.bar_index)!;
    const newBar = b.bars.get(to.bar_index)!;
    if (oldBar.length !== newBar.length || oldBar.some((beat, i) => beat.time !== newBar[i]!.time)) {
      return [{ ...change, timingOnly: true }];
    }
    const accentsOnly = oldBar.some((beat, i) => {
      const next = newBar[i]!;
      return (beat.accent ?? null) !== (next.accent ?? null) ||
        !!beat.group_start !== !!next.group_start || !!beat.group_only !== !!next.group_only;
    });
    return accentsOnly ? [{ ...change, accentsOnly }] : [];
  });
  if (!changes.length && before.grid?.rebuild_bars && !after.grid?.rebuild_bars) {
    const last = pulses[pulses.map(p => p.downbeat).lastIndexOf(true)];
    if (last) changes.push({ at: last.time, from: a.byTime.get(last.time), to: b.byTime.get(last.time),
      timingOnly: false, accentsOnly: false });
  }
  return changes;
}
