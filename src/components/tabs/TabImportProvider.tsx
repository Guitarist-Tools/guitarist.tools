import { Suspense, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { RouteErrorBoundary } from '../layout/RouteErrorBoundary';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { TabImportContext, type TabImportRequest, type TabImportSession } from './tabImportContext';

const TabImportHost = lazyWithRetry(() => import('./TabImportHost'), 'upload-tab-modal');

/** A single import outlives the page that launched it. Opening Import again restores it. */
export function TabImportProvider({ children }: { children: ReactNode }) {
  const { key } = useLocation();
  const [session, setSession] = useState<TabImportSession>();
  const actions = useMemo(() => ({
    open(request: TabImportRequest) {
      setSession(current => current?.kind === 'import'
        ? { ...current, hidden: false }
        : { kind: 'import', ...request, hidden: false, locationKey: key });
    },
    reset() { setSession(undefined); },
  }), [key]);

  return (
    <TabImportContext.Provider value={actions}>
      {session && (
        <RouteErrorBoundary resetKey={key} includeMainLandmark={false}>
          <Suspense fallback={null}>
            <TabImportHost session={session} setSession={setSession} />
          </Suspense>
        </RouteErrorBoundary>
      )}
      {children}
    </TabImportContext.Provider>
  );
}
