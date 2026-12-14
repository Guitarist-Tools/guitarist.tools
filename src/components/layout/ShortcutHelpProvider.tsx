import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { blocksAppShortcut } from '../../utils/keyboardShortcuts';
import { ShortcutHelpContext, type ShortcutScope } from './shortcutHelpContext';

const ShortcutHelpDialog = lazy(() => import('./ShortcutHelpDialog'));

export function ShortcutHelpProvider({ children }: { children: ReactNode }) {
  const { key: locationKey } = useLocation();
  const registrations = useRef(new Map<symbol, ShortcutScope>());
  const [help, setHelp] = useState<{ locationKey: string; scopes: ShortcutScope[] } | null>(null);
  const activeHelp = help && help.locationKey === locationKey ? help : null;

  const syncOpenScopes = useCallback(() => {
    setHelp((prev) => {
      if (!prev) return prev;
      const next = [...new Set(registrations.current.values())];
      if (next.length === prev.scopes.length && next.every((scope, idx) => scope === prev.scopes[idx])) {
        return prev;
      }
      return { ...prev, scopes: next };
    });
  }, []);

  const register = useCallback((scope: ShortcutScope) => {
    const id = Symbol(scope);
    registrations.current.set(id, scope);
    syncOpenScopes();
    return () => {
      registrations.current.delete(id);
      syncOpenScopes();
    };
  }, [syncOpenScopes]);
  const open = useCallback(() => {
    setHelp({ locationKey, scopes: [...new Set(registrations.current.values())] });
  }, [locationKey]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '?' || event.metaKey || event.ctrlKey || event.altKey || event.repeat ||
          blocksAppShortcut(event)) return;
      event.preventDefault();
      open();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const context = useMemo(() => ({ open, register }), [open, register]);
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
