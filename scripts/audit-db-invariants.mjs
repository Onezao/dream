/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SQL_FILE = path.join(__dirname, 'audit-db-invariants.sql');

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const result = {};
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

function resolveDbUrl(args) {
  const urlFlagIndex = args.indexOf('--db-url');
  if (urlFlagIndex >= 0 && args[urlFlagIndex + 1]) {
    return { dbUrl: args[urlFlagIndex + 1], source: '--db-url' };
  }
  if (process.env.DB_URL) {
    return { dbUrl: process.env.DB_URL, source: 'env:DB_URL' };
  }
  const localEnvPath = path.join(ROOT_DIR, 'tmp', 'local_env.dev');
  const parsed = parseEnvFile(localEnvPath);
  if (parsed.DB_URL) {
    return { dbUrl: parsed.DB_URL, source: 'tmp/local_env.dev' };
  }
  return { dbUrl: null, source: null };
}

function sanitizeDbTarget(dbUrl) {
  try {
    const parsed = new URL(dbUrl);
    const dbName = parsed.pathname.replace(/^\//, '') || '(default)';
    const port = parsed.port ? `:${parsed.port}` : '';
    return `${parsed.hostname}${port}/${dbName}`;
  } catch {
    return '(custom connection string)';
  }
}

export function runInvariantsAudit(dbUrl) {
  const raw = execFileSync(
    'psql',
    [
      dbUrl,
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-q',
      '-t',
      '-A',
      '-F',
      '\t',
      '-f',
      SQL_FILE,
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        PGOPTIONS: `${process.env.PGOPTIONS ? `${process.env.PGOPTIONS} ` : ''}-c default_transaction_read_only=on`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  const rows = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [checkId, severity, description, countStr, sampleIds = ''] = line.split('\t');
      return {
        checkId,
        severity,
        description,
        violationCount: Number.parseInt(countStr, 10) || 0,
        sampleIds: sampleIds ? sampleIds.split(',').filter(Boolean) : [],
      };
    });

  return rows;
}

function main() {
  const args = process.argv.slice(2);
  const jsonOutput = args.includes('--json');
  const { dbUrl, source } = resolveDbUrl(args);

  if (!dbUrl) {
    console.error('[db:audit] Missing DB_URL. Provide --db-url <url>, set DB_URL, or configure tmp/local_env.dev.');
    process.exit(2);
  }

  const target = sanitizeDbTarget(dbUrl);
  let rows;
  try {
    rows = runInvariantsAudit(dbUrl);
  } catch (error) {
    const stderr = error?.stderr ? String(error.stderr).trim() : String(error?.message || error);
    console.error(`[db:audit] Failed to execute invariants audit against ${target}:`);
    console.error(stderr);
    process.exit(2);
  }

  const failedRows = rows.filter((row) => row.severity === 'ERROR' && row.violationCount > 0);

  if (jsonOutput) {
    console.log(JSON.stringify({ target, source, passed: failedRows.length === 0, checks: rows }, null, 2));
  } else {
    console.log(`[db:audit] Target: ${target} (source: ${source}, mode: read-only)`);
    console.log('----------------------------------------------------------------------------------------');
    for (const row of rows) {
      const status = row.violationCount === 0 ? 'PASS' : 'FAIL';
      const samples = row.sampleIds.length > 0 ? ` | samples: ${row.sampleIds.join(', ')}` : '';
      console.log(`${status.padEnd(4)} | ${row.checkId.padEnd(7)} | count=${String(row.violationCount).padEnd(4)} | ${row.description}${samples}`);
    }
    console.log('----------------------------------------------------------------------------------------');
    if (failedRows.length === 0) {
      console.log(`[db:audit] ALL ${rows.length} INVARIANTS PASSED.`);
    } else {
      console.error(`[db:audit] FAILED: ${failedRows.length}/${rows.length} invariants violated.`);
    }
  }

  process.exit(failedRows.length === 0 ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
