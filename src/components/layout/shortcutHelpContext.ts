import { createContext, useContext, useEffect, useEffectEvent } from 'react';

export type ShortcutScope =
  | 'editor' | 'metronome' | 'player' | 'callResponse' | 'mixer'
  | 'song' | 'study' | 'drill' | 'transcription';

export interface ScreenShortcuts {
  scope: ShortcutScope;
  togglePlayback?: () => void;
}

export const ShortcutHelpContext = createContext<{
  open: () => void;
  register: (shortcuts: ScreenShortcuts) => () => void;
  hasScope: (scope: ShortcutScope) => boolean;
} | null>(null);

export function useOpenShortcutHelp() {
  const context = useContext(ShortcutHelpContext);
  if (!context) throw new Error('Shortcut help requires ShortcutHelpProvider.');
  return context.open;
}

const NO_ACTIVE_SCOPE = () => false;

export function useHasShortcutScope() {
  return useContext(ShortcutHelpContext)?.hasScope ?? NO_ACTIVE_SCOPE;
}

/** Register help and the optional page playback action for the same lifetime. */
export function useScreenShortcuts(scope: ShortcutScope, togglePlayback?: () => void, enabled = true) {
  const context = useContext(ShortcutHelpContext);
  const toggle = useEffectEvent(() => togglePlayback?.());
  const hasPlayback = !!togglePlayback;
  useEffect(() => {
    if (enabled) return context?.register({ scope, togglePlayback: hasPlayback ? () => toggle() : undefined });
  }, [context, enabled, hasPlayback, scope]);
}
