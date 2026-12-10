import { useMemo } from 'react';
import {
  normalizeWorkspaceMode,
  resolveWorkspaceMode,
} from '../domain/modes/specs';
import type { PracticeProfileId, ResolvedWorkspaceMode } from '../domain/modes/types';
import { usePractice } from './store';

/** Returns the memoized resolved workspace mode (instrument × theory profile + capabilities). */
export function useWorkspaceMode(profileOverride?: PracticeProfileId): ResolvedWorkspaceMode {
  const { data } = usePractice();
  const workspace = normalizeWorkspaceMode(data.workspaceMode);
  const instrument = workspace.instrument;
  const profile = profileOverride ?? workspace.profile;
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
