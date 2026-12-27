# Frontend implementation and completion guide

This repository is a **React + Vite + TypeScript frontend, Express + TypeScript API, and PostgreSQL database** project. Keep PostgreSQL: its SQL migrations, transaction boundaries, constraints, and tests are part of the existing implementation. Do not replace it with MongoDB as part of frontend work.

The UI reads business data from the API. It does not carry a demo list of users, locations, food items, orders, balances, or reports. The rows created by `npm run db:seed` are fictional starter records in PostgreSQL, and all displayed order/budget values are returned by the server.

## 1. Start with the existing implementation

Before editing a workflow, read these in order:

1. `docs/architecture.md` for project boundaries and backend architecture.
2. `docs/api.md` for route contracts and response formats.
3. `docs/policies.md` for business rules, including budget and cancellation behavior.
4. The matching controller/service/model, then its existing integration tests.
5. The frontend page that calls that endpoint.

Keep the standard request/response format: successful API responses use `{ "data": ... }`; errors use the shared error envelope. `client/src/api.ts` unwraps `data` and turns API/network failures into visible messages. Do not fetch SQL directly from the browser.

## 2. Frontend file map

| File                                                                        | Responsibility                                                                                           |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `client/src/main.tsx`                                                       | Vite/React entry point and stylesheet import                                                             |
| `client/src/App.tsx`                                                        | Sign-in and registration, session (shared between tabs), navigation by role, page in the address         |
| `client/src/api.ts`                                                         | Typed `fetch` wrapper, bearer token, response/error handling, Bangladeshi money/date helpers             |
| `client/src/types.ts`                                                       | TypeScript contracts for API entities and responses                                                      |
| `client/src/ui.tsx`                                                         | Shared buttons, fields, cards, tables, alerts, dialogs, status labels, loading and empty states          |
| `client/src/charts.tsx`, `chartMath.ts`                                     | The circles: `Ring` for one share, `Donut` for up to five parts with their numbers beside them           |
| `client/src/BudgetRing.tsx`, `BalanceDonut.tsx`                             | How much of a budget is used; how many teachers are below zero, low or fine                              |
| `client/src/notices.ts`, `NoticeBell.tsx`                                   | What needs attention for each role: the bell in the top bar and the counts in the menu                   |
| `client/src/cart.ts`                                                        | The cart: dishes by location, sent as one order, kept in the browser per account                         |
| `client/src/icons.tsx`                                                      | The icons, drawn as SVG; no icon font or emoji                                                           |
| `client/src/pages/TeacherPages.tsx`                                         | Teacher overview, menu/cart/order submission, orders/cancellation and personal budget/ledger             |
| `client/src/pages/OperationsPage.tsx`, `OrdersPage.tsx`, `orderActions.tsx` | Daily operations, the order list with printing, and the collect/deliver/adjust/cancel dialogs they share |
| `client/src/pages/RoutinePage.tsx`, `ReportsPage.tsx`, `AccountPage.tsx`    | Delivery routine, reports, own account and password                                                      |
| `client/src/pages/admin/`                                                   | Monthly budget, food locations, menus, users and policy settings                                         |
| `client/src/format.ts`, `hooks.ts`                                          | Money, dates and plurals; loading data and running actions                                               |
| `client/src/styles.css`                                                     | Responsive layout and component styling                                                                  |
| `client/vite.config.ts`                                                     | Local development server and `/api` + `/health` proxies                                                  |
| `server/src/routes/`                                                        | API paths and access-control guards                                                                      |
| `server/src/controllers/`                                                   | Request parsing/validation and HTTP response selection                                                   |
| `server/src/services/`                                                      | Business rules and transaction boundaries                                                                |
| `server/src/models/`                                                        | SQL queries and persistence                                                                              |
| `server/tests/integration/`                                                 | API tests against PostgreSQL                                                                             |
| `db/migrations/` and `db/seeds/`                                            | Schema changes and fictional local demo records                                                          |

## 3. Run it locally

Prerequisites: Node.js 22.12+ (22.16+ recommended), npm 10+, and Docker with Docker Compose plugin.

From the repository root:

```bash
npm ci
docker compose up -d db
cp .env.example .env
```

Set the local database values in `.env` to match the PostgreSQL container configuration in `docker-compose.yml`. The usual local values are:

```dotenv
DATABASE_URL=postgresql://ju_meal:ju_meal_dev_password@localhost:5432/ju_meal
DATABASE_ADMIN_URL=postgresql://ju_meal:ju_meal_dev_password@localhost:5432/postgres
DB_SSL=false
JWT_SECRET=replace-with-a-random-secret-of-at-least-32-characters
```

Then migrate and seed the local database:

```bash
npm run db:migrate
npm run db:seed
```

Start the API in terminal 1:

```bash
npm run dev:server
```

Start the frontend in terminal 2:

```bash
npm run dev:client
```

Open `http://localhost:5173`. Vite forwards `/api` and `/health` to the Express API on port `4000`. Use the fictional demo credentials in the root `README.md` only on a local development database. Do not deploy those accounts or passwords.

## 4. Work through the app in implementation parts

### Part A — Authentication and shared UI

- Sign-in and registration use `/api/auth/login` and `/api/auth/register`.
- `api.ts` sends the access token and reports a session that has ended or that
  needs a new password, so `App.tsx` can react in one place.
- Failures appear as an error instead of silent zero values.

### Part B — Teacher meal ordering

- `TeacherOverview` reads `/api/orders/mine`, `/api/teacher/budget` and today's `/api/delivery/routine`.
- `TeacherMeals` reads `/api/locations`, `/api/locations/:id/menu`, the three most recent `/api/orders/mine` entries and the teacher budget, then submits only after confirmation to `POST /api/orders`.
- “Order again” rebuilds a draft from a recent order, fetches the current menu for each active location, drops unavailable or closed-location dishes, and merges eligible dishes into the existing cart. Historical items not linked to a menu dish are skipped with a notice. It never submits automatically; the teacher can edit quantities and notes before reviewing and confirming.
- On small screens, food locations scroll horizontally, category links jump to menu groups, and a fixed cart shortcut stays accessible while scrolling. Checkout itemizes quantities and subtotals by location and shows the estimated total, current balance, and estimated balance after the order when available.
- `TeacherOrders` reads `/api/orders/mine` and uses `POST /api/orders/:id/cancel` for cancellation.
- `TeacherBudget` reads `/api/teacher/budget` and `/api/teacher/budget/ledger`.
- Never compute a payable total or remaining budget as an authority in the browser. The server revalidates item prices, cutoff, balance, and refund eligibility inside the business workflow.

### Part C — Operations and reports

- `OperationsPage` reads `GET /api/staff/orders/grouped`; `OrdersPage` reads `GET /api/staff/orders`.
- Updates use `POST /api/staff/orders/collect`, `PATCH /api/staff/orders/:id/status` and `PATCH /api/staff/orders/:id/cost`.
- `RoutinePage` uses `/api/delivery/routine` and `/api/delivery/days/:date`.
- `ReportsPage` reads `/api/staff/reports/daily` and, for administrators, `/api/staff/reports/monthly`.
- If a request fails, show the error. Never pretend a failed response means zero orders or zero taka.

### Part D — Management screens

- `BudgetPage` reads `/api/staff/budgets/monthly`; administrators also use the `allocations`, `cash`, `adjustments`, `debt-allowance` and `budget-requests` endpoints. Staff see it read-only.
- Locations use `/api/locations`, menus `/api/staff/menu-items`, users `/api/staff/users`, settings `/api/staff/settings`.
- Hiding buttons by role is only for usability: every protected API route must check the role on the server too.

### Part E — How pages should look

- Take colours and sizes from the variables at the top of `styles.css`. Navy is the site itself; amber, blue, green and red only stand for a state.
- Every colour needs a value in the dark theme too (`:root[data-theme='dark']` in `styles.css`). Use `--navy` under white text and `--navy-text` for writing and lines. `src/theme.ts` keeps the choice (device, light or dark) in `localStorage`; `public/theme.js` applies it before the first paint and is a file of its own because the site's content security policy blocks inline scripts.
- A state is always an icon and a word (`StatusPill`), never a colour alone. Staff see the work left ("To collect", "To deliver"), teachers see where the meal is ("Ordered", "On its way").
- Lists of records are tables: `TableWrap stack` with a `data-label` on cells that need their column named when a row becomes a block. Use `stack="wide"` for tables with many columns, `useSort` for sortable headings, and `RowMenu` for what is rarely done to a row.
- One solid button per area for the main action; the others are outlined.
- A confirmation is `<Alert tone="success" onClose={…}>`: it pops up and goes away. Errors stay in the page until dealt with.
- Something new that needs attention belongs in `notices.ts`, with a test in `client/tests/notices.test.ts`.
- Use a circle only for a share of a whole, with the exact numbers next to it.

## 5. Verify changes

After editing a page or endpoint, run the most targeted checks first, then the full suite:

```bash
# TypeScript checks (shared, server, database scripts and client)
npm run typecheck

# Production frontend compile
npm run build --workspace client

# API unit/integration tests (PostgreSQL test database required)
npm run test

# Full project quality gate (format, lint, type-check and tests)
npm run verify
```

The integration suite intentionally uses PostgreSQL, not an in-memory database. Run it against a disposable test DB, never a database containing important data. The test configuration is documented in `docs/development.md` and the CI workflow.

## 6. How to add a feature safely

1. Define the feature and its business rule in `docs/policies.md` if it changes system behavior.
2. Add or adapt the SQL migration only if the schema genuinely needs to change. Do not edit old migrations already applied to a shared database.
3. Implement the query in a model and transaction/business rules in a service; keep controllers focused on HTTP.
4. Protect the route with server-side authentication and role guards and validate all inputs.
5. Add an integration test for success, invalid input, forbidden access, and important transaction/refund/budget cases.
6. Add/extend the TypeScript response type in `client/src/types.ts`, then call the endpoint through `api.ts` from the right page.
7. Provide loading, empty, success, and API error states. Avoid fabricated data or hard-coded aggregate metrics.
8. Run the checks above and manually confirm the flow in the browser with a local seeded database.

## 7. Known validation limitation for this delivery

The implementation environment used to prepare this repository did not have Docker installed and could not resolve `registry.npmjs.org`, so a clean dependency install, Vite production build, and PostgreSQL-backed test run could not be completed here. The source files were syntax-parsed with the installed TypeScript compiler, but that is **not** a substitute for a full type-check, build, or database integration test. Run the commands in section 5 on a machine with Docker and npm registry access before treating the work as verified or production-ready.
