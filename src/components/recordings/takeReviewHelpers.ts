import type { RecordingTake, UpdateRecordingInput } from '../../recordings/mobileRecordingTypes';

export interface TitleCommitInFlight {
  readonly takeId: string;
  readonly title: string;
}

/**
 * Stops inline list preview playback before transitioning into the full-take review sheet so
 * library preview audio never overlaps with sheet audition playback.
 */
export function pauseAudioAndSelectTake(
  audioEl: { pause: () => void } | null,
  clearPlaying: () => void,
  selectTake: (take: RecordingTake) => void,
  take: RecordingTake,
): void {
  audioEl?.pause();
  clearPlaying();
  selectTake(take);
}

/**
 * Commits an edited take title draft if non-empty and changed, deduplicating overlapping saves
 * fired back-to-back by `Enter`, `onBlur`, take switching, or sheet dismissal.
 */
export async function commitTakeTitleDraft({
  draftValue,
  take,
  inFlightRef,
  updateTake,
  onUpdated,
  onError,
}: {
  readonly draftValue: string;
  readonly take: RecordingTake;
  readonly inFlightRef: { current: TitleCommitInFlight | null };
  readonly updateTake: (patch: UpdateRecordingInput) => Promise<RecordingTake>;
  readonly onUpdated?: (updated: RecordingTake) => void;
  readonly onError?: (err: unknown) => void;
}): Promise<RecordingTake | null> {
  const trimmed = draftValue.trim();
  if (!trimmed || trimmed === take.title) return null;

  const current = inFlightRef.current;
  if (current && current.takeId === take.id && current.title === trimmed) {
    return null;
  }

  inFlightRef.current = { takeId: take.id, title: trimmed };
  try {
    const updated = await updateTake({ id: take.id, title: trimmed });
    onUpdated?.(updated);
    return updated;
  } catch (err) {
    onError?.(err);
    return null;
  } finally {
    if (inFlightRef.current?.takeId === take.id && inFlightRef.current?.title === trimmed) {
      inFlightRef.current = null;
    }
  }
}
