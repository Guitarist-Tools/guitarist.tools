#!/usr/bin/env node
/**
 * Packages a self-contained Windows portable `.zip` distribution for Guitarist Tools.
 *
 * Layout inside `Guitarist.Tools_<version>_<arch>-portable.zip`:
 *   Guitarist Tools/
 *   ├── Guitarist Tools.exe
 *   ├── portable.txt
 *   ├── LICENSE
 *   ├── sidecars/
 *   │   ├── ffmpeg.exe
 *   │   └── ffprobe.exe
 *   └── tracks-engine/
 *       ├── pyproject.toml
 *       ├── requirements.txt
 *       └── app/**\/*.py
 *
 * When launched with `portable.txt` beside the executable, Guitarist Tools stores all user data,
 * tabs, practice logs, stems, AI runtime, and WebView2 profile inside `./data/` next to the `.exe`.
 *
 * Usage:
 *   node scripts/package-windows-portable.mjs [--target x86_64-pc-windows-msvc] [--out-dir dist-portable]
 */

import { execFileSync } from 'node:child_process';
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TAURI_DIR = resolve(ROOT_DIR, 'src-tauri');
const TAURI_CONF_PATH = resolve(TAURI_DIR, 'tauri.conf.json');
const SIDECARS_DIR = resolve(TAURI_DIR, 'sidecars');
const TRACKS_ENGINE_DIR = resolve(TAURI_DIR, 'tracks-engine');
const LICENSE_PATH = resolve(ROOT_DIR, 'LICENSE');

const CARGO_BINARY_NAME = 'guitarist-tools-desktop.exe';
const PORTABLE_MARKER_NAME = 'portable.txt';
const REQUIRED_SIDECARS = ['ffmpeg.exe', 'ffprobe.exe'];
const ARCH_LABEL_BY_TARGET = {
  'x86_64-pc-windows-msvc': 'x64',
  'aarch64-pc-windows-msvc': 'arm64',
};

const PORTABLE_MARKER_CONTENT = [
  'Guitarist Tools — Portable Mode',
  '===============================',
  '',
  'While this file is present next to "Guitarist Tools.exe", all application data',
  '(practice history, tabs, audio preferences, extracted stems, AI models, Python',
  'runtime, and WebView2 browser profile) is stored inside the local "data" folder',
  'right beside this file. Nothing is written to %APPDATA% or %LOCALAPPDATA%.',
  '',
  'Requirements:',
  '  - Windows 10/11 (64-bit) with Microsoft Edge WebView2 Runtime (pre-installed',
  '    on Windows 11 and most updated Windows 10 systems).',
  '',
  'Upgrading:',
  '  - Extract a newer portable ZIP over this folder (or copy your "data" folder',
  '    into the new release folder) to keep all settings, tabs, and stems.',
  '',
  'Switching to standard OS storage:',
  '  - Delete this file to store data in the default Windows user profile folders.',
  '',
].join('\r\n');

function printHelp() {
  console.log(
    `
Package a Windows portable ZIP archive for Guitarist Tools.

Usage:
  node scripts/package-windows-portable.mjs [options]

Options:
  --target <triple>   Rust target triple (default: x86_64-pc-windows-msvc)
  --out-dir <dir>     Output directory for the ZIP (default: dist-portable)
  --binary <path>     Override path to compiled guitarist-tools-desktop.exe
  --sidecars-dir <d>  Override directory containing ffmpeg.exe & ffprobe.exe
  --version <X.Y.Z>   Override version string (default: src-tauri/tauri.conf.json)
  --skip-pe-check     Skip Windows PE ("MZ") header verification (for cross-OS tests)
  --help, -h          Show this help message
`.trim(),
  );
}

function parseArgs(argv) {
  let target = 'x86_64-pc-windows-msvc';
  let outDir = resolve(ROOT_DIR, 'dist-portable');
  let binaryPath = null;
  let sidecarsDir = SIDECARS_DIR;
  let version = null;
  let skipPeCheck = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target' && argv[i + 1]) target = argv[++i];
    else if (arg === '--out-dir' && argv[i + 1]) outDir = resolve(argv[++i]);
    else if (arg === '--binary' && argv[i + 1]) binaryPath = resolve(argv[++i]);
    else if (arg === '--sidecars-dir' && argv[i + 1]) sidecarsDir = resolve(argv[++i]);
    else if (arg === '--version' && argv[i + 1]) version = argv[++i];
    else if (arg === '--skip-pe-check') skipPeCheck = true;
    else if (arg === '--help' || arg === '-h') help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }

  return { target, outDir, binaryPath, sidecarsDir, version, skipPeCheck, help };
}

function readMagicBytes(filePath, length) {
  const buf = Buffer.alloc(length);
  const fd = openSync(filePath, 'r');
  try {
    readSync(fd, buf, 0, length, 0);
  } finally {
    closeSync(fd);
  }
  return buf;
}

function assertValidExecutable(filePath, label, { skipPeCheck }) {
  if (!existsSync(filePath) || statSync(filePath).size === 0) {
    throw new Error(`Missing required ${label} at ${filePath}`);
  }
  if (skipPeCheck) return;
  const header = readMagicBytes(filePath, 2);
  if (header[0] !== 0x4d || header[1] !== 0x5a) {
    throw new Error(`Expected Windows PE ("MZ") binary for ${label}: ${filePath}`);
  }
}

function resolveBinaryPath(target, explicitBinaryPath) {
  if (explicitBinaryPath) return explicitBinaryPath;
  const targetBin = resolve(TAURI_DIR, 'target', target, 'release', CARGO_BINARY_NAME);
  if (existsSync(targetBin)) return targetBin;
  return resolve(TAURI_DIR, 'target', 'release', CARGO_BINARY_NAME);
}

function copyPythonTree(srcDir, dstDir) {
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === '__pycache__' || entry.name.startsWith('.')) continue;
    const srcPath = join(srcDir, entry.name);
    const dstPath = join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyPythonTree(srcPath, dstPath);
    } else if (entry.isFile() && entry.name.endsWith('.py')) {
      copyFileSync(srcPath, dstPath);
    }
  }
}

function stagePortableFolder(stageFolder, { binaryPath, sidecarsDir, productName, skipPeCheck }) {
  mkdirSync(stageFolder, { recursive: true });

  const exeDest = join(stageFolder, `${productName}.exe`);
  assertValidExecutable(binaryPath, 'Windows desktop executable', { skipPeCheck });
  copyFileSync(binaryPath, exeDest);

  writeFileSync(join(stageFolder, PORTABLE_MARKER_NAME), PORTABLE_MARKER_CONTENT, 'utf8');
  if (existsSync(LICENSE_PATH)) {
    copyFileSync(LICENSE_PATH, join(stageFolder, 'LICENSE'));
  }

  const sidecarsDest = join(stageFolder, 'sidecars');
  mkdirSync(sidecarsDest, { recursive: true });
  for (const filename of REQUIRED_SIDECARS) {
    const src = join(sidecarsDir, filename);
    assertValidExecutable(src, `bundled sidecar ${filename}`, { skipPeCheck });
    copyFileSync(src, join(sidecarsDest, filename));
  }

  const engineDest = join(stageFolder, 'tracks-engine');
  mkdirSync(engineDest, { recursive: true });
  for (const manifest of ['pyproject.toml', 'requirements.txt']) {
    const src = join(TRACKS_ENGINE_DIR, manifest);
    if (!existsSync(src)) {
      throw new Error(`Missing required tracks-engine file: ${src}`);
    }
    copyFileSync(src, join(engineDest, manifest));
  }
  copyPythonTree(join(TRACKS_ENGINE_DIR, 'app'), join(engineDest, 'app'));

  if (!existsSync(join(engineDest, 'app', 'main.py'))) {
    throw new Error('Staged tracks-engine is missing app/main.py');
  }
}

export function buildWindowsZipCommand() {
  return [
    'Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem',
    '[System.IO.Compression.ZipFile]::CreateFromDirectory($env:PORTABLE_STAGE_ROOT, $env:PORTABLE_ZIP_OUT, [System.IO.Compression.CompressionLevel]::Optimal, $false)',
  ].join('; ');
}

function createZipArchive(stageRoot, folderName, zipPath) {
  rmSync(zipPath, { force: true });

  if (process.platform === 'win32') {
    const psScript = buildWindowsZipCommand();
    const shellCmd = hasPowerShellCommand('pwsh') ? 'pwsh' : 'powershell';
    execFileSync(shellCmd, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', psScript], {
      env: {
        ...process.env,
        PORTABLE_STAGE_ROOT: stageRoot,
        PORTABLE_ZIP_OUT: zipPath,
      },
      stdio: 'inherit',
    });
  } else {
    execFileSync('zip', ['-rq', zipPath, folderName], {
      cwd: stageRoot,
      stdio: 'inherit',
    });
  }

  if (!existsSync(zipPath) || statSync(zipPath).size < 22) {
    throw new Error(`Portable ZIP archive was not created properly at ${zipPath}`);
  }
  const magic = readMagicBytes(zipPath, 4);
  if (magic[0] !== 0x50 || magic[1] !== 0x4b || magic[2] !== 0x03 || magic[3] !== 0x04) {
    throw new Error(`Output file does not have a valid ZIP header: ${zipPath}`);
  }
}

function hasPowerShellCommand(cmd) {
  try {
    execFileSync(cmd, ['-NoLogo', '-NoProfile', '-Command', 'exit 0'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const archLabel = ARCH_LABEL_BY_TARGET[opts.target];
  if (!archLabel) {
    throw new Error(
      `Unsupported Windows target "${opts.target}". Supported: ${Object.keys(ARCH_LABEL_BY_TARGET).join(', ')}`,
    );
  }

  const tauriConf = JSON.parse(readFileSync(TAURI_CONF_PATH, 'utf8'));
  const productName = tauriConf.productName || 'Guitarist Tools';
  const version = opts.version || tauriConf.version;
  const assetPrefix = productName.replace(/\s+/g, '.');
  const zipFilename = `${assetPrefix}_${version}_${archLabel}-portable.zip`;
  const binaryPath = resolveBinaryPath(opts.target, opts.binaryPath);

  mkdirSync(opts.outDir, { recursive: true });
  const stageRoot = join(opts.outDir, '.portable-staging');
  const stageFolder = join(stageRoot, productName);
  const zipPath = join(opts.outDir, zipFilename);

  rmSync(stageRoot, { recursive: true, force: true });
  try {
    console.log(`Staging Windows portable package (${productName} ${version} ${archLabel})...`);
    stagePortableFolder(stageFolder, {
      binaryPath,
      sidecarsDir: opts.sidecarsDir,
      productName,
      skipPeCheck: opts.skipPeCheck,
    });
    createZipArchive(stageRoot, productName, zipPath);
    const sizeMb = (statSync(zipPath).size / (1024 * 1024)).toFixed(1);
    console.log(`  [ok] ${zipPath} (${sizeMb} MB)`);
  } finally {
    rmSync(stageRoot, { recursive: true, force: true });
  }
}

function isDirectRun(argvEntry, moduleUrl) {
  if (!argvEntry) return false;
  const canonicalize = realpathSync.native ?? realpathSync;
  try {
    const entryPath = canonicalize(resolve(argvEntry));
    const modulePath = canonicalize(fileURLToPath(moduleUrl));
    return process.platform === 'win32'
      ? entryPath.toLowerCase() === modulePath.toLowerCase()
      : entryPath === modulePath;
  } catch {
    return false;
  }
}

if (isDirectRun(process.argv[1], import.meta.url)) {
  main();
}
