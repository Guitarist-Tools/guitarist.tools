import { memo, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { usePopoverDisclosure } from '../../hooks/usePopoverDisclosure';
import { useI18n } from '../../i18n/useI18n';
import type { LoopOption, PracticeNavigation as Navigation } from './usePracticeNavigation';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import { getFloatingViewportBounds } from '../tabBuilder/positionPopoverFallback';
import { Button } from '../ui/Primitives';
import styles from './SyncedTabPracticeControls.module.css';

type Row = Navigation['rows'][number];

interface PracticePopoverProps {
  label: string;
  icon: string;
  caption?: string;
  disabled: boolean;
  pressed?: boolean;
  className?: string;
  children: ReactNode;
}

function PracticePopover({ label, icon, caption, disabled, pressed, className, children }: PracticePopoverProps) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const open = usePopoverDisclosure({ triggerRef, popoverRef });
  useLayoutEffect(() => {
    const button = triggerRef.current;
    const panel = popoverRef.current;
    if (!open || !button || !panel) return;
    const position = () => {
      const bounds = getFloatingViewportBounds();
      const rect = button.getBoundingClientRect();
      if (!rect.width || rect.bottom < bounds.top || rect.top > bounds.bottom) {
        panel.hidePopover();
        return;
      }
      const below = bounds.bottom - rect.bottom - 6;
      const above = rect.top - bounds.top - 6;
      const up = below < 300 && above > below;
      panel.style.left = Math.max(bounds.left, Math.min(rect.left, bounds.right - panel.offsetWidth)) + 'px';
      panel.style.top = up ? 'auto' : rect.bottom + 6 + 'px';
      panel.style.bottom = up ? window.innerHeight - rect.top + 6 + 'px' : 'auto';
      panel.style.setProperty('--picker-room', Math.max(0, up ? above : below) + 'px');
    };
    position();
    if (button.matches(':focus-visible')) {
      panel.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled)')?.focus({ preventScroll: true });
    }
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [open]);
  useViewportClearanceMaxHeight({ active: open, scrollContainerRef: popoverRef });
  const close = () => {
    popoverRef.current?.hidePopover();
    triggerRef.current?.focus({ preventScroll: true });
  };
  return (
    <>
      <Button ref={triggerRef} className={className} size="sm" icon={icon} disabled={disabled}
        variant={pressed ? 'primary' : 'secondary'} popoverTarget={id} aria-haspopup="dialog"
        aria-expanded={open} aria-label={caption && !label.includes(caption) ? `${label} ${caption}` : label} title={label}>
        {caption && <span className={styles.caption}>{caption}</span>}
        <span className="material-symbols-outlined" aria-hidden="true">expand_more</span>
      </Button>
      <div id={id} ref={popoverRef} className={styles.popover} role="dialog" popover="auto"
        aria-label={label} onClick={event => {
          if (event.target instanceof Element && event.target.closest('[data-picker-action]')) close();
        }} onKeyDown={event => {
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault();
            close();
          }
        }}>
        {open && children}
      </div>
    </>
  );
}

function MarkerLoop({ row, nav }: { row: Row; nav: Navigation }) {
  const { t } = useI18n();
  const { loops, timeLabel } = row;
  const label = (loop: LoopOption) =>
    `${t('builder.loopSection')} · ${loop.name} · ${timeLabel}–${loop.time}`;
  const active = (loop: LoopOption) => nav.loopEnabled && nav.selected.includes(loop.id);
  if (loops.length === 1) {
    const loop = loops[0]!;
    return (
      <Button size="sm" icon="repeat" className={styles.loop} variant={active(loop) ? 'primary' : 'ghost'}
        disabled={nav.disabled} aria-pressed={active(loop)} title={label(loop)} aria-label={label(loop)}
        data-picker-action="" onClick={() => nav.onLoop(loop.id)} />
    );
  }
  return (
    <PracticePopover label={`${t('markers.saved')} · ${row.name} · ${timeLabel}`}
      icon="repeat" className={styles.loop} pressed={loops.some(active)} disabled={nav.disabled}>
      {loops.map(loop => (
        <Button key={loop.id} size="sm" icon="repeat" className={styles.choice}
          variant={active(loop) ? 'primary' : 'ghost'} aria-pressed={active(loop)}
          data-picker-action="" onClick={() => nav.onLoop(loop.id)}>
          <span>{loop.name}</span>
          <span className="mono-tabular">{timeLabel}–{loop.time}</span>
        </Button>
      ))}
    </PracticePopover>
  );
}

export const SyncedTabMarkerList = memo(function SyncedTabMarkerList({
  nav, picker,
}: { nav: Navigation; picker?: boolean }) {
  const { t } = useI18n();
  const list = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pane = list.current;
    const row = current.current;
    if (!pane || !row || picker || pane.contains(document.activeElement)) return;
    // Follow the playhead within the rail only. Never scroll the page or move keyboard focus.
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < pane.scrollTop) pane.scrollTop = top;
    else if (bottom > pane.scrollTop + pane.clientHeight) pane.scrollTop = bottom - pane.clientHeight;
  }, [nav.playingRow, picker]);
  return (
    <div ref={list} role="group" aria-label={t('markers.list')} data-practice-markers=""
      className={picker ? undefined : styles.rail}>
      {nav.rows.map(row => {
        const currentRow = row === nav.playingRow;
        const name = `${row.name} ${row.timeLabel}`;
        const hint = row.number <= 9 ? String(row.number) : undefined;
        const jump = t('markers.jump', { name });
        return (
          <div key={row.id} ref={currentRow ? current : undefined} className={styles.row}
            data-current={currentRow || undefined} data-color={row.color}>
            <button type="button" className={styles.jump} disabled={nav.disabled}
              aria-current={currentRow ? 'location' : undefined} aria-keyshortcuts={hint}
              title={hint ? `${jump} (${hint})` : jump} aria-label={jump}
              data-picker-action="" onClick={() => nav.onJump(row.id)}>
              <span className={styles.name}>{row.name}</span>{' '}
              <span className={`${styles.time} mono-tabular`}>{row.timeLabel}</span>
            </button>
            {row.loops.length > 0 && <MarkerLoop row={row} nav={nav} />}
          </div>
        );
      })}
    </div>
  );
});

interface PracticeControlsProps {
  nav: Navigation;
  playStop: ReactNode;
  loop: ReactNode;
  manualRange: boolean;
  speed: ReactNode;
  speedPct: number;
  ramp: ReactNode;
  volume: ReactNode;
  volumePct: number;
}

export function SyncedTabPracticeControls({
  nav, playStop, loop, manualRange, speed, speedPct, ramp, volume, volumePct,
}: PracticeControlsProps) {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setCompact(entry!.contentRect.width < 620));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const current = nav.playingRow;
  const caption = current ? `${current.name} · ${current.timeLabel}` : t('markers.list');
  const pickLoop = !nav.loopEnabled && !manualRange && current && current.loops.length > 0;
  return (
    <div ref={host} className={styles.toolbar} data-practice-controls="" role="group"
      aria-label={t('tabStrip.playerControlsAria')}>
      <div className={styles.transport}>
        {playStop}
        {nav.rows.length > 0 && (
          <PracticePopover className={styles.picker} label={`${t('tabStrip.jumpSectionAria')} · ${caption}`}
            icon="flag" caption={caption} disabled={nav.disabled}>
            <SyncedTabMarkerList nav={nav} picker />
          </PracticePopover>
        )}
        {pickLoop && <div className={styles.currentLoop}><MarkerLoop nav={nav} row={current} /></div>}
        <div className={pickLoop ? styles.wideLoop : styles.toggle}>{loop}</div>
      </div>
      <div className={styles.parameters}>
        {compact ? (
          <PracticePopover icon="speed" label={t('common.speed')} caption={`${speedPct}%`} disabled={nav.disabled}>
            {speed}
          </PracticePopover>
        ) : speed}
        {ramp}
        {compact ? (
          <PracticePopover icon={volumePct ? 'volume_up' : 'volume_off'} label={t('songs.songVol')}
            caption={`${volumePct}%`} disabled={nav.disabled}>
            {volume}
          </PracticePopover>
        ) : volume}
      </div>
    </div>
  );
}
