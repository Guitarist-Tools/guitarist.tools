#!/usr/bin/env node
/**
 * Extracts and categorizes all commits since the latest vX.Y.Z release tag
 * for guitarist.tools release note generation.
 *
 * Usage:
 *   node .agents/skills/release-changelog-extractor/scripts/extract-release-commits.mjs [--since <tag>] [--to <ref>] [--json]
 */

import { execFileSync } from 'node:child_process';

const SEMVER_TAG_RE = /^v\d+\.\d+\.\d+$/;
const FIELD_SEP = '\x1f';
const RECORD_SEP = '\x1e';

function parseArgs(argv) {
  let since = '';
  let to = 'HEAD';
  let asJson = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--since' && argv[i + 1]) {
      since = argv[++i];
    } else if (arg === '--to' && argv[i + 1]) {
      to = argv[++i];
    } else if (arg === '--json') {
      asJson = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: extract-release-commits.mjs [--since <tag>] [--to <ref>] [--json]');
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  return { since, to, asJson };
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function resolveLatestTag() {
  const tags = git(['tag', '--sort=-version:refname'])
    .split('\n')
    .map((t) => t.trim())
    .filter((t) => SEMVER_TAG_RE.test(t));
  return tags[0] ?? '';
}

function classifyCommit(subject, files) {
  const lower = subject.toLowerCase();
  if (/^chore\(release\):/.test(lower)) return 'release';
  if (/^feat(\(|:)/.test(lower) || /\badd\b|\bintroduce\b/.test(lower)) return 'features';
  if (/^perf(\(|:)/.test(lower)) return 'performance';
  if (/^fix(\(|:)/.test(lower) || /\bfix(es|ed)?\b|\bprevent\b|\bresolve\b/.test(lower)) {
    return 'fixes';
  }
  if (
    /^ci(\(|:)|^build(\(|:)/.test(lower) ||
    files.every((f) => f.startsWith('.github/') || f.startsWith('scripts/') || f === 'shell.nix')
  ) {
    return 'packaging';
  }
  if (/^docs(\(|:)/.test(lower) || files.every((f) => f.endsWith('.md'))) return 'docs';
  if (files.some((f) => f.startsWith('src-tauri/src/audio/') || f.includes('recording_audio'))) {
    return 'audio';
  }
  return 'other';
}

function detectAreas(files) {
  const areas = new Set();
  for (const file of files) {
    if (file.startsWith('src-tauri/src/audio/rig/')) areas.add('rig-live');
    else if (file.startsWith('src-tauri/src/audio/') || file.includes('recording_audio')) {
      areas.add('rust-audio');
    } else if (file.startsWith('src-tauri/')) areas.add('desktop-rust');
    else if (file.startsWith('src/tracks/')) areas.add('songs-studio');
    else if (file.startsWith('src/components/tab') || file.includes('tabBuilder')) areas.add('tabs');
    else if (file.startsWith('src/components/rig/') || file.includes('pedalboard')) areas.add('rig');
    else if (file.startsWith('src/i18n/')) areas.add('i18n');
    else if (file.startsWith('src/landing/')) areas.add('landing');
    else if (file.startsWith('src/pages/Settings') || file.startsWith('src/components/settings/')) {
      areas.add('settings');
    } else if (file.startsWith('src/')) areas.add('web-ui');
    else if (file.startsWith('.github/') || file.startsWith('scripts/')) areas.add('ci-release');
  }
  return [...areas].sort();
}

function loadCommits(range) {
  const raw = git([
    'log',
    range,
    `--format=%H${FIELD_SEP}%h${FIELD_SEP}%ad${FIELD_SEP}%an${FIELD_SEP}%s${FIELD_SEP}%b${RECORD_SEP}`,
    '--date=short',
  ]);
  if (!raw) return [];

  return raw
    .split(RECORD_SEP)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const [hash = '', shortHash = '', date = '', author = '', subject = '', body = ''] =
        chunk.split(FIELD_SEP);
      const filesRaw = git(['diff-tree', '--no-commit-id', '--name-only', '-r', hash]);
      const files = filesRaw ? filesRaw.split('\n').filter(Boolean) : [];
      const prMatches = [...`${subject}\n${body}`.matchAll(/#(\d+)/g)].map((m) => `#${m[1]}`);
      return {
        hash,
        shortHash,
        date,
        author,
        subject: subject.trim(),
        body: body.trim(),
        prs: [...new Set(prMatches)],
        filesCount: files.length,
        areas: detectAreas(files),
        category: classifyCommit(subject.trim(), files),
      };
    });
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const since = opts.since || resolveLatestTag();
  if (!since) {
    console.error('Could not locate a previous vX.Y.Z tag. Pass --since <commit-or-tag>.');
    process.exit(1);
  }

  const range = `${since}..${opts.to}`;
  const commits = loadCommits(range).filter((c) => c.category !== 'release');
  const grouped = {
    features: commits.filter((c) => c.category === 'features'),
    fixes: commits.filter((c) => c.category === 'fixes'),
    performance: commits.filter((c) => c.category === 'performance'),
    audio: commits.filter((c) => c.category === 'audio'),
    packaging: commits.filter((c) => c.category === 'packaging'),
    docs: commits.filter((c) => c.category === 'docs'),
    other: commits.filter((c) => c.category === 'other'),
  };

  const recommendedBump = grouped.features.length > 0 ? 'minor' : 'patch';
  const summary = { since, to: opts.to, totalCommits: commits.length, recommendedBump, grouped };

  if (opts.asJson) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  console.log(`Release range: ${range}`);
  console.log(`Total non-release commits: ${commits.length}`);
  console.log(`Recommended semver bump: ${recommendedBump}`);

  if (commits.length === 0) {
    console.log('\nNo unreleased commits found.');
    return;
  }

  const sections = [
    ['New Features', grouped.features],
    ['Bug Fixes', grouped.fixes],
    ['Performance', grouped.performance],
    ['Audio & DSP', grouped.audio],
    ['Packaging & CI', grouped.packaging],
    ['Docs', grouped.docs],
    ['Other Changes', grouped.other],
  ];

  for (const [title, list] of sections) {
    if (list.length === 0) continue;
    console.log(`\n## ${title} (${list.length})`);
    for (const c of list) {
      const prTag = c.prs.length > 0 ? ` [${c.prs.join(', ')}]` : '';
      const areaTag = c.areas.length > 0 ? ` (${c.areas.join(', ')})` : '';
      console.log(`- ${c.shortHash} ${c.subject}${prTag}${areaTag} — ${c.filesCount} file(s)`);
    }
  }
}

try {
  main();
} catch (err) {
  console.error(`Failed to extract release commits: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
