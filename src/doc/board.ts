import * as Y from "yjs";
import YProvider from "y-partyserver/provider";
import { BoardModel } from "./model";

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

/** A board model connected to its room on the sync server. */
export type Board = {
  id: string;
  model: BoardModel;
  provider: YProvider;
  destroy(): void;
};

export function connectBoard(boardId: string): Board {
  const doc = new Y.Doc();
  const model = new BoardModel(doc);
  // Same origin in production; Vite proxies /parties to `wrangler dev` locally.
  const provider = new YProvider(window.location.host, boardId, doc, { party: "board" });

  const onSync = (synced: boolean) => {
    if (synced) model.seedIfEmpty();
  };
  provider.on("sync", onSync);

  return {
    id: boardId,
    model,
    provider,
    destroy() {
      provider.off("sync", onSync);
      provider.destroy();
      model.destroy();
      doc.destroy();
    },
  };
}
