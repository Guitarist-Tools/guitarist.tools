#!/usr/bin/env node
/**
 * Build, validate, archive, and upload guitarist.tools iOS to TestFlight.
 *
 * Usage:
 *   npm run tauri:ios:testflight -- --team-id <TEAM_ID> [options]
 *   APPLE_TEAM_ID=<TEAM_ID> npm run tauri:ios:testflight
 *
 * Options:
 *   --team-id ID           Apple Developer Team ID (or set APPLE_TEAM_ID)
 *   --version X.Y.Z        Marketing version (defaults to package.json version)
 *   --build-number N       Strictly increasing CFBundleVersion (defaults to UTC YYYYMMDDHHMM)
 *   --archive-only         Build signed .xcarchive and stop before uploading
 *   --unsigned             Verify full Release .xcarchive without Apple signing
 *   --open                 Open the resulting .xcarchive in Xcode Organizer
 *   --api-key ID           App Store Connect API Key ID (or APPLE_API_KEY)
 *   --api-issuer UUID      App Store Connect API Issuer ID (or APPLE_API_ISSUER)
 *   --api-key-path PATH    Path to AuthKey_<ID>.p8 (or APPLE_API_KEY_PATH)
 *   --dry-run, -n          Print commands and ExportOptions.plist without running
 *   --help, -h             Show this help message
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { withCargoEnv } from './cargo-env.mjs';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APPLE_DIR = resolve(ROOT_DIR, 'src-tauri/gen/apple');
const BUILD_DIR = resolve(APPLE_DIR, 'build/testflight');

const PATHS = {
  packageJson: resolve(ROOT_DIR, 'package.json'),
  project: resolve(APPLE_DIR, 'guitarist-tools-desktop.xcodeproj'),
  infoPlist: resolve(APPLE_DIR, 'guitarist-tools-desktop_iOS/Info.plist'),
  privacyManifest: resolve(APPLE_DIR, 'guitarist-tools-desktop_iOS/PrivacyInfo.xcprivacy'),
  appStoreIcon: resolve(APPLE_DIR, 'Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'),
  archivePath: resolve(BUILD_DIR, 'GuitaristTools.xcarchive'),
  exportPath: resolve(BUILD_DIR, 'export'),
  exportOptionsPlist: resolve(BUILD_DIR, 'TestFlightExportOptions.plist'),
};

const SCHEME = 'guitarist-tools-desktop_iOS';
const EXPECTED_BUNDLE_ID = 'tools.guitarist.studio';
const TEAM_ID_RE = /^[A-Z0-9]{10}$/;
const BUILD_NUMBER_RE = /^[0-9]+(\.[0-9]+)*$/;
const SEMVER_RE = /^[0-9]+\.[0-9]+\.[0-9]+$/;

/** Format a strictly increasing UTC build number (`YYYYMMDDHHMM`). */
export function formatDefaultBuildNumber(now = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
  ].join('');
}

function readPackageVersion(packageJsonPath = PATHS.packageJson) {
  const pkg = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
  return String(pkg.version ?? '').trim();
}

function consumeOptionValue(argv, index, flag) {
  const next = argv[index + 1];
  if (!next || next.startsWith('-')) {
    throw new Error(`${flag} requires a value.`);
  }
  return next;
}

const VALUE_FLAGS = {
  '--team-id': 'teamId',
  '--version': 'version',
  '--build-number': 'buildNumber',
  '--api-key': 'apiKey',
  '--api-issuer': 'apiIssuer',
  '--api-key-path': 'apiKeyPath',
};

/** Parse CLI arguments and environment defaults into normalized options. */
export function parseArgs(argv, env = process.env, defaultVersion = readPackageVersion()) {
  const opts = {
    teamId: (env.APPLE_TEAM_ID ?? '').trim(),
    version: defaultVersion,
    buildNumber: formatDefaultBuildNumber(),
    archiveOnly: false,
    unsigned: false,
    openArchive: false,
    apiKey: (env.APPLE_API_KEY ?? '').trim(),
    apiIssuer: (env.APPLE_API_ISSUER ?? '').trim(),
    apiKeyPath: (env.APPLE_API_KEY_PATH ?? '').trim(),
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg in VALUE_FLAGS) {
      opts[VALUE_FLAGS[arg]] = consumeOptionValue(argv, i, arg).trim();
      i += 1;
      continue;
    }
    const eqIndex = arg.indexOf('=');
    const flagName = eqIndex > 0 ? arg.slice(0, eqIndex) : '';
    if (flagName && flagName in VALUE_FLAGS) {
      opts[VALUE_FLAGS[flagName]] = arg.slice(eqIndex + 1).trim();
      continue;
    }
    if (arg === '--archive-only') opts.archiveOnly = true;
    else if (arg === '--unsigned') { opts.unsigned = true; opts.archiveOnly = true; }
    else if (arg === '--open') opts.openArchive = true;
    else if (arg === '--dry-run' || arg === '-n') opts.dryRun = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown flag: ${arg}. Run with --help for usage.`);
  }

  return opts;
}

/** Validate parsed CLI options before starting an Xcode build. */
export function validateOptions(opts, platform = process.platform) {
  if (!opts.dryRun && platform !== 'darwin') {
    throw new Error('iOS TestFlight builds require macOS with Xcode installed.');
  }
  if (!SEMVER_RE.test(opts.version)) {
    throw new Error(`Invalid --version "${opts.version}". Expected X.Y.Z semver.`);
  }
  if (!BUILD_NUMBER_RE.test(opts.buildNumber)) {
    throw new Error(`Invalid --build-number "${opts.buildNumber}". Expected digits (e.g. 202612271315).`);
  }
  if (!opts.unsigned) {
    if (!opts.teamId) {
      throw new Error(
        'Missing Apple Team ID. Pass --team-id <TEAM_ID> or set APPLE_TEAM_ID=<TEAM_ID> (or use --unsigned to verify the archive locally).',
      );
    }
    if (!TEAM_ID_RE.test(opts.teamId)) {
      throw new Error(`Invalid Apple Team ID "${opts.teamId}". Expected 10 uppercase alphanumeric characters.`);
    }
  }
  const apiFields = [opts.apiKey, opts.apiIssuer, opts.apiKeyPath].filter(Boolean);
  if (apiFields.length > 0 && apiFields.length < 3) {
    throw new Error('App Store Connect API auth requires all three: --api-key, --api-issuer, and --api-key-path.');
  }
}

/** Generate an App Store Connect TestFlight upload ExportOptions.plist. */
export function buildExportOptionsPlist(teamId) {
  if (!TEAM_ID_RE.test(teamId)) {
    throw new Error(`Invalid Apple Team ID "${teamId}". Expected 10 uppercase alphanumeric characters.`);
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '\t<key>destination</key>',
    '\t<string>upload</string>',
    '\t<key>method</key>',
    '\t<string>app-store-connect</string>',
    '\t<key>signingStyle</key>',
    '\t<string>automatic</string>',
    '\t<key>teamID</key>',
    `\t<string>${teamId}</string>`,
    '\t<key>uploadSymbols</key>',
    '\t<true/>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

function appendAuthArgs(args, opts) {
  if (!opts.apiKey) return args;
  return [
    ...args,
    '-authenticationKeyPath', resolve(opts.apiKeyPath),
    '-authenticationKeyID', opts.apiKey,
    '-authenticationKeyIssuerID', opts.apiIssuer,
  ];
}

/** Construct `xcodebuild archive` arguments for Release iOS device archive. */
export function buildArchiveArgs(opts, paths = PATHS) {
  const args = [
    '-project', paths.project,
    '-scheme', SCHEME,
    '-configuration', 'release',
    '-sdk', 'iphoneos',
    '-destination', 'generic/platform=iOS',
    '-archivePath', paths.archivePath,
    `MARKETING_VERSION=${opts.version}`,
    `CURRENT_PROJECT_VERSION=${opts.buildNumber}`,
  ];
  if (opts.unsigned) {
    return [...args, 'CODE_SIGNING_ALLOWED=NO', 'archive'];
  }
  return [
    ...appendAuthArgs(args, opts),
    'CODE_SIGN_STYLE=Automatic',
    `DEVELOPMENT_TEAM=${opts.teamId}`,
    '-allowProvisioningUpdates',
    'archive',
  ];
}

/** Construct `xcodebuild -exportArchive` arguments to upload to TestFlight. */
export function buildExportArgs(opts, paths = PATHS) {
  const args = [
    '-exportArchive',
    '-archivePath', paths.archivePath,
    '-exportPath', paths.exportPath,
    '-exportOptionsPlist', paths.exportOptionsPlist,
    '-allowProvisioningUpdates',
  ];
  return appendAuthArgs(args, opts);
}

function runCmd(cmd, args, { dryRun = false, capture = false } = {}) {
  const rendered = [cmd, ...args.map((a) => (a.includes(' ') ? `"${a}"` : a))].join(' ');
  if (dryRun) {
    console.log(`  [dry-run] $ ${rendered}`);
    return '';
  }
  if (!capture) console.log(`  $ ${rendered}`);
  return execFileSync(cmd, args, {
    cwd: ROOT_DIR,
    env: withCargoEnv({ GUITARIST_NATIVE_CPU: '0' }),
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
}

function readPlistValue(plistPath, key) {
  return runCmd('plutil', ['-extract', key, 'raw', plistPath], { capture: true }).trim();
}

function runPreflightChecks(opts, paths = PATHS) {
  for (const [label, filePath] of [
    ['Xcode project', paths.project],
    ['iOS Info.plist', paths.infoPlist],
    ['Privacy manifest', paths.privacyManifest],
    ['1024x1024 App Store icon', paths.appStoreIcon],
  ]) {
    if (!existsSync(filePath)) {
      throw new Error(`Missing required ${label}: ${filePath}`);
    }
  }
  if (opts.apiKeyPath && !existsSync(resolve(opts.apiKeyPath))) {
    throw new Error(`App Store Connect API key file not found: ${resolve(opts.apiKeyPath)}`);
  }
  const sipsOut = runCmd('sips', ['-g', 'hasAlpha', paths.appStoreIcon], { capture: true });
  if (!/hasAlpha:\s*no\b/i.test(sipsOut)) {
    throw new Error(`App Store icon must be opaque (no alpha channel): ${paths.appStoreIcon}`);
  }
  const encryptionFlag = readPlistValue(paths.infoPlist, 'ITSAppUsesNonExemptEncryption');
  if (encryptionFlag !== 'false') {
    throw new Error(`Expected ITSAppUsesNonExemptEncryption=false in ${paths.infoPlist}`);
  }
}

function verifyArchiveBundle(opts, paths = PATHS) {
  const appPath = resolve(paths.archivePath, 'Products/Applications/Guitarist Tools.app');
  const plistPath = resolve(appPath, 'Info.plist');
  if (!existsSync(plistPath)) {
    throw new Error(`Archived app Info.plist not found at ${plistPath}`);
  }
  const checks = [
    ['CFBundleIdentifier', EXPECTED_BUNDLE_ID],
    ['CFBundleShortVersionString', opts.version],
    ['CFBundleVersion', opts.buildNumber],
    ['ITSAppUsesNonExemptEncryption', 'false'],
    ['DTPlatformName', 'iphoneos'],
  ];
  for (const [key, expected] of checks) {
    const actual = readPlistValue(plistPath, key);
    if (actual !== expected) {
      throw new Error(`Archived Info.plist ${key}="${actual}", expected "${expected}".`);
    }
  }
  for (const rel of ['assets/app.html', 'PrivacyInfo.xcprivacy']) {
    if (!existsSync(resolve(appPath, rel))) {
      throw new Error(`Archived app missing required bundle resource: ${rel}`);
    }
  }
  console.log(`  Verified archive: ${EXPECTED_BUNDLE_ID} v${opts.version} (${opts.buildNumber})`);
}

function printHelp() {
  console.log(`
Guitarist Tools — iOS TestFlight Archive & Upload

Usage:
  npm run tauri:ios:testflight -- --team-id <TEAM_ID> [options]
  APPLE_TEAM_ID=<TEAM_ID> npm run tauri:ios:testflight

Options:
  --team-id ID           Apple Developer Team ID (or APPLE_TEAM_ID env var)
  --version X.Y.Z        Marketing version (defaults to package.json)
  --build-number N       Strictly increasing CFBundleVersion (defaults to UTC YYYYMMDDHHMM)
  --archive-only         Build signed .xcarchive without uploading
  --unsigned             Build unsigned Release .xcarchive to verify compilation locally
  --open                 Open the resulting .xcarchive in Xcode Organizer
  --api-key ID           Optional App Store Connect API Key ID (or APPLE_API_KEY)
  --api-issuer UUID      Optional App Store Connect API Issuer ID (or APPLE_API_ISSUER)
  --api-key-path PATH    Optional AuthKey_<ID>.p8 path (or APPLE_API_KEY_PATH)
  --dry-run, -n          Preview commands without building or uploading
  --help, -h             Show this help message
`.trim());
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  validateOptions(opts);

  console.log(
    `Guitarist Tools iOS TestFlight — v${opts.version} (build ${opts.buildNumber})${
      opts.unsigned ? ' [UNSIGNED CHECK]' : ''
    }${opts.dryRun ? ' [DRY RUN]' : ''}`,
  );

  if (!opts.dryRun) {
    console.log('\n1. Running App Store Connect preflight checks...');
    runPreflightChecks(opts);
    mkdirSync(BUILD_DIR, { recursive: true });
    rmSync(PATHS.archivePath, { recursive: true, force: true });
    rmSync(PATHS.exportPath, { recursive: true, force: true });
  }

  console.log('\n2. Building Release iOS .xcarchive...');
  runCmd('xcodebuild', buildArchiveArgs(opts), { dryRun: opts.dryRun });

  if (!opts.dryRun) {
    console.log('\n3. Verifying archive contents & Info.plist...');
    verifyArchiveBundle(opts);
  }

  if (opts.archiveOnly) {
    console.log(`\nArchive ready: ${PATHS.archivePath}`);
    if (opts.openArchive) runCmd('open', [PATHS.archivePath], { dryRun: opts.dryRun });
    return;
  }

  const exportPlist = buildExportOptionsPlist(opts.teamId);
  if (opts.dryRun) {
    console.log(`\n4. [dry-run] ExportOptions.plist:\n${exportPlist}`);
  } else {
    writeFileSync(PATHS.exportOptionsPlist, exportPlist, 'utf8');
  }

  console.log('\n4. Uploading archive to App Store Connect / TestFlight...');
  runCmd('xcodebuild', buildExportArgs(opts), { dryRun: opts.dryRun });
  console.log('\nUpload complete! Check App Store Connect -> TestFlight in ~5-15 minutes.');
  if (opts.openArchive) runCmd('open', [PATHS.archivePath], { dryRun: opts.dryRun });
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  try {
    main();
  } catch (err) {
    console.error(`\nTestFlight build failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
