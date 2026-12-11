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
      if (obj.type === "sticky") {
        ctx.save();
        ctx.shadowColor = "rgba(27, 34, 48, 0.12)";
        // Shadow values are in screen pixels, so the shadow looks the same at any zoom.
        ctx.shadowBlur = 8;
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = obj.fill;
        ctx.fill();
        ctx.restore();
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

  if ((obj.type === "sticky" || obj.type === "text") && !opts.hideText && obj.text) {
    drawText(ctx, obj);
  }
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
  const lines = wrapText((s) => ctx.measureText(s).width, obj.text, obj.w - pad * 2);
  const offset = (TEXT.lineHeight - TEXT.fontSize) / 2;
  lines.forEach((line, i) => {
    ctx.fillText(line, obj.x + pad, obj.y + pad + offset + i * TEXT.lineHeight);
  });
  ctx.restore();
}
