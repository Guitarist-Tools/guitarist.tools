import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import { getFloatingViewportBounds } from '../tabBuilder/positionPopoverFallback';
import { Button } from '../ui/Primitives';
import styles from './BeatGridEditor.module.css';

export interface BeatGridTarget {
  x: number;
  y: number;
  index: number | null;
  time: number;
}

type Props = { title: string; children: ReactNode } & (
  | { target: BeatGridTarget; onClose: () => void }
  | { id: string; trigger: RefObject<HTMLButtonElement | null> }
);

/** Open at a waveform position or let a native popover button toggle the panel. */
export function BeatGridPopover(props: Props) {
  const { title, children } = props;
  const target = 'target' in props ? props.target : null;
  const trigger = 'trigger' in props ? props.trigger : null;
  const [open, setOpen] = useState(!!target);
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const panel = ref.current!;
    const place = () => {
      const bounds = getFloatingViewportBounds();
      const { width, height } = panel.getBoundingClientRect();
      const anchor = trigger?.current?.getBoundingClientRect();
      const x = target?.x ?? anchor?.left ?? bounds.left;
      const y = target?.y ?? anchor?.bottom ?? bounds.top;
      const left = x + width > bounds.right ? x - width : x;
      const top = y + height > bounds.bottom ? y - height : y;
      panel.style.left = Math.max(bounds.left, Math.min(bounds.right - width, left)) + 'px';
      panel.style.top = Math.max(bounds.top, Math.min(bounds.bottom - height, top)) + 'px';
    };
    if (target && !panel.matches(':popover-open')) panel.showPopover();
    place();
    panel.focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('resize', place);
      observer.disconnect();
    };
  }, [open, target, trigger]);
  useViewportClearanceMaxHeight({ active: open, scrollContainerRef: ref, dependencyKey: String(target?.y) });
  return (
    <div id={'id' in props ? props.id : undefined} ref={ref} className={styles.popover}
      popover="auto" role="dialog" aria-label={title} tabIndex={-1}
      onToggle={e => {
        const visible = e.currentTarget.matches(':popover-open');
        if ('trigger' in props) setOpen(visible);
        else if (!visible) props.onClose();
      }}
      onBlur={e => {
        // WebKit moves focus to the dialog before a second click on the help button.
        // Let the native popover trigger finish that click before dismissing.
        if (trigger && (e.relatedTarget === trigger.current || e.relatedTarget instanceof HTMLDialogElement)) return;
        if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) {
          e.currentTarget.hidePopover();
        }
      }}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          e.currentTarget.hidePopover();
        }
      }}>
      <div className={styles.row}>
        <strong>{title}</strong>
        <Button className={styles.end} size="sm" variant="ghost" icon="close" aria-label={t('common.close')}
          onClick={() => ref.current?.hidePopover()} />
      </div>
      {children}
    </div>
  );
}
