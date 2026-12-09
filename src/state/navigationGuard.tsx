import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Button, ModalDialog } from '../components/ui/Primitives';

export interface UnsavedNavigationGuard {
  readonly isDirty: boolean;
  readonly title: string;
  readonly message: string;
  readonly onSave: () => void;
  readonly onDiscard: () => void;
}

interface NavigationGuardContextValue {
  readonly hasDirtyGuard: boolean;
  readonly setGuard: (guard: UnsavedNavigationGuard | null) => void;
  readonly guardAction: (proceed: () => void) => void;
}

const NavigationGuardContext = createContext<NavigationGuardContextValue>({
  hasDirtyGuard: false,
  setGuard: () => {},
  guardAction: (proceed) => proceed(),
});

function isTauriDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Coordinates unsaved-changes confirmation across in-app navigation, browser unload,
 * and Tauri desktop window close requests.
 */
export function NavigationGuardProvider({ children }: { children: ReactNode }) {
  const [guard, setGuardState] = useState<UnsavedNavigationGuard | null>(null);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  const guardRef = useRef<UnsavedNavigationGuard | null>(null);
  const bypassCloseRef = useRef(false);

  useEffect(() => {
    guardRef.current = guard;
  }, [guard]);

  const setGuard = useCallback((next: UnsavedNavigationGuard | null) => {
    setGuardState(next);
  }, []);

  const guardAction = useCallback((proceed: () => void) => {
    const active = guardRef.current;
    if (!active?.isDirty) {
      proceed();
      return;
    }
    setPendingAction(() => proceed);
  }, []);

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
          setPendingAction(() => () => {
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
  }, [isDirty]);

  const handleKeepEditing = useCallback(() => {
    setPendingAction(null);
  }, []);

  const handleSaveAndProceed = useCallback(() => {
    const action = pendingAction;
    setPendingAction(null);
    guardRef.current?.onSave();
    action?.();
  }, [pendingAction]);

  const handleDiscardAndProceed = useCallback(() => {
    const action = pendingAction;
    setPendingAction(null);
    guardRef.current?.onDiscard();
    action?.();
  }, [pendingAction]);

  const value = useMemo<NavigationGuardContextValue>(
    () => ({ hasDirtyGuard: isDirty, setGuard, guardAction }),
    [guardAction, isDirty, setGuard],
  );

  return (
    <NavigationGuardContext.Provider value={value}>
      {children}

      <ModalDialog
        open={pendingAction !== null && guard !== null}
        title={guard?.title ?? 'Unsaved changes'}
        onClose={handleKeepEditing}
        footer={
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)', justifyContent: 'flex-end' }}>
            <Button variant="ghost" size="sm" onClick={handleKeepEditing}>
              Keep Editing
            </Button>
            <Button variant="danger" size="sm" onClick={handleDiscardAndProceed}>
              Discard Changes
            </Button>
            <Button variant="primary" size="sm" icon="save" onClick={handleSaveAndProceed}>
              Save &amp; Leave
            </Button>
          </div>
        }
      >
        <p style={{ margin: 0, fontSize: 'var(--text-sm)', lineHeight: 1.55, color: 'var(--text-secondary)' }}>
          {guard?.message ?? 'You have unsaved changes. Do you want to save before leaving?'}
        </p>
      </ModalDialog>
    </NavigationGuardContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useNavigationGuard(): NavigationGuardContextValue {
  return useContext(NavigationGuardContext);
}
