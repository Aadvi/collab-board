import * as Y from "yjs";
import { generateNKeysBetween } from "fractional-indexing";
import { shapeDefaults, type BoardObject, type ShapeType } from "../doc/types";

/** Origin for generated benchmark shapes: not undoable, like the starter shapes. */
export const BENCH_ORIGIN = Symbol("bench");

/** A reserved empty area around the world origin, where the scripted gestures happen. */
export const PROBE = { x: -60, y: -40, w: 120, h: 80 };
/** A cluster of small shapes to box-select and drag together. */
export const CLUSTER = { x: 240, y: -160, w: 320, h: 320, columns: 7 };
const KEEP_CLEAR = { x: -260, y: -260, w: 900, h: 520 };

const WORDS = ["Plan", "Ship it", "Ideas", "Research", "Q3 goals", "Bug bash", "Retro", "Design review", "Talk to users", "Fix onboarding"];
const MIX: [ShapeType, number][] = [
  ["rect", 0.3],
  ["ellipse", 0.2],
  ["sticky", 0.25],
  ["text", 0.05],
  ["line", 0.1],
  ["arrow", 0.1],
];

/** Deterministic random numbers, so every run draws the same board. */
export function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function pickType(r: number): ShapeType {
  let acc = 0;
  for (const [type, share] of MIX) {
    acc += share;
    if (r < acc) return type;
  }
  return "rect";
}

function overlaps(a: { x: number; y: number; w: number; h: number }, b: typeof a) {
  const ax2 = a.x + Math.max(a.w, 0);
  const ay2 = a.y + Math.max(a.h, 0);
  const ax1 = a.x + Math.min(a.w, 0);
  const ay1 = a.y + Math.min(a.h, 0);
  return ax1 < b.x + b.w && ax2 > b.x && ay1 < b.y + b.h && ay2 > b.y;
}

/**
 * Builds `count` shapes spread over an area sized so that about 200 are on a
 * 1280×800 screen at 100%, like a busy real board. The middle is kept clear for
 * one probe shape and a 49-shape cluster that the benchmark drags.
 */
export function generateScene(count: number, seed = 42): Omit<BoardObject, "z">[] {
  const random = seededRandom(seed);
  const width = Math.sqrt(count * 5120 * 1.6);
  const height = width / 1.6;
  const shapes: Omit<BoardObject, "z">[] = [];

  shapes.push({ id: "probe", type: "rect", ...PROBE, text: "", ...shapeDefaults.rect });
  const cell = CLUSTER.w / CLUSTER.columns;
  for (let i = 0; i < CLUSTER.columns * CLUSTER.columns; i++) {
    const cx = CLUSTER.x + (i % CLUSTER.columns) * cell;
    const cy = CLUSTER.y + Math.floor(i / CLUSTER.columns) * cell;
    shapes.push({ id: `cluster-${i}`, type: "ellipse", x: cx + 6, y: cy + 6, w: cell - 12, h: cell - 12, text: "", ...shapeDefaults.ellipse });
  }

  let i = 0;
  while (shapes.length < count) {
    const type = pickType(random());
    const x = (random() - 0.5) * width;
    const y = (random() - 0.5) * height;
    const linear = type === "line" || type === "arrow";
    const w = linear ? (random() - 0.5) * 300 : 60 + random() * 160;
    const h = linear ? (random() - 0.5) * 200 : type === "text" ? 30 : 50 + random() * 130;
    const box = { x, y, w, h };
    if (overlaps(box, KEEP_CLEAR)) continue;
    const text = type === "sticky" || type === "text" ? WORDS[Math.floor(random() * WORDS.length)]! : "";
    shapes.push({ id: `s${i++}`, type, x, y, w, h, text, ...shapeDefaults[type] });
  }
  return shapes.slice(0, count);
}

/** Writes the shapes into the document in one transaction, bottom to top. */
export function loadScene(doc: Y.Doc, shapes: readonly Omit<BoardObject, "z">[]) {
  const objects = doc.getMap<Y.Map<unknown>>("objects");
  const keys = generateNKeysBetween(null, null, shapes.length);
  doc.transact(() => {
    shapes.forEach(({ id, ...fields }, index) => {
      const map = new Y.Map<unknown>();
      for (const [key, value] of Object.entries({ ...fields, z: keys[index] })) map.set(key, value);
      objects.set(id, map);
    });
  }, BENCH_ORIGIN);
}
