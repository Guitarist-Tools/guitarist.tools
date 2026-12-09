import { useRef, type KeyboardEvent } from 'react';
import styles from './FretboardExplorer.module.css';

export interface RadioOption<T extends string | number> {
  readonly value: T;
  readonly label: string;
}

interface ExplorerRadioGroupProps<T extends string | number> {
  readonly ariaLabel: string;
  readonly options: readonly RadioOption<T>[];
  readonly value: T;
  readonly onChange: (next: T) => void;
}

/**
 * Compact horizontal radio group with roving tabIndex and WCAG APG arrow/Home/End navigation.
 */
export function ExplorerRadioGroup<T extends string | number>({
  ariaLabel,
  options,
  value,
  onChange,
}: ExplorerRadioGroupProps<T>) {
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIdx = Math.max(
    0,
    options.findIndex((opt) => opt.value === value),
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const count = options.length;
    if (count === 0) return;
    let nextIdx: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIdx = (idx + 1) % count;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIdx = (idx - 1 + count) % count;
    } else if (event.key === 'Home') {
      nextIdx = 0;
    } else if (event.key === 'End') {
      nextIdx = count - 1;
    }
    if (nextIdx === null) return;
    event.preventDefault();
    const target = options[nextIdx];
    if (!target) return;
    onChange(target.value);
    btnRefs.current[nextIdx]?.focus();
  };

  return (
    <div className={styles.shapeBar} role="radiogroup" aria-label={ariaLabel}>
      {options.map((opt, idx) => {
        const checked = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={idx === activeIdx ? 0 : -1}
            className={`${styles.shapeBtn} ${checked ? styles.shapeActive : ''}`}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
