import { useState } from 'react';
import { trackArtworkUrl } from '../../tracks/tracksApi';
import styles from './TrackArtwork.module.css';

interface TrackArtworkProps {
  readonly apiBaseUrl: string | null;
  readonly jobId: string;
  readonly hasArtwork?: boolean;
  readonly cacheKey?: string | null;
  readonly size: 'sm' | 'lg';
}

/**
 * Square aspect-ratio-locked album cover / video thumbnail for an extracted track.
 * Uses object-fit: cover to scale cleanly without stretching or layout shift, with a graceful fallback.
 */
export function TrackArtwork({ apiBaseUrl, jobId, hasArtwork, cacheKey, size }: TrackArtworkProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = apiBaseUrl && hasArtwork ? trackArtworkUrl(apiBaseUrl, jobId, cacheKey) : null;
  const shouldRenderImg = src !== null && failedSrc !== src;
  const pixelSize = size === 'lg' ? 68 : 36;

  return (
    <span className={`${styles.frame} ${size === 'lg' ? styles.lg : styles.sm}`} aria-hidden="true">
      {shouldRenderImg ? (
        <img
          src={src}
          alt=""
          width={pixelSize}
          height={pixelSize}
          loading="lazy"
          decoding="async"
          className={styles.img}
          onError={() => setFailedSrc(src)}
        />
      ) : (
        <span className={`material-symbols-outlined ${styles.fallbackIcon}`}>album</span>
      )}
    </span>
  );
}
