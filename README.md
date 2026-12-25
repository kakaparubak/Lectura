# Lectura

Lectura is a student workspace for following a lecture without losing your place. This scaffold is a local single-student prototype, not a multi-user service.

## Run locally

Install Bun and a Node version supported by Vite, then run `bun install`.

- `bun run dev` — open the local URL to use the whiteboard and load a lecture PDF. The PDF stays in your browser.
- `bun run dev:api` — separately start the loopback-only TypeScript API on port 3001. `GET /api/health` confirms that the server can load Pi Agent Core; it does not invoke a model.
- `bun test` — check the API contract. `bun run build` — type-check and build the frontend.

## Included and not yet implemented

Excalidraw provides the editable whiteboard, PDF.js renders the carousel, and the assistant opens without replacing the canvas. The lecturer advance button simulates the live slide locally; it does not move the student's selected slide. The whiteboard is not persisted on reload.

Pi Agent Core runs server-side once a model provider is chosen. Next integration: send the selected board elements and slide context, return a typed proposal, and let the student accept and undo it. No live model, authentication, persistence, or lecture sync is implemented yet. The eventual backend must scope all tool and conversation access to the authenticated student.
