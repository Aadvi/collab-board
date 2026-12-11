import type { BoardObject, ShapeType } from "../../doc/types";
import { isLinear } from "../../doc/types";
import type { Box, Point } from "./geometry";

/** World-space bounding box with positive width and height, for any object. */
export function boundsOf(obj: Pick<BoardObject, "type" | "x" | "y" | "w" | "h">): Box {
  if (!isLinear(obj.type)) return { x: obj.x, y: obj.y, w: obj.w, h: obj.h };
  return {
    x: Math.min(obj.x, obj.x + obj.w),
    y: Math.min(obj.y, obj.y + obj.h),
    w: Math.abs(obj.w),
    h: Math.abs(obj.h),
  };
}

export function lineEnd(obj: Pick<BoardObject, "x" | "y" | "w" | "h">): Point {
  return { x: obj.x + obj.w, y: obj.y + obj.h };
}

/** Distance from p to the segment a–b. */
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Whether `p` (world) is on the object. `tolerance` is in world units and makes
 * thin lines clickable; it also grows ellipses slightly so their edge is easy to grab.
 */
export function hitTest(obj: BoardObject, p: Point, tolerance: number): boolean {
  switch (obj.type) {
    case "line":
    case "arrow":
      return distanceToSegment(p, obj, lineEnd(obj)) <= tolerance + LINE_WIDTH / 2;
    case "ellipse": {
      const rx = obj.w / 2 + tolerance;
      const ry = obj.h / 2 + tolerance;
      if (rx <= 0 || ry <= 0) return false;
      const dx = (p.x - (obj.x + obj.w / 2)) / rx;
      const dy = (p.y - (obj.y + obj.h / 2)) / ry;
      return dx * dx + dy * dy <= 1;
    }
    default:
      return p.x >= obj.x && p.x <= obj.x + obj.w && p.y >= obj.y && p.y <= obj.y + obj.h;
  }
}

/** Objects are in paint order, so the last match is the one drawn on top. */
export function hitTestTopmost(
  objects: readonly BoardObject[],
  p: Point,
  tolerance: number,
): BoardObject | undefined {
  for (let i = objects.length - 1; i >= 0; i--) {
    const obj = objects[i];
    if (obj && hitTest(obj, p, tolerance)) return obj;
  }
  return undefined;
}

/** True when `inner` lies entirely inside `outer`. Used by box select. */
export function containsBox(outer: Box, inner: Box): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
}

export function boxFromPoints(a: Point, b: Point): Box {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(b.x - a.x),
    h: Math.abs(b.y - a.y),
  };
}

// ---- Resize handles ----

export type BoxHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export type LineHandle = "start" | "end";
export type Handle = BoxHandle | LineHandle;

const BOX_HANDLES: readonly BoxHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export function handlePositions(obj: BoardObject): { handle: Handle; at: Point }[] {
  if (isLinear(obj.type)) {
    return [
      { handle: "start", at: { x: obj.x, y: obj.y } },
      { handle: "end", at: lineEnd(obj) },
    ];
  }
  const b = boundsOf(obj);
  const xs = { w: b.x, c: b.x + b.w / 2, e: b.x + b.w };
  const ys = { n: b.y, c: b.y + b.h / 2, s: b.y + b.h };
  return BOX_HANDLES.map((handle) => {
    const x = handle.includes("w") ? xs.w : handle.includes("e") ? xs.e : xs.c;
    const y = handle.includes("n") ? ys.n : handle.includes("s") ? ys.s : ys.c;
    return { handle, at: { x, y } };
  });
}

/** The handle within `radius` (world units) of `p`, if any. */
export function handleAt(obj: BoardObject, p: Point, radius: number): Handle | null {
  for (const { handle, at } of handlePositions(obj)) {
    if (Math.abs(p.x - at.x) <= radius && Math.abs(p.y - at.y) <= radius) return handle;
  }
  return null;
}

export const MIN_SIZE = 8;
export const LINE_WIDTH = 2;

export type Bounds = Pick<BoardObject, "x" | "y" | "w" | "h">;

/**
 * New geometry when `handle` of `origin` is dragged to `p`.
 * Boxes flip cleanly when dragged past the opposite edge; Shift keeps the aspect
 * ratio on corners. Line endpoints snap to 45° with Shift.
 */
export function resizeObject(
  origin: BoardObject,
  handle: Handle,
  p: Point,
  keepAspect: boolean,
): Bounds {
  if (handle === "start" || handle === "end") {
    const end = lineEnd(origin);
    if (handle === "end") {
      const to = keepAspect ? snapAngle({ x: origin.x, y: origin.y }, p) : p;
      return { x: origin.x, y: origin.y, w: to.x - origin.x, h: to.y - origin.y };
    }
    const from = keepAspect ? snapAngle(end, p) : p;
    return { x: from.x, y: from.y, w: end.x - from.x, h: end.y - from.y };
  }

  const b = boundsOf(origin);
  let left = b.x;
  let top = b.y;
  let right = b.x + b.w;
  let bottom = b.y + b.h;
  if (handle.includes("w")) left = p.x;
  if (handle.includes("e")) right = p.x;
  if (handle.includes("n")) top = p.y;
  if (handle.includes("s")) bottom = p.y;

  const corner = handle.length === 2;
  if (keepAspect && corner && b.w > 0 && b.h > 0) {
    // Anchor the opposite corner and grow along the original aspect ratio.
    const anchorX = handle.includes("w") ? b.x + b.w : b.x;
    const anchorY = handle.includes("n") ? b.y + b.h : b.y;
    let dx = (handle.includes("w") ? left : right) - anchorX;
    let dy = (handle.includes("n") ? top : bottom) - anchorY;
    const ratio = b.w / b.h;
    if (Math.abs(dx) / ratio > Math.abs(dy)) dy = (Math.sign(dy) || 1) * (Math.abs(dx) / ratio);
    else dx = (Math.sign(dx) || 1) * Math.abs(dy) * ratio;
    left = Math.min(anchorX, anchorX + dx);
    right = Math.max(anchorX, anchorX + dx);
    top = Math.min(anchorY, anchorY + dy);
    bottom = Math.max(anchorY, anchorY + dy);
  }

  return {
    x: Math.min(left, right),
    y: Math.min(top, bottom),
    w: Math.max(MIN_SIZE, Math.abs(right - left)),
    h: Math.max(MIN_SIZE, Math.abs(bottom - top)),
  };
}

/** Rotates `p` around `origin` to the nearest 45° direction, keeping its distance. */
export function snapAngle(origin: Point, p: Point): Point {
  const dx = p.x - origin.x;
  const dy = p.y - origin.y;
  const length = Math.hypot(dx, dy);
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  const x = origin.x + Math.cos(angle) * length;
  const y = origin.y + Math.sin(angle) * length;
  // Clean up floating-point noise so horizontal lines are exactly horizontal.
  return { x: Math.round(x * 1e6) / 1e6, y: Math.round(y * 1e6) / 1e6 };
}

// ---- Creating shapes ----

/** Size of a shape created with a click instead of a drag. */
export const DEFAULT_SIZE: Record<ShapeType, { w: number; h: number }> = {
  rect: { w: 160, h: 100 },
  ellipse: { w: 140, h: 140 },
  sticky: { w: 200, h: 200 },
  text: { w: 240, h: 30 },
  line: { w: 160, h: 0 },
  arrow: { w: 160, h: 0 },
};

/**
 * Geometry of a shape being drawn from `start` to `current`. Shift makes boxes
 * square and snaps lines to 45°.
 */
export function boundsFromDrag(
  type: ShapeType,
  start: Point,
  current: Point,
  constrain: boolean,
): Bounds {
  if (isLinear(type)) {
    const end = constrain ? snapAngle(start, current) : current;
    return { x: start.x, y: start.y, w: end.x - start.x, h: end.y - start.y };
  }
  let dx = current.x - start.x;
  let dy = current.y - start.y;
  if (constrain) {
    const size = Math.max(Math.abs(dx), Math.abs(dy));
    dx = (Math.sign(dx) || 1) * size;
    dy = (Math.sign(dy) || 1) * size;
  }
  return {
    x: Math.min(start.x, start.x + dx),
    y: Math.min(start.y, start.y + dy),
    w: Math.max(MIN_SIZE, Math.abs(dx)),
    h: Math.max(MIN_SIZE, Math.abs(dy)),
  };
}

/** Geometry of a shape created with a single click at `at`: centered there, default size. */
export function boundsFromClick(type: ShapeType, at: Point): Bounds {
  const size = DEFAULT_SIZE[type];
  if (isLinear(type)) return { x: at.x - size.w / 2, y: at.y, w: size.w, h: 0 };
  return { x: at.x - size.w / 2, y: at.y - size.h / 2, w: size.w, h: size.h };
}
