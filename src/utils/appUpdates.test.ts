import { describe, expect, it, vi } from 'vitest';
import {
  fetchLatestRelease,
  formatVersionTag,
  GITHUB_RELEASES_PAGE_URL,
  isAllowedReleaseUrl,
  isNewerVersion,
  parseGitHubReleasePayload,
  parseSemver,
} from './appUpdates';

describe('appUpdates', () => {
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

  it('returns null gracefully when GitHub Releases API fails or is unreachable', async () => {
    const failingFetch = vi.fn().mockRejectedValue(new Error('offline'));
    expect(await fetchLatestRelease(failingFetch as unknown as typeof fetch)).toBeNull();

    const rateLimited = vi.fn().mockResolvedValue({ ok: false, status: 403 });
    expect(await fetchLatestRelease(rateLimited as unknown as typeof fetch)).toBeNull();
  });
});
