import { createContext, useCallback, useMemo, useState } from 'react';
import type { Study } from '../../domain/studies';

/** Revisited steps see this session's explicit saves, without accepting unrelated sync edits. */
export function useSessionStudies() {
  const [saved, setSaved] = useState<Record<string, Study>>({});
  const remember = useCallback((study: Study) => {
    setSaved(previous => ({ ...previous, [study.id]: study }));
  }, []);
  return useMemo(() => ({ saved, remember }), [saved, remember]);
}

export const SessionStudies = createContext<ReturnType<typeof useSessionStudies> | null>(null);
