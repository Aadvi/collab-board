# Collab Board

A real-time collaborative whiteboard: draw shapes and sticky notes with others, see live cursors, keep working offline, and merge edits without data loss.

> 🚧 In development. Live demo link coming soon.

## Highlights (planned)

- **CRDT sync with Yjs** — offline-first editing with conflict-free merge and per-user undo.
- **Custom Canvas 2D renderer** — R-tree viewport culling and layered repaints, targeting 60 fps with 5,000 objects.
- **Live presence** — cursors, selections and a presence list over a PartyKit WebSocket room.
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
  subgraph Server["PartyKit server"]
    Room["WebSocket room"] --> Storage["Snapshot storage"]
  end
  Doc <--> Room
  Aw <--> Room
```

## Tech stack

React · TypeScript · Vite · Canvas 2D · Yjs · PartyKit · Zustand · Tailwind · Radix · Vitest · fast-check · Playwright

## Docs

- [Product requirements and architecture](docs/PRD.md)

## Roadmap

- [ ] Phase 1: Foundation — sync skeleton, canvas core
- [ ] Phase 2: Product — tools, presence, persistence and offline
- [ ] Phase 3: Proof and polish — performance benchmark, accessibility, tests, demo
