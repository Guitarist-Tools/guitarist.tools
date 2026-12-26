#!/usr/bin/env node
/**
 * Fetches and stages self-contained static sidecar binaries (`ffmpeg`, `ffprobe`)
 * into `src-tauri/sidecars/` so the packaged DMG / MSI / AppImage has zero host prerequisites.
 *
 * Inspects staged executable binary headers (Mach-O ARM64 / x86_64, PE x64, ELF x64) so
 * switching `--target` on local cross-builds never reuses a wrong-architecture binary.
 *
 * Usage:
 *   node scripts/fetch-sidecars.mjs [--target <rust-triple>] [--force] [--dry-run]
 */

import { createHash } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SIDECARS_DIR = resolve(ROOT_DIR, 'src-tauri/sidecars');

const FFMPEG_TAG = 'b6.1.1';
const FFMPEG_BASE = `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_TAG}`;

export const TARGET_SPECS = {
  'aarch64-apple-darwin': {
    ext: '',
    ffmpegKey: 'darwin-arm64',
    expectedKind: 'macho-arm64',
    sha256: {
      ffmpeg: {
        gz: '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa',
        raw: 'a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584',
      },
      ffprobe: {
        gz: 'd986a8ec7b030899fe66a8a288ed809a3543338705a3ce178cfb85869c5d80be',
        raw: 'bb2db6f5d8cef919da12fbf592119a987202a8c060a886f3cab091f9cab90b64',
      },
    },
  },
  'x86_64-apple-darwin': {
    ext: '',
    ffmpegKey: 'darwin-x64',
    expectedKind: 'macho-x86_64',
    sha256: {
      ffmpeg: {
        gz: '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106',
        raw: 'ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894',
      },
      ffprobe: {
        gz: 'd4da574d6e2e197bd259b47d69cf262df9e312af24ad960444f6d806d3d4c186',
        raw: 'fa3add0ce901f7241abe0dfc0155d958fc834aca3f8ce61f87cc712ae669c1e0',
      },
    },
  },
  'x86_64-pc-windows-msvc': {
    ext: '.exe',
    ffmpegKey: 'win32-x64',
    expectedKind: 'pe-x86_64',
    sha256: {
      ffmpeg: {
        gz: '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77',
        raw: '04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00',
      },
      ffprobe: {
        gz: 'f309e6223ad89d2fe54bccd420a7709b66fd27540674e92309578ed491a43c8d',
        raw: '3a7e2dc003dc2cd1472827e4c7c4f056ae1ae0ae7c5bbc580c99b49827351ba4',
      },
    },
  },
  'x86_64-unknown-linux-gnu': {
    ext: '',
    ffmpegKey: 'linux-x64',
    expectedKind: 'elf-x86_64',
    sha256: {
      ffmpeg: {
        gz: 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
        raw: 'e7e7fb30477f717e6f55f9180a70386c62677ef8a4d4d1a5d948f4098aa3eb99',
      },
      ffprobe: {
        gz: '25d9b6ccb05e3d9de9e04e31e2506d8dd7f9f0418981965ac6df12e8d3afd067',
        raw: '4f231a1960d83e403d08f7971e271707bec278a9ae18e21b8b5b03186668450d',
      },
    },
  },
};

export function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath) {
  return sha256Buffer(readFileSync(filePath));
}

export function assertSha256(actual, expected, label) {
  const normExpected = String(expected).trim().toLowerCase();
  const normActual = String(actual).trim().toLowerCase();
  if (normActual !== normExpected) {
    throw new Error(`${label} SHA-256 checksum mismatch (expected ${normExpected}, got ${normActual})`);
  }
}

function detectHostTarget() {
  if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
  }
  if (process.platform === 'win32') return 'x86_64-pc-windows-msvc';
  return 'x86_64-unknown-linux-gnu';
}

function parseArgs(argv) {
  let target = detectHostTarget();
  let force = false;
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target' && argv[i + 1]) target = argv[++i];
    else if (arg === '--force') force = true;
    else if (arg === '--dry-run' || arg === '-n') dryRun = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return { target, force, dryRun };
}

/** Identifies a staged binary's format & CPU architecture from its magic header bytes. */
function detectBinaryKind(filePath) {
  if (!existsSync(filePath) || statSync(filePath).size < 64) return null;
  const buf = Buffer.alloc(64);
  const fd = openSync(filePath, 'r');
  try {
    readSync(fd, buf, 0, 64, 0);
  } finally {
    closeSync(fd);
  }

  // Mach-O 64-bit little-endian (0xfeedfacf -> cf fa ed fe)
  if (buf[0] === 0xcf && buf[1] === 0xfa && buf[2] === 0xed && buf[3] === 0xfe) {
    const cpuType = buf.readUInt32LE(4);
    if (cpuType === 0x0100000c) return 'macho-arm64';
    if (cpuType === 0x01000007) return 'macho-x86_64';
    return 'macho-other';
  }
  // Mach-O universal fat binary (0xcafebabe)
  if (buf[0] === 0xca && buf[1] === 0xfe && buf[2] === 0xba && buf[3] === 0xbe) {
    return 'macho-universal';
  }
  // ELF 64-bit (0x7f 'E' 'L' 'F')
  if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) {
    const eMachine = buf.readUInt16LE(18);
    if (eMachine === 62) return 'elf-x86_64';
    if (eMachine === 183) return 'elf-arm64';
    return 'elf-other';
  }
  // Windows PE ('M' 'Z')
  if (buf[0] === 0x4d && buf[1] === 0x5a) {
    return 'pe-x86_64';
  }
  return 'unknown';
}

async function downloadBuffer(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function stageGzippedBinary(
  name,
  url,
  destPath,
  expectedKind,
  expectedChecksums,
  { force = false, dryRun = false, fetchBuffer = downloadBuffer } = {},
) {
  const actualKind = detectBinaryKind(destPath);
  const matchesTarget =
    actualKind === expectedKind ||
    (expectedKind.startsWith('macho-') && actualKind === 'macho-universal');
  const existingMatchesHash =
    matchesTarget &&
    statSync(destPath).size > 100_000 &&
    sha256File(destPath) === expectedChecksums.raw;

  if (!force && existingMatchesHash) {
    console.log(`  [skip] ${name} (${actualKind}, sha256 verified) already staged at ${destPath}`);
    return;
  }
  if (actualKind && !matchesTarget) {
    console.log(`  [replace] ${name} had ${actualKind}, need ${expectedKind}`);
  } else if (matchesTarget && !force) {
    console.log(`  [replace] ${name} failed SHA-256 verification, re-downloading`);
  }
  console.log(`  [fetch] ${name} <- ${url}`);
  if (dryRun) return;

  const gz = await fetchBuffer(url);
  assertSha256(sha256Buffer(gz), expectedChecksums.gz, `${name} archive`);

  const raw = gunzipSync(gz);
  assertSha256(sha256Buffer(raw), expectedChecksums.raw, `${name} binary`);

  const tmpPath = `${destPath}.${process.pid}.tmp`;
  try {
    writeFileSync(tmpPath, raw);
    if (process.platform !== 'win32') {
      chmodSync(tmpPath, 0o755);
    }
    const verifiedKind = detectBinaryKind(tmpPath);
    if (
      verifiedKind !== expectedKind &&
      !(expectedKind.startsWith('macho-') && verifiedKind === 'macho-universal')
    ) {
      throw new Error(
        `Downloaded ${name} architecture mismatch: expected ${expectedKind}, got ${verifiedKind}`,
      );
    }
    renameSync(tmpPath, destPath);
    console.log(`  [ok]   ${name} (${verifiedKind}, ${(raw.byteLength / (1024 * 1024)).toFixed(1)} MB, sha256 verified)`);
  } catch (err) {
    rmSync(tmpPath, { force: true });
    throw err;
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const spec = TARGET_SPECS[opts.target];
  if (!spec) {
    throw new Error(
      `Unsupported target "${opts.target}". Supported: ${Object.keys(TARGET_SPECS).join(', ')}`,
    );
  }

  console.log(`Staging standalone sidecars for ${opts.target} (${spec.expectedKind})...`);
  mkdirSync(SIDECARS_DIR, { recursive: true });
  rmSync(join(SIDECARS_DIR, 'llama'), { recursive: true, force: true });

  // Clean mismatched extension binaries (e.g. stale `.exe` when staging macOS/Linux or vice versa)
  const staleExt = spec.ext === '.exe' ? '' : '.exe';
  if (!opts.dryRun) {
    rmSync(join(SIDECARS_DIR, `ffmpeg${staleExt}`), { force: true });
    rmSync(join(SIDECARS_DIR, `ffprobe${staleExt}`), { force: true });
  }

  await stageGzippedBinary(
    'ffmpeg',
    `${FFMPEG_BASE}/ffmpeg-${spec.ffmpegKey}.gz`,
    join(SIDECARS_DIR, `ffmpeg${spec.ext}`),
    spec.expectedKind,
    spec.sha256.ffmpeg,
    opts,
  );
  await stageGzippedBinary(
    'ffprobe',
    `${FFMPEG_BASE}/ffprobe-${spec.ffmpegKey}.gz`,
    join(SIDECARS_DIR, `ffprobe${spec.ext}`),
    spec.expectedKind,
    spec.sha256.ffprobe,
    opts,
  );

  console.log('Sidecar staging complete.');
}

const isDirectRun =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error(`fetch-sidecars failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
