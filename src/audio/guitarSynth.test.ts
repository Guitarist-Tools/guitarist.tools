import { describe, expect, it } from 'vitest';
import { isAudioContextInterrupted } from './audioContext';
import {
  getMetronomeClicksForStep,
  resolvePlayStartPos,
  resolveSeekWithLoop,
  resolveTrackSynthInstrument,
  shouldUseBassPluckSynth,
  type TabLoopRange,
} from './guitarSynth';

const LOOP_BARS_2_TO_4: TabLoopRange = {
  startBar: 1,
  startStep: 0,
  endBar: 3,
  endStep: 7,
};

describe('resolveSeekWithLoop', () => {
  it('seeks freely when loop mode is off or no loop range is selected', () => {
    expect(resolveSeekWithLoop({ bar: 5, step: 3 }, false, null)).toEqual({
      startPos: { bar: 5, step: 3 },
      nextLoopEnabled: false,
      nextLoopRange: null,
    });
    expect(resolveSeekWithLoop({ bar: 5, step: 3 }, true, null)).toEqual({
      startPos: { bar: 5, step: 3 },
      nextLoopEnabled: true,
      nextLoopRange: null,
    });
  });

  it('keeps loop active when clicking inside the loop range', () => {
    expect(resolveSeekWithLoop({ bar: 2, step: 4 }, true, LOOP_BARS_2_TO_4)).toEqual({
      startPos: { bar: 2, step: 4 },
      nextLoopEnabled: true,
      nextLoopRange: LOOP_BARS_2_TO_4,
    });
  });

  it('keeps loop active as a lead-in when clicking before the loop start', () => {
    expect(resolveSeekWithLoop({ bar: 0, step: 4 }, true, LOOP_BARS_2_TO_4)).toEqual({
      startPos: { bar: 0, step: 4 },
      nextLoopEnabled: true,
      nextLoopRange: LOOP_BARS_2_TO_4,
    });
  });

  it('exits loop mode cleanly when clicking after the loop end so playback does not snap back', () => {
    expect(resolveSeekWithLoop({ bar: 4, step: 0 }, true, LOOP_BARS_2_TO_4)).toEqual({
      startPos: { bar: 4, step: 0 },
      nextLoopEnabled: false,
      nextLoopRange: null,
    });
  });
});

describe('resolvePlayStartPos', () => {
  it('starts from activeCursor when placed inside or before an active loop range', () => {
    expect(resolvePlayStartPos({ bar: 2, step: 5 }, true, LOOP_BARS_2_TO_4)).toEqual({
      bar: 2,
      step: 5,
    });
    expect(resolvePlayStartPos({ bar: 0, step: 4 }, true, LOOP_BARS_2_TO_4)).toEqual({
      bar: 0,
      step: 4,
    });
  });

  it('falls back to loop start when cursor is unset or past the loop end', () => {
    expect(resolvePlayStartPos(null, true, LOOP_BARS_2_TO_4)).toEqual({
      bar: 1,
      step: 0,
    });
    expect(resolvePlayStartPos({ bar: 5, step: 0 }, true, LOOP_BARS_2_TO_4)).toEqual({
      bar: 1,
      step: 0,
    });
  });

  it('resumes from active cursor when loop mode is off or has no range', () => {
    expect(resolvePlayStartPos({ bar: 6, step: 2 }, false, null)).toEqual({
      bar: 6,
      step: 2,
    });
    expect(resolvePlayStartPos(null, false, null)).toEqual({
      bar: 0,
      step: 0,
    });
  });
});

describe('getMetronomeClicksForStep', () => {
  const collectBarClicks = (stepsPerBar: number, clicksPerBar: number) => {
    const fired: Array<{ step: number; fracInStep: number; isAccent: boolean; beatNumber: number }> = [];
    for (let s = 0; s < stepsPerBar; s++) {
      for (const c of getMetronomeClicksForStep(s, stepsPerBar, clicksPerBar)) {
        fired.push({ step: s, ...c });
      }
    }
    return fired;
  };

  it('schedules exact configured click count per bar across 1, 2, 3, 4, 6, and 8 beats', () => {
    const fourOn16 = collectBarClicks(16, 4);
    expect(fourOn16.map((c) => c.step)).toEqual([0, 4, 8, 12]);
    expect(fourOn16[0]!.isAccent).toBe(true);
    expect(fourOn16.slice(1).every((c) => !c.isAccent)).toBe(true);

    const twoOn16 = collectBarClicks(16, 2);
    expect(twoOn16.map((c) => c.step)).toEqual([0, 8]);

    const oneOn16 = collectBarClicks(16, 1);
    expect(oneOn16.map((c) => c.step)).toEqual([0]);

    const eightOn16 = collectBarClicks(16, 8);
    expect(eightOn16.map((c) => c.step)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);

    // Non-power-of-two click counts (e.g., 3 or 6 beats across a 16-step bar) schedule exact count with sub-step offsets
    const threeOn16 = collectBarClicks(16, 3);
    expect(threeOn16).toHaveLength(3);
    expect(threeOn16[0]!.step).toBe(0);
    expect(threeOn16[1]!.step).toBe(5);
    expect(threeOn16[1]!.fracInStep).toBeCloseTo(1 / 3, 5);

    // Dense clicks (e.g. 16 clicks on an 8-step bar) emit multiple sub-step clicks per step cleanly
    const sixteenOn8 = collectBarClicks(8, 16);
    expect(sixteenOn8).toHaveLength(16);
  });
});

describe('shouldUseBassPluckSynth', () => {
  it('keeps Drop D / 7-string / 8-string guitar rigs on guitar synthesis and routes bass rigs or explicit bass tracks to bassSynth', () => {
    expect(shouldUseBassPluckSynth(undefined)).toBe(false);
    expect(shouldUseBassPluckSynth('guitar')).toBe(false);
    expect(shouldUseBassPluckSynth('guitar', false)).toBe(false);
    expect(shouldUseBassPluckSynth('bass')).toBe(true);
    expect(shouldUseBassPluckSynth('guitar', true)).toBe(true);
    expect(shouldUseBassPluckSynth(undefined, true)).toBe(true);
    // Explicit per-track instrument overrides global rig voicing for multi-track Guitar + Bass playback
    expect(resolveTrackSynthInstrument('guitar', 'bass')).toBe('bass');
    expect(resolveTrackSynthInstrument('bass', 'guitar')).toBe('guitar');
    expect(shouldUseBassPluckSynth('bass', false, 'guitar')).toBe(false);
    expect(shouldUseBassPluckSynth('guitar', false, 'bass')).toBe(true);
  });
});

describe('isAudioContextInterrupted', () => {
  it('treats both standard suspended and iOS/WebKit interrupted states as needing wake-up', () => {
    expect(isAudioContextInterrupted('suspended')).toBe(true);
    expect(isAudioContextInterrupted('interrupted')).toBe(true);
    expect(isAudioContextInterrupted('running')).toBe(false);
    expect(isAudioContextInterrupted('closed')).toBe(false);
  });
});
