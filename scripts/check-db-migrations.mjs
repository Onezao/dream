/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInvariantsAudit } from './audit-db-invariants.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DB_SCHEMA_DIR = path.join(ROOT_DIR, 'db-schema');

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

function getArgValue(args, flag) {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : null;
}

function resolveLiveDbUrl(args) {
  const fromFlag = getArgValue(args, '--db-url');
  if (fromFlag) return { dbUrl: fromFlag, source: '--db-url' };
  if (process.env.DB_URL) return { dbUrl: process.env.DB_URL, source: 'env:DB_URL' };
  const parsed = parseEnvFile(path.join(ROOT_DIR, 'tmp', 'local_env.dev'));
  if (parsed.DB_URL) return { dbUrl: parsed.DB_URL, source: 'tmp/local_env.dev' };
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

function listMigrations() {
  const files = fs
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
    .sort((a, b) => a.version - b.version || a.name.localeCompare(b.name));
  return files;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 55432;
      server.close(() => resolve(port));
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function canConnectPsql(dbUrl) {
  const res = spawnSync('psql', [dbUrl, '-X', '-q', '-c', 'SELECT 1;'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return res.status === 0;
}

function deriveLocalAdminUrl(dbUrl) {
  if (!dbUrl) return null;
  try {
    const parsed = new URL(dbUrl);
    if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)) return null;
    parsed.pathname = '/postgres';
    return parsed.toString();
  } catch {
    return null;
  }
}

async function createTempPostgres(args) {
  const explicitAdminUrl = getArgValue(args, '--pg-admin-url') || process.env.PG_ADMIN_URL;
  const { dbUrl: envDbUrl } = resolveLiveDbUrl(args);
  const derivedLocalUrl = deriveLocalAdminUrl(envDbUrl);
  const localCandidates = explicitAdminUrl
    ? [explicitAdminUrl]
    : [
        ...(derivedLocalUrl ? [derivedLocalUrl] : []),
        'postgresql://127.0.0.1:5432/postgres',
        'postgresql://postgres@127.0.0.1:5432/postgres',
      ];

  for (const adminUrl of localCandidates) {
    if (canConnectPsql(adminUrl)) {
      const dbName = `dream_mig_check_${Date.now()}`;
      execFileSync('psql', [adminUrl, '-X', '-v', 'ON_ERROR_STOP=1', '-q', '-c', `CREATE DATABASE ${dbName};`], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const parsed = new URL(adminUrl);
      parsed.pathname = `/${dbName}`;
      return {
        engine: 'local-postgres',
        dbUrl: parsed.toString(),
        cleanup: () => {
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
        },
      };
    }
  }

  // Fallback to ephemeral Docker postgres:16-alpine
  const port = await getFreePort();
  const containerName = `dream-mig-check-${Date.now()}`;
  const runRes = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '-d',
      '--name',
      containerName,
      '-e',
      'POSTGRES_USER=postgres',
      '-e',
      'POSTGRES_PASSWORD=postgres',
      '-e',
      'POSTGRES_DB=dream_check',
      '-p',
      `127.0.0.1:${port}:5432`,
      'postgres:16-alpine',
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );

  if (runRes.status !== 0) {
    throw new Error(
      `Unable to connect to local PostgreSQL or start Docker postgres:16-alpine.\nDocker stderr: ${(runRes.stderr || '').trim()}`,
    );
  }

  const dbUrl = `postgresql://postgres:postgres@127.0.0.1:${port}/dream_check`;
  const cleanup = () => {
    spawnSync('docker', ['rm', '-f', containerName], { stdio: ['ignore', 'pipe', 'pipe'] });
  };

  let ready = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (canConnectPsql(dbUrl)) {
      ready = true;
      break;
    }
    await sleep(500);
  }

  if (!ready) {
    cleanup();
    throw new Error('Timed out waiting for temporary Docker PostgreSQL to accept connections.');
  }

  return { engine: 'docker:postgres:16-alpine', dbUrl, cleanup };
}

function applySqlFile(dbUrl, filePath) {
  const res = spawnSync('psql', [dbUrl, '-X', '-v', 'ON_ERROR_STOP=1', '-q', '-f', filePath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    ok: res.status === 0,
    stderr: (res.stderr || '').trim(),
  };
}

function introspectDreamSchema(dbUrl) {
  const query = `
    SELECT json_build_object(
      'tables', COALESCE((
        SELECT json_agg(table_name ORDER BY table_name)
        FROM information_schema.tables
        WHERE table_schema = 'dream' AND table_type = 'BASE TABLE'
      ), '[]'::json),
      'columns', COALESCE((
        SELECT json_agg(
          json_build_object(
            'table', table_name,
            'column', column_name,
            'udt', udt_name,
            'maxLen', character_maximum_length,
            'nullable', is_nullable
          )
          ORDER BY table_name, column_name
        )
        FROM information_schema.columns
        WHERE table_schema = 'dream'
      ), '[]'::json),
      'indexes', COALESCE((
        SELECT json_agg(
          json_build_object(
            'table', tablename,
            'name', indexname,
            'def', indexdef
          )
          ORDER BY tablename, indexname
        )
        FROM pg_indexes
        WHERE schemaname = 'dream'
      ), '[]'::json),
      'triggers', COALESCE((
        SELECT json_agg(
          json_build_object(
            'table', c.relname,
            'name', t.tgname
          )
          ORDER BY c.relname, t.tgname
        )
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'dream' AND NOT t.tgisinternal
      ), '[]'::json)
    );
  `;

  const raw = execFileSync('psql', [dbUrl, '-X', '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-c', query], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PGOPTIONS: `${process.env.PGOPTIONS ? `${process.env.PGOPTIONS} ` : ''}-c default_transaction_read_only=on`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(raw.trim());
}

function diffSchemas(expected, actual) {
  const diffs = [];

  const expTables = new Set(expected.tables);
  const actTables = new Set(actual.tables);
  for (const t of expTables) {
    if (!actTables.has(t)) diffs.push(`MISSING TABLE in target: dream.${t}`);
  }
  for (const t of actTables) {
    if (!expTables.has(t)) diffs.push(`EXTRA TABLE in target: dream.${t}`);
  }

  const colKey = (c) => `${c.table}.${c.column}`;
  const expCols = new Map(expected.columns.map((c) => [colKey(c), c]));
  const actCols = new Map(actual.columns.map((c) => [colKey(c), c]));

  for (const [key, exp] of expCols) {
    if (!actTables.has(exp.table)) continue;
    const act = actCols.get(key);
    if (!act) {
      diffs.push(`MISSING COLUMN in target: dream.${key} (${exp.udt}${exp.maxLen ? `(${exp.maxLen})` : ''})`);
      continue;
    }
    if (exp.udt !== act.udt || exp.maxLen !== act.maxLen || exp.nullable !== act.nullable) {
      diffs.push(
        `COLUMN MISMATCH dream.${key}: expected(${exp.udt}, len=${exp.maxLen}, null=${exp.nullable}) vs target(${act.udt}, len=${act.maxLen}, null=${act.nullable})`,
      );
    }
  }
  for (const [key, act] of actCols) {
    if (!expTables.has(act.table)) continue;
    if (!expCols.has(key)) {
      diffs.push(`EXTRA COLUMN in target: dream.${key} (${act.udt})`);
    }
  }

  const idxKey = (i) => `${i.table}.${i.name}`;
  const expIdx = new Map(expected.indexes.map((i) => [idxKey(i), i]));
  const actIdx = new Map(actual.indexes.map((i) => [idxKey(i), i]));
  for (const [key, exp] of expIdx) {
    if (!actTables.has(exp.table)) continue;
    if (!actIdx.has(key)) diffs.push(`MISSING INDEX in target: dream.${key}`);
  }
  for (const [key, act] of actIdx) {
    if (!expTables.has(act.table)) continue;
    if (!expIdx.has(key)) diffs.push(`EXTRA INDEX in target: dream.${key}`);
  }

  const trgKey = (t) => `${t.table}.${t.name}`;
  const expTrg = new Set(expected.triggers.map(trgKey));
  const actTrg = new Set(actual.triggers.map(trgKey));
  for (const key of expTrg) {
    if (!actTrg.has(key)) diffs.push(`MISSING TRIGGER in target: dream.${key}`);
  }
  for (const key of actTrg) {
    if (!expTrg.has(key)) diffs.push(`EXTRA TRIGGER in target: dream.${key}`);
  }

  return diffs;
}

async function main() {
  const args = process.argv.slice(2);
  const compareLive = args.includes('--compare-live');
  const strictIdempotent = args.includes('--strict-idempotent');
  const skipIdempotent = args.includes('--skip-idempotent');
  const withSchemaBaseline = args.includes('--with-schema-baseline');
  const fromVersionArg = getArgValue(args, '--from-version');
  const minVersion = fromVersionArg
    ? Number.parseInt(fromVersionArg, 10)
    : withSchemaBaseline
      ? 10
      : 0;

  const allMigrations = listMigrations();
  const migrations = allMigrations.filter((m) => m.version >= minVersion);
  if (migrations.length === 0) {
    console.error('[db:check-migrations] No migration_v*.sql files matched in db-schema/.');
    process.exit(2);
  }

  console.log(
    `[db:check-migrations] Selected ${migrations.length}/${allMigrations.length} migration files (${migrations[0].name} .. ${migrations[migrations.length - 1].name}${withSchemaBaseline ? ', after schema.sql baseline' : ''}).`,
  );

  const pg = await createTempPostgres(args);
  console.log(`[db:check-migrations] Ephemeral PostgreSQL ready (${pg.engine}).`);

  let hasFailure = false;
  try {
    if (withSchemaBaseline) {
      const schemaSqlPath = path.join(DB_SCHEMA_DIR, 'schema.sql');
      console.log('[db:check-migrations] Baseline: Applying db-schema/schema.sql first (--with-schema-baseline)...');
      const baseRes = applySqlFile(pg.dbUrl, schemaSqlPath);
      if (!baseRes.ok) {
        console.error(`[db:check-migrations] FAIL (Baseline) schema.sql:\n${baseRes.stderr}`);
        hasFailure = true;
      }
    }

    // Pass 1: Cold bootstrap from empty database
    if (!hasFailure) {
      console.log('[db:check-migrations] Pass 1: Applying migrations sequentially...');
      for (const mig of migrations) {
        const res = applySqlFile(pg.dbUrl, mig.fullPath);
        if (!res.ok) {
          console.error(`[db:check-migrations] FAIL (Pass 1) ${mig.name}:\n${res.stderr}`);
          hasFailure = true;
          break;
        }
      }
      if (!hasFailure) {
        console.log(`[db:check-migrations] PASS (Pass 1): All ${migrations.length} migrations applied cleanly.`);
      }
    }

    // Pass 2: Idempotency replay check
    if (!hasFailure && !skipIdempotent) {
      console.log('[db:check-migrations] Pass 2: Replaying migrations for idempotency check...');
      const nonIdempotent = [];
      for (const mig of migrations) {
        const res = applySqlFile(pg.dbUrl, mig.fullPath);
        if (!res.ok) {
          nonIdempotent.push({ name: mig.name, error: res.stderr.split('\n')[0] || 'unknown error' });
        }
      }
      if (nonIdempotent.length === 0) {
        console.log(`[db:check-migrations] PASS (Pass 2): All ${migrations.length} migrations are idempotent.`);
      } else {
        const level = strictIdempotent ? 'FAIL' : 'WARN';
        console.log(`[db:check-migrations] ${level} (Pass 2): ${nonIdempotent.length} migration(s) are not idempotent on replay:`);
        for (const item of nonIdempotent) {
          console.log(`  - ${item.name}: ${item.error}`);
        }
        if (strictIdempotent) hasFailure = true;
      }
    }

    // Pass 3: Verify audit-db-invariants.sql executes cleanly against latest migrated schema
    if (!hasFailure) {
      console.log('[db:check-migrations] Pass 3: Verifying audit-db-invariants.sql compatibility on fresh schema...');
      const auditRows = runInvariantsAudit(pg.dbUrl);
      const failedAudit = auditRows.filter((r) => r.violationCount > 0);
      if (failedAudit.length > 0) {
        console.error('[db:check-migrations] FAIL (Pass 3): Unexpected invariant violations on empty schema.');
        hasFailure = true;
      } else {
        console.log(`[db:check-migrations] PASS (Pass 3): All ${auditRows.length} invariant queries executed cleanly.`);
      }
    }

    // Optional Pass 4: Structural diff against live/target DB_URL
    if (!hasFailure && compareLive) {
      const { dbUrl: liveUrl, source } = resolveLiveDbUrl(args);
      if (!liveUrl) {
        console.error('[db:check-migrations] Missing target DB_URL for --compare-live.');
        hasFailure = true;
      } else {
        const target = sanitizeDbTarget(liveUrl);
        console.log(`[db:check-migrations] Pass 4: Comparing migrated schema against ${target} (source: ${source})...`);
        const expectedSchema = introspectDreamSchema(pg.dbUrl);
        const liveSchema = introspectDreamSchema(liveUrl);
        const diffs = diffSchemas(expectedSchema, liveSchema);
        if (diffs.length === 0) {
          console.log(
            `[db:check-migrations] PASS (Pass 4): Target schema matches migrations 100% (${expectedSchema.tables.length} tables, ${expectedSchema.columns.length} columns, ${expectedSchema.indexes.length} indexes, ${expectedSchema.triggers.length} triggers).`,
          );
        } else {
          console.error(`[db:check-migrations] FAIL (Pass 4): Found ${diffs.length} schema drift item(s) against ${target}:`);
          for (const d of diffs) {
            console.error(`  - ${d}`);
          }
          hasFailure = true;
        }
      }
    }
  } finally {
    pg.cleanup();
  }

  process.exit(hasFailure ? 1 : 0);
}

main().catch((err) => {
  console.error('[db:check-migrations] Error:', err?.message || err);
  process.exit(2);
});
