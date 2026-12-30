export const DISMISSED_FEEDBACK_WARNING_KEY = 'gt_dismiss_live_feedback_warning';

const WARNING_STORAGE_KEYS = [DISMISSED_FEEDBACK_WARNING_KEY] as const;

const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((listener) => listener());
}

export function isLiveFeedbackWarningDismissed(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      window.localStorage?.getItem(DISMISSED_FEEDBACK_WARNING_KEY) === '1'
    );
  } catch {
    return false;
  }
}

export function setLiveFeedbackWarningDismissed(dismissed: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (dismissed) {
      window.localStorage.setItem(DISMISSED_FEEDBACK_WARNING_KEY, '1');
    } else {
      window.localStorage.removeItem(DISMISSED_FEEDBACK_WARNING_KEY);
    }
  } catch {
    // Non-critical storage failure.
  }
  emit();
}

export function hasDismissedWarnings(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return WARNING_STORAGE_KEYS.some((key) => window.localStorage.getItem(key) === '1');
  } catch {
    return false;
  }
}

export function resetAllDismissedWarnings(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      for (const key of WARNING_STORAGE_KEYS) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // Non-critical storage failure.
  }
  emit();
}

export function subscribeDismissedWarnings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
