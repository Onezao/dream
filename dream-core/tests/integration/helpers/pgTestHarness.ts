/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseService } from '@topeetop/shared-core';

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const DB_SCHEMA_DIR = path.join(REPO_ROOT, 'db-schema');
const AUDIT_SQL_PATH = path.join(REPO_ROOT, 'scripts', 'audit-db-invariants.sql');

export interface EphemeralPgContext {
  dbUrl: string;
  dbName: string;
  db: DatabaseService;
  cleanup: () => Promise<void>;
  assertInvariantsClean: () => void;
}

function canConnectPsql(dbUrl: string): boolean {
  const res = spawnSync('psql', [dbUrl, '-X', '-q', '-c', 'SELECT 1;'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return res.status === 0;
}

function resolveLocalPgAdminUrl(): string {
  const candidates: string[] = [];
  if (process.env.PG_ADMIN_URL) {
    candidates.push(process.env.PG_ADMIN_URL);
  }
  const localEnvPath = path.join(REPO_ROOT, 'tmp', 'local_env.dev');
  if (fs.existsSync(localEnvPath)) {
    const content = fs.readFileSync(localEnvPath, 'utf8');
    const match = content.match(/^DB_URL=(.+)$/m);
    if (match) {
      const raw = match[1].trim().replace(/^["']|["']$/g, '');
      try {
        const parsed = new URL(raw);
        if (['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)) {
          parsed.pathname = '/postgres';
          candidates.push(parsed.toString());
        }
      } catch {
        // ignore invalid url
      }
    }
  }
  candidates.push('postgresql://127.0.0.1:5432/postgres');
  candidates.push('postgresql://postgres@127.0.0.1:5432/postgres');

  for (const url of candidates) {
    if (canConnectPsql(url)) {
      return url;
    }
  }
  throw new Error(
    'Unable to connect to local PostgreSQL for integration tests. Ensure local PostgreSQL is running or set PG_ADMIN_URL.',
  );
}

function listOrderedMigrations(): string[] {
  const baseline = path.join(DB_SCHEMA_DIR, 'schema.sql');
  const migrations = fs
    .readdirSync(DB_SCHEMA_DIR)
    .filter((name) => /^migration_v\d+.*\.sql$/i.test(name))
    .map((name) => {
      const match = name.match(/^migration_v(\d+)/i);
      return {
        name,
        version: match ? Number.parseInt(match[1], 10) : 0,
        fullPath: path.join(DB_SCHEMA_DIR, name),
      };
    })
    .filter((m) => m.version >= 10)
    .sort((a, b) => a.version - b.version || a.name.localeCompare(b.name))
    .map((m) => m.fullPath);

  return [baseline, ...migrations];
}

export async function createEphemeralPgContext(suiteTag: string): Promise<EphemeralPgContext> {
  const adminUrl = resolveLocalPgAdminUrl();
  const safeTag = suiteTag.replace(/[^a-z0-9_]/gi, '_').toLowerCase().slice(0, 20);
  const dbName = `dream_int_${safeTag}_${Date.now()}`;

  execFileSync('psql', [adminUrl, '-X', '-v', 'ON_ERROR_STOP=1', '-q', '-c', `CREATE DATABASE ${dbName};`], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const parsed = new URL(adminUrl);
  parsed.pathname = `/${dbName}`;
  const dbUrl = parsed.toString();

  const sqlFiles = listOrderedMigrations();
  for (const filePath of sqlFiles) {
    execFileSync('psql', [dbUrl, '-X', '-v', 'ON_ERROR_STOP=1', '-q', '-f', filePath], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  const db = new DatabaseService({
    connectionString: dbUrl,
    max: 10,
  });

  const assertInvariantsClean = () => {
    const raw = execFileSync(
      'psql',
      [dbUrl, '-X', '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-F', '\t', '-f', AUDIT_SQL_PATH],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          PGOPTIONS: `${process.env.PGOPTIONS ? `${process.env.PGOPTIONS} ` : ''}-c default_transaction_read_only=on`,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    const violations = raw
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
          sampleIds,
        };
      })
      .filter((row) => row.severity === 'ERROR' && row.violationCount > 0);

    if (violations.length > 0) {
      throw new Error(`DB Invariants violated:\n${JSON.stringify(violations, null, 2)}`);
    }
  };

  const cleanup = async () => {
    await db.close();
    spawnSync(
      'psql',
      [
        adminUrl,
        '-X',
        '-q',
        '-c',
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}' AND pid <> pg_backend_pid(); DROP DATABASE IF EXISTS ${dbName};`,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
  };

  return { dbUrl, dbName, db, cleanup, assertInvariantsClean };
}
