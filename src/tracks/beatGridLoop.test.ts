import { expect, it } from 'vitest';
import { loopTargets, setLoopEdge, snapBeatLoop, stepLoopEdge } from './beatGridLoop';

const pulses = [0.4, 1.12, 1.6, 2.06, 2.54, 3.02].map((time, index) => ({
  time, source_time: time, downbeat: index === 0, pinned: false,
}));
const times = loopTargets(pulses, 3.6);

it('snaps both directions to physical pulses even when the barlines are missing', () => {
  expect(snapBeatLoop(times, 0.05, 2.47)).toEqual({ start: 0.4, end: 2.54 });
  expect(snapBeatLoop(times, 2.47, 0.05)).toEqual({ start: 0.4, end: 2.54 });
  expect(snapBeatLoop(times, 1.2, 2.94)).toEqual({ start: 1.12, end: 3.02 });
  expect(snapBeatLoop(times, 1.59, 3.59)).toEqual({ start: 1.6, end: 3.6 });
  expect(loopTargets(pulses, 2.54)).toEqual([0.4, 1.12, 1.6, 2.06, 2.54]);
});

it('expands short drags towards the moving edge and never invents an off-grid endpoint', () => {
  expect(snapBeatLoop(times, 1.61, 1.62)).toEqual({ start: 1.6, end: 2.06 });
  expect(snapBeatLoop(times, 1.61, 1.6)).toEqual({ start: 1.12, end: 1.6 });
  expect(snapBeatLoop([0.2, 0.7, 0.9, 1.1], 0.7, 0.9)).toEqual({ start: 0.7, end: 1.1 });
  expect(snapBeatLoop([0.2, 0.7, 0.9, 1.1], 1.08, 1.1)).toEqual({ start: 0.7, end: 1.1 });
  expect(snapBeatLoop([0.35, 0.4], 0.15, 0.32)).toBeNull();
});

it('accepts exact timestamp edits and steps one edge without crossing the other', () => {
  const range = { start: 1.12, end: 2.54 };
  expect(stepLoopEdge(times, range, 'start', -1)).toEqual({ start: 0.4, end: 2.54 });
  expect(stepLoopEdge(times, range, 'end', 1)).toEqual({ start: 1.12, end: 3.02 });
  expect(stepLoopEdge(times, { ...range, start: 2.06 }, 'start', 1)).toBeNull();
  expect(setLoopEdge(times, range, 'start', 2.5)).toBeNull();
  expect(setLoopEdge(times, range, 'end', 4)).toBeNull();
  expect(setLoopEdge(times, range, 'end', NaN)).toBeNull();
  expect(setLoopEdge(times, range, 'start', 0.723)).toEqual({ start: 0.723, end: 2.54 });
  expect(setLoopEdge([0.7717, 2.54], range, 'start', 0.772)?.start).toBe(0.7717);
});
