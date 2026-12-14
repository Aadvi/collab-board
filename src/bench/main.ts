import * as Y from "yjs";
import { BoardModel } from "../doc/model";
import { CanvasController } from "../engine/controller";
import type { Peer, Presence } from "../presence/presence";
import { PRESENCE_COLORS } from "../presence/identity";
import { CLUSTER, generateScene, loadScene, PROBE } from "./scene";

/**
 * Rendering benchmark: /bench.html?n=5000&peers=10
 * Fills a local board (no server) with n shapes, then runs scripted gestures
 * while recording frame times. Add &auto to start straight away.
 */

type Scenario = { name: string; ms: number; run: (t: number, frame: number) => void; setup?: () => void; teardown?: () => void };
export type ScenarioResult = {
  name: string;
  fps: number;
  frameP50: number;
  frameP95: number;
  workP50: number;
  workP95: number;
  workMax: number;
  slowFrames: number;
};
export type BenchResult = { n: number; peers: number; userAgent: string; width: number; height: number; dpr: number; scenarios: ScenarioResult[] };

const params = new URLSearchParams(location.search);
const N = clampInt(params.get("n"), 5000, 1, 50_000);
const PEERS = clampInt(params.get("peers"), 10, 0, 50);
const SCENARIO_MS = clampInt(params.get("ms"), 3000, 500, 20_000);

function clampInt(raw: string | null, fallback: number, min: number, max: number) {
  const n = Number(raw);
  return Number.isFinite(n) && raw !== null ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

// ---- Page ----

const style = document.createElement("style");
style.textContent = `
  html, body { margin: 0; height: 100%; font: 14px/1.4 system-ui, -apple-system, sans-serif; }
  .bench-stage { position: fixed; inset: 0; overflow: hidden; }
  .bench-stage canvas.board-canvas { display: block; width: 100%; height: 100%; touch-action: none; }
  .bench-panel { position: fixed; top: 12px; left: 12px; z-index: 10; background: #fff; border: 1px solid #d5dbe0;
    border-radius: 10px; padding: 12px 14px; box-shadow: 0 4px 16px rgba(0,0,0,.08); max-width: calc(100vw - 24px); }
  .bench-panel h1 { font-size: 16px; margin: 0 0 6px; }
  .bench-panel button { font: 600 14px system-ui; padding: 6px 12px; border-radius: 6px; border: 1px solid #b3bcc4; background: #fff; cursor: pointer; }
  .bench-panel table { border-collapse: collapse; margin-top: 8px; font-variant-numeric: tabular-nums; }
  .bench-panel th, .bench-panel td { padding: 3px 8px; text-align: right; border-bottom: 1px solid #eef1f3; white-space: nowrap; }
  .bench-panel th:first-child, .bench-panel td:first-child { text-align: left; }
  .bench-panel .muted { color: #5b6475; font-size: 12px; }
`;
document.head.appendChild(style);

const root = document.getElementById("bench")!;
root.innerHTML = `
  <div class="bench-stage"><canvas class="board-canvas" tabindex="0" aria-label="Benchmark board"></canvas></div>
  <div class="bench-panel">
    <h1>Rendering benchmark</h1>
    <div class="muted">${N.toLocaleString()} shapes · ${PEERS} simulated cursors · ${SCENARIO_MS / 1000}s per scenario</div>
    <div style="margin-top:8px"><button id="run" type="button">Run</button> <span id="status" class="muted"></span></div>
    <div id="results"></div>
  </div>`;
const canvas = root.querySelector("canvas")!;
const statusEl = root.querySelector<HTMLElement>("#status")!;
const resultsEl = root.querySelector<HTMLElement>("#results")!;

// ---- Board ----

const doc = new Y.Doc();
loadScene(doc, generateScene(N));
const model = new BoardModel(doc);

/** Simulated people: cursors moving at the real send rate (~30 updates a second). */
class FakePresence {
  private listeners = new Set<() => void>();
  private peers: Peer[];
  private timer: ReturnType<typeof setInterval> | null = null;
  constructor(count: number) {
    this.peers = Array.from({ length: count }, (_, i) => ({
      clientId: i + 1,
      name: `Person ${i + 1}`,
      color: PRESENCE_COLORS[i % PRESENCE_COLORS.length]!,
      cursor: null,
      selection: [`s${i * 7}`],
      editing: null,
      joined: 0,
    }));
  }
  start() {
    const begin = performance.now();
    this.timer = setInterval(() => {
      const t = (performance.now() - begin) / 1000;
      this.peers = this.peers.map((p, i) => ({
        ...p,
        cursor: { x: Math.cos(t * 1.3 + i) * (200 + i * 25), y: Math.sin(t * 1.7 + i * 2) * (140 + i * 15) },
      }));
      for (const l of this.listeners) l();
    }, 33);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
  }
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getPeers = () => this.peers;
  setCursor() {}
  setSelection() {}
  setEditing() {}
}

const presence = new FakePresence(PEERS);
const controller = new CanvasController(canvas, model, presence as unknown as Presence);

// ---- Input helpers (the controller listens to real DOM events) ----

const W = () => canvas.clientWidth;
const H = () => canvas.clientHeight;
/** World point to screen, valid while the view is centred on the origin at 100%. */
const toScreen = (x: number, y: number) => ({ x: x + W() / 2, y: y + H() / 2 });

function wheel(dx: number, dy: number, ctrl = false, at = { x: W() / 2, y: H() / 2 }) {
  canvas.dispatchEvent(new WheelEvent("wheel", { deltaX: dx, deltaY: dy, ctrlKey: ctrl, clientX: at.x, clientY: at.y, bubbles: true, cancelable: true }));
}
function pointer(type: "pointerdown" | "pointermove" | "pointerup", p: { x: number; y: number }, down: boolean) {
  canvas.dispatchEvent(
    new PointerEvent(type, { pointerId: 1, pointerType: "mouse", isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons: down ? 1 : 0, clientX: p.x, clientY: p.y, bubbles: true }),
  );
}
function key(k: string, code: string, opts: KeyboardEventInit = {}) {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: k, code, bubbles: true, ...opts }));
  window.dispatchEvent(new KeyboardEvent("keyup", { key: k, code, bubbles: true, ...opts }));
}
/** Puts the world origin in the middle of the screen at 100%. */
function centreView() {
  key("0", "Digit0", { ctrlKey: true });
  // Reset zoom keeps the screen centre fixed; then pan so the origin is centred.
  const view = (controller as unknown as { view: { x: number; y: number } }).view;
  wheel(-(W() / 2) - view.x, -(H() / 2) - view.y);
}

// ---- Scenarios ----

const probeCentre = () => toScreen(PROBE.x + PROBE.w / 2, PROBE.y + PROBE.h / 2);
let dragAt = { x: 0, y: 0 };

const scenarios: Scenario[] = [
  { name: `Idle, ${PEERS} cursors moving`, ms: SCENARIO_MS, run: () => {} },
  { name: "Hover across the board", ms: SCENARIO_MS, run: (t) => pointer("pointermove", { x: W() * (0.1 + 0.8 * ((t / 2000) % 1)), y: H() * (0.3 + 0.4 * Math.sin(t / 300)) }, false) },
  { name: "Pan at 100%", ms: SCENARIO_MS, setup: centreView, run: (_t, f) => wheel(Math.sin(f / 30) * 14, Math.cos(f / 40) * 9) },
  { name: "Zoom in and out", ms: SCENARIO_MS, setup: centreView, run: (_t, f) => wheel(0, Math.sin(f / 20) * 18, true) },
  {
    name: "Drag one shape",
    ms: SCENARIO_MS,
    setup: () => {
      centreView();
      key("Escape", "Escape");
      dragAt = probeCentre();
      pointer("pointerdown", dragAt, true);
    },
    run: (t) => {
      const c = probeCentre();
      dragAt = { x: c.x + Math.cos(t / 250) * 160, y: c.y + Math.sin(t / 250) * 90 };
      pointer("pointermove", dragAt, true);
    },
    teardown: () => {
      pointer("pointerup", dragAt, false);
      key("z", "KeyZ", { ctrlKey: true });
    },
  },
  {
    name: "Drag 49 shapes",
    ms: SCENARIO_MS,
    setup: () => {
      centreView();
      key("Escape", "Escape");
      // Box-select the cluster from empty canvas, then grab one of its shapes.
      const a = toScreen(CLUSTER.x - 10, CLUSTER.y - 10);
      const b = toScreen(CLUSTER.x + CLUSTER.w + 10, CLUSTER.y + CLUSTER.h + 10);
      pointer("pointerdown", a, true);
      for (let i = 1; i <= 5; i++) pointer("pointermove", { x: a.x + ((b.x - a.x) * i) / 5, y: a.y + ((b.y - a.y) * i) / 5 }, true);
      pointer("pointerup", b, false);
      const cell = CLUSTER.w / CLUSTER.columns;
      dragAt = toScreen(CLUSTER.x + cell * 3.5, CLUSTER.y + cell * 3.5);
      pointer("pointerdown", dragAt, true);
    },
    run: (t) => {
      const cell = CLUSTER.w / CLUSTER.columns;
      const c = toScreen(CLUSTER.x + cell * 3.5, CLUSTER.y + cell * 3.5);
      dragAt = { x: c.x + Math.cos(t / 250) * 120, y: c.y + Math.sin(t / 250) * 80 };
      pointer("pointermove", dragAt, true);
    },
    teardown: () => {
      pointer("pointerup", dragAt, false);
      key("z", "KeyZ", { ctrlKey: true });
      key("Escape", "Escape");
    },
  },
  {
    name: `All ${N.toLocaleString()} in view, pan`,
    ms: SCENARIO_MS,
    setup: () => key("!", "Digit1", { shiftKey: true }),
    run: (_t, f) => wheel(Math.sin(f / 30) * 10, Math.cos(f / 40) * 6),
  },
];

// ---- Measuring ----

const percentile = (values: number[], p: number) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))]!;
};
const round = (v: number) => Math.round(v * 10) / 10;

function measure(s: Scenario): Promise<ScenarioResult> {
  return new Promise((resolve) => {
    s.setup?.();
    const intervals: number[] = [];
    const work: number[] = [];
    let start = 0;
    let last = 0;
    let frame = 0;
    controller.onFrame = (ms, rendered) => {
      if (start && rendered) work.push(ms);
    };
    const step = (now: number) => {
      if (!start) {
        start = now;
        last = now;
      } else {
        intervals.push(now - last);
        last = now;
      }
      const t = now - start;
      if (t >= s.ms) {
        controller.onFrame = null;
        s.teardown?.();
        resolve({
          name: s.name,
          fps: round((intervals.length * 1000) / t),
          frameP50: round(percentile(intervals, 0.5)),
          frameP95: round(percentile(intervals, 0.95)),
          workP50: round(percentile(work, 0.5)),
          workP95: round(percentile(work, 0.95)),
          workMax: round(Math.max(0, ...work)),
          slowFrames: intervals.filter((v) => v > 1000 / 60 * 1.5).length,
        });
        return;
      }
      s.run(t, frame++);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

function renderTable(rows: ScenarioResult[]) {
  resultsEl.innerHTML = `<table>
    <thead><tr><th>Scenario</th><th>fps</th><th>frame p95</th><th>work p50</th><th>work p95</th><th>work max</th></tr></thead>
    <tbody>${rows
      .map((r) => `<tr><td>${r.name}</td><td>${r.fps}</td><td>${r.frameP95} ms</td><td>${r.workP50} ms</td><td>${r.workP95} ms</td><td>${r.workMax} ms</td></tr>`)
      .join("")}</tbody></table>
    <div class="muted" style="margin-top:6px">work = time spent on a frame's writes and repaint; under ~8 ms leaves room for 60 fps.</div>`;
}

async function runAll() {
  const button = root.querySelector<HTMLButtonElement>("#run")!;
  button.disabled = true;
  presence.start();
  await new Promise((r) => setTimeout(r, 300));
  const rows: ScenarioResult[] = [];
  for (const s of scenarios) {
    statusEl.textContent = `Running: ${s.name}…`;
    rows.push(await measure(s));
    renderTable(rows);
  }
  presence.stop();
  statusEl.textContent = "Done.";
  button.disabled = false;
  const result: BenchResult = { n: N, peers: PEERS, userAgent: navigator.userAgent, width: W(), height: H(), dpr: devicePixelRatio, scenarios: rows };
  (window as unknown as { __benchResult: BenchResult }).__benchResult = result;
  document.body.dataset.benchDone = "1";
}

root.querySelector("#run")!.addEventListener("click", () => void runAll());
requestAnimationFrame(() => {
  centreView();
  if (params.has("auto")) setTimeout(() => void runAll(), 500);
});
