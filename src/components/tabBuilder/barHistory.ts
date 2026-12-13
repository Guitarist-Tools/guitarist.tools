import type { TabBar } from '../../domain/tabModel';

export type BarAnchors = Record<number, number>;

export interface BarEdit {
  bars: TabBar[];
  /** First inserted or removed bar. Defaults to a change at the end. */
  at?: number;
  restore?: { from: BarAnchors; to: BarAnchors };
}

function shiftAnchors(anchors: BarAnchors, at: number, delta: number): BarAnchors {
  const shifted: BarAnchors = {};
  for (const [key, time] of Object.entries(anchors)) {
    const bar = Number(key);
    if (bar < at) shifted[bar] = time;
    // Removed measures lose their pins. The first downbeat belongs to the loop start.
    else if (bar + delta >= at && bar + delta > 0) shifted[bar + delta] = time;
  }
  return shifted;
}

/** Undo can restore deleted pins. If the user has since edited timing, move the current pins instead. */
export function applyBarEdit(bars: TabBar[], anchors: BarAnchors | undefined, edit: BarEdit) {
  const delta = edit.bars.length - bars.length;
  const inverse: BarEdit = { bars, at: edit.at };
  if (!anchors || !delta) return { anchors, inverse };
  const next = edit.restore?.from === anchors
    ? edit.restore.to
    : shiftAnchors(anchors, edit.at ?? Math.min(bars.length, edit.bars.length), delta);
  inverse.restore = { from: next, to: anchors };
  return { anchors: next, inverse };
}
