#!/usr/bin/env node
/**
 * Publishes audit before/after PNG screenshots to an orphan `audit-assets` branch
 * via an isolated git worktree so GitHub PR descriptions render inline images
 * without adding binary files to `main`.
 *
 * Usage:
 *   node .agents/skills/periodic-app-audit-fix-release/scripts/publish-audit-screenshots.mjs \
 *     --dir /abs/path/to/screenshots --run-id 2026-12-12-1230 [--dry-run] [--json]
 */

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '../../../..');
const ASSETS_BRANCH = 'audit-assets';

function parseArgs(argv) {
  let dir = '';
  let runId = '';
  let dryRun = false;
  let asJson = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dir') dir = argv[++i] ?? '';
    else if (arg === '--run-id') runId = argv[++i] ?? '';
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--json') asJson = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (!dir) throw new Error('Missing required --dir <screenshots-directory>');
  if (!runId || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(runId) || runId.includes('..')) {
    throw new Error(
      'Missing or invalid --run-id (must start with alphanumeric, contain only [a-zA-Z0-9._-], and not contain "..")',
    );
  }
  return { dir: resolve(dir), runId, dryRun, asJson };
}

function git(args, cwd = ROOT_DIR) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function parseRepoInfo() {
  try {
    const canonical = execFileSync('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const parts = canonical.split('/');
    if (parts.length === 2 && parts[0] && parts[1]) {
      return { owner: parts[0], repo: parts[1] };
    }
  } catch {
    // Fall back to parsing git origin remote URL.
  }

  const remoteUrl = git(['remote', 'get-url', 'origin']);
  const match = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/i.exec(remoteUrl);
  if (!match) {
    throw new Error(`Could not parse GitHub owner/repo from origin URL: ${remoteUrl}`);
  }
  return { owner: match[1], repo: match[2] };
}

function listPngFiles(dirPath) {
  if (!existsSync(dirPath)) {
    throw new Error(`Screenshots directory does not exist: ${dirPath}`);
  }
  return readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.png'))
    .map((entry) => entry.name)
    .sort();
}

function remoteBranchExists(branchName) {
  const out = git(['ls-remote', '--heads', 'origin', `refs/heads/${branchName}`]);
  return out.length > 0;
}

function publishToWorktree(srcDir, files, runId) {
  const tempWorktree = mkdtempSync(join(tmpdir(), 'gt-audit-assets-'));
  const tempOrphanBranch = `tmp-audit-assets-${Date.now()}`;
  let createdOrphanBranch = false;

  try {
    if (remoteBranchExists(ASSETS_BRANCH)) {
      git(['fetch', 'origin', `refs/heads/${ASSETS_BRANCH}`]);
      git(['worktree', 'add', '--detach', tempWorktree, 'FETCH_HEAD']);
    } else {
      git(['worktree', 'add', '--orphan', '-b', tempOrphanBranch, tempWorktree]);
      createdOrphanBranch = true;
    }

    const destDir = join(tempWorktree, runId);
    mkdirSync(destDir, { recursive: true });
    for (const file of files) {
      copyFileSync(join(srcDir, file), join(destDir, file));
    }

    git(['add', '--', runId], tempWorktree);
    const staged = git(['diff', '--cached', '--name-only'], tempWorktree);
    if (staged) {
      git(['commit', '-m', `chore(audit-assets): upload screenshots for ${runId}`], tempWorktree);
      git(['push', 'origin', `HEAD:refs/heads/${ASSETS_BRANCH}`], tempWorktree);
    }
  } finally {
    try {
      git(['worktree', 'remove', '--force', tempWorktree]);
    } catch {
      rmSync(tempWorktree, { recursive: true, force: true });
      try {
        git(['worktree', 'prune']);
      } catch {
        // Best-effort prune after manual temp worktree removal.
      }
    }
    if (createdOrphanBranch) {
      try {
        git(['branch', '-D', tempOrphanBranch]);
      } catch {
        // Ignore if orphan branch was never committed.
      }
    }
  }
}

function main() {
  const { dir, runId, dryRun, asJson } = parseArgs(process.argv.slice(2));
  const files = listPngFiles(dir);
  const { owner, repo } = parseRepoInfo();

  if (files.length === 0) {
    const empty = { branch: ASSETS_BRANCH, runId, uploaded: [] };
    process.stdout.write(asJson ? `${JSON.stringify(empty, null, 2)}\n` : 'No PNG screenshots found to publish.\n');
    return;
  }

  if (!dryRun) {
    publishToWorktree(dir, files, runId);
  }

  const uploaded = files.map((file) => ({
    file,
    url: `https://raw.githubusercontent.com/${owner}/${repo}/${ASSETS_BRANCH}/${runId}/${encodeURIComponent(file)}`,
  }));

  if (asJson) {
    process.stdout.write(`${JSON.stringify({ branch: ASSETS_BRANCH, runId, dryRun, uploaded }, null, 2)}\n`);
    return;
  }

  const lines = [
    `${dryRun ? '[dry-run] ' : ''}Published ${uploaded.length} screenshot(s) to branch "${ASSETS_BRANCH}/${runId}":`,
    ...uploaded.map((item) => `  - ${item.file}: ${item.url}`),
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

try {
  main();
} catch (error) {
  process.stderr.write(`publish-audit-screenshots failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
