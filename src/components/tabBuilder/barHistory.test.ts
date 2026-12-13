import { describe, expect, it } from 'vitest';
import { createEmptyBar, deleteMeasure, duplicateMeasure, pasteMeasureAfter } from '../../domain/tabBuilder';
import { applyBarEdit } from './barHistory';

describe('bar timing history', () => {
  const bars = Array.from({ length: 4 }, (_, i) => createEmptyBar(i));
  const anchors = { 1: 1.75, 2: 4, 3: 6.5 };

  it('moves only existing downbeats past a duplicated or pasted measure', () => {
    for (const next of [duplicateMeasure(bars, 1), pasteMeasureAfter(bars, 1, bars[0]!)]) {
      const edit = applyBarEdit(bars, anchors, { bars: next, at: 2 });
      expect(edit.anchors).toEqual({ 1: 1.75, 3: 4, 4: 6.5 });
      const undo = applyBarEdit(next, edit.anchors, edit.inverse);
      expect(undo.anchors).toEqual(anchors);
      expect(applyBarEdit(bars, undo.anchors, undo.inverse).anchors).toEqual(edit.anchors);
    }
  });

  it('restores a pin displaced by the first downbeat and respects subsequent timing edits', () => {
    const next = deleteMeasure(bars, 0);
    const edit = applyBarEdit(bars, anchors, { bars: next, at: 0 });
    expect(edit.anchors).toEqual({ 1: 4, 2: 6.5 });
    expect(applyBarEdit(next, edit.anchors, edit.inverse).anchors).toEqual(anchors);
    const moved = { 1: 3.8, 2: 6 };
    expect(applyBarEdit(next, moved, edit.inverse).anchors).toEqual({ 2: 3.8, 3: 6 });
  });

  it('drops pins inside a reduced selection and shifts its trailing bars', () => {
    const next = [bars[0]!, bars[3]!];
    const edit = applyBarEdit(bars, anchors, { bars: next, at: 1 });
    expect(edit.anchors).toEqual({ 1: 6.5 });
    expect(applyBarEdit(next, edit.anchors, edit.inverse).anchors).toEqual(anchors);
  });
});
