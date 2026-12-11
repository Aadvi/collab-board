import type { BoardObject, ShapeType, Tool } from "../doc/types";
import type { Box, Point } from "./math/geometry";
import {
  boundsOf,
  boxFromPoints,
  containsBox,
  resizeObject,
  type Bounds,
  type Handle,
} from "./math/shapes";

/**
 * Gesture state machine.
 *
 * Pure: `transition` takes the current state and an input event and returns the
 * next state plus a list of effects. The controller performs the effects (writing
 * to the document, moving the camera, updating selection). Each tool adds states
 * here instead of adding boolean flags to the controller.
 */
export type GestureState =
  | { kind: "idle" }
  /** Pointer down on an object; becomes a drag once it moves past the threshold. */
  | {
      kind: "pressing";
      pointerId: number;
      downScreen: Point;
      downWorld: Point;
      origins: ReadonlyMap<string, Point>;
    }
  | {
      kind: "dragging";
      pointerId: number;
      downWorld: Point;
      /** Positions of the moved objects when the drag started, by id. */
      origins: ReadonlyMap<string, Point>;
    }
  | { kind: "panning"; pointerId: number; lastScreen: Point }
  /** Drawing a new shape with a shape tool. */
  | {
      kind: "drawing";
      pointerId: number;
      tool: ShapeType;
      downScreen: Point;
      start: Point;
      dragged: boolean;
    }
  /** Dragging a resize handle of one selected object. */
  | { kind: "resizing"; pointerId: number; origin: BoardObject; handle: Handle }
  /** Dragging a selection box on empty canvas. */
  | {
      kind: "boxSelecting";
      pointerId: number;
      downScreen: Point;
      start: Point;
      /** Selection to keep (Shift adds to it). */
      base: readonly string[];
      objects: readonly BoardObject[];
      active: boolean;
    };

export type PointerInput = {
  pointerId: number;
  screen: Point;
  world: Point;
  shift: boolean;
};

export type GestureEvent =
  | (PointerInput & {
      type: "down";
      button: number;
      tool: Tool;
      /** Space is held (temporary hand tool). */
      spaceHeld: boolean;
      /** Topmost object under the pointer, if any. */
      hitId: string | null;
      /** A resize handle of the single selected object under the pointer, if any. */
      handle: Handle | null;
      selection: readonly string[];
      /** Every object on the board, in paint order. */
      objects: readonly BoardObject[];
    })
  | (PointerInput & { type: "move" })
  | (PointerInput & { type: "up" })
  | { type: "cancel" };

export type DrawEffect = {
  type: "draw";
  tool: ShapeType;
  start: Point;
  current: Point;
  constrain: boolean;
  /** False when the pointer never moved past the threshold (a click). */
  dragged: boolean;
  /** True on release. */
  done: boolean;
};

export type Effect =
  | { type: "select"; ids: string[] }
  | { type: "beginEdit" }
  | { type: "move"; positions: Map<string, Point> }
  | { type: "endEdit" }
  | { type: "pan"; dx: number; dy: number }
  | { type: "setBounds"; id: string; bounds: Bounds }
  | DrawEffect
  | { type: "cancelDraw" }
  | { type: "marquee"; box: Box | null };

export type Transition = { state: GestureState; effects: Effect[] };

/** Screen pixels the pointer must travel before a press becomes a drag. */
export const DRAG_THRESHOLD = 3;

export const idle: GestureState = { kind: "idle" };

export function transition(state: GestureState, event: GestureEvent): Transition {
  switch (state.kind) {
    case "idle":
      return fromIdle(event);
    case "pressing":
      return fromPressing(state, event);
    case "dragging":
      return fromDragging(state, event);
    case "panning":
      return fromPanning(state, event);
    case "drawing":
      return fromDrawing(state, event);
    case "resizing":
      return fromResizing(state, event);
    case "boxSelecting":
      return fromBoxSelecting(state, event);
  }
}

function stay(state: GestureState): Transition {
  return { state, effects: [] };
}

function movedPastThreshold(from: Point, to: Point): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= DRAG_THRESHOLD;
}

function fromIdle(event: GestureEvent): Transition {
  if (event.type !== "down") return stay(idle);

  // Middle button or space + left button: pan the canvas, whatever the tool.
  if (event.button === 1 || (event.button === 0 && event.spaceHeld)) {
    return {
      state: { kind: "panning", pointerId: event.pointerId, lastScreen: event.screen },
      effects: [],
    };
  }
  if (event.button !== 0) return stay(idle);

  if (event.tool !== "select") {
    return {
      state: {
        kind: "drawing",
        pointerId: event.pointerId,
        tool: event.tool,
        downScreen: event.screen,
        start: event.world,
        dragged: false,
      },
      effects: [{ type: "beginEdit" }],
    };
  }

  // A handle of the selected object takes priority over whatever is underneath.
  const selectedId = event.selection.length === 1 ? event.selection[0] : undefined;
  const selected = selectedId ? event.objects.find((o) => o.id === selectedId) : undefined;
  if (event.handle && selected) {
    return {
      state: { kind: "resizing", pointerId: event.pointerId, origin: selected, handle: event.handle },
      effects: [{ type: "beginEdit" }],
    };
  }

  // Empty canvas: start a selection box. Shift keeps the current selection.
  if (!event.hitId) {
    return {
      state: {
        kind: "boxSelecting",
        pointerId: event.pointerId,
        downScreen: event.screen,
        start: event.world,
        base: event.shift ? event.selection : [],
        objects: event.objects,
        active: false,
      },
      effects: event.shift ? [] : [{ type: "select", ids: [] }],
    };
  }

  const hitId = event.hitId;
  const already = event.selection.includes(hitId);
  let selection: string[];
  if (event.shift) {
    selection = already ? event.selection.filter((id) => id !== hitId) : [...event.selection, hitId];
  } else {
    // Pressing an already-selected object keeps the group so it can be dragged together.
    selection = already ? [...event.selection] : [hitId];
  }

  // Shift-click that removed the object: nothing left to drag.
  if (!selection.includes(hitId)) {
    return { state: idle, effects: [{ type: "select", ids: selection }] };
  }

  const origins = new Map<string, Point>();
  for (const obj of event.objects) {
    if (selection.includes(obj.id)) origins.set(obj.id, { x: obj.x, y: obj.y });
  }

  return {
    state: {
      kind: "pressing",
      pointerId: event.pointerId,
      downScreen: event.screen,
      downWorld: event.world,
      origins,
    },
    effects: [{ type: "select", ids: selection }],
  };
}

function fromPressing(
  state: Extract<GestureState, { kind: "pressing" }>,
  event: GestureEvent,
): Transition {
  if (event.type === "cancel") return stay(idle);
  if (event.pointerId !== state.pointerId) return stay(state);
  if (event.type === "up") return stay(idle);
  if (event.type !== "move") return stay(state);

  // A small wobble during a click is not a drag.
  if (!movedPastThreshold(state.downScreen, event.screen)) return stay(state);

  return {
    state: {
      kind: "dragging",
      pointerId: state.pointerId,
      downWorld: state.downWorld,
      origins: state.origins,
    },
    effects: [
      { type: "beginEdit" },
      { type: "move", positions: offsetAll(state.origins, state.downWorld, event.world) },
    ],
  };
}

function fromDragging(
  state: Extract<GestureState, { kind: "dragging" }>,
  event: GestureEvent,
): Transition {
  if (event.type === "cancel") {
    // Put everything back where it started.
    return {
      state: idle,
      effects: [{ type: "move", positions: new Map(state.origins) }, { type: "endEdit" }],
    };
  }
  if (event.pointerId !== state.pointerId) return stay(state);

  const positions = offsetAll(state.origins, state.downWorld, event.world);
  if (event.type === "move") return { state, effects: [{ type: "move", positions }] };
  if (event.type === "up") {
    return { state: idle, effects: [{ type: "move", positions }, { type: "endEdit" }] };
  }
  return stay(state);
}

function fromPanning(
  state: Extract<GestureState, { kind: "panning" }>,
  event: GestureEvent,
): Transition {
  if (event.type === "cancel") return stay(idle);
  if (event.pointerId !== state.pointerId) return stay(state);
  if (event.type === "move") {
    return {
      state: { ...state, lastScreen: event.screen },
      effects: [
        { type: "pan", dx: event.screen.x - state.lastScreen.x, dy: event.screen.y - state.lastScreen.y },
      ],
    };
  }
  if (event.type === "up") return stay(idle);
  return stay(state);
}

function fromDrawing(
  state: Extract<GestureState, { kind: "drawing" }>,
  event: GestureEvent,
): Transition {
  if (event.type === "cancel") {
    return { state: idle, effects: [{ type: "cancelDraw" }, { type: "endEdit" }] };
  }
  if (event.pointerId !== state.pointerId) return stay(state);
  if (event.type !== "move" && event.type !== "up") return stay(state);

  const dragged = state.dragged || movedPastThreshold(state.downScreen, event.screen);
  const draw: DrawEffect = {
    type: "draw",
    tool: state.tool,
    start: state.start,
    current: event.world,
    constrain: event.shift,
    dragged,
    done: event.type === "up",
  };

  if (event.type === "move") {
    // Nothing to draw until the pointer actually moves; a click makes a default-size shape.
    return { state: { ...state, dragged }, effects: dragged ? [draw] : [] };
  }
  return { state: idle, effects: [draw, { type: "endEdit" }] };
}

function fromResizing(
  state: Extract<GestureState, { kind: "resizing" }>,
  event: GestureEvent,
): Transition {
  if (event.type === "cancel") {
    return {
      state: idle,
      effects: [
        { type: "setBounds", id: state.origin.id, bounds: originalBounds(state.origin) },
        { type: "endEdit" },
      ],
    };
  }
  if (event.pointerId !== state.pointerId) return stay(state);
  if (event.type !== "move" && event.type !== "up") return stay(state);

  const bounds = resizeObject(state.origin, state.handle, event.world, event.shift);
  const setBounds: Effect = { type: "setBounds", id: state.origin.id, bounds };
  if (event.type === "move") return { state, effects: [setBounds] };
  return { state: idle, effects: [setBounds, { type: "endEdit" }] };
}

function fromBoxSelecting(
  state: Extract<GestureState, { kind: "boxSelecting" }>,
  event: GestureEvent,
): Transition {
  if (event.type === "cancel") {
    return {
      state: idle,
      effects: [{ type: "marquee", box: null }, { type: "select", ids: [...state.base] }],
    };
  }
  if (event.pointerId !== state.pointerId) return stay(state);
  if (event.type === "up") return { state: idle, effects: [{ type: "marquee", box: null }] };
  if (event.type !== "move") return stay(state);

  // A click on empty canvas never selects anything, even inside a line's bounding box.
  const active = state.active || movedPastThreshold(state.downScreen, event.screen);
  if (!active) return stay(state);

  const box = boxFromPoints(state.start, event.world);
  const inside = state.objects
    .filter((o) => containsBox(box, boundsOf(o)))
    .map((o) => o.id)
    .filter((id) => !state.base.includes(id));
  return {
    state: { ...state, active },
    effects: [
      { type: "marquee", box },
      { type: "select", ids: [...state.base, ...inside] },
    ],
  };
}

function originalBounds(o: BoardObject): Bounds {
  return { x: o.x, y: o.y, w: o.w, h: o.h };
}

function offsetAll(origins: ReadonlyMap<string, Point>, from: Point, to: Point): Map<string, Point> {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const out = new Map<string, Point>();
  for (const [id, p] of origins) out.set(id, { x: p.x + dx, y: p.y + dy });
  return out;
}
