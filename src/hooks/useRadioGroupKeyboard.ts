import { useCallback, type KeyboardEvent } from 'react';

const RADIO_NAV_KEYS = new Set(['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End']);

/**
 * Returns the roving `tabIndex` for an item inside a WAI-ARIA `role="radiogroup"`.
 * Keeps the entire radiogroup as a single Tab stop while allowing arrow-key traversal.
 */
export function getRadioTabIndex(
  isChecked: boolean,
  index: number,
  hasChecked: boolean,
): 0 | -1 {
  if (isChecked) return 0;
  return !hasChecked && index === 0 ? 0 : -1;
}

/**
 * Computes the next wrapped index inside a radiogroup for arrow/Home/End keys,
 * or `null` if the key is unrelated.
 */
export function resolveRadioGroupNextIndex(
  key: string,
  currentIndex: number,
  total: number,
): number | null {
  if (total <= 0 || currentIndex < 0 || !RADIO_NAV_KEYS.has(key)) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;
  const delta = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
  return (currentIndex + delta + total) % total;
}

/**
 * Handles WAI-ARIA radiogroup arrow-key, Home, and End navigation across enabled
 * `[role="radio"]` elements inside `event.currentTarget`.
 */
export function handleRadioGroupKeyDown(event: KeyboardEvent<HTMLElement>): void {
  if (!RADIO_NAV_KEYS.has(event.key)) return;
  const target = event.target as HTMLElement | null;
  const activeRadio = target?.closest<HTMLElement>('[role="radio"]');
  if (!activeRadio || !event.currentTarget.contains(activeRadio)) return;

  const radios = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]'),
  ).filter((el) => !el.hasAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true');

  const currentIdx = radios.indexOf(activeRadio);
  const nextIdx = resolveRadioGroupNextIndex(event.key, currentIdx, radios.length);
  if (nextIdx === null) return;

  const nextRadio = radios[nextIdx];
  if (!nextRadio) return;

  event.preventDefault();
  nextRadio.focus({ preventScroll: true });
  nextRadio.click();
}

/**
 * Hook returning roving `tabIndex` resolver and `onKeyDown` handler for `role="radiogroup"`.
 */
export function useRadioGroupKeyboard() {
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    handleRadioGroupKeyDown(event);
  }, []);

  return {
    onKeyDown,
    getTabIndex: getRadioTabIndex,
  };
}
