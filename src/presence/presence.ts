import type { Point } from "../engine/math/geometry";
import { isIdentity, randomIdentity, sameIdentity, type Identity } from "./identity";

/**
 * The parts of a Yjs Awareness instance this module uses. Awareness is the
 * provider's side channel for temporary per-person state: it is broadcast to
 * everyone in the room but never stored in the document or its undo history.
 */
export type AwarenessLike = {
  clientID: number;
  getStates(): Map<number, Record<string, unknown>>;
  getLocalState(): Record<string, unknown> | null;
  setLocalStateField(field: string, value: unknown): void;
  on(event: "change", handler: () => void): void;
  off(event: "change", handler: () => void): void;
};

export type Peer = Identity & {
  clientId: number;
  /** Pointer position in board coordinates, or null when off the canvas. */
  cursor: Point | null;
  selection: readonly string[];
  /** Id of the sticky note or text this person is typing in. */
  editing: string | null;
  /** When this tab joined (ms since epoch), used to decide who renames on a clash. */
  joined: number;
};

/** Reads and writes this person's presence, and lists everyone else in the room. */
const NO_PEERS: readonly Peer[] = [];

export class Presence {
  private peers: Peer[] = [];
  private peersHidden = false;
  private readonly listeners = new Set<() => void>();

  /**
   * @param chosen true when the person picked this name themselves. Random names
   *   are replaced if another tab turns up with the same one (a duplicated tab
   *   copies its saved identity); chosen names are left alone.
   * @param onRename called with the new identity after such a replacement.
   * @param joinedAt when this tab opened the board; on a clash the later tab renames.
   */
  constructor(
    private readonly awareness: AwarenessLike,
    identity: Identity,
    private chosen = false,
    private readonly onRename: (identity: Identity) => void = () => {},
    private readonly joinedAt: number = Date.now(),
  ) {
    awareness.setLocalStateField("joined", joinedAt);
    awareness.setLocalStateField("user", identity);
    awareness.setLocalStateField("cursor", null);
    awareness.setLocalStateField("selection", []);
    awareness.setLocalStateField("editing", null);
    awareness.on("change", this.onChange);
    this.onChange();
  }

  destroy() {
    this.awareness.off("change", this.onChange);
    this.listeners.clear();
  }

  get clientId(): number {
    return this.awareness.clientID;
  }

  get identity(): Identity {
    const user = this.awareness.getLocalState()?.user;
    return isIdentity(user) ? user : { name: "Guest", color: "#5B6475" };
  }

  /** Sets a name and color the person picked themselves. */
  setIdentity(identity: Identity) {
    this.chosen = true;
    this.awareness.setLocalStateField("user", identity);
  }

  setCursor(cursor: Point | null) {
    this.awareness.setLocalStateField(
      "cursor",
      cursor ? { x: Math.round(cursor.x), y: Math.round(cursor.y) } : null,
    );
  }

  setSelection(ids: readonly string[]) {
    const current = this.awareness.getLocalState()?.selection;
    if (Array.isArray(current) && sameIds(current, ids)) return;
    this.awareness.setLocalStateField("selection", [...ids]);
  }

  setEditing(id: string | null) {
    if (this.awareness.getLocalState()?.editing === id) return;
    this.awareness.setLocalStateField("editing", id);
  }

  /** Everyone else in the room, ordered so all clients list them the same way. */
  getPeers(): readonly Peer[] {
    return this.peersHidden ? NO_PEERS : this.peers;
  }

  /**
   * While offline, what we last heard from others is stale, so show nobody.
   * Their state is kept and shows again the moment we are back online.
   */
  setPeersHidden(hidden: boolean) {
    if (this.peersHidden === hidden) return;
    this.peersHidden = hidden;
    for (const listener of this.listeners) listener();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private onChange = () => {
    const peers: Peer[] = [];
    this.awareness.getStates().forEach((state, clientId) => {
      if (clientId === this.awareness.clientID) return;
      const peer = readPeer(clientId, state);
      if (peer) peers.push(peer);
    });
    peers.sort((a, b) => a.clientId - b.clientId);
    this.peers = peers;
    if (this.resolveClash()) return; // the rename triggers another change event
    for (const listener of this.listeners) listener();
  };

  /**
   * Two tabs with the same random identity (a duplicated tab) would look like one
   * person. The tab that joined later picks a new one (client ids break a tie),
   * so the original tab keeps its name. Returns true when it renamed.
   */
  private resolveClash(): boolean {
    if (this.chosen) return false;
    const mine = this.identity;
    const clash = this.peers.some(
      (p) =>
        sameIdentity(p, mine) &&
        (p.joined < this.joinedAt || (p.joined === this.joinedAt && p.clientId < this.awareness.clientID)),
    );
    if (!clash) return false;
    let next = randomIdentity();
    for (let i = 0; i < 10 && this.peers.some((p) => sameIdentity(p, next)); i++) next = randomIdentity();
    this.onRename(next);
    this.awareness.setLocalStateField("user", next);
    return true;
  }
}

/** Remote state is untrusted input from other browsers, so every field is checked. */
export function readPeer(clientId: number, state: Record<string, unknown>): Peer | null {
  if (!isIdentity(state.user)) return null;
  const c = state.cursor as { x?: unknown; y?: unknown } | null | undefined;
  const cursor =
    c && typeof c.x === "number" && typeof c.y === "number" && Number.isFinite(c.x) && Number.isFinite(c.y)
      ? { x: c.x, y: c.y }
      : null;
  const selection = Array.isArray(state.selection)
    ? state.selection.filter((id): id is string => typeof id === "string").slice(0, 500)
    : [];
  const editing = typeof state.editing === "string" ? state.editing : null;
  const joined = typeof state.joined === "number" && Number.isFinite(state.joined) ? state.joined : 0;
  return { clientId, name: state.user.name, color: state.user.color, cursor, selection, editing, joined };
}

function sameIds(a: readonly unknown[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
