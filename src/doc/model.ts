import * as Y from "yjs";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import type { Point } from "../engine/math/geometry";

/** Origin of edits made by this user. The UndoManager tracks only this origin. */
export const LOCAL_ORIGIN = Symbol("local");
/** Origin of the starter shapes. Not tracked, so undo never deletes them. */
export const SEED_ORIGIN = Symbol("seed");

export type BoardRect = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string;
  /** Fractional index; objects paint in ascending order. */
  z: string;
};

export type ObjectsMap = Y.Map<Y.Map<unknown>>;

/**
 * The shared document and everything that edits it. No network here,
 * so tests can run several models against each other in memory.
 */
export class BoardModel {
  readonly objects: ObjectsMap;
  readonly undoManager: Y.UndoManager;

  constructor(readonly doc: Y.Doc) {
    this.objects = doc.getMap<Y.Map<unknown>>("objects");
    this.undoManager = new Y.UndoManager(this.objects, {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
      // Each edit is its own undo step; gestures group themselves (see beginEdit).
      captureTimeout: 0,
    });
  }

  destroy() {
    this.undoManager.destroy();
  }

  /** All rectangles in paint order (bottom first). Every client computes the same order. */
  readRects(): BoardRect[] {
    const rects: BoardRect[] = [];
    this.objects.forEach((fields, id) => {
      const rect = readRect(id, fields);
      if (rect) rects.push(rect);
    });
    return rects.sort(comparePaintOrder);
  }

  /**
   * Starts a gesture: every write until `endEdit` becomes one undo step,
   * so undoing a drag moves the shape back in one go rather than frame by frame.
   */
  beginEdit() {
    this.undoManager.stopCapturing();
    this.undoManager.captureTimeout = Number.POSITIVE_INFINITY;
  }

  endEdit() {
    this.undoManager.captureTimeout = 0;
    this.undoManager.stopCapturing();
  }

  /** Writes only x and y, so a concurrent change to another field of the same object survives. */
  moveTo(positions: ReadonlyMap<string, Point>) {
    this.doc.transact(() => {
      for (const [id, p] of positions) {
        const fields = this.objects.get(id);
        if (!fields) continue; // deleted by someone else mid-drag
        fields.set("x", Math.round(p.x));
        fields.set("y", Math.round(p.y));
      }
    }, LOCAL_ORIGIN);
  }

  /** Moves the objects above everything else, keeping their order relative to each other. */
  bringToFront(ids: readonly string[]) {
    const ordered = this.orderedExisting(ids);
    if (ordered.length === 0) return;
    const top = maxKey(this.readRects());
    const keys = generateNKeysBetween(top, null, ordered.length);
    this.writeKeys(ordered, keys);
  }

  /** Moves the objects below everything else, keeping their order relative to each other. */
  sendToBack(ids: readonly string[]) {
    const ordered = this.orderedExisting(ids);
    if (ordered.length === 0) return;
    const bottom = minKey(this.readRects());
    const keys = generateNKeysBetween(null, bottom, ordered.length);
    this.writeKeys(ordered, keys);
  }

  undo() {
    this.undoManager.undo();
  }

  redo() {
    this.undoManager.redo();
  }

  /** Adds the starter shapes to an empty board. Fixed ids so two tabs seeding at once converge. */
  seedIfEmpty() {
    if (this.objects.size > 0) return;
    const keys = generateNKeysBetween(null, null, SEED.length);
    this.doc.transact(() => {
      SEED.forEach((rect, i) => {
        const fields = new Y.Map<unknown>();
        for (const [key, value] of Object.entries({ ...rect, z: keys[i] })) {
          if (key !== "id") fields.set(key, value);
        }
        this.objects.set(rect.id, fields);
      });
    }, SEED_ORIGIN);
  }

  private orderedExisting(ids: readonly string[]): string[] {
    const wanted = new Set(ids);
    return this.readRects()
      .filter((r) => wanted.has(r.id))
      .map((r) => r.id);
  }

  private writeKeys(ids: readonly string[], keys: readonly string[]) {
    this.doc.transact(() => {
      ids.forEach((id, i) => this.objects.get(id)?.set("z", keys[i]));
    }, LOCAL_ORIGIN);
  }
}

const SEED: Omit<BoardRect, "z">[] = [
  { id: "seed-a", x: 140, y: 150, w: 220, h: 150, fill: "#FFD966" },
  { id: "seed-b", x: 440, y: 230, w: 170, h: 170, fill: "#8FD3C8" },
];

/** Paint order: by z, then by id so ties from concurrent edits sort the same everywhere. */
export function comparePaintOrder(a: BoardRect, b: BoardRect): number {
  if (a.z !== b.z) return a.z < b.z ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function maxKey(rects: readonly BoardRect[]): string | null {
  for (let i = rects.length - 1; i >= 0; i--) {
    const z = rects[i]?.z;
    if (z && isValidKey(z)) return z;
  }
  return null;
}

function minKey(rects: readonly BoardRect[]): string | null {
  for (const r of rects) if (r.z && isValidKey(r.z)) return r.z;
  return null;
}

function isValidKey(key: string): boolean {
  try {
    generateKeyBetween(key, null);
    return true;
  } catch {
    return false;
  }
}

function readRect(id: string, fields: Y.Map<unknown>): BoardRect | null {
  const x = fields.get("x");
  const y = fields.get("y");
  const w = fields.get("w");
  const h = fields.get("h");
  const fill = fields.get("fill");
  const z = fields.get("z");
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof w !== "number" ||
    typeof h !== "number" ||
    typeof fill !== "string"
  ) {
    return null;
  }
  // Objects from before z-order existed sort first (empty key).
  return { id, x, y, w, h, fill, z: typeof z === "string" ? z : "" };
}
