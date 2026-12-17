import { useLayoutEffect, useRef, type ReactNode } from 'react';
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

interface Props {
  target: BeatGridTarget;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** A small editor local to the waveform. Native light dismissal keeps the parent dialog open. */
export function BeatGridPopover({ target, title, onClose, children }: Props) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = ref.current!;
    const place = () => {
      const bounds = getFloatingViewportBounds();
      const { width, height } = panel.getBoundingClientRect();
      const left = target.x + width > bounds.right ? target.x - width : target.x;
      const top = target.y + height > bounds.bottom ? target.y - height : target.y;
      panel.style.left = Math.max(bounds.left, Math.min(bounds.right - width, left)) + 'px';
      panel.style.top = Math.max(bounds.top, Math.min(bounds.bottom - height, top)) + 'px';
    };
    if (!panel.matches(':popover-open')) panel.showPopover();
    place();
    panel.focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('resize', place);
      observer.disconnect();
    };
  }, [target]);
  useViewportClearanceMaxHeight({ active: true, scrollContainerRef: ref, dependencyKey: String(target.y) });
  return (
    <div ref={ref} className={styles.popover} popover="auto" role="dialog" aria-label={title} tabIndex={-1}
      onToggle={e => { if (!e.currentTarget.matches(':popover-open')) onClose(); }}
      onBlur={e => {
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
          onClick={onClose} />
      </div>
      {children}
    </div>
  );
}
