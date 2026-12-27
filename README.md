# JU Meal Management System

A meal ordering and food-collection platform for teachers of the Department of
Computer Science and Engineering, Jahangirnagar University (JU).

Teachers sign in, check their monthly meal budget, browse menus from
participating campus food locations, place orders before the daily cutoff, and
review their order history and balance. Authorized staff use a dashboard to
view all confirmed orders, group them by restaurant, print collection sheets,
and track collection and delivery.

> **সংক্ষিপ্ত:** জাহান্গিরনগর বিশ্ববিদ্যালয়ের সিএসই বিভাগের শিক্ষকদের জন্য খাবার
> অর্ডার ও সংগ্রহ ব্যবস্থাপনার ওয়েব সিস্টেম।

> **Status: development MVP.** The repository includes the Express API, PostgreSQL
> schema/migrations/seed data, authentication and role guards,
> teacher ordering and budget workflows, staff operations/reporting, admin APIs,
> integration tests, and a React + Vite + TypeScript frontend wired to the API.
> The frontend still needs a full dependency install, end-to-end browser testing,
> and deployment hardening before production use. The database is PostgreSQL 16;
> it has intentionally not been replaced with MongoDB because the existing
> backend, SQL migrations, transactions, and tests depend on PostgreSQL.

> ### Data notice
>
> **All data in this repository is fictional demonstration data.** Restaurant
> names, menu items, prices, teacher records, and sample orders are
> illustrative. Prices are not verified real-world prices. Confirm
> participating vendors and prices with the department before any production
> use, and never seed a real system with real personal information without
> authorization.

## Features

**For teachers**

- Secure sign-in and sign-out
- Monthly budget, spending, and remaining balance
- Browse food locations and menus with live prices and availability
- Build an order, review itemised dishes grouped by location, total, current balance, and estimated balance after ordering
- Add dishes from a recent order to the editable cart; current prices and availability are checked, and nothing is submitted until confirmed
- Mobile-friendly location and category navigation with a cart shortcut available while scrolling
- Order history with per-item detail
- Budget transaction history
- Cancel and receive a refund before the cutoff

**For staff**

- Daily operations dashboard with date, location, and status filters
- All confirmed orders for a date
- Automatic grouping by restaurant with item-level quantity summaries
- Printable collection sheets per location plus a daily summary
- Mark orders and individual items as collected or delivered
- Daily cost totals by restaurant
- Monthly budget: allocation, cash paid in, automatic carry-forward
- Delivery routine: who delivers on which day
- Menu, price, and location administration

**Enforced everywhere**

- The server is the authority on prices, totals, balances, roles, and the
  ordering deadline. A request after the cutoff is rejected even if
  the browser thought ordering was open.
- Order creation and the budget debit happen in one database transaction, so an
  order can never exist without its matching ledger entry.
- Concurrent orders cannot overspend a balance.
- Historical orders keep their own price and name snapshots, so a later menu
  price change never rewrites the past.

## Tech stack

| Layer        | Choice                                             |
| ------------ | -------------------------------------------------- |
| Language     | TypeScript (strict)                                |
| Backend      | Node.js 22 LTS, Express 5                          |
| Database     | PostgreSQL 16, run with Docker Compose             |
| Data access  | `node-postgres` with hand-written SQL              |
| Migrations   | Custom runner over `node-postgres`                 |
| Validation   | Hand-written, `server/src/utils/validation.ts`     |
| Auth         | JWT (HS256) Bearer tokens, bcrypt password hashing |
| Tests        | Vitest, Supertest                                  |
| API testing  | Postman collection with Newman                     |
| Load testing | Apache JMeter                                      |
| CI           | GitHub Actions                                     |
| Frontend     | React, Vite, TypeScript                            |

## Quick start

**Prerequisites** — Node.js 22.12+ (22.16 LTS recommended), npm 10+, Docker with
Compose. Java 17+ is needed only for the JMeter load test.

```bash
docker compose up -d db      # start PostgreSQL
npm install
cp .env.example .env
```

For a local Docker database, edit `.env` and set these values (keep the same
password as `POSTGRES_PASSWORD`):

```dotenv
DATABASE_URL=postgresql://ju_meal:ju_meal_dev_password@localhost:5432/ju_meal
DATABASE_ADMIN_URL=postgresql://ju_meal:ju_meal_dev_password@localhost:5432/postgres
DB_SSL=false
JWT_SECRET=replace-this-with-a-long-random-string-at-least-32-chars
```

Then run:

```bash
npm install                 # installs the root, shared, server and client workspaces
npm run db:migrate           # create the schema
npm run db:seed              # load fictional demo data
npm run dev:server           # API on http://localhost:4000
```

In a **second terminal**, start the frontend:

```bash
npm run dev:client           # frontend on http://localhost:5173
```

The Vite dev server proxies `/api` and `/health` to `http://localhost:4000`.
Visit `http://localhost:5173` to sign in with a seeded demo account. Use the
fictional demo credentials below. Run `npm run test` for the backend integration
tests once the test database environment is configured; `npm run verify` also
requires the root quality tools and a working PostgreSQL test database.

`GET /health` reports database connectivity. Full command reference is in
[docs/development.md](docs/development.md).

## Demo accounts

Created by `npm run db:seed`. **Fictional accounts with placeholder passwords —
change or delete them before any deployment.**

| Role    | Email               | Password          | Can do                                         |
| ------- | ------------------- | ----------------- | ---------------------------------------------- |
| Teacher | `teacher@juniv.edu` | `TeacherPass123!` | Order meals, view own budget and history       |
| Staff   | `staff@juniv.edu`   | `StaffPass123!`   | View all orders, track collection and delivery |
| Admin   | `admin@juniv.edu`   | `AdminPass123!`   | Everything, including users, budgets, menus    |

## Project structure

```text
server/              Backend — Express, TypeScript
  src/
    routes/          URL to controller mapping
    middleware/      auth, role, error handling
    controllers/     HTTP layer only
    services/        business rules, transaction boundaries
    models/          SQL and persistence
    views/           JSON response presenters
client/              Frontend — React, Vite, TypeScript
shared/              Types used by both
db/
  migrations/        numbered SQL migrations
  seeds/             fictional seed data
postman/             API collection and environments
tests/
  integration/       Vitest + Supertest suites
  load/              JMeter test plans
docs/                project documentation
docker-compose.yml   PostgreSQL service
```

## Documentation

| Document                                    | Contents                                                                          |
| ------------------------------------------- | --------------------------------------------------------------------------------- |
| [architecture.md](docs/architecture.md)     | Stack, project structure, layer design, conventions, security decisions           |
| [database.md](docs/database.md)             | Schema reference, ER diagram, transaction boundaries, migrations                  |
| [api.md](docs/api.md)                       | Endpoint contract, error format, sample requests and responses                    |
| [policies.md](docs/policies.md)             | Business rules, assumptions, and open questions for the department                |
| [development.md](docs/development.md)       | Setup, commands, testing strategy, Postman, Newman, CI, load testing, roadmap     |
| [frontend-guide.md](docs/frontend-guide.md) | Frontend structure, real API workflows, local run steps, safe feature development |
| [deployment.md](docs/deployment.md)         | CI/CD pipelines, automatic deployment to the Azure VM, HTTPS                      |

**To make a decision about how the system behaves, [docs/policies.md](docs/policies.md)
is the only document that needs department input.** The rest is implementation
detail.

## Contributing

1. Keep each change to one coherent step, and leave the API runnable.
2. Do not document a feature as complete unless it is implemented **and** covered
   by a passing test.
3. Update the relevant document in `docs/` alongside the code. A behaviour change
   without a documentation change is incomplete.

## License

Released under the licence in [LICENSE](LICENSE). Not intended for production use
with real personal data.
