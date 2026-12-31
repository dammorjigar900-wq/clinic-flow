# Walkthrough video: 3 to 4 minutes

**Before recording:** open the deployed site, sign in once so it's warm (the free API can take ~50 s to wake), close other tabs, zoom the browser to 90%.
**Record with:** Windows + G (Xbox Game Bar) -> Record, or Clipchamp, or Loom. Upload to YouTube (Unlisted) or Google Drive (anyone with the link).

| Time | Show | Say |
|---|---|---|
| 0:00 | Boards list | "This is Clinic Flow, an internal board for a clinic chain in Ahmedabad. Columns are patient-flow stages, swimlanes are specialties, cards are cases identified by patient code only." |
| 0:20 | Open the board; scroll a cell | "Every swimlane-by-column cell is its own list with server-side cursor pagination. It loads when it scrolls into view, and more cards load as I scroll. Network tab: each request carries an opaque cursor." (Open DevTools -> Network, filter `cards`, show `cursor=`.) |
| 0:55 | Drag a card to another column, then reorder within a list | "Drag and drop saves immediately. The card moves optimistically, the API persists a fractional rank, and reloading shows the same order." Press F5 to prove persistence. |
| 1:30 | Point at Consultation `46/40` and the banner | "Each column has a WIP limit across all swimlanes. Consultation is over, so it shows a text label as well as colour, and a banner." Drag a card into it: show the drop-zone warning, then the warning toast. |
| 2:00 | Gear icon -> change a limit (type -1, then 50) | "Managers edit limits. The form uses the same Zod schema as the server, so the error message is identical on both sides." Optionally switch to "Block moves into full columns" and show the refusal and rollback. |
| 2:40 | Keyboard only (hide the mouse) | "Fully keyboard-operable: Tab once into the board, arrows to navigate, Space to pick up, arrows to move, Space to drop, Escape to cancel." Do one move and one cancel. Mention the screen-reader announcements. |
| 3:15 | Activity button, scroll | "The audit trail is cursor-paginated too." |
| 3:30 | Error and empty states (optional): stop the API or open an empty board | "Loading, empty and error states with retry on every list." |
| 3:45 | Close | "Tests: 62 component and unit tests on the front end, 69 on the API. Repo and deployment links are in the submission." |
