import { routePartykitRequest, type Connection } from "partyserver";
import { YServer } from "y-partyserver";
import * as Y from "yjs";
import { SnapshotStore } from "./storage";

/**
 * One instance per board, addressed as /parties/board/:boardId.
 * YServer handles the Yjs sync and awareness protocols; this class stores the
 * document so a board survives the last person leaving and server restarts.
 * Awareness (cursors, names) is never stored.
 */
export class Board extends YServer {
  // Save one second after edits stop, and at least every five seconds while
  // people keep editing.
  static callbackOptions = { debounceWait: 1000, debounceMaxWait: 5000 };

  private store: SnapshotStore | null = null;

  private snapshots(): SnapshotStore {
    this.store ??= new SnapshotStore(this.ctx.storage);
    return this.store;
  }

  async onLoad(): Promise<void> {
    const update = this.snapshots().load();
    // Applied before YServer starts listening for updates, so loading never
    // triggers a save or a broadcast.
    if (update) Y.applyUpdate(this.document, update);
  }

  async onSave(): Promise<void> {
    this.snapshots().save(Y.encodeStateAsUpdate(this.document));
  }

  onClose(connection: Connection, code: number, reason: string, wasClean: boolean): void {
    super.onClose(connection, code, reason, wasClean);
    // Finish the close handshake. Without this reply the browser's socket
    // hangs in "closing" and never reconnects, so a client that drops its
    // connection to resync (after being offline) would be stuck.
    try {
      connection.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // Already closed.
    }
    // Don't wait for the debounce when someone leaves: the room may be
    // evicted from memory soon after the last person goes.
    this.onSave().catch((error) => console.error("failed to persist on close:", error));
  }
}

type Env = {
  Board: DurableObjectNamespace<Board>;
  ASSETS: Fetcher;
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return (
      (await routePartykitRequest(request, env)) ??
      env.ASSETS.fetch(request)
    );
  },
} satisfies ExportedHandler<Env>;
