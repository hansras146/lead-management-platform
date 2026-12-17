// Tier 3 — Data access layer.
//
// The blueprint specifies SQLite via better-sqlite3. better-sqlite3 needs a
// prebuilt native binary for the running Node version; on very new Node
// releases that binary may not exist yet. To keep the app runnable on any
// modern Node, we prefer better-sqlite3 and transparently fall back to Node's
// built-in node:sqlite driver, which exposes a compatible API.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DB_FILE = path.join(here, 'leads.db');

let Driver = null;
let driverName = 'better-sqlite3';

try {
  ({ default: Driver } = await import('better-sqlite3'));
} catch {
  ({ DatabaseSync: Driver } = await import('node:sqlite'));
  driverName = 'node:sqlite';
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS leads (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name  TEXT NOT NULL,
    email      TEXT NOT NULL COLLATE NOCASE UNIQUE,
    phone      TEXT,
    company    TEXT,
    source     TEXT NOT NULL DEFAULT 'Website',
    status     TEXT NOT NULL DEFAULT 'New'
               CHECK (status IN ('New', 'Contacted', 'Qualified', 'Lost')),
    notes      TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_leads_status  ON leads (status);
  CREATE INDEX IF NOT EXISTS idx_leads_created ON leads (created_at DESC);

  -- Accounts that can sign in to the application.
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT NOT NULL COLLATE NOCASE UNIQUE,
    full_name     TEXT NOT NULL,
    email         TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'agent' CHECK (role IN ('admin', 'agent')),
    status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    last_login_at TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Server-side sessions. Only a SHA-256 hash of the cookie value is stored.
  CREATE TABLE IF NOT EXISTS sessions (
    id         TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_agent TEXT,
    ip         TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_exp  ON sessions (expires_at);

  -- Single-use password reset tokens (again stored hashed).
  CREATE TABLE IF NOT EXISTS password_resets (
    id         TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    used_at    TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_resets_user ON password_resets (user_id);
`;

/**
 * Open (and if needed initialise) the SQLite database.
 * @param {string} [file] Path to the database file.
 */
export function openDatabase(file = process.env.DB_FILE || DEFAULT_DB_FILE) {
  const db = new Driver(file);

  if (driverName === 'better-sqlite3') {
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
  } else {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA foreign_keys = ON');
  }

  db.exec(SCHEMA);
  ensureColumns(db);
  return db;
}

/** Small forward-only migration for databases created by an earlier build. */
function ensureColumns(db) {
  const columns = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (columns.length && !columns.includes('username')) {
    db.exec("ALTER TABLE users ADD COLUMN username TEXT NOT NULL DEFAULT ''");
  }
}

export function getDriverName() {
  return driverName;
}
