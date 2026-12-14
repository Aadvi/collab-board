import { describe, expect, it, vi } from "vitest";
import { cleanName, contrastRatio, initials, isIdentity, PRESENCE_COLORS, randomIdentity, textColorOn } from "./identity";
import { Presence, readPeer, type AwarenessLike } from "./presence";
import { CursorSmoother } from "./smoothing";
import { throttle } from "./throttle";

/** A tiny in-memory room: every awareness instance sees every other's state. */
function room() {
  const states = new Map<number, Record<string, unknown>>();
  const handlers = new Set<() => void>();
  const emit = () => handlers.forEach((h) => h());
  let next = 1;
  return {
    join(): AwarenessLike & { leave(): void } {
      const id = next++;
      states.set(id, {});
      return {
        clientID: id,
        getStates: () => states,
        getLocalState: () => states.get(id) ?? null,
        setLocalStateField(field, value) {
          states.set(id, { ...(states.get(id) ?? {}), [field]: value });
          emit();
        },
        on: (_e, h) => handlers.add(h),
        off: (_e, h) => handlers.delete(h),
        leave() {
          states.delete(id);
          emit();
        },
      };
    },
  };
}

describe("identity", () => {
  it("makes a friendly name and a palette color", () => {
    const id = randomIdentity(() => 0);
    expect(id).toEqual({ name: "Brave Otter", color: "#E5484D" });
    expect(isIdentity(randomIdentity())).toBe(true);
  });

  it("cleans typed names", () => {
    expect(cleanName("   Ada    Lovelace  ", "x")).toBe("Ada Lovelace");
    expect(cleanName("   ", "Quick Fox")).toBe("Quick Fox");
    expect(cleanName("a".repeat(40), "x")).toHaveLength(24);
  });

  it("rejects malformed identities", () => {
    expect(isIdentity({ name: "", color: "#000000" })).toBe(false);
    expect(isIdentity({ name: "Ok", color: "red" })).toBe(false);
    expect(isIdentity({ name: "Ok", color: "#12A594" })).toBe(true);
  });

  it("makes initials", () => {
    expect(initials("Quick Otter")).toBe("QO");
    expect(initials("ada")).toBe("AD");
  });
});

describe("readable text on presence colours", () => {
  it("every palette colour gets text with at least 4.5:1 contrast", () => {
    for (const color of PRESENCE_COLORS) {
      expect(contrastRatio(color, textColorOn(color)), color).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("picks dark text on light colours and white on dark ones", () => {
    expect(textColorOn("#FFE88C")).toBe("#111827");
    expect(textColorOn("#1B2230")).toBe("#FFFFFF");
    expect(textColorOn("not a colour")).toBe("#FFFFFF");
  });
});

describe("presence", () => {
  const ada = { name: "Ada", color: "#0090FF" };
  const grace = { name: "Grace", color: "#30A46C" };

  it("lists everyone else, not yourself", () => {
    const r = room();
    const a = new Presence(r.join(), ada);
    const b = new Presence(r.join(), grace);
    expect(a.getPeers().map((p) => p.name)).toEqual(["Grace"]);
    expect(b.getPeers().map((p) => p.name)).toEqual(["Ada"]);
  });

  it("hides everyone while offline and shows them again when back", () => {
    const r = room();
    const a = new Presence(r.join(), ada);
    new Presence(r.join(), grace);
    let calls = 0;
    a.subscribe(() => calls++);
    a.setPeersHidden(true);
    expect(a.getPeers()).toEqual([]);
    expect(a.getPeers()).toBe(a.getPeers()); // stable snapshot for React
    a.setPeersHidden(true);
    expect(calls).toBe(1);
    a.setPeersHidden(false);
    expect(a.getPeers().map((p) => p.name)).toEqual(["Grace"]);
  });

  it("shares cursors, selections and editing", () => {
    const r = room();
    const a = new Presence(r.join(), ada);
    const b = new Presence(r.join(), grace);
    a.setCursor({ x: 10.4, y: 20.6 });
    a.setSelection(["s1", "s2"]);
    a.setEditing("s1");
    expect(b.getPeers()[0]).toMatchObject({ cursor: { x: 10, y: 21 }, selection: ["s1", "s2"], editing: "s1" });
    a.setCursor(null);
    expect(b.getPeers()[0]?.cursor).toBeNull();
  });

  it("notifies on renames and drops people who leave", () => {
    const r = room();
    const a = new Presence(r.join(), ada);
    const bAwareness = r.join();
    const b = new Presence(bAwareness, grace);
    const seen = vi.fn();
    a.subscribe(seen);
    b.setIdentity({ name: "Grace H", color: "#30A46C" });
    expect(a.getPeers()[0]?.name).toBe("Grace H");
    bAwareness.leave();
    expect(a.getPeers()).toEqual([]);
    expect(seen).toHaveBeenCalled();
  });

  it("does not rebroadcast an unchanged selection", () => {
    const r = room();
    const aw = r.join();
    const spy = vi.spyOn(aw, "setLocalStateField");
    const a = new Presence(aw, ada);
    spy.mockClear();
    a.setSelection([]);
    a.setSelection(["x"]);
    a.setSelection(["x"]);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("a duplicated tab with the same random identity picks a new one", () => {
    const r = room();
    const a = new Presence(r.join(), ada);
    const renamed = vi.fn();
    const b = new Presence(r.join(), ada, false, renamed);
    expect(renamed).toHaveBeenCalledTimes(1);
    expect(b.identity).not.toEqual(ada);
    expect(a.identity).toEqual(ada); // only the newer tab changes
    expect(a.getPeers()[0]?.name).toBe(b.identity.name);
  });

  it("on a clash the tab that joined later renames, whatever the client ids", () => {
    const r = room();
    // The original tab gets the higher client id this time.
    const first = r.join();
    const second = r.join();
    const original = new Presence(second, ada, false, undefined, 1000);
    const duplicate = new Presence(first, ada, false, undefined, 2000);
    expect(original.identity).toEqual(ada);
    expect(duplicate.identity).not.toEqual(ada);
  });

  it("keeps a name the person chose, even if another tab has it", () => {
    const r = room();
    new Presence(r.join(), ada, true);
    const b = new Presence(r.join(), ada, true);
    expect(b.identity).toEqual(ada);
  });

  it("ignores malformed remote state", () => {
    expect(readPeer(7, { user: { name: "<b>", color: "javascript:" } })).toBeNull();
    expect(
      readPeer(7, { user: { name: "Ok", color: "#12A594" }, cursor: { x: Infinity, y: 2 }, selection: [1, "a"] }),
    ).toMatchObject({ cursor: null, selection: ["a"] });
  });
});

describe("throttle", () => {
  function fakeClock() {
    let now = 0;
    let timers: { at: number; cb: () => void; id: number }[] = [];
    let nextId = 1;
    return {
      now: () => now,
      setTimeout: (cb: () => void, ms: number) => {
        const id = nextId++;
        timers.push({ at: now + ms, cb, id });
        return id;
      },
      clearTimeout: (id: unknown) => {
        timers = timers.filter((t) => t.id !== id);
      },
      advance(ms: number) {
        now += ms;
        const due = timers.filter((t) => t.at <= now);
        timers = timers.filter((t) => t.at > now);
        due.forEach((t) => t.cb());
      },
    };
  }

  it("sends at most once per interval, always with the latest value", () => {
    const clock = fakeClock();
    const sent: number[] = [];
    const t = throttle((v: number) => sent.push(v), 33, clock);
    t.call(1); // leading edge
    for (let i = 2; i <= 10; i++) {
      clock.advance(5);
      t.call(i);
    }
    expect(sent).toEqual([1, 7]);
    clock.advance(40);
    expect(sent).toEqual([1, 7, 10]); // trailing edge delivers the final position
  });

  it("can be cancelled", () => {
    const clock = fakeClock();
    const sent: number[] = [];
    const t = throttle((v: number) => sent.push(v), 33, clock);
    t.call(1);
    t.call(2);
    t.cancel();
    clock.advance(100);
    expect(sent).toEqual([1]);
  });
});

describe("cursor smoothing", () => {
  it("places a new cursor immediately", () => {
    const s = new CursorSmoother();
    s.setTarget(1, { x: 100, y: 50 });
    expect(s.position(1)).toEqual({ x: 100, y: 50 });
  });

  it("covers half the distance per half-life, then settles", () => {
    const s = new CursorSmoother(40);
    s.setTarget(1, { x: 0, y: 0 });
    s.setTarget(1, { x: 100, y: 0 });
    expect(s.step(40)).toBe(true);
    expect(s.position(1)?.x).toBeCloseTo(50);
    for (let i = 0; i < 30; i++) s.step(40);
    expect(s.step(16)).toBe(false);
    expect(s.position(1)).toEqual({ x: 100, y: 0 });
  });

  it("looks the same at any frame rate", () => {
    const a = new CursorSmoother(40);
    const b = new CursorSmoother(40);
    for (const s of [a, b]) {
      s.setTarget(1, { x: 0, y: 0 });
      s.setTarget(1, { x: 300, y: 120 });
    }
    a.step(32);
    b.step(16);
    b.step(16);
    expect(a.position(1)?.x).toBeCloseTo(b.position(1)?.x ?? 0, 6);
  });

  it("jumps straight to each position when smoothing is off (reduced motion)", () => {
    const s = new CursorSmoother(0);
    s.setTarget(1, { x: 0, y: 0 });
    s.setTarget(1, { x: 100, y: 40 });
    expect(s.position(1)).toEqual({ x: 100, y: 40 });
    expect(s.step(16)).toBe(false);
  });

  it("snaps across very long jumps and forgets people who left", () => {
    const s = new CursorSmoother(40, 1000);
    s.setTarget(1, { x: 0, y: 0 });
    s.setTarget(1, { x: 5000, y: 0 });
    expect(s.position(1)).toEqual({ x: 5000, y: 0 });
    s.setTarget(2, { x: 1, y: 1 });
    s.retain(new Set([2]));
    expect(s.position(1)).toBeUndefined();
  });
});
