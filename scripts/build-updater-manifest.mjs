#!/usr/bin/env node
/**
 * Atomically builds and uploads Tauri v2's `latest.json` updater manifest from a GitHub Release's
 * uploaded binary artifacts and `.sig` files.
 *
 * Runs sequentially in the `publish-release` job after all parallel `build-desktop` matrix jobs
 * finish, preventing race conditions on `latest.json` across macOS, Windows, and Linux runners.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ASSETS_PER_PAGE = 100;
const MAX_ASSET_PAGES = 50;

export const UPDATER_PLATFORM_RULES = [
  {
    id: 'darwin-aarch64',
    targets: ['darwin-aarch64'],
    assetPattern: /_aarch64\.app\.tar\.gz$/i,
  },
  {
    id: 'darwin-x86_64',
    targets: ['darwin-x86_64'],
    assetPattern: /_x64\.app\.tar\.gz$/i,
  },
  {
    id: 'windows-x86_64-nsis',
    targets: ['windows-x86_64-nsis', 'windows-x86_64'],
    assetPattern: /_x64-setup\.exe$/i,
  },
  {
    id: 'windows-x86_64-msi',
    targets: ['windows-x86_64-msi'],
    assetPattern: /_x64_en-US\.msi$/i,
  },
  {
    id: 'linux-x86_64-appimage',
    targets: ['linux-x86_64-appimage', 'linux-x86_64'],
    assetPattern: /_amd64\.AppImage$/i,
  },
];

function stripLeadingV(tag) {
  return String(tag).trim().replace(/^v/i, '');
}

/**
 * Resolves the canonical public GitHub Release download URL for an asset.
 *
 * Draft GitHub Releases return `browser_download_url` with `/releases/download/untagged-<hex>/...`,
 * which becomes HTTP 404 after publishing. When `repoSlug` is provided, constructs the canonical
 * tag URL deterministically and explicitly rejects any `/untagged-` URL.
 */
export function resolveCanonicalAssetUrl({ repoSlug, tagName, asset }) {
  let resolvedUrl = '';
  if (typeof repoSlug === 'string' && repoSlug.trim()) {
    const [owner, repo] = repoSlug.trim().split('/');
    if (!owner || !repo) {
      throw new Error(`Invalid repoSlug "${repoSlug}"; expected "owner/repo".`);
    }
    resolvedUrl = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/download/${encodeURIComponent(String(tagName).trim())}/${encodeURIComponent(asset.name)}`;
  } else {
    resolvedUrl = String(asset.browser_download_url ?? '').trim();
  }

  if (!resolvedUrl) {
    throw new Error(`Missing download URL for asset ${asset.name}`);
  }
  if (/\/untagged-/i.test(resolvedUrl)) {
    throw new Error(
      `Refusing to emit draft untagged download URL for ${asset.name}: ${resolvedUrl}. Pass repoSlug to construct canonical release URLs.`,
    );
  }
  return resolvedUrl;
}

/**
 * Resolves binary + `.sig` pairs for every required desktop platform and builds a Tauri v2
 * `latest.json` manifest object.
 *
 * - Returns `null` when zero `.sig` assets exist (e.g. fork release without signing key).
 * - Throws when partial `.sig` assets exist and any required platform binary or `.sig` is missing.
 */
export async function buildUpdaterManifest({
  repoSlug,
  tagName,
  notes = '',
  pubDate = new Date().toISOString(),
  assets,
  readSignature,
  allowPartial = false,
}) {
  const assetList = Array.isArray(assets) ? assets : [];
  const sigAssets = assetList.filter((a) => typeof a?.name === 'string' && a.name.endsWith('.sig'));
  if (sigAssets.length === 0) {
    return null;
  }

  const byName = new Map(assetList.map((a) => [a.name, a]));
  const missing = [];
  const matchedEntries = [];
  const matchedSigNames = new Set();

  for (const rule of UPDATER_PLATFORM_RULES) {
    const binary = assetList.find(
      (a) => typeof a?.name === 'string' && !a.name.endsWith('.sig') && rule.assetPattern.test(a.name),
    );
    if (!binary) {
      if (!allowPartial) {
        missing.push(`${rule.id} (binary matching ${rule.assetPattern})`);
      }
      continue;
    }
    const sigAsset = byName.get(`${binary.name}.sig`);
    if (!sigAsset) {
      missing.push(`${rule.id} (signature ${binary.name}.sig)`);
      continue;
    }
    matchedSigNames.add(sigAsset.name);
    matchedEntries.push({ rule, binary, sigAsset });
  }

  if (allowPartial) {
    for (const sigAsset of sigAssets) {
      if (!matchedSigNames.has(sigAsset.name)) {
        missing.push(`unmatched signature (${sigAsset.name})`);
      }
    }
    if (matchedEntries.length === 0 && missing.length === 0) {
      missing.push('no matching platform binaries found for present .sig files');
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Incomplete updater signatures detected (${sigAssets.length} .sig files present); missing required platform artifacts:\n- ${missing.join('\n- ')}`,
    );
  }

  const platforms = {};
  for (const { rule, binary, sigAsset } of matchedEntries) {
    const rawSig = await readSignature(sigAsset);
    const signature = String(rawSig ?? '').trim();
    if (!signature) {
      throw new Error(`Empty signature file for ${sigAsset.name}`);
    }
    const entry = {
      signature,
      url: resolveCanonicalAssetUrl({ repoSlug, tagName, asset: binary }),
    };
    for (const target of rule.targets) {
      platforms[target] = entry;
    }
  }

  return {
    version: stripLeadingV(tagName),
    notes: notes || `Guitarist Tools ${tagName}`,
    pub_date: pubDate,
    platforms,
  };
}

async function fetchGitHubJson(url, token, fetchImpl = fetch) {
  const res = await fetchImpl(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!res.ok) {
    throw new Error(`GitHub API GET ${url} failed with HTTP ${res.status}`);
  }
  return res.json();
}

/**
 * Fetches all release assets across paginated GitHub REST API responses (`per_page=100`),
 * avoiding the 30-asset truncation limit embedded in `GET /releases/{release_id}`.
 */
export async function fetchAllReleaseAssets({
  owner,
  repo,
  releaseId,
  token,
  fetchImpl = fetch,
}) {
  const allAssets = [];
  for (let page = 1; page <= MAX_ASSET_PAGES; page += 1) {
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/${encodeURIComponent(String(releaseId))}/assets?per_page=${ASSETS_PER_PAGE}&page=${page}`;
    const batch = await fetchGitHubJson(url, token, fetchImpl);
    if (!Array.isArray(batch)) {
      throw new Error(`Expected array of assets from ${url}`);
    }
    allAssets.push(...batch);
    if (batch.length < ASSETS_PER_PAGE) {
      break;
    }
  }
  return allAssets;
}

async function fetchReleaseAssetText(asset, token) {
  const res = await fetch(asset.url, {
    headers: {
      Accept: 'application/octet-stream',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`Failed downloading asset ${asset.name}: HTTP ${res.status}`);
  }
  return res.text();
}

async function uploadManifestToRelease({
  release,
  assets,
  owner,
  repo,
  token,
  manifestJson,
  assetName = 'latest.json',
}) {
  const existing = assets.find((a) => a.name === assetName);
  if (existing) {
    const delRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/releases/assets/${existing.id}`,
      {
        method: 'DELETE',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
      },
    );
    if (!delRes.ok && delRes.status !== 404) {
      throw new Error(`Failed deleting existing ${assetName} asset: HTTP ${delRes.status}`);
    }
  }

  const uploadBase = String(release.upload_url).replace(/\{[^}]+\}$/, '');
  const uploadUrl = `${uploadBase}?name=${encodeURIComponent(assetName)}`;
  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: manifestJson,
  });
  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(`Failed uploading ${assetName}: HTTP ${uploadRes.status} ${errText}`);
  }
}

async function ensurePointerRelease({ owner, repo, tag, token, targetTag }) {
  const existingRes = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/tags/${encodeURIComponent(tag)}`,
    {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
    },
  );
  if (existingRes.ok) {
    const release = await existingRes.json();
    const assets = await fetchAllReleaseAssets({ owner, repo, releaseId: release.id, token });
    return { release, assets };
  }
  if (existingRes.status !== 404) {
    throw new Error(`Failed checking pointer release ${tag}: HTTP ${existingRes.status}`);
  }

  const createRes = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({
        tag_name: tag,
        name: `Beta Channel Pointer`,
        body: `Floating updater manifest pointer for the opt-in Beta channel (currently pointing at ${targetTag}).`,
        draft: false,
        prerelease: true,
        make_latest: 'false',
      }),
    },
  );
  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(`Failed creating pointer release ${tag}: HTTP ${createRes.status} ${errText}`);
  }
  const release = await createRes.json();
  return { release, assets: [] };
}

async function main() {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const repoSlug = process.env.GITHUB_REPOSITORY;
  const releaseId = process.env.RELEASE_ID;
  const releaseTag = process.env.RELEASE_TAG;
  const allowPartial = process.env.ALLOW_PARTIAL_PLATFORMS === 'true';
  const manifestAssetName = process.env.MANIFEST_ASSET_NAME?.trim() || 'latest.json';
  const pointerReleaseTag = process.env.POINTER_RELEASE_TAG?.trim() || '';

  if (!token || !repoSlug || !releaseId || !releaseTag) {
    throw new Error(
      'Missing required environment variables: GH_TOKEN, GITHUB_REPOSITORY, RELEASE_ID, RELEASE_TAG',
    );
  }
  const [owner, repo] = repoSlug.split('/');
  if (!owner || !repo) {
    throw new Error(`Invalid GITHUB_REPOSITORY: ${repoSlug}`);
  }

  const release = await fetchGitHubJson(
    `https://api.github.com/repos/${owner}/${repo}/releases/${releaseId}`,
    token,
  );
  const assets = await fetchAllReleaseAssets({ owner, repo, releaseId, token });
  const manifest = await buildUpdaterManifest({
    repoSlug,
    tagName: releaseTag,
    notes: typeof release.body === 'string' ? release.body : '',
    pubDate: new Date().toISOString(),
    assets,
    readSignature: (asset) => fetchReleaseAssetText(asset, token),
    allowPartial,
  });

  if (!manifest) {
    console.log(`No .sig updater artifacts found on release; skipping ${manifestAssetName} generation.`);
    return;
  }

  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
  if (process.env.UPDATER_MANIFEST_OUT) {
    writeFileSync(resolve(process.env.UPDATER_MANIFEST_OUT), manifestJson, 'utf8');
  }
  await uploadManifestToRelease({
    release,
    assets,
    owner,
    repo,
    token,
    manifestJson,
    assetName: manifestAssetName,
  });
  console.log(
    `Uploaded ${manifestAssetName} for ${releaseTag} covering ${Object.keys(manifest.platforms).length} targets: ${Object.keys(manifest.platforms).join(', ')}`,
  );

  if (pointerReleaseTag) {
    const pointer = await ensurePointerRelease({
      owner,
      repo,
      tag: pointerReleaseTag,
      token,
      targetTag: releaseTag,
    });
    await uploadManifestToRelease({
      release: pointer.release,
      assets: pointer.assets,
      owner,
      repo,
      token,
      manifestJson,
      assetName: manifestAssetName,
    });
    console.log(`Updated pointer release ${pointerReleaseTag} with ${manifestAssetName} -> ${releaseTag}`);
  }
}

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main().catch((err) => {
    console.error(`Updater manifest generation failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
