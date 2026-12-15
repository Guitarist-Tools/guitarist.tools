import {
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { parseAndClampPercent } from './percentLevelMath';
import styles from './PercentLevelInput.module.css';

export interface LevelResetButtonProps {
  readonly disabled: boolean;
  readonly ariaLabel: string;
  readonly title: string;
  readonly onReset: () => void;
}

/** Compact circular-arrow reset button paired with an adjustable level or selector. */
export function LevelResetButton({
  disabled,
  ariaLabel,
  title,
  onReset,
}: LevelResetButtonProps) {
  return (
    <button
      type="button"
      className={`${styles.resetBtn} ${disabled ? styles.resetBtnAtDefault : styles.resetBtnActive}`}
      disabled={disabled}
      aria-label={ariaLabel}
      title={title}
      onClick={onReset}
    >
      <span className="material-symbols-outlined" aria-hidden="true">
        restart_alt
      </span>
    </button>
  );
}

export interface PercentLevelInputProps {
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly defaultValue: number;
  readonly isModified?: boolean;
  readonly isMuted?: boolean;
  readonly disabled?: boolean;
  readonly ariaLabel: string;
  readonly title?: string;
  readonly onCommit: (nextPercent: number) => void;
  readonly onReset?: () => void;
  readonly resetAriaLabel?: string;
  readonly resetTitle?: string;
}

/**
 * Inline editable percentage field paired with an optional visible reset button.
 * Keeps audio steady while typing and commits (clamped to `[min, max]`) on Enter or blur.
 */
export function PercentLevelInput({
  value,
  min,
  max,
  defaultValue,
  isModified,
  isMuted = false,
  disabled = false,
  ariaLabel,
  title,
  onCommit,
  onReset,
  resetAriaLabel,
  resetTitle,
}: PercentLevelInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const skipNextBlurCommitRef = useRef(false);
  const selectOnNextMouseUpRef = useRef(false);

  const modified = isModified ?? value !== defaultValue;
  const displayValue = draft ?? String(value);

  const commitDraft = (raw: string) => {
    const parsed = parseAndClampPercent(raw, min, max);
    setDraft(null);
    if (parsed !== null && parsed.value !== value) {
      onCommit(parsed.value);
    }
  };

  const handleFocus = (event: React.FocusEvent<HTMLInputElement>) => {
    skipNextBlurCommitRef.current = false;
    selectOnNextMouseUpRef.current = true;
    event.currentTarget.select();
  };

  const handleMouseUp = (event: ReactMouseEvent<HTMLInputElement>) => {
    if (!selectOnNextMouseUpRef.current) return;
    selectOnNextMouseUpRef.current = false;
    event.preventDefault();
    event.currentTarget.select();
  };

  const handleBlur = () => {
    selectOnNextMouseUpRef.current = false;
    if (skipNextBlurCommitRef.current) {
      skipNextBlurCommitRef.current = false;
      setDraft(null);
      return;
    }
    if (draft !== null) {
      commitDraft(draft);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      skipNextBlurCommitRef.current = true;
      if (draft !== null) {
        commitDraft(draft);
      }
      event.currentTarget.blur();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      skipNextBlurCommitRef.current = true;
      setDraft(null);
      event.currentTarget.blur();
      return;
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const base = parseAndClampPercent(draft ?? String(value), min, max)?.value ?? value;
      const step = event.shiftKey ? 5 : 1;
      const delta = event.key === 'ArrowUp' ? step : -step;
      const next = Math.max(min, Math.min(max, base + delta));
      setDraft(String(next));
      if (next !== value) onCommit(next);
    }
  };

  return (
    <span className={styles.root}>
      <span
        className={`${styles.inputWrap} ${modified ? styles.inputWrapModified : ''} ${
          isMuted ? styles.inputWrapMuted : ''
        }`}
        data-modified={modified ? 'true' : 'false'}
      >
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="done"
          disabled={disabled}
          aria-label={ariaLabel}
          title={title ?? `${min}–${max}%`}
          className={`${styles.input} mono-tabular`}
          value={displayValue}
          onFocus={handleFocus}
          onMouseUp={handleMouseUp}
          onBlur={handleBlur}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
        />
        <span className={styles.unit} aria-hidden="true">
          %
        </span>
      </span>

      {onReset && resetAriaLabel && (
        <LevelResetButton
          disabled={disabled || !modified}
          ariaLabel={resetAriaLabel}
          title={resetTitle ?? resetAriaLabel}
          onReset={onReset}
        />
      )}
    </span>
  );
}
