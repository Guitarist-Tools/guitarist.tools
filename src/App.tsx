import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { PracticeProvider } from './state/store';
import { getRuntimeCapabilities } from './audio/runtimeCapabilities';
import { I18nProvider } from './i18n/I18nProvider';
import { useI18n } from './i18n/useI18n';
import { NavigationGuardProvider } from './state/navigationGuard';
import { AppShell } from './components/layout/AppShell';
import { ShortcutHelpProvider } from './components/layout/ShortcutHelpProvider';
import { RouteErrorBoundary } from './components/layout/RouteErrorBoundary';
import { SCALE_EXPLORER_NAV_TO } from './domain/toolsNav';
import { lazyWithRetry } from './utils/lazyWithRetry';

const DesktopMcpBridge = lazy(() =>
  import('./mcp/DesktopMcpBridge').then((mod) => ({ default: mod.DesktopMcpBridge })),
);

const TodayPage = lazyWithRetry(() => import('./pages/TodayPage'), 'today');
const ExercisesPage = lazyWithRetry(() => import('./pages/ExercisesPage'), 'exercises');
const SessionPage = lazyWithRetry(() => import('./pages/SessionPage'), 'session');
const WorkoutsPage = lazyWithRetry(() => import('./pages/WorkoutsPage'), 'workouts');
const StatisticsPage = lazyWithRetry(() => import('./pages/StatisticsPage'), 'statistics');
const TabBuilderPage = lazyWithRetry(() => import('./pages/TabBuilderPage'), 'tabs');
const RigBuilderPage = lazyWithRetry(() => import('./pages/RigBuilderPage'), 'rig-builder');
const TrackExtractionPage = lazyWithRetry(() => import('./pages/TrackExtractionPage'), 'track-extraction');
const JamPage = lazyWithRetry(() => import('./pages/JamPage'), 'jam');
const ToolsPage = lazyWithRetry(() => import('./pages/ToolsPage'), 'tools');
const ScaleExplorerPage = lazyWithRetry(() => import('./pages/ScaleExplorerPage'), 'scale-explorer');
const ChordsPage = lazyWithRetry(() => import('./pages/ChordsPage'), 'chords');
const SettingsPage = lazyWithRetry(() => import('./pages/SettingsPage'), 'settings');

function TabBuilderRedirect() {
  const location = useLocation();
  return <Navigate to={`/tabs${location.search}`} replace />;
}

function I18nSuspenseFallback() {
  const { t } = useI18n();
  return (
    <div aria-busy="true" style={{ padding: 'var(--space-6)' }}>
      {t('common.loading')}
    </div>
  );
}

export function App() {
  const location = useLocation();
  const { isDesktopApp, isMobileNativeApp } = getRuntimeCapabilities();

  return (
    <PracticeProvider>
      <I18nProvider>
        <NavigationGuardProvider>
          {isDesktopApp && !isMobileNativeApp && (
            <Suspense fallback={null}>
              <DesktopMcpBridge />
            </Suspense>
          )}
          <ShortcutHelpProvider>
            <AppShell>
              <RouteErrorBoundary resetKey={`${location.pathname}${location.search}`} includeMainLandmark={false}>
                <Suspense fallback={<I18nSuspenseFallback />}>
                  <Routes>
                    <Route path="/" element={<TodayPage />} />
                    <Route path="/today" element={<Navigate to="/" replace />} />
                    <Route path="/exercises" element={<ExercisesPage />} />
                    <Route path="/workouts" element={<WorkoutsPage />} />
                    <Route path="/tabs" element={<TabBuilderPage />} />
                    <Route path="/statistics" element={<StatisticsPage />} />
                    <Route path="/session/daily" element={<SessionPage />} />
                    <Route path="/session/song/:songId/:part" element={<SessionPage />} />
                    <Route path="/session/:workoutId" element={<SessionPage />} />
                    <Route path="/tab-builder" element={<TabBuilderRedirect />} />
                    <Route path="/rig-builder" element={<RigBuilderPage />} />
                    <Route path="/track-extraction" element={<TrackExtractionPage />} />
                    <Route path="/jam" element={<JamPage />} />
                    <Route path="/tools" element={<ToolsPage />} />
                    <Route path={SCALE_EXPLORER_NAV_TO} element={<ScaleExplorerPage />} />
                    <Route path="/chords" element={<ChordsPage />} />
                    <Route path="/settings" element={<SettingsPage />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
              </RouteErrorBoundary>
            </AppShell>
          </ShortcutHelpProvider>
        </NavigationGuardProvider>
      </I18nProvider>
    </PracticeProvider>
  );
}

export default App;
