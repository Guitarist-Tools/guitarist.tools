import { describe, expect, it } from 'vitest';
// @ts-expect-error Node ESM CI script without ambient .d.ts declaration
import { classifyCiChanges, MAX_SAFE_PR_FILES } from '../../scripts/ci-detect-changes.mjs';

describe('classifyCiChanges', () => {
  it('always runs full suite on push, merge_group, and workflow_call', () => {
    for (const eventName of ['push', 'merge_group', 'workflow_call', 'workflow_dispatch']) {
      expect(
        classifyCiChanges({ eventName, files: ['src/App.tsx'] }),
      ).toEqual({
        rust: true,
        python: true,
        reason: `full-suite (${eventName})`,
      });
    }
  });

  it('skips standalone Rust and Python on frontend, test, locale, and docs PRs', () => {
    expect(
      classifyCiChanges({
        eventName: 'pull_request',
        files: [
          'src/components/tabs/TabPlayer.tsx',
          'src/i18n/locales/en.ts',
          'e2e/mobile-tab-player.spec.ts',
          'docs/EXERCISES.md',
          'package.json',
          'package-lock.json',
        ],
      }),
    ).toEqual({
      rust: false,
      python: false,
      reason: 'frontend-only',
    });
  });

  it('skips Python tracks-engine only on pure 4-file release version bump pushes', () => {
    expect(
      classifyCiChanges({
        eventName: 'push',
        files: [
          'package.json',
          'src-tauri/tauri.conf.json',
          'src-tauri/Cargo.toml',
          'src-tauri/Cargo.lock',
        ],
      }),
    ).toEqual({
      rust: true,
      python: false,
      reason: 'release-version-bump (push)',
    });

    expect(
      classifyCiChanges({
        eventName: 'push',
        files: [
          'package.json',
          'src-tauri/tauri.conf.json',
          'src-tauri/Cargo.toml',
          'src-tauri/Cargo.lock',
          'src-tauri/tracks-engine/app/main.py',
        ],
      }),
    ).toEqual({
      rust: true,
      python: true,
      reason: 'full-suite (push)',
    });
  });

  it('triggers Rust checks (and skips Python) for src-tauri Rust, Cargo, crates, bundled NAM models, and toolchain edits', () => {
    const rustOnlyFiles = [
      'src-tauri/src/audio/engine.rs',
      'src-tauri/Cargo.toml',
      'src-tauri/tauri.conf.json',
      'crates/rig-core/src/mobile_audio.rs',
      'crates/rig/Cargo.lock',
      'public/nam/models/builtin-clean.nam',
      'rustfmt.toml',
      'rust-toolchain.toml',
      '.cargo/config.toml',
      'scripts/fetch-sidecars.mjs',
      'scripts/package-windows-portable.mjs',
      'scripts/runtime-pack-hash.mjs',
    ];

    for (const file of rustOnlyFiles) {
      expect(
        classifyCiChanges({ eventName: 'pull_request', files: ['src/App.tsx', file] }),
      ).toEqual({
        rust: true,
        python: false,
        reason: 'rust-changes',
      });
    }
  });

  it('triggers both Rust and Python for tracks-engine dependency manifests asserted by Rust tests', () => {
    for (const file of [
      'src-tauri/tracks-engine/requirements.txt',
      'src-tauri/tracks-engine/pyproject.toml',
    ]) {
      expect(
        classifyCiChanges({ eventName: 'pull_request', files: [file] }),
      ).toEqual({
        rust: true,
        python: true,
        reason: 'rust+python-changes',
      });
    }
  });

  it('triggers Python checks (and skips Rust) for tracks-engine and jam-engine edits', () => {
    for (const file of [
      'src-tauri/tracks-engine/app/routes/transcription.py',
      'src-tauri/jam-engine/tests/test_jam.py',
    ]) {
      expect(
        classifyCiChanges({ eventName: 'pull_request', files: ['src/App.tsx', file] }),
      ).toEqual({
        rust: false,
        python: true,
        reason: 'python-changes',
      });
    }
  });

  it('triggers both Rust and Python when both subsystems or ci.yml change', () => {
    expect(
      classifyCiChanges({
        eventName: 'pull_request',
        files: ['src-tauri/src/lib.rs', 'src-tauri/tracks-engine/app/main.py'],
      }),
    ).toEqual({
      rust: true,
      python: true,
      reason: 'rust+python-changes',
    });

    expect(
      classifyCiChanges({
        eventName: 'pull_request',
        files: ['.github/workflows/ci.yml'],
      }),
    ).toEqual({
      rust: true,
      python: true,
      reason: 'full-suite (.github/workflows/ci.yml)',
    });

    expect(
      classifyCiChanges({
        eventName: 'pull_request',
        files: ['scripts/ci-detect-changes.mjs'],
      }),
    ).toEqual({
      rust: true,
      python: true,
      reason: 'full-suite (scripts/ci-detect-changes.mjs)',
    });
  });

  it('fails safe to full suite when file list is missing, empty, truncated, or >= 300 files', () => {
    expect(classifyCiChanges({ eventName: 'pull_request', files: null }).rust).toBe(true);
    expect(classifyCiChanges({ eventName: 'pull_request', files: [] }).python).toBe(true);
    expect(
      classifyCiChanges({ eventName: 'pull_request', files: ['src/App.tsx'], truncated: true }),
    ).toEqual({
      rust: true,
      python: true,
      reason: 'full-suite (pr-files-truncated)',
    });

    const largeList = Array.from({ length: MAX_SAFE_PR_FILES }, (_, i) => `src/f${i}.ts`);
    expect(classifyCiChanges({ eventName: 'pull_request', files: largeList })).toEqual({
      rust: true,
      python: true,
      reason: 'full-suite (large-pr)',
    });
  });

  it('normalizes Windows backslashes and leading ./ prefixes', () => {
    expect(
      classifyCiChanges({
        eventName: 'pull_request',
        files: ['.\\src-tauri\\tracks-engine\\app\\main.py'],
      }),
    ).toEqual({
      rust: false,
      python: true,
      reason: 'python-changes',
    });
  });
});
