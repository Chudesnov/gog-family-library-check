import { DatabaseSync } from 'node:sqlite';

export type Slot = 'a' | 'b';
export type Library = { ids: number[]; updatedAt: string | null };

export function openStore(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS library (
      slot TEXT PRIMARY KEY CHECK (slot IN ('a', 'b')),
      ids TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
  `);
  // The whole list is one row, so a single upsert replaces it atomically.
  const upsert = db.prepare(`
    INSERT INTO library (slot, ids, updated_at) VALUES (?, ?, ?)
    ON CONFLICT (slot) DO UPDATE SET ids = excluded.ids, updated_at = excluded.updated_at
  `);
  const select = db.prepare('SELECT ids, updated_at FROM library WHERE slot = ?');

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
    close: () => db.close(),
  };
}

export type Store = ReturnType<typeof openStore>;
