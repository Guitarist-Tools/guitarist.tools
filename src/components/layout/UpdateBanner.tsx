import { lazy, Suspense } from 'react';
import { useAppUpdates } from '../../state/useAppUpdates';

const UpdateBannerContent = lazy(() =>
  import('./UpdateBannerContent').then((mod) => ({ default: mod.UpdateBannerContent })),
);

/**
 * Lightweight shell wrapper that only loads the update banner chunk and its CSS
 * when an update notification or in-app install flow is actually visible.
 */
export function UpdateBanner() {
  const { availableRelease, isBannerVisible } = useAppUpdates();
  if (!isBannerVisible || !availableRelease) return null;

  return (
    <Suspense fallback={null}>
      <UpdateBannerContent />
    </Suspense>
  );
}
