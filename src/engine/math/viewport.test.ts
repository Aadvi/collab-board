import { describe, expect, it } from "vitest";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  fitToBox,
  panByScreen,
  screenToWorld,
  unionBoxes,
  worldToScreen,
  zoomAt,
  type Viewport,
} from "./viewport";

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 9);

describe("screen and world coordinates", () => {
  const view: Viewport = { x: 120, y: -40, zoom: 2.5 };

  it("round-trips a point", () => {
    const p = { x: 333, y: 77 };
    const back = worldToScreen(view, screenToWorld(view, p));
    close(back.x, p.x);
    close(back.y, p.y);
  });

  it("maps the screen origin to the camera position", () => {
    expect(screenToWorld(view, { x: 0, y: 0 })).toEqual({ x: 120, y: -40 });
  });
});

describe("zoomAt", () => {
  it("keeps the world point under the pointer fixed", () => {
    const view: Viewport = { x: 50, y: 20, zoom: 1 };
    const anchor = { x: 400, y: 300 };
    const before = screenToWorld(view, anchor);
    const after = screenToWorld(zoomAt(view, anchor, 1.8), anchor);
    close(after.x, before.x);
    close(after.y, before.y);
  });

  it("clamps to the zoom limits", () => {
    const start: Viewport = { x: 0, y: 0, zoom: 1 };
    expect(zoomAt(start, { x: 0, y: 0 }, 1000).zoom).toBe(MAX_ZOOM);
    expect(zoomAt(start, { x: 0, y: 0 }, 0.0001).zoom).toBe(MIN_ZOOM);
  });

  it("keeps the anchor fixed even when clamped", () => {
    const view: Viewport = { x: 0, y: 0, zoom: 7 };
    const anchor = { x: 200, y: 100 };
    const before = screenToWorld(view, anchor);
    const after = screenToWorld(zoomAt(view, anchor, 10), anchor);
    close(after.x, before.x);
    close(after.y, before.y);
  });
});

describe("panByScreen", () => {
  it("moves content with the pointer at any zoom", () => {
    const view: Viewport = { x: 10, y: 10, zoom: 2 };
    const world = { x: 60, y: 90 };
    const before = worldToScreen(view, world);
    const after = worldToScreen(panByScreen(view, 30, -12), world);
    close(after.x - before.x, 30);
    close(after.y - before.y, -12);
  });
});

describe("fitToBox", () => {
  it("centers content and fits it inside the padding", () => {
    const content = { x: 1000, y: 500, w: 2000, h: 500 };
    const view = fitToBox(content, 1000, 800, 50);
    const center = worldToScreen(view, { x: 2000, y: 750 });
    close(center.x, 500);
    close(center.y, 400);
    close(view.zoom, 900 / 2000);
  });

  it("does not zoom past 100% for small content", () => {
    expect(fitToBox({ x: 0, y: 0, w: 10, h: 10 }, 1000, 800).zoom).toBe(1);
  });
});

describe("unionBoxes", () => {
  it("returns null for no boxes", () => {
    expect(unionBoxes([])).toBeNull();
  });

  it("bounds every box", () => {
    expect(
      unionBoxes([
        { x: 0, y: 0, w: 10, h: 10 },
        { x: -5, y: 20, w: 5, h: 5 },
      ]),
    ).toEqual({ x: -5, y: 0, w: 15, h: 25 });
  });
});
