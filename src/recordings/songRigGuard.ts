import type { SelectRigOutcome } from '../audio/liveSongRigController';
import type { SavedRigPreset } from '../domain/pedalboard';

export interface SongRigGuardTarget {
  readonly isNativeAvailable: boolean;
  readonly isLive: boolean;
  readonly awaitingHeadphones: boolean;
  readonly activeRig: SavedRigPreset | null;
  readonly selectRig: (preset: SavedRigPreset) => Promise<SelectRigOutcome>;
  readonly getEngineSnapshot?: () => {
    readonly awaitingHeadphones: boolean;
    readonly error: string | null;
    readonly loadError: string | null;
  };
  readonly onRequireHeadphones?: () => void;
}

export const SONG_RIG_HEADPHONES_GUARD_MESSAGE =
  'Built-in mic detected. Connect headphones or a USB audio interface and confirm monitoring before recording.';

/**
 * Arms the native live rig for Mobile Song Studio recording only when output routing is safe
 * (USB audio interface or confirmed headphones), matching `useRigJamRecorder` feedback protection.
 */
export async function ensureSongRigArmedForRecording(
  rig: SongRigGuardTarget,
  savedRigs: readonly SavedRigPreset[],
  activeRigId: string | null | undefined,
): Promise<void> {
  if (!rig.isNativeAvailable) return;

  if (!rig.isLive) {
    const fallbackRig =
      rig.activeRig ?? savedRigs.find((r) => r.id === activeRigId) ?? savedRigs[0];
    if (fallbackRig) {
      const outcome = await rig.selectRig(fallbackRig);
      if (outcome === 'error') {
        const snap = rig.getEngineSnapshot?.();
        throw new Error(
          snap?.error ?? snap?.loadError ?? 'Failed to arm live guitar rig for recording.',
        );
      }
      if (outcome === 'awaiting-headphones') {
        rig.onRequireHeadphones?.();
        throw new Error(SONG_RIG_HEADPHONES_GUARD_MESSAGE);
      }
    }
  }

  const engineAwaiting = rig.getEngineSnapshot?.().awaitingHeadphones ?? false;
  if (rig.awaitingHeadphones || engineAwaiting) {
    rig.onRequireHeadphones?.();
    throw new Error(SONG_RIG_HEADPHONES_GUARD_MESSAGE);
  }
}
