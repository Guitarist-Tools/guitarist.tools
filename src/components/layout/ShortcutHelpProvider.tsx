import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { blocksAppShortcut, isPlaybackSpace } from '../../utils/keyboardShortcuts';
import { ShortcutHelpContext, type ScreenShortcuts, type ShortcutScope } from './shortcutHelpContext';

const ShortcutHelpDialog = lazy(() => import('./ShortcutHelpDialog'));

export function ShortcutHelpProvider({ children }: { children: ReactNode }) {
  const { key: locationKey } = useLocation();
  const registrations = useRef(new Set<ScreenShortcuts>());
  const [help, setHelp] = useState<{ locationKey: string; scopes: ShortcutScope[] } | null>(null);
  const [prevLocationKey, setPrevLocationKey] = useState(locationKey);
  if (prevLocationKey !== locationKey) {
    setPrevLocationKey(locationKey);
    if (help !== null) setHelp(null);
  }
  const activeHelp = help && help.locationKey === locationKey ? help : null;

  const syncOpenScopes = useCallback(() => {
    setHelp((prev) => {
      if (!prev || prev.locationKey !== locationKey) return prev;
      const next = [...new Set([...registrations.current].map((item) => item.scope))];
      if (next.length === prev.scopes.length && next.every((scope, idx) => scope === prev.scopes[idx])) {
        return prev;
      }
      return { ...prev, scopes: next };
    });
  }, [locationKey]);

  const register = useCallback((shortcuts: ScreenShortcuts) => {
    registrations.current.add(shortcuts);
    syncOpenScopes();
    return () => {
      registrations.current.delete(shortcuts);
      syncOpenScopes();
    };
  }, [syncOpenScopes]);
  const open = useCallback(() => {
    const scopes = new Set([...registrations.current].map(item => item.scope));
    setHelp({ locationKey, scopes: [...scopes] });
  }, [locationKey]);
  const hasScope = useCallback(
    (scope: ShortcutScope) => {
      for (const item of registrations.current) {
        if (item.scope === scope) return true;
      }
      return false;
    },
    [],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isPlaybackSpace(event)) {
        for (const { togglePlayback } of registrations.current) {
          if (!togglePlayback) continue;
          // Consume repeats too, so holding Space doesn't scroll the page.
          event.preventDefault();
          if (!event.repeat) togglePlayback();
          return;
        }
      }
      if (event.key !== '?' || event.metaKey || event.ctrlKey || event.altKey || event.repeat ||
          blocksAppShortcut(event)) return;
      event.preventDefault();
      open();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const context = useMemo(() => ({ open, register, hasScope }), [open, register, hasScope]);
  return (
    <ShortcutHelpContext.Provider value={context}>
      {children}
      {activeHelp && (
        <Suspense fallback={null}>
          <ShortcutHelpDialog scopes={activeHelp.scopes} onClose={() => setHelp(null)} />
        </Suspense>
      )}
    </ShortcutHelpContext.Provider>
  );
}
