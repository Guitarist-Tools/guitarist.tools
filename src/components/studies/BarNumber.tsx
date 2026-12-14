import { useRef, useState, type RefObject } from 'react';
import { commitNumericDraft, sanitizeNumericDraft } from '../builder/numericDraftUtils';

export interface BarNumberProps {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly inputRef?: RefObject<HTMLInputElement | null>;
  readonly onChange: (n: number) => void;
}

export function BarNumber({ label, value, min, max, inputRef, onChange }: BarNumberProps) {
  // Store intermediate typing in a string draft and commit only on blur, Enter,
  // or ArrowUp/ArrowDown so multi-digit numbers (e.g. 1 → 15 → 155) never snap mid-typing.
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);

  const updateDraft = (next: string | null) => {
    draftRef.current = next;
    setDraft(next);
  };

  const commit = (raw: string) => {
    const next = commitNumericDraft(raw, value, min, max, false);
    updateDraft(null);
    if (next !== value) onChange(next);
  };

  return (
    <input
      ref={inputRef}
      aria-label={label}
      type="text"
      role="spinbutton"
      inputMode="numeric"
      enterKeyHint="done"
      autoComplete="off"
      spellCheck={false}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      value={draft ?? String(value)}
      onChange={e => updateDraft(sanitizeNumericDraft(e.currentTarget.value, false))}
      onKeyDown={e => {
        if (e.key === 'Escape') {
          if (draftRef.current !== null) {
            e.preventDefault();
            e.stopPropagation();
            updateDraft(null);
          }
          return;
        }
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          if (draftRef.current !== null) commit(draftRef.current);
          return;
        }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const base = commitNumericDraft(draftRef.current ?? String(value), value, min, max, false);
          const step = e.shiftKey ? 5 : 1;
          const next = Math.max(min, Math.min(max, base + (e.key === 'ArrowUp' ? step : -step)));
          updateDraft(null);
          if (next !== value) onChange(next);
        }
      }}
      onBlur={() => {
        if (draftRef.current !== null) commit(draftRef.current);
      }}
    />
  );
}
