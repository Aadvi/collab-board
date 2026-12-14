import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { BoardModel } from "../doc/model";
import { shapeDefaults, type ShapeType } from "../doc/types";
import { boundsOf, hitTestTopmost } from "./math/shapes";
import { SceneIndex } from "./scene";

const rect = (x: number, y: number, w = 50, h = 50) => ({ type: "rect" as const, x, y, w, h, text: "", ...shapeDefaults.rect });

describe("SceneIndex", () => {
  it("mirrors the document: create, move, resize, delete", () => {
    const model = new BoardModel(new Y.Doc());
    const scene = new SceneIndex(model);
    const id = model.create(rect(0, 0));
    expect(scene.get(id)).toMatchObject({ x: 0, y: 0 });
    expect(scene.query({ x: 10, y: 10, w: 5, h: 5 }).map((o) => o.id)).toEqual([id]);

    model.moveTo(new Map([[id, { x: 500, y: 500 }]]));
    expect(scene.query({ x: 10, y: 10, w: 5, h: 5 })).toEqual([]);
    expect(scene.query({ x: 510, y: 510, w: 5, h: 5 }).map((o) => o.id)).toEqual([id]);

    model.setBounds(id, { x: 500, y: 500, w: 300, h: 10 });
    expect(scene.hitTopmost({ x: 790, y: 505 }, 1)?.id).toBe(id);

    model.delete([id]);
    expect(scene.get(id)).toBeNull();
    expect(scene.all()).toEqual([]);
  });

  it("keeps paint order through z changes", () => {
    const model = new BoardModel(new Y.Doc());
    const scene = new SceneIndex(model);
    const a = model.create(rect(0, 0));
    const b = model.create(rect(10, 10));
    expect(scene.all().map((o) => o.id)).toEqual([a, b]);
    expect(scene.hitTopmost({ x: 20, y: 20 }, 0)?.id).toBe(b);
    model.bringToFront([a]);
    expect(scene.all().map((o) => o.id)).toEqual([b, a]);
    expect(scene.query({ x: 0, y: 0, w: 100, h: 100 }).map((o) => o.id)).toEqual([b, a]);
    expect(scene.hitTopmost({ x: 20, y: 20 }, 0)?.id).toBe(a);
  });

  it("picks up remote changes and reports which shapes changed", () => {
    const local = new BoardModel(new Y.Doc());
    const remote = new BoardModel(new Y.Doc());
    const scene = new SceneIndex(local);
    const seen: string[][] = [];
    scene.subscribe((ids) => seen.push([...ids]));

    const id = remote.create(rect(0, 0));
    Y.applyUpdate(local.doc, Y.encodeStateAsUpdate(remote.doc));
    expect(scene.get(id)).not.toBeNull();

    const before = Y.encodeStateVector(local.doc);
    remote.setText(id, "hello");
    Y.applyUpdate(local.doc, Y.encodeStateAsUpdate(remote.doc, before));
    expect(scene.get(id)?.text).toBe("hello");
    expect(seen).toEqual([[id], [id]]);
  });

  it("indexes shapes already on the board when created", () => {
    const model = new BoardModel(new Y.Doc());
    model.seedIfEmpty();
    expect(new SceneIndex(model).size).toBe(2);
  });

  it("finds the same shape under the pointer as checking every shape", () => {
    const types: ShapeType[] = ["rect", "ellipse", "sticky", "text", "line", "arrow"];
    const shape = fc.record({
      type: fc.constantFrom(...types),
      x: fc.integer({ min: -300, max: 300 }),
      y: fc.integer({ min: -300, max: 300 }),
      w: fc.integer({ min: -150, max: 150 }),
      h: fc.integer({ min: -150, max: 150 }),
    });
    fc.assert(
      fc.property(fc.array(shape, { maxLength: 40 }), fc.array(fc.tuple(fc.integer({ min: -400, max: 400 }), fc.integer({ min: -400, max: 400 })), { minLength: 1, maxLength: 20 }), (shapes, points) => {
        const model = new BoardModel(new Y.Doc());
        const scene = new SceneIndex(model);
        for (const s of shapes) {
          const linear = s.type === "line" || s.type === "arrow";
          // Boxes always have a positive size; lines keep their direction.
          const w = linear ? s.w : Math.abs(s.w) + 1;
          const h = linear ? s.h : Math.abs(s.h) + 1;
          model.create({ type: s.type, x: s.x, y: s.y, w, h, text: "", ...shapeDefaults[s.type] });
        }
        const all = model.readObjects();
        for (const [x, y] of points) {
          expect(scene.hitTopmost({ x, y }, 6)?.id ?? null).toBe(hitTestTopmost(all, { x, y }, 6)?.id ?? null);
        }
        const box = { x: -100, y: -100, w: 200, h: 200 };
        const expected = all
          .filter((o) => {
            const b = boundsOf(o);
            return b.x <= box.x + box.w && b.x + b.w >= box.x && b.y <= box.y + box.h && b.y + b.h >= box.y;
          })
          .map((o) => o.id);
        expect(scene.query(box).map((o) => o.id)).toEqual(expected);
      }),
      { numRuns: 150 },
    );
  });
});
