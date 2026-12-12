import { useEffect, useRef } from 'react';
import {
  getUiScaleSnapshot,
  hydrateUiScale,
  isUiScaleSupported,
  resetUiScale,
  resolveUiZoomShortcut,
  zoomInUiScale,
  zoomOutUiScale,
} from '../state/uiScale';

const WHEEL_ZOOM_COOLDOWN_MS = 65;

/**
 * Registers global desktop-only interface scaling shortcuts (`Cmd/Ctrl + =/-/0`) and
 * optional `Ctrl/Cmd + Scrollwheel` zooming, and hydrates saved scale preferences on boot.
 */
export function useDesktopUiScaleShortcuts(): void {
  const lastWheelAtRef = useRef(0);

  useEffect(() => {
    if (!isUiScaleSupported()) return;
    void hydrateUiScale();

    const onKeyDown = (event: KeyboardEvent) => {
      const action = resolveUiZoomShortcut(event);
      if (!action) return;

      event.preventDefault();
      if (action === 'in') {
        zoomInUiScale({ showHud: true });
      } else if (action === 'out') {
        zoomOutUiScale({ showHud: true });
      } else {
        resetUiScale({ showHud: true });
      }
    };

    const onWheel = (event: WheelEvent) => {
      if (event.defaultPrevented || event.deltaY === 0) return;
      if (!event.ctrlKey && !event.metaKey) return;
      if (!getUiScaleSnapshot().wheelZoomEnabled) return;

      event.preventDefault();
      const now = performance.now();
      if (now - lastWheelAtRef.current < WHEEL_ZOOM_COOLDOWN_MS) return;
      lastWheelAtRef.current = now;

      if (event.deltaY < 0) {
        zoomInUiScale({ showHud: true });
      } else {
        zoomOutUiScale({ showHud: true });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onWheel);
    };
  }, []);
}
