# Teacher portal

The teacher-facing application is built with React, Vite, and TypeScript. It provides a private dashboard, menu browsing and checkout, order history, weekly budget/ledger details, and a support page.

## Run locally

Start the API and database using the root setup in `docs/development.md`, then run:

```bash
npm run dev:client
```

Vite serves the app at `http://localhost:5173` and proxies `/api` to `http://localhost:4000`. Set `VITE_API_PROXY_TARGET` to use another API origin, or set `VITE_API_BASE_URL` to call a different API base directly.

Build and check types with:

```bash
npm run build --workspace client
npm run typecheck --workspace client
```

## Security and scope

Access tokens remain in React memory and are never written to `localStorage` or `sessionStorage`. A full page reload therefore requires signing in again. All private reads and writes use the authenticated teacher identity on the server; client-side navigation is only a presentation layer. The current client scope is the teacher portal; staff and administrator screens remain future work.
