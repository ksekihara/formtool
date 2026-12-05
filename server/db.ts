import fs from 'node:fs';
import path from 'node:path';

export type StorageMode = 'postgres' | 'turso' | 'sqlite' | 'ephemeral-tmp';

export interface DbRunResult {
  changes: number;
}

export interface DbAdapter {
  mode: StorageMode;
  storageWarning: string | null;
  queryAll<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  execute(sql: string, params?: unknown[]): Promise<DbRunResult>;
  execSchema(): Promise<void>;
}

const POSTGRES_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS surveys (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  questions_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'closed')),
  closes_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_surveys_slug ON surveys(slug);
CREATE INDEX IF NOT EXISTS idx_surveys_status_updated ON surveys(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS responses (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  answers_json TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  user_agent_or_meta TEXT
);
CREATE INDEX IF NOT EXISTS idx_responses_survey_submitted ON responses(survey_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS admin_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('owner', 'admin')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_users_email ON admin_users(email);

CREATE TABLE IF NOT EXISTS survey_collaborators (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'editor')),
  invited_by_user_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(survey_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_survey_collaborators_survey ON survey_collaborators(survey_id);
CREATE INDEX IF NOT EXISTS idx_survey_collaborators_user ON survey_collaborators(user_id);
`;

const SQLITE_SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS surveys (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  questions_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'closed')),
  closes_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_surveys_slug ON surveys(slug);
CREATE INDEX IF NOT EXISTS idx_surveys_status_updated ON surveys(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS responses (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL,
  answers_json TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  user_agent_or_meta TEXT,
  FOREIGN KEY (survey_id) REFERENCES surveys(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_responses_survey_submitted ON responses(survey_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS admin_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('owner', 'admin')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_users_email ON admin_users(email);

CREATE TABLE IF NOT EXISTS survey_collaborators (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'editor')),
  invited_by_user_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(survey_id, user_id),
  FOREIGN KEY (survey_id) REFERENCES surveys(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_survey_collaborators_survey ON survey_collaborators(survey_id);
CREATE INDEX IF NOT EXISTS idx_survey_collaborators_user ON survey_collaborators(user_id);
`;

function toPgPlaceholders(sql: string): string {
  let idx = 0;
  let out = '';
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
      continue;
    }
    if (ch === '?' && !inSingleQuote) {
      idx++;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

let cachedAdapterPromise: Promise<DbAdapter> | null = null;

async function buildAdapter(): Promise<DbAdapter> {
  const pgUrl =
    process.env.POSTGRES_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_PRISMA_URL?.trim();

  if (pgUrl) {
    const pgMod = await import('pg');
    const Pool = pgMod.Pool || pgMod.default?.Pool;
    const pool = new Pool({
      connectionString: pgUrl,
      max: process.env.VERCEL === '1' ? 5 : 10,
      ssl:
        pgUrl.includes('localhost') || pgUrl.includes('127.0.0.1') || pgUrl.includes('sslmode=disable')
          ? undefined
          : { rejectUnauthorized: false },
    });

    const adapter: DbAdapter = {
      mode: 'postgres',
      storageWarning: null,
      async queryAll<T>(sql: string, params: unknown[] = []): Promise<T[]> {
        const res = await pool.query(toPgPlaceholders(sql), params);
        return res.rows as T[];
      },
      async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
        const res = await pool.query(toPgPlaceholders(sql), params);
        return (res.rows[0] as T | undefined) ?? undefined;
      },
      async execute(sql: string, params: unknown[] = []): Promise<DbRunResult> {
        const res = await pool.query(toPgPlaceholders(sql), params);
        return { changes: res.rowCount ?? 0 };
      },
      async execSchema(): Promise<void> {
        await pool.query(POSTGRES_SCHEMA_SQL);
      },
    };
    await adapter.execSchema();
    return adapter;
  }

  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  if (tursoUrl) {
    const { createClient } = await import('@libsql/client/web');
    const client = createClient({
      url: tursoUrl,
      authToken: process.env.TURSO_AUTH_TOKEN?.trim(),
    });

    const adapter: DbAdapter = {
      mode: 'turso',
      storageWarning: null,
      async queryAll<T>(sql: string, params: unknown[] = []): Promise<T[]> {
        const res = await client.execute({ sql, args: params as (string | number | null)[] });
        return res.rows.map((r) => ({ ...r })) as unknown as T[];
      },
      async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
        const res = await client.execute({ sql, args: params as (string | number | null)[] });
        return res.rows[0] ? ({ ...res.rows[0] } as unknown as T) : undefined;
      },
      async execute(sql: string, params: unknown[] = []): Promise<DbRunResult> {
        const res = await client.execute({ sql, args: params as (string | number | null)[] });
        return { changes: Number(res.rowsAffected ?? 0) };
      },
      async execSchema(): Promise<void> {
        const statements = SQLITE_SCHEMA_SQL.split(';')
          .map((s) => s.trim())
          .filter((s) => s && !s.toUpperCase().startsWith('PRAGMA'));
        for (const stmt of statements) {
          await client.execute(stmt);
        }
      },
    };
    await adapter.execSchema();
    return adapter;
  }

  // Fallback to node:sqlite (persistent local file, or /tmp ephemeral fallback on Vercel)
  const isVercel = process.env.VERCEL === '1';
  const dbPath = process.env.SQLITE_DB_PATH?.trim()
    ? path.resolve(process.env.SQLITE_DB_PATH.trim())
    : isVercel
      ? '/tmp/kikuform-surveys.db'
      : path.join(path.resolve(process.cwd(), 'data'), 'surveys.db');

  const dataDir = path.dirname(dbPath);
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const { DatabaseSync } = await import('node:sqlite');
  const sqliteDb = new DatabaseSync(dbPath);
  sqliteDb.exec('PRAGMA journal_mode = WAL;');
  sqliteDb.exec('PRAGMA synchronous = NORMAL;');
  sqliteDb.exec('PRAGMA busy_timeout = 5000;');
  sqliteDb.exec('PRAGMA foreign_keys = ON;');

  const adapter: DbAdapter = {
    mode: isVercel ? 'ephemeral-tmp' : 'sqlite',
    storageWarning: isVercel
      ? 'Vercel上で永続データベース（POSTGRES_URL / DATABASE_URL / TURSO_DATABASE_URL）が未設定のため一時領域で動作しています。再起動時にデータが初期化されるため、Vercel Storage から Postgres または Turso を接続してください。'
      : null,
    async queryAll<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      return sqliteDb
        .prepare(sql)
        .all(...(params as (string | number | null | Uint8Array)[])) as unknown as T[];
    },
    async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
      return sqliteDb
        .prepare(sql)
        .get(...(params as (string | number | null | Uint8Array)[])) as unknown as T | undefined;
    },
    async execute(sql: string, params: unknown[] = []): Promise<DbRunResult> {
      const info = sqliteDb
        .prepare(sql)
        .run(...(params as (string | number | null | Uint8Array)[]));
      return { changes: Number(info.changes ?? 0) };
    },
    async execSchema(): Promise<void> {
      sqliteDb.exec(SQLITE_SCHEMA_SQL);
    },
  };

  await adapter.execSchema();
  return adapter;
}

export function getDb(): Promise<DbAdapter> {
  if (!cachedAdapterPromise) {
    cachedAdapterPromise = buildAdapter().catch((err) => {
      cachedAdapterPromise = null;
      throw err;
    });
  }
  return cachedAdapterPromise;
}
