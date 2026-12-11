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
  const r = m.readObjects().find((r) => r.id === id);
  return r ? { x: r.x, y: r.y } : undefined;
};

describe("seeding", () => {
  it("is not undoable", () => {
    const { a } = twoUsers();
    expect(a.undoManager.canUndo()).toBe(false);
    a.undo();
    expect(a.readObjects()).toHaveLength(2);
  });

  it("converges when both users seed an empty board at once", () => {
    const a = new BoardModel(new Y.Doc());
    const b = new BoardModel(new Y.Doc());
    a.seedIfEmpty();
    b.seedIfEmpty();
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    expect(a.readObjects()).toEqual(b.readObjects());
    expect(a.readObjects()).toHaveLength(2);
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
    const rect = a.readObjects().find((r) => r.id === "seed-a");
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
  const order = (m: BoardModel) => m.readObjects().map((r) => r.id);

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

describe("creating, editing and deleting", () => {
  const sticky = {
    type: "sticky" as const,
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    fill: "#FFE88C",
    stroke: "transparent",
    text: "",
  };

  it("creates objects on top, visible to the other user", () => {
    const { a, b } = twoUsers();
    const id = a.create(sticky);
    expect(b.readObjects().at(-1)?.id).toBe(id);
  });

  it("undo removes a created object, redo brings it back", () => {
    const { a, b } = twoUsers();
    const id = a.create(sticky);
    a.undo();
    expect(b.readObject(id)).toBeNull();
    a.redo();
    expect(b.readObject(id)).not.toBeNull();
  });

  it("undo restores a deleted object with all its fields", () => {
    const { a, b } = twoUsers();
    const id = a.create({ ...sticky, text: "keep me" });
    a.delete([id]);
    expect(b.readObject(id)).toBeNull();
    a.undo();
    expect(b.readObject(id)).toMatchObject({ type: "sticky", text: "keep me", w: 200 });
  });

  it("resizing is one undo step when grouped as a gesture", () => {
    const { a } = twoUsers();
    a.beginEdit();
    for (let w = 230; w <= 400; w += 10) a.setBounds("seed-b", { x: 440, y: 230, w, h: 170 });
    a.endEdit();
    a.undo();
    expect(a.readObject("seed-b")).toMatchObject({ w: 170, h: 170 });
  });

  it("duplicates above everything, offset, with new ids", () => {
    const { a, b } = twoUsers();
    const [copy] = a.duplicate(["seed-a"], { x: 24, y: 24 });
    expect(copy).toBeDefined();
    const dup = b.readObject(copy ?? "");
    expect(dup).toMatchObject({ type: "sticky", x: 164, y: 174, text: "Double-click to edit me" });
    expect(b.readObjects().at(-1)?.id).toBe(copy);
  });

  it("text edits from two users converge on one value", () => {
    const a = new BoardModel(new Y.Doc());
    a.seedIfEmpty();
    const b = new BoardModel(new Y.Doc());
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));

    // Both type in the same note before seeing each other's change.
    a.setText("seed-a", "from A");
    b.setText("seed-a", "from B");
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));

    expect(a.readObject("seed-a")?.text).toBe(b.readObject("seed-a")?.text);
    expect(["from A", "from B"]).toContain(a.readObject("seed-a")?.text);
  });

  it("reads objects written before shape types existed as rectangles", () => {
    const m = new BoardModel(new Y.Doc());
    const legacy = new Y.Map<unknown>();
    for (const [k, v] of Object.entries({ x: 1, y: 2, w: 3, h: 4, fill: "#fff" })) legacy.set(k, v);
    m.objects.set("old", legacy);
    expect(m.readObject("old")).toMatchObject({ type: "rect", z: "", text: "" });
  });
});
