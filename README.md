# Lectura

Lectura is a student workspace for following a lecture without losing your place. This is a private prototype, not a publicly deployable classroom service.

## Run locally

Install Bun and a Node version supported by Vite, then run `bun install`.

- `bun run dev` — open the local URL to use the whiteboard and load a lecture PDF. The PDF stays in your browser.
- `bun run dev:api` — separately start the loopback-only TypeScript API on port 3001. `GET /api/health` confirms that the server can load Pi Agent Core; it does not invoke a model.
- `bun test` — check the API contract. `bun run build` — type-check and build the frontend.

## Included and not yet implemented

Excalidraw provides the editable whiteboard, PDF.js renders the carousel, and the assistant opens without replacing the canvas. The lecturer advance button simulates the live slide locally; it does not move the student's selected slide. The whiteboard is not persisted on reload.

## Private Pi test on the VPS

With the dedicated `~/.local/bin/lectura-pi` launcher signed in, start the API with `LECTURA_PRIVATE_PI=1 bun run dev:api` and the frontend with `bun run dev`. Both listen on loopback. From a remote browser, use SSH local port forwarding for port 5173; do not publish the development server or share this credential. The API is disabled by default.

Draw an arrow, select it, open **Ask AI**, and send “Reverse this arrow.” Preview the proposed operation and accept or dismiss it. Excalidraw’s normal Undo reverts an accepted change. This spike uses the existing no-tools Pi CLI launcher to use its own sign-in and token renewal, not a persistent embedded agent. Only the submitted question and selected arrow’s ID and arrowhead properties are sent; no slide content, notes, or chat history are sent. No account auth, persistence, lecture sync, or general board editing is included.

## Private lecture sessions (milestone 1)

1. Use a dedicated Supabase development project. Apply `supabase/migrations/202612260001_lectures.sql` once in its SQL editor. It creates server-only lecture and membership records and a private PDF bucket. Do not reuse another app's database.
2. In the repo's ignored `.env`, set `LECTURA_PRIVATE_SESSIONS=1`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `LECTURA_LECTURER_TOKEN`, and `LECTURA_STUDENT_TOKEN`. Use two distinct, randomly generated test account keys of at least 24 characters. The Supabase secret is only for the server, never the browser. Leave `LECTURA_PRIVATE_PI` off; it cannot run alongside lecture sessions.
3. Start `bun run dev:api` and `bun run dev`. If remote, use SSH forwarding for Vite's loopback port. In separate browser contexts, open **Lectures**, choose the matching test role and enter its test account key. The lecturer uploads a PDF (up to 5 MiB) and shares a code. The student enters it once, then can reopen the deck from **History**. After the lecturer closes a session, its code stops accepting joins but its history entries and deck remain.

Restart the API and sign back in with the same test key to check persistence. This version has one fixed lecturer and one fixed student; those keys are only for the private prototype. OAuth and persisted whiteboard notes are not included.

### Test live slides

Apply `supabase/migrations/202612270001_live_slide.sql` after the first migration. Use `/#lecturer` in the lecturer browser and `/` in a separate student browser. Create or reopen a shared lecture via **Lectures**; a PDF opened directly in the workspace is only a local preview. Once the lecturer closes the panel, their slide controls publish the page. Students join on the current page with Auto-follow on. Browsing manually turns it off; **Jump to live** does not change the toggle. The server retains the last published page if the lecturer disconnects. Reopen the same lecture from History after a reload. **End Class** closes it permanently and stops new joins, but students can keep using the saved PDF. Slide sync uses polling; presenter annotations are not broadcast or persisted.
