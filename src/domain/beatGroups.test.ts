import { describe, expect, it } from 'vitest';
import { parseBeatGroups } from './beatGroups';
import { parseGroupEntry } from './metronomeGroups';

it('reserves the single-beat, fill and mute shortcuts for the metronome', () => {
  expect(parseGroupEntry('1', 7)).toEqual([1, 1, 1, 1, 1, 1, 1]);
  expect(parseGroupEntry(' X ', 7)).toBe('x');
  expect(parseGroupEntry('0', 7)).toBe('0');
  for (const command of ['1', 'x', '0']) expect(parseBeatGroups(command, 7)).toBeNull();
  for (const wrong of ['3', '11', '5', '1,1', '0+7']) expect(parseGroupEntry(wrong, 7)).toBeNull();
});

describe('parseBeatGroups', () => {
  it.each(['3+2+2', '3,2,2', '3 + 2 + 2', ' 3, 2 + 2 '])('accepts %s for 7/8', text => {
    expect(parseBeatGroups(text, 7)).toEqual([3, 2, 2]);
  });

  it('allows a single group and multi-digit sizes', () => {
    expect(parseBeatGroups('7', 7)).toEqual([7]);
    expect(parseBeatGroups('10,3', 13)).toEqual([10, 3]);
  });

  it.each(['', '3', '5', '11', '7,', '+7', '3,,4', '3 + ,4', '3 4', '0+7', '8,-1', '3.0,4', '2+2+2', '3,3,2'])(
    'rejects invalid or incomplete groups "%s" for 7/8', text => {
      expect(parseBeatGroups(text, 7)).toBeNull();
    },
  );
});
