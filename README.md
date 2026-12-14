# Collab Board

[![CI](https://github.com/Aadvi/collab-board/actions/workflows/ci.yml/badge.svg)](https://github.com/Aadvi/collab-board/actions/workflows/ci.yml)

A real-time collaborative whiteboard: draw shapes and sticky notes with others, see live cursors, keep working offline, and merge edits without data loss.

> 🚧 In development. Current stage: **Phase 3, slice 6 — CI and browser tests.** Every push runs the typecheck, unit and property tests, and Playwright tests where several browsers edit one board, go offline and survive server restarts. Builds on saving and offline editing, live presence, drawing tools and per-user undo.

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

To try offline editing, stop `npm run dev:server` (or switch a tab to offline in DevTools), keep drawing, then bring it back: the status pill shows how many shapes are waiting, and they merge on reconnect.

Run the tests:

```bash
npm test          # unit and property tests (Vitest, fast-check)
npm run e2e       # browser tests (Playwright): builds, then starts its own local servers
```

Before the first `npm run e2e`, install the test browser once with `npx playwright install chromium`. The browser tests use ports 8790 and 8792, so they can run while `npm run dev:server` is on 8787.

### Controls

| Action | Input |
| --- | --- |
| Tools: select, rectangle, ellipse, line, arrow, sticky note, text | V, R, O, L, A, S, T |
| Draw a shape | Drag with a tool, or click for a default size (Shift: square / 45°) |
| Edit a sticky note or text | Double-click or Enter; Esc to finish |
| Add text anywhere | Double-click empty canvas, or the T tool |
| Resize | Drag a handle (Shift on a corner keeps the aspect ratio) |
| Select, add to selection | Click, Shift+click, or drag a box on empty canvas |
| Duplicate, delete, select all | Ctrl/⌘+D, Delete, Ctrl/⌘+A |
| All shortcuts | ? |
| Change your name and color | Click your name at the top right |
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
server/index.ts           Worker entry and the Board Durable Object (Yjs room, saves the board)
server/storage.ts         Board snapshot in Durable Object SQLite storage, split into chunks (tested)
src/app/                  React shell: App, top bar, tool palette, toolbar, shortcut sheet
src/doc/types.ts          Object types and shape defaults
src/doc/model.ts          Shared document: create, move, resize, text, delete, duplicate, z-order, per-user undo (tested)
src/doc/board.ts          Connects a model to its room on the sync server and its local copy in IndexedDB
src/doc/connection.ts     Connection status and the count of shapes not synced yet (tested)
src/doc/offline.test.ts   Property tests: offline edits from several people always merge, nothing lost
src/engine/fsm.ts         Pure gesture state machine: select, drag, pan, draw, resize, box select (tested)
src/engine/controller.ts  Canvas render loop, tools, input, camera; outside React
src/engine/painters.ts    One painter per shape type, text wrapping
src/engine/textEditor.ts  Textarea overlay for editing sticky notes and text
src/engine/math/          Pure geometry: viewport, hit-testing, handles, resize (tested)
src/presence/             Cursors, selections and names over Yjs awareness; throttling and smoothing (tested)
e2e/                      Playwright browser tests: sync, presence, offline, saving across restarts
.github/workflows/ci.yml  CI: typecheck, unit tests and build, then the browser tests
docs/PRD.md               Product requirements and architecture
```

## Roadmap

- [x] Phase 1: Foundation — sync skeleton, canvas core
- [x] Phase 2: Product — tools, presence, persistence and offline
- [ ] Phase 3: Proof and polish — CI and browser tests *(in review)*, performance benchmark, export, accessibility, deploy, demo

## Known limitations (so far)

- Opening the app with no network at all needs it cached first; there's no service worker yet. A board you already have open, or a reload while only the sync server is down, works offline.
- Sticky-note text is last-write-wins when two people edit the same note at once (collaborative text is a stretch goal).
- Resize handles appear for a single selection only; a multi-selection can be moved but not resized.
- No rotation, by design (see the PRD's scope).
- Canvas objects aren't reachable by keyboard yet; that arrives with the accessibility pass.
