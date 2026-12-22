import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { BoardModel } from "../src/doc/model";
import { shapeDefaults } from "../src/doc/types";
import { ConnectionBudget, enforceShapeLimit, LIMITS, shapesOverLimit, TokenBucket } from "./limits";

describe("TokenBucket", () => {
  it("allows a burst, then refills at the steady rate", () => {
    let t = 0;
    const bucket = new TokenBucket(10, 5, () => t);
    for (let i = 0; i < 5; i++) expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);
    t = 100; // 0.1 s at 10/s refills one
    expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);
    t = 10_000; // never holds more than the burst
    for (let i = 0; i < 5; i++) expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);
  });

  it("takes nothing when a request is refused", () => {
    let t = 0;
    const bucket = new TokenBucket(1, 10, () => t);
    expect(bucket.take(11)).toBe(false);
    expect(bucket.take(10)).toBe(true);
  });
});

describe("ConnectionBudget", () => {
  it("lets normal editing through: a minute of dragging with a live cursor", () => {
    let t = 0;
    const budget = new ConnectionBudget(() => t);
    // 60 drag updates and 30 cursor updates a second, a few hundred bytes each.
    for (let frame = 0; frame < 60 * 90; frame++) {
      t = (frame * 1000) / 90;
      expect(budget.allow(300)).toBe(true);
    }
  });

  it("accepts one full-board sync, but not a flood", () => {
    let t = 0;
    const budget = new ConnectionBudget(() => t);
    expect(budget.allow(3 * 1024 * 1024)).toBe(true);
    let refused = false;
    for (let i = 0; i < 1000 && !refused; i++) refused = !budget.allow(100);
    expect(refused).toBe(true);
  });
});

describe("shapesOverLimit", () => {
  it("trims only the newest of the shapes just added", () => {
    expect(shapesOverLimit(LIMITS.maxShapes, ["a"])).toEqual([]);
    expect(shapesOverLimit(10_002, ["a", "b", "c"], 10_000)).toEqual(["b", "c"]);
    expect(shapesOverLimit(10_005, ["a", "b"], 10_000)).toEqual(["a", "b"]);
  });
});

describe("enforceShapeLimit", () => {
  const rect = { type: "rect" as const, x: 0, y: 0, w: 10, h: 10, text: "", ...shapeDefaults.rect };
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("trims a client's change that goes over the limit, and the client converges", async () => {
    const server = new Y.Doc();
    enforceShapeLimit(server, "server", 5);
    const client = new BoardModel(new Y.Doc());
    const first = [1, 2, 3].map(() => client.create(rect));
    Y.applyUpdate(server, Y.encodeStateAsUpdate(client.doc), "connection");
    await tick();
    expect(server.getMap("objects").size).toBe(3);

    // Four more in one go: two fit, the newest two are removed.
    const more: string[] = [];
    client.doc.transact(() => {
      for (let i = 0; i < 4; i++) more.push(client.create(rect));
    });
    Y.applyUpdate(server, Y.encodeStateAsUpdate(client.doc), "connection");
    await tick();
    const kept = [...server.getMap("objects").keys()];
    expect(kept).toHaveLength(5);
    for (const id of first) expect(kept).toContain(id);

    // The server's delete reaches the client like any other change.
    Y.applyUpdate(client.doc, Y.encodeStateAsUpdate(server));
    expect(client.readObjects().map((o) => o.id).sort()).toEqual(kept.sort());
  });

  it("leaves the server's own changes alone", async () => {
    const server = new Y.Doc();
    enforceShapeLimit(server, "server", 2);
    const objects = server.getMap<Y.Map<unknown>>("objects");
    server.transact(() => {
      for (let i = 0; i < 4; i++) objects.set(`s${i}`, new Y.Map());
    }, "server");
    await tick();
    expect(objects.size).toBe(4);
  });
});
