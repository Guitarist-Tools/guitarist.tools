export type PopStateDecision =
  | { readonly kind: 'ignore' }
  | {
      readonly kind: 'intercept-go';
      readonly delta: number;
    }
  | {
      readonly kind: 'intercept-fallback';
      readonly restoredHref: string;
      readonly restoredState: unknown;
      readonly targetRoute: string;
      readonly targetState: unknown;
    };

export function readHistoryIdx(state: unknown): number | null {
  if (!state || typeof state !== 'object') return null;
  const idx = (state as { idx?: unknown }).idx;
  return typeof idx === 'number' && Number.isFinite(idx) ? idx : null;
}

/**
 * Computes how `NavigationGuardProvider` should handle a browser `popstate` event when
 * unsaved edits exist:
 * - Indexed SPA transitions (`delta !== 0`) rewind via `history.go(-delta)` and replay via
 *   `history.go(delta)` to keep React Router `idx` and forward/multi-step entries intact.
 * - Unindexed target jumps (e.g. manual hash edits) pass through without corrupting history.
 * - Indexed pops originating from an unindexed entry (`savedIdx === null`) fall back safely.
 */
export function resolvePopStateDecision(params: {
  readonly isDirty: boolean;
  readonly eventState: unknown;
  readonly savedHref: string;
  readonly savedState: unknown;
  readonly targetRoute: string;
}): PopStateDecision {
  const { isDirty, eventState, savedHref, savedState, targetRoute } = params;
  if (!isDirty) {
    return { kind: 'ignore' };
  }

  const targetIdx = readHistoryIdx(eventState);
  if (targetIdx === null) {
    return { kind: 'ignore' };
  }

  const savedIdx = readHistoryIdx(savedState);
  if (savedIdx === null) {
    const targetUsr =
      eventState && typeof eventState === 'object' && 'usr' in eventState
        ? (eventState as { usr?: unknown }).usr ?? null
        : null;
    return {
      kind: 'intercept-fallback',
      restoredHref: savedHref,
      restoredState: savedState,
      targetRoute,
      targetState: targetUsr,
    };
  }

  const delta = targetIdx - savedIdx;
  if (delta === 0) {
    return { kind: 'ignore' };
  }

  return { kind: 'intercept-go', delta };
}
