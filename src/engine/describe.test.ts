import { describe, expect, it } from "vitest";
import { describeMany, describeShape, readingOrder } from "./describe";

describe("describeShape", () => {
  it("names the shape and quotes its text", () => {
    expect(describeShape({ type: "rect", text: "" })).toBe("Rectangle");
    expect(describeShape({ type: "sticky", text: "  Ship\nthe beta " })).toBe('Sticky note: "Ship the beta"');
  });

  it("shortens long text", () => {
    const text = "word ".repeat(40);
    const said = describeShape({ type: "text", text });
    expect(said.length).toBeLessThan(75);
    expect(said.endsWith('…"')).toBe(true);
  });
});

describe("describeMany", () => {
  it("uses the shape name for one and a count for several", () => {
    expect(describeMany([{ type: "arrow" }], "deleted")).toBe("Arrow deleted");
    expect(describeMany([{ type: "arrow" }, { type: "rect" }], "deleted")).toBe("2 shapes deleted");
  });
});

describe("readingOrder", () => {
  const box = (id: string, x: number, y: number, w = 50, h = 50) => ({ id, x, y, w, h });

  it("reads rows top to bottom, then left to right", () => {
    const order = readingOrder([box("c", 300, 210), box("b", 400, 5), box("a", 10, 20), box("d", 20, 200)]);
    expect(order.map((o) => o.id)).toEqual(["a", "b", "d", "c"]);
  });

  it("places lines by their top-left end, whichever way they were drawn", () => {
    const order = readingOrder([box("right", 500, 0), box("line", 300, 300, -290, -290)]);
    expect(order.map((o) => o.id)).toEqual(["line", "right"]);
  });
});
