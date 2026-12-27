import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyCiChanges,
  DESKTOP_E2E_MATRIX_LEGS,
  E2E_SHARD_COUNT,
  getE2eShardForSpec,
  listE2eSpecsForShard,
  MAX_SAFE_PR_FILES,
  planCiJobs,
  PYTHON_JOB_NAME,
  RUST_MATRIX_LEGS,
  SECURITY_JOB_NAME,
  summarizeFilesImpact,
  WEB_JOB_NAME,
  // @ts-expect-error Node ESM CI script without ambient .d.ts declaration
} from '../../scripts/ci-detect-changes.mjs';

const ALL_GREEN_PR_JOBS = [
  WEB_JOB_NAME,
  SECURITY_JOB_NAME,
  PYTHON_JOB_NAME,
  ...RUST_MATRIX_LEGS.map((l: { jobName: string }) => l.jobName),
  ...DESKTOP_E2E_MATRIX_LEGS.map((l: { jobName: string }) => l.jobName),
  'E2E, A11y & Design Consistency (1/3)',
  'E2E, A11y & Design Consistency (2/3)',
  'E2E, A11y & Design Consistency (3/3)',
];

describe('classifyCiChanges', () => {
  it('always runs full suite on push, merge_group, and workflow_call', () => {
    for (const eventName of ['push', 'merge_group', 'workflow_call', 'workflow_dispatch']) {
      expect(classifyCiChanges({ eventName, files: ['src/App.tsx'] })).toEqual({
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
      expect(classifyCiChanges({ eventName: 'pull_request', files: [file] })).toEqual({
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

describe('deterministic FNV-1a E2E sharding', () => {
  it('partitions all real e2e/*.spec.ts files cleanly across 3 non-empty disjoint shards', () => {
    const e2eDir = resolve(process.cwd(), 'e2e');
    const allSpecs = readdirSync(e2eDir)
      .filter((name) => name.endsWith('.spec.ts'))
      .map((name) => `e2e/${name}`)
      .sort();

    expect(allSpecs.length).toBeGreaterThan(20);

    const seen = new Map<string, number>();
    const combined: string[] = [];

    for (let shard = 1; shard <= E2E_SHARD_COUNT; shard += 1) {
      const bucket = listE2eSpecsForShard(allSpecs, shard, E2E_SHARD_COUNT);
      expect(bucket.length).toBeGreaterThan(0);
      for (const spec of bucket) {
        expect(seen.has(spec), `duplicate spec ${spec} in shard ${shard}`).toBe(false);
        seen.set(spec, shard);
        combined.push(spec);
      }
    }

    expect(combined.sort()).toEqual(allSpecs);
  });

  it('produces identical shard assignments regardless of unrelated spec additions or path style', () => {
    const a = getE2eShardForSpec('e2e/studio-metronome.spec.ts');
    const b = getE2eShardForSpec('./e2e\\studio-metronome.spec.ts');
    expect(a).toBe(b);
    expect(a).toBeGreaterThanOrEqual(1);
    expect(a).toBeLessThanOrEqual(E2E_SHARD_COUNT);
  });
});

describe('planCiJobs incremental prior-green reuse', () => {
  const prBaseFiles = [
    'src/components/tuner/ChromaticTuner.tsx',
    'crates/rig-core/src/rig/asio.rs',
    'e2e/studio-metronome.spec.ts',
  ];

  it('handles the 4-commit PR #238 scenario cleanly', () => {
    // 1. Initial full PR run
    const run1 = planCiJobs({
      eventName: 'pull_request',
      prFiles: prBaseFiles,
      priorCandidates: [],
    });
    expect(run1.web).toBe(true);
    expect(run1.security).toBe(true);
    expect(run1.rust).toBe(true);
    expect(run1.rustLegs).toHaveLength(3);
    expect(run1.desktopE2e).toBe(true);
    expect(run1.desktopLegs).toHaveLength(2);
    expect(run1.e2e).toBe(true);
    expect(run1.e2eLegs).toHaveLength(3);
    expect(run1.python).toBe(false);

    // 2. Follow-up commit edits ONLY e2e/studio-metronome.spec.ts after full green run
    const metroShard = getE2eShardForSpec('e2e/studio-metronome.spec.ts');
    const run2 = planCiJobs({
      eventName: 'pull_request',
      prFiles: prBaseFiles,
      priorCandidates: [
        {
          sha: 'aaaaaaa1111111',
          greenJobs: ALL_GREEN_PR_JOBS,
          diffFiles: ['e2e/studio-metronome.spec.ts'],
        },
      ],
    });
    expect(run2.web).toBe(false);
    expect(run2.security).toBe(false);
    expect(run2.rust).toBe(false);
    expect(run2.python).toBe(false);
    expect(run2.desktopE2e).toBe(false);
    expect(run2.e2e).toBe(true);
    expect(run2.e2eLegs).toEqual([
      {
        shard: metroShard,
        label: `${metroShard}/3 · targeted`,
        specs: 'e2e/studio-metronome.spec.ts',
      },
    ]);

    // 3. Follow-up commit edits ONLY crates/rig-core/src/rig/asio.rs
    const run3 = planCiJobs({
      eventName: 'pull_request',
      prFiles: prBaseFiles,
      priorCandidates: [
        {
          sha: 'bbbbbbb2222222',
          greenJobs: ALL_GREEN_PR_JOBS,
          diffFiles: ['crates/rig-core/src/rig/asio.rs'],
        },
      ],
    });
    expect(run3.web).toBe(false);
    expect(run3.security).toBe(false);
    expect(run3.python).toBe(false);
    expect(run3.e2e).toBe(false);
    expect(run3.rust).toBe(true);
    expect(run3.rustLegs).toHaveLength(3);
    expect(run3.desktopE2e).toBe(true);
    expect(run3.desktopLegs).toHaveLength(2);

    // 4. Partial cancel scenario: Linux & Windows Rust green on latest, macOS cancelled;
    //    subsequent commit edits e2e/studio-metronome.spec.ts -> reruns only macOS Rust + targeted E2E shard!
    const run4 = planCiJobs({
      eventName: 'pull_request',
      prFiles: prBaseFiles,
      priorCandidates: [
        {
          sha: 'ccccccc3333333',
          greenJobs: [
            WEB_JOB_NAME,
            SECURITY_JOB_NAME,
            'Rust Checks (Linux (x64))',
            'Rust Checks (Windows (x64))',
            ...DESKTOP_E2E_MATRIX_LEGS.map((l: { jobName: string }) => l.jobName),
            'E2E, A11y & Design Consistency (1/3)',
            'E2E, A11y & Design Consistency (2/3)',
            'E2E, A11y & Design Consistency (3/3)',
          ],
          diffFiles: ['e2e/studio-metronome.spec.ts'],
        },
      ],
    });
    expect(run4.web).toBe(false);
    expect(run4.security).toBe(false);
    expect(run4.desktopE2e).toBe(false);
    expect(run4.rust).toBe(true);
    expect(run4.rustLegs.map((l: { os: string }) => l.os)).toEqual(['macos']);
    expect(run4.e2eLegs).toEqual([
      {
        shard: metroShard,
        label: `${metroShard}/3 · targeted`,
        specs: 'e2e/studio-metronome.spec.ts',
      },
    ]);
  });

  it('chains targeted E2E runs cleanly across distinct shards', () => {
    const specA = 'e2e/studio-metronome.spec.ts';
    const specB = 'e2e/landing.spec.ts';
    const shardA = getE2eShardForSpec(specA);
    const shardB = getE2eShardForSpec(specB);

    const plan = planCiJobs({
      eventName: 'pull_request',
      prFiles: ['src/App.tsx', specA, specB],
      priorCandidates: [
        // Older full run passed all 3 shards; specA & specB changed since then
        {
          sha: '1111111aaaaaaa',
          greenJobs: ALL_GREEN_PR_JOBS,
          diffFiles: [specA, specB],
        },
        // Newer targeted run already passed shardA; only specB changed since then
        {
          sha: '2222222bbbbbbb',
          greenJobs: [`E2E, A11y & Design Consistency (${shardA}/3 · targeted)`],
          diffFiles: shardA === shardB ? [] : [specB],
        },
      ],
    });

    if (shardA !== shardB) {
      expect(plan.e2eLegs).toEqual([
        { shard: shardB, label: `${shardB}/3 · targeted`, specs: specB },
      ]);
      expect(plan.reused.some((line: string) => line.startsWith(`E2E (${shardA}/3)`))).toBe(true);
    } else {
      expect(plan.e2e).toBe(false);
    }
  });

  it('runs only targeted E2E shards for pure E2E spec PRs', () => {
    const spec = 'e2e/polyphonic-tuner.spec.ts';
    const shard = getE2eShardForSpec(spec);
    const plan = planCiJobs({
      eventName: 'pull_request',
      prFiles: [spec],
      priorCandidates: [],
    });
    expect(plan.web).toBe(false);
    expect(plan.security).toBe(false);
    expect(plan.rust).toBe(false);
    expect(plan.python).toBe(false);
    expect(plan.desktopE2e).toBe(false);
    expect(plan.e2e).toBe(true);
    expect(plan.e2eLegs).toEqual([{ shard, label: `${shard}/3 · targeted`, specs: spec }]);
    expect(plan.reason).toContain('e2e-specs-only');
  });

  it('runs only Web Checks on docs-only PRs', () => {
    const plan = planCiJobs({
      eventName: 'pull_request',
      prFiles: ['docs/EXERCISES.md', 'README.md', '.agents/skills/pr-review/SKILL.md'],
      priorCandidates: [],
    });
    expect(plan.web).toBe(true);
    expect(plan.security).toBe(false);
    expect(plan.rust).toBe(false);
    expect(plan.python).toBe(false);
    expect(plan.desktopE2e).toBe(false);
    expect(plan.e2e).toBe(false);
    expect(plan.reason).toBe('docs-only');
  });

  it('fails safe to full suite when ci.yml changes or incremental diff is truncated', () => {
    const ciEdit = planCiJobs({
      eventName: 'pull_request',
      prFiles: ['.github/workflows/ci.yml'],
      priorCandidates: [
        { sha: 'aaaaaaa1111111', greenJobs: ALL_GREEN_PR_JOBS, diffFiles: ['.github/workflows/ci.yml'] },
      ],
    });
    expect(ciEdit.web).toBe(true);
    expect(ciEdit.security).toBe(true);
    expect(ciEdit.rust).toBe(true);
    expect(ciEdit.python).toBe(true);
    expect(ciEdit.desktopE2e).toBe(true);
    expect(ciEdit.e2eLegs).toHaveLength(3);

    const truncatedDiff = planCiJobs({
      eventName: 'pull_request',
      prFiles: ['src/App.tsx'],
      priorCandidates: [
        {
          sha: 'bbbbbbb2222222',
          greenJobs: ALL_GREEN_PR_JOBS,
          diffFiles: ['e2e/landing.spec.ts'],
          diffTruncated: true,
        },
      ],
    });
    expect(truncatedDiff.web).toBe(true);
    expect(truncatedDiff.security).toBe(true);
    expect(truncatedDiff.desktopE2e).toBe(true);
    expect(truncatedDiff.e2eLegs).toHaveLength(3);
  });

  it('never reuses prior green runs on non-PR events and always emits non-empty matrix JSON', () => {
    const pushPlan = planCiJobs({
      eventName: 'push',
      prFiles: ['src/App.tsx'],
      priorCandidates: [{ sha: 'aaaaaaa1111111', greenJobs: ALL_GREEN_PR_JOBS, diffFiles: [] }],
    });
    expect(pushPlan.web).toBe(true);
    expect(pushPlan.security).toBe(true);
    expect(pushPlan.rust).toBe(true);
    expect(pushPlan.python).toBe(true);
    expect(pushPlan.desktopE2e).toBe(true);
    expect(pushPlan.e2e).toBe(true);
    expect(pushPlan.reused).toEqual([]);

    const skippedRust = planCiJobs({
      eventName: 'pull_request',
      prFiles: ['src/App.tsx'],
      priorCandidates: [],
    });
    expect(skippedRust.rust).toBe(false);
    expect((JSON.parse(skippedRust.rustMatrixJson) as unknown[]).length).toBeGreaterThan(0);

    expect(summarizeFilesImpact(['crates/rig/src/main.rs']).desktopE2e).toBe(false);
    expect(summarizeFilesImpact(['crates/rig/src/main.rs']).rust).toBe(true);
  });
});
