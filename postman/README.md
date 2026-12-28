# Postman tests

The repository keeps the original five phase collections for CI and adds seven
focused, named collections for running the requested concerns independently.
All are Postman Collection v2.1 files and can be imported with the shared
environment.

| Collection                   | Run it alone with              | Covers                                                                     |
| ---------------------------- | ------------------------------ | -------------------------------------------------------------------------- |
| `phase-3-authentication`     | `npm run test:api -- phase3`   | Registration, sign-in, JWT, valid/invalid/missing tokens, roles            |
| `phase-4-locations`          | `npm run test:api -- phase4`   | Create, read all, read by id, update, delete                               |
| `phase-5-menu-budget-orders` | `npm run test:api -- phase5`   | Menu, monthly budget, orders, cancelling, budget requests                  |
| `phase-6-staff-operations`   | `npm run test:api -- phase6`   | Collecting and delivering, daily report, settings, users, delivery routine |
| `security`                   | `npm run test:api -- security` | Security headers, CORS, injection, limit on sign-in attempts               |

### Focused collections

| Collection file                                        | Covers                                                                                              |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `authorization-authentication.postman_collection.json` | Registration, sign-in, temporary passwords, JWT acceptance/rejection, logout and session revocation |
| `rbac.postman_collection.json`                         | ADMIN, STAFF and TEACHER allow/deny checks                                                          |
| `crud-operations.postman_collection.json`              | Food-location create, read, update and delete, including validation and authorization failures      |
| `rate-limiting.postman_collection.json`                | Failed sign-in throttling and recovery for another valid user                                       |
| `cors.postman_collection.json`                         | Allowed and untrusted origins                                                                       |
| `security-headers-helmet.postman_collection.json`      | Helmet CSP, referrer, content-type and framework-disclosure headers                                 |
| `load-testing.postman_collection.json`                 | Read-only hot-path load run with response-time assertion                                            |

The focused files are intentionally derived from the already-tested phase and
security flows rather than introducing an unverified second implementation.

## Run in the Postman app

1. Start the test API and leave it running. It uses its own test database and
   fills it with demo data:

   ```bash
   npm run test:api:serve
   ```

2. In Postman choose **Import** and select the collection file(s) you need from
   `postman/collections` plus `postman/JU-Meal.local.postman_environment.json`.
3. Choose the environment **JU Meal — local and CI** at the top right.
4. Open a collection, choose **Run**, then **Run collection**. Keep the order of
   the requests.
5. Press `Ctrl+C` in the terminal when you are done.

To send one request by itself, first send the requests above it in the same
collection: they sign in and create the data it needs. If port 4000 is taken,
stop the development API first.

## Run with Newman

```bash
npm run test:api:local              # does everything: database, API, tests, stop
npm run test:api:local -- phase4    # the same for one collection
npm run test:api                    # tests only, against an API that is already running
```

Both exit with an error when a check fails. Reports are written to
`newman-report/` as JSON and as JUnit XML. In GitHub Actions the job
**API collection (Newman)** runs `npm run test:api` on every push and pull
request.

## Run the load collection

1. Start the test API and import `load-testing.postman_collection.json` with the
   shared environment.
2. Run `00 Check the server` and `01 Authenticate once` once.
3. In the Collection Runner, select only `02 Hot path — run this request
repeatedly > Read locations`, choose the iteration count and set
   `maxResponseTimeMs` to the agreed service-level objective.
4. Do not include the login request in the repeated run: login is deliberately
   rate limited, and repeating it would measure the authentication guard rather
   than the read endpoint.

The collection does not claim a target requests-per-second value because Postman
Runner throughput depends on the runner and network. Use a dedicated load tool
for fixed concurrency or RPS requirements.

## Which database is used

The tests write data, so they never use the database the website uses:

- `test:api:serve` and `test:api:local` use `TEST_DATABASE_URL` from `.env`. If it
  is not set they use a database called `ju_meal_test` on the same server as
  `DATABASE_URL`. **Everything in that test database is replaced at each start.**
- To stay on your own computer, start `docker compose up -d db` and add this to
  `.env`:

  ```bash
  TEST_DATABASE_URL=postgresql://ju_meal:ju_meal_dev_password@localhost:5432/ju_meal_test
  ```

- The first request of each collection stops the run if the API does not report
  `NODE_ENV=test`. Set `allowNonTestServer` to `true` in the environment
  (`ALLOW_NON_TEST_SERVER=true` for `npm run test:api`) only for a database you
  can throw away.

## Pre-conditions and post-conditions

Checks whose name starts with `pre:` or `post:` show which is which in the results.

| When                 | What is checked                                                                                                                                        | Where                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| Before the run       | API healthy, database reachable, test server; values of earlier runs are forgotten                                                                     | Request `Health`                                  |
| Before every request | Every `{{value}}` it uses exists. If not, the check fails and the request is not sent                                                                  | **Scripts > Pre-request** of the collection       |
| After every request  | The status code, and for a refusal the exact error code                                                                                                | **Scripts > Post-response** of the request        |
| After every request  | Documented answer format, no server error, no password hash                                                                                            | **Scripts > Post-response** of the collection     |
| After a change       | A second request, named `Check: ...` or `Read ...`, reads the data back: it was really stored, a refused request changed nothing, the balance is exact | The next request                                  |
| At the end           | What the run created is deleted or deactivated, and changed settings are put back. The demo accounts are not changed                                   | Folder `99 Clean up`, or the last step of a topic |

Every run has its own number (`runId`) in names and emails, so the collections
can be run again and again and in any order.

## Lab tasks

| Lab task                                    | Collection and folder                                       |
| ------------------------------------------- | ----------------------------------------------------------- |
| Security headers with Helmet                | `security` > 02                                             |
| CORS with a list of allowed addresses       | `security` > 02                                             |
| Input checks, injection                     | `security` > 03, and the "is refused" requests everywhere   |
| Rate limiting on sign-in                    | `security` > 04                                             |
| Registration, input checks, duplicate email | `phase-3` > 01                                              |
| Sign-in and JWT                             | `phase-3` > 02                                              |
| Valid, invalid and missing tokens           | `phase-3` > 03                                              |
| Different roles                             | `phase-3` > 04, and the "refused" requests in phases 4 to 6 |
| CRUD: create, read, update, delete          | `phase-4` > 02 to 05                                        |
| Newman on the command line and in CI        | `npm run test:api`, `.github/workflows/ci.yml`              |

The collections are kept small on purpose. They call 34 of the 61 endpoints: the
ones the lab tasks and the main flows need. The others, mostly lists, histories
and variants such as the monthly report or collecting many orders at once, are
left to the server tests in `server/tests`.

Not covered here: HTTPS with a redirect, because the API serves plain HTTP; an
expired token, which needs the server's secret and is tested in
`server/tests/unit/token.test.ts`; and destructive load testing. The named load
collection is read-only and is intended for the Postman Collection Runner.

## The environment file

It holds the address of the API, the allowed web address and the three demo
accounts that `db/seed.ts` creates. The passwords are the public demo passwords
and work only on seeded data. Never put a real password in this file. Tokens and
ids are added by the scripts while a collection runs.

`npm run test:api` accepts `API_BASE_URL`, `ALLOWED_ORIGIN`, and `ADMIN_`,
`STAFF_` and `TEACHER_` with `EMAIL` or `PASSWORD` to use other values.

## If something fails

| Message                                       | Reason                                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `pre: this is a test server` fails            | The API runs for development. Start it with `npm run test:api:serve`                        |
| `pre: everything this request needs is ready` | An earlier request failed, or no environment is chosen. The first failure is the one to fix |
| Status `429` on sign-in                       | Too many wrong passwords. Wait one minute (15 on an API not started by the commands above)  |
| `ECONNREFUSED`                                | The API is not running, or uses another port than `baseUrl`                                 |

## Add a request

Add it in Postman to the folder it belongs to, give it a check for the status
code, and follow a change with a `Check: ...` request. The shared pre- and
post-conditions apply by themselves. Export the collection (v2.1) over the old
file and run `npx prettier --write postman`.
