import { memo, useEffect, useRef } from 'react';
import type { RecorderElapsedListener } from '../../tracks/usePlayAlongRecorder';

function padTwo(value: number): string {
  return String(value).padStart(2, '0');
}

function formatElapsedClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) {
    return `${hours}:${padTwo(minutes)}:${padTwo(seconds)}`;
  }
  return `${padTwo(minutes)}:${padTwo(seconds)}`;
}

/** Zero-re-render recording clock driven directly via DOM textContent from `subscribeElapsed`. */
export const RecorderElapsedText = memo(function RecorderElapsedText({
  getElapsedSec,
  subscribeElapsed,
  prefix = '',
  suffix = '',
}: {
  readonly getElapsedSec: () => number;
  readonly subscribeElapsed: (listener: RecorderElapsedListener) => () => void;
  readonly prefix?: string;
  readonly suffix?: string;
}) {
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const sync = (sec: number) => {
      if (spanRef.current) {
        spanRef.current.textContent = `${prefix}${formatElapsedClock(sec)}${suffix}`;
      }
    };
    sync(getElapsedSec());
    return subscribeElapsed(sync);
  }, [getElapsedSec, subscribeElapsed, prefix, suffix]);

  return (
    <span ref={spanRef} className="mono-tabular">
      {prefix}
      {formatElapsedClock(getElapsedSec())}
      {suffix}
    </span>
  );
});
