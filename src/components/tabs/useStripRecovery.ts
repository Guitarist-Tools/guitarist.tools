import { useEffect, useMemo, useState } from 'react';
import type { StripRecovery } from '../../audio/pdfTabImporter';
import {
  clearStripCheckpoint, lookupStripRecovery, MAX_INLINE_PDF_BYTES,
  saveStripCheckpoint, type StripRecoveryLookup,
} from '../../audio/tabImport/stripCheckpoint';
import type { GuitarTuningConfig } from '../../domain/tuning';

interface Source {
  file: File;
  tuning: GuitarTuningConfig;
  staffPage?: number;
}

interface Loaded extends StripRecoveryLookup {
  source: Source;
}

/** Match by file contents and physical pitches, independently of the chosen provider. */
export function useStripRecovery(file: File | null, tuning: GuitarTuningConfig, staffPage?: number) {
  const source = useMemo(() => file && file.size <= MAX_INLINE_PDF_BYTES
    ? { file, tuning, staffPage } : undefined, [file, tuning, staffPage]);
  const [loaded, setLoaded] = useState<Loaded>();
  if (!source && loaded) {
    setLoaded(undefined);
  }
  const current = source && loaded?.source === source ? loaded : undefined;

  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    const { signal } = controller;
    const { file, tuning, staffPage } = source;
    void lookupStripRecovery(file, tuning, staffPage, signal).then(result => {
      if (!signal.aborted) setLoaded({ source, ...result });
    });
    return () => controller.abort();
  }, [source]);

  function begin(signal: AbortSignal, only?: number): StripRecovery | undefined {
    if (!current) return;
    const activeSource = current.source;
    const key = current.key;
    return {
      previous: current.checkpoint,
      only,
      async save(checkpoint) {
        const persistent = key ? await saveStripCheckpoint(key, checkpoint) : false;
        if (!signal.aborted) {
          setLoaded(prev => prev?.source === activeSource
            ? { source: activeSource, key, checkpoint, persistent, lookupFailed: false }
            : prev);
        }
      },
    };
  }

  function clear() {
    if (!current) return;
    const activeSource = current.source;
    if (current.key) void clearStripCheckpoint(current.key);
    setLoaded(prev => (prev?.source === activeSource ? { ...prev, checkpoint: undefined } : prev));
  }

  return { loading: Boolean(source && !current), checkpoint: current?.checkpoint,
    persistent: current?.persistent ?? false, differentTuning: current?.differentTuning,
    lookupFailed: current?.lookupFailed ?? false, begin, clear };
}
