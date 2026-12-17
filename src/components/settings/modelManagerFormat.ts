import type { ModelDownloadProgress } from '../../audio/localModelsApi';

/** Formats installed byte counts or approximate fallback megabytes for model badges. */
export function formatBytesMb(bytes: number, fallbackMb: number): string {
  if (bytes > 0) {
    if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
    return `${Math.round(bytes / (1024 * 1024))} MB`;
  }
  if (fallbackMb >= 1000) return `~${(fallbackMb / 1000).toFixed(1)} GB`;
  return `~${fallbackMb} MB`;
}

function formatTransferBytes(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Formats live byte transfer and percentage metadata for download progress rows. */
export function formatProgressMeta(
  progress: ModelDownloadProgress | null,
  connectingLabel: string,
): string {
  if (!progress) return connectingLabel;
  const hasBytes = progress.completed > 0 && progress.total > 0;
  const bytesText = hasBytes
    ? `${formatTransferBytes(progress.completed)} / ${formatTransferBytes(progress.total)}`
    : null;
  if (bytesText && progress.percent != null) return `${bytesText} · ${progress.percent}%`;
  if (bytesText) return bytesText;
  if (progress.percent != null) return `${progress.percent}%`;
  return connectingLabel;
}
