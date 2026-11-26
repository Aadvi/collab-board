# Collab Board

A real-time collaborative whiteboard: draw shapes and sticky notes with others, see live cursors, keep working offline, and merge edits without data loss.

> 🚧 In development. Current stage: **Phase 1, slice 1 — sync skeleton.** Two rectangles that sync live between browser tabs.

## Highlights (planned)

- **CRDT sync with Yjs** — offline-first editing with conflict-free merge and per-user undo.
- **Custom Canvas 2D renderer** — R-tree viewport culling and layered repaints, targeting 60 fps with 5,000 objects.
- **Live presence** — cursors, selections and a presence list over a WebSocket room per board.
- **Tested convergence** — property-based tests (fast-check) and multi-client Playwright tests.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (one per user)"]
    Input["Input + FSM"] --> Doc["Yjs document"]
    Input --> Aw["Awareness"]
    IDB["y-indexeddb"] <--> Doc
    Doc --> Index["Spatial index (rbush)"] --> Render["Canvas render loop"]
  end
  subgraph Server["Cloudflare Worker + Durable Object"]
    Room["Yjs room per board"] --> Storage["Snapshot storage"]
  end
  Doc <--> Room
  Aw <--> Room
```

One Cloudflare Worker serves the built client and routes `/parties/board/:id` to a Durable Object running [PartyServer](https://github.com/cloudflare/partykit/tree/main/packages/partyserver)'s Yjs server. Full design: [docs/PRD.md](docs/PRD.md).

## Tech stack

React · TypeScript · Vite · Canvas 2D · Yjs · PartyServer · Cloudflare Workers and Durable Objects

## Run locally

Requires Node.js 20 or newer.

```bash
npm install
```

Then, in two terminals:

```bash
npm run dev:server   # sync server on http://localhost:8787
npm run dev          # client on http://localhost:5173
```

Open http://localhost:5173. You'll be redirected to a new board at `/b/<id>`. Open the same URL in a second tab and drag a shape.

## Deploy

Deploys the client and the sync server together to your Cloudflare account (the free plan is enough):

```bash
npx wrangler login
npm run deploy
```

Wrangler prints your URL, for example `https://collab-board.<your-subdomain>.workers.dev`.

## Project structure

```text
server/index.ts           Worker entry and the Board Durable Object (Yjs room)
src/app/                  React shell: App, top bar, canvas mount
src/doc/board.ts          Yjs document, provider, read/write helpers
src/engine/controller.ts  Canvas render loop, pointer input, drag
src/engine/math/          Pure geometry (hit-testing)
docs/PRD.md               Product requirements and architecture
```

## Roadmap

- [ ] Phase 1: Foundation — sync skeleton *(in progress)*, canvas core
- [ ] Phase 2: Product — tools, presence, persistence and offline
- [ ] Phase 3: Proof and polish — performance benchmark, accessibility, tests, demo

## Known limitations (slice 1)

- Boards live in server memory only; a board resets once everyone leaves. Persistence arrives in slice 5.
- Pointer only; keyboard support arrives with the accessibility pass.
