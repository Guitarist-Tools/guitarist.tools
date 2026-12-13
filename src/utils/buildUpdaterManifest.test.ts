import { describe, expect, it } from 'vitest';
// @ts-expect-error Node ESM build script without ambient .d.ts declaration
import { buildUpdaterManifest } from '../../scripts/build-updater-manifest.mjs';

interface MockAsset {
  readonly name: string;
  readonly url: string;
  readonly browser_download_url: string;
}

function makeAsset(name: string): MockAsset {
  return {
    name,
    url: `https://api.github.com/repos/Guitarist-Tools/guitarist.tools/releases/assets/${name}`,
    browser_download_url: `https://github.com/Guitarist-Tools/guitarist.tools/releases/download/v2.25.0/${name}`,
  };
}

const FULL_SIGNED_ASSETS: readonly MockAsset[] = [
  makeAsset('Guitarist.Tools_aarch64.app.tar.gz'),
  makeAsset('Guitarist.Tools_aarch64.app.tar.gz.sig'),
  makeAsset('Guitarist.Tools_x64.app.tar.gz'),
  makeAsset('Guitarist.Tools_x64.app.tar.gz.sig'),
  makeAsset('Guitarist.Tools_2.25.0_x64-setup.exe'),
  makeAsset('Guitarist.Tools_2.25.0_x64-setup.exe.sig'),
  makeAsset('Guitarist.Tools_2.25.0_x64_en-US.msi'),
  makeAsset('Guitarist.Tools_2.25.0_x64_en-US.msi.sig'),
  makeAsset('Guitarist.Tools_2.25.0_amd64.AppImage'),
  makeAsset('Guitarist.Tools_2.25.0_amd64.AppImage.sig'),
  makeAsset('Guitarist.Tools_2.25.0_x64-portable.zip'),
];

describe('buildUpdaterManifest (scripts/build-updater-manifest.mjs)', () => {
  it('builds a complete Tauri v2 latest.json manifest across all desktop platforms', async () => {
    const manifest = (await buildUpdaterManifest({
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

  it('returns null cleanly when zero .sig assets exist (unsigned fork build)', async () => {
    const manifest = await buildUpdaterManifest({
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
        tagName: 'v2.25.0',
        assets: partialAssets,
        readSignature: async (asset: MockAsset) => `SIG(${asset.name})`,
      }),
    ).rejects.toThrow(/linux-x86_64-appimage/);
  });

  it('fails fast when a downloaded .sig file is empty', async () => {
    await expect(
      buildUpdaterManifest({
        tagName: 'v2.25.0',
        assets: FULL_SIGNED_ASSETS,
        readSignature: async () => '   \n',
      }),
    ).rejects.toThrow(/Empty signature file/);
  });
});
