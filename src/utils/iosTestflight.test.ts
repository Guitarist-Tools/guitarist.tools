import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildArchiveArgs,
  buildExportArgs,
  buildExportOptionsPlist,
  formatDefaultBuildNumber,
  parseArgs,
  validateOptions,
// @ts-expect-error Node ESM build script without ambient .d.ts declaration
} from '../../scripts/ios-testflight.mjs';

const REPO_ROOT = resolve(process.cwd());
const TEST_TEAM_ID = 'TEAM123456';

describe('ios-testflight script (scripts/ios-testflight.mjs)', () => {
  it('formats a 12-digit UTC build number', () => {
    const fixedDate = new Date(Date.UTC(2026, 11, 27, 9, 5));
    expect(formatDefaultBuildNumber(fixedDate)).toBe('202612270905');
  });

  it('parses CLI flags and environment defaults cleanly and rejects malformed flags', () => {
    const opts = parseArgs(
      ['--team-id', TEST_TEAM_ID, '--build-number=42', '--archive-only', '--open'],
      { APPLE_API_KEY: 'KEY1234567' },
      '2.44.0',
    );
    expect(opts.teamId).toBe(TEST_TEAM_ID);
    expect(opts.version).toBe('2.44.0');
    expect(opts.buildNumber).toBe('42');
    expect(opts.archiveOnly).toBe(true);
    expect(opts.openArchive).toBe(true);
    expect(opts.apiKey).toBe('KEY1234567');

    expect(() => parseArgs(['--team-id'], {}, '2.44.0')).toThrow(/requires a value/);
    expect(() => parseArgs(['--unknown-flag'], {}, '2.44.0')).toThrow(/Unknown flag/);
  });

  it('validates team ID, version, build number, platform, and API auth completeness', () => {
    const valid = parseArgs(['--team-id', TEST_TEAM_ID, '--build-number', '100'], {}, '2.44.0');
    expect(() => validateOptions(valid, 'darwin')).not.toThrow();
    expect(() => validateOptions(valid, 'linux')).toThrow(/macOS/);

    const missingTeam = parseArgs(['--build-number', '100'], {}, '2.44.0');
    expect(() => validateOptions(missingTeam, 'darwin')).toThrow(/Missing Apple Team ID/);

    const badTeam = parseArgs(['--team-id', 'bad'], {}, '2.44.0');
    expect(() => validateOptions(badTeam, 'darwin')).toThrow(/Invalid Apple Team ID/);

    const badVersion = parseArgs(['--team-id', TEST_TEAM_ID, '--version', 'v2.44'], {}, '2.44.0');
    expect(() => validateOptions(badVersion, 'darwin')).toThrow(/Invalid --version/);

    const badBuild = parseArgs(['--team-id', TEST_TEAM_ID, '--build-number', 'abc'], {}, '2.44.0');
    expect(() => validateOptions(badBuild, 'darwin')).toThrow(/Invalid --build-number/);

    const unsigned = parseArgs(['--unsigned'], {}, '2.44.0');
    expect(() => validateOptions(unsigned, 'darwin')).not.toThrow();

    const partialApi = parseArgs(['--team-id', TEST_TEAM_ID, '--api-key=ABC'], {}, '2.44.0');
    expect(() => validateOptions(partialApi, 'darwin')).toThrow(/requires all three/);
  });

  it('generates app-store-connect upload ExportOptions.plist and xcodebuild arguments', () => {
    const plist = buildExportOptionsPlist(TEST_TEAM_ID);
    expect(plist).toContain('<string>app-store-connect</string>');
    expect(plist).toContain('<string>upload</string>');
    expect(plist).toContain('<string>automatic</string>');
    expect(plist).toContain(`<string>${TEST_TEAM_ID}</string>`);
    expect(() => buildExportOptionsPlist('<invalid>')).toThrow(/Invalid Apple Team ID/);

    const signedOpts = parseArgs(['--team-id', TEST_TEAM_ID, '--build-number', '202612272100'], {}, '2.44.0');
    const archiveArgs = buildArchiveArgs(signedOpts);
    expect(archiveArgs).toContain(`DEVELOPMENT_TEAM=${TEST_TEAM_ID}`);
    expect(archiveArgs).toContain('MARKETING_VERSION=2.44.0');
    expect(archiveArgs).toContain('CURRENT_PROJECT_VERSION=202612272100');
    expect(archiveArgs).toContain('-allowProvisioningUpdates');

    const rawKeyPath = '/tmp/AuthKey_KEY1234567.p8';
    const expectedKeyPath = resolve(rawKeyPath);
    const apiOpts = parseArgs(
      [
        '--team-id', TEST_TEAM_ID,
        '--api-key=KEY1234567',
        '--api-issuer=11111111-2222-3333-4444-555555555555',
        `--api-key-path=${rawKeyPath}`,
      ],
      {},
      '2.44.0',
    );
    expect(buildArchiveArgs(apiOpts)).toEqual(
      expect.arrayContaining([
        '-authenticationKeyPath', expectedKeyPath,
        '-authenticationKeyID', 'KEY1234567',
        '-authenticationKeyIssuerID', '11111111-2222-3333-4444-555555555555',
      ]),
    );
    expect(buildExportArgs(apiOpts)).toEqual(
      expect.arrayContaining([
        '-exportArchive',
        '-authenticationKeyPath', expectedKeyPath,
        '-authenticationKeyID', 'KEY1234567',
        '-authenticationKeyIssuerID', '11111111-2222-3333-4444-555555555555',
      ]),
    );

    const unsignedArgs = buildArchiveArgs(parseArgs(['--unsigned'], {}, '2.44.0'));
    expect(unsignedArgs).toContain('CODE_SIGNING_ALLOWED=NO');

    const exportArgs = buildExportArgs(signedOpts);
    expect(exportArgs).toContain('-exportArchive');
    expect(exportArgs).toContain('-allowProvisioningUpdates');
  });

  it('ships TestFlight-compliant Info.plist and PrivacyInfo.xcprivacy in the repo', () => {
    const infoPlist = readFileSync(
      resolve(REPO_ROOT, 'src-tauri/gen/apple/guitarist-tools-desktop_iOS/Info.plist'),
      'utf8',
    );
    expect(infoPlist).toContain('<key>ITSAppUsesNonExemptEncryption</key>');
    expect(infoPlist).toContain('<false/>');
    expect(infoPlist).toContain('$(MARKETING_VERSION)');
    expect(infoPlist).toContain('$(CURRENT_PROJECT_VERSION)');

    const privacyPath = resolve(REPO_ROOT, 'src-tauri/gen/apple/guitarist-tools-desktop_iOS/PrivacyInfo.xcprivacy');
    expect(existsSync(privacyPath)).toBe(true);
    const privacy = readFileSync(privacyPath, 'utf8');
    expect(privacy).toContain('NSPrivacyAccessedAPICategoryFileTimestamp');
    expect(privacy).toContain('NSPrivacyAccessedAPICategorySystemBootTime');
    expect(privacy).toContain('NSPrivacyAccessedAPICategoryUserDefaults');
  });
});
