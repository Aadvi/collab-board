/**
 * Limits that keep one public board from being abused or growing without bound.
 * A full 10,000-shape board is about 2–3 MB as a Yjs update, so a reconnecting
 * client may legitimately send that much in one message.
 */
import type * as Y from "yjs";
import { MAX_SHAPES } from "../src/doc/types";

export const LIMITS = {
  /** Shapes per board. The app stops at this; the server trims anything past it. */
  maxShapes: MAX_SHAPES,
  /** Largest single WebSocket message accepted. */
  maxMessageBytes: 6 * 1024 * 1024,
  /** Sustained messages per second per connection (a drag plus a cursor is about 90). */
  messagesPerSecond: 150,
  messageBurst: 300,
  /** Sustained bytes per second per connection, with room for one full sync. */
  bytesPerSecond: 1024 * 1024,
  byteBurst: 8 * 1024 * 1024,
  /** Boards nobody opens for this long are deleted. */
  idleExpiryMs: 30 * 24 * 60 * 60 * 1000,
  /** The demo board goes back to its starting content this long after everyone leaves. */
  demoResetMs: 60 * 60 * 1000,
} as const;

/** WebSocket close codes the server uses (4000–4999 are free for applications). */
export const CLOSE = {
  tooLarge: 1009,
  tooFast: 4429,
} as const;

/**
 * A token bucket: holds up to `burst` tokens, refills at `perSecond`, and each
 * use takes some. Allows short bursts but caps the average rate.
 */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly perSecond: number,
    private readonly burst: number,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = burst;
    this.last = now();
  }

  /** Takes `amount` tokens if there are enough; returns false (and takes none) otherwise. */
  take(amount = 1): boolean {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.last) / 1000) * this.perSecond);
    this.last = t;
    if (amount > this.tokens) return false;
    this.tokens -= amount;
    return true;
  }
}

/** Message and byte budgets for one connection. */
export class ConnectionBudget {
  private readonly messages: TokenBucket;
  private readonly bytes: TokenBucket;

  constructor(now: () => number = Date.now) {
    this.messages = new TokenBucket(LIMITS.messagesPerSecond, LIMITS.messageBurst, now);
    this.bytes = new TokenBucket(LIMITS.bytesPerSecond, LIMITS.byteBurst, now);
  }

  /** Whether a message of this size is allowed right now. */
  allow(size: number): boolean {
    return this.messages.take(1) && this.bytes.take(size);
  }
}

/**
 * Which keys to remove so the board is back at the limit: the newest of the
 * shapes that were just added, so earlier work is never what gets trimmed.
 */
export function shapesOverLimit(total: number, justAdded: readonly string[], max: number = LIMITS.maxShapes): string[] {
  const excess = total - max;
  if (excess <= 0) return [];
  return justAdded.slice(Math.max(0, justAdded.length - excess));
}

/**
 * Keeps a board at or under `max` shapes. When a change from anyone but the
 * server takes it over, the newest shapes from that change are deleted again.
 * The delete is an ordinary Yjs change, so every copy of the board agrees.
 * Returns a function that stops watching.
 */
export function enforceShapeLimit(doc: Y.Doc, serverOrigin: unknown, max: number = LIMITS.maxShapes): () => void {
  const objects = doc.getMap<Y.Map<unknown>>("objects");
  const observer = (event: Y.YMapEvent<Y.Map<unknown>>, transaction: Y.Transaction) => {
    if (transaction.origin === serverOrigin || objects.size <= max) return;
    const added = [...event.changes.keys].filter(([, change]) => change.action === "add").map(([key]) => key);
    const remove = shapesOverLimit(objects.size, added, max);
    if (remove.length === 0) return;
    // A document can't be changed inside its own observer; do it right after.
    queueMicrotask(() => {
      doc.transact(() => {
        for (const id of remove) objects.delete(id);
      }, serverOrigin);
    });
  };
  objects.observe(observer);
  return () => objects.unobserve(observer);
}
