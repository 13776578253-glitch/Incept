import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Thin read-only probe for the Sync v2 SQLite ledger revision.
 * Keeps direct SQLite access encapsulated inside `@incept/dashboard/sync`.
 */
export function readSyncLedgerRevision(dbFile: string): number | null {
  if (!dbFile || !isAbsolute(dbFile)) return null;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbFile, { readOnly: true });
    const row = db.prepare('SELECT data_revision FROM sync_meta WHERE id = 1').get() as
      | { data_revision?: unknown }
      | undefined;
    const rev = Number(row?.data_revision);
    return Number.isFinite(rev) && rev >= 0 ? rev : null;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close error on read-only probe.
    }
  }
}
