import { createContext, useContext, useEffect } from 'react';

export type ShortcutScope = 'editor' | 'metronome' | 'player' | 'callResponse' | 'mixer';

export const ShortcutHelpContext = createContext<{
  open: () => void;
  register: (scope: ShortcutScope) => () => void;
} | null>(null);

export function useOpenShortcutHelp() {
  const context = useContext(ShortcutHelpContext);
  if (!context) throw new Error('Shortcut help requires ShortcutHelpProvider.');
  return context.open;
}

/** Advertise exactly the shortcuts enabled by a mounted panel. */
export function useScreenShortcuts(scope: ShortcutScope, enabled = true) {
  const context = useContext(ShortcutHelpContext);
  useEffect(() => {
    if (enabled) return context?.register(scope);
  }, [context, enabled, scope]);
}
