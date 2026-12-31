# Clinic Flow: Kanban board (Stage 2)

Drag-and-drop Kanban for the internal workflow of a multi-specialty clinic chain in Ahmedabad.
**Columns** = patient-flow stages, **swimlanes** = specialties, **cards** = cases (patient *code* only, never names).
React 18 + Vite, React Router, Zustand, dnd-kit. Talks to the Express API in `apps/api` (`/api/v1/kanban/*`).

## Run locally
```bash
npm install                     # repo root
npm run seed:clinic             # creates the board with ~146 cards (and admin@example.com if no admin exists)
npm run dev                     # API on :3000   (separate terminal)
npm run dev:web                 # web on :5173, /api is proxied to :3000
npm run test:all                # API (Jest) + web (Vitest) tests
```
Sign in with `admin@example.com` / `ChangeMe-12345` (from the seed; change it for real use).

## What it does
| Deliverable | How |
|---|---|
| Drag-and-drop with persistence | Mouse drag, or press-and-hold on touch (dnd-kit). The card moves instantly (optimistic), `PATCH /cards/:id/move` saves it, and a failed save rolls it back with a message. Order persists via fractional ranks, so a move writes ONE document. |
| WIP limit warnings | Per-column limits across all swimlanes. Header shows `count/limit` plus a text label (Near / At / Over limit, never colour alone), a board banner, a drop-zone warning while dragging, and a toast + screen-reader announcement after the move. Managers can edit limits and switch **Warn only / Block** (hard mode returns 409 and rolls back). |
| Keyboard-accessible | One tab stop for the board (roving tabindex). Arrows move focus, **Space** picks up and drops, arrows move the card (Left/Right column, Up/Down reorder, Shift+Up/Down swimlane), **Esc** cancels, **Enter** opens the case. Every step is announced in an `aria-live` region. The case dialog also has a "Move to" form. Dialogs trap focus, close on Esc and return focus. |
| Infinite scroll, server-side cursors | **Every data list** is cursor-paginated: each swimlane x column cell (cards), the boards list, and the activity feed. Opaque cursor = last `(sort key, _id)`; no skip/offset, no duplicates or gaps when cards move meanwhile. A "Load more" button is always present for keyboard/AT users. Cells fetch their first page only when scrolled into view. |
| Loading / empty / error states | One `InfiniteList` component for every list (skeleton, error + Retry, empty, end, "next page failed" + Retry). Board and per-cell failures are isolated. |
| Shared validation | Forms use the SAME Zod schemas as the API (`packages/shared`). A 422 from the API fills the same `{field: message}` map. |

## Design decisions
* **State: Zustand.** One board store (board, counts, cards by id, one pagination state per cell, grab/drag state), a UI store (toasts, live region) and a persisted auth store. Chosen over Redux for far less boilerplate at this size; actions live next to state so the optimistic-move/rollback logic is testable without React.
* **Optimistic moves**: `moveLocal` (pure state change incl. WIP counts) -> `commitMove` -> rollback via the saved origin. Moves of one card are serialised so versions never race. A stale version (someone else moved it) returns 409; the UI undoes the move and resyncs.
* **Server returns `counts` and `warnings`** with every mutation (aggregation by column and swimlane), so badges stay correct even though only some cards are loaded.
* **Structural lists** (columns, swimlanes: max 12 each) are embedded in the board document and returned whole; all unbounded lists are cursor-paginated.
* **Security note:** the JWT is kept in `localStorage` (simple, but readable by any XSS). Production hardening would use an httpOnly cookie.

## Tests
`npm test -w @ckn/web` runs 62 Vitest + Testing Library tests: pure logic (WIP, counts, drop index, keyboard navigation), the store (pagination, optimistic move, rollback, conflicts, serialised moves, keyboard model), and components (loading/error/empty, WIP badges and warnings, infinite scroll with cursors, keyboard drag-and-drop end to end, form validation parity, routing/auth, boards list).
`npm test -w @ckn/api` adds 17 Kanban API tests (cursor paging, rank ordering and rebalancing, WIP soft/hard, RBAC, stale versions).
Mouse dragging itself is not simulated (jsdom has no layout); its logic is covered via `dropAt` and `dropIndexFromRects`, so give it a manual try in a browser.

## Deploy
1. **API on Render** (free): New, Blueprint, pick this repo (`render.yaml`). Set `MONGO_URI` (Atlas) and, once you have it, `CORS_ORIGIN` = your Vercel URL. In Atlas, Network Access must allow Render (`0.0.0.0/0`, so keep a strong DB password). Free instances sleep: the first request after idle takes ~50 s.
2. Seed the hosted database from your laptop (same Atlas URI in `apps/api/.env`): `npm run seed:clinic`.
3. **Web on Vercel**: Import the repo, leave Root Directory as the repo root (`vercel.json` supplies the commands). Add env var `VITE_API_URL` = your Render URL (no trailing slash), then Deploy. Netlify works too (`netlify.toml`).
4. Open the Vercel URL, sign in, done. If sign-in says it cannot reach the server, `CORS_ORIGIN` on Render does not match the Vercel URL exactly.

## Known limits
* No live multi-user sync (no websockets): conflicts are caught by version checks and resolved by reload.
* Optional fields (description, assignee) cannot be cleared once set.
* Hard WIP mode checks the count just before saving, so two simultaneous moves can both squeeze in.
* Roles are reused from Stage 1: `admin` and `outlet_manager` configure boards/limits; every signed-in role can move cards.
