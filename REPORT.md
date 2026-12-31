# Clinic Flow: Final Project Report

## 1. Overview
MERN app (MongoDB, Express, React, Node) in an npm workspace: Kanban board, real-time staffing orders (Socket.io), aggregation reports. Shared Zod schemas validate on client and server.

## 2. Deployment
One Render web service builds React and serves it with the API from one origin; database on MongoDB Atlas. Configuration comes from environment variables: `NODE_ENV`, `MONGO_URI`, `JWT_SECRET`, `SERVE_WEB`, `ENABLE_JOBS`.

Live URL: _fill in_

## 3. PWA
| Request | Strategy | Reason |
|---|---|---|
| Hashed assets | Precache, cache first | Content never changes under one name |
| Page navigation | Network first, cached shell offline | New releases show up, app still opens |
| API GET (not auth) | Network first, cache fallback; cleared on logout | Fresh data, readable offline |
| Writes, sockets | Not cached | Handled by the queue and reconnect logic |

**Offline queue.** New order, note, broadcast and shift response are stored in localStorage when the server is unreachable and replayed in order. Each carries an `Idempotency-Key`, so a replay cannot act twice. Keys expire after 24 h, so a request that reached the server but lost its reply could repeat if replayed later than that.

**Install prompt.** An Install button appears when the browser fires `beforeinstallprompt` (Chromium browsers; iOS users use Share, then Add to Home Screen).

## 4. Optimistic UI
Status changes, shift responses and worker removal show at once as a patch over the confirmed order. A server error removes the patch and shows a message. Assigning, notes and new orders wait for the server or queue.

## 5. Performance
Changes: route-level code splitting, Brotli/gzip built files, long-term asset caching, JSON compression, user-lookup cache, lighter list rows.

| Metric | Before | After |
|---|---|---|
| Lighthouse performance (mobile) | | |
| LCP / TBT | | |
| Initial JS transferred | | |
| API p95, orders list (`npm run bench:api`) | | |

## 6. Testing
_Paste the `npm run test:all` result._ Manual: DevTools offline, submit an order, reconnect, confirm exactly one order.

## 7. Limitations
Single server instance; offline data limited to pages already visited; queued items are per browser.
