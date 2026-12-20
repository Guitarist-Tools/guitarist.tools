import { useEffect, useState, type RefObject } from 'react';
import styles from './AppShell.module.css';

const HOVER_DELAY_MS = 200;

interface Tooltip {
  label: string;
  shortcut?: string;
  top: number;
}

/** One label outside the scrolling nav so even the last icon can show its full name. */
export function SidebarTooltip({ sidebarRef }: { sidebarRef: RefObject<HTMLElement | null> }) {
  const [tip, setTip] = useState<Tooltip | null>(null);

  useEffect(() => {
    const sidebar = sidebarRef.current;
    if (!sidebar) return;
    let anchor: HTMLElement | null = null;
    let timer: number | undefined;

    const hide = () => {
      window.clearTimeout(timer);
      timer = undefined;
      anchor = null;
      setTip(null);
    };

    const show = () => {
      timer = undefined;
      const label = anchor?.getAttribute('aria-label');
      if (!anchor || !label) return;
      const rect = anchor.getBoundingClientRect();
      const center = rect.top + rect.height / 2;
      const nav = anchor.closest('nav')?.getBoundingClientRect();
      if (nav && (center < nav.top || center > nav.bottom)) {
        setTip(null);
        return;
      }
      setTip({
        label,
        shortcut: anchor.querySelector('kbd')?.textContent,
        top: center - sidebar.getBoundingClientRect().top,
      });
    };

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || !(event.target instanceof Element)) return;
      if (event.target.closest('[role="tooltip"]')) return;
      const control = event.target.closest<HTMLElement>('a[aria-label], button[aria-label]');
      if (control === anchor) return;
      hide();
      if (!control) return;
      anchor = control;
      timer = window.setTimeout(show, HOVER_DELAY_MS);
    };

    const onFocus = (event: FocusEvent) => {
      if (!(event.target instanceof HTMLElement) || !event.target.matches(':focus-visible')) return;
      hide();
      anchor = event.target;
      show();
    };

    const controller = new AbortController();
    const { signal } = controller;
    sidebar.addEventListener('pointerover', onPointerOver, { signal });
    sidebar.addEventListener('pointerleave', hide, { signal });
    sidebar.addEventListener('focusin', onFocus, { signal });
    sidebar.addEventListener('focusout', hide, { signal });
    sidebar.addEventListener('click', hide, { signal });
    sidebar.addEventListener('scroll', () => {
      if (anchor?.matches(':focus-visible')) show();
      else hide();
    }, { capture: true, signal });
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hide();
    }, { signal });
    window.addEventListener('resize', hide, { signal });
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [sidebarRef]);

  return tip && (
    <span role="tooltip" className={styles.sidebarTooltip} style={{ insetBlockStart: tip.top }}>
      {tip.label}
      {tip.shortcut && <kbd className={styles.quickJumpKbd} aria-hidden="true">{tip.shortcut}</kbd>}
    </span>
  );
}
