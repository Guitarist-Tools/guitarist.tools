import { Suspense } from 'react';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { TrackExtractionWebGate } from '../components/tracks/TrackExtractionWebGate';
import { useI18n } from '../i18n/useI18n';
import { lazyWithRetry } from '../utils/lazyWithRetry';

const MobileSongsStudio = lazyWithRetry(
  () =>
    import('../components/tracks/MobileSongsStudio').then((m) => ({
      default: m.MobileSongsStudio,
    })),
  'mobile-songs-studio',
);

const DesktopTrackExtractionStudio = lazyWithRetry(
  () =>
    import('../components/tracks/DesktopTrackExtractionStudio').then((m) => ({
      default: m.DesktopTrackExtractionStudio,
    })),
  'desktop-track-extraction-studio',
);

function SongsStudioSuspenseFallback() {
  const { t } = useI18n();
  return (
    <div role="status" aria-busy="true" style={{ padding: 'var(--space-6)' }}>
      {t('common.loading')}
    </div>
  );
}

export default function TrackExtractionPage() {
  const { isTrackExtractionAvailable, isMobileNativeApp } = getRuntimeCapabilities();
  if (isMobileNativeApp) {
    return (
      <Suspense fallback={<SongsStudioSuspenseFallback />}>
        <MobileSongsStudio />
      </Suspense>
    );
  }
  if (!isTrackExtractionAvailable) {
    return <TrackExtractionWebGate />;
  }
  return (
    <Suspense fallback={<SongsStudioSuspenseFallback />}>
      <DesktopTrackExtractionStudio />
    </Suspense>
  );
}
