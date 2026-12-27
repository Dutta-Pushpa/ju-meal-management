# Codebase audit

Audit of 27 December 2026, on branch `development` after commit `a6bf004`. The
repair plan and its status are in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md),
the test results in [TESTING_REPORT.md](TESTING_REPORT.md).

## Scope and method

- Read: the server, the shared package, migrations, the client's TypeScript,
  the deployment files and workflows, the scripts, and the main documents. The
  stylesheet, icons, older tests and Postman collections were run, not read line
  by line.
- Run: lint, type checks, unit and integration tests, the Postman collections,
  the production client build, `npm audit`, direct requests to the running API,
  and every page of the built site in a browser at 1024 and 375 pixels, with
  the content security policy of `deploy/Caddyfile`.
- Everything ran against a throwaway local PostgreSQL. **The live site and its
  Neon database were not contacted**, so nothing here was measured there.

Each finding says how it is known: **reproduced** (seen in a running system) or
**read** (follows from the code, not triggered).

## How the system fits together

```text
React client ── /api ── Caddy ── Express: routes → controllers → services → models ── PostgreSQL
```

- Money is whole minor units. A balance is the sum of ledger entries and monthly
  allocations; it is not stored.
- Orders, costs and status changes run in serializable transactions with retries.
- A request needs a valid token **and** a live session row, so sign-out works.
- SQL is parameterised everywhere that was read. React escapes all output, and
  no `dangerouslySetInnerHTML` was found. Tokens travel in a header, not a
  cookie, so classic CSRF does not apply. There are no uploads and the server
  fetches no URL, so there is no upload or SSRF surface.

## Findings

These describe the code **before** the repairs. One critical, three high, six
medium and twelve low.

### Critical

| ID   | Finding                                                                                                              | Known by   |
| ---- | -------------------------------------------------------------------------------------------------------------------- | ---------- |
| F-01 | Order and cancellation deadlines depend on the time zone of the database session. In UTC they close six hours early. | Reproduced |

At 23:16 in Dhaka, with a 23:59 deadline and a UTC session, the API answered
`ORDERING_CLOSED`. A 12:30 deadline would close at 06:30. Hosted PostgreSQL
normally runs in UTC, so the live site is probably affected; that was not
checked. All 329 server tests passed in both time zones, so no test covered it.

### High

| ID   | Finding                                                                                                                     | Known by   |
| ---- | --------------------------------------------------------------------------------------------------------------------------- | ---------- |
| S-01 | The admin key for staff and administrator registration can be guessed: 60 wrong keys in a row, none slowed down.            | Reproduced |
| S-02 | The example `ADMIN_KEY`, which is public in the repository, is accepted in production.                                      | Read       |
| S-03 | Dependencies with published vulnerabilities: `body-parser` (high, in production) and `vite` (critical, development server). | Reproduced |

S-01 matters more since anonymous registration was opened in production.
S-03: `npm run dev:client` listens on every network interface, which is the
condition the `vite` advisory describes.

### Medium

| ID   | Finding                                                                                                                                     | Known by   |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| S-04 | Trying one password on many addresses is not limited: 120 failed sign-ins from one client, all answered.                                    | Reproduced |
| F-02 | The README setup migrates and seeds the database `postgres`, while the API reads `ju_meal`.                                                 | Reproduced |
| F-03 | Bad input answers 500 instead of 4xx: NUL characters, the year 0000, a malformed `%` in a path, an unknown charset or encoding.             | Reproduced |
| F-04 | Body parsing runs before the request id and the rate limit, so rejected bodies carry no id, are not logged as requests and are not limited. | Reproduced |
| D-01 | Creating an account, a location or a dish and writing its audit row are separate writes; a failure between them leaves an unaudited change. | Read       |
| D-02 | Dish prices have no sensible limit; a dish for ৳90,071,992,547,409.91 was accepted. Every other amount stops at ৳100,000.                   | Reproduced |

### Low

| ID   | Finding                                                                                                                        | Known by   |
| ---- | ------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| S-05 | Upgrading a password hash at sign-in can overwrite a password that was changed at the same moment.                             | Read       |
| R-01 | Some routes accept ids such as `0x1` or `1e1`.                                                                                 | Reproduced |
| R-02 | The API can answer `DUPLICATE_VALUE`, a code missing from the shared list and the API document.                                | Read       |
| U-01 | An error while drawing a page leaves the whole window blank.                                                                   | Read       |
| U-02 | After registering as staff or administrator, the sign-in form is set to "Teacher", so the first sign-in is refused.            | Read       |
| U-03 | Searching orders by teacher sends one request per letter, although the comment says it does not.                               | Read       |
| C-01 | The README says the project is an untested MVP and lists a `tests/` folder that does not exist.                                | Read       |
| C-02 | Unused tracked files (listed below).                                                                                           | Read       |
| C-03 | `load.yml` calls `npm run test:load`, which does not exist. The job never runs, because there is no JMeter plan either.        | Read       |
| R-03 | An order repeated with the same idempotency key but other dishes returns the first order as if it were the new one.            | Reproduced |
| R-04 | Marking every dish delivered through the dish endpoint leaves the order at `COLLECTED`. The client does not use this endpoint. | Read       |
| P-01 | Expired sessions are never removed, and database queries have no time limit.                                                   | Read       |

### Unused files

Nothing imports or mentions these. They were **not** removed:
`server/src/models/order.model.ts.tmp` (old copy), `server/src/config/env-readers.ts`,
`server/src/utils/time.ts`, and the one-off scripts `scripts/add_budget_tables.py`,
`scripts/patch_header.py` and `scripts/patch_migration.py`, which edit a migration
that no longer exists. `setup-local-db.js` and `start-server.ps1` in `scripts/`
are not referenced either, but may be in use by hand.

## Checked and found in order

- Roles: a teacher is refused on staff routes, staff on administrator routes.
- 24 role-and-page combinations drew without a browser error, an unnamed control
  or an endless loading state, and nothing scrolls sideways at 375 pixels.
- The site works under its content security policy.
- Balances under concurrent orders, refunds, price corrections and carry-forward
  are covered by existing tests, which pass.
