#!/usr/bin/env node
/**
 * Builds a truly relocatable, SHA-256-verified standalone Python 3.12 + AI separation/beat-tracking
 * runtime pack (`tracks-runtime-<os>-<arch>.tar.gz` + `.sha256`) for distribution via GitHub Releases.
 *
 * Installs packages directly into Astral's standalone relocatable CPython 3.12 tree (no `pyvenv.cfg`
 * absolute build paths), deletes the staging tree completely, unpacks the archive into a fresh
 * unrelated directory, and verifies every critical ML import from the relocated path before finishing.
 *
 * Usage:
 *   node scripts/build-runtime-pack.mjs [--out-dir <dir>] [--os <macos|windows|linux>] [--arch <aarch64|x86_64>] [--smoke-only]
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE_DIR = resolve(ROOT_DIR, 'src-tauri/tracks-engine');
const REQUIREMENTS_FILE = resolve(ENGINE_DIR, 'requirements.txt');
const MANAGED_PYTHON_VERSION = '3.12';
const MAX_RELEASE_ASSET_BYTES = 2 * 1024 * 1024 * 1024;
const FASTAPI_SPEC = 'fastapi>=0.115.0,<0.136';
const SMOKE_IMPORTS = [
  'import asyncio, json, sys, tempfile',
  'from pathlib import Path',
  'import torch',
  'assert torch.zeros(1).item() == 0.0',
  'import fastapi, uvicorn, multipart, audio_separator, demucs, beat_this, soundfile, scipy, librosa, onnxruntime, certifi',
  'sys.path.insert(0, sys.argv[1])',
  'from app.config import AppSettings',
  'from app.main import create_app',
  'async def _probe(app):',
  '    st, hdrs, chunks = [], {}, []',
  "    async def recv(): return {'type': 'http.request', 'body': b'', 'more_body': False}",
  '    async def send(m):',
  "        if m['type'] == 'http.response.start':",
  "            st.append(m['status'])",
  "            hdrs.update({k.decode().lower(): v.decode() for k, v in m.get('headers', [])})",
  "        elif m['type'] == 'http.response.body':",
  "            chunks.append(m.get('body', b''))",
  "    scope = {'type': 'http', 'asgi': {'version': '3.0'}, 'http_version': '1.1', 'method': 'GET', 'scheme': 'http', 'path': '/api/health', 'raw_path': b'/api/health', 'query_string': b'', 'headers': [(b'origin', b'http://tauri.localhost')], 'client': ('127.0.0.1', 0), 'server': ('127.0.0.1', 0)}",
  '    await app(scope, recv, send)',
  "    assert st == [200], f'Expected HTTP 200 from /api/health, got {st}'",
  "    assert hdrs.get('access-control-allow-origin') == 'http://tauri.localhost', f'Missing CORS header: {hdrs}'",
  "    payload = json.loads(b''.join(chunks))",
  "    assert payload.get('status') == 'ok', f'Unexpected /api/health payload: {payload}'",
  'with tempfile.TemporaryDirectory() as tmp:',
  '    root = Path(tmp)',
  '    import numpy as np',
  '    tone = np.zeros((4410, 2), dtype=np.float32)',
  "    for sample_name in ('probe.wav', 'probe.flac'):",
  '        sample_path = root / sample_name',
  '        soundfile.write(str(sample_path), tone, 44100)',
  '        info = soundfile.info(str(sample_path))',
  "        assert info.frames == 4410 and info.samplerate == 44100 and info.channels == 2, f'Broken soundfile {sample_name}: {info}'",
  '        decoded, sr = soundfile.read(str(sample_path), dtype="float32", always_2d=True)',
  "        assert sr == 44100 and decoded.shape == (4410, 2), f'Failed decoding {sample_name}'",
  "    app = create_app(AppSettings(storage_dir=root / 'storage', models_cache_dir=root / 'models', database_path=root / 'storage' / 'jobs.sqlite3'))",
  '    asyncio.run(_probe(app))',
  'print("Relocated runtime pack smoke test passed!")',
].join('\n');
const SMOKE_ONLY_CHECK = [
  'import asyncio, sys',
  'from fastapi import FastAPI',
  'import uvicorn',
  'app = FastAPI()',
  "app.add_api_route('/health', lambda: {'status': 'ok'}, methods=['GET'])",
  'async def _probe():',
  '    st = []',
  "    async def recv(): return {'type': 'http.request', 'body': b'', 'more_body': False}",
  '    async def send(m):',
  "        if m['type'] == 'http.response.start': st.append(m['status'])",
  "    scope = {'type': 'http', 'asgi': {'version': '3.0'}, 'http_version': '1.1', 'method': 'GET', 'scheme': 'http', 'path': '/health', 'raw_path': b'/health', 'query_string': b'', 'headers': [], 'client': ('127.0.0.1', 0), 'server': ('127.0.0.1', 0)}",
  '    await app(scope, recv, send)',
  "    assert st == [200], f'Expected HTTP 200, got {st}'",
  'asyncio.run(_probe())',
  'print("Relocated smoke test ok:", sys.executable)',
].join('\n');

function detectOs() {
  if (process.platform === 'darwin') return 'macos';
  if (process.platform === 'win32') return 'windows';
  return 'linux';
}

function detectArch() {
  if (process.arch === 'arm64') return 'aarch64';
  if (process.arch === 'x64') return 'x86_64';
  return process.arch;
}

function parseArgs(argv) {
  let outDir = resolve(ROOT_DIR, 'dist-runtime');
  let osName = detectOs();
  let arch = detectArch();
  let smokeOnly = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out-dir' && argv[i + 1]) outDir = resolve(argv[++i]);
    else if (arg === '--os' && argv[i + 1]) osName = argv[++i];
    else if (arg === '--arch' && argv[i + 1]) arch = argv[++i];
    else if (arg === '--smoke-only') smokeOnly = true;
    else throw new Error(`Unknown flag: ${arg}`);
  }
  return { outDir, osName, arch, smokeOnly };
}

function run(cmd, args, env = {}, removeEnvKeys = []) {
  console.log(`  $ ${cmd} ${args.join(' ')}`);
  const mergedEnv = { ...process.env, ...env };
  for (const key of removeEnvKeys) {
    delete mergedEnv[key];
  }
  execFileSync(cmd, args, {
    cwd: ROOT_DIR,
    env: mergedEnv,
    stdio: 'inherit',
  });
}

function sha256File(filePath) {
  const hash = createHash('sha256');
  const fd = openSync(filePath, 'r');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead;
    while ((bytesRead = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

function findInstalledPythonRoot(installDir) {
  const entries = readdirSync(installDir, { withFileTypes: true }).filter(
    (entry) => entry.isDirectory() && !entry.isSymbolicLink() && entry.name.startsWith('cpython-'),
  );
  if (entries.length === 0) {
    throw new Error(`No managed CPython directory found under ${installDir}`);
  }
  return join(installDir, entries[0].name);
}

function resolvePackPython(rootDir, osName) {
  if (osName === 'windows') {
    return join(rootDir, 'python', 'python.exe');
  }
  const py3 = join(rootDir, 'python', 'bin', 'python3');
  if (existsSync(py3)) return py3;
  return join(rootDir, 'python', 'bin', 'python');
}

function verifyRelocatedArchive(archivePath, osName, smokeExpr, extraArgs = []) {
  const verifyDir = join(tmpdir(), `gt-runtime-reloc-verify-${Date.now()}`);
  rmSync(verifyDir, { recursive: true, force: true });
  mkdirSync(verifyDir, { recursive: true });
  try {
    console.log(`\nVerifying true relocation in unrelated directory: ${verifyDir}`);
    run('tar', ['-xzf', archivePath, '-C', verifyDir]);
    const relocatedPython = resolvePackPython(verifyDir, osName);
    if (!existsSync(relocatedPython)) {
      throw new Error(`Relocated Python binary missing at ${relocatedPython}`);
    }
    run(
      relocatedPython,
      ['-c', smokeExpr, ...extraArgs],
      { PYTHONNOUSERSITE: '1' },
      ['PYTHONHOME', 'PYTHONPATH', 'VIRTUAL_ENV'],
    );
  } finally {
    rmSync(verifyDir, { recursive: true, force: true });
  }
}

function main() {
  const { outDir, osName, arch, smokeOnly } = parseArgs(process.argv.slice(2));
  const packName = `tracks-runtime-${osName}-${arch}.tar.gz`;
  const stageDir = join(outDir, `stage-${osName}-${arch}`);
  const pyTmpDir = join(outDir, `py-install-${osName}-${arch}`);
  const targetPyDir = join(stageDir, 'python');

  rmSync(stageDir, { recursive: true, force: true });
  rmSync(pyTmpDir, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });
  mkdirSync(pyTmpDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  console.log(`Building relocatable standalone runtime pack: ${packName}`);
  const uvEnv = { UV_PYTHON_INSTALL_DIR: pyTmpDir };

  // 1. Provision Astral's standalone relocatable CPython 3.12 (uses @executable_path / $ORIGIN RPATH)
  run('uv', ['python', 'install', MANAGED_PYTHON_VERSION], uvEnv);
  const installedPyRoot = findInstalledPythonRoot(pyTmpDir);
  renameSync(installedPyRoot, targetPyDir);
  rmSync(pyTmpDir, { recursive: true, force: true });

  const standalonePython = resolvePackPython(stageDir, osName);
  if (!existsSync(standalonePython)) {
    throw new Error(`Expected standalone Python binary missing at ${standalonePython}`);
  }

  // 2. Install dependencies directly into the standalone Python's site-packages (zero pyvenv.cfg paths!)
  const pipBaseArgs = ['pip', 'install', '--python', standalonePython, '--system', '--break-system-packages'];
  if (smokeOnly) {
    run('uv', [...pipBaseArgs, FASTAPI_SPEC, 'uvicorn'], uvEnv, ['PYTHONHOME', 'PYTHONPATH', 'VIRTUAL_ENV']);
  } else {
    const platformArgs = [];
    if (osName === 'linux') {
      // Avoid bundling ~3.5 GB of NVIDIA CUDA wheels into the portable Linux runtime pack
      platformArgs.push('--torch-backend=cpu');
    } else if (osName === 'macos' && arch === 'x86_64') {
      // PyTorch 2.2.2 (final macOS Intel x86_64 wheel) was compiled against NumPy 1.x C-API
      platformArgs.push('numpy>=1.26.0,<2');
    }
    run(
      'uv',
      [...pipBaseArgs, ...platformArgs, '-r', REQUIREMENTS_FILE],
      uvEnv,
      ['PYTHONHOME', 'PYTHONPATH', 'VIRTUAL_ENV'],
    );
  }

  // 3. Write manifest metadata + requirements snapshot
  const pkg = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8'));
  writeFileSync(
    join(stageDir, 'runtime-manifest.json'),
    JSON.stringify(
      {
        version: pkg.version,
        os: osName,
        arch,
        python: MANAGED_PYTHON_VERSION,
        layout: 'standalone-python',
        builtAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  cpSync(REQUIREMENTS_FILE, join(stageDir, 'requirements.txt'));

  // 4. Archive + delete original staging directory BEFORE running relocation smoke test
  const archivePath = join(outDir, packName);
  rmSync(archivePath, { force: true });
  run('tar', ['-czf', archivePath, '-C', stageDir, '.']);
  rmSync(stageDir, { recursive: true, force: true });

  const archiveBytes = statSync(archivePath).size;
  if (archiveBytes > MAX_RELEASE_ASSET_BYTES) {
    throw new Error(
      `Runtime pack ${packName} is ${(archiveBytes / (1024 ** 3)).toFixed(2)} GiB, over GitHub's 2 GiB release-asset limit. ` +
        'Reduce dependencies or split the pack per accelerator backend before publishing.',
    );
  }

  // 5. True post-relocation smoke test in an unrelated temp directory
  const smokeExpr = smokeOnly ? SMOKE_ONLY_CHECK : SMOKE_IMPORTS;
  const smokeArgs = smokeOnly ? [] : [ENGINE_DIR];
  verifyRelocatedArchive(archivePath, osName, smokeExpr, smokeArgs);

  // 6. Write SHA-256 digest manifest
  const digest = sha256File(archivePath);
  const shaPath = `${archivePath}.sha256`;
  writeFileSync(shaPath, `${digest}  ${packName}\n`, 'utf8');

  const sizeMb = (statSync(archivePath).size / (1024 * 1024)).toFixed(1);
  console.log(`\nBuilt & relocation-verified ${archivePath} (${sizeMb} MB)`);
  console.log(`SHA-256: ${digest}`);
}

main();
