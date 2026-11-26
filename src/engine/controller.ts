import { moveRect, readRects, type Board } from "../doc/board";
import { hitTestTopmost, type Point } from "./math/geometry";
import { canvasTheme as theme } from "./theme";

type Drag = { id: string; pointerId: number; grabOffset: Point };

/**
 * Owns the canvas: input, the render loop and document writes.
 * Lives outside React so pointer moves never trigger a React render.
 */
export class CanvasController {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly resizeObserver: ResizeObserver;
  private readonly onDocChange = () => this.invalidate();
  private frame = 0;
  private dirty = true;
  private dpr = 1;
  private width = 0;
  private height = 0;
  private drag: Drag | null = null;
  private pendingMove: { id: string; x: number; y: number } | null = null;
  private hoverId: string | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly board: Board,
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser does not support the Canvas 2D API.");
    this.ctx = ctx;

    // Local and remote edits both arrive here, so they share one render path.
    board.objects.observeDeep(this.onDocChange);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);

    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerUp);
    canvas.addEventListener("pointerleave", this.onPointerLeave);

    this.resize();
    this.frame = requestAnimationFrame(this.tick);
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.board.objects.unobserveDeep(this.onDocChange);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
  }

  private invalidate() {
    this.dirty = true;
  }

  private tick = () => {
    // At most one document write per frame while dragging.
    this.flushMove();
    if (this.dirty) {
      this.dirty = false;
      this.render();
    }
    this.frame = requestAnimationFrame(this.tick);
  };

  private flushMove() {
    if (!this.pendingMove) return;
    const { id, x, y } = this.pendingMove;
    this.pendingMove = null;
    moveRect(this.board, id, x, y);
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.width = rect.width;
    this.height = rect.height;
    this.canvas.width = Math.round(rect.width * this.dpr);
    this.canvas.height = Math.round(rect.height * this.dpr);
    this.invalidate();
  }

  private toPoint(event: PointerEvent): Point {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const point = this.toPoint(event);
    const hit = hitTestTopmost(readRects(this.board.objects), point);
    if (!hit) return;

    // Capture keeps the drag alive when the pointer leaves the canvas.
    this.canvas.setPointerCapture(event.pointerId);
    this.drag = {
      id: hit.id,
      pointerId: event.pointerId,
      grabOffset: { x: point.x - hit.x, y: point.y - hit.y },
    };
    this.canvas.style.cursor = "grabbing";
    this.invalidate();
  };

  private onPointerMove = (event: PointerEvent) => {
    const point = this.toPoint(event);

    if (this.drag && event.pointerId === this.drag.pointerId) {
      this.pendingMove = {
        id: this.drag.id,
        x: point.x - this.drag.grabOffset.x,
        y: point.y - this.drag.grabOffset.y,
      };
      return;
    }

    const hit = hitTestTopmost(readRects(this.board.objects), point);
    const hoverId = hit?.id ?? null;
    if (hoverId !== this.hoverId) {
      this.hoverId = hoverId;
      this.canvas.style.cursor = hoverId ? "grab" : "";
      this.invalidate();
    }
  };

  private onPointerUp = (event: PointerEvent) => {
    if (!this.drag || event.pointerId !== this.drag.pointerId) return;
    this.flushMove();
    if (this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }
    this.drag = null;
    this.canvas.style.cursor = this.hoverId ? "grab" : "";
    this.invalidate();
  };

  private onPointerLeave = () => {
    if (this.drag || !this.hoverId) return;
    this.hoverId = null;
    this.canvas.style.cursor = "";
    this.invalidate();
  };

  private render() {
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = theme.surface;
    ctx.fillRect(0, 0, this.width, this.height);
    this.drawGrid();

    const activeId = this.drag?.id ?? this.hoverId;
    for (const rect of readRects(this.board.objects)) {
      ctx.beginPath();
      ctx.roundRect(rect.x, rect.y, rect.w, rect.h, theme.cornerRadius);
      ctx.fillStyle = rect.fill;
      ctx.fill();
      const active = rect.id === activeId;
      ctx.lineWidth = active ? 2 : 1;
      ctx.strokeStyle = active ? theme.accent : theme.shapeStroke;
      ctx.stroke();
    }
  }

  private drawGrid() {
    const { ctx } = this;
    const step = theme.gridSpacing;
    ctx.fillStyle = theme.gridDot;
    for (let x = step; x < this.width; x += step) {
      for (let y = step; y < this.height; y += step) {
        ctx.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
      }
    }
  }
}
