import { useId, useRef } from 'react';
import type { PedalSlotPosition } from '../../domain/pedalboard';
import { useContextMenuPopover } from '../../hooks/useContextMenuPopover';
import hw from './PedalHardware.module.css';

export type RigContextTarget =
  | {
      kind: 'pedal';
      pedalId: string;
      label: string;
      enabled: boolean;
      position: PedalSlotPosition;
      canMoveLeft: boolean;
      canMoveRight: boolean;
    }
  | { kind: 'nam-amp'; label: string; enabled: boolean }
  | { kind: 'cab-ir'; label: string; enabled: boolean };

export interface RigBlockContextMenuState {
  target: RigContextTarget;
  x: number;
  y: number;
  seq: number;
}

interface RigBlockContextMenuProps {
  menuState: RigBlockContextMenuState | null;
  onClose: () => void;
  onConfigure: (target: RigContextTarget) => void;
  onToggleBypass: (target: RigContextTarget) => void;
  onToggleSlot: (pedalId: string) => void;
  onMovePedal: (pedalId: string, dir: -1 | 1) => void;
  onRequestDeletePedal: (pedalId: string, label: string) => void;
}

/**
 * Native Popover API right-click contextual menu for Rig Builder blocks (pedals, amp head, cabinet).
 * All block deletion flows through this contextual menu + confirmation modal.
 */
export function RigBlockContextMenu({
  menuState,
  onClose,
  onConfigure,
  onToggleBypass,
  onToggleSlot,
  onMovePedal,
  onRequestDeletePedal,
}: RigBlockContextMenuProps) {
  const rawId = useId();
  const menuId = `rig-ctx-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const anchorIdent = `--${menuId}-anchor`;

  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const groupRef = useRef<HTMLDivElement | null>(null);

  useContextMenuPopover({
    popoverRef,
    groupRef,
    anchorRef,
    anchorIdent,
    menuState,
    onClose,
  });

  const target = menuState?.target ?? null;

  const runAction = (fn: () => void) => {
    const popover = popoverRef.current as (HTMLDivElement & { hidePopover: () => void }) | null;
    if (popover?.matches(':popover-open')) popover.hidePopover();
    fn();
  };

  return (
    <>
      <span ref={anchorRef} className={hw.rigMenuAnchor} aria-hidden="true" />
      <div
        ref={popoverRef}
        id={menuId}
        popover="auto"
        className={hw.rigContextMenuPopover}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div
          ref={groupRef}
          role="menu"
          className={hw.rigContextGroup}
          aria-label={target ? `Actions for ${target.label}` : 'Block actions'}
        >
          {target && (
            <>
              <div className={`${hw.rigContextHeader} mono-tabular`}>{target.label}</div>

              <button
                type="button"
                className={hw.rigContextItem}
                onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
                onClick={() => runAction(() => onConfigure(target))}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  tune
                </span>
                <span>Configure Block</span>
              </button>

              <button
                type="button"
                className={hw.rigContextItem}
                onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
                onClick={() => runAction(() => onToggleBypass(target))}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  power_settings_new
                </span>
                <span>{target.enabled ? 'Bypass Block' : 'Engage Block'}</span>
              </button>

              {target.kind === 'pedal' && (
                <>
                  <hr className={hw.rigContextSep} />

                  <button
                    type="button"
                    className={hw.rigContextItem}
                    onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
                    onClick={() => runAction(() => onToggleSlot(target.pedalId))}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      swap_horiz
                    </span>
                    <span>
                      {target.position === 'pre' ? 'Move to FX Loop (Post)' : 'Move to Front of Amp'}
                    </span>
                  </button>

                  <button
                    type="button"
                    className={hw.rigContextItem}
                    disabled={!target.canMoveLeft}
                    onPointerMove={(e) =>
                      !e.currentTarget.disabled && e.currentTarget.focus({ preventScroll: true })
                    }
                    onClick={() => runAction(() => onMovePedal(target.pedalId, -1))}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      arrow_back
                    </span>
                    <span>Move Earlier in Chain</span>
                  </button>

                  <button
                    type="button"
                    className={hw.rigContextItem}
                    disabled={!target.canMoveRight}
                    onPointerMove={(e) =>
                      !e.currentTarget.disabled && e.currentTarget.focus({ preventScroll: true })
                    }
                    onClick={() => runAction(() => onMovePedal(target.pedalId, 1))}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      arrow_forward
                    </span>
                    <span>Move Later in Chain</span>
                  </button>

                  <hr className={hw.rigContextSep} />

                  <button
                    type="button"
                    className={`${hw.rigContextItem} ${hw.rigContextDanger}`}
                    onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
                    onClick={() =>
                      runAction(() => onRequestDeletePedal(target.pedalId, target.label))
                    }
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      delete
                    </span>
                    <span>Delete Block</span>
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
