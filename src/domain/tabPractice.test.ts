import { describe, expect, it } from 'vitest';
import { createInitialPracticeData, normalizePracticeData, serializePracticeMetadata } from '../state/storage';
import { parseBackup, serializeBackup } from './backup';
import { createDefaultTabLibrary } from './tabBuilder';
import { applyTabPractice, mergeTabPractice, normalizeTabPractice, type TabPracticeSettings } from './tabPractice';

const stamp = '2026-12-01T00:00:00.000Z';
const now = Date.parse(stamp);
const pattern = {
  sound: 'clave-low', accentSound: 'clave-african', accent: 'group', note: 'eighth', overrides: { '7/8': { 0: 'off', 48: 'accent' } },
} as const;

describe('tab reader settings', () => {
  it('round-trips through practice metadata and backups without modifying the score or study library', () => {
    const library = createDefaultTabLibrary();
    const id = library.tabs[0]!.id;
    const initial = createInitialPracticeData();
    const settings: TabPracticeSettings = {
      click: false, backing: true, countIn: 0, loop: false, bpm: 110, speed: 75, metronome: pattern,
      playbackRig: 'preset:user:1', scoreView: 'both',
      groupsByMeter: { '7/8': [3, 2, 2], '5/4': [2, 3] },
    };
    const first = applyTabPractice(initial, id, settings, now);
    const saved = first.tabPracticeById?.[id]?.settings;
    const faster = applyTabPractice(first, id, { ...saved, speed: 90 }, now);
    expect(faster.tabPracticeById?.[id]?.settings?.metronome).toBe(saved?.metronome);
    expect(faster.tabPracticeById?.[id]?.settings?.groupsByMeter).toBe(saved?.groupsByMeter);
    const data = applyTabPractice(first, 'other', null, now);
    expect(first.studies).toBe(initial.studies);
    expect(first.exercisePrefs).toBe(initial.exercisePrefs);
    expect(data.tabPracticeById).toEqual({
      [id]: { updatedAtIso: stamp, settings }, other: { updatedAtIso: stamp, settings: null },
    });
    const restored = normalizePracticeData(JSON.parse(serializePracticeMetadata(data)));
    expect(restored.tabPracticeById).toEqual(data.tabPracticeById);
    const backup = serializeBackup(data, library);
    expect(JSON.parse(backup).tabLibrary).toEqual(library);
    const result = parseBackup(backup, initial);
    expect(result.ok && result.data.tabPracticeById).toEqual(data.tabPracticeById);
    const legacy = parseBackup(serializeBackup(initial, library), data);
    expect(legacy.ok && legacy.data.tabPracticeById).toBeUndefined();
  });

  it('remembers notation independently for each tab, including an explicit return to TAB', () => {
    const initial = createInitialPracticeData();
    const first = applyTabPractice(initial, 'a', { scoreView: 'both', bpm: 90 }, now);
    const second = applyTabPractice(first, 'b', { scoreView: 'staff' }, now);
    const changed = applyTabPractice(second, 'a', { ...second.tabPracticeById?.a?.settings, scoreView: 'tab' }, now);
    const restored = normalizePracticeData(JSON.parse(serializePracticeMetadata(changed)));
    expect(restored.tabPracticeById?.a?.settings).toEqual({ scoreView: 'tab', bpm: 90 });
    expect(restored.tabPracticeById?.b?.settings).toEqual({ scoreView: 'staff' });
    expect(normalizeTabPractice({
      a: { updatedAtIso: stamp, settings: { scoreView: 'other' } },
      b: { updatedAtIso: stamp, settings: { scoreView: true, click: false } },
    })).toEqual({ b: { updatedAtIso: stamp, settings: { click: false } } });
  });

  it('keeps explicit playback choices and ignores invalid rigs without losing the mix', () => {
    for (const playbackRig of ['global', 'clean', 'preset:user:1']) {
      const row = { updatedAtIso: stamp, settings: { playbackRig } };
      expect(normalizeTabPractice({ a: row })).toEqual({ a: row });
    }
    for (const playbackRig of ['preset:', 'preset: \t', 'preset:\u0085', 'other', true, null]) {
      expect(normalizeTabPractice({
        a: { updatedAtIso: stamp, settings: { playbackRig } },
        b: { updatedAtIso: stamp, settings: { playbackRig, click: false } },
      })).toEqual({ b: { updatedAtIso: stamp, settings: { click: false } } });
    }
  });

  it('keeps only valid groupings keyed by a canonical time signature', () => {
    const groupsByMeter = {
      '7/8': [3, 2, 2], '5/8': [3, 2], '07/8': [7], '7/08': [7], '4/3': [4], '129/4': [129],
      '4/4': [1, 2], '3/4': [3, 1], '6/8': [6, 0], '2/4': [1.5, 0.5], '3/8': '1+2', '6/4': ['6'],
    };
    expect(normalizeTabPractice({
      a: { updatedAtIso: stamp, settings: { groupsByMeter } },
      b: { updatedAtIso: stamp, settings: { groupsByMeter: { '7/8': [] } } },
    })).toEqual({
      a: { updatedAtIso: stamp, settings: { groupsByMeter: { '7/8': [3, 2, 2], '5/8': [3, 2] } } },
    });
  });

  it('drops invalid fields and prevents score, UI and metronome material metadata from entering the map', () => {
    const badPattern = { ...pattern, overrides: { '7/8': { 84: 'off' } } };
    const entries = normalizeTabPractice({
      a: { updatedAtIso: stamp, settings: { click: false, backing: 'yes', loop: 0, bpm: 401, speed: 10,
        countIn: -1, metronome: badPattern, signature: '3/4', cursor: 4 } },
      b: { updatedAtIso: stamp, settings: { metronome: { ...pattern, id: 'source', revision: 'tmp' } } },
      c: { updatedAtIso: stamp, settings: { speed: '75' } },
      d: { updatedAtIso: 'bad', settings: null },
      e: { updatedAtIso: stamp },
      '': { updatedAtIso: stamp, settings: null },
    });
    expect(entries).toEqual({
      a: { updatedAtIso: stamp, settings: { click: false } },
      b: { updatedAtIso: stamp, settings: { metronome: pattern } },
    });
  });

  it('keeps a stable revision for unchanged settings and advances local edits past a faster clock', () => {
    const initial = createInitialPracticeData();
    const saved = applyTabPractice(initial, 'a', { loop: false, speed: 75 }, now);
    expect(applyTabPractice(saved, 'a', { speed: 75, loop: false }, now + 50)).toBe(saved);
    const reset = applyTabPractice(saved, 'a', null, now - 10);
    expect(reset.tabPracticeById?.a).toEqual({ updatedAtIso: new Date(now + 1).toISOString(), settings: null });
    expect(mergeTabPractice(reset, saved.tabPracticeById)).toBe(reset);
    expect(mergeTabPractice(saved, reset.tabPracticeById)).toEqual(reset);
  });

  it('breaks simultaneous edits like paired sync, with reset first and then sorted JSON', () => {
    const initial = createInitialPracticeData();
    const a = applyTabPractice(initial, 'tie', { click: true, backing: false }, now);
    const b = applyTabPractice(initial, 'tie', { backing: true, click: false }, now);
    const reset = applyTabPractice(initial, 'tie', null, now);
    expect(mergeTabPractice(a, b.tabPracticeById)).toEqual(b);
    expect(mergeTabPractice(b, a.tabPracticeById)).toBe(b);
    expect(mergeTabPractice(reset, b.tabPracticeById)).toBe(reset);
    expect(mergeTabPractice(b, reset.tabPracticeById)).toEqual(reset);
  });

  it('round-trips, validates, and merges loopRangeByTrack, ramp, and notes', () => {
    const initial = createInitialPracticeData();
    const saved = applyTabPractice(initial, 'tab-x', {
      backing: false,
      countInOnLoop: true,
      loopRangeByTrack: { lead: { startBar: 1, startStep: 2, endBar: 3, endStep: 6 } },
      ramp: { startBpm: 80, targetBpm: 120, stepBpm: 5, every: 2, unit: 'loops' },
      notes: 'Accent the 3rd beat in 7/8.',
    }, now);
    const restored = normalizePracticeData(JSON.parse(serializePracticeMetadata(saved)));
    expect(restored.tabPracticeById?.['tab-x']?.settings).toEqual({
      backing: false,
      countInOnLoop: true,
      loopRangeByTrack: { lead: { startBar: 1, startStep: 2, endBar: 3, endStep: 6 } },
      ramp: { startBpm: 80, targetBpm: 120, stepBpm: 5, every: 2, unit: 'loops' },
      notes: 'Accent the 3rd beat in 7/8.',
    });

    const sanitized = normalizeTabPractice({
      a: {
        updatedAtIso: stamp,
        settings: {
          countInOnLoop: 'yes',
          loopRangeByTrack: {
            ok: { startBar: 0, startStep: 0, endBar: 0, endStep: 4 },
            reversedBar: { startBar: 3, startStep: 0, endBar: 1, endStep: 0 },
            reversedStep: { startBar: 2, startStep: 5, endBar: 2, endStep: 2 },
            __proto__: { startBar: 0, startStep: 0, endBar: 1, endStep: 0 },
            ' ': { startBar: 0, startStep: 0, endBar: 1, endStep: 0 },
          },
          ramp: { startBpm: 120, targetBpm: 120, stepBpm: 5, every: 2, unit: 'loops' },
          notes: 'a'.repeat(4001),
        },
      },
      b: {
        updatedAtIso: stamp,
        settings: { notes: '' },
      },
    });
    expect(sanitized).toEqual({
      a: {
        updatedAtIso: stamp,
        settings: {
          loopRangeByTrack: { ok: { startBar: 0, startStep: 0, endBar: 0, endStep: 4 } },
        },
      },
    });

    const reset = applyTabPractice(saved, 'tab-x', null, now + 10);
    expect(mergeTabPractice(saved, reset.tabPracticeById)).toEqual(reset);
    expect(mergeTabPractice(reset, saved.tabPracticeById)).toBe(reset);
  });
});
