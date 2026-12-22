# Collab Board

[![CI](https://github.com/Aadvi/collab-board/actions/workflows/ci.yml/badge.svg)](https://github.com/Aadvi/collab-board/actions/workflows/ci.yml)

A real-time collaborative whiteboard: draw shapes and sticky notes with others, see live cursors, keep working offline, and merge edits without data loss.

**Try it live:** [collab-board.avs-rasra99.workers.dev](https://collab-board.avs-rasra99.workers.dev) opens a new board; share its link to draw together. Or open the [demo board](https://collab-board.avs-rasra99.workers.dev/b/demo-board) in two browsers.

> Current stage: **Phase 3, slice 10 — deployed and measured.** Running on Cloudflare, with live numbers below. The demo video and final write-up come next.

## Highlights

- **CRDT sync with Yjs** — offline-first editing with conflict-free merge and per-user undo.
- **Custom Canvas 2D renderer** — R-tree culling and three repaint layers: 60 fps panning, dragging and live cursors with 5,000 shapes (see [Performance](#performance)).
- **Live presence** — cursors, selections and a presence list over a WebSocket room per board: edits reach other people in about 60 ms (see [Live measurements](#live-measurements)).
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

Open http://localhost:5173. You'll be redirected to a new board at `/b/<id>`. Open the same URL in a second tab and drag a shape. For a board with example content, open http://localhost:5173/b/demo-board.

To try offline editing, stop `npm run dev:server` (or switch a tab to offline in DevTools), keep drawing, then bring it back: the status pill shows how many shapes are waiting, and they merge on reconnect.

Run the tests:

```bash
npm test          # unit and property tests (Vitest, fast-check)
npm run e2e       # browser tests (Playwright): builds, then starts its own local servers
npm run bench     # rendering benchmark at 1k, 5k and 10k shapes, printed as a table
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
| Export as PNG (board or selection, 1×–3×) | Ctrl/⌘+Shift+E, or the download button |
| Move between shapes (board focused) | Tab, Shift+Tab |
| Move the selected shape | Arrow keys (Shift: 10 px) |
| Add a shape without the mouse | Pick a tool, then Enter |
| Clear selection, cancel a drag | Esc |

## Accessibility

- **Keyboard:** Tab into the board, then Tab and Shift+Tab move through shapes in reading order (top to bottom, left to right), panning them into view. Arrow keys move the selection, Enter edits text, Delete removes, Esc clears. A tool plus Enter adds a shape in the middle of the view. Tab past the last shape leaves the board, so focus is never trapped.
- **Screen readers:** the canvas is labelled with how to use it, and a live region reads out what happens: "Sticky note: "Plan". 2 of 14.", "Rectangle added", "3 shapes deleted", "Undone", "Grace joined". Moving through shapes with Tab, with each one read out, works on boards with thousands of shapes, where a separate hidden list of every shape would not.
- **Visible focus** on the board and every control. Initials and name tags pick white or dark text for at least 4.5:1 contrast on every presence colour.
- **Reduced motion:** with the system setting on, other people's cursors jump instead of gliding.
- **Checked automatically:** axe (WCAG 2.2 AA) runs over the board and its dialogs in the browser tests, alongside a keyboard-only test that adds, finds, moves, edits and deletes shapes.

## Limits and cleanup

A board is a public link, so the server protects itself and other people on it:

| Limit | Value | What happens |
| --- | --- | --- |
| Shapes per board | 10,000 | The app says the board is full. If a client goes past it anyway, the server deletes the newest shapes from that change, as an ordinary Yjs delete that every copy agrees on. |
| Message size | 6 MB | The connection is closed (a full 10,000-shape board is about 2.3 MB, so a reconnecting client always fits). |
| Update rate | 150 messages/s and 1 MB/s per connection, with bursts | The connection is closed; the client reconnects and resyncs. Normal dragging with a live cursor is about 90 messages/s. |
| Idle boards | 30 days | A Durable Object alarm, pushed back by every save or visit, deletes the board. |
| Demo board (`/b/demo-board`) | 1 hour after everyone leaves | It goes back to its example content. The reset is a set of deletes and inserts, so copies kept in people's browsers can't bring old edits back. |

## Performance

Measured with the benchmark page (`/bench.html?n=5000`): a local board of 5,000 shapes (rectangles, ellipses, sticky notes with text, lines, arrows) and 10 simulated people moving their cursors, running scripted gestures for 3 seconds each. *Work* is the main-thread time a frame spends writing to the document and repainting.

| 5,000 shapes | fps before | fps after | work per frame before (median) | after |
| --- | ---: | ---: | ---: | ---: |
| Idle, 10 cursors moving | 58.7 | **60** | 4.4 ms | **0.3 ms** |
| Hover across the board | 58.7 | **60** | 3.9 ms | **0.3 ms** |
| Pan at 100% | 57 | **59.3** | 4.2 ms | **1.4 ms** |
| Zoom in and out | 21 | **50.7** | 7.4 ms | **3.2 ms** |
| Drag one shape | 54.7 | **59.7** | 5.5 ms | **0.4 ms** |
| Drag 49 shapes | 53 | **59.7** | 6.2 ms | **0.8 ms** |
| All 5,000 in view, pan | 11.9 | **50.4** | 20.4 ms | **4.3 ms** |

At 10,000 shapes with everything in view, panning went from 5.6 to 33.6 fps (143.4 → 6.6 ms of work per frame).

What changed:

- **Scene index with an R-tree** (`src/engine/scene.ts`). Each frame used to read every shape out of Yjs and sort it. Now shapes are cached as plain objects, updated only when a change touches them, and indexed with [`rbush`](https://github.com/mourner/rbush), so drawing what's on screen and finding what's under the pointer only look at nearby shapes.
- **Three canvas layers.** The base layer (grid and shapes), an active layer (what you're dragging, resizing or drawing), and an overlay (hover, selections, handles, other people's cursors). Each repaints only when its own content changes, so a moving cursor no longer redraws 5,000 shapes, and a drag repaints only the shapes being dragged.
- **Less detail when zoomed out.** Below 40% zoom, shapes are a few pixels across, so outlines, shadows and text are skipped and shapes are batched into one path per run of the same colour, keeping their stacking order.
- **Smaller wins:** blurred note shadows only when zoomed in, cached text wrapping, and the dot grid drawn as one path.

These numbers come from headless Chromium in a cloud container, which draws on the CPU; a laptop browser is faster. Reproduce them with `npm run bench` (results go to `bench/`), or open `/bench.html` in your browser and press Run.

## Live measurements

Measured on the deployed app with `npm run measure -- <url>` (`scripts/measure-live.mjs`), which drives real browsers from a laptop in India against the Cloudflare deployment. Each board's Durable Object runs near the first person who opens it.

| Measure | Result | Target |
| --- | ---: | ---: |
| Edit latency: a move by one person showing on another's screen (median) | **62 ms** | < 100 ms |
| Edit latency (95th percentile) | 113 ms | |
| First paint, fresh browser (median) | 460 ms | |
| Page open to "Connected" (median) | 1.2 s | |
| Downloaded on first visit (compressed; 401 KB uncompressed) | **128 KB** | < 250 KB |
| An offline edit reaching others after reconnecting (median) | **62 ms** | < 2 s |
| Frame rate while 9 other people move their cursors | **60 fps** | 60 fps |

Edit latency is the full trip: the change leaves one browser, passes through the board's Durable Object, and is drawn on the other screen. The 9 other people are lightweight clients on the real network, so the frame rate measures the app rather than the test computer. Raw results are in `bench/live-results.json`.

## Deploy

Deploys the client and the sync server together to your Cloudflare account (the free plan is enough):

```bash
npx wrangler login
npm run deploy
```

Wrangler prints your URL, for example `https://collab-board.<your-subdomain>.workers.dev`. On a new account, a fresh `workers.dev` subdomain can take a few minutes to get its HTTPS certificate.

Measure a deployment:

```bash
npm run measure -- https://collab-board.<your-subdomain>.workers.dev
```

## Project structure

```text
server/index.ts           Worker entry and the Board Durable Object (Yjs room, saves the board)
server/storage.ts         Board snapshot in Durable Object SQLite storage, split into chunks (tested)
server/limits.ts          Message size, rate budgets and the shape limit (tested)
server/demo.ts            The demo board's example content and reset
src/app/                  React shell: App, top bar, tool palette, toolbar, shortcut sheet, export dialog, screen-reader announcer
src/doc/types.ts          Object types and shape defaults
src/doc/model.ts          Shared document: create, move, resize, text, delete, duplicate, z-order, per-user undo (tested)
src/doc/board.ts          Connects a model to its room on the sync server and its local copy in IndexedDB
src/doc/connection.ts     Connection status and the count of shapes not synced yet (tested)
src/doc/offline.test.ts   Property tests: offline edits from several people always merge, nothing lost
src/engine/fsm.ts         Pure gesture state machine: select, drag, pan, draw, resize, box select (tested)
src/engine/controller.ts  Canvas render loop (three layers), tools, input, camera; outside React
src/engine/scene.ts       Cached shapes with an R-tree, for drawing and hit-testing (tested)
src/engine/export.ts      PNG export: area, size limits, off-screen render (tested)
src/engine/describe.ts    Words for screen readers, keyboard reading order (tested)
src/engine/painters.ts    One painter per shape type, text wrapping
src/engine/textEditor.ts  Textarea overlay for editing sticky notes and text
src/engine/math/          Pure geometry: viewport, hit-testing, handles, resize (tested)
src/presence/             Cursors, selections and names over Yjs awareness; throttling and smoothing (tested)
src/bench/                Benchmark page (/bench.html): generated board, scripted gestures, frame times
scripts/bench.mjs         Runs the benchmark headless and saves results to bench/
scripts/measure-live.mjs  Measures a deployed board: edit latency, load, offline merge, 10 cursors
e2e/                      Playwright browser tests: sync, presence, offline, saving across restarts, accessibility, export, limits
.github/workflows/ci.yml  CI: typecheck, unit tests and build, then the browser tests
docs/PRD.md               Product requirements and architecture
```

## Roadmap

- [x] Phase 1: Foundation — sync skeleton, canvas core
- [x] Phase 2: Product — tools, presence, persistence and offline
- [ ] Phase 3: Proof and polish — CI and browser tests, performance, export and accessibility, hardening, deploy and live measurements *(in review)*, demo video

## Known limitations (so far)

- Opening the app with no network at all needs it cached first; there's no service worker yet. A board you already have open, or a reload while only the sync server is down, works offline.
- Sticky-note text is last-write-wins when two people edit the same note at once (collaborative text is a stretch goal).
- Resize handles appear for a single selection only; a multi-selection can be moved but not resized.
- No rotation, by design (see the PRD's scope).
- No accounts: anyone with a board's link can edit it. Limits keep abuse in check, but there are no owners or permissions.
