/**
 * Parses and clamps a numeric draft string on commit (blur, Enter, or submit),
 * returning `fallback` when the draft is empty or non-numeric.
 */
export function commitNumericDraft(
  rawDraft: string,
  fallback: number,
  min: number,
  max: number,
  allowDecimal = false,
): number {
  const trimmed = rawDraft.trim();
  if (!trimmed) return Math.max(min, Math.min(max, fallback));
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return Math.max(min, Math.min(max, fallback));
  const normalized = allowDecimal ? Math.round(parsed * 100) / 100 : Math.round(parsed);
  return Math.max(min, Math.min(max, normalized));
}

export function sanitizeNumericDraft(raw: string, allowDecimal: boolean): string {
  if (!allowDecimal) return raw.replace(/[^0-9]/g, '');
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const dotIdx = cleaned.indexOf('.');
  if (dotIdx === -1) return cleaned;
  return `${cleaned.slice(0, dotIdx + 1)}${cleaned.slice(dotIdx + 1).replace(/\./g, '')}`;
}

export interface NumericDraftKeyEventLike {
  readonly key: string;
  readonly shiftKey?: boolean;
  readonly isComposing?: boolean;
  readonly preventDefault: () => void;
  readonly stopPropagation: () => void;
  readonly blurTarget: () => void;
}

export interface NumericDraftHandlerContext {
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly fallback: number;
  readonly allowDecimal: boolean;
  readonly draftRef: { current: string | null };
  readonly setDraft: (next: string | null) => void;
  readonly onCommit: (nextValue: number) => void;
  readonly onDraftChange?: (next: string | null) => void;
}

/**
 * Shared synchronous-ref event handlers for `NumericDraftInput`, ensuring `blur()` triggered
 * synchronously inside `Escape` or `Enter` never reads a stale React closure draft.
 */
export function createNumericDraftHandlers(ctx: NumericDraftHandlerContext) {
  const updateDraft = (next: string | null) => {
    ctx.draftRef.current = next;
    ctx.setDraft(next);
    ctx.onDraftChange?.(next);
  };

  const commit = (raw: string) => {
    const next = commitNumericDraft(raw, ctx.fallback, ctx.min, ctx.max, ctx.allowDecimal);
    updateDraft(null);
    if (next !== ctx.value) {
      ctx.onCommit(next);
    }
  };

  const handleFocus = () => {
    updateDraft(String(ctx.value));
  };

  const handleChange = (rawValue: string) => {
    updateDraft(sanitizeNumericDraft(rawValue, ctx.allowDecimal));
  };

  const handleKeyDown = (event: NumericDraftKeyEventLike) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      commit(ctx.draftRef.current ?? String(ctx.value));
      event.blurTarget();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (ctx.draftRef.current !== null) {
        event.stopPropagation();
        updateDraft(null);
      }
      event.blurTarget();
      return;
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const currentRaw = ctx.draftRef.current ?? String(ctx.value);
      const base = commitNumericDraft(currentRaw, ctx.value, ctx.min, ctx.max, ctx.allowDecimal);
      const step = event.shiftKey ? 5 : 1;
      const next = Math.max(ctx.min, Math.min(ctx.max, base + (event.key === 'ArrowUp' ? step : -step)));
      updateDraft(String(next));
      if (next !== ctx.value) {
        ctx.onCommit(next);
      }
    }
  };

  const handleBlur = () => {
    if (ctx.draftRef.current === null) return;
    commit(ctx.draftRef.current);
  };

  return {
    handleFocus,
    handleChange,
    handleKeyDown,
    handleBlur,
  };
}
