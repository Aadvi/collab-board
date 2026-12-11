import type { BoardModel, Bounds } from "../doc/model";
import { hasText, isLinear, shapeDefaults, type BoardObject, type Tool } from "../doc/types";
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
  hitTestTopmost,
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
import { drawObject, measureTextHeight, textPadding, TEXT } from "./painters";
import { TextEditor } from "./textEditor";
import { canvasTheme as theme } from "./theme";
import type { Peer, Presence } from "../presence/presence";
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
export class CanvasController {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly resizeObserver: ResizeObserver;
  private readonly listeners = new Set<() => void>();
  private readonly editor: TextEditor;
  private frame = 0;
  private dirty = true;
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
  private readonly smoother = new CursorSmoother();
  private lastFrame = 0;
  /** Last pointer position over the canvas, so pans and zooms can resend the board position under it. */
  private lastPointer: Point | null = null;
  private readonly sendCursor = throttle((p: Point | null) => this.presence?.setCursor(p), CURSOR_SEND_INTERVAL);
  private unsubscribePresence: (() => void) | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly model: BoardModel,
    private readonly presence: Presence | null = null,
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser does not support the Canvas 2D API.");
    this.ctx = ctx;
    this.editor = new TextEditor(canvas.parentElement ?? document.body);
    this.snapshot = this.buildSnapshot();

    // Local and remote edits both arrive here, so they share one render path.
    model.objects.observeDeep(this.onDocChange);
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
    this.model.objects.unobserveDeep(this.onDocChange);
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
    this.model.undo();
  }

  redo() {
    if (this.gesture.kind !== "idle") return;
    this.editor.commit();
    this.model.redo();
  }

  bringToFront() {
    this.model.bringToFront(this.selection);
  }

  sendToBack() {
    this.model.sendToBack(this.selection);
  }

  deleteSelection() {
    if (this.gesture.kind !== "idle" || this.selection.length === 0) return;
    this.model.delete(this.selection);
    this.setSelection([]);
  }

  duplicateSelection() {
    if (this.gesture.kind !== "idle" || this.selection.length === 0) return;
    this.setSelection(this.model.duplicate(this.selection, DUPLICATE_OFFSET));
  }

  selectAll() {
    if (this.gesture.kind !== "idle") return;
    this.tool = "select";
    this.setSelection(this.model.readObjects().map((o) => o.id));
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
    const box = unionBoxes(this.model.readObjects().map(boundsOf));
    if (!box) return;
    this.setView(fitToBox(box, this.width, this.height));
  }

  // ---- Text editing ----

  private editObject(id: string) {
    const obj = this.model.readObject(id);
    if (!obj || !hasText(obj.type)) return;
    this.setSelection([id]);
    this.editing = { id };
    this.presence?.setEditing(id);
    this.editor.open(this.editorPlacement(obj), obj.text, (value) => this.finishEditing(value));
    this.invalidate();
  }

  private editNewText(at: Point, width: number) {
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
      return;
    }

    const obj = this.model.readObject(editing.id);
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
        : this.model.readObject(editing.id);
    if (obj) this.editor.place(this.editorPlacement(obj));
  }

  // ---- Internals ----

  private onDocChange = () => {
    // Drop selected objects that someone else deleted.
    const ids = new Set(this.model.objects.keys());
    const kept = this.selection.filter((id) => ids.has(id));
    if (kept.length !== this.selection.length) {
      this.selection = kept;
      this.presence?.setSelection(kept);
    }
    // Someone else deleted the note being edited: stop editing without writing it back.
    if (this.editing?.id && !ids.has(this.editing.id)) this.editor.close(null);
    this.invalidate();
    this.publish();
  };

  private onHistoryChange = () => this.publish();

  private setSelection(ids: string[]) {
    this.selection = ids;
    this.presence?.setSelection(ids);
    this.invalidate();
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
    this.invalidate();
  };

  private onPointerLeave = () => {
    this.lastPointer = null;
    this.sendCursor.call(null);
    if (this.gesture.kind !== "idle" || !this.hoverId) return;
    this.hoverId = null;
    this.hoverHandle = null;
    this.updateCursor();
    this.invalidate();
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

  private invalidate() {
    this.dirty = true;
  }

  private tick = (time: number) => {
    const dt = this.lastFrame ? Math.min(100, time - this.lastFrame) : 16;
    this.lastFrame = time;
    // Keep repainting while remote cursors glide toward their latest positions.
    if (this.smoother.step(dt)) this.invalidate();
    // At most one round of document writes per frame while dragging, resizing or drawing.
    this.flushWrites();
    if (this.dirty) {
      this.dirty = false;
      this.render();
      this.placeEditor();
    }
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
    this.canvas.width = Math.round(rect.width * this.dpr);
    this.canvas.height = Math.round(rect.height * this.dpr);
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
  private handleUnder(world: Point, objects: readonly BoardObject[]): Handle | null {
    if (this.selection.length !== 1) return null;
    const selected = objects.find((o) => o.id === this.selection[0]);
    if (!selected) return null;
    return handleAt(selected, world, (HANDLE_SIZE / 2 + 3) / this.view.zoom);
  }

  private dispatch(event: GestureEvent) {
    const { state, effects } = transition(this.gesture, event);
    this.gesture = state;
    for (const effect of effects) this.apply(effect);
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
        this.invalidate();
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
    // Focusing the canvas first commits any open text edit before we read the board.
    this.canvas.focus({ preventScroll: true });
    this.editor.commit();

    const screen = this.screenPoint(event);
    const world = screenToWorld(this.view, screen);
    const objects = this.model.readObjects();
    const handle = this.tool === "select" ? this.handleUnder(world, objects) : null;
    const hit = handle ? null : hitTestTopmost(objects, world, this.tolerance());

    // Capture keeps the gesture alive when the pointer leaves the canvas.
    this.canvas.setPointerCapture(event.pointerId);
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
    const objects = this.model.readObjects();
    const handle = this.handleUnder(world, objects);
    const hoverId = handle ? null : (hitTestTopmost(objects, world, this.tolerance())?.id ?? null);
    if (hoverId !== this.hoverId || handle !== this.hoverHandle) {
      this.hoverId = hoverId;
      this.hoverHandle = handle;
      this.updateCursor();
      this.invalidate();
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
    const hit = hitTestTopmost(this.model.readObjects(), world, this.tolerance());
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
    switch (key) {
      case "delete":
      case "backspace":
        event.preventDefault();
        this.deleteSelection();
        break;
      case "enter": {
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
        else if (this.selection.length > 0) this.setSelection([]);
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

    const objects = this.model.readObjects();
    const visible = visibleWorldBox(view, this.width, this.height);
    const selected = new Set(this.selection);
    const px = 1 / view.zoom; // one screen pixel in world units
    const editingId = this.editing?.id ?? null;

    for (const obj of objects) {
      if (!intersects(boundsOf(obj), visible, px * 16)) continue;
      drawObject(ctx, obj, px, {
        hovered: obj.id === this.hoverId && !selected.has(obj.id) && this.tool === "select",
        hideText: obj.id === editingId,
      });
    }

    // Other people's selections, in their colors, under your own.
    this.drawRemoteSelections(objects, px);

    // Selection outlines and handles go on top so they're never hidden by other shapes.
    const selectedObjects = objects.filter((o) => selected.has(o.id));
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
    this.drawRemoteLabels(objects);
    this.drawRemoteCursors();
  }

  private drawRemoteSelections(objects: readonly BoardObject[], px: number) {
    if (this.peers.length === 0) return;
    const { ctx } = this;
    const byId = new Map(objects.map((o) => [o.id, o]));
    for (const peer of this.peers) {
      const ids = new Set(peer.selection);
      if (peer.editing) ids.add(peer.editing);
      for (const id of ids) {
        const obj = byId.get(id);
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
  private drawRemoteLabels(objects: readonly BoardObject[]) {
    if (this.peers.length === 0) return;
    const byId = new Map(objects.map((o) => [o.id, o]));
    const taken = new Set<string>();
    for (const peer of this.peers) {
      const id = peer.editing ?? peer.selection[0];
      if (!id || taken.has(`${id}:${peer.clientId}`)) continue;
      const obj = byId.get(id);
      if (!obj) continue;
      taken.add(`${id}:${peer.clientId}`);
      const b = boundsOf(obj);
      const at = worldToScreen(this.view, { x: b.x, y: b.y });
      const text = peer.editing === id ? `${peer.name} is typing` : peer.name;
      this.drawPill(text, peer.color, at.x - 7, at.y - 7 - 22);
    }
  }

  private drawRemoteCursors() {
    const { ctx } = this;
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
    const { ctx } = this;
    ctx.save();
    ctx.font = `600 12px ${TEXT.fontFamily}`;
    const w = Math.ceil(ctx.measureText(text).width) + 14;
    const h = 20;
    ctx.beginPath();
    ctx.roundRect(Math.round(x), Math.round(y), w, h, 6);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.textBaseline = "middle";
    ctx.fillText(text, Math.round(x) + 7, Math.round(y) + h / 2 + 0.5);
    ctx.restore();
  }

  private drawSelection(obj: BoardObject, px: number) {
    const { ctx } = this;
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
    const { ctx } = this;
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

    ctx.fillStyle = theme.gridDot;
    for (let x = offsetX < 0 ? offsetX + screenStep : offsetX; x < this.width; x += screenStep) {
      for (let y = offsetY < 0 ? offsetY + screenStep : offsetY; y < this.height; y += screenStep) {
        ctx.fillRect(x - size / 2, y - size / 2, size, size);
      }
    }
  }
}

/** Box overlap with a margin, so arrowheads and outlines at the edge aren't culled. */
function intersects(a: Box, b: Box, margin: number): boolean {
  return (
    a.x - margin < b.x + b.w &&
    a.x + a.w + margin > b.x &&
    a.y - margin < b.y + b.h &&
    a.y + a.h + margin > b.y
  );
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
