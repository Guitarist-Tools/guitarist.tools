let activePracticeFlusher: (() => Promise<void>) | null = null;
let activeAutosaveCanceller: (() => void) | null = null;

/** Registers the active PracticeProvider disk flusher and returns an unregister callback. */
export function registerPracticeDiskFlusher(flusher: () => Promise<void>): () => void {
  activePracticeFlusher = flusher;
  return () => {
    if (activePracticeFlusher === flusher) {
      activePracticeFlusher = null;
    }
  };
}

/** Registers the active PracticeProvider debounced-autosave canceller and returns an unregister callback. */
export function registerPracticeAutosaveCanceller(canceller: () => void): () => void {
  activeAutosaveCanceller = canceller;
  return () => {
    if (activeAutosaveCanceller === canceller) {
      activeAutosaveCanceller = null;
    }
  };
}

/** Cancels any pending debounced practice autosave timer without writing to disk. */
export function cancelPendingPracticeAutosave(): void {
  activeAutosaveCanceller?.();
}

/** Cancels any pending debounced autosave and flushes the latest practice state to disk/storage. */
export async function flushPracticeToDisk(): Promise<void> {
  if (activePracticeFlusher) {
    await activePracticeFlusher();
  }
}
