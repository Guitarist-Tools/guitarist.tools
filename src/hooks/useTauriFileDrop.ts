import { useEffect, useRef } from 'react';
import { isTauriRuntime } from '../audio/nativeRhythmBridge';

const MIME_BY_EXTENSION: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.aac': 'audio/aac',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gp': 'application/octet-stream',
  '.gp3': 'application/octet-stream',
  '.gp4': 'application/octet-stream',
  '.gp5': 'application/octet-stream',
  '.gpx': 'application/octet-stream',
  '.xml': 'application/xml',
  '.musicxml': 'application/vnd.recordare.musicxml+xml',
  '.mxl': 'application/vnd.recordare.musicxml',
};

/** Extracts the basename from a POSIX or Windows path (or `file://` URI). */
export function extractFileNameFromPath(rawPath: string): string {
  const cleaned = rawPath
    .trim()
    .replace(/^file:\/\/localhost/i, '')
    .replace(/^file:\/\//i, '')
    .replace(/[/\\]+$/, '');
  const parts = cleaned.split(/[/\\]/);
  return parts[parts.length - 1] ?? cleaned;
}

/** Returns the lowercase dot-prefixed file extension (e.g. `".flac"`), or `""` if none. */
export function extractLowerExtension(fileName: string): string {
  const base = extractFileNameFromPath(fileName);
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) return '';
  return base.slice(dotIdx).toLowerCase();
}

/** Infers a browser MIME type from a filename extension. */
export function inferMimeTypeFromFileName(fileName: string): string {
  return MIME_BY_EXTENSION[extractLowerExtension(fileName)] ?? 'application/octet-stream';
}

/** Checks whether a filename matches one of the accepted dot-prefixed extensions. */
export function hasAcceptedExtension(fileName: string, acceptedExtensions: readonly string[]): boolean {
  const ext = extractLowerExtension(fileName);
  if (!ext) return false;
  return acceptedExtensions.some((candidate) => candidate.toLowerCase() === ext);
}

/**
 * Selects the first dropped filesystem path matching `acceptedExtensions`.
 * Returns `rejectedName` when paths were dropped but none matched.
 */
export function pickMatchingDroppedPath(
  paths: readonly string[],
  acceptedExtensions: readonly string[],
): { matched: string | null; rejectedName: string | null } {
  const validPaths = paths.map((p) => p.trim()).filter((p) => p.length > 0);
  if (validPaths.length === 0) return { matched: null, rejectedName: null };

  const match = validPaths.find((path) => hasAcceptedExtension(path, acceptedExtensions));
  if (match) return { matched: match, rejectedName: null };
  return { matched: null, rejectedName: extractFileNameFromPath(validPaths[0]!) };
}

/** Converts a Tauri binary IPC response (`ArrayBuffer`, `Uint8Array`, or byte array) into a `Uint8Array`. */
export function normalizeDroppedFileBytes(payload: unknown): Uint8Array<ArrayBuffer> | null {
  if (payload instanceof ArrayBuffer) {
    return new Uint8Array(payload);
  }
  if (payload instanceof Uint8Array) {
    const copy = new Uint8Array(new ArrayBuffer(payload.byteLength));
    copy.set(payload);
    return copy;
  }
  if (Array.isArray(payload) && payload.every((n) => typeof n === 'number')) {
    const copy = new Uint8Array(new ArrayBuffer(payload.length));
    copy.set(payload);
    return copy;
  }
  return null;
}

export interface UseTauriFileDropOptions {
  /** Subscribe only while the drop target is active/visible. */
  readonly enabled: boolean;
  /** Dot-prefixed lowercase extensions accepted by this dropzone (e.g. `['.mp3', '.flac']`). */
  readonly acceptedExtensions: readonly string[];
  /** Called with a standard `File` constructed from the OS-dropped file bytes. */
  readonly onFileDrop: (file: File) => void;
  /** Called when a user drops a file whose extension is not in `acceptedExtensions`. */
  readonly onRejectedFile?: (fileName: string) => void;
  /** Called if reading the dropped file from Rust fails. */
  readonly onError?: (message: string) => void;
  /** Called when an OS file drag enters/leaves the window. */
  readonly onDragActiveChange?: (active: boolean) => void;
}

/**
 * Subscribes to Tauri's native OS drag-and-drop events (`getCurrentWebview().onDragDropEvent`).
 *
 * On Ubuntu GNOME / WebKitGTK (where `dragDropEnabled: true` intercepts OS drops and recent
 * WebKitGTK builds restrict HTML5 `dataTransfer.files`), this delivers the dropped file bytes
 * securely via Rust's OS-drop-allowlisted `read_dropped_file` command.
 */
export function useTauriFileDrop(options: UseTauriFileDropOptions): void {
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  useEffect(() => {
    if (!options.enabled || !isTauriRuntime()) return;

    let cancelled = false;
    let unlisten: (() => void | Promise<void>) | null = null;

    const attach = async () => {
      const [{ getCurrentWebview }, { invoke }] = await Promise.all([
        import('@tauri-apps/api/webview'),
        import('@tauri-apps/api/core'),
      ]);
      if (cancelled) return;

      const detach = await getCurrentWebview().onDragDropEvent((event) => {
        if (cancelled) return;
        const { payload } = event;
        if (payload.type === 'enter' || payload.type === 'over') {
          optionsRef.current.onDragActiveChange?.(true);
          return;
        }
        if (payload.type === 'leave') {
          optionsRef.current.onDragActiveChange?.(false);
          return;
        }
        if (payload.type !== 'drop') return;

        optionsRef.current.onDragActiveChange?.(false);
        const { matched, rejectedName } = pickMatchingDroppedPath(
          payload.paths,
          optionsRef.current.acceptedExtensions,
        );
        if (!matched) {
          if (rejectedName) {
            optionsRef.current.onRejectedFile?.(rejectedName);
          }
          return;
        }

        const fileName = extractFileNameFromPath(matched);
        void invoke<ArrayBuffer>('read_dropped_file', { path: matched })
          .then((raw) => {
            if (cancelled) return;
            const bytes = normalizeDroppedFileBytes(raw);
            if (!bytes || bytes.byteLength === 0) {
              optionsRef.current.onError?.(`Could not read "${fileName}" from disk.`);
              return;
            }
            const file = new File([bytes], fileName, {
              type: inferMimeTypeFromFileName(fileName),
            });
            optionsRef.current.onFileDrop(file);
          })
          .catch((err) => {
            if (cancelled) return;
            const message = err instanceof Error ? err.message : String(err);
            optionsRef.current.onError?.(message || `Could not read "${fileName}".`);
          });
      });

      if (cancelled) {
        void Promise.resolve(detach()).catch(() => {});
      } else {
        unlisten = detach;
      }
    };

    void attach().catch(() => {
      // Non-fatal if webview event API is unavailable outside Tauri desktop.
    });

    return () => {
      cancelled = true;
      optionsRef.current.onDragActiveChange?.(false);
      if (unlisten) {
        void Promise.resolve(unlisten()).catch(() => {});
      }
    };
  }, [options.enabled]);
}
