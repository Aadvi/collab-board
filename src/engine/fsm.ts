import type { Point } from "./math/geometry";

/**
 * Gesture state machine for the select tool.
 *
 * Pure: `transition` takes the current state and an input event and returns the
 * next state plus a list of effects. The controller performs the effects (writing
 * to the document, moving the camera, updating selection). Later tools (shapes,
 * text, resize) add states here instead of adding boolean flags to the controller.
 */
export type GestureState =
  | { kind: "idle" }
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
  | { kind: "panning"; pointerId: number; lastScreen: Point };

export type PointerInput = {
  pointerId: number;
  screen: Point;
  world: Point;
};

export type GestureEvent =
  | (PointerInput & {
      type: "down";
      button: number;
      shift: boolean;
      /** Space is held (temporary hand tool). */
      spaceHeld: boolean;
      /** Topmost object under the pointer, if any. */
      hitId: string | null;
      selection: readonly string[];
      /** Current positions of objects, used to remember drag origins. */
      positions: ReadonlyMap<string, Point>;
    })
  | (PointerInput & { type: "move" })
  | (PointerInput & { type: "up" })
  | { type: "cancel" };

export type Effect =
  | { type: "select"; ids: string[] }
  | { type: "beginEdit" }
  | { type: "move"; positions: Map<string, Point> }
  | { type: "endEdit" }
  | { type: "pan"; dx: number; dy: number }
  | { type: "cursor"; cursor: "default" | "grabbing" | "move" };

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
  }
}

function stay(state: GestureState): Transition {
  return { state, effects: [] };
}

function fromIdle(event: GestureEvent): Transition {
  if (event.type !== "down") return stay(idle);

  // Middle button or space + left button: pan the canvas.
  if (event.button === 1 || (event.button === 0 && event.spaceHeld)) {
    return {
      state: { kind: "panning", pointerId: event.pointerId, lastScreen: event.screen },
      effects: [{ type: "cursor", cursor: "grabbing" }],
    };
  }
  if (event.button !== 0) return stay(idle);

  // Click on empty canvas clears the selection (unless shift is held).
  if (!event.hitId) {
    return { state: idle, effects: event.shift ? [] : [{ type: "select", ids: [] }] };
  }

  const already = event.selection.includes(event.hitId);
  let selection: string[];
  if (event.shift) {
    selection = already
      ? event.selection.filter((id) => id !== event.hitId)
      : [...event.selection, event.hitId];
  } else {
    // Pressing an already-selected object keeps the group so it can be dragged together.
    selection = already ? [...event.selection] : [event.hitId];
  }

  // Shift-click that removed the object: nothing left to drag.
  if (!selection.includes(event.hitId)) {
    return { state: idle, effects: [{ type: "select", ids: selection }] };
  }

  const origins = new Map<string, Point>();
  for (const id of selection) {
    const pos = event.positions.get(id);
    if (pos) origins.set(id, pos);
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

  const dx = event.screen.x - state.downScreen.x;
  const dy = event.screen.y - state.downScreen.y;
  // A small wobble during a click is not a drag.
  if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return stay(state);

  return {
    state: {
      kind: "dragging",
      pointerId: state.pointerId,
      downWorld: state.downWorld,
      origins: state.origins,
    },
    effects: [
      { type: "beginEdit" },
      { type: "cursor", cursor: "grabbing" },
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
      effects: [
        { type: "move", positions: new Map(state.origins) },
        { type: "endEdit" },
        { type: "cursor", cursor: "default" },
      ],
    };
  }
  if (event.pointerId !== state.pointerId) return stay(state);

  const positions = offsetAll(state.origins, state.downWorld, event.world);
  if (event.type === "move") {
    return { state, effects: [{ type: "move", positions }] };
  }
  if (event.type === "up") {
    return {
      state: idle,
      effects: [
        { type: "move", positions },
        { type: "endEdit" },
        { type: "cursor", cursor: "move" },
      ],
    };
  }
  return stay(state);
}

function fromPanning(
  state: Extract<GestureState, { kind: "panning" }>,
  event: GestureEvent,
): Transition {
  if (event.type === "cancel") {
    return { state: idle, effects: [{ type: "cursor", cursor: "default" }] };
  }
  if (event.pointerId !== state.pointerId) return stay(state);
  if (event.type === "move") {
    return {
      state: { ...state, lastScreen: event.screen },
      effects: [
        {
          type: "pan",
          dx: event.screen.x - state.lastScreen.x,
          dy: event.screen.y - state.lastScreen.y,
        },
      ],
    };
  }
  if (event.type === "up") {
    return { state: idle, effects: [{ type: "cursor", cursor: "default" }] };
  }
  return stay(state);
}

function offsetAll(
  origins: ReadonlyMap<string, Point>,
  from: Point,
  to: Point,
): Map<string, Point> {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const out = new Map<string, Point>();
  for (const [id, p] of origins) out.set(id, { x: p.x + dx, y: p.y + dy });
  return out;
}
