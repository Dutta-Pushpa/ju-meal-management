# Testing report

Tests of 27 December 2026, on branch `development` with the repairs of
[IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) applied and not yet committed.

Everything ran on one Windows PC against a throwaway PostgreSQL. **The live site
and its Neon database were not touched.**

## Automated checks

| Check                               | Before                | After                           |
| ----------------------------------- | --------------------- | ------------------------------- |
| Formatting                          | not run in this audit | passed                          |
| Lint, type checks                   | passed                | passed                          |
| Client tests                        | 34 passed             | 34 passed                       |
| Server tests, database session UTC  | 329 passed            | 350 passed                      |
| Server tests, session Asia/Dhaka    | 329 passed            | 350 passed                      |
| Postman collections (5)             | 145 requests passed   | 145 requests, 550 checks passed |
| Production build of the client      | passed                | passed                          |
| `npm audit --omit=dev`              | 2 vulnerable packages | 0                               |
| `npm audit`, with development tools | 30                    | 20                              |

The 21 new server tests are in `server/tests/integration/audit.test.ts`. Against
the old code, 18 of the first 19 failed, as they should; the other one covers a
database in Dhaka time, where the fault did not show. The two added later cover
more routes for the year 0000.

## Behaviour of the running API

| Request                                           | Before                | After                                 |
| ------------------------------------------------- | --------------------- | ------------------------------------- |
| Order before the deadline, database in UTC        | 422 `ORDERING_CLOSED` | 201                                   |
| Cancel before the deadline, database in UTC       | 422 `CUTOFF_PASSED`   | 200                                   |
| 60 wrong admin keys                               | 60 × 403              | 10 × 403, then 50 × 429               |
| Failed sign-ins over many addresses               | never limited         | 429 after ten times the account limit |
| Year 0000, grouped orders and daily report        | 500                   | 400                                   |
| NUL character in a name or an email               | 500                   | 400                                   |
| Malformed `%` in a path                           | 500                   | 400                                   |
| Unknown charset or encoding                       | 500                   | 415                                   |
| Unreadable JSON                                   | 400, no request id    | 400, with request id                  |
| Location id `0x1`                                 | 200                   | 400                                   |
| Dish price above ৳100,000                         | 201                   | 400                                   |
| Teacher cancels another teacher's order           | not reached           | 404                                   |
| Teacher on a staff route, staff on an admin route | 403                   | 403                                   |

The first probe after the repairs still showed a 500 for the daily report. Two
controllers had their own copy of the date check; they now use the shared one.

## In the browser

The production build, with the content security policy of `deploy/Caddyfile`:

- A wrong admin key is refused. With the right key a staff account is created,
  and the sign-in form is set to Staff.
- A teacher registers without a key and signs in.
- That teacher orders with an empty balance, sees the debt, cancels, and orders
  again. Staff collect the order, deliver it at ৳30 and correct it to ৳20. The
  teacher then sees a balance of −৳20.00.
- An administrator allocates ৳500 (balance ৳480.00), approves a budget request
  and adds a dish. A price of ৳100,000.01 is refused.
- Typing nine letters into the search on the orders page sends one request.
- With a broken server answer forced, the error page appears and its button
  brings the site back.
- After the repairs, the ten administrator pages drew without a browser error or
  sideways scrolling at desktop width and at 375 pixels. Before them, so did all
  24 role-and-page combinations at 1024 pixels.

## Not tested

- The live site, Neon, and the time zone Neon really uses.
- The Docker images, Caddy itself and the deployment workflow.
- Browsers other than the built-in Chromium, real phones and screen readers.
- Behaviour under load; the repository has no load plan.
- Printing, and changing the delivery routine and locations by clicking. Their
  API is covered by the server tests.
