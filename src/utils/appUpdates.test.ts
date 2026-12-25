import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildReleaseInfoForVersion,
  compareSemver,
  fetchLatestRelease,
  formatByteSize,
  formatVersionTag,
  getDismissedUpdateVersion,
  getSnoozedUpdate,
  getUpdateChannel,
  GITHUB_RELEASES_PAGE_URL,
  isAllowedReleaseUrl,
  isNewerVersion,
  isPrereleaseVersion,
  isVersionSnoozed,
  parseGitHubReleasePayload,
  parseSemver,
  setDismissedUpdateVersion,
  setSnoozedUpdate,
  setUpdateChannel,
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

  it('parses valid semver strings including prereleases and rejects malformed values', () => {
    expect(parseSemver('v2.10.3')).toEqual({ major: 2, minor: 10, patch: 3 });
    expect(parseSemver('2.11.0')).toEqual({ major: 2, minor: 11, patch: 0 });
    expect(parseSemver('v2.11.0-beta.1')).toEqual({
      major: 2,
      minor: 11,
      patch: 0,
      prerelease: ['beta', 1],
    });
    expect(isPrereleaseVersion('v2.11.0-beta.1')).toBe(true);
    expect(isPrereleaseVersion('v2.11.0')).toBe(false);
    expect(parseSemver('latest')).toBeNull();
    expect(formatVersionTag('2.10.4')).toBe('v2.10.4');
    expect(formatVersionTag('2.11.0-beta.2')).toBe('v2.11.0-beta.2');
  });

  it('compares semver versions accurately across major, minor, patch, and prerelease bumps', () => {
    expect(isNewerVersion('v2.10.4', '2.10.3')).toBe(true);
    expect(isNewerVersion('2.11.0', '2.10.9')).toBe(true);
    expect(isNewerVersion('3.0.0', '2.99.99')).toBe(true);
    expect(isNewerVersion('v2.10.3', '2.10.3')).toBe(false);
    expect(isNewerVersion('v2.10.2', '2.10.3')).toBe(false);
    // Stable channel rejects prereleases by default; beta channel accepts them.
    expect(isNewerVersion('v2.10.4-rc.1', '2.10.3')).toBe(false);
    expect(isNewerVersion('v2.10.4-beta.1', '2.10.3', true)).toBe(true);
    expect(isNewerVersion('v2.10.4-beta.10', '2.10.4-beta.2', true)).toBe(true);
    // Graduation from beta to stable works even when switched back to stable.
    expect(isNewerVersion('v2.10.4', '2.10.4-beta.10', false)).toBe(true);
    expect(isNewerVersion('v2.10.3', '2.10.4-beta.1', false)).toBe(false);
    expect(compareSemver('2.41.0-beta.10', '2.41.0-beta.2')).toBeGreaterThan(0);
    expect(compareSemver('2.41.0', '2.41.0-beta.10')).toBeGreaterThan(0);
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
    expect(
      buildReleaseInfoForVersion('2.25.0-beta.1', null, '', { includePrerelease: true }),
    ).toEqual({
      version: '2.25.0-beta.1',
      tagName: 'v2.25.0-beta.1',
      releaseUrl: 'https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v2.25.0-beta.1',
      publishedAt: null,
    });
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

  it('persists update channel locally and picks the highest valid semver release on beta', async () => {
    installMockLocalStorage();
    expect(getUpdateChannel()).toBe('stable');
    expect(setUpdateChannel('beta')).toBe('beta');
    expect(getUpdateChannel()).toBe('beta');

    const betaListFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        { tag_name: 'beta-channel', draft: false, prerelease: true },
        { tag_name: 'runtime-pack-d79df125ab3a', draft: false, prerelease: true },
        { tag_name: 'v2.41.0-beta.2', draft: false, prerelease: true },
        { tag_name: 'v2.41.0-beta.10', draft: false, prerelease: true },
        { tag_name: 'v2.42.0-beta.1', draft: true, prerelease: true },
        { tag_name: 'v2.40.0', draft: false, prerelease: false },
      ],
    });
    const best = await fetchLatestRelease(betaListFetch as unknown as typeof fetch, 'beta');
    expect(best?.tagName).toBe('v2.41.0-beta.10');
  });
});
