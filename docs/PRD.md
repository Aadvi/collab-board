# Collab Board — PRD & Architecture v2

**Status:** Draft v2 · **Type:** Portfolio project (frontend depth)

## Overview

Collab Board is a Miro/Excalidraw-style whiteboard where several people draw shapes and sticky notes, see each other's cursors live, keep working offline, and merge edits without data loss. The product is simple to explain; the engineering underneath (CRDT sync, a custom canvas renderer, per-user undo) is what it exists to demonstrate.

**Why this project:** it shows real-time state, rendering performance and complex interaction handling. A recruiter can try it in 30 seconds: open the link in two tabs and watch the cursors.

**What changed from v1:**

- **PartyServer instead of PartyKit.** The hosted PartyKit platform shut down in October 2026, so the realtime server runs as a Cloudflare Durable Object via PartyServer.
- **Built mostly with AI, in vertical slices.** Code generation is fast; the real cost is integration debugging, verification across clients, and understanding the code well enough to defend it in interviews.
- **Sync-first.** Every feature is built on the shared Yjs document from day one, never retrofitted onto a local-only editor.
- **Smaller MVP.** Rotation, SVG export and the full accessibility shadow list are cut or reduced (see Scope).
- **Spec fixes.** Z-order moves from a Y.Array to a fractional index field; `updatedAt` is removed; the accessible object list covers visible objects only.

## Goals and non-goals

The goals are the claims the README and resume will make, so each one must end up backed by a measured number or a passing test.

**Goals**

1. Real-time multi-user editing with under 100 ms median remote-edit latency in the same region.
2. Conflict-free merging, including after offline edits, with zero lost edits in tests.
3. 60 fps pan, zoom and drag with 5,000 objects on a mid-range laptop.
4. Core flows usable by keyboard alone.
5. A live demo that works on first click, plus a README explaining the tradeoffs.

**Non-goals (v1)**

- User accounts, billing, teams, or permissions beyond a share link.
- Handwriting recognition, AI features, templates.
- Native mobile apps (touch on mobile web is stretch).
- Pixel-perfect parity with Miro or Figma.
- Collaborative typing inside one sticky note (last write on blur wins; Y.Text is stretch).

## Scope

The MVP is everything a recruiter sees in a two-tab demo plus the offline merge; anything that complicates hit-testing or export without showing up in that demo is cut.

| Area | MVP (must ship) | Cut or reduced | Stretch |
| --- | --- | --- | --- |
| Boards | Create board, share URL `/b/:id`, anonymous join with name + color | Board gallery, landing page | Read-only share links |
| Tools | Select, rectangle, ellipse, line/arrow, text, sticky note | Freehand pen (use `perfect-freehand` if kept) | Touch and pen pressure |
| Editing | Move, resize, multi-select (box + shift-click), delete, duplicate, z-order | Rotation | Snapping and alignment guides |
| Collaboration | Live cursors, presence list, live selections, real-time sync | — | Follow mode, comments on objects |
| History | Per-user undo/redo, shortcuts | — | Version history with restore |
| Viewport | Pan (space-drag, trackpad), zoom (pinch, ctrl-scroll), fit to content | — | — |
| Persistence | Survives reload and server restart; local copy in IndexedDB | — | — |
| Offline | Edit offline, auto-merge on reconnect, connection status | — | — |
| Export | PNG at selectable scale | SVG export | SVG export |
| Accessibility | Keyboard toolbar, Tab through visible objects, arrow-nudge, Delete, live announcements | Full shadow list of all objects | — |

Scope freezes once the build starts. Stretch items begin only after Phase 3 is done.

## Functional requirements

**Canvas and rendering**

- Canvas 2D, custom render loop on `requestAnimationFrame`; redraw only when a dirty flag is set by a document, viewport or selection change.
- Viewport culling through an `rbush` R-tree kept in sync with the document.
- Three stacked canvases: static content, active (selected or being dragged), and overlay (cursors, handles, selection box).
- Hit-testing for shapes and thin lines with a screen-space tolerance of a few pixels.
- Transform math (screen to world, zoom around pointer) in a pure module with unit tests.

**Interaction**

- A finite state machine for tools and gestures: idle, hovering, drawing, dragging, resizing, box-selecting, panning, editing text.
- Pointer Events with pointer capture so drags survive leaving the canvas.
- Keyboard shortcut layer with a cheat sheet on `?`.

**Collaboration**

- One Yjs document per board; each object is a nested Y.Map so edits to different fields of the same object both survive.
- Awareness for cursors, selections, name and color; ephemeral, never persisted.
- Cursor updates throttled to about 30 Hz and interpolated on the receiving side.
- Per-user undo via Y.UndoManager tracking only the local origin.

**Persistence and offline**

- `y-indexeddb` on the client; the server stores the document state and compacts it.
- Connection status visible at all times: connected, syncing, offline, reconnecting.

**Text, export, accessibility**

- Text and sticky notes edit through a `textarea` overlay positioned over the canvas, committed to the document on blur.
- PNG export renders the scene to an offscreen canvas at 1x, 2x or 3x.
- Toolbar built from Radix primitives with ARIA labels and visible focus; an `aria-live` region announces creates, deletes and joins; `prefers-reduced-motion` disables cursor easing and zoom animation.

## System architecture

A static React client talks to one PartyServer room (a Cloudflare Durable Object) per board over a WebSocket; the Yjs document in each browser is the single source of truth, and the server only relays and stores it.

```mermaid
flowchart LR
  subgraph Browser["Browser (one per user)"]
    Shell["React shell<br/>toolbar, presence, status"] --> Store["Zustand store<br/>tool, viewport, selection"]
    Input["Input + FSM<br/>pointer, keys, gestures"] --> Aw["Awareness<br/>cursors, selections"]
    Input -->|"transact (local origin)"| Doc["Yjs document<br/>objects map + UndoManager"]
    IDB["y-indexeddb<br/>offline copy"] <--> Doc
    Doc --> Index["Spatial index<br/>rbush, updated by observers"]
    Index --> Render["Render loop<br/>3 layers, dirty flags"]
  end
  subgraph Server["Cloudflare Worker + Durable Object"]
    Room["WebSocket room<br/>relays doc + awareness"] --> Storage["Storage<br/>compacted doc snapshot"]
  end
  Doc <--> Room
  Aw <--> Room
  Room <--> Others["Other users' browsers"]
```

Local input writes to the Yjs document; remote updates arrive through the room and land in the same document, so observers update the spatial index and the render loop the same way for both. Awareness (cursors, selections) travels over the same socket but is never stored.

| Layer | Choice | Notes |
| --- | --- | --- |
| UI shell | React + TypeScript + Vite | Toolbar, panels, dialogs only; canvas runs outside React |
| Rendering | Custom Canvas 2D | Three layers, dirty-flag rendering, `rbush` culling |
| Local UI state | Zustand | Tool, viewport, selection; shared state lives in Yjs |
| Sync | Yjs + awareness | CRDT, offline-first, per-user undo |
| Realtime server | PartyServer on Cloudflare Workers | One Durable Object per board, `y-partyserver` provider |
| Persistence | `y-indexeddb` (client), Durable Object storage (server) | Compacted snapshot on save |
| Styling | Tailwind + Radix primitives | Accessible toolbar and dialogs |
| Libraries | `fractional-indexing`, `nanoid`, `rbush` | Z-order, ids, spatial index |
| Testing | Vitest, fast-check, Playwright, axe | Unit, convergence, multi-client E2E, accessibility |
| Deploy | One Cloudflare Worker serves the client and the rooms | Free plan covers a demo |

## Data model and sync design

The shared document is one top-level `Y.Map<objectId, Y.Map>` named `objects`; every field is its own key, and stacking order is a sortable string on each object rather than a separate array.

```ts
type ObjectId = string;            // nanoid, created on the client

interface BoardObject {
  id: ObjectId;
  type: 'rect' | 'ellipse' | 'line' | 'arrow' | 'text' | 'sticky';
  x: number; y: number; w: number; h: number;
  z: string;                       // fractional index, e.g. "a0V"
  fill: string; stroke: string; strokeWidth: number;
  text?: string;                   // plain string; last write on blur wins
  points?: number[];               // lines/arrows; replaced whole, never co-edited
  createdBy: string;               // awareness clientId of the author
}

// Yjs layout
// doc.getMap('objects')      -> Y.Map<ObjectId, Y.Map<field, value>>
// doc.getMap('meta')         -> { title, createdAt }
// awareness.localState       -> { user: {name, color}, cursor: {x, y}, selection: ObjectId[] }
```

**Why these choices**

- **Fields as separate keys.** If Alex moves a sticky while Sam recolors it, both changes survive. A single JSON blob per object would keep only one.
- **Fractional index for z-order.** Reordering in a Y.Array is delete plus insert, which can duplicate or lose an object when two people reorder at once. A `z` string (via the `fractional-indexing` package) is a single-field write; ties from concurrent inserts are broken by object id at sort time.
- **No `updatedAt`.** Client clocks drift, so nothing should order by them. Yjs already tracks causality.
- **Styles flattened.** `fill`, `stroke` and `strokeWidth` sit at the top level so changing one does not overwrite the others.
- **Transactions with origins.** Every local edit runs inside `doc.transact(fn, LOCAL_ORIGIN)`. The UndoManager tracks only that origin, so undo never reverts another user's edit.
- **Deletes.** Deleting removes the key from `objects`. Undoing a move of an object someone else deleted becomes a no-op, which is covered by a test.

## Client architecture

React owns only the shell; the canvas hot path never goes through React state, so dragging an object or moving a cursor never triggers a React render.

**Module layout**

```text
src/
  app/          React shell: routes, toolbar, presence list, status pill, dialogs
  store/        Zustand: active tool, viewport, selection, UI flags
  doc/          Yjs doc, provider, IndexedDB, UndoManager, typed read/write helpers
  engine/
    math/       pure transforms, hit-testing, bounds (unit tested)
    index/      rbush spatial index, kept in sync from Y.Map observers
    fsm/        tool and gesture state machine
    render/     render loop, three canvas layers, shape painters
    input/      pointer + keyboard adapters feeding the FSM
  presence/     awareness, cursor throttle + interpolation
  export/       PNG via offscreen canvas
  a11y/         visible-object list, live region
```

**Edit path (local):** pointer event → input adapter → FSM → `doc.transact(..., LOCAL_ORIGIN)` → Y.Map observer updates the spatial index and marks layers dirty → next frame repaints only the dirty layers.

**Edit path (remote):** WebSocket update → Yjs applies it → the same observer runs. Local and remote edits share one code path, which is why sync bugs show up early instead of at the end.

**During a drag,** the object is drawn on the active layer from a local preview position, and the document is written at most once per frame. The static layer is not repainted until the drag ends.

**Render loop:** one `requestAnimationFrame` loop checks three dirty flags (static, active, overlay). The static layer queries the R-tree for the viewport rectangle and draws only hits, sorted by `z`. The overlay layer draws remote cursors at interpolated positions, selection handles and the box-select rectangle.

**FSM:** each state handles pointer down/move/up and key events and returns the next state. No boolean flags like `isDragging`; state is a single tagged union, which also lets the shortcut layer and the accessibility path reuse the same transitions.

## Key design decisions

Each decision becomes a short README section, written when it is made, not at the end.

| Decision | Chosen | Alternatives | Why, in one line |
| --- | --- | --- | --- |
| Sync model | CRDT (Yjs) | Operational transform, last-write-wins | Offline edits merge without a central sequencer; LWW loses concurrent field edits |
| Rendering | Custom Canvas 2D | SVG, DOM, Konva/Pixi | SVG and DOM slow down past a few thousand nodes; custom shows culling and layering work |
| React's role | Shell only | Canvas state in React | Re-rendering React per pointer move cannot hold 60 fps at 5,000 objects |
| Undo | Y.UndoManager with tracked origin | Global undo, custom command log | Users expect to undo their own work only; origins give that for free |
| Z-order | Fractional index field | Y.Array of ids | One-field writes merge cleanly; array reorders can duplicate entries |
| Cursor sync | ~30 Hz throttle + interpolation | Send every move | Cuts bandwidth while keeping motion smooth at 10 users |
| Server | PartyServer Durable Object per board | Self-hosted y-websocket, Hocuspocus | One deploy for client and server; persistence and compaction remain yours to explain |
| Document growth | Yjs GC on, server stores merged state | Keep full update log | Log grows unbounded; merged state keeps load time flat |
| Sticky text | Plain string, last write on blur | Y.Text | Simultaneous typing in one note is rare; Y.Text is a clear next step |

## Build plan

Seven vertical slices in three phases, ordered by dependency. Each slice is deployed and checked in two browser tabs before the next starts.

### Phase 1: Foundation

1. **Sync skeleton.** Vite + React + TypeScript, PartyServer room per `/b/:id`, Yjs doc, two draggable rectangles on a canvas. Deploy to Cloudflare.
   - Done when: a rectangle dragged in tab A moves in tab B on the live URL.
2. **Canvas core.** Math module with tests, viewport pan and zoom, render loop with dirty flags, FSM, select and move, Y.UndoManager with local origin, fractional z-index.
   - Done when: pan/zoom feel smooth and undo in tab A never touches tab B's edits.

### Phase 2: Product

3. **Tools and editing.** Rectangle, ellipse, sticky, text overlay, line/arrow, resize handles, box and shift multi-select, delete, duplicate, z-order, shortcuts with `?` sheet.
   - Done when: every MVP tool works in two tabs at once.
4. **Presence.** Awareness cursors with throttle and interpolation, presence list, remote selections drawn in each user's color, name/color picker.
   - Done when: ten tabs show smooth cursors without visible stutter.
5. **Persistence and offline.** `y-indexeddb`, server storage, connection status pill, Playwright test for offline edit then reconnect.
   - Done when: edits made offline in both tabs merge within 2 s of reconnect, and the board survives a server restart.

### Phase 3: Proof and polish

6. **Performance.** `rbush` culling, three-layer canvas, benchmark scene with 5,000 objects, frame-time recording.
   - Done when: measured numbers are in the README.
7. **Finish.** PNG export, keyboard and screen-reader pass, fast-check convergence test in CI, abuse limits, seeded demo board, README with diagram and decisions, 60–90 s demo video.

**Working with AI on each slice**

- Give the AI this doc plus the current slice only; ask for the smallest working change, not the whole app.
- Ask for tests in the same change as the feature, especially for math, FSM transitions and sync behavior.
- Run it yourself in two tabs before accepting; describe failures with exact repro steps.
- After each slice, ask the AI to explain the trickiest part back to you, then write the matching README decision section in your own words.

**Where it will stall:** slices 2–3 (hit-testing and resize handles) and slice 5 (reconnect edge cases). Time-box each; if hit-testing for thin lines resists, widen the tolerance rather than perfecting geometry.

## Testing and verification

| Layer | Tool | What it proves |
| --- | --- | --- |
| Unit | Vitest | Transforms, hit-testing, bounds, spatial index queries, FSM transitions, fractional z ordering |
| Convergence | Vitest + fast-check | Random edit sequences on two or three in-memory Yjs docs, exchanged in random order, always end in identical state |
| Undo | Vitest | Undo reverts only local-origin changes; undoing a move of a remotely deleted object is a no-op |
| Multi-client E2E | Playwright | Two browser contexts edit at once; offline then reconnect merges; reload and server restart keep the board |
| Performance | Playwright + custom script | 5,000-object scene, scripted pan/zoom/drag, frame times recorded and published |
| Accessibility | axe in CI + manual pass | Toolbar and object list pass axe; core flows done keyboard-only with VoiceOver or NVDA |

The convergence and offline tests go in when their slice lands (slice 2 and slice 5), not at the end.

## Targets and success metrics

| Metric | Target | How measured |
| --- | --- | --- |
| Frame rate, pan/zoom/drag | 60 fps with 5,000 objects, mid-range laptop | Benchmark scene, frame-time script |
| Remote edit latency | Under 100 ms median, same region | Timestamped edit echo between two clients |
| Cursor smoothness | No visible stutter at 10 users | 10 Playwright contexts, recorded video |
| Initial load | LCP under 2 s; shell JS under 250 KB gzipped | Lighthouse, bundle analyzer |
| Reconnect | Offline edits merge within 2 s | Playwright offline test |
| Data safety | Zero lost edits | Convergence and offline suites |
| Accessibility | Core flows keyboard-only and with a screen reader | Manual pass, recorded |

**Success means:**

- [ ] Live demo URL works on first click with 10 simultaneous cursors.
- [ ] Benchmark numbers published in the README.
- [ ] Convergence suite green in CI.
- [ ] README with architecture diagram, decisions and known limitations.
- [ ] 60–90 s demo video.

## Risks, limitations and resolved questions

| Risk | Mitigation |
| --- | --- |
| AI-written code you cannot explain in interviews | Explain-back after every slice; write each README decision yourself |
| Subtle sync bugs that pass manual testing | Convergence and offline tests land with their slices |
| Scope creep toward Figma | Scope table is frozen; stretch only after Phase 3 |
| Hit-testing and resize handles get messy | Pure math module with tests first; rotation cut |
| Free-tier hosting limits | Cap objects per board (e.g. 10,000) and expire boards idle for 30 days |
| Abuse of public boards | Rate-limit updates per connection, cap board size, expire inactive boards |
| Performance regressions | Re-run the 5,000-object benchmark after each slice from 6 on |

**Known limitations:** no accounts or permissions, so anyone with the link can edit; sticky-note text uses last write on blur, so simultaneous typing in one note keeps one version; no rotation; board size is capped.

**Open questions from v1, resolved**

1. **Custom canvas or Konva/Pixi?** Custom Canvas 2D. Rects, ellipses, lines and text are manageable, and culling and layering are the interview story.
2. **PartyKit or self-managed server?** PartyServer on your own Cloudflare account. The hosted PartyKit platform shut down in October 2026; PartyServer is its successor and keeps deployment to one command.
3. **Collaborative text in v1?** No. Plain string now, Y.Text as stretch.
4. **Landing page or straight to board?** Straight to a new board from `/`, plus a seeded demo board linked from the README, with a hint to open it in a second tab.
