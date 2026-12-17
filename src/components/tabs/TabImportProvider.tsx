import { Component, Suspense, useCallback, useMemo, useState, type ErrorInfo, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { en, type TranslationKey } from '../../i18n/locales/en';
import { I18nContext, useI18n, type I18nContextValue } from '../../i18n/useI18n';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { TabImportContext, type TabImportRequest, type TabImportSession } from './tabImportContext';
import styles from './TabImportProvider.module.css';

const TabImportHost = lazyWithRetry(() => import('./TabImportHost'), 'upload-tab-modal');

interface TabImportErrorBoundaryProps {
  resetKey: string;
  onReset: () => void;
  children: ReactNode;
}

interface TabImportErrorBoundaryState {
  error: Error | null;
}

/** Lightweight inline boundary for tab import chunk/render errors without adding an extra heading or landmark. */
class TabImportErrorBoundary extends Component<TabImportErrorBoundaryProps, TabImportErrorBoundaryState> {
  static contextType = I18nContext;
  declare context: I18nContextValue | null;
  state: TabImportErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): TabImportErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[TabImportErrorBoundary] Tab import failed:', error, info.componentStack);
  }

  componentDidUpdate(prevProps: TabImportErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private handleReset = (): void => {
    this.setState({ error: null });
    this.props.onReset();
  };

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    const t = this.context?.t ?? ((key: TranslationKey) => en[key]);
    return (
      <div role="alert" className={styles.errorBanner} data-tab-import="attention">
        <span className={styles.errorMessage}>
          <span aria-hidden="true" className={`material-symbols-outlined ${styles.errorIcon}`}>
            error
          </span>
          <span>{t('ui.loadFailed')}</span>
        </span>
        <div className={styles.errorActions}>
          <button type="button" className={styles.errorAction} onClick={this.handleReset}>
            {t('common.retry')}
          </button>
          <button
            type="button"
            className={styles.errorAction}
            aria-label={t('common.dismiss')}
            onClick={this.handleReset}
          >
            <span className="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
        </div>
      </div>
    );
  }
}

export interface TabImportProviderProps {
  children: ReactNode;
  hideBanner?: boolean;
}

/** A single import outlives the page that launched it. Opening Import again restores it. */
export function TabImportProvider({ children, hideBanner = false }: TabImportProviderProps) {
  const { t } = useI18n();
  const { key } = useLocation();
  const [session, setSession] = useState<TabImportSession>();
  const [importAnnouncement, setImportAnnouncement] = useState('');

  const reset = useCallback(() => {
    setSession(undefined);
    setImportAnnouncement('');
  }, []);

  const actions = useMemo(() => ({
    open(request: TabImportRequest) {
      setSession(current => {
        if (current?.kind === 'import') {
          if (current.running) {
            return { ...current, hidden: false };
          }
          return {
            ...current,
            defaultFolderId: request.defaultFolderId,
            onImported: request.onImported,
            locationKey: key,
            hidden: false,
          };
        }
        return { kind: 'import', ...request, hidden: false, running: false, locationKey: key };
      });
    },
    reset,
  }), [key, reset]);

  const liveAnnouncement =
    session?.kind === 'saved'
      ? [t('tabs.importActivity'), session.name, t('tabs.importSaved')].filter(Boolean).join(' · ')
      : session?.kind === 'import' && session.hidden
        ? importAnnouncement
        : '';

  return (
    <TabImportContext.Provider value={actions}>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>
      {session && (
        <TabImportErrorBoundary resetKey={key} onReset={reset}>
          <Suspense fallback={null}>
            <TabImportHost
              session={session}
              setSession={setSession}
              hideBanner={hideBanner}
              onAnnounce={setImportAnnouncement}
            />
          </Suspense>
        </TabImportErrorBoundary>
      )}
      {children}
    </TabImportContext.Provider>
  );
}
