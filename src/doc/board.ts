import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import YProvider from "y-partyserver/provider";
import { loadIdentity, saveTabIdentity } from "../presence/identity";
import { Presence } from "../presence/presence";
import { changedShapeIds, ConnectionTracker } from "./connection";
import { BoardModel, LOCAL_ORIGIN } from "./model";

export type { ConnectionStatus } from "./connection";

/** A board model connected to its room on the sync server, plus who else is there. */
export type Board = {
  id: string;
  model: BoardModel;
  provider: YProvider;
  presence: Presence;
  connection: ConnectionTracker;
  destroy(): void;
};

/** IndexedDB database name for a board's local copy. */
export function localDatabaseName(boardId: string): string {
  return `collab-board:${boardId}`;
}

export function connectBoard(boardId: string): Board {
  const doc = new Y.Doc();
  const model = new BoardModel(doc);

  // Local copy first: a board you have opened before shows up straight away,
  // works with no network, and edits made offline are kept across reloads.
  const local = new IndexeddbPersistence(localDatabaseName(boardId), doc);

  // Same origin in production; Vite proxies /parties to `wrangler dev` locally.
  const provider = new YProvider(window.location.host, boardId, doc, { party: "board" });
  // Awareness travels over the same socket as the document but is never stored.
  const { identity, chosen } = loadIdentity();
  const presence = new Presence(provider.awareness, identity, chosen, saveTabIdentity);

  const connection = new ConnectionTracker(
    provider,
    doc,
    (transaction) =>
      changedShapeIds(transaction, model.objects, (origin) => origin === LOCAL_ORIGIN || origin === model.undoManager),
    navigator,
    window,
  );

  // Don't show other people's (stale) cursors and avatars while offline.
  const hidePeersWhenOffline = () => presence.setPeersHidden(connection.getSnapshot().status === "offline");
  const stopHidingPeers = connection.subscribe(hidePeersWhenOffline);
  hidePeersWhenOffline();

  // Coming back online, the old socket can look open while everything sent
  // during the outage was silently dropped (Chrome does this). Start a fresh
  // connection, which runs the sync handshake again and exchanges what each
  // side missed, in both directions.
  const resyncWhenOnline = () => provider.ws?.close();
  window.addEventListener("online", resyncWhenOnline);

  // Seed starter shapes only once both copies are loaded, so a board whose
  // starter shapes were deleted (and only the local copy knows it yet) doesn't
  // get them back.
  let localLoaded = false;
  let destroyed = false;
  const maybeSeed = () => {
    if (!destroyed && localLoaded && provider.synced) model.seedIfEmpty();
  };
  local.whenSynced.then(() => {
    localLoaded = true;
    maybeSeed();
  });
  provider.on("sync", maybeSeed);

  return {
    id: boardId,
    model,
    provider,
    presence,
    connection,
    destroy() {
      destroyed = true;
      provider.off("sync", maybeSeed);
      window.removeEventListener("online", resyncWhenOnline);
      stopHidingPeers();
      connection.destroy();
      presence.destroy();
      provider.destroy();
      void local.destroy();
      model.destroy();
      doc.destroy();
    },
  };
}
