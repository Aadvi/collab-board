import { routePartykitRequest } from "partyserver";
import { YServer } from "y-partyserver";

/**
 * One instance per board, addressed as /parties/board/:boardId.
 * YServer handles the Yjs sync and awareness protocols.
 * Slice 1 keeps the document in memory; slice 5 adds persistence (onLoad/onSave).
 */
export class Board extends YServer {}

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
