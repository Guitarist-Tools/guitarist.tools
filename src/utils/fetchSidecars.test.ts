import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error Node ESM script without ambient .d.ts declaration
import { TARGET_SPECS, sha256Buffer, stageGzippedBinary } from '../../scripts/fetch-sidecars.mjs';

const HEX_64 = /^[0-9a-f]{64}$/;

function makeFakeMachoArm64(byteLength = 100_064, fillByte = 0x41): Buffer {
  const buf = Buffer.alloc(byteLength, fillByte);
  // Mach-O 64-bit little-endian magic (0xfeedfacf) + CPU_TYPE_ARM64 (0x0100000c)
  buf[0] = 0xcf;
  buf[1] = 0xfa;
  buf[2] = 0xed;
  buf[3] = 0xfe;
  buf.writeUInt32LE(0x0100000c, 4);
  return buf;
}

describe('fetch-sidecars checksum verification', () => {
  const tempDirs: string[] = [];

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'gt-fetch-sidecars-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('pins valid lowercase SHA-256 checksums for every platform target', () => {
    const targets = Object.entries(TARGET_SPECS) as Array<
      [string, { sha256: { ffmpeg: { gz: string; raw: string }; ffprobe: { gz: string; raw: string } } }]
    >;
    expect(targets.length).toBeGreaterThanOrEqual(4);
    for (const [triple, spec] of targets) {
      for (const tool of ['ffmpeg', 'ffprobe'] as const) {
        expect(spec.sha256[tool].gz, `${triple} ${tool} gz`).toMatch(HEX_64);
        expect(spec.sha256[tool].raw, `${triple} ${tool} raw`).toMatch(HEX_64);
      }
    }
  });

  it('stages a binary when gz and raw SHA-256 digests match', async () => {
    const dir = makeTempDir();
    const dest = join(dir, 'ffmpeg');
    const raw = makeFakeMachoArm64();
    const gz = gzipSync(raw);
    const fetchBuffer = vi.fn().mockResolvedValue(gz);

    await stageGzippedBinary(
      'ffmpeg',
      'https://example.invalid/ffmpeg.gz',
      dest,
      'macho-arm64',
      { gz: sha256Buffer(gz), raw: sha256Buffer(raw) },
      { fetchBuffer },
    );

    expect(fetchBuffer).toHaveBeenCalledTimes(1);
    expect(readFileSync(dest).equals(raw)).toBe(true);
    expect(readdirSync(dir)).toEqual(['ffmpeg']);
  });

  it('rejects tampered gz archive before writing destination or leaving temp files', async () => {
    const dir = makeTempDir();
    const dest = join(dir, 'ffmpeg');
    const raw = makeFakeMachoArm64();
    const gz = gzipSync(raw);
    const tamperedGz = Buffer.from(gz);
    const lastIdx = tamperedGz.length - 1;
    tamperedGz[lastIdx] = (tamperedGz[lastIdx] ?? 0) ^ 0xff;

    await expect(
      stageGzippedBinary(
        'ffmpeg',
        'https://example.invalid/ffmpeg.gz',
        dest,
        'macho-arm64',
        { gz: sha256Buffer(gz), raw: sha256Buffer(raw) },
        { fetchBuffer: vi.fn().mockResolvedValue(tamperedGz) },
      ),
    ).rejects.toThrow(/SHA-256 checksum mismatch/);

    expect(readdirSync(dir)).toEqual([]);
  });

  it('rejects mismatched raw binary checksum and leaves no destination or temp files', async () => {
    const dir = makeTempDir();
    const dest = join(dir, 'ffprobe');
    const raw = makeFakeMachoArm64();
    const gz = gzipSync(raw);

    await expect(
      stageGzippedBinary(
        'ffprobe',
        'https://example.invalid/ffprobe.gz',
        dest,
        'macho-arm64',
        { gz: sha256Buffer(gz), raw: '0'.repeat(64) },
        { fetchBuffer: vi.fn().mockResolvedValue(gz) },
      ),
    ).rejects.toThrow(/SHA-256 checksum mismatch/);

    expect(readdirSync(dir)).toEqual([]);
  });

  it('re-downloads when existing binary has mismatched SHA-256 and skips when verified', async () => {
    const dir = makeTempDir();
    const dest = join(dir, 'ffmpeg');
    const stale = makeFakeMachoArm64(100_064, 0x42);
    const expectedRaw = makeFakeMachoArm64(100_064, 0x41);
    const expectedGz = gzipSync(expectedRaw);
    const checksums = { gz: sha256Buffer(expectedGz), raw: sha256Buffer(expectedRaw) };
    writeFileSync(dest, stale);

    const fetchReplace = vi.fn().mockResolvedValue(expectedGz);
    await stageGzippedBinary(
      'ffmpeg',
      'https://example.invalid/ffmpeg.gz',
      dest,
      'macho-arm64',
      checksums,
      { fetchBuffer: fetchReplace },
    );
    expect(fetchReplace).toHaveBeenCalledTimes(1);
    expect(readFileSync(dest).equals(expectedRaw)).toBe(true);

    const fetchSkip = vi.fn();
    await stageGzippedBinary(
      'ffmpeg',
      'https://example.invalid/ffmpeg.gz',
      dest,
      'macho-arm64',
      checksums,
      { fetchBuffer: fetchSkip },
    );
    expect(fetchSkip).not.toHaveBeenCalled();
  });
});
