import { Component, type ErrorInfo, type ReactNode } from 'react';
import { I18nContext, type I18nContextValue } from '../../i18n/useI18n';
import { en, type TranslationKey } from '../../i18n/locales/en';
import { Button, Card } from '../ui/Primitives';
import styles from './RouteErrorBoundary.module.css';

interface RouteErrorBoundaryProps {
  /** Current route path; navigating to another tab automatically clears the error state. */
  resetKey: string;
  /** Wraps the fallback in `<main>` when rendered outside `AppShell` (defaults to `true`). */
  includeMainLandmark?: boolean;
  children: ReactNode;
}

interface RouteErrorBoundaryState {
  error: Error | null;
}

/**
 * Isolates per-route rendering or chunk-load failures so a crash on one tab never
 * unmounts the sidebar shell or leaves the user staring at a blank screen.
 */
export class RouteErrorBoundary extends Component<RouteErrorBoundaryProps, RouteErrorBoundaryState> {
  static contextType = I18nContext;
  declare context: I18nContextValue | null;
  state: RouteErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): RouteErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[RouteErrorBoundary] Caught route error:', error, info.componentStack);
  }

  componentDidUpdate(prevProps: RouteErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private handleRetry = (): void => {
    this.setState({ error: null });
  };

  private handleReload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }

    const t = this.context?.t ?? ((key: TranslationKey) => en[key]);
    const useMain = this.props.includeMainLandmark !== false;
    const content = (
      <div className={styles.wrap} role="alert">
        <Card className={styles.card}>
          <div className={styles.iconRow}>
            <span className={`material-symbols-outlined ${styles.icon}`} aria-hidden="true">
              warning
            </span>
            <div>
              <h1 className={styles.title}>{t('ui.loadFailed')}</h1>
              <p className={styles.subtitle}>{t('ui.retryHelp')}</p>
            </div>
          </div>

          <pre className={`${styles.detail} mono-tabular`}>{this.state.error.message || t('ui.error')}</pre>

          <div className={styles.actions}>
            <Button variant="primary" icon="refresh" onClick={this.handleRetry}>
              {t('common.retry')}
            </Button>
            <Button variant="secondary" icon="restart_alt" onClick={this.handleReload}>
              {t('ui.reload')}
            </Button>
          </div>
        </Card>
      </div>
    );
    return useMain ? <main id="main-content">{content}</main> : content;
  }
}
