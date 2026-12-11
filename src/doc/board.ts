import * as Y from "yjs";
import YProvider from "y-partyserver/provider";
import { loadIdentity, saveTabIdentity } from "../presence/identity";
import { Presence } from "../presence/presence";
import { BoardModel } from "./model";

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

/** A board model connected to its room on the sync server, plus who else is there. */
export type Board = {
  id: string;
  model: BoardModel;
  provider: YProvider;
  presence: Presence;
  destroy(): void;
};

export function connectBoard(boardId: string): Board {
  const doc = new Y.Doc();
  const model = new BoardModel(doc);
  // Same origin in production; Vite proxies /parties to `wrangler dev` locally.
  const provider = new YProvider(window.location.host, boardId, doc, { party: "board" });
  // Awareness travels over the same socket as the document but is never stored.
  const { identity, chosen } = loadIdentity();
  const presence = new Presence(provider.awareness, identity, chosen, saveTabIdentity);

  const onSync = (synced: boolean) => {
    if (synced) model.seedIfEmpty();
  };
  provider.on("sync", onSync);

  return {
    id: boardId,
    model,
    provider,
    presence,
    destroy() {
      provider.off("sync", onSync);
      presence.destroy();
      provider.destroy();
      model.destroy();
      doc.destroy();
    },
  };
}
