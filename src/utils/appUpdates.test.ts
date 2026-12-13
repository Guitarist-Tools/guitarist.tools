import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildReleaseInfoForVersion,
  fetchLatestRelease,
  formatByteSize,
  formatVersionTag,
  getDismissedUpdateVersion,
  getSnoozedUpdate,
  GITHUB_RELEASES_PAGE_URL,
  isAllowedReleaseUrl,
  isNewerVersion,
  isVersionSnoozed,
  parseGitHubReleasePayload,
  parseSemver,
  setDismissedUpdateVersion,
  setSnoozedUpdate,
  UPDATE_SNOOZE_DURATION_MS,
} from './appUpdates';

function installMockLocalStorage(): Map<string, string> {
  const store = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  };
  vi.stubGlobal('window', { localStorage });
  return store;
}

describe('appUpdates', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('parses valid semver strings and rejects pre-releases or malformed values', () => {
    expect(parseSemver('v2.10.3')).toEqual({ major: 2, minor: 10, patch: 3 });
    expect(parseSemver('2.11.0')).toEqual({ major: 2, minor: 11, patch: 0 });
    expect(parseSemver('v2.11.0-beta.1')).toBeNull();
    expect(parseSemver('latest')).toBeNull();
    expect(formatVersionTag('2.10.4')).toBe('v2.10.4');
  });

  it('compares semver versions accurately across major, minor, and patch bumps', () => {
    expect(isNewerVersion('v2.10.4', '2.10.3')).toBe(true);
    expect(isNewerVersion('2.11.0', '2.10.9')).toBe(true);
    expect(isNewerVersion('3.0.0', '2.99.99')).toBe(true);
    expect(isNewerVersion('v2.10.3', '2.10.3')).toBe(false);
    expect(isNewerVersion('v2.10.2', '2.10.3')).toBe(false);
    expect(isNewerVersion('v2.10.4-rc.1', '2.10.3')).toBe(false);
  });

  it('formats byte sizes cleanly for update progress indicators', () => {
    expect(formatByteSize(0)).toBe('0 B');
    expect(formatByteSize(512)).toBe('512 B');
    expect(formatByteSize(1536)).toBe('1.5 KB');
    expect(formatByteSize(42 * 1024 * 1024)).toBe('42.0 MB');
    expect(formatByteSize(1.5 * 1024 * 1024 * 1024)).toBe('1.50 GB');
  });

  it('builds safe release info from semver tags and rejects untrusted URLs', () => {
    expect(buildReleaseInfoForVersion('v2.25.0', '2026-12-13T00:00:00Z')).toEqual({
      version: '2.25.0',
      tagName: 'v2.25.0',
      releaseUrl: 'https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v2.25.0',
      publishedAt: '2026-12-13T00:00:00Z',
    });
    expect(buildReleaseInfoForVersion('2.25.0-rc.1')).toBeNull();
  });

  it('filters out draft/prerelease payloads and sanitizes untrusted URLs', () => {
    expect(
      parseGitHubReleasePayload({ tag_name: 'v2.11.0', draft: true, prerelease: false }),
    ).toBeNull();
    expect(
      parseGitHubReleasePayload({ tag_name: 'v2.11.0', draft: false, prerelease: true }),
    ).toBeNull();

    const valid = parseGitHubReleasePayload({
      tag_name: 'v2.11.0',
      html_url: 'https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v2.11.0',
      published_at: '2026-12-04T12:00:00Z',
      draft: false,
      prerelease: false,
    });
    expect(valid).toEqual({
      version: '2.11.0',
      tagName: 'v2.11.0',
      releaseUrl: 'https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v2.11.0',
      publishedAt: '2026-12-04T12:00:00Z',
    });

    const untrustedUrl = parseGitHubReleasePayload({
      tag_name: 'v2.11.0',
      html_url: 'https://evil.example/phish',
      draft: false,
      prerelease: false,
    });
    expect(untrustedUrl?.releaseUrl).toBe(GITHUB_RELEASES_PAGE_URL);

    expect(
      isAllowedReleaseUrl('https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v2.11.0'),
    ).toBe(true);
    expect(
      isAllowedReleaseUrl('https://github.com/Guitarist-Tools/guitarist.tools/releases-evil'),
    ).toBe(false);
    expect(
      isAllowedReleaseUrl('https://github.com/Guitarist-Tools/guitarist.tools/releases/../../other'),
    ).toBe(false);
    expect(
      isAllowedReleaseUrl('https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v1&calc'),
    ).toBe(false);
  });

  it('persists and expires snoozed updates separately from permanent version dismissal', () => {
    installMockLocalStorage();
    const t0 = 1_700_000_000_000;

    const snoozed = setSnoozedUpdate('2.25.0', UPDATE_SNOOZE_DURATION_MS, t0);
    expect(snoozed).toEqual({ version: '2.25.0', until: t0 + UPDATE_SNOOZE_DURATION_MS });
    expect(getSnoozedUpdate(t0 + 1000)).toEqual(snoozed);
    expect(isVersionSnoozed('2.25.0', snoozed, t0 + 1000)).toBe(true);
    expect(isVersionSnoozed('2.26.0', snoozed, t0 + 1000)).toBe(false);

    // Snooze expires after 24 hours and cleans itself up from storage
    expect(isVersionSnoozed('2.25.0', snoozed, t0 + UPDATE_SNOOZE_DURATION_MS + 1)).toBe(false);
    expect(getSnoozedUpdate(t0 + UPDATE_SNOOZE_DURATION_MS + 1)).toBeNull();

    setDismissedUpdateVersion('2.25.0');
    expect(getDismissedUpdateVersion()).toBe('2.25.0');
    setDismissedUpdateVersion(null);
    expect(getDismissedUpdateVersion()).toBeNull();
  });

  it('returns null gracefully when GitHub Releases API fails or is unreachable', async () => {
    const failingFetch = vi.fn().mockRejectedValue(new Error('offline'));
    expect(await fetchLatestRelease(failingFetch as unknown as typeof fetch)).toBeNull();

    const rateLimited = vi.fn().mockResolvedValue({ ok: false, status: 403 });
    expect(await fetchLatestRelease(rateLimited as unknown as typeof fetch)).toBeNull();
  });
});
