import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { showAppToast } from '../components/ui/AppToast';
import { Button, ModalDialog } from '../components/ui/Primitives';
import { useI18n } from '../i18n/useI18n';
import { resolvePopStateDecision } from './navigationGuardUtils';

export interface UnsavedNavigationGuard {
  readonly isDirty: boolean;
  readonly title: string;
  readonly message: string;
  readonly keepLabel?: string;
  readonly discardLabel?: string;
  readonly saveLabel?: string;
  readonly hideDiscard?: boolean;
  readonly onSave?: (() => boolean | void | Promise<boolean | void>) | null;
  readonly onDiscard: () => void;
}

interface NavigationGuardContextValue {
  readonly hasDirtyGuard: boolean;
  readonly setGuard: (guard: UnsavedNavigationGuard | null, ownerKey?: string) => void;
  readonly guardAction: (proceed: () => void) => void;
}

const DEFAULT_GUARD_OWNER = 'default';

function resolveTopGuard(
  guards: ReadonlyMap<string, UnsavedNavigationGuard>,
): UnsavedNavigationGuard | null {
  let top: UnsavedNavigationGuard | null = null;
  for (const entry of guards.values()) {
    top = entry;
  }
  return top;
}

const NavigationGuardContext = createContext<NavigationGuardContextValue>({
  hasDirtyGuard: false,
  setGuard: () => {},
  guardAction: (proceed) => proceed(),
});

function isTauriDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function resolveRouteFromWindowLocation(): string {
  const rawHash = window.location.hash;
  if (rawHash.startsWith('#')) {
    const inside = rawHash.slice(1);
    return inside.startsWith('/') ? inside : `/${inside}`;
  }
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

type PopStateInterceptor = (event: PopStateEvent) => void;
let activePopStateInterceptor: PopStateInterceptor | null = null;
let popStateListenerRegistered = false;

function dispatchPopStateInterceptor(event: PopStateEvent): void {
  activePopStateInterceptor?.(event);
}

function ensurePopStateInterceptorRegistered(): void {
  if (popStateListenerRegistered || typeof window === 'undefined') return;
  popStateListenerRegistered = true;
  // Register before HashRouter mounts so our guard executes ahead of React Router's AT_TARGET listener.
  window.addEventListener('popstate', dispatchPopStateInterceptor, { capture: true });
}

ensurePopStateInterceptorRegistered();

/**
 * Coordinates unsaved-changes confirmation across in-app navigation, browser Back/Forward
 * (`popstate`), browser unload, and Tauri desktop window close requests.
 */
export function NavigationGuardProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const [guard, setGuardState] = useState<UnsavedNavigationGuard | null>(null);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  const guardsMapRef = useRef<Map<string, UnsavedNavigationGuard>>(new Map());
  const guardRef = useRef<UnsavedNavigationGuard | null>(null);
  const pendingActionRef = useRef<(() => void) | null>(null);
  const bypassCloseRef = useRef(false);
  const suppressPopCountRef = useRef(0);
  const allowPopCountRef = useRef(0);
  const currentLocRef = useRef<{ href: string; state: unknown }>({
    href: typeof window !== 'undefined' ? window.location.href : '',
    state: typeof window !== 'undefined' ? window.history.state : null,
  });

  useEffect(() => {
    guardRef.current = guard;
  }, [guard]);

  const updatePendingAction = useCallback((next: (() => void) | null) => {
    pendingActionRef.current = next;
    setPendingAction(() => next);
  }, []);

  useLayoutEffect(() => {
    currentLocRef.current = {
      href: window.location.href,
      state: window.history.state,
    };
  }, [location]);

  const setGuard = useCallback(
    (next: UnsavedNavigationGuard | null, ownerKey = DEFAULT_GUARD_OWNER) => {
      const nextMap = new Map(guardsMapRef.current);
      if (next) {
        nextMap.set(ownerKey, next);
      } else {
        nextMap.delete(ownerKey);
      }
      guardsMapRef.current = nextMap;
      const active = resolveTopGuard(nextMap);
      guardRef.current = active;
      setGuardState(active);
    },
    [],
  );

  const guardAction = useCallback((proceed: () => void) => {
    const active = guardRef.current;
    if (!active?.isDirty) {
      proceed();
      return;
    }
    updatePendingAction(proceed);
  }, [updatePendingAction]);

  const isDirty = Boolean(guard?.isDirty);

  // Browser reload / tab close protection
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  // Register browser Back/Forward interceptor ahead of HashRouter's popstate listener
  useLayoutEffect(() => {
    ensurePopStateInterceptorRegistered();
    const onPopState = (event: PopStateEvent) => {
      if (suppressPopCountRef.current > 0) {
        suppressPopCountRef.current -= 1;
        event.stopImmediatePropagation();
        return;
      }
      if (allowPopCountRef.current > 0) {
        allowPopCountRef.current -= 1;
        return;
      }

      const saved = currentLocRef.current;
      const decision = resolvePopStateDecision({
        isDirty: Boolean(guardRef.current?.isDirty),
        eventState: event.state,
        savedHref: saved.href,
        savedState: saved.state,
        targetRoute: resolveRouteFromWindowLocation(),
      });
      if (decision.kind === 'ignore') return;

      event.stopImmediatePropagation();

      if (decision.kind === 'intercept-fallback') {
        window.history.pushState(decision.restoredState, '', decision.restoredHref);
        currentLocRef.current = { href: decision.restoredHref, state: decision.restoredState };
        if (!pendingActionRef.current) {
          updatePendingAction(() => {
            navigate(decision.targetRoute, { replace: true, state: decision.targetState });
          });
        }
        return;
      }

      suppressPopCountRef.current += 1;
      window.history.go(-decision.delta);
      if (!pendingActionRef.current) {
        updatePendingAction(() => {
          allowPopCountRef.current += 1;
          window.history.go(decision.delta);
        });
      }
    };

    activePopStateInterceptor = onPopState;
    return () => {
      if (activePopStateInterceptor === onPopState) {
        activePopStateInterceptor = null;
      }
    };
  }, [navigate, updatePendingAction]);

  // Tauri desktop app window close protection
  useEffect(() => {
    if (!isDirty || !isTauriDesktopRuntime()) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;

    void (async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const appWindow = getCurrentWindow();
        const detach = await appWindow.onCloseRequested((event) => {
          if (bypassCloseRef.current || !guardRef.current?.isDirty) return;
          event.preventDefault();
          updatePendingAction(() => {
            bypassCloseRef.current = true;
            void appWindow.close();
          });
        });
        if (cancelled) void Promise.resolve(detach()).catch(() => {});
        else unlisten = detach;
      } catch {
        // Ignore when window close permission is unavailable
      }
    })();

    return () => {
      cancelled = true;
      if (unlisten) {
        void Promise.resolve(unlisten()).catch(() => {});
      }
    };
  }, [isDirty, updatePendingAction]);

  const handleKeepEditing = useCallback(() => {
    updatePendingAction(null);
  }, [updatePendingAction]);

  const handleSaveAndProceed = useCallback(async () => {
    const action = pendingActionRef.current;
    updatePendingAction(null);
    if (guardRef.current?.onSave) {
      try {
        const saved = await guardRef.current.onSave();
        if (saved === false) return;
      } catch (err) {
        showAppToast({
          tone: 'danger',
          message: err instanceof Error && err.message.trim() ? err.message : t('guard.saveFailed'),
        });
        return;
      }
    }
    action?.();
  }, [t, updatePendingAction]);

  const handleDiscardAndProceed = useCallback(() => {
    const action = pendingActionRef.current;
    updatePendingAction(null);
    guardRef.current?.onDiscard();
    action?.();
  }, [updatePendingAction]);

  const value = useMemo<NavigationGuardContextValue>(
    () => ({ hasDirtyGuard: isDirty, setGuard, guardAction }),
    [guardAction, isDirty, setGuard],
  );

  return (
    <NavigationGuardContext.Provider value={value}>
      {children}

      <ModalDialog
        open={pendingAction !== null && guard !== null}
        title={guard?.title ?? t('guard.title')}
        onClose={handleKeepEditing}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={handleKeepEditing}>
              {guard?.keepLabel ?? t('guard.keepEditing')}
            </Button>
            {!(guard?.hideDiscard && guard?.onSave) && (
              <Button variant="danger" onClick={handleDiscardAndProceed}>
                {guard?.discardLabel ?? t('guard.discardChanges')}
              </Button>
            )}
            {guard?.onSave && (
              <Button variant="primary" icon="save" onClick={handleSaveAndProceed}>
                {guard.saveLabel ?? t('guard.saveAndLeave')}
              </Button>
            )}
          </>
        }
      >
        <p style={{ margin: 0, fontSize: 'var(--text-sm)', lineHeight: 1.55, color: 'var(--text-secondary)' }}>
          {guard?.message ?? t('guard.message')}
        </p>
      </ModalDialog>
    </NavigationGuardContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useNavigationGuard(): NavigationGuardContextValue {
  return useContext(NavigationGuardContext);
}
