import type * as Y from "yjs";
import type { ObjectsMap } from "./model";

/**
 * What the status pill shows.
 * - connecting: first attempt to reach the server
 * - syncing: socket open, exchanging what each side is missing
 * - connected: in sync; edits go out live
 * - reconnecting: lost the server after being connected; edits are kept and merged later
 * - offline: the browser reports no network
 */
export type ConnectionStatus = "connecting" | "syncing" | "connected" | "reconnecting" | "offline";

export type SocketState = "connecting" | "connected" | "disconnected";

export type ConnectionInputs = {
  online: boolean;
  socket: SocketState;
  synced: boolean;
  everConnected: boolean;
};

export function deriveStatus({ online, socket, synced, everConnected }: ConnectionInputs): ConnectionStatus {
  if (!online) return "offline";
  if (socket === "connected") return synced ? "connected" : "syncing";
  return everConnected ? "reconnecting" : "connecting";
}

export type ConnectionSnapshot = {
  status: ConnectionStatus;
  /** Shapes you changed since the board was last in sync with the server. */
  pending: number;
};

/** The provider events this tracker needs (y-partyserver's YProvider has them). */
export type ProviderLike = {
  wsconnected: boolean;
  synced: boolean;
  on(event: "status", fn: (event: { status: SocketState }) => void): void;
  on(event: "sync", fn: (synced: boolean) => void): void;
  off(event: "status", fn: (event: { status: SocketState }) => void): void;
  off(event: "sync", fn: (synced: boolean) => void): void;
};

/** `navigator` reports the network state; `window` fires online/offline. */
export type NetworkLike = { readonly onLine: boolean };
export type NetworkEvents = {
  addEventListener(type: "online" | "offline", fn: () => void): void;
  removeEventListener(type: "online" | "offline", fn: () => void): void;
};

/**
 * Combines the socket, the sync handshake and the browser's network state into
 * one status, and counts edits that have not reached the server yet.
 */
export class ConnectionTracker {
  private inputs: ConnectionInputs;
  private snapshot: ConnectionSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly cleanup: Array<() => void> = [];
  private readonly pendingIds = new Set<string>();

  constructor(
    provider: ProviderLike,
    doc: Y.Doc,
    /** Ids of the shapes this user changed in a transaction (none for remote ones). */
    localChanges: (transaction: Y.Transaction) => Iterable<string>,
    network: NetworkLike,
    events: NetworkEvents,
  ) {
    this.inputs = {
      online: network.onLine,
      socket: provider.wsconnected ? "connected" : "connecting",
      synced: provider.synced,
      everConnected: provider.wsconnected,
    };
    this.snapshot = { status: deriveStatus(this.inputs), pending: 0 };

    const onStatus = ({ status }: { status: SocketState }) =>
      this.update({ socket: status, everConnected: this.inputs.everConnected || status === "connected" });
    const onSync = (synced: boolean) => this.update({ synced });
    // Back online, don't trust the old sync: show "syncing" until a fresh
    // handshake completes, and keep the pending count until then.
    const onOnline = () => this.update({ online: true, synced: false });
    const onOffline = () => this.update({ online: false });
    // A drag writes many updates to one shape; count the shape once.
    const onTransaction = (transaction: Y.Transaction) => {
      if (this.snapshot.status === "connected") return;
      for (const id of localChanges(transaction)) this.pendingIds.add(id);
      this.set({ ...this.snapshot, pending: this.pendingIds.size });
    };

    provider.on("status", onStatus);
    provider.on("sync", onSync);
    events.addEventListener("online", onOnline);
    events.addEventListener("offline", onOffline);
    doc.on("afterTransaction", onTransaction);
    this.cleanup.push(
      () => provider.off("status", onStatus),
      () => provider.off("sync", onSync),
      () => events.removeEventListener("online", onOnline),
      () => events.removeEventListener("offline", onOffline),
      () => doc.off("afterTransaction", onTransaction),
    );
  }

  getSnapshot = (): ConnectionSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  destroy() {
    for (const fn of this.cleanup) fn();
    this.listeners.clear();
  }

  private update(change: Partial<ConnectionInputs>) {
    this.inputs = { ...this.inputs, ...change };
    const status = deriveStatus(this.inputs);
    // Reaching "connected" means the sync handshake finished, which sends the
    // server everything it was missing, so nothing is pending any more.
    if (status === "connected") this.pendingIds.clear();
    this.set({ status, pending: this.pendingIds.size });
  }

  private set(next: ConnectionSnapshot) {
    if (next.status === this.snapshot.status && next.pending === this.snapshot.pending) return;
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}

/**
 * Which shapes a transaction changed, if it came from this user (their edits,
 * or their undo and redo). Remote updates and the local copy loading return none.
 */
export function changedShapeIds(
  transaction: Y.Transaction,
  objects: ObjectsMap,
  isLocalOrigin: (origin: unknown) => boolean,
): string[] {
  if (!isLocalOrigin(transaction.origin)) return [];
  const ids = new Set<string>();
  transaction.changed.forEach((keys, type) => {
    if (type === (objects as unknown)) {
      // Shapes added or deleted.
      for (const key of keys) if (key !== null) ids.add(key);
    } else if (type._item?.parent === objects && typeof type._item.parentSub === "string") {
      // A field of one shape.
      ids.add(type._item.parentSub);
    }
  });
  return [...ids];
}
