import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { joinChunks, SnapshotStore, splitIntoChunks, type StorageLike } from "./storage";

/** In-memory stand-in for the two SQL statements SnapshotStore runs. */
function fakeStorage(): StorageLike & { rows: Map<number, ArrayBuffer>; failNextInsert: boolean } {
  const rows = new Map<number, ArrayBuffer>();
  const fake = {
    rows,
    failNextInsert: false,
    sql: {
      exec(query: string, ...bindings: unknown[]) {
        if (query.startsWith("CREATE")) return { toArray: () => [] };
        if (query.startsWith("SELECT")) {
          const out = [...rows.entries()].sort(([a], [b]) => a - b).map(([, data]) => ({ data }));
          return { toArray: () => out };
        }
        if (query.startsWith("DELETE")) {
          rows.clear();
          return { toArray: () => [] };
        }
        if (query.startsWith("INSERT")) {
          if (fake.failNextInsert) {
            fake.failNextInsert = false;
            throw new Error("disk full");
          }
          rows.set(bindings[0] as number, bindings[1] as ArrayBuffer);
          return { toArray: () => [] };
        }
        throw new Error(`unexpected query: ${query}`);
      },
    },
    transactionSync<T>(fn: () => T): T {
      const before = new Map(rows);
      try {
        return fn();
      } catch (error) {
        rows.clear();
        for (const [k, v] of before) rows.set(k, v);
        throw error;
      }
    },
  };
  return fake;
}

describe("chunking", () => {
  it("round-trips data of any length", () => {
    for (const length of [0, 1, 9, 10, 11, 35]) {
      const data = Uint8Array.from({ length }, (_, i) => i % 251);
      const chunks = splitIntoChunks(data, 10);
      expect(chunks.every((c) => c.length <= 10)).toBe(true);
      expect(chunks.length).toBe(Math.ceil(length / 10));
      expect(joinChunks(chunks)).toEqual(data);
    }
  });
});

describe("SnapshotStore", () => {
  it("returns null for a board that was never saved", () => {
    expect(new SnapshotStore(fakeStorage()).load()).toBeNull();
  });

  it("restores a document after a restart, including large ones split into chunks", () => {
    const storage = fakeStorage();
    const doc = new Y.Doc();
    const objects = doc.getMap("objects");
    for (let i = 0; i < 3000; i++) objects.set(`o${i}`, `text ${i} `.repeat(20));
    const update = Y.encodeStateAsUpdate(doc);
    expect(update.length).toBeGreaterThan(128 * 1024);

    new SnapshotStore(storage).save(update);
    expect(storage.rows.size).toBeGreaterThan(1);

    // A fresh store over the same storage is what a restarted server sees.
    const restored = new Y.Doc();
    Y.applyUpdate(restored, new SnapshotStore(storage).load()!);
    expect(restored.getMap("objects").toJSON()).toEqual(objects.toJSON());
  });

  it("replaces the previous snapshot instead of appending", () => {
    const storage = fakeStorage();
    const store = new SnapshotStore(storage);
    store.save(new Uint8Array(300 * 1024));
    store.save(Uint8Array.of(1, 2, 3));
    expect(storage.rows.size).toBe(1);
    expect(store.load()).toEqual(Uint8Array.of(1, 2, 3));
  });

  it("keeps the old snapshot when a save fails part-way", () => {
    const storage = fakeStorage();
    const store = new SnapshotStore(storage);
    store.save(Uint8Array.of(7, 7));
    storage.failNextInsert = true;
    expect(() => store.save(Uint8Array.of(9))).toThrow("disk full");
    expect(store.load()).toEqual(Uint8Array.of(7, 7));
  });
});
