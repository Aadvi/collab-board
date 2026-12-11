import { describe, expect, it } from "vitest";
import { DRAG_THRESHOLD, idle, transition, type GestureEvent, type GestureState } from "./fsm";

const positions = new Map([
  ["a", { x: 100, y: 100 }],
  ["b", { x: 300, y: 100 }],
]);

function down(overrides: Partial<Extract<GestureEvent, { type: "down" }>> = {}): GestureEvent {
  return {
    type: "down",
    pointerId: 1,
    screen: { x: 10, y: 10 },
    world: { x: 10, y: 10 },
    button: 0,
    shift: false,
    spaceHeld: false,
    hitId: null,
    selection: [],
    positions,
    ...overrides,
  };
}

const move = (x: number, y: number, pointerId = 1): GestureEvent => ({
  type: "move",
  pointerId,
  screen: { x, y },
  world: { x, y },
});
const up = (x: number, y: number): GestureEvent => ({
  type: "up",
  pointerId: 1,
  screen: { x, y },
  world: { x, y },
});

function run(events: GestureEvent[], start: GestureState = idle) {
  let state = start;
  const effects = [];
  for (const e of events) {
    const t = transition(state, e);
    state = t.state;
    effects.push(...t.effects);
  }
  return { state, effects };
}

describe("selection", () => {
  it("clicking empty canvas clears the selection", () => {
    const { state, effects } = run([down({ selection: ["a"] })]);
    expect(state.kind).toBe("idle");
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
    expect(effects.at(-2)).toEqual({ type: "endEdit" });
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
