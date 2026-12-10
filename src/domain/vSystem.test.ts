import { describe, expect, it } from 'vitest';
import { getVoicingGroup } from './vSystem';

describe('Ted Greene voicing groups', () => {
  // One Cmaj7 in each spacing, obtained by displacing voices of C–E–G–B by octaves.
  it.each([
    [1, [60, 64, 67, 71]],
    [2, [55, 60, 64, 71]],
    [3, [52, 55, 60, 71]],
    [4, [52, 60, 67, 71]],
    [5, [48, 55, 64, 71]],
    [6, [48, 64, 67, 71]],
    [7, [43, 60, 64, 71]],
    [8, [43, 52, 60, 71]],
    [9, [43, 48, 52, 71]],
    [10, [55, 60, 76, 83]],
    [11, [52, 60, 67, 83]],
    [12, [40, 55, 60, 71]],
    [13, [60, 64, 79, 83]],
    [14, [60, 64, 67, 83]],
  ] as const)('recognizes V-%i in any key or string order', (group, pitches) => {
    for (let t = 0; t < 12; t++) {
      expect(getVoicingGroup(pitches.map((pitch) => pitch + t).reverse())).toBe(group);
    }
  });

  it('uses only the sounding tones in extensions with an omitted root or fifth', () => {
    expect(getVoicingGroup([49, 55, 71, 76])).toBe(10); // Rootless A9, C♯–G–B–E
    expect(getVoicingGroup([50, 54, 61, 64])).toBe(2); // Dmaj9, D–F♯–C♯–E
  });

  it('leaves doublings, other voice counts and spacings outside the table unclassified', () => {
    expect(getVoicingGroup([48, 55, 60, 64])).toBeNull();
    expect(getVoicingGroup([60, 60, 64, 67])).toBeNull();
    expect(getVoicingGroup([50, 54, 61, 64, 68])).toBeNull();
    expect(getVoicingGroup([60, 64, 67])).toBeNull();
    expect(getVoicingGroup([36, 64, 67, 71])).toBeNull();
  });
});
