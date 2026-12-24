import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';

export const GITHUB_RELEASES_API_URL =
  'https://api.github.com/repos/Guitarist-Tools/guitarist.tools/releases/latest';
export const GITHUB_RELEASES_PAGE_URL =
  'https://github.com/Guitarist-Tools/guitarist.tools/releases/latest';

/** Interval between automatic background update checks (2 hours). */
export const UPDATE_CHECK_INTERVAL_MS = 2 * 60 * 60 * 1000;
/** Duration "Remind Me Later" snoozes the update banner (24 hours). */
export const UPDATE_SNOOZE_DURATION_MS = 24 * 60 * 60 * 1000;
/** Delay after initial mount so startup rendering & audio stay completely unaffected. */
export const INITIAL_CHECK_DELAY_MS = 2_500;
const FETCH_TIMEOUT_MS = 8_000;
const DISMISSED_VERSION_STORAGE_KEY = 'gt:dismissed-update-version:v1';
const SNOOZED_UPDATE_STORAGE_KEY = 'gt:snoozed-update:v1';

export interface SemverVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

export interface AppReleaseInfo {
  readonly version: string;
  readonly tagName: string;
  readonly releaseUrl: string;
  readonly publishedAt: string | null;
}

export interface SnoozedUpdate {
  readonly version: string;
  readonly until: number;
}

interface GitHubReleasePayload {
  readonly tag_name?: unknown;
  readonly html_url?: unknown;
  readonly published_at?: unknown;
  readonly draft?: unknown;
  readonly prerelease?: unknown;
}

/** Returns the running application version injected from `package.json` at build time. */
export function getCurrentAppVersion(): string {
  return typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim()
    ? __APP_VERSION__.trim()
    : '0.0.0';
}

/** Parses a strict `X.Y.Z` (optional leading `v`) semver tag; returns null for pre-releases or invalid tags. */
export function parseSemver(raw: string): SemverVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(raw.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

/** Formats a raw version string as `vX.Y.Z`. */
export function formatVersionTag(raw: string): string {
  const parsed = parseSemver(raw);
  if (!parsed) return raw.startsWith('v') ? raw : `v${raw}`;
  return `v${parsed.major}.${parsed.minor}.${parsed.patch}`;
}

/** Formats a byte count into a concise human-readable string (e.g. `14.2 MB`). */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

/** Returns true strictly when `candidate` is a higher stable semver than `current`. */
export function isNewerVersion(candidate: string, current: string): boolean {
  const next = parseSemver(candidate);
  const curr = parseSemver(current);
  if (!next || !curr) return false;
  if (next.major !== curr.major) return next.major > curr.major;
  if (next.minor !== curr.minor) return next.minor > curr.minor;
  return next.patch > curr.patch;
}

const ALLOWED_RELEASE_URL_PREFIX =
  'https://github.com/Guitarist-Tools/guitarist.tools/releases';
const SAFE_RELEASE_SUFFIX_RE = /^\/[A-Za-z0-9._/-]+$/;

/** Returns true only for clean official guitarist.tools GitHub release URLs (no traversal or shell metacharacters). */
export function isAllowedReleaseUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed.startsWith(ALLOWED_RELEASE_URL_PREFIX)) return false;
  const suffix = trimmed.slice(ALLOWED_RELEASE_URL_PREFIX.length);
  if (suffix.length === 0) return true;
  return SAFE_RELEASE_SUFFIX_RE.test(suffix) && !suffix.includes('..');
}

/** Builds a validated `AppReleaseInfo` from a stable semver version string. */
export function buildReleaseInfoForVersion(
  rawVersion: string,
  publishedAt: string | null = null,
  rawUrl = '',
): AppReleaseInfo | null {
  const parsed = parseSemver(rawVersion);
  if (!parsed) return null;
  const version = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  const defaultUrl = `${ALLOWED_RELEASE_URL_PREFIX}/tag/v${version}`;
  const releaseUrl = rawUrl && isAllowedReleaseUrl(rawUrl) ? rawUrl.trim() : defaultUrl;
  return {
    version,
    tagName: `v${version}`,
    releaseUrl,
    publishedAt,
  };
}

/** Parses and validates a GitHub Releases API payload into a safe `AppReleaseInfo`. */
export function parseGitHubReleasePayload(payload: unknown): AppReleaseInfo | null {
  if (!payload || typeof payload !== 'object') return null;
  const row = payload as GitHubReleasePayload;
  if (row.draft === true || row.prerelease === true) return null;
  if (typeof row.tag_name !== 'string') return null;

  const parsed = parseSemver(row.tag_name);
  if (!parsed) return null;

  const version = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  const rawUrl = typeof row.html_url === 'string' ? row.html_url.trim() : '';
  const releaseUrl = isAllowedReleaseUrl(rawUrl) ? rawUrl : GITHUB_RELEASES_PAGE_URL;

  return {
    version,
    tagName: `v${version}`,
    releaseUrl,
    publishedAt: typeof row.published_at === 'string' ? row.published_at : null,
  };
}

/** Fetches the latest stable GitHub Release with a bounded timeout; returns null on network error. */
export async function fetchLatestRelease(
  fetchImpl: typeof fetch = fetch,
): Promise<AppReleaseInfo | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timerId = controller
    ? globalThis.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    : null;

  try {
    const response = await fetchImpl(GITHUB_RELEASES_API_URL, {
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) return null;
    const json: unknown = await response.json();
    return parseGitHubReleasePayload(json);
  } catch {
    return null;
  } finally {
    if (timerId !== null) {
      globalThis.clearTimeout(timerId);
    }
  }
}

/** Reads the last dismissed release version (e.g. `"2.11.0"`) from localStorage. */
export function getDismissedUpdateVersion(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const stored = window.localStorage.getItem(DISMISSED_VERSION_STORAGE_KEY);
    return stored && parseSemver(stored) ? stored : null;
  } catch {
    return null;
  }
}

/** Persists a dismissed release version so the top banner stays quiet until an even newer version ships. */
export function setDismissedUpdateVersion(version: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (!version) {
      window.localStorage.removeItem(DISMISSED_VERSION_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(DISMISSED_VERSION_STORAGE_KEY, version);
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

/** Reads an active (non-expired) snoozed update entry from localStorage. */
export function getSnoozedUpdate(now = Date.now()): SnoozedUpdate | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(SNOOZED_UPDATE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { version?: unknown; until?: unknown };
    if (typeof parsed.version !== 'string' || !parseSemver(parsed.version)) return null;
    if (typeof parsed.until !== 'number' || !Number.isFinite(parsed.until)) return null;
    if (parsed.until <= now) {
      window.localStorage.removeItem(SNOOZED_UPDATE_STORAGE_KEY);
      return null;
    }
    return { version: parsed.version, until: parsed.until };
  } catch {
    return null;
  }
}

/** Persists or clears a temporary snooze ("Remind Me Later") for a specific release version. */
export function setSnoozedUpdate(
  version: string | null,
  durationMs = UPDATE_SNOOZE_DURATION_MS,
  now = Date.now(),
): SnoozedUpdate | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return version ? { version, until: now + durationMs } : null;
    }
    if (!version) {
      window.localStorage.removeItem(SNOOZED_UPDATE_STORAGE_KEY);
      return null;
    }
    const entry: SnoozedUpdate = { version, until: now + durationMs };
    window.localStorage.setItem(SNOOZED_UPDATE_STORAGE_KEY, JSON.stringify(entry));
    return entry;
  } catch {
    return version ? { version, until: now + durationMs } : null;
  }
}

/** Returns true when `version` is actively snoozed at timestamp `now`. */
export function isVersionSnoozed(
  version: string,
  snoozed: SnoozedUpdate | null,
  now = Date.now(),
): boolean {
  if (!snoozed) return false;
  return snoozed.version === version && snoozed.until > now;
}

function readLocalPreviewParam(key: string): string | null {
  if (typeof window === 'undefined') return null;
  const host = window.location.hostname;
  const isLocalHost = host === 'localhost' || host === '127.0.0.1';
  const isLocalWebPreview = !isTauriRuntime() && window.location.protocol === 'http:' && isLocalHost;
  if (!import.meta.env.DEV && !isLocalWebPreview) return null;
  try {
    const searchParams = new URLSearchParams(window.location.search);
    const fromSearch = searchParams.get(key);
    if (fromSearch !== null) return fromSearch;
    if (window.location.hash.includes('?')) {
      const hashQuery = window.location.hash.slice(window.location.hash.indexOf('?') + 1);
      return new URLSearchParams(hashQuery).get(key);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Allows previewing the update banner in local dev / localhost preview builds via
 * `?previewUpdate=2.11.0`. Disabled on production origins so URLs cannot spoof update notices.
 */
export function readPreviewUpdateOverride(): AppReleaseInfo | null {
  const raw = readLocalPreviewParam('previewUpdate');
  if (!raw) return null;
  return buildReleaseInfoForVersion(raw);
}

/** Opens the official GitHub Release download page in the OS browser (Desktop) or a new tab (Mobile/Web). */
export async function openReleaseDownloadUrl(url: string): Promise<void> {
  const safeUrl = isAllowedReleaseUrl(url) ? url.trim() : GITHUB_RELEASES_PAGE_URL;
  const { isMobileNativeApp } = getRuntimeCapabilities();

  if (isTauriRuntime() && !isMobileNativeApp) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_release_url', { url: safeUrl });
      return;
    } catch {
      // Fall back to standard browser window open if native command is unavailable.
    }
  }
  if (typeof window !== 'undefined') {
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
  }
}
