import type { InstrumentFamily } from './modes/types';
import { createDefaultNamConfig, type PedalboardConfig, type SavedRigPreset } from './pedalboard';
import type { TabPlaybackRig } from './tabPractice';
import type { PracticeData } from './types';

function cleanBoard(voicing: InstrumentFamily): PedalboardConfig {
  return {
    voicing,
    pickup: voicing === 'bass' ? 'p-bass' : 'humbucker-bridge',
    pedals: [],
    nam: createDefaultNamConfig({ enabled: false, cabEnabled: false, doubleTrack: false }),
  };
}

const clean = { guitar: cleanBoard('guitar'), bass: cleanBoard('bass') };

/** Imported presets can have incomplete boards even when their IDs are present. */
export function isPlayableTabPreset({ name, board }: SavedRigPreset): boolean {
  return typeof name === 'string' && typeof board?.nam?.enabled === 'boolean'
    && Array.isArray(board.pedals) && board.pedals.every(pedal => pedal?.params != null);
}

/** Resolve the reader's sound without changing the live rig or starting input monitoring. */
export function resolveTabPlaybackRig(
  data: Pick<PracticeData, 'globalRigEnabled' | 'globalRigBypassed' | 'pedalboard' | 'savedRigs'>,
  instrument: InstrumentFamily,
  choice: TabPlaybackRig = 'global',
): PedalboardConfig {
  if (choice === 'global' && data.globalRigEnabled && !data.globalRigBypassed) return data.pedalboard;
  if (choice.startsWith('preset:')) {
    // A paired device may receive the choice before it has the preset.
    const id = choice.slice('preset:'.length);
    return data.savedRigs.find(rig => rig.id === id && isPlayableTabPreset(rig))?.board ?? clean[instrument];
  }
  return clean[instrument];
}
