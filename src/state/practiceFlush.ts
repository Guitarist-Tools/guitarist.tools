let activePracticeFlusher: (() => Promise<void>) | null = null;

/** Registers the active PracticeProvider disk flusher and returns an unregister callback. */
export function registerPracticeDiskFlusher(flusher: () => Promise<void>): () => void {
  activePracticeFlusher = flusher;
  return () => {
    if (activePracticeFlusher === flusher) {
      activePracticeFlusher = null;
    }
  };
}

/** Cancels any pending debounced autosave and flushes the latest practice state to disk/storage. */
export async function flushPracticeToDisk(): Promise<void> {
  if (activePracticeFlusher) {
    await activePracticeFlusher();
  }
}
