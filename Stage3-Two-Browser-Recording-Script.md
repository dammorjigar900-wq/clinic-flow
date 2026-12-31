# Two-browser screen recording (3 to 4 minutes)

**Setup (before recording):** seed (`npm run seed:agency`), start API and web. Use **two separate sessions** so each keeps its own login:
Chrome normal window = **Admin**, Chrome Incognito window (or another browser) = **Customer**. Put them side by side on one screen, then record the whole screen (Windows + G, or Clipchamp).
Logins (password `ChangeMe-12345`): admin@example.com | acme@example.com

| Time | Left window: Admin | Right window: Customer (Acme) | Say |
|---|---|---|---|
| 0:00 | Orders list | Orders list | "Two people, two browsers, one live system. Both show Live in the header." |
| 0:20 | | **+ New order**: submit with empty fields to show validation, then fill and place | "Same validation rules on the client and the server." |
| 0:45 | The new order appears in the list **by itself** | | "Admin's dashboard updated instantly, no refresh." |
| 1:00 | Open the order. **Confirm order**, then **Assign** a worker with a pay rate | Open the same order | "Both are in the order's room. I confirm, and the customer's status flips immediately." Point at "2 viewing". |
| 1:40 | | Show the worker appears with **no pay rate** | "Customers never receive worker pay. Admin-only fields are stripped on the server." |
| 1:50 | **Post an update**: "Parking at gate 2" | Update appears in the timeline | |
| 2:10 | | **Open DevTools > Network > Offline** (header turns *Reconnecting*) | "Now the customer loses connection." |
| 2:20 | Post two more updates, change the status | Still offline, nothing changes | |
| 2:40 | | Network back to *No throttling* | "On reconnect the client says 'I have everything up to seq N' and the server replays exactly what was missed." Updates and status catch up, header returns to **Live**. |
| 3:10 | **Broadcast** (top right): audience Customers, importance Urgent | Red announcement appears at the top | "Admin broadcast messages." |
| 3:30 | Reports > Billing / Payroll | Reports > My billing | "Every report is one MongoDB aggregation pipeline, scoped to the user. The customer sees no cost or margin." |
| 3:50 | | | "Tests: 107 on the API, including real socket clients, and 115 on the front end." |
