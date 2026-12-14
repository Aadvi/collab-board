import type { BoardObject } from "../doc/types";
import { LINE_WIDTH, lineEnd } from "./math/shapes";
import { canvasTheme as theme } from "./theme";

/** Text metrics in world units. The text editor overlay scales these by zoom to line up. */
export const TEXT = {
  fontSize: 16,
  lineHeight: 22,
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  color: "#1B2230",
  stickyPadding: 14,
  textPadding: 4,
} as const;

export function textPadding(obj: Pick<BoardObject, "type">): number {
  return obj.type === "sticky" ? TEXT.stickyPadding : TEXT.textPadding;
}

/** Breaks text into lines that fit `maxWidth`, honoring explicit newlines. */
export function wrapText(
  measure: (s: string) => number,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    const words = paragraph.split(/(\s+)/).filter((w) => w.length > 0);
    let line = "";
    for (const word of words) {
      const candidate = line + word;
      if (line !== "" && measure(candidate.trimEnd()) > maxWidth) {
        lines.push(line.trimEnd());
        line = word.trimStart();
      } else {
        line = candidate;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

/**
 * Wrapping measures text word by word, which adds up with thousands of notes
 * on screen. Results only depend on the text and the width (the font is fixed),
 * so they're cached; the oldest entries go first once it's full.
 */
const wrapCache = new Map<string, string[]>();
const WRAP_CACHE_SIZE = 4000;

function wrapCached(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const key = `${Math.round(maxWidth * 10)}|${text}`;
  const hit = wrapCache.get(key);
  if (hit) return hit;
  const lines = wrapText((s) => ctx.measureText(s).width, text, maxWidth);
  if (wrapCache.size >= WRAP_CACHE_SIZE) wrapCache.delete(wrapCache.keys().next().value!);
  wrapCache.set(key, lines);
  return lines;
}

/** Below this on-screen font size (px), text is unreadable anyway, so it's skipped. */
const MIN_TEXT_SCREEN_PX = 4;
/** Zoomed out past this (world units per screen pixel), notes get a flat shadow instead of a blurred one. */
const BLUR_SHADOW_MAX_PX = 1.5;

/** Height a text object needs to show all its lines at `width`. */
export function measureTextHeight(ctx: CanvasRenderingContext2D, text: string, width: number): number {
  ctx.save();
  ctx.font = `${TEXT.fontSize}px ${TEXT.fontFamily}`;
  const lines = wrapText((s) => ctx.measureText(s).width, text, width - TEXT.textPadding * 2);
  ctx.restore();
  return Math.max(1, lines.length) * TEXT.lineHeight + TEXT.textPadding * 2;
}

/** Draws one object in world coordinates (the context already has the camera transform). */
export function drawObject(
  ctx: CanvasRenderingContext2D,
  obj: BoardObject,
  px: number,
  opts: { hovered: boolean; hideText: boolean },
) {
  switch (obj.type) {
    case "rect":
    case "sticky":
      ctx.beginPath();
      ctx.roundRect(obj.x, obj.y, obj.w, obj.h, obj.type === "sticky" ? 4 : theme.cornerRadius);
      if (obj.type === "sticky" && px <= BLUR_SHADOW_MAX_PX) {
        ctx.save();
        ctx.shadowColor = "rgba(27, 34, 48, 0.12)";
        // Shadow values are in screen pixels, so the shadow looks the same at any zoom.
        ctx.shadowBlur = 8;
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = obj.fill;
        ctx.fill();
        ctx.restore();
      } else if (obj.type === "sticky") {
        // Zoomed far out, a blurred shadow per note is the most expensive thing on
        // screen and too small to see; a flat offset shape reads the same.
        ctx.save();
        ctx.fillStyle = "rgba(27, 34, 48, 0.10)";
        ctx.fillRect(obj.x, obj.y + 2 * px, obj.w, obj.h);
        ctx.restore();
        ctx.fillStyle = obj.fill;
        ctx.fill();
      } else {
        ctx.fillStyle = obj.fill;
        ctx.fill();
      }
      strokeOutline(ctx, obj, px, opts.hovered);
      break;
    case "ellipse":
      ctx.beginPath();
      ctx.ellipse(obj.x + obj.w / 2, obj.y + obj.h / 2, obj.w / 2, obj.h / 2, 0, 0, Math.PI * 2);
      ctx.fillStyle = obj.fill;
      ctx.fill();
      strokeOutline(ctx, obj, px, opts.hovered);
      break;
    case "line":
    case "arrow":
      drawLine(ctx, obj, opts.hovered ? theme.accent : obj.stroke);
      break;
    case "text":
      if (opts.hovered) {
        ctx.beginPath();
        ctx.rect(obj.x, obj.y, obj.w, obj.h);
        ctx.lineWidth = px;
        ctx.strokeStyle = theme.accent;
        ctx.stroke();
      }
      break;
  }

  if ((obj.type === "sticky" || obj.type === "text") && !opts.hideText && obj.text && TEXT.fontSize / px >= MIN_TEXT_SCREEN_PX) {
    drawText(ctx, obj);
  }
}

/**
 * Zoomed out past this (world units per screen pixel, i.e. below 40% zoom),
 * shapes are a few pixels across: outlines, shadows and text can't be seen.
 */
export const LOW_DETAIL_PX = 2.5;

/**
 * Draws many shapes cheaply for a zoomed-out view. Shapes are batched into one
 * path per run of the same colour, so paint order is kept exactly while
 * thousands of shapes cost a handful of fill calls instead of one each.
 */
export function drawLowDetail(ctx: CanvasRenderingContext2D, objects: readonly BoardObject[], px: number) {
  let path: Path2D | null = null;
  let color = "";
  let mode: "fill" | "stroke" = "fill";
  const flush = () => {
    if (!path) return;
    if (mode === "fill") {
      ctx.fillStyle = color;
      ctx.fill(path);
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(LINE_WIDTH, px);
      ctx.lineCap = "round";
      ctx.stroke(path);
    }
    path = null;
  };
  for (const obj of objects) {
    if (obj.type === "text") continue; // transparent box; its text is too small to read
    const linear = obj.type === "line" || obj.type === "arrow";
    const nextMode = linear ? "stroke" : "fill";
    const nextColor = linear ? obj.stroke : obj.fill;
    if (!path || nextMode !== mode || nextColor !== color) {
      flush();
      path = new Path2D();
      mode = nextMode;
      color = nextColor;
    }
    if (linear) {
      path.moveTo(obj.x, obj.y);
      path.lineTo(obj.x + obj.w, obj.y + obj.h);
    } else if (obj.type === "ellipse") {
      path.moveTo(obj.x + obj.w, obj.y + obj.h / 2);
      path.ellipse(obj.x + obj.w / 2, obj.y + obj.h / 2, obj.w / 2, obj.h / 2, 0, 0, Math.PI * 2);
    } else {
      path.rect(obj.x, obj.y, obj.w, obj.h);
    }
  }
  flush();
}

/** The hover highlight, drawn on the overlay layer above the shape. */
export function drawHoverOutline(ctx: CanvasRenderingContext2D, obj: BoardObject, px: number) {
  ctx.save();
  switch (obj.type) {
    case "rect":
    case "sticky":
      ctx.beginPath();
      ctx.roundRect(obj.x, obj.y, obj.w, obj.h, obj.type === "sticky" ? 4 : theme.cornerRadius);
      ctx.lineWidth = 2 * px;
      ctx.strokeStyle = theme.accent;
      ctx.stroke();
      break;
    case "ellipse":
      ctx.beginPath();
      ctx.ellipse(obj.x + obj.w / 2, obj.y + obj.h / 2, obj.w / 2, obj.h / 2, 0, 0, Math.PI * 2);
      ctx.lineWidth = 2 * px;
      ctx.strokeStyle = theme.accent;
      ctx.stroke();
      break;
    case "line":
    case "arrow":
      drawLine(ctx, obj, theme.accent);
      break;
    case "text":
      ctx.beginPath();
      ctx.rect(obj.x, obj.y, obj.w, obj.h);
      ctx.lineWidth = px;
      ctx.strokeStyle = theme.accent;
      ctx.stroke();
      break;
  }
  ctx.restore();
}

function strokeOutline(ctx: CanvasRenderingContext2D, obj: BoardObject, px: number, hovered: boolean) {
  ctx.lineWidth = (hovered ? 2 : 1) * px;
  ctx.strokeStyle = hovered ? theme.accent : obj.stroke;
  ctx.stroke();
}

function drawLine(ctx: CanvasRenderingContext2D, obj: BoardObject, color: string) {
  const end = lineEnd(obj);
  ctx.lineWidth = LINE_WIDTH;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(obj.x, obj.y);
  ctx.lineTo(end.x, end.y);
  ctx.stroke();

  if (obj.type === "arrow") {
    const angle = Math.atan2(obj.h, obj.w);
    const size = 12;
    const spread = Math.PI / 7;
    ctx.beginPath();
    ctx.moveTo(end.x - size * Math.cos(angle - spread), end.y - size * Math.sin(angle - spread));
    ctx.lineTo(end.x, end.y);
    ctx.lineTo(end.x - size * Math.cos(angle + spread), end.y - size * Math.sin(angle + spread));
    ctx.stroke();
  }
}

function drawText(ctx: CanvasRenderingContext2D, obj: BoardObject) {
  const pad = textPadding(obj);
  ctx.save();
  ctx.beginPath();
  ctx.rect(obj.x, obj.y, obj.w, obj.h);
  ctx.clip();
  ctx.font = `${TEXT.fontSize}px ${TEXT.fontFamily}`;
  ctx.fillStyle = TEXT.color;
  ctx.textBaseline = "top";
  const lines = wrapCached(ctx, obj.text, obj.w - pad * 2);
  const offset = (TEXT.lineHeight - TEXT.fontSize) / 2;
  lines.forEach((line, i) => {
    ctx.fillText(line, obj.x + pad, obj.y + pad + offset + i * TEXT.lineHeight);
  });
  ctx.restore();
}
