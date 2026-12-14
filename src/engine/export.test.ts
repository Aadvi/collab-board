import { describe, expect, it } from "vitest";
import { shapeDefaults, type BoardObject } from "../doc/types";
import { EXPORT_PADDING, exportFilename, MAX_EXPORT_PIXELS, MAX_EXPORT_SIDE, planExport } from "./export";

const shape = (x: number, y: number, w: number, h: number, type: BoardObject["type"] = "rect"): BoardObject => ({
  id: `${x},${y}`,
  type,
  x,
  y,
  w,
  h,
  z: "a0",
  text: "",
  ...shapeDefaults[type],
});

describe("planExport", () => {
  it("captures the shapes' bounds plus padding at the requested scale", () => {
    const plan = planExport([shape(0, 0, 100, 50), shape(200, 100, 50, 50)], 2)!;
    expect(plan.area).toEqual({ x: -EXPORT_PADDING, y: -EXPORT_PADDING, w: 250 + 2 * EXPORT_PADDING, h: 150 + 2 * EXPORT_PADDING });
    expect(plan.scale).toBe(2);
    expect(plan.width).toBe((250 + 2 * EXPORT_PADDING) * 2);
    expect(plan.height).toBe((150 + 2 * EXPORT_PADDING) * 2);
  });

  it("includes lines drawn backwards", () => {
    const plan = planExport([shape(100, 100, -80, -60, "line")], 1)!;
    expect(plan.area.x).toBe(20 - EXPORT_PADDING);
    expect(plan.area.y).toBe(40 - EXPORT_PADDING);
  });

  it("returns null for an empty board", () => {
    expect(planExport([], 2)).toBeNull();
  });

  it("scales down instead of making an image the browser can't create", () => {
    const wide = planExport([shape(0, 0, 40_000, 100)], 3)!;
    expect(wide.width).toBeLessThanOrEqual(MAX_EXPORT_SIDE);
    expect(wide.scale).toBeLessThan(1);

    const huge = planExport([shape(0, 0, 12_000, 12_000)], 3)!;
    expect(huge.width * huge.height).toBeLessThanOrEqual(MAX_EXPORT_PIXELS);
    expect(huge.width).toBeLessThanOrEqual(MAX_EXPORT_SIDE);
  });
});

describe("exportFilename", () => {
  it("names the board, the scope and the local date", () => {
    const day = new Date(2026, 11, 5, 23, 30);
    expect(exportFilename("AbC123xYz", day)).toBe("collab-board-AbC123xYz-2026-12-05.png");
    expect(exportFilename("AbC123xYz", day, true)).toBe("collab-board-AbC123xYz-selection-2026-12-05.png");
  });
});
