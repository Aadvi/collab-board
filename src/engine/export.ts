import type { BoardObject } from "../doc/types";
import type { Box } from "./math/geometry";
import { boundsOf } from "./math/shapes";
import { unionBoxes } from "./math/viewport";
import { drawObject } from "./painters";
import { canvasTheme as theme } from "./theme";

export type ExportOptions = {
  /** Pixels per board unit: 1, 2 or 3. */
  scale: number;
  /** Fill with the board colour, or leave transparent. */
  background: boolean;
};

/** Space around the shapes in the image, in board units. */
export const EXPORT_PADDING = 32;
/** Browsers refuse canvases much larger than this on either side. */
export const MAX_EXPORT_SIDE = 16_384;
/** ...or with more pixels than this in total (about 16k × 8k). */
export const MAX_EXPORT_PIXELS = 134_000_000;

export type ExportPlan = {
  /** The board area to capture, padding included. */
  area: Box;
  /** The scale actually used: lowered if the requested one would exceed browser limits. */
  scale: number;
  width: number;
  height: number;
};

/**
 * Works out what to capture: the shapes' bounds plus padding, at the requested
 * scale, scaled down if the image would be too big for the browser. Returns
 * null when there's nothing to export.
 */
export function planExport(objects: readonly BoardObject[], requestedScale: number): ExportPlan | null {
  const bounds = unionBoxes(objects.map(boundsOf));
  if (!bounds) return null;
  const area = {
    x: bounds.x - EXPORT_PADDING,
    y: bounds.y - EXPORT_PADDING,
    w: bounds.w + EXPORT_PADDING * 2,
    h: bounds.h + EXPORT_PADDING * 2,
  };
  let scale = requestedScale;
  scale = Math.min(scale, MAX_EXPORT_SIDE / area.w, MAX_EXPORT_SIDE / area.h);
  scale = Math.min(scale, Math.sqrt(MAX_EXPORT_PIXELS / (area.w * area.h)));
  const width = Math.max(1, Math.floor(area.w * scale));
  const height = Math.max(1, Math.floor(area.h * scale));
  return { area, scale, width, height };
}

/**
 * Draws shapes into a new canvas, at full detail whatever the on-screen zoom,
 * without the grid, selections, handles or anyone's cursor.
 */
export function renderExport(objects: readonly BoardObject[], plan: ExportPlan, background: boolean): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = plan.width;
  canvas.height = plan.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser does not support the Canvas 2D API.");
  if (background) {
    ctx.fillStyle = theme.surface;
    ctx.fillRect(0, 0, plan.width, plan.height);
  }
  ctx.setTransform(plan.scale, 0, 0, plan.scale, -plan.area.x * plan.scale, -plan.area.y * plan.scale);
  // Outlines stay one screen pixel wide at 1x and scale with the image.
  const px = 1 / Math.max(1, plan.scale);
  for (const obj of objects) drawObject(ctx, obj, px, { hovered: false, hideText: false });
  return canvas;
}

export function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not create the image."))), "image/png");
  });
}

/** Saves a file through a temporary link, the standard way to trigger a download. */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** e.g. collab-board-AbC123xYz-2026-12-15.png */
export function exportFilename(boardId: string, now = new Date(), selection = false): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `collab-board-${boardId}${selection ? "-selection" : ""}-${date}.png`;
}
