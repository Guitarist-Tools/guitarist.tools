import { useEffect, useState, type RefObject } from 'react';

interface UsePopoverDisclosureOptions {
  readonly popoverRef: RefObject<HTMLDivElement | null>;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly kind?: 'dialog' | 'menu';
}

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

function getEnabledMenuItems(container: HTMLElement): HTMLElement[] {
  const roleItems = Array.from(
    container.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ).filter((el) => !el.hasAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true');
  if (roleItems.length > 0) return roleItems;
  return Array.from(container.querySelectorAll<HTMLElement>('button:not(:disabled)'));
}

function shouldRestoreTriggerFocus(popover: HTMLElement): boolean {
  if (typeof document === 'undefined') return false;
  if (document.querySelector('dialog[open]')) return false;
  const active = document.activeElement;
  return !active || active === document.body || popover.contains(active);
}

/**
 * Synchronizes native `[popover="auto"]` open state (`aria-expanded`), moves focus inside on
 * open, wires arrow-key navigation for menu popovers, and restores trigger focus on close.
 */
export function usePopoverDisclosure({
  popoverRef,
  triggerRef,
  kind = 'dialog',
}: UsePopoverDisclosureOptions): boolean {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const pop = popoverRef.current;
    if (!pop) return;

    const onToggle = (ev: Event) => {
      const toggleEv = ev as ToggleEvent;
      const open = toggleEv.newState === 'open';
      setIsOpen(open);

      if (open) {
        const trigger = triggerRef.current;
        if (kind === 'menu') {
          getEnabledMenuItems(pop)[0]?.focus({ preventScroll: true });
          return;
        }
        const keyboardActivated = Boolean(trigger?.matches(':focus-visible'));
        if (keyboardActivated) {
          pop.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus({ preventScroll: true });
        } else {
          // Focus container without `:focus-visible` ring on pointer clicks so Escape closes cleanly.
          if (!pop.hasAttribute('tabindex')) pop.tabIndex = -1;
          pop.focus({ preventScroll: true });
        }
        return;
      }

      queueMicrotask(() => {
        const trigger = triggerRef.current;
        if (trigger?.isConnected && shouldRestoreTriggerFocus(pop)) {
          trigger.focus({ preventScroll: true });
        }
      });
    };

    pop.addEventListener('toggle', onToggle);
    return () => pop.removeEventListener('toggle', onToggle);
  }, [kind, popoverRef, triggerRef]);

  useEffect(() => {
    if (kind !== 'menu') return;
    const pop = popoverRef.current;
    if (!pop) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const items = getEnabledMenuItems(pop);
      if (items.length === 0) return;

      const current = items.indexOf(document.activeElement as HTMLElement);
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : current < 0
              ? 0
              : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;

      event.preventDefault();
      items[next]?.focus({ preventScroll: true });
    };

    pop.addEventListener('keydown', onKeyDown);
    return () => pop.removeEventListener('keydown', onKeyDown);
  }, [kind, popoverRef]);

  return isOpen;
}
