import type { Box, Point } from "./geometry";

/**
 * The camera. `x`/`y` is the world point shown at the screen's top-left corner,
 * `zoom` is screen pixels per world unit:
 *   screen = (world - camera) * zoom
 *   world  = screen / zoom + camera
 */
export type Viewport = { x: number; y: number; zoom: number };

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

export const initialViewport: Viewport = { x: 0, y: 0, zoom: 1 };

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function screenToWorld(view: Viewport, p: Point): Point {
  return { x: p.x / view.zoom + view.x, y: p.y / view.zoom + view.y };
}

export function worldToScreen(view: Viewport, p: Point): Point {
  return { x: (p.x - view.x) * view.zoom, y: (p.y - view.y) * view.zoom };
}

/** Moves the camera by a screen-space delta (dragging the canvas right moves content right). */
export function panByScreen(view: Viewport, dx: number, dy: number): Viewport {
  return { ...view, x: view.x - dx / view.zoom, y: view.y - dy / view.zoom };
}

/**
 * Zooms by `factor`, keeping the world point under `anchor` (a screen point) fixed,
 * so zooming happens around the pointer rather than the corner.
 */
export function zoomAt(view: Viewport, anchor: Point, factor: number): Viewport {
  const zoom = clampZoom(view.zoom * factor);
  const world = screenToWorld(view, anchor);
  return { zoom, x: world.x - anchor.x / zoom, y: world.y - anchor.y / zoom };
}

/** The world-space rectangle currently visible on a screen of the given size. */
export function visibleWorldBox(view: Viewport, screenW: number, screenH: number): Box {
  return { x: view.x, y: view.y, w: screenW / view.zoom, h: screenH / view.zoom };
}

/** Smallest box containing every box, or null for an empty list. */
export function unionBoxes(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/**
 * Centers `content` on screen with `padding` screen pixels around it.
 * Never zooms in past 100%, so a single small shape isn't blown up.
 */
export function fitToBox(
  content: Box,
  screenW: number,
  screenH: number,
  padding = 64,
): Viewport {
  const availW = Math.max(1, screenW - padding * 2);
  const availH = Math.max(1, screenH - padding * 2);
  const zoom = clampZoom(
    Math.min(1, availW / Math.max(1, content.w), availH / Math.max(1, content.h)),
  );
  const cx = content.x + content.w / 2;
  const cy = content.y + content.h / 2;
  return { zoom, x: cx - screenW / 2 / zoom, y: cy - screenH / 2 / zoom };
}
