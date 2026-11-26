import * as Y from "yjs";
import YProvider from "y-partyserver/provider";

/** Origin tag for edits made by this client. Per-user undo (slice 2) tracks only this origin. */
export const LOCAL_ORIGIN = Symbol("local");

export type BoardRect = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string;
};

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

export type Board = {
  id: string;
  doc: Y.Doc;
  provider: YProvider;
  /** objectId -> Y.Map of fields. Each field is its own key so concurrent edits to different fields merge. */
  objects: Y.Map<Y.Map<unknown>>;
  destroy(): void;
};

/** Fixed ids, so two tabs seeding an empty board at the same moment converge on the same two shapes. */
const SEED: BoardRect[] = [
  { id: "seed-a", x: 140, y: 150, w: 220, h: 150, fill: "#FFD966" },
  { id: "seed-b", x: 440, y: 230, w: 170, h: 170, fill: "#8FD3C8" },
];

export function connectBoard(boardId: string): Board {
  const doc = new Y.Doc();
  // Same origin in production; Vite proxies /parties to `wrangler dev` locally.
  const provider = new YProvider(window.location.host, boardId, doc, { party: "board" });
  const objects = doc.getMap<Y.Map<unknown>>("objects");

  const onSync = (synced: boolean) => {
    if (synced) seedIfEmpty(doc, objects);
  };
  provider.on("sync", onSync);

  return {
    id: boardId,
    doc,
    provider,
    objects,
    destroy() {
      provider.off("sync", onSync);
      provider.destroy();
      doc.destroy();
    },
  };
}

function seedIfEmpty(doc: Y.Doc, objects: Y.Map<Y.Map<unknown>>) {
  if (objects.size > 0) return;
  doc.transact(() => {
    for (const rect of SEED) {
      const fields = new Y.Map<unknown>();
      for (const [key, value] of Object.entries(rect)) fields.set(key, value);
      objects.set(rect.id, fields);
    }
  }, LOCAL_ORIGIN);
}

/** Snapshot of all rectangles, in a stable order every client agrees on (z-order arrives in slice 2). */
export function readRects(objects: Y.Map<Y.Map<unknown>>): BoardRect[] {
  const rects: BoardRect[] = [];
  objects.forEach((fields, id) => {
    const rect = readRect(id, fields);
    if (rect) rects.push(rect);
  });
  return rects.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function readRect(id: string, fields: Y.Map<unknown>): BoardRect | null {
  const x = fields.get("x");
  const y = fields.get("y");
  const w = fields.get("w");
  const h = fields.get("h");
  const fill = fields.get("fill");
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof w !== "number" ||
    typeof h !== "number" ||
    typeof fill !== "string"
  ) {
    return null;
  }
  return { id, x, y, w, h, fill };
}

/** Writes only x and y, so a concurrent edit to another field of the same object survives. */
export function moveRect(board: Board, id: string, x: number, y: number) {
  const fields = board.objects.get(id);
  if (!fields) return; // deleted by someone else mid-drag
  board.doc.transact(() => {
    fields.set("x", Math.round(x));
    fields.set("y", Math.round(y));
  }, LOCAL_ORIGIN);
}
