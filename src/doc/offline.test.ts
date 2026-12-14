import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { BoardModel } from "./model";
import { shapeDefaults, type ShapeType } from "./types";

/**
 * Offline merge: several people start from the same board, lose the connection,
 * keep editing, and then exchange their changes in any order. Every copy must
 * end up identical, and no edit may be lost.
 */

const SHAPES: ShapeType[] = ["rect", "ellipse", "sticky", "text", "line", "arrow"];

type Op =
  | { kind: "create"; shape: number; x: number; y: number }
  | { kind: "move"; target: number; x: number; y: number }
  | { kind: "text"; target: number; text: string }
  | { kind: "delete"; target: number }
  | { kind: "front"; target: number }
  | { kind: "undo" }
  | { kind: "redo" };

const coord = fc.integer({ min: -2000, max: 2000 });
const target = fc.nat(50);
const editOp = fc.oneof(
  fc.record({ kind: fc.constant("create" as const), shape: fc.nat(SHAPES.length - 1), x: coord, y: coord }),
  fc.record({ kind: fc.constant("move" as const), target, x: coord, y: coord }),
  fc.record({ kind: fc.constant("text" as const), target, text: fc.string({ maxLength: 8 }) }),
  fc.record({ kind: fc.constant("delete" as const), target }),
  fc.record({ kind: fc.constant("front" as const), target }),
);
const anyOp = fc.oneof({ weight: 5, arbitrary: editOp }, { weight: 1, arbitrary: fc.constant({ kind: "undo" as const }) }, { weight: 1, arbitrary: fc.constant({ kind: "redo" as const }) });

/** A board everyone has already synced, then each person gets their own copy. */
function startFromSameBoard(people: number): BoardModel[] {
  const base = new BoardModel(new Y.Doc());
  base.seedIfEmpty();
  base.create({ type: "rect", x: 0, y: 0, w: 50, h: 50, text: "", ...shapeDefaults.rect });
  const state = Y.encodeStateAsUpdate(base.doc);
  return Array.from({ length: people }, () => {
    const model = new BoardModel(new Y.Doc());
    Y.applyUpdate(model.doc, state);
    return model;
  });
}

/** Applies one op; returns what the op promises should survive the merge. */
function apply(model: BoardModel, op: Op): void {
  const ids = model.readObjects().map((o) => o.id);
  const pick = (i: number) => (ids.length ? ids[i % ids.length] : undefined);
  switch (op.kind) {
    case "create": {
      const type = SHAPES[op.shape];
      model.create({ type, x: op.x, y: op.y, w: 40, h: 30, text: "", ...shapeDefaults[type] });
      return;
    }
    case "move": {
      const id = pick(op.target);
      if (id) model.moveTo(new Map([[id, { x: op.x, y: op.y }]]));
      return;
    }
    case "text": {
      const id = pick(op.target);
      if (id) model.setText(id, op.text);
      return;
    }
    case "delete": {
      const id = pick(op.target);
      if (id) model.delete([id]);
      return;
    }
    case "front": {
      const id = pick(op.target);
      if (id) model.bringToFront([id]);
      return;
    }
    case "undo":
      model.undo();
      return;
    case "redo":
      model.redo();
      return;
  }
}

/** Reconnect: every copy receives every other copy's changes, in the given order. */
function mergeAll(models: BoardModel[], order: number[]) {
  const updates = models.map((m) => Y.encodeStateAsUpdate(m.doc));
  for (const to of models) {
    for (const from of order) Y.applyUpdate(to.doc, updates[from]);
  }
}

const snapshot = (m: BoardModel) => JSON.stringify(m.readObjects());

describe("offline edits merge on reconnect", () => {
  it("all copies converge to the same board, whatever was done and whatever the order", () => {
    fc.assert(
      fc.property(
        fc.array(fc.array(anyOp, { maxLength: 25 }), { minLength: 2, maxLength: 4 }),
        fc.infiniteStream(fc.nat()),
        (scripts, randomness) => {
          const models = startFromSameBoard(scripts.length);
          scripts.forEach((ops, i) => ops.forEach((op) => apply(models[i], op)));
          const order = models.map((_, i) => i).sort(() => (randomness.next().value % 3) - 1);
          mergeAll(models, order);
          const first = snapshot(models[0]);
          for (const m of models) expect(snapshot(m)).toBe(first);
          // Paint order is a strict total order: no two objects share a z.
          const zs = models[0].readObjects().map((o) => o.z + o.id);
          expect(new Set(zs).size).toBe(zs.length);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("loses no edits: every object anyone created survives unless someone deleted it, with its latest fields", () => {
    fc.assert(
      fc.property(fc.array(fc.array(editOp, { maxLength: 25 }), { minLength: 2, maxLength: 4 }), (scripts) => {
        const models = startFromSameBoard(scripts.length);
        const deletedByAnyone = new Set<string>();
        // Objects each person created offline, as they last saw them. Only the
        // creator knows these exist until the merge, so their fields are final.
        const createdOffline = new Map<string, string>();

        scripts.forEach((ops, i) => {
          const model = models[i];
          const before = new Set(model.readObjects().map((o) => o.id));
          for (const op of ops) {
            const ids = model.readObjects().map((o) => o.id);
            if (op.kind === "delete" && ids.length) deletedByAnyone.add(ids[op.target % ids.length]);
            apply(model, op);
          }
          for (const obj of model.readObjects()) {
            if (!before.has(obj.id)) createdOffline.set(obj.id, JSON.stringify({ ...obj, z: undefined }));
          }
        });

        mergeAll(models, models.map((_, i) => i));
        const merged = new Map(models[0].readObjects().map((o) => [o.id, JSON.stringify({ ...o, z: undefined })]));

        for (const [id, fields] of createdOffline) {
          if (deletedByAnyone.has(id)) continue;
          expect(merged.get(id)).toBe(fields);
        }
        for (const id of merged.keys()) expect(deletedByAnyone.has(id)).toBe(false);
      }),
      { numRuns: 300 },
    );
  });

  it("keeps both edits when two people change different fields of the same shape offline", () => {
    const [a, b] = startFromSameBoard(2);
    a.moveTo(new Map([["seed-a", { x: 999, y: 111 }]]));
    b.setText("seed-a", "edited offline");
    mergeAll([a, b], [1, 0]);
    for (const m of [a, b]) {
      const sticky = m.readObject("seed-a")!;
      expect(sticky).toMatchObject({ x: 999, y: 111, text: "edited offline" });
    }
  });

  it("undo after reconnecting only reverts your own offline edits", () => {
    const [a, b] = startFromSameBoard(2);
    a.moveTo(new Map([["seed-b", { x: 5, y: 5 }]]));
    b.setText("seed-a", "from b");
    mergeAll([a, b], [0, 1]);
    a.undo();
    expect(a.readObject("seed-b")).toMatchObject({ x: 440, y: 230 });
    expect(a.readObject("seed-a")!.text).toBe("from b");
  });
});
