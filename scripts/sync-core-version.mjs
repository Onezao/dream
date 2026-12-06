#!/usr/bin/env node
/**
 * (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
 *
 * Checks or synchronizes @topeetop/dream-core version across dream-core, dream-backend,
 * dream-worker, and root package-lock.json whenever dream-core TS sources or package
 * metadata changed since the last core version bump.
 *
 * Usage:
 *   node scripts/sync-core-version.mjs --check [--quiet]
 *   node scripts/sync-core-version.mjs --sync [--no-lock] [--quiet]
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE_PKG_REL = 'dream-core/package.json';
const BACKEND_PKG_REL = 'dream-backend/package.json';
const WORKER_PKG_REL = 'dream-worker/package.json';
const LOCK_REL = 'package-lock.json';
const CORE_DEP_NAME = '@topeetop/dream-core';

function parseArgs(argv) {
  let mode = 'check';
  let quiet = false;
  let updateLock = true;
  for (const arg of argv) {
    if (arg === '--sync') {
      mode = 'sync';
    } else if (arg === '--check') {
      mode = 'check';
    } else if (arg === '--quiet') {
      quiet = true;
    } else if (arg === '--no-lock') {
      updateLock = false;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/sync-core-version.mjs [--check | --sync] [--no-lock] [--quiet]'
      );
      process.exit(0);
    } else {
      console.error(`❌ Unknown option: ${arg}`);
      process.exit(1);
    }
  }
  return { mode, quiet, updateLock };
}

function runGit(args) {
  return execFileSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

function tryRunGit(args) {
  try {
    return runGit(args);
  } catch {
    return null;
  }
}

function readJson(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const raw = fs.readFileSync(fullPath, 'utf8');
  return {
    fullPath,
    data: JSON.parse(raw),
    trailingNewline: raw.endsWith('\n') ? '\n' : '',
  };
}

function writeJson(fullPath, data, trailingNewline = '\n') {
  fs.writeFileSync(fullPath, `${JSON.stringify(data, null, 2)}${trailingNewline}`, 'utf8');
}

function readGitJson(commit, relPath) {
  const content = tryRunGit(['show', `${commit}:${relPath}`]);
  if (content === null) return null;
  try {
    return JSON.parse(content);
  } catch {
    return null;
  }
}

function parseSemver(version) {
  const match = String(version).trim().match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) {
    throw new Error(`Unsupported semver "${version}" (expected X.Y.Z).`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

function compareSemver(a, b) {
  const va = parseSemver(a);
  const vb = parseSemver(b);
  if (va.major !== vb.major) return va.major > vb.major ? 1 : -1;
  if (va.minor !== vb.minor) return va.minor > vb.minor ? 1 : -1;
  if (va.patch !== vb.patch) return va.patch > vb.patch ? 1 : -1;
  return 0;
}

function bumpPatch(version) {
  const { major, minor, patch } = parseSemver(version);
  return `${major}.${minor}.${patch + 1}`;
}

function stripVersion(pkg) {
  if (!pkg || typeof pkg !== 'object') return {};
  const clone = { ...pkg };
  delete clone.version;
  return clone;
}

function sortJsonKeys(value) {
  if (Array.isArray(value)) return value.map(sortJsonKeys);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = sortJsonKeys(value[key]);
    }
    return out;
  }
  return value;
}

function packageMetadataChanged(baselinePkg, workingPkg) {
  if (!baselinePkg) return true;
  const a = JSON.stringify(sortJsonKeys(stripVersion(baselinePkg)));
  const b = JSON.stringify(sortJsonKeys(stripVersion(workingPkg)));
  return a !== b;
}

function findCoreBaselineCommit() {
  const headPkg = readGitJson('HEAD', CORE_PKG_REL);
  if (!headPkg?.version) {
    return { commit: 'HEAD', pkg: headPkg };
  }
  const commitsRaw = tryRunGit(['log', '--format=%H', '--', CORE_PKG_REL]);
  if (!commitsRaw) {
    return { commit: 'HEAD', pkg: headPkg };
  }
  const commits = commitsRaw.split(/\r?\n/).filter(Boolean);
  let baselineCommit = commits[0] ?? 'HEAD';
  let baselinePkg = headPkg;

  for (const commit of commits) {
    const pkgAtCommit = readGitJson(commit, CORE_PKG_REL);
    if (!pkgAtCommit || pkgAtCommit.version !== headPkg.version) {
      break;
    }
    baselineCommit = commit;
    baselinePkg = pkgAtCommit;
  }
  return { commit: baselineCommit, pkg: baselinePkg };
}

function detectCoreChanges(baselineCommit, baselineCorePkg, workingCorePkg) {
  const pathsToCheck = [
    'dream-core/src',
    CORE_PKG_REL,
    'dream-core/tsup.config.ts',
    'dream-core/tsconfig.json',
  ];
  const diffRaw = tryRunGit(['diff', '--name-only', baselineCommit, '--', ...pathsToCheck]) ?? '';
  const untrackedRaw =
    tryRunGit([
      'ls-files',
      '--others',
      '--exclude-standard',
      '--',
      'dream-core/src',
      'dream-core/tsup.config.ts',
      'dream-core/tsconfig.json',
    ]) ?? '';

  const candidateFiles = new Set(
    [...diffRaw.split(/\r?\n/), ...untrackedRaw.split(/\r?\n/)].filter(Boolean)
  );

  const triggeredFiles = [];
  for (const relFile of [...candidateFiles].sort()) {
    if (relFile.startsWith('dream-core/src/') && relFile.endsWith('.ts')) {
      triggeredFiles.push(relFile);
    } else if (
      relFile === 'dream-core/tsup.config.ts' ||
      relFile === 'dream-core/tsconfig.json'
    ) {
      triggeredFiles.push(relFile);
    } else if (relFile === CORE_PKG_REL) {
      if (packageMetadataChanged(baselineCorePkg, workingCorePkg)) {
        triggeredFiles.push(`${CORE_PKG_REL} (metadata/dependencies)`);
      }
    }
  }
  return triggeredFiles;
}

function syncLockfile(targetCoreVersion, backendVersion, workerVersion, expectedDepRange) {
  const lockPath = path.join(ROOT, LOCK_REL);
  if (!fs.existsSync(lockPath)) return false;

  const beforeLock = fs.readFileSync(lockPath, 'utf8');

  // Prefer npm --offline lock refresh when local cache supports it; fall back to
  // deterministic workspace metadata patch if sandbox/network blocks registry resolution.
  try {
    execFileSync(
      'npm',
      ['install', '--package-lock-only', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'],
      { cwd: ROOT, stdio: 'ignore' }
    );
  } catch {
    // Offline npm may fail if external registry metadata is uncached; deterministic sync below keeps lock consistent.
  }

  const rawLock = fs.readFileSync(lockPath, 'utf8');
  const lockData = JSON.parse(rawLock);
  let mutated = rawLock !== beforeLock;

  const pkgEntries = lockData.packages ?? {};
  if (pkgEntries['dream-core'] && pkgEntries['dream-core'].version !== targetCoreVersion) {
    pkgEntries['dream-core'].version = targetCoreVersion;
    mutated = true;
  }
  if (pkgEntries['dream-backend']) {
    if (pkgEntries['dream-backend'].version !== backendVersion) {
      pkgEntries['dream-backend'].version = backendVersion;
      mutated = true;
    }
    if (
      pkgEntries['dream-backend'].dependencies &&
      pkgEntries['dream-backend'].dependencies[CORE_DEP_NAME] !== expectedDepRange
    ) {
      pkgEntries['dream-backend'].dependencies[CORE_DEP_NAME] = expectedDepRange;
      mutated = true;
    }
  }
  if (pkgEntries['dream-worker']) {
    if (pkgEntries['dream-worker'].version !== workerVersion) {
      pkgEntries['dream-worker'].version = workerVersion;
      mutated = true;
    }
    if (
      pkgEntries['dream-worker'].dependencies &&
      pkgEntries['dream-worker'].dependencies[CORE_DEP_NAME] !== expectedDepRange
    ) {
      pkgEntries['dream-worker'].dependencies[CORE_DEP_NAME] = expectedDepRange;
      mutated = true;
    }
  }

  if (mutated) {
    writeJson(lockPath, lockData, rawLock.endsWith('\n') ? '\n' : '');
  }
  return mutated;
}

function main() {
  const { mode, quiet, updateLock } = parseArgs(process.argv.slice(2));
  const core = readJson(CORE_PKG_REL);
  const backend = readJson(BACKEND_PKG_REL);
  const worker = readJson(WORKER_PKG_REL);

  const inGitRepo = tryRunGit(['rev-parse', '--is-inside-work-tree']) === 'true';

  let baselineCommit = 'HEAD';
  let baselineCorePkg = core.data;
  let headCorePkg = core.data;
  let triggeredFiles = [];

  if (inGitRepo) {
    const baseline = findCoreBaselineCommit();
    baselineCommit = baseline.commit;
    baselineCorePkg = baseline.pkg ?? core.data;
    headCorePkg = readGitJson('HEAD', CORE_PKG_REL) ?? core.data;
    triggeredFiles = detectCoreChanges(baselineCommit, baselineCorePkg, core.data);
  }

  const workingCoreVersion = core.data.version;
  const baselineCoreVersion = baselineCorePkg?.version ?? workingCoreVersion;
  const headCoreVersion = headCorePkg?.version ?? workingCoreVersion;

  const coreNeedsBump =
    triggeredFiles.length > 0 && compareSemver(workingCoreVersion, baselineCoreVersion) <= 0;
  const targetCoreVersion = coreNeedsBump ? bumpPatch(workingCoreVersion) : workingCoreVersion;
  const expectedDepRange = `^${targetCoreVersion}`;

  const backendDep = backend.data.dependencies?.[CORE_DEP_NAME];
  const workerDep = worker.data.dependencies?.[CORE_DEP_NAME];
  const backendDepMismatch = backendDep !== expectedDepRange;
  const workerDepMismatch = workerDep !== expectedDepRange;

  const coreAlreadyOrWillBeAheadOfHead = compareSemver(targetCoreVersion, headCoreVersion) > 0;
  const headBackendVersion =
    (inGitRepo ? readGitJson('HEAD', BACKEND_PKG_REL)?.version : null) ?? backend.data.version;
  const headWorkerVersion =
    (inGitRepo ? readGitJson('HEAD', WORKER_PKG_REL)?.version : null) ?? worker.data.version;

  const backendNeedsVersionBump =
    coreAlreadyOrWillBeAheadOfHead &&
    compareSemver(backend.data.version, headBackendVersion) <= 0;
  const workerNeedsVersionBump =
    coreAlreadyOrWillBeAheadOfHead &&
    compareSemver(worker.data.version, headWorkerVersion) <= 0;

  if (mode === 'check') {
    const issues = [];
    if (coreNeedsBump) {
      issues.push(
        `@topeetop/dream-core has changes since baseline ${baselineCommit.slice(0, 7)} (v${baselineCoreVersion}) without a version bump (${triggeredFiles.length} file(s): ${triggeredFiles.slice(0, 5).join(', ')}${triggeredFiles.length > 5 ? ', ...' : ''}).`
      );
    }
    if (backendDepMismatch) {
      issues.push(
        `dream-backend/package.json dependency "${CORE_DEP_NAME}" is "${backendDep ?? 'missing'}", expected "${expectedDepRange}".`
      );
    }
    if (workerDepMismatch) {
      issues.push(
        `dream-worker/package.json dependency "${CORE_DEP_NAME}" is "${workerDep ?? 'missing'}", expected "${expectedDepRange}".`
      );
    }

    if (issues.length > 0) {
      console.error('❌ @topeetop/dream-core version check failed:');
      for (const issue of issues) {
        console.error(`  - ${issue}`);
      }
      console.error('👉 Run "npm run core:sync" to bump and synchronize package versions.');
      process.exit(1);
    }

    if (!quiet) {
      const stateMsg =
        triggeredFiles.length > 0
          ? `already bumped ${baselineCoreVersion} -> ${workingCoreVersion}`
          : `unchanged since ${baselineCommit.slice(0, 7)} (${workingCoreVersion})`;
      console.log(
        `✅ @topeetop/dream-core version check passed (${stateMsg}; backend=${expectedDepRange}, worker=${expectedDepRange}).`
      );
    }
    return;
  }

  // --sync mode
  const updatedFiles = [];

  if (coreNeedsBump) {
    core.data.version = targetCoreVersion;
    writeJson(core.fullPath, core.data, core.trailingNewline || '\n');
    updatedFiles.push(`${CORE_PKG_REL} (${workingCoreVersion} -> ${targetCoreVersion})`);
  }

  let nextBackendVersion = backend.data.version;
  if (backendNeedsVersionBump || backendDepMismatch) {
    if (backendNeedsVersionBump) {
      nextBackendVersion = bumpPatch(backend.data.version);
      backend.data.version = nextBackendVersion;
    }
    backend.data.dependencies = backend.data.dependencies ?? {};
    backend.data.dependencies[CORE_DEP_NAME] = expectedDepRange;
    writeJson(backend.fullPath, backend.data, backend.trailingNewline || '\n');
    updatedFiles.push(
      `${BACKEND_PKG_REL} (version=${nextBackendVersion}, ${CORE_DEP_NAME}=${expectedDepRange})`
    );
  }

  let nextWorkerVersion = worker.data.version;
  if (workerNeedsVersionBump || workerDepMismatch) {
    if (workerNeedsVersionBump) {
      nextWorkerVersion = bumpPatch(worker.data.version);
      worker.data.version = nextWorkerVersion;
    }
    worker.data.dependencies = worker.data.dependencies ?? {};
    worker.data.dependencies[CORE_DEP_NAME] = expectedDepRange;
    writeJson(worker.fullPath, worker.data, worker.trailingNewline || '\n');
    updatedFiles.push(
      `${WORKER_PKG_REL} (version=${nextWorkerVersion}, ${CORE_DEP_NAME}=${expectedDepRange})`
    );
  }

  if (updateLock) {
    const lockUpdated = syncLockfile(
      targetCoreVersion,
      nextBackendVersion,
      nextWorkerVersion,
      expectedDepRange
    );
    if (lockUpdated) {
      updatedFiles.push(LOCK_REL);
    }
  }

  if (!quiet) {
    if (updatedFiles.length === 0) {
      console.log(
        `✅ @topeetop/dream-core already in sync (${targetCoreVersion}); no changes needed.`
      );
    } else {
      console.log(`✅ Synchronized @topeetop/dream-core -> ${targetCoreVersion}:`);
      for (const file of updatedFiles) {
        console.log(`  - ${file}`);
      }
      if (triggeredFiles.length > 0) {
        console.log(`  Triggered by ${triggeredFiles.length} core change(s) since ${baselineCommit.slice(0, 7)}.`);
      }
    }
  }
}

main();
