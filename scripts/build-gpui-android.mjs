#!/usr/bin/env node
/**
 * Builds the pure-Rust GPUI Android APK (`mobile/android-gpui`):
 *   1. Cross-compiles `crates/guitarist-android-audio` (`libguitarist_android_audio.so`)
 *      with Android NDK Clang + `cpal/realtime` AAudio LowLatency for `aarch64-linux-android`.
 *   2. Builds the pure-Rust GPUI WebAssembly bundle into `mobile/android-gpui/app/src/main/assets/gpui/`.
 *   3. Invokes Gradle (`assembleDebug` or `assembleRelease`) to produce an installable APK.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const androidDir = resolve(root, 'mobile/android-gpui');
const audioCrate = resolve(root, 'crates/guitarist-android-audio/Cargo.toml');
const releaseMode = process.argv.includes('--release');
const profileDir = releaseMode ? 'release' : 'debug';

function detectAndroidSdk() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    join(homedir(), 'Library/Android/sdk'),
    join(homedir(), 'Android/Sdk'),
    '/usr/local/lib/android/sdk',
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) ?? null;
}

function detectNdk(sdk) {
  const candidates = [
    process.env.NDK_HOME,
    process.env.ANDROID_NDK_HOME,
    '/opt/homebrew/share/android-ndk',
    '/usr/local/share/android-ndk',
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(join(c, 'toolchains/llvm/prebuilt'))) return c;
  }
  if (sdk && existsSync(join(sdk, 'ndk'))) {
    const versions = readdirSync(join(sdk, 'ndk')).sort().reverse();
    for (const v of versions) {
      const p = join(sdk, 'ndk', v);
      if (existsSync(join(p, 'toolchains/llvm/prebuilt'))) return p;
    }
  }
  return null;
}

function detectJavaHome() {
  const candidates = [
    process.env.JAVA_HOME,
    '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
    '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home',
    '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home',
  ].filter(Boolean);
  return candidates.find((p) => existsSync(join(p, 'bin/java'))) ?? null;
}

function run(cmd, args, opts = {}) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

const sdk = detectAndroidSdk();
const ndk = detectNdk(sdk);
const javaHome = detectJavaHome();

if (!sdk) {
  console.error('ANDROID_HOME not found. Install Android SDK first.');
  process.exit(1);
}
if (!ndk) {
  console.error('NDK_HOME not found. Install Android NDK (e.g. brew install --cask android-ndk).');
  process.exit(1);
}

const prebuiltRoot = join(ndk, 'toolchains/llvm/prebuilt');
const hostTag = readdirSync(prebuiltRoot).find((d) => !d.startsWith('.'));
const llvmBin = join(prebuiltRoot, hostTag, 'bin');
const isWin = process.platform === 'win32';
const ext = isWin ? '.cmd' : '';
const linker = join(llvmBin, `aarch64-linux-android26-clang${ext}`);
const ar = join(llvmBin, isWin ? 'llvm-ar.exe' : 'llvm-ar');

const env = {
  ...process.env,
  ANDROID_HOME: sdk,
  ANDROID_SDK_ROOT: sdk,
  NDK_HOME: ndk,
  ANDROID_NDK_HOME: ndk,
  CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER: linker,
  CARGO_TARGET_AARCH64_LINUX_ANDROID_AR: ar,
  CC_aarch64_linux_android: linker,
  AR_aarch64_linux_android: ar,
};
if (javaHome) env.JAVA_HOME = javaHome;

// 1. Build native Rust AAudio JNI library (.so)
const cargoArgs = [
  'build',
  '--manifest-path',
  audioCrate,
  '--target',
  'aarch64-linux-android',
  '--lib',
];
if (releaseMode) cargoArgs.push('--release');
run('cargo', cargoArgs, { cwd: root, env });

const soSrc = resolve(
  root,
  'crates/guitarist-android-audio/target/aarch64-linux-android',
  profileDir,
  'libguitarist_android_audio.so',
);
const jniOut = resolve(androidDir, 'app/src/main/jniLibs/arm64-v8a');
mkdirSync(jniOut, { recursive: true });
cpSync(soSrc, join(jniOut, 'libguitarist_android_audio.so'));

// 2. Build pure-Rust GPUI WebAssembly bundle into Android assets
const webArgs = [resolve(root, 'scripts/build-gpui-web.mjs')];
if (!releaseMode) webArgs.push('--dev');
run('node', webArgs, { cwd: root, env });

const assetsOut = resolve(androidDir, 'app/src/main/assets/gpui');
rmSync(assetsOut, { recursive: true, force: true });
cpSync(resolve(root, 'dist-gpui-web'), assetsOut, { recursive: true });

// 3. Assemble real installable Android APK via Gradle
const gradlew = join(androidDir, isWin ? 'gradlew.bat' : 'gradlew');
run(gradlew, [releaseMode ? 'assembleRelease' : 'assembleDebug'], {
  cwd: androidDir,
  env,
});

const apkPath = resolve(
  androidDir,
  'app/build/outputs/apk',
  releaseMode ? 'release/app-release-unsigned.apk' : 'debug/app-debug.apk',
);
console.log(`\nBuilt installable GPUI Android APK -> ${apkPath}`);
