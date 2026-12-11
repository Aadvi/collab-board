# Collab Board

A real-time collaborative whiteboard: draw shapes and sticky notes with others, see live cursors, keep working offline, and merge edits without data loss.

> 🚧 In development. Current stage: **Phase 1, slice 2 — canvas core.** Pan, zoom, selection, per-user undo and z-order, synced live between browser tabs.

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

Requires Node.js 22 or newer (run `nvm use`).

```bash
npm install
```

Then, in two terminals:

```bash
npm run dev:server   # sync server on http://localhost:8787
npm run dev          # client on http://localhost:5173
```

Open http://localhost:5173. You'll be redirected to a new board at `/b/<id>`. Open the same URL in a second tab and drag a shape.

Run the tests:

```bash
npm test
```

### Controls

| Action | Input |
| --- | --- |
| Select, add to selection | Click, Shift+click |
| Move | Drag a shape (moves the whole selection) |
| Pan | Scroll, Space+drag, or middle-button drag |
| Zoom | Pinch, Ctrl/⌘+scroll, Ctrl/⌘ + `+` / `-`, Ctrl/⌘+0 for 100% |
| Fit to content | Shift+1 |
| Undo, redo (your own edits only) | Ctrl/⌘+Z, Ctrl/⌘+Shift+Z |
| Bring to front, send to back | `]`, `[` |
| Clear selection, cancel a drag | Esc |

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
src/app/                  React shell: App, top bar, toolbar, canvas mount
src/doc/model.ts          Shared document: reads, moves, z-order, per-user undo (tested)
src/doc/board.ts          Connects a model to its room on the sync server
src/engine/fsm.ts         Pure gesture state machine: select, drag, pan (tested)
src/engine/controller.ts  Canvas render loop, input, camera; outside React
src/engine/math/          Pure geometry and viewport transforms (tested)
docs/PRD.md               Product requirements and architecture
```

## Roadmap

- [ ] Phase 1: Foundation — sync skeleton ✓, canvas core *(in review)*
- [ ] Phase 2: Product — tools, presence, persistence and offline
- [ ] Phase 3: Proof and polish — performance benchmark, accessibility, tests, demo

## Known limitations (so far)

- Boards live in server memory only; a board resets once everyone leaves. Persistence arrives in slice 5.
- Shapes can't be created, resized or deleted yet; tools arrive in slice 3.
- Canvas objects aren't reachable by keyboard yet; that arrives with the accessibility pass.
