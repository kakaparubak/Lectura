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

## Preset demo sign-in

Account mode optionally exposes the Figma email/password login plus **Continue as Guest**. For a dedicated Supabase development project, run `bun scripts/provision-account-demo.ts /absolute/private/directory` once, then create the matching `public.lectura_accounts` rows as the database operator using the emitted IDs and roles. Approve only the lecturer (set `approved_at` alongside `approved`). This creates one lecturer and three students. The app uses server-side hashes in `accounts.json`, not the Supabase passwords; distribute `credentials.txt` privately and never commit either file.

Set `LECTURA_DEMO_ACCOUNTS` to the absolute accounts file and `LECTURA_DEMO_ORIGIN` to the exact preview origin. Use HTTPS for a public preview. Existing Google and Guest authorization remain available through account mode. The demo session is a server-side cookie session, lasts up to eight hours, and is cleared by a server restart. Sign out under **Lectures**.

## Account sessions (P0 foundation)

1. Use the Lectura development database. On a fresh database, apply the files in `supabase/migrations` in filename order. On an existing database, compare its migration history and current schema, then apply only the missing migrations. `202612270001_live_slide.sql` adds shared-key prototype sync. Account sessions use separate tables and a separate private bucket. Older prototype records keep their existing IDs and access through private mode. Account sessions created before the account live migration start at page 1 of their existing deck.
2. For Google sign-in, enable Google as the account sign-in provider and allow the app URL in Supabase Auth redirect settings, including the lecturer workspace and invitation query strings as needed. Use the [Supabase Google setup guide](https://supabase.com/docs/guides/auth/social-sign-in/auth-google). To bootstrap the first Admin, obtain the intended Google user's UUID in Supabase Auth and, as the database operator, insert that UUID into `public.lectura_accounts` with role `admin` **before role registration**. The app offers only Student and Lecturer registration, and the chosen role is permanent for that account.
3. In the ignored local `.env`, set `LECTURA_ACCOUNT_SESSIONS=1`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY` for Bun, and `VITE_LECTURA_ACCOUNT_SESSIONS=1` for Vite. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to show Google sign-in. Only the Supabase publishable key belongs in Vite configuration. Leave `LECTURA_PRIVATE_SESSIONS` and `LECTURA_PRIVATE_PI` disabled in this mode.
4. Run `bun run dev:api` and `bun run dev`. Open **Lectures** and sign in with Google. Register a separate Lecturer account, then sign in as Admin in another browser context and approve the Lecturer using the account ID shown in their panel. The Lecturer can open `/?workspace=lecturer`, create a session from a PDF up to 20 MiB, and share its code or invitation link. Join from a separate Student or Guest browser. End the class and verify that the Student can reopen the slides from History, while Guest access and new joins stop.

The account-session contract uses `/api/lectures`. `GET /me` returns the account or `null` after verified sign-in, `POST /register` establishes its role, and `POST /lecturers/:id/approve` requires Admin. `POST /guest` exchanges a code for a bearer scoped to that open session. `GET /:id` returns authorised session metadata, including the unique join count for its owner. The owner also has `POST /`, `POST /:id/close`; Students have `POST /join`; the authenticated history and PDF routes remain `GET /history` and `GET /:id/deck`. JSON POST routes require `Content-Type: application/json`. A Guest can reuse its issued bearer on `/guest` for the same open session and cannot access History. Enable per-client rate limits at the deployment proxy before exposing join routes to judges.

### Multi-deck and live sync

- The Lecturer can add another PDF in **Lectures → Add deck**. The current live slide stays in place during the upload. Pick **Live deck** in the Lecturer workspace to switch the class to page 1 of that deck. The earlier PDFs remain available to session members.
- In a separate Student or Guest browser, join a class. The carousel follows the live deck and page. Select a different slide or **Viewing deck** to turn Auto-follow off. **Jump to Live** moves once, leaving Auto-follow as it was. The live indicator displays the current live deck/page while the viewer explores independently.
- Disconnect the Student temporarily and advance the presentation. Lectura keeps the last known position while reconnecting. A foreground client polls about once per second after each successful response, and checks for fresh state on returning to the tab. This cadence is an implementation setting, with no production latency claim. After End, a registered Student can browse all decks from History. Guest slide access ends and the app clears the shared view.
- `GET /:id/live` returns `{deck_id, page, revision, closed_at, decks}`. The owner can `POST /:id/decks` with multipart field `deck`, and `POST /:id/live` with `{deck_id, page, revision}`. PostgreSQL checks ownership, session status, deck membership, page bounds, and the expected revision. `GET /:id/decks/:deckId` serves the authorized PDF, and `GET /:id/deck` still serves the initial deck for existing callers.

### Questions Queue and projector

- Join as a registered Student, choose a slide, and open **Ask Lecturer**. Write a question and optionally mark a region on the attached slide. Named is the default. Anonymous questions hide the sender from the lecturer and classmates. You can edit or withdraw your pending question until it is shown. **My questions** retains your status, including unanswered questions after End. **Shown to class** is a separate read-only list.
- In the Lecturer workspace, open **Questions Queue → Open projector** and move the popup to the presentation display. **Review slide** previews the attached PDF and lasso privately. **Show to class** changes the projector only, and **Back to LIVE** restores the current lecture slide. Mark the question answered after responding orally, or dismiss it. A changed question must be reviewed again before publication.
- Before publishing, check that the projector has only the slide. Use an anonymous question to check the public label. To audit a sender lookup, use the session and question IDs in **Reference for Admin** and the Admin panel. The app logs successful author lookups.
- AI moderation requires a model and configuration. The Queue displays **Moderation unavailable** while those are pending. Keep manual review before publication.

### Personal whiteboard history

Apply `202612270005_student_boards.sql` to the Lectura development database before testing this feature with Supabase. Join a lecture as a registered Student, draw or write on the whiteboard, then select **Save whiteboard** and wait for **Saved**. After the lecturer ends the class, reload and reopen it from **Lectures → History** to continue editing.

The snapshot covers the personal whiteboard for that class. Saving requires Student membership and a current revision. If another tab saves first, the previous tab keeps its draft visible and reports the conflict. Guest boards and ink drawn directly on PDF slides remain temporary.

### Ask AI and chat history

Apply `202612270006_student_chat.sql` to the Lectura development database. Ask AI reads text from the selected PDF slide or marked area, then searches other slides in the class. Enable **Search previous classes** to also search authorized material from History. It answers in English and keeps citation quotes in the original language. Select a citation to open its exact deck and page without leaving the chat or changing Auto-follow. Answers based on general knowledge or insufficient evidence are labeled separately. The backend caches a bounded number of extracted pages in memory, keyed by immutable deck ID, after checking session access on each request. The cache is rebuilt on demand after restart. Marked areas without readable text return an explicit insufficient-evidence message instead of falling back to other slides. Vision and OCR are not included.

To enable model calls, set `LECTURA_AI_PROVIDER`, `LECTURA_AI_MODEL`, and `LECTURA_AI_API_KEY` on the API server using an approved demo model and credential. The supported provider identifiers are `openai`, `anthropic`, and `google`. Keep the key server-side. Ask AI remains unavailable until all three values identify a configured model. Chat History still opens when model calls are unavailable. Use only material approved for transmission to the selected provider. Configure per-client request limits before enabling Ask AI on a public deployment.

To enable semantic retrieval, set `LECTURA_AI_EMBEDDING_DIR` to the local directory containing the tokenizer and quantized ONNX files for [multilingual-e5-small](https://huggingface.co/Xenova/multilingual-e5-small/tree/761b726dd34fb83930e26aab4e9ac3899aa1fa78). The directory must contain the repository's tokenizer and config files and `onnx/model_quantized.onnx`. The search runs on the API host without an embedding API key. It combines similarity by meaning with keyword matches and searches a bounded range of accessible pages. Keyword search is available when the embedding model is absent or fails to load.

Chat is private to the Student and class. End the class and reopen it from **Lectures → History** to continue the conversation. `bun test` checks the API with fixture PDFs and an injected model. Production calls use Pi Agent Core.
