import { useMemo } from 'react';
import {
  normalizeWorkspaceMode,
  resolveWorkspaceMode,
} from '../domain/modes/specs';
import type { ResolvedWorkspaceMode } from '../domain/modes/types';
import { usePractice } from './store';

/** Returns the memoized resolved workspace mode (instrument × theory profile + capabilities). */
export function useWorkspaceMode(): ResolvedWorkspaceMode {
  const { data } = usePractice();
  const { instrument, profile } = normalizeWorkspaceMode(data.workspaceMode);
  const stringCount = data.guitarTuning.stringCount;
  const fretCountOverride = data.fretCountOverride;

  return useMemo(
    () =>
      resolveWorkspaceMode(
        { instrument, profile },
        { stringCount },
        fretCountOverride,
      ),
    [instrument, profile, stringCount, fretCountOverride],
  );
}
