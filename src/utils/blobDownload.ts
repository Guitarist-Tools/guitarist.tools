const DEFAULT_REVOKE_DELAY_MS = 1000;

/**
 * Triggers a cross-browser (including Safari and iOS WKWebView) Blob download by appending a
 * hidden anchor to `document.body`, clicking it, removing it, and deferring `URL.revokeObjectURL`.
 */
export function downloadBlobFile(
  blob: Blob,
  filename: string,
  revokeDelayMs = DEFAULT_REVOKE_DELAY_MS,
): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, revokeDelayMs);
}
