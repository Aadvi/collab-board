import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { changedShapeIds, ConnectionTracker, deriveStatus, type ProviderLike, type SocketState } from "./connection";
import { BoardModel, LOCAL_ORIGIN } from "./model";
import { shapeDefaults } from "./types";

const LOCAL = Symbol("local");
const REMOTE = Symbol("remote");

function fakeProvider() {
  const handlers = { status: new Set<(e: { status: SocketState }) => void>(), sync: new Set<(s: boolean) => void>() };
  const provider = {
    wsconnected: false,
    synced: false,
    on: (event: "status" | "sync", fn: never) => handlers[event].add(fn),
    off: (event: "status" | "sync", fn: never) => handlers[event].delete(fn),
    socket(status: SocketState) {
      provider.wsconnected = status === "connected";
      if (status !== "connected") provider.setSynced(false);
      for (const fn of handlers.status) fn({ status });
    },
    setSynced(synced: boolean) {
      if (provider.synced === synced) return;
      provider.synced = synced;
      for (const fn of handlers.sync) fn(synced);
    },
    handlers,
  };
  return provider;
}

function fakeNetwork() {
  const handlers = { online: new Set<() => void>(), offline: new Set<() => void>() };
  const network = {
    onLine: true,
    addEventListener: (type: "online" | "offline", fn: () => void) => handlers[type].add(fn),
    removeEventListener: (type: "online" | "offline", fn: () => void) => handlers[type].delete(fn),
    set(online: boolean) {
      network.onLine = online;
      for (const fn of handlers[online ? "online" : "offline"]) fn();
    },
    handlers,
  };
  return network;
}

function setup() {
  const provider = fakeProvider();
  const network = fakeNetwork();
  const doc = new Y.Doc();
  const shapes = doc.getMap<Y.Map<unknown>>("objects");
  const tracker = new ConnectionTracker(
    provider as unknown as ProviderLike,
    doc,
    (tr) => changedShapeIds(tr, shapes, (o) => o === LOCAL),
    network,
    network,
  );
  let next = 0;
  const edit = (origin: symbol = LOCAL) => doc.transact(() => shapes.set(`s${next++}`, new Y.Map()), origin);
  return { provider, network, doc, tracker, edit };
}

describe("deriveStatus", () => {
  it("covers every state", () => {
    const base = { online: true, socket: "connecting" as const, synced: false, everConnected: false };
    expect(deriveStatus(base)).toBe("connecting");
    expect(deriveStatus({ ...base, socket: "connected" })).toBe("syncing");
    expect(deriveStatus({ ...base, socket: "connected", synced: true })).toBe("connected");
    expect(deriveStatus({ ...base, socket: "disconnected", everConnected: true })).toBe("reconnecting");
    expect(deriveStatus({ ...base, socket: "disconnected" })).toBe("connecting");
    expect(deriveStatus({ ...base, online: false, socket: "connected", synced: true })).toBe("offline");
  });
});

describe("ConnectionTracker", () => {
  it("goes connecting → syncing → connected", () => {
    const { provider, tracker } = setup();
    const seen: string[] = [tracker.getSnapshot().status];
    tracker.subscribe(() => seen.push(tracker.getSnapshot().status));
    provider.socket("connected");
    provider.setSynced(true);
    expect(seen).toEqual(["connecting", "syncing", "connected"]);
  });

  it("counts your edits while disconnected and clears them once back in sync", () => {
    const { provider, tracker, edit } = setup();
    provider.socket("connected");
    provider.setSynced(true);
    edit();
    expect(tracker.getSnapshot()).toEqual({ status: "connected", pending: 0 });

    provider.socket("disconnected");
    edit();
    edit();
    edit(REMOTE); // arriving from elsewhere (e.g. the local copy) is not your pending edit
    expect(tracker.getSnapshot()).toEqual({ status: "reconnecting", pending: 2 });

    provider.socket("connected");
    expect(tracker.getSnapshot()).toEqual({ status: "syncing", pending: 2 });
    provider.setSynced(true);
    expect(tracker.getSnapshot()).toEqual({ status: "connected", pending: 0 });
  });

  it("shows offline when the browser loses the network, even before the socket notices", () => {
    const { provider, network, tracker, edit } = setup();
    provider.socket("connected");
    provider.setSynced(true);
    network.set(false);
    edit();
    expect(tracker.getSnapshot()).toEqual({ status: "offline", pending: 1 });
    network.set(true);
    // The old socket may have dropped what was sent offline: wait for a fresh sync.
    expect(tracker.getSnapshot()).toEqual({ status: "syncing", pending: 1 });
    provider.socket("disconnected");
    provider.socket("connected");
    provider.setSynced(true);
    expect(tracker.getSnapshot()).toEqual({ status: "connected", pending: 0 });
  });

  it("does not notify when nothing visible changed, and cleans up on destroy", () => {
    const { provider, network, doc, tracker } = setup();
    let calls = 0;
    tracker.subscribe(() => calls++);
    provider.socket("connecting");
    expect(calls).toBe(0);
    tracker.destroy();
    expect(provider.handlers.status.size + provider.handlers.sync.size).toBe(0);
    expect(network.handlers.online.size + network.handlers.offline.size).toBe(0);
    doc.getMap("m").set("x", 1);
  });
});

describe("changedShapeIds", () => {
  const rect = { type: "rect" as const, x: 0, y: 0, w: 10, h: 10, text: "", ...shapeDefaults.rect };

  function record(model: BoardModel) {
    const seen: string[][] = [];
    model.doc.on("afterTransaction", (tr: Y.Transaction) =>
      seen.push(changedShapeIds(tr, model.objects, (o) => o === LOCAL_ORIGIN || o === model.undoManager)),
    );
    return seen;
  }

  it("names the shape for creates, field edits, deletes and undo", () => {
    const model = new BoardModel(new Y.Doc());
    const seen = record(model);
    const id = model.create(rect);
    model.moveTo(new Map([[id, { x: 5, y: 5 }]]));
    model.setText(id, "hi");
    model.undo();
    model.delete([id]);
    expect(seen.filter((ids) => ids.length > 0)).toEqual([[id], [id], [id], [id], [id]]);
  });

  it("names nothing for remote changes", () => {
    const a = new BoardModel(new Y.Doc());
    const b = new BoardModel(new Y.Doc());
    const seen = record(b);
    a.create(rect);
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), "remote");
    expect(seen).toEqual([[]]);
  });

  it("counts a drag (many writes to one shape) as one pending shape", () => {
    const provider = fakeProvider();
    const network = fakeNetwork();
    const model = new BoardModel(new Y.Doc());
    const tracker = new ConnectionTracker(
      provider as unknown as ProviderLike,
      model.doc,
      (tr) => changedShapeIds(tr, model.objects, (o) => o === LOCAL_ORIGIN),
      network,
      network,
    );
    const id = model.create(rect);
    for (let i = 0; i < 20; i++) model.setBounds(id, { x: 0, y: 0, w: 10 + i, h: 10 + i });
    expect(tracker.getSnapshot().pending).toBe(1);
    model.create(rect);
    expect(tracker.getSnapshot().pending).toBe(2);
  });
});
