import { describe, expect, it } from 'vitest';
import { createDefaultPedalboard, createDefaultSavedRigs, type PedalboardConfig } from './pedalboard';
import { resolveTabPlaybackRig } from './tabPlaybackRig';

describe('Reading view playback rig', () => {
  const data = { pedalboard: createDefaultPedalboard(), savedRigs: createDefaultSavedRigs() };
  const live = { ...data, globalRigEnabled: true };

  it('follows the global bypass by default, including tabs saved before the picker existed', () => {
    const clean = resolveTabPlaybackRig(data, 'guitar');
    expect(clean).toMatchObject({
      voicing: 'guitar', pedals: [], nam: { enabled: false, cabEnabled: false, doubleTrack: false },
    });
    expect(resolveTabPlaybackRig({ ...live, globalRigEnabled: false }, 'guitar', 'global')).toBe(clean);
    expect(resolveTabPlaybackRig({ ...live, globalRigBypassed: true }, 'guitar', 'global')).toBe(clean);
    expect(resolveTabPlaybackRig(live, 'guitar')).toBe(data.pedalboard);
    expect(resolveTabPlaybackRig(live, 'guitar', 'clean')).toBe(clean);
  });

  it('uses a saved preset independently of the global switch', () => {
    const preset = data.savedRigs[0]!;
    for (const globalRigEnabled of [false, true]) {
      const board = resolveTabPlaybackRig({ ...data, globalRigEnabled }, 'guitar', `preset:${preset.id}`);
      expect(board).toBe(preset.board);
      expect(board).not.toBe(data.pedalboard);
    }
  });

  it('plays a missing preset clean with the part’s instrument even when a live rig is enabled', () => {
    expect(resolveTabPlaybackRig(live, 'bass', 'preset:missing')).toMatchObject({
      voicing: 'bass', pickup: 'p-bass', pedals: [], nam: { enabled: false, doubleTrack: false },
    });
  });

  it('falls back to clean for an incomplete board restored from a backup', () => {
    const broken = { ...data.savedRigs[0]!, id: 'broken', board: {} as PedalboardConfig };
    const restored = { ...live, savedRigs: [broken] };
    expect(resolveTabPlaybackRig(restored, 'guitar', 'preset:broken')).toBe(resolveTabPlaybackRig(data, 'guitar', 'clean'));
  });
});
