import { routePartykitRequest, type Connection, type WSMessage } from "partyserver";
import { YServer } from "y-partyserver";
import * as Y from "yjs";
import { DEMO_BOARD_ID, resetToDemo } from "./demo";
import { CLOSE, ConnectionBudget, enforceShapeLimit, LIMITS } from "./limits";
import { SnapshotStore } from "./storage";

/** Origin for changes the server makes itself (trimming, demo reset, expiry). */
const SERVER_ORIGIN = "server";

/**
 * One instance per board, addressed as /parties/board/:boardId.
 * YServer handles the Yjs sync and awareness protocols; this class stores the
 * document so a board survives the last person leaving and server restarts,
 * and enforces the limits that make a public link safe to share.
 * Awareness (cursors, names) is never stored.
 */
export class Board extends YServer {
  // Save one second after edits stop, and at least every five seconds while
  // people keep editing.
  static callbackOptions = { debounceWait: 1000, debounceMaxWait: 5000 };

  private store: SnapshotStore | null = null;
  private readonly budgets = new Map<string, ConnectionBudget>();

  private snapshots(): SnapshotStore {
    this.store ??= new SnapshotStore(this.ctx.storage);
    return this.store;
  }

  private get isDemo(): boolean {
    return this.name === DEMO_BOARD_ID;
  }

  /** Timings can be shortened with `wrangler dev --var`, for the browser tests. */
  private setting(name: "IDLE_EXPIRY_MS" | "DEMO_RESET_MS", fallback: number): number {
    const value = Number((this.env as Env)[name]);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  }

  async onLoad(): Promise<void> {
    const update = this.snapshots().load();
    // Applied before YServer starts listening for updates, so loading never
    // triggers a save or a broadcast.
    if (update) Y.applyUpdate(this.document, update);
    else if (this.isDemo) resetToDemo(this.document, SERVER_ORIGIN);
    // Past the shape limit, the newest shapes from the change that went over are
    // deleted again. (The app stops people first; this is the backstop.)
    enforceShapeLimit(this.document, SERVER_ORIGIN);
  }

  async onSave(): Promise<void> {
    this.snapshots().save(Y.encodeStateAsUpdate(this.document));
    await this.scheduleCleanup();
  }

  onMessage(connection: Connection, message: WSMessage): void {
    const size = typeof message === "string" ? message.length : message.byteLength;
    if (size > LIMITS.maxMessageBytes) {
      connection.close(CLOSE.tooLarge, "Message too large");
      return;
    }
    let budget = this.budgets.get(connection.id);
    if (!budget) {
      budget = new ConnectionBudget();
      this.budgets.set(connection.id, budget);
    }
    if (!budget.allow(size)) {
      // Dropping one Yjs message would leave this client out of step, so close
      // instead: it reconnects and resyncs, slowed down by the budget.
      connection.close(CLOSE.tooFast, "Too many updates");
      return;
    }
    super.onMessage(connection, message);
  }

  onClose(connection: Connection, code: number, reason: string, wasClean: boolean): void {
    super.onClose(connection, code, reason, wasClean);
    this.budgets.delete(connection.id);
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

  /**
   * Boards are deleted after 30 days without activity; the demo board resets an
   * hour after the last change or the last person leaving. One alarm does both:
   * every save or departure pushes it back.
   */
  private async scheduleCleanup() {
    const delay = this.isDemo ? this.setting("DEMO_RESET_MS", LIMITS.demoResetMs) : this.setting("IDLE_EXPIRY_MS", LIMITS.idleExpiryMs);
    await this.ctx.storage.setAlarm(Date.now() + delay);
  }

  async onAlarm(): Promise<void> {
    // Someone is here: not idle after all.
    if ([...this.getConnections()].length > 0) {
      await this.scheduleCleanup();
      return;
    }
    if (this.isDemo) {
      resetToDemo(this.document, SERVER_ORIGIN);
      await this.onSave();
      return;
    }
    // Expire: empty the live document (as deletes, so copies merge as deleted)
    // and remove everything stored.
    const objects = this.document.getMap<Y.Map<unknown>>("objects");
    this.document.transact(() => {
      for (const id of [...objects.keys()]) objects.delete(id);
    }, SERVER_ORIGIN);
    await this.ctx.storage.deleteAll();
    this.store = null; // its table went with everything else; recreate on the next save
  }
}

type Env = {
  Board: DurableObjectNamespace<Board>;
  ASSETS: Fetcher;
  /** Optional overrides, in milliseconds, used by the browser tests. */
  IDLE_EXPIRY_MS?: string;
  DEMO_RESET_MS?: string;
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return (
      (await routePartykitRequest(request, env)) ??
      env.ASSETS.fetch(request)
    );
  },
} satisfies ExportedHandler<Env>;
