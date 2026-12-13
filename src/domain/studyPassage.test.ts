import { expect, it } from 'vitest';
import { newStudy } from './studies';
import { blankTab } from './studyTab';
import { resolveStudy } from './studyTimeline';

it('times an inclusive four-bar selection in a long score, including inherited tempo changes', () => {
  const study = newStudy('guitar');
  study.meters = Array.from({ length: 163 }, () => study.meters[0]!);
  study.tab = blankTab(study, 'Long score');
  const range = { from: 4, to: 7 };
  const first = resolveStudy(study, 0, range);
  expect(first.duration).toBeCloseTo(12);
  expect(first.bars.map(b => b.index)).toEqual([4, 5, 6, 7]);
  expect(first.frames[0]?.at).toBe(0);
  expect(resolveStudy(study, 1, range).duration).toBeCloseTo(12);
  study.tab.bars[3]!.bpm = 120;
  study.tab.bars[6]!.bpm = 60;
  const changed = resolveStudy(study, 0, range);
  [0, 2, 4, 8].forEach((at, i) => expect(changed.bars[i]?.at).toBeCloseTo(at, 9));
});
