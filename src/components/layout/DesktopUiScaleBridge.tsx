import { useDesktopUiScaleShortcuts } from '../../hooks/useDesktopUiScaleShortcuts';
import { UiScaleHud } from './UiScaleHud';

/**
 * Lazy-loaded desktop-only UI scaling runtime: registers global zoom shortcuts,
 * scrollwheel zooming, startup preference hydration, and renders the transient zoom HUD.
 */
export default function DesktopUiScaleBridge() {
  useDesktopUiScaleShortcuts();
  return <UiScaleHud />;
}
