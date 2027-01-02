import { useRef, useState, type KeyboardEvent } from 'react';
import { createNumericDraftHandlers } from './numericDraftUtils';

export interface NumericDraftInputProps {
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly fallback: number;
  readonly ariaLabel: string;
  readonly disabled?: boolean;
  readonly allowDecimal?: boolean;
  readonly className?: string;
  readonly onCommit: (nextValue: number) => void;
  readonly onDraftChange?: (draft: string | null) => void;
}

/**
 * Controlled numeric text input that stores intermediate typing in a string draft and
 * clamps/commits only on blur, Enter, or ArrowUp/ArrowDown so multi-digit numbers never snap mid-typing.
 */
export function NumericDraftInput({
  value,
  min,
  max,
  fallback,
  ariaLabel,
  disabled,
  allowDecimal = false,
  className,
  onCommit,
  onDraftChange,
}: NumericDraftInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const displayValue = draft ?? String(value);

  const getHandlers = () =>
    createNumericDraftHandlers({
      value,
      min,
      max,
      fallback,
      allowDecimal,
      draftRef,
      setDraft,
      onCommit,
      onDraftChange,
    });

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    getHandlers().handleKeyDown({
      key: event.key,
      shiftKey: event.shiftKey,
      isComposing: event.nativeEvent.isComposing,
      preventDefault: () => event.preventDefault(),
      stopPropagation: () => event.stopPropagation(),
      blurTarget: () => event.currentTarget.blur(),
    });
  };

  return (
    <input
      type="text"
      inputMode={allowDecimal ? 'decimal' : 'numeric'}
      enterKeyHint="done"
      autoComplete="off"
      spellCheck={false}
      className={className}
      disabled={disabled}
      aria-label={ariaLabel}
      value={displayValue}
      onFocus={() => getHandlers().handleFocus()}
      onChange={(event) => getHandlers().handleChange(event.target.value)}
      onKeyDown={onInputKeyDown}
      onBlur={() => getHandlers().handleBlur()}
    />
  );
}
