# Cloud-Kitchen Network API (Stage 1) + Clinic Flow Kanban (Stage 2)

> **Stage 2** (React Kanban board with swimlanes, WIP limits, drag-and-drop, keyboard access, cursor-paginated infinite scroll) lives in `apps/web`, backed by the `/api/v1/kanban` module in `apps/api`. See [`apps/web/README.md`](apps/web/README.md) for features, design decisions, deployment and the walkthrough script.

> **Stage 3** (real-time staffing & payroll agency: Socket.io rooms per order, reconnect and missed-event recovery, admin broadcasts, aggregation-only reports) is documented in [Stage 3 architecture](#stage-3-real-time-architecture) below.

## Stage 1

MongoDB + Mongoose, Express 4, JWT auth, Jest + Supertest. Tracks stock across 12 outlets, supplier
purchase orders and low-stock alerts.

```
packages/shared   @ckn/shared  Zod schemas + constants: the ONE source of validation rules (API + React forms)
apps/api          @ckn/api     Express app, Mongoose models, services, alert job, Kanban module, tests
apps/web          @ckn/web     React + Vite Kanban UI (Stage 2) with Vitest component tests
```

## Run it
```bash
docker compose up -d                      # single-node replica set (transactions need one)
cp apps/api/.env.example apps/api/.env    # set JWT_SECRET (>= 32 chars)
npm install
npm run seed                              # 12 outlets, items, stock, logins (admin@example.com / ChangeMe-12345)
npm run dev
npm test                                  # in-memory replica set via mongodb-memory-server
```

## Special constraint: identical client + server validation
Every form/payload rule lives in `packages/shared/src/schemas.js`.
* **Server**: `validate(schema, 'body'|'query'|'params')` middleware runs the shared schema; failures return
  `422 { error: { code: "VALIDATION_ERROR", fields: { "lines.1.orderedQty": "..." } } }`.
* **Client**: import the same schema, call `validate(schema, formValues)` and get the same `{ field: message }` map.
  The schemas accept raw form strings (`"2.5"`) and JSON numbers, and treat blank optional inputs as absent.
```js
import { schemas, validate } from '@ckn/shared';
const { success, data, errors } = validate(schemas.poCreateSchema, formValues);
// errors => { "expectedDate": "Expected date must be a date (YYYY-MM-DD)", "lines.0.orderedQty": "..." }
// React Hook Form: useForm({ resolver: zodResolver(schemas.poCreateSchema) })
```
* Enums (roles, units, statuses), regexes and limits come from `constants.js` and are reused by the Mongoose
  schemas, so a dropdown, a form rule and a DB constraint cannot drift.
* `tests/validation-parity.test.js` fails if the server's `fields` ever differ from the client-side result.
* Rules that need the clock or the DB (date not in the past, supplier active, sufficient stock, legal PO transition)
  can only be enforced server-side. They return the same 422 `fields` shape (or 409 for state conflicts).

## Data model: references vs embedding
| Collection | Decision | Why |
|---|---|---|
| `StockLevel` (outlet,item) | own collection, unique compound index | hot, atomic `$inc`-style updates; embedding in Outlet = unbounded array |
| `StockMovement` | own, append-only ledger | unbounded growth, audit trail |
| `PurchaseOrder.lines` | **embedded** (<= 50) with item snapshot (sku/name/unit/cost) | no life outside the PO, always read together, updated atomically with status |
| `PurchaseOrder.statusHistory` | **embedded** | bounded audit trail |
| PO -> supplier/outlet/user, StockLevel -> item/outlet | **references** | shared, independently updated entities |
| `Alert` | own; partial unique index `{outlet,item}` where `status='open'` | one open alert per pair => idempotent, race-safe job |

Concurrency: stock deductions use a guarded atomic update (`quantity >= requested`) so stock can never go
negative; PO uses `optimisticConcurrency` so concurrent approve/receive gives one winner and a 409; receiving and
transfers run in transactions. Quantities are rounded to 3 dp inside the update (no float drift).

## Endpoints (`/api/v1`, all but login need `Authorization: Bearer <jwt>`)
| | |
|---|---|
| `POST /auth/login`, `GET /auth/me`, `POST /auth/register` (admin) | JWT auth, rate-limited login |
| `GET/POST/PATCH /outlets`, `/suppliers`, `/items` | master data (writes: admin; suppliers/items also procurement) |
| `GET /stock/summary?outlet&category&onlyLow` | **aggregation**: per-outlet SKU count, stock value, low/out counts, category breakdown, network totals; empty outlets zero-filled |
| `GET /stock/levels`, `POST /stock/adjust`, `POST /stock/transfer`, `PUT /stock/:outletId/:itemId/settings` | stock ops (reorder/par levels) |
| `POST /purchase-orders`, `PATCH /:id` (draft only), `GET /`, `GET /:id` | PO CRUD |
| `POST /purchase-orders/:id/submit \| approve \| reject \| cancel \| receive` | **lifecycle** |
| `GET /alerts`, `POST /alerts/:id/acknowledge`, `POST /alerts/run` (admin) | alerts |

PO state machine (in `@ckn/shared`, reusable by a UI): `draft -> submitted -> approved -> partially_received -> received`;
`rejected` (from submitted) and `cancelled` (from draft/submitted/approved) are terminal. Creators cannot approve their own PO
(except admin). Partial receipts add stock and a ledger row per line.

Roles: `admin`, `procurement` (all outlets), `outlet_manager` and `staff` (pinned to their own outlet on every read and write).

## Low-stock alert job
`services/alertService.runLowStockCheck()`, scheduled with node-cron (`LOW_STOCK_CRON`, default every 15 min) or run externally
with `npm run job:low-stock`. Finds `quantity <= reorderLevel` (reorderLevel 0 = off), upserts one open alert per outlet/item with a
suggested order quantity (`par - on hand - already on order`), auto-resolves recovered stock, and notifies only on **newly** opened
alerts (log + optional `ALERT_WEBHOOK_URL`). Safe on several instances (unique partial index).

## Known limits / next steps
* Low-stock detection compares two fields (`$expr`), so it scans StockLevel (~12 x SKUs rows, fine here). At much larger scale, keep
  a denormalised `belowReorder` flag.
* Auth is access-token only (no refresh/revocation list); a disabled user is rejected immediately because the user is re-loaded per request.
* No UI is included; the shared package is the contract for the form layer in the next stage.


---

# Stage 3: real-time architecture

Customers, staff and agency admins see staffing-order changes **instantly**: status, assignments, check-ins, notes and announcements. Built with Socket.io on the same HTTP server as the REST API.

## Roles
`customer` places orders (sees bill rate, never worker pay) · `worker` accepts/declines/checks in (sees own pay, never bill rate or other workers) · `admin` runs the agency (sees everything).

## How a change reaches a screen
```
REST call (confirm, assign, accept...)            MongoDB (one transaction)
   |  1. guard = compare-and-set on the order  --->  AgencyOrder: update + $inc eventSeq
   |                                           --->  OrderEvent : insert { order, seq, type, data, audience }
   |  2. COMMIT
   |  3. publish() after commit  ------------------> Socket.io rooms (one emit per audience)
   v
browser: OrderSync applies seq n+1, buffers gaps, drops duplicates  ->  React re-renders
```
Events are written to MongoDB **before** anything is emitted, in the same transaction as the change. If the process dies between commit and emit, nothing is lost: clients fetch the missing events when they reconnect.

## Rooms and authentication
* The JWT is sent in the Socket.io handshake (`auth` is a function, so every reconnect uses the current token). Missing, invalid, expired or disabled-account tokens are refused (`unauthorized`). The server disconnects a socket when its token expires.
* `order:join {orderId, lastSeq}` is checked against the database (admin: any; customer: own order; worker: assigned and not declined), then the socket joins audience rooms:

| Room | Who | Used for |
|---|---|---|
| `order:<id>` | everyone allowed on the order | presence ("2 viewing") |
| `order:<id>:admin` / `:customer` / `:worker` | that role | role-specific payloads |
| `order:<id>:u:<userId>` | one worker | events only that worker may read |
| `user:<id>`, `role:<role>` | per user / role | dashboard row updates, broadcasts |

* **Redaction keeps sequences contiguous.** An event a viewer may not read (another worker's assignment) is still delivered as `{seq, type: 'redacted'}`. Pay rates are stripped for customers. Live emits and replays use the same rules; replay redaction is done by a MongoDB aggregation (`$cond`), not in Node.
* Permission changes apply immediately: removing or declining makes the server take the worker out of the rooms and send `order:access_revoked`.

## Reconnect and missed-event recovery
1. Every order has a gap-free counter `eventSeq`, incremented in the same transaction as the change. `(order, seq)` is unique.
2. A page loads a REST snapshot (it includes `seq`), then joins with `lastSeq = snapshot.seq`. The server joins the socket to the rooms **first**, then reads the counter and returns every event after `lastSeq`. Anything committed later arrives live, so no event can fall between "fetched" and "joined". An event may appear twice (replay + live); clients drop duplicates.
3. On every (re)connect the client re-joins each watched order with its current `lastSeq` and receives exactly what it missed.
4. Client sequencing (`realtime/orderSync.js`): `seq <= last` ignore; `seq == last+1` apply and drain the buffer; `seq > last+1` buffer, wait 400 ms, then ask with `order:sync`; after 3 failed attempts reload the snapshot.
5. If the gap is larger than 200 events, or the client is "ahead" of the server, the server answers `snapshotRequired` and the page reloads.
6. Broadcasts use the same idea with a global atomic `seq`; the client stores the last seq it saw per user and sends `broadcast:sync` on connect (first visit just learns the position instead of flooding history).
7. The header shows **Live / Reconnecting / Offline** at all times.

## Race conditions
| Risk | Handling |
|---|---|
| Two admins change status at once | Guard `{status: current}` in a `findOneAndUpdate`: exactly one wins, the other gets 409 |
| More workers assigned than positions | `$expr` guard on the update: concurrent assigns cannot exceed headcount |
| Two events at the same moment | Both write the same order document, so they serialise: seq order == commit order, no holes |
| Events arrive out of order | Client buffers and applies strictly by seq |
| Replay + live overlap | Duplicate by seq is ignored |
| Complete order while someone is on shift | Guard `not elemMatch checked_in` |
| Worker removed while connected | Rooms left server-side, `order:access_revoked` sent |

## Admin broadcast messages
`POST /agency/broadcasts` or the socket event `admin:broadcast` (both admin-only, validated by the shared schema) persist the message, then emit to `all` / `customers` / `staff`. Critical messages are announced as alerts.

## Reports: aggregation pipelines only
`/agency/reports/payroll | billing | pipeline` are each ONE `aggregate()`: `$match` / `$unwind` / `$group` / `$lookup` / `$facet` / `$round`, with role scoping inside the pipeline (a worker's `$match` pins their own id; a customer's pipeline has no cost or margin). `reports.test.js` fails if a report makes more than one aggregate call or if the service source contains `.filter/.reduce/.sort/.find/.map`. Event redaction and replay also use aggregation.

## Run it
```bash
npm install
npm run seed:agency        # demo customers, workers, orders in every status, a month of paid shifts
npm run dev                # API + Socket.io on :3000
npm run dev:web            # web on :5173
npm run test:all           # 107 API tests (real sockets) + 115 web tests
```
Demo logins (password `ChangeMe-12345`): `admin@example.com`, `acme@example.com`, `bright@example.com` (customers), `ravi@example.com`, `neha@example.com`, `imran@example.com`, `priya@example.com`, `karan@example.com`, `anita@example.com` (workers).
Deploy as in Stage 2 (Render for the API: WebSockets are supported; Vercel for the web app). Set `CORS_ORIGIN` on the API to the web URL and `VITE_API_URL` on the web app to the API URL. The Socket.io server uses the same `CORS_ORIGIN`.

## Known limits
* One server process: rooms live in memory. To run several instances, add the Socket.io Redis adapter; correctness of recovery does not depend on it because events are in MongoDB.
* The worker dropdown loads the first 50 workers; very large pools would need search.
* Optional fields cannot be cleared once set; dashboards refresh by row patch or first-page reload, not by seq recovery (the order page itself has full recovery).
