# Implementation plan

Repairs for the findings in [CODEBASE_AUDIT.md](CODEBASE_AUDIT.md). The plan was
written before any source was changed; the status column is kept current.

No repair changes the database schema or the architecture. Each fix is the
smallest one that removes the cause, with a regression test where the behaviour
can be tested.

All planned repairs are implemented and verified, see
[TESTING_REPORT.md](TESTING_REPORT.md). They are not committed or deployed yet.

## Order of work

1. F-01, then S-01 to S-04 (critical and security)
2. D-01, D-02, F-03, F-04, S-05 (data and backend)
3. R-01, R-02, F-02 (integration and setup)
4. U-01 to U-03 (client)
5. C-01 (documents)

## Critical or application-breaking

### F-01 Deadlines depend on the database time zone — Critical

- **Where:** `server/src/models/order.model.ts`, `checkOrderingRules` and
  `checkCancellationRules`; used by `POST /api/orders` and `/api/orders/:id/cancel`.
- **Cause:** `now() AT TIME ZONE 'Asia/Dhaka'` has no zone and is compared with a
  value that has one, so PostgreSQL fills in the session's zone.
- **Effect:** in UTC, ordering and cancelling end six hours early.
- **Fix:** compare `now()` itself with the deadline. Not by setting the zone on
  the connection: Neon's pooled endpoint does not keep session settings reliably.
- **Risk:** in UTC, orders are accepted later than today, which is the intent.
- **Verify:** test both rules in sessions set to UTC and to Asia/Dhaka.

## Functional

### F-02 Setup uses two databases — Medium

- **Where:** `README.md`, `.env.example`, `db/migrate.ts` `resolveConnectionString`.
- **Cause:** the local example of `DATABASE_ADMIN_URL` names `postgres`.
- **Effect:** a new checkout migrates one database and runs on another, empty one.
- **Fix:** correct the examples; treat an empty `DATABASE_ADMIN_URL` as absent.
- **Risk:** none for existing `.env` files, which are not touched.
- **Verify:** unit test for the empty value; migrate with the documented values.

## Routing and API

### F-03 Bad input answers 500 — Medium

- **Where:** `server/src/middleware/error-handler.ts`, `utils/validation.ts`
  `requireIsoDate`.
- **Cause:** only parser errors named `entity.*` and three database codes are
  recognised; the year 0000 passes validation but not PostgreSQL.
- **Effect:** misleading errors, and false alarms in the log.
- **Fix:** recognise the parser's other 4xx errors, malformed paths and
  PostgreSQL's "character not allowed" codes; refuse the year 0000. Added during
  verification: the order and report controllers had their own copies of the date
  check and now use the shared one.
- **Risk:** hiding real faults. Only codes that input alone can cause are added.
- **Verify:** one request per case.

### F-04 Parsing before request id and rate limit — Medium

- **Where:** `server/src/app.ts`.
- **Fix:** request id, then rate limit, then parsing.
- **Risk:** the sign-in limit reads the body, but it runs later, in the router.
- **Verify:** a malformed body gets an `X-Request-Id` and uses up the limit.

### R-01 Loose ids — Low

- **Where:** `budget-request`, `location` and `menu` controllers.
- **Fix:** use the existing `readPathId`. **Verify:** `0x1` answers 400.

### R-02 Undocumented error code — Low

- **Where:** `shared/src/index.ts`, `docs/api.md`. **Fix:** add `DUPLICATE_VALUE`.
- **Verify:** type check.

## Database and data integrity

### D-01 Change and audit row are not atomic — Medium

- **Where:** `registerUser`, `createLocation`, `createMenuItem`, `updateMenuItem`,
  `deactivateMenuItem`.
- **Fix:** one transaction, with the existing `withTransaction`.
- **Risk:** none known; passwords are hashed before the transaction starts.
- **Verify:** make the audit write fail and check that nothing was stored.

### D-02 No limit on prices — Medium

- **Where:** `menu.controller.ts`, `order.controller.ts`
  (`alternativeUnitPriceMinor`), `client/src/pages/admin/MenusPage.tsx`.
- **Fix:** the ৳100,000 limit of all other amounts, in both places.
- **Risk:** a stored price above it stays, but cannot be entered again.
- **Verify:** the limit is accepted, one more is refused.

## Security

### S-01 Admin key can be guessed — High

- **Where:** `POST /api/auth/register`, `auth.service.ts` `registerUser`.
- **Fix:** limit wrong keys per address like sign-ins, limit anonymous
  registrations per address (100 per window), and compare in constant time.
- **Risk:** a campus shares one address. Only wrong keys count towards the strict
  limit, and it never blocks teachers or a signed-in administrator.
- **Verify:** wrong keys end in 429 while a teacher can still register.

### S-02 Example key accepted in production — High

- **Where:** `server/src/config/env.ts`, `server.ts`.
- **Fix:** in production, ignore the example key and log a warning. The server
  still starts, so a deployment with this mistake stays online.
- **Risk:** such a deployment can no longer register staff with that key; a
  signed-in administrator still can.
- **Verify:** unit test of the configuration.

### S-03 Vulnerable dependencies — High

- **Where:** `package-lock.json`. **Fix:** `npm audit fix`, without `--force`.
- **Risk:** minor updates; the whole test run repeats afterwards.
- **Verify:** `npm audit --omit=dev` is clean.
- **Left:** 20 advisories in development tools. npm only offers to repair them with
  breaking changes. None of these packages is installed in production.

### S-04 Password spraying — Medium

- **Where:** `auth.routes.ts`. **Fix:** a second limit on failed sign-ins per
  client address, ten times the limit per account.
- **Risk:** shared addresses, hence the generous number. Success is not counted.
- **Verify:** failures over many addresses end in 429.

### S-05 Hash upgrade can undo a password change — Low

- **Where:** `users.updatePasswordHash`. **Fix:** update only if the stored hash
  is still the one that was checked. **Verify:** test with a stale hash.

## UI, UX and accessibility

- **U-01 Blank page — Low.** `client/src/main.tsx`. Add an error boundary with a
  message and a reload button. Verify in the browser.
- **U-02 Wrong role after registering — Low.** `client/src/App.tsx`. Preselect the
  registered role. Verify in the browser.
- **U-03 A request per letter — Low.** `client/src/pages/OrdersPage.tsx`. Wait
  300 ms after the last letter. Verify by counting requests.

## Documents

- **C-01 — Low.** Correct the status, structure and limits in `README.md`.

## Not planned, with the reason

| ID   | Reason                                                                                                                   |
| ---- | ------------------------------------------------------------------------------------------------------------------------ |
| C-02 | Deleting files is the owner's decision.                                                                                  |
| C-03 | The job does nothing today. It needs a load plan, or should be removed.                                                  |
| R-03 | The client makes a new key whenever the cart changes. Refusing a mismatch would change the API contract.                 |
| R-04 | What the endpoint should do is undecided, and nothing uses it.                                                           |
| P-01 | Removing sessions deletes data and needs a retention rule. Neon's pooled endpoint may refuse a time limit at connection. |

## Status

| ID   | Severity | Status |
| ---- | -------- | ------ |
| F-01 | Critical | Done   |
| S-01 | High     | Done   |
| S-02 | High     | Done   |
| S-03 | High     | Done   |
| S-04 | Medium   | Done   |
| F-02 | Medium   | Done   |
| F-03 | Medium   | Done   |
| F-04 | Medium   | Done   |
| D-01 | Medium   | Done   |
| D-02 | Medium   | Done   |
| S-05 | Low      | Done   |
| R-01 | Low      | Done   |
| R-02 | Low      | Done   |
| U-01 | Low      | Done   |
| U-02 | Low      | Done   |
| U-03 | Low      | Done   |
| C-01 | Low      | Done   |
