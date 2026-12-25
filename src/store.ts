import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export type Slot = 'a' | 'b';
export type Library = { ids: number[]; updatedAt: string | null };
export type ReleaseKey = { platform: string; externalId: string };

export const SCHEMA_VERSION = 1;

// Every migration only adds tables, so the previous release can still open the file.
const MIGRATIONS = [
  `
    CREATE TABLE IF NOT EXISTS library (
      slot TEXT PRIMARY KEY CHECK (slot IN ('a', 'b')),
      ids TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE release_cache (
      platform TEXT NOT NULL,
      external_id TEXT NOT NULL,
      body TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (platform, external_id)
    ) STRICT;
    CREATE TABLE store_cache (
      key TEXT PRIMARY KEY,
      body TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    ) STRICT;
  `,
];

function migrate(db: DatabaseSync, path: string, existed: boolean) {
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  if (version >= SCHEMA_VERSION) return;
  if (existed) {
    // A consistent copy, WAL included. If it fails, so does the start, and nothing is migrated.
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    db.prepare('VACUUM INTO ?').run(`${path}.v${version}-${stamp}.bak`);
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const sql of MIGRATIONS.slice(version)) db.exec(sql);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function openStore(path: string) {
  const existed = existsSync(path);
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  migrate(db, path, existed);
  db.prepare('DELETE FROM release_cache WHERE expires_at <= ?').run(Date.now());
  db.prepare('DELETE FROM store_cache WHERE expires_at <= ?').run(Date.now());

  // The whole list is one row, so a single upsert replaces it atomically.
  const upsert = db.prepare(`
    INSERT INTO library (slot, ids, updated_at) VALUES (?, ?, ?)
    ON CONFLICT (slot) DO UPDATE SET ids = excluded.ids, updated_at = excluded.updated_at
  `);
  const select = db.prepare('SELECT ids, updated_at FROM library WHERE slot = ?');
  const getRelease = db.prepare(
    'SELECT body FROM release_cache WHERE platform = ? AND external_id = ? AND expires_at > ?',
  );
  const putRelease = db.prepare('INSERT OR REPLACE INTO release_cache VALUES (?, ?, ?, ?)');
  const getStore = db.prepare('SELECT body FROM store_cache WHERE key = ? AND expires_at > ?');
  const putStore = db.prepare('INSERT OR REPLACE INTO store_cache VALUES (?, ?, ?)');

  return {
    replace(slot: Slot, ids: number[]): string {
      const updatedAt = new Date().toISOString();
      upsert.run(slot, JSON.stringify(ids), updatedAt);
      return updatedAt;
    },
    get(slot: Slot): Library {
      const row = select.get(slot) as { ids: string; updated_at: string } | undefined;
      return row ? { ids: JSON.parse(row.ids), updatedAt: row.updated_at } : { ids: [], updatedAt: null };
    },
    // Strings are store keys, objects are GamesDB releases. `undefined` means "not cached".
    readCache(key: string | ReleaseKey, now: number): unknown {
      const row = (typeof key === 'string' ? getStore.get(key, now) : getRelease.get(key.platform, key.externalId, now)) as
        | { body: string }
        | undefined;
      return row && JSON.parse(row.body);
    },
    writeCache(key: string | ReleaseKey, value: unknown, expiresAt: number) {
      const body = JSON.stringify(value);
      if (typeof key === 'string') putStore.run(key, body, expiresAt);
      else putRelease.run(key.platform, key.externalId, body, expiresAt);
    },
    close: () => db.close(),
  };
}

export type Store = ReturnType<typeof openStore>;
