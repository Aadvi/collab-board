import { describe, expect, it } from "vitest";
import type { BoardObject } from "../doc/types";
import { DRAG_THRESHOLD, idle, transition, type Effect, type GestureEvent, type GestureState } from "./fsm";

function obj(id: string, x: number, y: number): BoardObject {
  return { id, type: "rect", x, y, w: 100, h: 60, z: "a0", fill: "#fff", stroke: "#000", text: "" };
}
const objects = [obj("a", 100, 100), obj("b", 300, 100)];

function down(overrides: Partial<Extract<GestureEvent, { type: "down" }>> = {}): GestureEvent {
  return {
    type: "down",
    pointerId: 1,
    screen: { x: 10, y: 10 },
    world: { x: 10, y: 10 },
    button: 0,
    shift: false,
    tool: "select",
    spaceHeld: false,
    hitId: null,
    handle: null,
    selection: [],
    objects,
    ...overrides,
  };
}

const move = (x: number, y: number, pointerId = 1, shift = false): GestureEvent => ({
  type: "move",
  pointerId,
  screen: { x, y },
  world: { x, y },
  shift,
});
const up = (x: number, y: number): GestureEvent => ({
  type: "up",
  pointerId: 1,
  screen: { x, y },
  world: { x, y },
  shift: false,
});

function run(events: GestureEvent[], start: GestureState = idle) {
  let state = start;
  const effects: Effect[] = [];
  for (const e of events) {
    const t = transition(state, e);
    state = t.state;
    effects.push(...t.effects);
  }
  return { state, effects };
}

describe("selection", () => {
  it("pressing empty canvas clears the selection and starts a selection box", () => {
    const { state, effects } = run([down({ selection: ["a"] })]);
    expect(state.kind).toBe("boxSelecting");
    expect(effects).toContainEqual({ type: "select", ids: [] });
  });

  it("clicking an object selects only it", () => {
    const { effects } = run([down({ hitId: "b", selection: ["a"] })]);
    expect(effects).toContainEqual({ type: "select", ids: ["b"] });
  });

  it("shift-click adds and removes", () => {
    expect(run([down({ hitId: "b", selection: ["a"], shift: true })]).effects).toContainEqual({
      type: "select",
      ids: ["a", "b"],
    });
    const removed = run([down({ hitId: "a", selection: ["a", "b"], shift: true })]);
    expect(removed.effects).toContainEqual({ type: "select", ids: ["b"] });
    expect(removed.state.kind).toBe("idle");
  });

  it("pressing a selected object keeps the group", () => {
    const { effects } = run([down({ hitId: "a", selection: ["a", "b"] })]);
    expect(effects).toContainEqual({ type: "select", ids: ["a", "b"] });
  });
});

describe("dragging", () => {
  it("a click without movement never writes to the document", () => {
    const { state, effects } = run([down({ hitId: "a" }), move(11, 11), up(11, 11)]);
    expect(state.kind).toBe("idle");
    expect(effects.some((e) => e.type === "move" || e.type === "beginEdit")).toBe(false);
  });

  it("starts after the threshold and moves the whole selection", () => {
    const { state, effects } = run([
      down({ hitId: "a", selection: ["a", "b"] }),
      move(10 + DRAG_THRESHOLD + 7, 10),
    ]);
    expect(state.kind).toBe("dragging");
    expect(effects).toContainEqual({ type: "beginEdit" });
    const last = effects.filter((e) => e.type === "move").at(-1);
    expect(last).toEqual({
      type: "move",
      positions: new Map([
        ["a", { x: 110, y: 100 }],
        ["b", { x: 310, y: 100 }],
      ]),
    });
  });

  it("ends the edit on release", () => {
    const { state, effects } = run([down({ hitId: "a" }), move(40, 40), up(50, 60)]);
    expect(state.kind).toBe("idle");
    expect(effects.at(-1)).toEqual({ type: "endEdit" });
  });

  it("cancel puts objects back where they started", () => {
    const { state, effects } = run([down({ hitId: "a" }), move(80, 80), { type: "cancel" }]);
    expect(state.kind).toBe("idle");
    expect(effects).toContainEqual({ type: "move", positions: new Map([["a", { x: 100, y: 100 }]]) });
    expect(effects).toContainEqual({ type: "endEdit" });
  });

  it("ignores a second pointer", () => {
    const { state } = run([down({ hitId: "a" }), move(80, 80), move(500, 500, 2)]);
    expect(state.kind).toBe("dragging");
  });
});

describe("panning", () => {
  it("space + drag pans instead of selecting", () => {
    const { state, effects } = run([down({ hitId: "a", spaceHeld: true }), move(25, 4)]);
    expect(state.kind).toBe("panning");
    expect(effects.some((e) => e.type === "select")).toBe(false);
    expect(effects).toContainEqual({ type: "pan", dx: 15, dy: -6 });
  });

  it("middle button pans", () => {
    expect(run([down({ button: 1 })]).state.kind).toBe("panning");
  });
});

describe("box select", () => {
  it("selects objects entirely inside the box", () => {
    const { effects } = run([down({ screen: { x: 90, y: 90 }, world: { x: 90, y: 90 } }), move(210, 170)]);
    expect(effects.filter((e) => e.type === "select").at(-1)).toEqual({ type: "select", ids: ["a"] });
    expect(effects).toContainEqual({ type: "marquee", box: { x: 90, y: 90, w: 120, h: 80 } });
  });

  it("a click on empty canvas never selects", () => {
    const { state, effects } = run([down(), move(11, 10), up(11, 10)]);
    expect(state.kind).toBe("idle");
    expect(effects.filter((e) => e.type === "select")).toEqual([{ type: "select", ids: [] }]);
  });

  it("Shift adds to the existing selection", () => {
    const { effects } = run([
      down({ shift: true, selection: ["b"], screen: { x: 90, y: 90 }, world: { x: 90, y: 90 } }),
      move(210, 170),
    ]);
    expect(effects.filter((e) => e.type === "select").at(-1)).toEqual({ type: "select", ids: ["b", "a"] });
  });

  it("Esc restores the selection from before the box", () => {
    const { effects } = run([down({ shift: true, selection: ["b"] }), move(400, 400), { type: "cancel" }]);
    expect(effects.at(-1)).toEqual({ type: "select", ids: ["b"] });
    expect(effects).toContainEqual({ type: "marquee", box: null });
  });
});

describe("drawing", () => {
  it("a shape tool draws instead of selecting", () => {
    const { state, effects } = run([down({ tool: "rect", hitId: "a" })]);
    expect(state.kind).toBe("drawing");
    expect(effects).toEqual([{ type: "beginEdit" }]);
  });

  it("reports the drag and finishes on release", () => {
    const { state, effects } = run([down({ tool: "ellipse" }), move(60, 50), up(80, 70)]);
    expect(state.kind).toBe("idle");
    const draws = effects.filter((e) => e.type === "draw");
    expect(draws.at(-1)).toMatchObject({ tool: "ellipse", current: { x: 80, y: 70 }, dragged: true, done: true });
    expect(effects.at(-1)).toEqual({ type: "endEdit" });
  });

  it("a click without dragging still creates a shape", () => {
    const { effects } = run([down({ tool: "sticky" }), up(10, 10)]);
    expect(effects.find((e) => e.type === "draw")).toMatchObject({ dragged: false, done: true });
  });

  it("Esc while drawing removes the draft", () => {
    const { effects } = run([down({ tool: "rect" }), move(80, 80), { type: "cancel" }]);
    expect(effects.slice(-2)).toEqual([{ type: "cancelDraw" }, { type: "endEdit" }]);
  });
});

describe("resizing", () => {
  it("a handle of the selected object starts a resize, even over another object", () => {
    const { state } = run([down({ selection: ["a"], handle: "se", hitId: "b" })]);
    expect(state.kind).toBe("resizing");
  });

  it("handles only count for a single selection", () => {
    const { state } = run([down({ selection: ["a", "b"], handle: "se", hitId: "a" })]);
    expect(state.kind).toBe("pressing");
  });

  it("resizes from the original geometry and ends the edit", () => {
    const { effects } = run([down({ selection: ["a"], handle: "e" }), move(260, 999), up(300, 999)]);
    const last = effects.filter((e) => e.type === "setBounds").at(-1);
    expect(last).toEqual({ type: "setBounds", id: "a", bounds: { x: 100, y: 100, w: 200, h: 60 } });
    expect(effects.at(-1)).toEqual({ type: "endEdit" });
  });

  it("Esc puts the original size back", () => {
    const { effects } = run([down({ selection: ["a"], handle: "e" }), move(400, 0), { type: "cancel" }]);
    expect(effects).toContainEqual({
      type: "setBounds",
      id: "a",
      bounds: { x: 100, y: 100, w: 100, h: 60 },
    });
  });
});
