import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { BoardModel } from "./model";

const REMOTE = Symbol("remote");

/** Two users on the same board, with updates relayed instantly (like the server does). */
function twoUsers() {
  const a = new BoardModel(new Y.Doc());
  const b = new BoardModel(new Y.Doc());
  for (const [from, to] of [
    [a, b],
    [b, a],
  ] as const) {
    from.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== REMOTE) Y.applyUpdate(to.doc, update, REMOTE);
    });
  }
  a.seedIfEmpty();
  return { a, b };
}

const pos = (m: BoardModel, id: string) => {
  const r = m.readRects().find((r) => r.id === id);
  return r ? { x: r.x, y: r.y } : undefined;
};

describe("seeding", () => {
  it("is not undoable", () => {
    const { a } = twoUsers();
    expect(a.undoManager.canUndo()).toBe(false);
    a.undo();
    expect(a.readRects()).toHaveLength(2);
  });

  it("converges when both users seed an empty board at once", () => {
    const a = new BoardModel(new Y.Doc());
    const b = new BoardModel(new Y.Doc());
    a.seedIfEmpty();
    b.seedIfEmpty();
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    expect(a.readRects()).toEqual(b.readRects());
    expect(a.readRects()).toHaveLength(2);
  });
});

describe("per-user undo", () => {
  it("undoes only my own edit, never the other user's", () => {
    const { a, b } = twoUsers();
    a.moveTo(new Map([["seed-a", { x: 500, y: 500 }]]));
    b.moveTo(new Map([["seed-b", { x: 900, y: 900 }]]));

    a.undo();
    expect(pos(a, "seed-a")).toEqual({ x: 140, y: 150 });
    expect(pos(a, "seed-b")).toEqual({ x: 900, y: 900 });
    expect(pos(b, "seed-b")).toEqual({ x: 900, y: 900 });
  });

  it("turns a whole drag into one undo step", () => {
    const { a } = twoUsers();
    a.beginEdit();
    for (let i = 1; i <= 30; i++) a.moveTo(new Map([["seed-a", { x: 140 + i * 10, y: 150 }]]));
    a.endEdit();

    a.undo();
    expect(pos(a, "seed-a")).toEqual({ x: 140, y: 150 });
    expect(a.undoManager.canUndo()).toBe(false);
    a.redo();
    expect(pos(a, "seed-a")).toEqual({ x: 440, y: 150 });
  });

  it("keeps separate gestures as separate steps", () => {
    const { a } = twoUsers();
    a.moveTo(new Map([["seed-a", { x: 200, y: 150 }]]));
    a.moveTo(new Map([["seed-a", { x: 300, y: 150 }]]));
    a.undo();
    expect(pos(a, "seed-a")).toEqual({ x: 200, y: 150 });
  });

  it("concurrent edits to different fields of one object both survive", () => {
    const { a, b } = twoUsers();
    a.moveTo(new Map([["seed-a", { x: 10, y: 20 }]]));
    b.doc.transact(() => b.objects.get("seed-a")?.set("fill", "#000000"));
    const rect = a.readRects().find((r) => r.id === "seed-a");
    expect(rect).toMatchObject({ x: 10, y: 20, fill: "#000000" });
  });

  it("undoing a move of an object someone else deleted does not bring it back", () => {
    const { a, b } = twoUsers();
    a.moveTo(new Map([["seed-a", { x: 700, y: 700 }]]));
    b.doc.transact(() => b.objects.delete("seed-a"));

    expect(() => a.undo()).not.toThrow();
    expect(pos(a, "seed-a")).toBeUndefined();
    expect(pos(b, "seed-a")).toBeUndefined();
  });
});

describe("z-order", () => {
  const order = (m: BoardModel) => m.readRects().map((r) => r.id);

  it("bring to front and send to back", () => {
    const { a, b } = twoUsers();
    expect(order(a)).toEqual(["seed-a", "seed-b"]);
    a.bringToFront(["seed-a"]);
    expect(order(b)).toEqual(["seed-b", "seed-a"]);
    a.sendToBack(["seed-a"]);
    expect(order(b)).toEqual(["seed-a", "seed-b"]);
  });

  it("is undoable", () => {
    const { a } = twoUsers();
    a.bringToFront(["seed-a"]);
    a.undo();
    expect(order(a)).toEqual(["seed-a", "seed-b"]);
  });

  it("two users reordering at the same time converge without duplicates", () => {
    const a = new BoardModel(new Y.Doc());
    a.seedIfEmpty();
    const b = new BoardModel(new Y.Doc());
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));

    // Both act before seeing each other's change (offline, or in flight).
    a.bringToFront(["seed-a"]);
    b.sendToBack(["seed-b"]);
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));

    expect(order(a)).toEqual(order(b));
    expect(order(a)).toHaveLength(2);
  });
});
