import { describe, expect, it } from "vitest";
import type { BoardObject } from "../../doc/types";
import {
  boundsFromClick,
  boundsFromDrag,
  boundsOf,
  distanceToSegment,
  handleAt,
  hitTest,
  MIN_SIZE,
  resizeObject,
  snapAngle,
} from "./shapes";

function obj(partial: Partial<BoardObject>): BoardObject {
  return {
    id: "o",
    type: "rect",
    x: 0,
    y: 0,
    w: 100,
    h: 50,
    z: "a0",
    fill: "#fff",
    stroke: "#000",
    text: "",
    ...partial,
  };
}

describe("bounds", () => {
  it("normalizes a line drawn up and to the left", () => {
    expect(boundsOf(obj({ type: "line", x: 100, y: 100, w: -60, h: -40 }))).toEqual({
      x: 40,
      y: 60,
      w: 60,
      h: 40,
    });
  });
});

describe("hit-testing", () => {
  it("ellipses miss their bounding-box corners", () => {
    const e = obj({ type: "ellipse", w: 100, h: 100 });
    expect(hitTest(e, { x: 50, y: 50 }, 0)).toBe(true);
    expect(hitTest(e, { x: 3, y: 3 }, 0)).toBe(false);
  });

  it("thin lines are clickable within the tolerance", () => {
    const l = obj({ type: "line", x: 0, y: 0, w: 100, h: 0 });
    expect(hitTest(l, { x: 50, y: 6 }, 5)).toBe(true);
    expect(hitTest(l, { x: 50, y: 12 }, 5)).toBe(false);
    expect(hitTest(l, { x: 120, y: 0 }, 5)).toBe(false);
  });

  it("measures distance to the nearest point of a segment", () => {
    expect(distanceToSegment({ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
    expect(distanceToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
  });
});

describe("handles", () => {
  it("finds corner and edge handles", () => {
    const r = obj({});
    expect(handleAt(r, { x: 101, y: 49 }, 5)).toBe("se");
    expect(handleAt(r, { x: 50, y: 0 }, 5)).toBe("n");
    expect(handleAt(r, { x: 50, y: 25 }, 5)).toBeNull();
  });

  it("lines have start and end handles", () => {
    const l = obj({ type: "arrow", x: 10, y: 10, w: 80, h: 0 });
    expect(handleAt(l, { x: 90, y: 11 }, 4)).toBe("end");
    expect(handleAt(l, { x: 10, y: 10 }, 4)).toBe("start");
  });
});

describe("resizeObject", () => {
  const r = obj({ x: 100, y: 100, w: 100, h: 50 });

  it("moves only the dragged edge", () => {
    expect(resizeObject(r, "e", { x: 260, y: 999 }, false)).toEqual({ x: 100, y: 100, w: 160, h: 50 });
    expect(resizeObject(r, "n", { x: 999, y: 80 }, false)).toEqual({ x: 100, y: 80, w: 100, h: 70 });
  });

  it("flips cleanly when dragged past the opposite edge", () => {
    expect(resizeObject(r, "e", { x: 60, y: 0 }, false)).toEqual({ x: 60, y: 100, w: 40, h: 50 });
  });

  it("never collapses below the minimum size", () => {
    expect(resizeObject(r, "se", { x: 100, y: 100 }, false)).toMatchObject({ w: MIN_SIZE, h: MIN_SIZE });
  });

  it("keeps the aspect ratio on corners with Shift", () => {
    const b = resizeObject(r, "se", { x: 400, y: 120 }, true);
    expect(b.w / b.h).toBeCloseTo(2);
    expect(b).toMatchObject({ x: 100, y: 100, w: 300 });
  });

  it("moves one line endpoint and keeps the other", () => {
    const l = obj({ type: "line", x: 0, y: 0, w: 100, h: 0 });
    expect(resizeObject(l, "end", { x: 50, y: 80 }, false)).toEqual({ x: 0, y: 0, w: 50, h: 80 });
    expect(resizeObject(l, "start", { x: 20, y: 30 }, false)).toEqual({ x: 20, y: 30, w: 80, h: -30 });
  });
});

describe("drawing", () => {
  it("draws from any direction", () => {
    expect(boundsFromDrag("rect", { x: 100, y: 100 }, { x: 40, y: 70 }, false)).toEqual({
      x: 40,
      y: 70,
      w: 60,
      h: 30,
    });
  });

  it("Shift draws squares", () => {
    const b = boundsFromDrag("ellipse", { x: 0, y: 0 }, { x: 80, y: 30 }, true);
    expect(b).toEqual({ x: 0, y: 0, w: 80, h: 80 });
  });

  it("Shift snaps lines to 45 degrees", () => {
    const flat = snapAngle({ x: 0, y: 0 }, { x: 100, y: 8 });
    expect(flat.y).toBe(0);
    expect(flat.x).toBeCloseTo(Math.hypot(100, 8), 4);
    const diag = boundsFromDrag("line", { x: 0, y: 0 }, { x: 100, y: 90 }, true);
    expect(diag.w).toBeCloseTo(diag.h);
  });

  it("a click makes a default-size shape centered on the pointer", () => {
    expect(boundsFromClick("rect", { x: 500, y: 500 })).toEqual({ x: 420, y: 450, w: 160, h: 100 });
  });
});
