import type { BoardModel, BoardRect } from "../doc/model";
import { idle, transition, type Effect, type GestureEvent, type GestureState } from "./fsm";
import { hitTestTopmost, type Point } from "./math/geometry";
import {
  fitToBox,
  initialViewport,
  panByScreen,
  screenToWorld,
  unionBoxes,
  visibleWorldBox,
  zoomAt,
  type Viewport,
} from "./math/viewport";
import { canvasTheme as theme } from "./theme";

/** What the React shell needs to show. Replaced (never mutated) on every change. */
export type EditorSnapshot = {
  zoom: number;
  selection: readonly string[];
  canUndo: boolean;
  canRedo: boolean;
};

const ZOOM_STEP = 1.25;

/**
 * Owns the canvas: input, the gesture state machine, the camera and the render loop.
 * Lives outside React so pointer moves never trigger a React render; the shell
 * reads a small snapshot through `subscribe`/`getSnapshot`.
 */
export class CanvasController {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly resizeObserver: ResizeObserver;
  private readonly listeners = new Set<() => void>();
  private frame = 0;
  private dirty = true;
  private dpr = 1;
  private width = 0;
  private height = 0;

  private view: Viewport = initialViewport;
  private gesture: GestureState = idle;
  private selection: string[] = [];
  private pendingMove: Map<string, Point> | null = null;
  private spaceHeld = false;
  private hoverId: string | null = null;
  private snapshot: EditorSnapshot;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly model: BoardModel,
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser does not support the Canvas 2D API.");
    this.ctx = ctx;
    this.snapshot = this.buildSnapshot();

    // Local and remote edits both arrive here, so they share one render path.
    model.objects.observeDeep(this.onDocChange);
    model.undoManager.on("stack-item-added", this.onHistoryChange);
    model.undoManager.on("stack-item-popped", this.onHistoryChange);
    model.undoManager.on("stack-cleared", this.onHistoryChange);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);

    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerCancel);
    canvas.addEventListener("lostpointercapture", this.onPointerCancel);
    canvas.addEventListener("wheel", this.onWheel, { passive: false });
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onWindowBlur);

    this.resize();
    this.frame = requestAnimationFrame(this.tick);
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.model.objects.unobserveDeep(this.onDocChange);
    this.model.undoManager.off("stack-item-added", this.onHistoryChange);
    this.model.undoManager.off("stack-item-popped", this.onHistoryChange);
    this.model.undoManager.off("stack-cleared", this.onHistoryChange);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerCancel);
    this.canvas.removeEventListener("lostpointercapture", this.onPointerCancel);
    this.canvas.removeEventListener("wheel", this.onWheel);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onWindowBlur);
    this.listeners.clear();
  }

  // ---- Snapshot for React (useSyncExternalStore) ----

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): EditorSnapshot => this.snapshot;

  private publish() {
    const next = this.buildSnapshot();
    const prev = this.snapshot;
    if (
      next.zoom === prev.zoom &&
      next.canUndo === prev.canUndo &&
      next.canRedo === prev.canRedo &&
      next.selection.length === prev.selection.length &&
      next.selection.every((id, i) => id === prev.selection[i])
    ) {
      return;
    }
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }

  private buildSnapshot(): EditorSnapshot {
    return {
      zoom: this.view.zoom,
      selection: [...this.selection],
      canUndo: this.model.undoManager.canUndo(),
      canRedo: this.model.undoManager.canRedo(),
    };
  }

  // ---- Commands (toolbar and shortcuts) ----

  undo() {
    if (this.gesture.kind !== "idle") return;
    this.model.undo();
  }

  redo() {
    if (this.gesture.kind !== "idle") return;
    this.model.redo();
  }

  bringToFront() {
    this.model.bringToFront(this.selection);
  }

  sendToBack() {
    this.model.sendToBack(this.selection);
  }

  zoomIn() {
    this.setView(zoomAt(this.view, this.center(), ZOOM_STEP));
  }

  zoomOut() {
    this.setView(zoomAt(this.view, this.center(), 1 / ZOOM_STEP));
  }

  resetZoom() {
    this.setView(zoomAt(this.view, this.center(), 1 / this.view.zoom));
  }

  fitToContent() {
    const box = unionBoxes(this.model.readRects());
    if (!box) return;
    this.setView(fitToBox(box, this.width, this.height));
  }

  // ---- Internals ----

  private onDocChange = () => {
    // Drop selected objects that someone else deleted.
    const ids = new Set(this.model.objects.keys());
    const kept = this.selection.filter((id) => ids.has(id));
    if (kept.length !== this.selection.length) this.selection = kept;
    this.invalidate();
    this.publish();
  };

  private onHistoryChange = () => this.publish();

  private setView(view: Viewport) {
    this.view = view;
    this.invalidate();
    this.publish();
  }

  private center(): Point {
    return { x: this.width / 2, y: this.height / 2 };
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
    const positions = this.pendingMove;
    this.pendingMove = null;
    this.model.moveTo(positions);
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

  private screenPoint(event: PointerEvent | WheelEvent): Point {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private dispatch(event: GestureEvent) {
    const { state, effects } = transition(this.gesture, event);
    this.gesture = state;
    for (const effect of effects) this.apply(effect);
  }

  private apply(effect: Effect) {
    switch (effect.type) {
      case "select":
        this.selection = effect.ids;
        this.invalidate();
        this.publish();
        break;
      case "beginEdit":
        this.model.beginEdit();
        break;
      case "move":
        this.pendingMove = effect.positions;
        break;
      case "endEdit":
        this.flushMove();
        this.model.endEdit();
        break;
      case "pan":
        this.setView(panByScreen(this.view, effect.dx, effect.dy));
        break;
      case "cursor":
        this.updateCursor(effect.cursor);
        break;
    }
  }

  private updateCursor(hint?: "default" | "grabbing" | "move") {
    let cursor: string = hint ?? "default";
    if (this.gesture.kind === "idle") {
      cursor = this.spaceHeld ? "grab" : this.hoverId ? "move" : "default";
    }
    this.canvas.style.cursor = cursor;
  }

  private onPointerDown = (event: PointerEvent) => {
    if (this.gesture.kind !== "idle") return;
    const screen = this.screenPoint(event);
    const world = screenToWorld(this.view, screen);
    const rects = this.model.readRects();
    const hit = hitTestTopmost(rects, world);

    this.canvas.focus({ preventScroll: true });
    // Capture keeps the gesture alive when the pointer leaves the canvas.
    this.canvas.setPointerCapture(event.pointerId);
    if (event.button === 1) event.preventDefault();

    this.dispatch({
      type: "down",
      pointerId: event.pointerId,
      screen,
      world,
      button: event.button,
      shift: event.shiftKey,
      spaceHeld: this.spaceHeld,
      hitId: hit?.id ?? null,
      selection: this.selection,
      positions: new Map(rects.map((r) => [r.id, { x: r.x, y: r.y }])),
    });

    if (this.gesture.kind === "idle" && this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }
  };

  private onPointerMove = (event: PointerEvent) => {
    const screen = this.screenPoint(event);
    const world = screenToWorld(this.view, screen);

    if (this.gesture.kind !== "idle") {
      this.dispatch({ type: "move", pointerId: event.pointerId, screen, world });
      return;
    }

    const hoverId = hitTestTopmost(this.model.readRects(), world)?.id ?? null;
    if (hoverId !== this.hoverId) {
      this.hoverId = hoverId;
      this.updateCursor();
      this.invalidate();
    }
  };

  private onPointerUp = (event: PointerEvent) => {
    if (this.gesture.kind === "idle") return;
    const screen = this.screenPoint(event);
    const world = screenToWorld(this.view, screen);
    this.dispatch({ type: "up", pointerId: event.pointerId, screen, world });
    if (this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }
    this.updateCursor();
  };

  private onPointerCancel = () => {
    if (this.gesture.kind === "idle") return;
    this.dispatch({ type: "cancel" });
    this.updateCursor();
  };

  private onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.height : 1;
    const dx = event.deltaX * unit;
    const dy = event.deltaY * unit;
    if (event.ctrlKey || event.metaKey) {
      // Trackpad pinch arrives as ctrl + wheel; so does ctrl + mouse wheel.
      this.setView(zoomAt(this.view, this.screenPoint(event), Math.exp(-dy * 0.0025)));
    } else {
      // Two-finger scroll pans. Shift + wheel pans sideways on a mouse.
      const sx = event.shiftKey && dx === 0 ? dy : dx;
      const sy = event.shiftKey && dx === 0 ? 0 : dy;
      this.setView(panByScreen(this.view, -sx, -sy));
    }
  };

  private onKeyDown = (event: KeyboardEvent) => {
    if (isTypingTarget(event.target)) return;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();

    if (event.code === "Space" && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      if (!this.spaceHeld) {
        this.spaceHeld = true;
        this.updateCursor();
      }
      return;
    }
    if (mod && key === "z") {
      event.preventDefault();
      if (event.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (mod && key === "y") {
      event.preventDefault();
      this.redo();
      return;
    }
    if (mod && (key === "=" || key === "+")) {
      event.preventDefault();
      this.zoomIn();
      return;
    }
    if (mod && key === "-") {
      event.preventDefault();
      this.zoomOut();
      return;
    }
    if (mod && key === "0") {
      event.preventDefault();
      this.resetZoom();
      return;
    }
    if (mod) return;
    if (event.shiftKey && event.code === "Digit1") {
      this.fitToContent();
      return;
    }
    if (key === "]") this.bringToFront();
    else if (key === "[") this.sendToBack();
    else if (key === "escape") {
      if (this.gesture.kind !== "idle") {
        this.dispatch({ type: "cancel" });
        this.updateCursor();
      } else if (this.selection.length > 0) {
        this.apply({ type: "select", ids: [] });
      }
    }
  };

  private onKeyUp = (event: KeyboardEvent) => {
    if (event.code === "Space" && this.spaceHeld) {
      this.spaceHeld = false;
      this.updateCursor();
    }
  };

  private onWindowBlur = () => {
    this.spaceHeld = false;
    this.onPointerCancel();
    this.updateCursor();
  };

  // ---- Rendering ----

  private render() {
    const { ctx, view } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = theme.surface;
    ctx.fillRect(0, 0, this.width, this.height);
    this.drawGrid();

    // World transform: screen = (world - camera) * zoom.
    ctx.setTransform(
      this.dpr * view.zoom,
      0,
      0,
      this.dpr * view.zoom,
      -view.x * view.zoom * this.dpr,
      -view.y * view.zoom * this.dpr,
    );

    const rects = this.model.readRects();
    const visible = visibleWorldBox(view, this.width, this.height);
    const selected = new Set(this.selection);
    const px = 1 / view.zoom; // one screen pixel in world units

    for (const rect of rects) {
      if (!intersects(rect, visible)) continue;
      ctx.beginPath();
      ctx.roundRect(rect.x, rect.y, rect.w, rect.h, theme.cornerRadius);
      ctx.fillStyle = rect.fill;
      ctx.fill();
      const hovered = rect.id === this.hoverId && !selected.has(rect.id);
      ctx.lineWidth = (hovered ? 2 : 1) * px;
      ctx.strokeStyle = hovered ? theme.accent : theme.shapeStroke;
      ctx.stroke();
    }

    // Selection outlines go on top so they're never hidden by other shapes.
    ctx.lineWidth = 2 * px;
    ctx.strokeStyle = theme.accent;
    for (const rect of rects) {
      if (!selected.has(rect.id)) continue;
      const gap = 4 * px;
      ctx.beginPath();
      ctx.roundRect(
        rect.x - gap,
        rect.y - gap,
        rect.w + gap * 2,
        rect.h + gap * 2,
        theme.cornerRadius + gap,
      );
      ctx.stroke();
    }
  }

  private drawGrid() {
    const { ctx, view } = this;
    let step = theme.gridSpacing;
    // Thin out the dots when zoomed far out so the grid never turns into noise.
    while (step * view.zoom < 12) step *= 2;
    const screenStep = step * view.zoom;
    const offsetX = (-view.x * view.zoom) % screenStep;
    const offsetY = (-view.y * view.zoom) % screenStep;
    const size = Math.min(2, Math.max(1, view.zoom * 1.5));

    ctx.fillStyle = theme.gridDot;
    for (let x = offsetX < 0 ? offsetX + screenStep : offsetX; x < this.width; x += screenStep) {
      for (let y = offsetY < 0 ? offsetY + screenStep : offsetY; y < this.height; y += screenStep) {
        ctx.fillRect(x - size / 2, y - size / 2, size, size);
      }
    }
  }
}

function intersects(a: BoardRect, b: { x: number; y: number; w: number; h: number }): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}
