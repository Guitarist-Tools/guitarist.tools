import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error Node ESM build script without ambient .d.ts declaration
import { buildUpdaterManifest, fetchAllReleaseAssets } from '../../scripts/build-updater-manifest.mjs';

interface MockAsset {
  readonly id?: number;
  readonly name: string;
  readonly url: string;
  readonly browser_download_url: string;
}

function makeAsset(name: string, tagPath = 'v2.25.0'): MockAsset {
  return {
    name,
    url: `https://api.github.com/repos/Guitarist-Tools/guitarist.tools/releases/assets/${name}`,
    browser_download_url: `https://github.com/Guitarist-Tools/guitarist.tools/releases/download/${tagPath}/${name}`,
  };
}

function makeSignedAssetList(tagPath = 'v2.25.0'): readonly MockAsset[] {
  return [
    makeAsset('Guitarist.Tools_aarch64.app.tar.gz', tagPath),
    makeAsset('Guitarist.Tools_aarch64.app.tar.gz.sig', tagPath),
    makeAsset('Guitarist.Tools_x64.app.tar.gz', tagPath),
    makeAsset('Guitarist.Tools_x64.app.tar.gz.sig', tagPath),
    makeAsset('Guitarist.Tools_2.25.0_x64-setup.exe', tagPath),
    makeAsset('Guitarist.Tools_2.25.0_x64-setup.exe.sig', tagPath),
    makeAsset('Guitarist.Tools_2.25.0_x64_en-US.msi', tagPath),
    makeAsset('Guitarist.Tools_2.25.0_x64_en-US.msi.sig', tagPath),
    makeAsset('Guitarist.Tools_2.25.0_amd64.AppImage', tagPath),
    makeAsset('Guitarist.Tools_2.25.0_amd64.AppImage.sig', tagPath),
    makeAsset('Guitarist.Tools_2.25.0_x64-portable.zip', tagPath),
  ];
}

const FULL_SIGNED_ASSETS = makeSignedAssetList('v2.25.0');

describe('buildUpdaterManifest (scripts/build-updater-manifest.mjs)', () => {
  it('builds a complete Tauri v2 latest.json manifest across all desktop platforms', async () => {
    const manifest = (await buildUpdaterManifest({
      repoSlug: 'Guitarist-Tools/guitarist.tools',
      tagName: 'v2.25.0',
      notes: 'Release notes body',
      pubDate: '2026-12-13T05:00:00.000Z',
      assets: FULL_SIGNED_ASSETS,
      readSignature: async (asset: MockAsset) => `SIG(${asset.name})\n`,
    })) as {
      version: string;
      notes: string;
      pub_date: string;
      platforms: Record<string, { signature: string; url: string }>;
    } | null;

    expect(manifest).not.toBeNull();
    expect(manifest?.version).toBe('2.25.0');
    expect(manifest?.notes).toBe('Release notes body');
    expect(manifest?.pub_date).toBe('2026-12-13T05:00:00.000Z');
    expect(Object.keys(manifest?.platforms ?? {}).sort()).toEqual([
      'darwin-aarch64',
      'darwin-x86_64',
      'linux-x86_64',
      'linux-x86_64-appimage',
      'windows-x86_64',
      'windows-x86_64-msi',
      'windows-x86_64-nsis',
    ]);
    expect(manifest?.platforms['darwin-aarch64']).toEqual({
      signature: 'SIG(Guitarist.Tools_aarch64.app.tar.gz.sig)',
      url: 'https://github.com/Guitarist-Tools/guitarist.tools/releases/download/v2.25.0/Guitarist.Tools_aarch64.app.tar.gz',
    });
    expect(manifest?.platforms['windows-x86_64']).toEqual(
      manifest?.platforms['windows-x86_64-nsis'],
    );
    expect(manifest?.platforms['linux-x86_64']).toEqual(
      manifest?.platforms['linux-x86_64-appimage'],
    );
  });

  it('rewrites GitHub Draft untagged-<hex> URLs into canonical published tag URLs and rejects untagged URLs without repoSlug', async () => {
    const draftAssets = makeSignedAssetList('untagged-9a8b7c6d');

    const manifest = (await buildUpdaterManifest({
      repoSlug: 'Guitarist-Tools/guitarist.tools',
      tagName: 'v2.25.0',
      pubDate: '2026-12-13T05:00:00.000Z',
      assets: draftAssets,
      readSignature: async (asset: MockAsset) => `SIG(${asset.name})`,
    })) as {
      platforms: Record<string, { signature: string; url: string }>;
    };

    for (const [target, entry] of Object.entries(manifest.platforms)) {
      expect(entry.url, `${target} must not emit draft untagged URL`).not.toContain('/untagged-');
      expect(entry.url).toMatch(
        /^https:\/\/github\.com\/Guitarist-Tools\/guitarist\.tools\/releases\/download\/v2\.25\.0\//,
      );
    }

    // Without repoSlug, draft untagged URLs must be rejected instead of silently written
    await expect(
      buildUpdaterManifest({
        tagName: 'v2.25.0',
        assets: draftAssets,
        readSignature: async (asset: MockAsset) => `SIG(${asset.name})`,
      }),
    ).rejects.toThrow(/untagged/i);
  });

  it('paginates GitHub release assets across multiple pages beyond the 30-item release embed limit', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({
      id: i + 1,
      name: `asset-${i + 1}.bin`,
    }));
    const page2 = Array.from({ length: 15 }, (_, i) => ({
      id: 101 + i,
      name: `asset-${101 + i}.bin`,
    }));

    const fetchMock = vi.fn(async (url: string) => {
      const pageNum = new URL(url).searchParams.get('page');
      if (pageNum === '1') {
        return { ok: true, status: 200, json: async () => page1 };
      }
      if (pageNum === '2') {
        return { ok: true, status: 200, json: async () => page2 };
      }
      return { ok: true, status: 200, json: async () => [] };
    });

    const all = (await fetchAllReleaseAssets({
      owner: 'Guitarist-Tools',
      repo: 'guitarist.tools',
      releaseId: '42',
      token: 'ghs_test',
      fetchImpl: fetchMock,
    })) as Array<{ id: number; name: string }>;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(all).toHaveLength(115);
    expect(all[0]?.name).toBe('asset-1.bin');
    expect(all[114]?.name).toBe('asset-115.bin');
  });

  it('returns null cleanly when zero .sig assets exist (unsigned fork build)', async () => {
    const manifest = await buildUpdaterManifest({
      repoSlug: 'Guitarist-Tools/guitarist.tools',
      tagName: 'v2.25.0',
      assets: [
        makeAsset('Guitarist.Tools_2.25.0_x64-setup.exe'),
        makeAsset('Guitarist.Tools_2.25.0_amd64.AppImage'),
      ],
      readSignature: async () => '',
    });
    expect(manifest).toBeNull();
  });

  it('fails fast when partial signatures exist and any required platform binary or signature is missing', async () => {
    const partialAssets = FULL_SIGNED_ASSETS.filter(
      (a) => a.name !== 'Guitarist.Tools_2.25.0_amd64.AppImage.sig',
    );
    await expect(
      buildUpdaterManifest({
        repoSlug: 'Guitarist-Tools/guitarist.tools',
        tagName: 'v2.25.0',
        assets: partialAssets,
        readSignature: async (asset: MockAsset) => `SIG(${asset.name})`,
      }),
    ).rejects.toThrow(/linux-x86_64-appimage/);
  });

  it('fails fast when a downloaded .sig file is empty', async () => {
    await expect(
      buildUpdaterManifest({
        repoSlug: 'Guitarist-Tools/guitarist.tools',
        tagName: 'v2.25.0',
        assets: FULL_SIGNED_ASSETS,
        readSignature: async () => '   \n',
      }),
    ).rejects.toThrow(/Empty signature file/);
  });

  it('supports partial platform manifests for prerelease beta builds and rejects unmatched signatures', async () => {
    const betaAssets = [
      makeAsset('Guitarist.Tools_aarch64.app.tar.gz', 'v2.41.0-beta.1'),
      makeAsset('Guitarist.Tools_aarch64.app.tar.gz.sig', 'v2.41.0-beta.1'),
      makeAsset('Guitarist.Tools_2.41.0-beta.1_x64-setup.exe', 'v2.41.0-beta.1'),
      makeAsset('Guitarist.Tools_2.41.0-beta.1_x64-setup.exe.sig', 'v2.41.0-beta.1'),
      makeAsset('Guitarist.Tools_2.41.0-beta.1_amd64.AppImage', 'v2.41.0-beta.1'),
      makeAsset('Guitarist.Tools_2.41.0-beta.1_amd64.AppImage.sig', 'v2.41.0-beta.1'),
    ];
    const manifest = (await buildUpdaterManifest({
      repoSlug: 'Guitarist-Tools/guitarist.tools',
      tagName: 'v2.41.0-beta.1',
      assets: betaAssets,
      allowPartial: true,
      readSignature: async (asset: MockAsset) => `SIG(${asset.name})`,
    })) as {
      version: string;
      platforms: Record<string, { signature: string; url: string }>;
    };

    expect(manifest.version).toBe('2.41.0-beta.1');
    expect(Object.keys(manifest.platforms).sort()).toEqual([
      'darwin-aarch64',
      'linux-x86_64',
      'linux-x86_64-appimage',
      'windows-x86_64',
      'windows-x86_64-nsis',
    ]);

    await expect(
      buildUpdaterManifest({
        repoSlug: 'Guitarist-Tools/guitarist.tools',
        tagName: 'v2.41.0-beta.1',
        assets: [...betaAssets, makeAsset('orphan.bin.sig', 'v2.41.0-beta.1')],
        allowPartial: true,
        readSignature: async () => 'SIG',
      }),
    ).rejects.toThrow(/orphan\.bin\.sig/);
  });
});
