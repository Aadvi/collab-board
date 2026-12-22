import { comparePaintOrder, type BoardModel, type Bounds } from "../doc/model";
import { hasText, isLinear, MAX_SHAPES, shapeDefaults, type BoardObject, type Tool } from "../doc/types";
import {
  idle,
  transition,
  type DrawEffect,
  type Effect,
  type GestureEvent,
  type GestureState,
} from "./fsm";
import type { Box, Point } from "./math/geometry";
import {
  boundsFromClick,
  boundsFromDrag,
  boundsOf,
  DEFAULT_SIZE,
  handleAt,
  handlePositions,
  lineEnd,
  type Handle,
} from "./math/shapes";
import {
  fitToBox,
  initialViewport,
  panByScreen,
  screenToWorld,
  unionBoxes,
  visibleWorldBox,
  worldToScreen,
  zoomAt,
  type Viewport,
} from "./math/viewport";
import { describeMany, describeShape, readingOrder, SHAPE_NAMES } from "./describe";
import { planExport, renderExport, canvasToPng, type ExportOptions, type ExportPlan } from "./export";
import { drawHoverOutline, drawLowDetail, drawObject, LOW_DETAIL_PX, measureTextHeight, textPadding, TEXT } from "./painters";
import { SceneIndex } from "./scene";
import { TextEditor } from "./textEditor";
import { canvasTheme as theme } from "./theme";
import type { Peer, Presence } from "../presence/presence";
import { textColorOn } from "../presence/identity";
import { CursorSmoother } from "../presence/smoothing";
import { throttle } from "../presence/throttle";

/** What the React shell needs to show. Replaced (never mutated) on every change. */
export type EditorSnapshot = {
  zoom: number;
  tool: Tool;
  selection: readonly string[];
  canUndo: boolean;
  canRedo: boolean;
};

const ZOOM_STEP = 1.25;
/** Screen pixels around a line or handle that still count as a hit. */
const HIT_TOLERANCE = 6;
const HANDLE_SIZE = 8;
const DUPLICATE_OFFSET = { x: 24, y: 24 };
/** ~30 cursor updates a second: smooth enough once interpolated, far less traffic than every move. */
const CURSOR_SEND_INTERVAL = 33;

const TOOL_KEYS: Record<string, Tool> = {
  v: "select",
  r: "rect",
  o: "ellipse",
  l: "line",
  a: "arrow",
  s: "sticky",
  t: "text",
};

const HANDLE_CURSORS: Record<Handle, string> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  start: "crosshair",
  end: "crosshair",
};

/** What the text editor is working on: an existing object, or a new text not yet in the document. */
type Editing = { id: string } | { id: null; at: Point; width: number };

/**
 * Owns the canvas: input, tools, the gesture state machine, the camera, text
 * editing and the render loop. Lives outside React so pointer moves never trigger
 * a React render; the shell reads a small snapshot through `subscribe`/`getSnapshot`.
 */
const NO_IDS: ReadonlySet<string> = new Set();

export class CanvasController {
  /**
   * Three stacked canvases, each repainted only when its own content changes:
   * - base (the canvas from React, which also receives input): grid and shapes
   * - active: the shapes you're dragging, resizing or drawing right now
   * - overlay: hover, selections, handles, box select, other people's cursors
   * So a moving cursor repaints only the overlay, and a drag repaints only the
   * dragged shapes, instead of the whole board every frame.
   */
  private readonly ctx: CanvasRenderingContext2D;
  private readonly activeCanvas: HTMLCanvasElement;
  private readonly activeCtx: CanvasRenderingContext2D;
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly overlayCtx: CanvasRenderingContext2D;
  private readonly scene: SceneIndex;
  private readonly unsubscribeScene: () => void;
  private baseDirty = true;
  private activeDirty = true;
  private overlayDirty = true;
  /** Shapes drawn on the active layer instead of the base. */
  private activeIds: ReadonlySet<string> = NO_IDS;
  private readonly resizeObserver: ResizeObserver;
  private readonly listeners = new Set<() => void>();
  private readonly editor: TextEditor;
  private frame = 0;
  private dpr = 1;
  private width = 0;
  private height = 0;

  private view: Viewport = initialViewport;
  private tool: Tool = "select";
  private gesture: GestureState = idle;
  private selection: string[] = [];
  private pendingMove: Map<string, Point> | null = null;
  private pendingBounds = new Map<string, Bounds>();
  /** Id of the shape being drawn, once it exists in the document. */
  private draftId: string | null = null;
  private marquee: Box | null = null;
  private editing: Editing | null = null;
  private spaceHeld = false;
  private hoverId: string | null = null;
  private hoverHandle: Handle | null = null;
  private snapshot: EditorSnapshot;

  // Presence: other people's cursors and selections.
  private peers: readonly Peer[] = [];
  // People who ask their system for less motion get cursors that jump instead of glide.
  private readonly smoother = new CursorSmoother(prefersReducedMotion() ? 0 : 40);
  /** Arrow keys held down: the nudges so far form one undo step. */
  private nudging = false;
  private readonly announceListeners = new Set<(message: string) => void>();
  private lastFrame = 0;
  /** Last pointer position over the canvas, so pans and zooms can resend the board position under it. */
  private lastPointer: Point | null = null;
  private readonly sendCursor = throttle((p: Point | null) => this.presence?.setCursor(p), CURSOR_SEND_INTERVAL);
  private unsubscribePresence: (() => void) | null = null;

  /**
   * Called after every animation frame with the milliseconds spent on this
   * frame's work (document writes and repainting), and whether it repainted.
   * Used by the benchmark page; unset in the app.
   */
  onFrame: ((workMs: number, rendered: boolean) => void) | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly model: BoardModel,
    private readonly presence: Presence | null = null,
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser does not support the Canvas 2D API.");
    this.ctx = ctx;
    [this.activeCanvas, this.activeCtx] = createLayer(canvas);
    [this.overlayCanvas, this.overlayCtx] = createLayer(this.activeCanvas);
    this.editor = new TextEditor(canvas.parentElement ?? document.body);
    this.scene = new SceneIndex(model);
    this.snapshot = this.buildSnapshot();

    // Local and remote edits both arrive here, so they share one render path.
    this.unsubscribeScene = this.scene.subscribe(this.onSceneChange);
    model.undoManager.on("stack-item-added", this.onHistoryChange);
    model.undoManager.on("stack-item-popped", this.onHistoryChange);
    model.undoManager.on("stack-cleared", this.onHistoryChange);
    if (presence) {
      this.unsubscribePresence = presence.subscribe(this.onPresenceChange);
      this.onPresenceChange();
    }

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);

    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerCancel);
    canvas.addEventListener("lostpointercapture", this.onPointerCancel);
    canvas.addEventListener("dblclick", this.onDoubleClick);
    canvas.addEventListener("wheel", this.onWheel, { passive: false });
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onWindowBlur);

    this.resize();
    this.frame = requestAnimationFrame(this.tick);
  }

  destroy() {
    this.editor.commit();
    this.sendCursor.cancel();
    this.unsubscribePresence?.();
    this.presence?.setCursor(null);
    this.presence?.setSelection([]);
    this.presence?.setEditing(null);
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.unsubscribeScene();
    this.scene.destroy();
    this.activeCanvas.remove();
    this.overlayCanvas.remove();
    this.model.undoManager.off("stack-item-added", this.onHistoryChange);
    this.model.undoManager.off("stack-item-popped", this.onHistoryChange);
    this.model.undoManager.off("stack-cleared", this.onHistoryChange);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerCancel);
    this.canvas.removeEventListener("lostpointercapture", this.onPointerCancel);
    this.canvas.removeEventListener("dblclick", this.onDoubleClick);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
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

  /** Short messages for screen readers ("Rectangle added"), shown in a live region. */
  subscribeAnnouncements = (listener: (message: string) => void) => {
    this.announceListeners.add(listener);
    return () => this.announceListeners.delete(listener);
  };

  private announce(message: string) {
    for (const listener of this.announceListeners) listener(message);
  }

  private readonly noticeListeners = new Set<(message: string) => void>();

  /** Messages shown on screen for a few seconds (and read out), like "This board is full". */
  subscribeNotices = (listener: (message: string) => void) => {
    this.noticeListeners.add(listener);
    return () => this.noticeListeners.delete(listener);
  };

  private notify(message: string) {
    for (const listener of this.noticeListeners) listener(message);
    this.announce(message);
  }

  /** Whether `count` more shapes fit under the board's limit; tells the person if not. */
  private roomFor(count: number): boolean {
    if (this.scene.size + count <= MAX_SHAPES) return true;
    this.notify(`This board is full: ${MAX_SHAPES.toLocaleString("en-US")} shapes is the limit. Delete some to add more.`);
    return false;
  }

  private publish() {
    const next = this.buildSnapshot();
    const prev = this.snapshot;
    if (
      next.zoom === prev.zoom &&
      next.tool === prev.tool &&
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
      tool: this.tool,
      selection: [...this.selection],
      canUndo: this.model.undoManager.canUndo(),
      canRedo: this.model.undoManager.canRedo(),
    };
  }

  // ---- Commands (toolbar and shortcuts) ----

  setTool(tool: Tool) {
    if (this.gesture.kind !== "idle") return;
    this.tool = tool;
    if (tool !== "select") this.setSelection([]);
    this.updateCursor();
    this.publish();
  }

  undo() {
    if (this.gesture.kind !== "idle") return;
    this.editor.commit();
    if (!this.model.undoManager.canUndo()) return;
    this.model.undo();
    this.announce("Undone");
  }

  redo() {
    if (this.gesture.kind !== "idle") return;
    this.editor.commit();
    if (!this.model.undoManager.canRedo()) return;
    this.model.redo();
    this.announce("Redone");
  }

  bringToFront() {
    this.model.bringToFront(this.selection);
  }

  sendToBack() {
    this.model.sendToBack(this.selection);
  }

  deleteSelection() {
    if (this.gesture.kind !== "idle" || this.selection.length === 0) return;
    const removed = this.selectedObjects();
    this.model.delete(this.selection);
    this.setSelection([]);
    this.announce(describeMany(removed, "deleted"));
  }

  duplicateSelection() {
    if (this.gesture.kind !== "idle" || this.selection.length === 0) return;
    if (!this.roomFor(this.selection.length)) return;
    const copied = this.selectedObjects();
    this.setSelection(this.model.duplicate(this.selection, DUPLICATE_OFFSET));
    this.announce(describeMany(copied, "duplicated"));
  }

  selectAll() {
    if (this.gesture.kind !== "idle") return;
    this.tool = "select";
    const all = this.scene.all();
    this.setSelection(all.map((o) => o.id));
    this.announce(all.length === 1 ? "1 shape selected" : `All ${all.length} shapes selected`);
  }

  /** Whether anything is selected, for choosing what an export covers. */
  get selectionSize(): number {
    return this.selection.length;
  }

  /**
   * Renders the board, or just the selection, to a PNG. Returns null when
   * there's nothing to export. The image never includes cursors or handles.
   */
  async exportPng(options: ExportOptions & { selectionOnly: boolean }): Promise<{ blob: Blob; plan: ExportPlan } | null> {
    this.editor.commit();
    const objects = options.selectionOnly ? [...this.selectedObjects()].sort(comparePaintOrder) : this.scene.all();
    const plan = planExport(objects, options.scale);
    if (!plan) return null;
    const blob = await canvasToPng(renderExport(objects, plan, options.background));
    this.announce(options.selectionOnly ? "Selection exported as PNG" : "Board exported as PNG");
    return { blob, plan };
  }

  private selectedObjects(): BoardObject[] {
    return this.selection.map((id) => this.scene.get(id)).filter((o): o is BoardObject => o !== null);
  }

  /**
   * Keyboard focus through shapes in reading order (Tab / Shift+Tab while the
   * board has focus). Returns false at either end, so Tab can leave the board
   * instead of trapping focus.
   */
  private focusNextShape(direction: 1 | -1): boolean {
    const order = readingOrder(this.scene.all());
    if (order.length === 0) return false;
    const current = this.selection.length === 1 ? order.findIndex((o) => o.id === this.selection[0]) : -1;
    if (current === -1 && direction === -1) return false;
    const next = current === -1 ? 0 : current + direction;
    if (next < 0 || next >= order.length) {
      this.setSelection([]);
      return false;
    }
    const obj = order[next]!;
    this.setSelection([obj.id]);
    this.scrollIntoView(obj);
    this.announce(`${describeShape(obj)}. ${next + 1} of ${order.length}.`);
    return true;
  }

  /** Pans so a shape is on screen, if it isn't already. */
  private scrollIntoView(obj: BoardObject) {
    const b = boundsOf(obj);
    const view = visibleWorldBox(this.view, this.width, this.height);
    const margin = 40 / this.view.zoom;
    const inside = b.x >= view.x + margin && b.y >= view.y + margin && b.x + b.w <= view.x + view.w - margin && b.y + b.h <= view.y + view.h - margin;
    if (inside) return;
    this.setView({
      ...this.view,
      x: b.x + b.w / 2 - this.width / 2 / this.view.zoom,
      y: b.y + b.h / 2 - this.height / 2 / this.view.zoom,
    });
  }

  /** Arrow keys move the selection by a pixel, or 10 with Shift; holding a key is one undo step. */
  private nudge(dx: number, dy: number) {
    const selected = this.selectedObjects();
    if (selected.length === 0) return;
    if (!this.nudging) {
      this.model.beginEdit();
      this.nudging = true;
    }
    this.model.moveTo(new Map(selected.map((o) => [o.id, { x: o.x + dx, y: o.y + dy }])));
  }

  private endNudge() {
    if (!this.nudging) return;
    this.nudging = false;
    this.model.endEdit();
  }

  /** Enter with a shape tool: add one at the centre of the view, for keyboard users. */
  private createAtCentre(tool: Exclude<Tool, "select">) {
    if (!this.roomFor(1)) return;
    const centre = screenToWorld(this.view, this.center());
    if (tool === "text") {
      this.tool = "select";
      this.publish();
      this.editNewText(centre, DEFAULT_SIZE.text.w);
      return;
    }
    const bounds = boundsFromClick(tool, centre);
    const id = this.model.create({ type: tool, ...bounds, ...shapeDefaults[tool], text: "" });
    this.tool = "select";
    this.setSelection([id]);
    this.updateCursor();
    this.announce(`${SHAPE_NAMES[tool]} added`);
    if (tool === "sticky") this.editObject(id);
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
    const box = unionBoxes(this.scene.all().map(boundsOf));
    if (!box) return;
    this.setView(fitToBox(box, this.width, this.height));
  }

  // ---- Text editing ----

  private editObject(id: string) {
    const obj = this.scene.get(id);
    if (!obj || !hasText(obj.type)) return;
    this.setSelection([id]);
    this.editing = { id };
    this.presence?.setEditing(id);
    this.editor.open(this.editorPlacement(obj), obj.text, (value) => this.finishEditing(value));
    this.invalidate(); // hides the shape's own text while the editor shows it
  }

  private editNewText(at: Point, width: number) {
    if (!this.roomFor(1)) return;
    this.setSelection([]);
    this.editing = { id: null, at, width };
    this.editor.open(this.editorPlacement(this.newTextBounds(at, width)), "", (value) =>
      this.finishEditing(value),
    );
  }

  private newTextBounds(at: Point, width: number): BoardObject {
    const h = TEXT.lineHeight + TEXT.textPadding * 2;
    return {
      id: "",
      type: "text",
      x: at.x,
      y: at.y - h / 2,
      w: width,
      h,
      z: "",
      text: "",
      ...shapeDefaults.text,
    };
  }

  private editorPlacement(obj: BoardObject) {
    const topLeft = worldToScreen(this.view, { x: obj.x, y: obj.y });
    return {
      box: { x: topLeft.x, y: topLeft.y, w: obj.w * this.view.zoom, h: obj.h * this.view.zoom },
      zoom: this.view.zoom,
      padding: textPadding(obj),
      autoGrow: obj.type === "text",
    };
  }

  private finishEditing(value: string | null) {
    const editing = this.editing;
    this.editing = null;
    this.presence?.setEditing(null);
    this.invalidate();
    if (!editing || value === null) return;

    if (editing.id === null) {
      // New text: only create it if something was typed.
      if (value.trim() === "") return;
      const base = this.newTextBounds(editing.at, editing.width);
      const id = this.model.create({
        type: "text",
        x: base.x,
        y: base.y,
        w: base.w,
        h: measureTextHeight(this.ctx, value, base.w),
        text: value,
        ...shapeDefaults.text,
      });
      this.setSelection([id]);
      this.announce("Text added");
      return;
    }

    const obj = this.scene.get(editing.id);
    if (!obj || obj.text === value) return;
    if (obj.type === "text" && value.trim() === "") {
      // An emptied text object has nothing left to show.
      this.model.delete([obj.id]);
      this.setSelection([]);
      return;
    }
    const height = obj.type === "text" ? measureTextHeight(this.ctx, value, obj.w) : undefined;
    this.model.setText(obj.id, value, height);
  }

  private placeEditor() {
    const editing = this.editing;
    if (!editing || !this.editor.isOpen) return;
    const obj =
      editing.id === null
        ? this.newTextBounds(editing.at, editing.width)
        : this.scene.get(editing.id);
    if (obj) this.editor.place(this.editorPlacement(obj));
  }

  // ---- Internals ----

  private onSceneChange = (changed: ReadonlySet<string>) => {
    // Drop selected objects that someone else deleted.
    const kept = this.selection.filter((id) => this.scene.has(id));
    if (kept.length !== this.selection.length) {
      this.selection = kept;
      this.presence?.setSelection(kept);
    }
    // Someone else deleted the note being edited: stop editing without writing it back.
    if (this.editing?.id && !this.scene.has(this.editing.id)) this.editor.close(null);
    // While you drag, the only shapes changing are usually the ones you're
    // dragging, which live on the active layer: leave the base alone.
    let onlyActive = this.activeIds.size > 0;
    for (const id of changed) {
      if (!this.activeIds.has(id)) {
        onlyActive = false;
        break;
      }
    }
    if (onlyActive) {
      this.activeDirty = true;
      this.overlayDirty = true;
    } else {
      this.invalidate();
    }
    this.publish();
  };

  private onHistoryChange = () => this.publish();

  private setSelection(ids: string[]) {
    this.selection = ids;
    this.presence?.setSelection(ids);
    this.overlayDirty = true;
    this.publish();
  }

  private setView(view: Viewport) {
    this.view = view;
    // The pointer stayed put but the board moved under it.
    if (this.lastPointer) this.sendCursor.call(screenToWorld(view, this.lastPointer));
    this.invalidate();
    this.publish();
  }

  private onPresenceChange = () => {
    if (!this.presence) return;
    this.peers = this.presence.getPeers();
    const ids = new Set<number>();
    for (const peer of this.peers) {
      if (!peer.cursor) continue;
      ids.add(peer.clientId);
      this.smoother.setTarget(peer.clientId, peer.cursor);
    }
    this.smoother.retain(ids);
    this.overlayDirty = true;
  };

  private onPointerLeave = () => {
    this.lastPointer = null;
    this.sendCursor.call(null);
    if (this.gesture.kind !== "idle" || !this.hoverId) return;
    this.hoverId = null;
    this.hoverHandle = null;
    this.updateCursor();
    this.overlayDirty = true;
  };

  private onVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      this.lastPointer = null;
      this.sendCursor.call(null);
    }
  };

  private center(): Point {
    return { x: this.width / 2, y: this.height / 2 };
  }

  /** Repaint every layer (camera moved, size changed, the board changed). */
  private invalidate() {
    this.baseDirty = true;
    this.activeDirty = true;
    this.overlayDirty = true;
  }

  /** Which shapes belong on the active layer for the current gesture. */
  private updateActive() {
    let next: ReadonlySet<string> = NO_IDS;
    const g = this.gesture;
    if (g.kind === "dragging") next = new Set(g.origins.keys());
    else if (g.kind === "resizing") next = new Set([g.origin.id]);
    else if (g.kind === "drawing" && this.draftId) next = new Set([this.draftId]);
    if (next.size === this.activeIds.size && [...next].every((id) => this.activeIds.has(id))) return;
    // Shapes move between layers: both repaint.
    this.activeIds = next;
    this.invalidate();
  }

  private tick = (time: number) => {
    const dt = this.lastFrame ? Math.min(100, time - this.lastFrame) : 16;
    this.lastFrame = time;
    // Keep repainting the overlay while remote cursors glide toward their latest positions.
    if (this.smoother.step(dt)) this.overlayDirty = true;
    const start = this.onFrame ? performance.now() : 0;
    // At most one round of document writes per frame while dragging, resizing or drawing.
    this.flushWrites();
    const rendered = this.baseDirty || this.activeDirty || this.overlayDirty;
    if (this.baseDirty || this.activeDirty) this.placeEditor();
    if (this.baseDirty) {
      this.baseDirty = false;
      this.renderBase();
    }
    if (this.activeDirty) {
      this.activeDirty = false;
      this.renderActive();
    }
    if (this.overlayDirty) {
      this.overlayDirty = false;
      this.renderOverlay();
    }
    this.onFrame?.(performance.now() - start, rendered);
    this.frame = requestAnimationFrame(this.tick);
  };

  private flushWrites() {
    if (this.pendingMove) {
      const positions = this.pendingMove;
      this.pendingMove = null;
      this.model.moveTo(positions);
    }
    if (this.pendingBounds.size > 0) {
      const all = [...this.pendingBounds];
      this.pendingBounds.clear();
      for (const [id, bounds] of all) this.model.setBounds(id, bounds);
    }
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.width = rect.width;
    this.height = rect.height;
    for (const c of [this.canvas, this.activeCanvas, this.overlayCanvas]) {
      c.width = Math.round(rect.width * this.dpr);
      c.height = Math.round(rect.height * this.dpr);
    }
    for (const c of [this.activeCanvas, this.overlayCanvas]) {
      c.style.left = `${this.canvas.offsetLeft}px`;
      c.style.top = `${this.canvas.offsetTop}px`;
      c.style.width = `${rect.width}px`;
      c.style.height = `${rect.height}px`;
    }
    this.invalidate();
  }

  private screenPoint(event: MouseEvent): Point {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private tolerance(): number {
    return HIT_TOLERANCE / this.view.zoom;
  }

  /** A handle of the single selected object under `world`, if any. */
  private handleUnder(world: Point): Handle | null {
    if (this.selection.length !== 1) return null;
    const selected = this.scene.get(this.selection[0]!);
    if (!selected) return null;
    return handleAt(selected, world, (HANDLE_SIZE / 2 + 3) / this.view.zoom);
  }

  private dispatch(event: GestureEvent) {
    const { state, effects } = transition(this.gesture, event);
    this.gesture = state;
    for (const effect of effects) this.apply(effect);
    this.updateActive();
    this.updateCursor();
  }

  private apply(effect: Effect) {
    switch (effect.type) {
      case "select":
        this.setSelection(effect.ids);
        break;
      case "beginEdit":
        this.model.beginEdit();
        break;
      case "move":
        this.pendingMove = effect.positions;
        break;
      case "setBounds":
        this.pendingBounds.set(effect.id, effect.bounds);
        break;
      case "endEdit":
        this.flushWrites();
        this.model.endEdit();
        break;
      case "pan":
        this.setView(panByScreen(this.view, effect.dx, effect.dy));
        break;
      case "draw":
        this.applyDraw(effect);
        break;
      case "cancelDraw":
        this.pendingBounds.clear();
        if (this.draftId) this.model.delete([this.draftId]);
        this.draftId = null;
        break;
      case "marquee":
        this.marquee = effect.box;
        this.overlayDirty = true;
        break;
    }
  }

  private applyDraw(effect: DrawEffect) {
    const { tool } = effect;

    if (tool === "text") {
      // Text is created when typing finishes, so an empty click leaves nothing behind.
      if (!effect.done) return;
      const width = effect.dragged
        ? Math.max(80, Math.abs(effect.current.x - effect.start.x))
        : DEFAULT_SIZE.text.w;
      const left = effect.dragged ? Math.min(effect.start.x, effect.current.x) : effect.start.x;
      this.tool = "select";
      this.publish();
      this.editNewText({ x: left, y: effect.start.y }, width);
      return;
    }

    const bounds = effect.dragged
      ? boundsFromDrag(tool, effect.start, effect.current, effect.constrain)
      : boundsFromClick(tool, effect.start);
    if (!this.draftId) {
      this.draftId = this.model.create({ type: tool, ...bounds, ...shapeDefaults[tool], text: "" });
    } else {
      this.pendingBounds.set(this.draftId, bounds);
    }

    if (effect.done) {
      const id = this.draftId;
      this.draftId = null;
      this.tool = "select";
      this.flushWrites();
      this.setSelection([id]);
      this.announce(`${SHAPE_NAMES[tool]} added`);
      // A new sticky note goes straight into typing; endEdit (next effect) closes the
      // create step first, so the text becomes its own undo step.
      if (tool === "sticky") queueMicrotask(() => this.editObject(id));
    }
  }

  private updateCursor() {
    let cursor = "default";
    switch (this.gesture.kind) {
      case "panning":
      case "dragging":
        cursor = "grabbing";
        break;
      case "resizing":
        cursor = HANDLE_CURSORS[this.gesture.handle];
        break;
      case "drawing":
        cursor = "crosshair";
        break;
      case "idle":
        if (this.spaceHeld) cursor = "grab";
        else if (this.tool === "text") cursor = "text";
        else if (this.tool !== "select") cursor = "crosshair";
        else if (this.hoverHandle) cursor = HANDLE_CURSORS[this.hoverHandle];
        else if (this.hoverId) cursor = "move";
        break;
      default:
        break;
    }
    this.canvas.style.cursor = cursor;
  }

  private onPointerDown = (event: PointerEvent) => {
    if (this.gesture.kind !== "idle") return;
    // A shape tool on a full board: say so instead of starting to draw.
    if (this.tool !== "select" && this.tool !== "text" && event.button === 0 && !this.spaceHeld && !this.roomFor(1)) {
      this.setTool("select");
      return;
    }
    // Focusing the canvas first commits any open text edit before we read the board.
    this.canvas.focus({ preventScroll: true });
    this.editor.commit();

    const screen = this.screenPoint(event);
    const world = screenToWorld(this.view, screen);
    const objects = this.scene.all();
    const handle = this.tool === "select" ? this.handleUnder(world) : null;
    const hit = handle ? null : this.scene.hitTopmost(world, this.tolerance());

    // Capture keeps the gesture alive when the pointer leaves the canvas.
    // It can throw for pointers the browser no longer tracks (or synthetic ones).
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // carry on without capture
    }
    if (event.button === 1) event.preventDefault();

    this.dispatch({
      type: "down",
      pointerId: event.pointerId,
      screen,
      world,
      shift: event.shiftKey,
      button: event.button,
      tool: this.tool,
      spaceHeld: this.spaceHeld,
      hitId: hit?.id ?? null,
      handle,
      selection: this.selection,
      objects,
    });

    if (this.gesture.kind === "idle" && this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }
  };

  private onPointerMove = (event: PointerEvent) => {
    const screen = this.screenPoint(event);
    const world = screenToWorld(this.view, screen);
    this.lastPointer = screen;
    this.sendCursor.call(world);

    if (this.gesture.kind !== "idle") {
      this.dispatch({ type: "move", pointerId: event.pointerId, screen, world, shift: event.shiftKey });
      return;
    }

    if (this.tool !== "select") return;
    const handle = this.handleUnder(world);
    const hoverId = handle ? null : (this.scene.hitTopmost(world, this.tolerance())?.id ?? null);
    if (hoverId !== this.hoverId || handle !== this.hoverHandle) {
      this.hoverId = hoverId;
      this.hoverHandle = handle;
      this.updateCursor();
      this.overlayDirty = true;
    }
  };

  private onPointerUp = (event: PointerEvent) => {
    if (this.gesture.kind === "idle") return;
    const screen = this.screenPoint(event);
    const world = screenToWorld(this.view, screen);
    this.dispatch({ type: "up", pointerId: event.pointerId, screen, world, shift: event.shiftKey });
    if (this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }
  };

  private onPointerCancel = () => {
    if (this.gesture.kind === "idle") return;
    this.dispatch({ type: "cancel" });
  };

  private onDoubleClick = (event: MouseEvent) => {
    if (this.tool !== "select" || this.gesture.kind !== "idle") return;
    const world = screenToWorld(this.view, this.screenPoint(event));
    const hit = this.scene.hitTopmost(world, this.tolerance());
    if (hit && hasText(hit.type)) this.editObject(hit.id);
    else if (!hit) this.editNewText(world, DEFAULT_SIZE.text.w);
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
    if (event.target instanceof HTMLElement && event.target.closest("dialog[open]")) return;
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

    if (mod) {
      const handled = this.onModifierShortcut(key, event.shiftKey);
      if (handled) event.preventDefault();
      return;
    }
    if (event.altKey) return;

    if (event.shiftKey && event.code === "Digit1") {
      this.fitToContent();
      return;
    }
    const tool = TOOL_KEYS[key];
    if (tool && !event.shiftKey) {
      this.setTool(tool);
      return;
    }
    const onBoard = event.target === this.canvas || event.target === document.body;
    switch (key) {
      case "tab":
        if (event.target === this.canvas && this.focusNextShape(event.shiftKey ? -1 : 1)) {
          event.preventDefault();
        }
        break;
      case "arrowleft":
      case "arrowright":
      case "arrowup":
      case "arrowdown": {
        if (!onBoard || this.gesture.kind !== "idle" || this.selection.length === 0) break;
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        const dx = key === "arrowleft" ? -step : key === "arrowright" ? step : 0;
        const dy = key === "arrowup" ? -step : key === "arrowdown" ? step : 0;
        this.nudge(dx, dy);
        break;
      }
      case "delete":
      case "backspace":
        event.preventDefault();
        this.deleteSelection();
        break;
      case "enter": {
        if (this.tool !== "select" && onBoard) {
          event.preventDefault();
          this.createAtCentre(this.tool);
          break;
        }
        const only = this.selection.length === 1 ? this.selection[0] : undefined;
        if (only) {
          event.preventDefault();
          this.editObject(only);
        }
        break;
      }
      case "]":
        this.bringToFront();
        break;
      case "[":
        this.sendToBack();
        break;
      case "escape":
        if (this.gesture.kind !== "idle") this.dispatch({ type: "cancel" });
        else if (this.tool !== "select") this.setTool("select");
        else if (this.selection.length > 0) {
          this.setSelection([]);
          this.announce("Selection cleared");
        }
        break;
    }
  };

  /** Ctrl/Cmd shortcuts. Returns true when the key was ours. */
  private onModifierShortcut(key: string, shift: boolean): boolean {
    switch (key) {
      case "z":
        if (shift) this.redo();
        else this.undo();
        return true;
      case "y":
        this.redo();
        return true;
      case "d":
        this.duplicateSelection();
        return true;
      case "a":
        this.selectAll();
        return true;
      case "=":
      case "+":
        this.zoomIn();
        return true;
      case "-":
        this.zoomOut();
        return true;
      case "0":
        this.resetZoom();
        return true;
      default:
        return false;
    }
  }

  private onKeyUp = (event: KeyboardEvent) => {
    if (event.key.startsWith("Arrow")) this.endNudge();
    if (event.code === "Space" && this.spaceHeld) {
      this.spaceHeld = false;
      this.updateCursor();
    }
  };

  private onWindowBlur = () => {
    this.spaceHeld = false;
    this.endNudge();
    this.onPointerCancel();
    this.updateCursor();
  };

  // ---- Rendering ----

  /** Sets the camera transform on a layer: screen = (world - camera) * zoom. */
  private worldTransform(ctx: CanvasRenderingContext2D) {
    const { view, dpr } = this;
    ctx.setTransform(dpr * view.zoom, 0, 0, dpr * view.zoom, -view.x * view.zoom * dpr, -view.y * view.zoom * dpr);
  }

  private clear(ctx: CanvasRenderingContext2D) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  }

  /** Grid and every visible shape that isn't part of the current gesture. */
  private renderBase() {
    const { ctx, view } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = theme.surface;
    ctx.fillRect(0, 0, this.width, this.height);
    this.drawGrid();
    this.worldTransform(ctx);

    const px = 1 / view.zoom; // one screen pixel in world units
    const editingId = this.editing?.id ?? null;
    // A margin so arrowheads and outlines at the edge aren't cut off.
    const visible = expand(visibleWorldBox(view, this.width, this.height), px * 16);
    const objects = this.scene.query(visible);
    const shown = this.activeIds.size > 0 ? objects.filter((o) => !this.activeIds.has(o.id)) : objects;
    if (px >= LOW_DETAIL_PX) {
      drawLowDetail(ctx, shown, px);
      return;
    }
    for (const obj of shown) drawObject(ctx, obj, px, { hovered: false, hideText: obj.id === editingId });
  }

  /** The shapes being dragged, resized or drawn, above everything else until you let go. */
  private renderActive() {
    const ctx = this.activeCtx;
    this.clear(ctx);
    if (this.activeIds.size === 0) return;
    this.worldTransform(ctx);
    const px = 1 / this.view.zoom;
    const objects = [...this.activeIds]
      .map((id) => this.scene.get(id))
      .filter((o): o is BoardObject => o !== null)
      .sort(comparePaintOrder);
    for (const obj of objects) drawObject(ctx, obj, px, { hovered: false, hideText: obj.id === this.editing?.id });
  }

  private renderOverlay() {
    const ctx = this.overlayCtx;
    this.clear(ctx);
    this.worldTransform(ctx);
    const px = 1 / this.view.zoom;
    const selected = new Set(this.selection);
    const editingId = this.editing?.id ?? null;

    if (this.hoverId && this.tool === "select" && !selected.has(this.hoverId)) {
      const hovered = this.scene.get(this.hoverId);
      if (hovered) drawHoverOutline(ctx, hovered, px);
    }

    // Other people's selections, in their colors, under your own.
    this.drawRemoteSelections(px);

    // Selection outlines and handles go on top so they're never hidden by other shapes.
    const selectedObjects = this.selection.map((id) => this.scene.get(id)).filter((o): o is BoardObject => o !== null);
    for (const obj of selectedObjects) this.drawSelection(obj, px);
    if (selectedObjects.length === 1 && this.gesture.kind !== "dragging") {
      const only = selectedObjects[0];
      if (only && only.id !== editingId) this.drawHandles(only, px);
    }

    if (this.marquee) {
      const m = this.marquee;
      ctx.fillStyle = "rgba(47, 91, 234, 0.08)";
      ctx.fillRect(m.x, m.y, m.w, m.h);
      ctx.lineWidth = px;
      ctx.strokeStyle = theme.accent;
      ctx.strokeRect(m.x, m.y, m.w, m.h);
    }

    // Cursors and name labels are drawn in screen space so they stay the same size at any zoom.
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawRemoteLabels();
    this.drawRemoteCursors();
  }

  private drawRemoteSelections(px: number) {
    if (this.peers.length === 0) return;
    const ctx = this.overlayCtx;
    for (const peer of this.peers) {
      const ids = new Set(peer.selection);
      if (peer.editing) ids.add(peer.editing);
      for (const id of ids) {
        const obj = this.scene.get(id);
        if (!obj) continue;
        ctx.save();
        ctx.strokeStyle = peer.color;
        ctx.lineWidth = 2 * px;
        if (isLinear(obj.type)) {
          const end = lineEnd(obj);
          ctx.globalAlpha = 0.45;
          ctx.lineWidth = 8 * px;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(obj.x, obj.y);
          ctx.lineTo(end.x, end.y);
          ctx.stroke();
        } else {
          const b = boundsOf(obj);
          const gap = 7 * px;
          if (peer.editing !== id) ctx.setLineDash([6 * px, 4 * px]);
          ctx.beginPath();
          ctx.rect(b.x - gap, b.y - gap, b.w + gap * 2, b.h + gap * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  /** A name tag above each object someone else is working on. */
  private drawRemoteLabels() {
    if (this.peers.length === 0) return;
    const taken = new Set<string>();
    for (const peer of this.peers) {
      const id = peer.editing ?? peer.selection[0];
      if (!id || taken.has(`${id}:${peer.clientId}`)) continue;
      const obj = this.scene.get(id);
      if (!obj) continue;
      taken.add(`${id}:${peer.clientId}`);
      const b = boundsOf(obj);
      const at = worldToScreen(this.view, { x: b.x, y: b.y });
      const text = peer.editing === id ? `${peer.name} is typing` : peer.name;
      this.drawPill(text, peer.color, at.x - 7, at.y - 7 - 22);
    }
  }

  private drawRemoteCursors() {
    const ctx = this.overlayCtx;
    for (const peer of this.peers) {
      if (!peer.cursor) continue;
      const world = this.smoother.position(peer.clientId) ?? peer.cursor;
      const p = worldToScreen(this.view, world);
      if (p.x < -40 || p.y < -40 || p.x > this.width + 40 || p.y > this.height + 40) continue;
      // Arrow pointer with a white edge so it reads on any shape.
      ctx.save();
      ctx.translate(Math.round(p.x), Math.round(p.y));
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 17);
      ctx.lineTo(4.5, 13);
      ctx.lineTo(8, 20.5);
      ctx.lineTo(10.8, 19.3);
      ctx.lineTo(7.4, 12);
      ctx.lineTo(13, 12);
      ctx.closePath();
      ctx.fillStyle = peer.color;
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 1.5;
      ctx.lineJoin = "round";
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      this.drawPill(peer.name, peer.color, p.x + 12, p.y + 18);
    }
  }

  private drawPill(text: string, color: string, x: number, y: number) {
    const ctx = this.overlayCtx;
    ctx.save();
    ctx.font = `600 12px ${TEXT.fontFamily}`;
    const w = Math.ceil(ctx.measureText(text).width) + 14;
    const h = 20;
    ctx.beginPath();
    ctx.roundRect(Math.round(x), Math.round(y), w, h, 6);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.fillStyle = textColorOn(color);
    ctx.textBaseline = "middle";
    ctx.fillText(text, Math.round(x) + 7, Math.round(y) + h / 2 + 0.5);
    ctx.restore();
  }

  private drawSelection(obj: BoardObject, px: number) {
    const ctx = this.overlayCtx;
    ctx.lineWidth = 2 * px;
    ctx.strokeStyle = theme.accent;
    if (isLinear(obj.type)) {
      const end = lineEnd(obj);
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 8 * px;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(obj.x, obj.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      ctx.restore();
      return;
    }
    const gap = 4 * px;
    const b = boundsOf(obj);
    ctx.beginPath();
    if (obj.type === "ellipse" || obj.type === "text") {
      ctx.rect(b.x - gap, b.y - gap, b.w + gap * 2, b.h + gap * 2);
    } else {
      ctx.roundRect(b.x - gap, b.y - gap, b.w + gap * 2, b.h + gap * 2, theme.cornerRadius + gap);
    }
    ctx.stroke();
  }

  private drawHandles(obj: BoardObject, px: number) {
    const ctx = this.overlayCtx;
    const size = HANDLE_SIZE * px;
    ctx.lineWidth = 1.5 * px;
    ctx.strokeStyle = theme.accent;
    ctx.fillStyle = "#FFFFFF";
    for (const { at } of handlePositions(obj)) {
      ctx.beginPath();
      if (isLinear(obj.type)) ctx.arc(at.x, at.y, size / 2 + px, 0, Math.PI * 2);
      else ctx.rect(at.x - size / 2, at.y - size / 2, size, size);
      ctx.fill();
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

    // Thousands of dots: one path and one fill instead of a call per dot.
    const dots = new Path2D();
    for (let x = offsetX < 0 ? offsetX + screenStep : offsetX; x < this.width; x += screenStep) {
      for (let y = offsetY < 0 ? offsetY + screenStep : offsetY; y < this.height; y += screenStep) {
        dots.rect(x - size / 2, y - size / 2, size, size);
      }
    }
    ctx.fillStyle = theme.gridDot;
    ctx.fill(dots);
  }
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function expand(box: Box, margin: number): Box {
  return { x: box.x - margin, y: box.y - margin, w: box.w + margin * 2, h: box.h + margin * 2 };
}

/** A transparent canvas stacked right after `below`, ignoring the pointer. */
function createLayer(below: HTMLCanvasElement): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const layer = document.createElement("canvas");
  layer.className = "board-layer";
  layer.setAttribute("aria-hidden", "true");
  Object.assign(layer.style, { position: "absolute", pointerEvents: "none" });
  below.after(layer);
  const ctx = layer.getContext("2d");
  if (!ctx) throw new Error("This browser does not support the Canvas 2D API.");
  return [layer, ctx];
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
