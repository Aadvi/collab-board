/**
 * Durable Object storage for one board.
 *
 * The board is stored as a single Yjs update that encodes the whole document
 * (`Y.encodeStateAsUpdate`), which is already compacted: edit history is merged
 * and deleted content is reduced to tombstones. Each save replaces the previous
 * snapshot in one transaction, so a crash mid-save keeps the old copy.
 *
 * SQLite rows have a size limit, so the snapshot is split into fixed-size chunks.
 */

export const CHUNK_SIZE = 128 * 1024;

export function splitIntoChunks(data: Uint8Array, size = CHUNK_SIZE): Uint8Array[] {
  if (size <= 0) throw new Error("chunk size must be positive");
  const chunks: Uint8Array[] = [];
  for (let start = 0; start < data.length; start += size) {
    chunks.push(data.slice(start, start + size));
  }
  return chunks;
}

export function joinChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** The parts of Durable Object storage this module uses, so tests can fake them. */
export type SqlLike = {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
};
export type StorageLike = {
  sql: SqlLike;
  transactionSync<T>(fn: () => T): T;
};

export class SnapshotStore {
  constructor(private readonly storage: StorageLike) {
    storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS snapshot (seq INTEGER PRIMARY KEY, data BLOB NOT NULL)",
    );
  }

  /** The stored document update, or null for a board that was never saved. */
  load(): Uint8Array | null {
    const rows = this.storage.sql.exec("SELECT data FROM snapshot ORDER BY seq").toArray();
    if (rows.length === 0) return null;
    return joinChunks(rows.map((row) => new Uint8Array(row.data as ArrayBuffer)));
  }

  save(update: Uint8Array): void {
    const chunks = splitIntoChunks(update);
    this.storage.transactionSync(() => {
      this.storage.sql.exec("DELETE FROM snapshot");
      chunks.forEach((chunk, seq) => {
        // slice() above gives each chunk its own exact-size buffer.
        this.storage.sql.exec("INSERT INTO snapshot (seq, data) VALUES (?, ?)", seq, chunk.buffer);
      });
    });
  }
}
