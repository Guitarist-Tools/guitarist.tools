#!/usr/bin/env node
/**
 * Packages the pure-Rust GPUI desktop application (`crates/guitarist-gpui`) into an
 * installable bundle for the current OS (macOS `.app`, Windows portable `.exe` bundle,
 * or Linux `.desktop` + binary bundle) under `dist-gpui-desktop/`.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const manifest = resolve(root, 'crates/guitarist-gpui/Cargo.toml');
const outDir = resolve(root, 'dist-gpui-desktop');
const releaseMode = !process.argv.includes('--dev');
const profile = releaseMode ? 'release' : 'debug';

const cargoArgs = ['build', '--manifest-path', manifest, '--bin', 'guitarist-gpui'];
if (releaseMode) cargoArgs.push('--release');

console.log(`> cargo ${cargoArgs.join(' ')}`);
const res = spawnSync('cargo', cargoArgs, { cwd: root, stdio: 'inherit' });
if (res.status !== 0) process.exit(res.status ?? 1);

const exeName = process.platform === 'win32' ? 'guitarist-gpui.exe' : 'guitarist-gpui';
const binSrc = resolve(root, 'crates/guitarist-gpui/target', profile, exeName);
if (!existsSync(binSrc)) {
  console.error(`Compiled GPUI binary not found: ${binSrc}`);
  process.exit(1);
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

if (process.platform === 'darwin') {
  const appRoot = join(outDir, 'Guitarist Tools.app');
  const macosDir = join(appRoot, 'Contents/MacOS');
  const resDir = join(appRoot, 'Contents/Resources');
  mkdirSync(macosDir, { recursive: true });
  mkdirSync(resDir, { recursive: true });
  const destBin = join(macosDir, 'guitarist-gpui');
  copyFileSync(binSrc, destBin);
  chmodSync(destBin, 0o755);

  const icnsSrc = resolve(root, 'src-tauri/icons/icon.icns');
  if (existsSync(icnsSrc)) {
    copyFileSync(icnsSrc, join(resDir, 'icon.icns'));
  }

  writeFileSync(
    join(appRoot, 'Contents/Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>Guitarist Tools</string>
  <key>CFBundleExecutable</key>
  <string>guitarist-gpui</string>
  <key>CFBundleIconFile</key>
  <string>icon.icns</string>
  <key>CFBundleIdentifier</key>
  <string>tools.guitarist.gpui</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Guitarist Tools</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>2.16.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSMicrophoneUsageDescription</key>
  <string>Guitarist Tools captures low-latency audio from your guitar interface or microphone for real-time pitch recognition, rhythm grading, and live NAM amp modeling.</string>
</dict>
</plist>
`,
  );
  console.log(`\nPackaged macOS installable app -> ${appRoot}`);
} else if (process.platform === 'win32') {
  const winDir = join(outDir, 'guitarist-tools-gpui-windows');
  mkdirSync(winDir, { recursive: true });
  copyFileSync(binSrc, join(winDir, 'GuitaristTools.exe'));
  console.log(`\nPackaged Windows portable app -> ${winDir}`);
} else {
  const linuxDir = join(outDir, 'guitarist-tools-gpui-linux');
  mkdirSync(linuxDir, { recursive: true });
  const destBin = join(linuxDir, 'guitarist-gpui');
  copyFileSync(binSrc, destBin);
  chmodSync(destBin, 0o755);
  writeFileSync(
    join(linuxDir, 'guitarist-tools.desktop'),
    `[Desktop Entry]
Type=Application
Name=Guitarist Tools (GPUI)
Comment=Pure-Rust Guitar Practice, Tab Editor, & NAM Rig Studio
Exec=guitarist-gpui
Terminal=false
Categories=AudioVideo;Audio;Music;
`,
  );
  console.log(`\nPackaged Linux installable bundle -> ${linuxDir}`);
}
