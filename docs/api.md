# API Reference

REST contract for the JU Meal Management System.

> **সংক্ষিপ্ত:** এই ডকুমেন্টে সব API এন্ডপয়েন্ট, তাদের ইনপুট আউটপুট এবং
> উদাহরণ দেওয়া আছে।

> **Status:** `In progress`. The endpoints below are implemented, but the sample
> payloads remain illustrative until they are checked against real responses.
> An endpoint is marked `Verified` in [development.md](development.md#roadmap)
> only after it matches this document and its tests pass.

## Conventions

**Base URL** `/api`

**Content type** `application/json` in both directions.

**Authentication** `Authorization: Bearer <accessToken>` on every protected
endpoint.

**Business dates** `YYYY-MM-DD`, always the `Asia/Dhaka` calendar date.

**Timestamps** ISO 8601 in UTC, for example `2026-10-16T06:30:00.000Z`.

**Money** Every amount is returned as two fields:

| Field             | Type      | Meaning                                          |
| ----------------- | --------- | ------------------------------------------------ |
| `amountPaisa`     | `integer` | The authoritative value. Use this for arithmetic |
| `amountFormatted` | `string`  | Display only, for example `৳150.00`              |

Clients must never compute money from `amountFormatted`.

### Success envelope

Single resource:

```json
{ "data": { "id": 1, "name": "Bot Tola" } }
```

Collection:

```json
{
  "data": [{ "id": 1 }, { "id": 2 }],
  "meta": { "total": 2 }
}
```

### Error envelope

Every failure uses the same shape:

```json
{
  "error": {
    "code": "BUDGET_INSUFFICIENT",
    "message": "Order total exceeds the available budget for this period.",
    "details": [{ "field": "items", "issue": "required" }]
  }
}
```

`code` is a stable machine-readable string. Clients branch on `code`, never on
`message`. `message` is written for a human and may be reworded. `details` is
present only for validation failures.

Internal details, stack traces, SQL fragments, and database error text are
never included.

### Status codes

| Code  | Meaning                                                                     |
| ----- | --------------------------------------------------------------------------- |
| `200` | Successful read or update                                                   |
| `201` | Resource created                                                            |
| `400` | Malformed request or failed validation                                      |
| `401` | Missing, malformed, or expired token                                        |
| `403` | Authenticated but not permitted                                             |
| `404` | Not found, or not visible to this caller                                    |
| `409` | Conflicts with existing state, for example a duplicate allocation           |
| `422` | Well-formed but semantically invalid, for example ordering after the cutoff |
| `429` | Rate limited                                                                |
| `500` | Unexpected server error                                                     |

### Defined error codes

| Code                           | Status | Meaning                                                                 |
| ------------------------------ | ------ | ----------------------------------------------------------------------- |
| `VALIDATION_ERROR`             | 400    | Request failed schema validation                                        |
| `UNAUTHORIZED`                 | 401    | No token, or the token is invalid or expired                            |
| `FORBIDDEN`                    | 403    | Role or permission does not allow this action                           |
| `NOT_FOUND`                    | 404    | Resource does not exist or is not visible to the caller                 |
| `EMAIL_ALREADY_EXISTS`         | 409    | Registration or update used an existing email                           |
| `LOCATION_ALREADY_EXISTS`      | 409    | A location with that name already exists                                |
| `LOCATION_HAS_ACTIVE_ORDERS`   | 409    | The location has orders in the current period and cannot be deactivated |
| `DUPLICATE_ALLOCATION`         | 409    | The teacher already has an allocation for this period                   |
| `BUDGET_PERIOD_ALREADY_EXISTS` | 409    | The period name is already used or its dates overlap another period     |
| `ORDERING_CLOSED`              | 422    | The cutoff for this date has passed                                     |
| `ORDERING_DISABLED`            | 422    | Ordering is disabled for this date, such as a holiday                   |
| `ITEM_UNAVAILABLE`             | 422    | A requested item is inactive or unavailable                             |
| `MIXED_LOCATIONS`              | 422    | An order contained items from more than one location                    |
| `BUDGET_INSUFFICIENT`          | 422    | Order total exceeds the available balance                               |
| `INVALID_STATUS_TRANSITION`    | 422    | The requested status change is not allowed from the current status      |
| `CUTOFF_PASSED`                | 422    | Modification attempted after the cutoff                                 |
| `ACTUAL_COST_NOTE_REQUIRED`    | 422    | Actual cost exceeds the estimate but no explanatory note was given      |
| `ACTUAL_COST_EXCEEDS_LIMIT`    | 422    | Actual cost is more than 20% above the estimate                         |
| `BUDGET_REQUEST_NOT_PENDING`   | 422    | The budget request has already been decided or withdrawn                |
| `RATE_LIMITED`                 | 429    | Too many requests                                                       |
| `VENDOR_CLOSED`                | 422    | A selected restaurant is not operating for the requested date           |
| `IDEMPOTENCY_KEY_REUSED`       | 409    | A checkout key was reused for a different cart                          |

Returning `404` rather than `403` for a resource belonging to another teacher
prevents an authenticated user from probing for the existence of other
teachers' records.

## Authentication

### `POST /api/auth/register`

Creates a user. Open registration is enabled only in the development and test
profiles. In production this endpoint requires `ADMIN`, or `STAFF` with the
`users:create` permission. Staff may create teacher accounts only.

**Auth:** none in dev/test; `ADMIN` or `STAFF` with `users:create` in production.

Request:

```json
{
  "fullName": "A. Teacher",
  "email": "teacher@juniv.edu",
  "password": "Str0ngPassw0rd!",
  "role": "TEACHER"
}
```

`201` response:

```json
{
  "data": {
    "id": 42,
    "fullName": "A. Teacher",
    "email": "teacher@juniv.edu",
    "role": "TEACHER",
    "permissions": [],
    "isActive": true,
    "createdAt": "2026-10-16T06:30:00.000Z"
  }
}
```

The response never contains `password_hash` or any part of the password.

Validation: `email` must be a valid address and must not already exist, checked
case-insensitively. `password` must be at least 12 characters and at most 72 UTF-8 bytes. bcrypt
truncates anything longer, so the byte limit is enforced rather than silently
accepted. `role` must be
one of the three defined roles.

`409 EMAIL_ALREADY_EXISTS` if the email is taken.

### `POST /api/auth/login`

**Auth:** none.

Request:

```json
{ "email": "teacher@juniv.edu", "password": "Str0ngPassw0rd!" }
```

`200` response:

```json
{
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiIs...",
    "tokenType": "Bearer",
    "expiresAt": "2026-10-16T06:45:00.000Z",
    "user": {
      "id": 42,
      "fullName": "A. Teacher",
      "email": "teacher@juniv.edu",
      "role": "TEACHER",
      "permissions": []
    }
  }
}
```

`401 UNAUTHORIZED` with a deliberately vague message when the email or password
is wrong. The endpoint does not reveal which one, to prevent account
enumeration. Rate limited per IP and per email.

### `POST /api/auth/logout`

**Auth:** bearer.

Revokes the current session and records the logout. `200` with an empty data
object.

### `GET /api/auth/me`

**Auth:** bearer.

Returns the authenticated user. Used by the frontend to restore a session and
to decide which navigation to render. `401` if the token has expired or the
user's `token_version` has changed since it was issued.

## Teacher — budget

### `GET /api/teacher/budget?period=<periodId>`

**Auth:** `TEACHER`, `STAFF`, or `ADMIN`.

Returns the signed sums from the ledger for the given period. A `TEACHER` always
receives their own budget; supplying another `teacherId` is rejected. `STAFF`
and `ADMIN` must supply `teacherId` to view a teacher's budget.

```json
{
  "data": {
    "period": { "id": 12, "name": "2026-W42", "startsOn": "2026-10-12", "endsOn": "2026-10-18" },
    "allocated": { "amountPaisa": 70000, "amountFormatted": "৳700.00" },
    "spent": { "amountPaisa": 45000, "amountFormatted": "৳450.00" },
    "refunded": { "amountPaisa": 5000, "amountFormatted": "৳50.00" },
    "adjusted": { "amountPaisa": 0, "amountFormatted": "৳0.00" },
    "available": { "amountPaisa": 30000, "amountFormatted": "৳300.00" }
  }
}
```

`available` is the sum of the ledger. It is computed, never read from a stored
column.

### `GET /api/teacher/budget/ledger?period=<periodId>`

Paginated ledger entries for the authenticated teacher, newest first. Supports
`page` (default `1`) and `perPage` (default `20`, maximum `100`). `STAFF` and
`ADMIN` must supply `teacherId`; teachers cannot override their own identity.
The response includes `meta.total`, `meta.page`, and `meta.perPage`.

### `POST /api/teacher/budget-requests`

**Auth:** `TEACHER`.

Creates a pending budget request for the authenticated teacher. The body takes
`budgetPeriodId`, `requestedAmountPaisa` (a positive amount), and a non-empty
`reason`.

```json
{ "budgetPeriodId": 12, "requestedAmountPaisa": 5000, "reason": "need extra for lab week" }
```

Returns `201` with the request in `PENDING` status. Requests are always scoped
to the caller: a teacher can only create and see their own requests.

### `GET /api/teacher/budget-requests`

**Auth:** `TEACHER`.

The authenticated teacher's own budget requests, newest first. Supports a
`status` filter (`PENDING`, `APPROVED`, `REJECTED`, `WITHDRAWN`). Each row
includes the admin's `decisionNote` (and `decidedBy` / `decidedAt`) once the
request has been decided, so teachers can see why a request was approved or
rejected.

### `POST /api/teacher/budget-requests/:id/withdraw`

**Auth:** `TEACHER` (owning teacher only).

Withdraws a still-`PENDING` request, moving it to `WITHDRAWN`. Withdrawing a
request that has already been decided or withdrawn returns
`422 BUDGET_REQUEST_NOT_PENDING`. Another teacher's request returns `404`.

## Teacher — dashboard and profile

### `GET /api/teacher/dashboard`

**Auth:** `TEACHER` only.

Returns one dashboard snapshot for the authenticated teacher. The teacher ID is
derived from the live bearer session, never from a query parameter. The response
includes the caller's profile, the active budget period containing today's
`Asia/Dhaka` date (or `null` when there is no active period), the caller's
orders for today, active restaurants and currently available menu items,
ordering cutoff context, recent ledger transactions, and recent order history.
Budget amounts are derived from the signed ledger; `spent` is net of refunds.
`utilizationPercent` is rounded and bounded to 0–100. `isLow` is true when no
more than 20% of the allocation remains.

The `ordering` object includes the configured cutoff time and timezone,
`isOpenToday`, and the next non-disabled ordering date within the next 31 days.
This is advisory UI context; order creation still enforces cutoff, disabled
dates, budget periods, item availability, and balance in the order service.

### `PATCH /api/teacher/profile`

**Auth:** `TEACHER` only.

Allows the caller to update only their own optional `department` field. Identity
comes from the authenticated session; extra fields (including a caller-supplied
`teacherId`) are rejected. Supply a string of at most 200 characters or `null`
to clear the value.

```json
{ "department": "Computer Science and Engineering" }
```

`200` returns the updated teacher profile. The initial value is `null` for
accounts without department information; the application does not infer or
invent a department.

## Locations and menus

### `GET /api/locations`

**Auth:** any authenticated user.

Returns active locations. Inactive locations are excluded.

```json
{
  "data": [
    {
      "id": 1,
      "name": "Bot Tola",
      "nameBn": "বটতলা",
      "description": "Traditional Bengali meals",
      "isActive": true
    },
    {
      "id": 2,
      "name": "Central Cafeteria",
      "nameBn": "কেন্দ্রীয় ক্যাফেটেরিয়া",
      "description": null,
      "isActive": true
    }
  ],
  "meta": { "total": 2 }
}
```

### `GET /api/locations/:id`

Single location. `404` if it does not exist or is inactive.

### `POST /api/locations`

**Auth:** `ADMIN`, or `STAFF` with the `locations:manage` permission.

```json
{ "name": "Tasty Treat", "nameBn": "টেস্টি ট্রিট", "description": "Bakery and fast food" }
```

`201` returns the created location. `409 LOCATION_ALREADY_EXISTS` if the name is
already taken (compared case-insensitively).

### `PATCH /api/locations/:id`

**Auth:** same as create. Partial update; only supplied fields change, and an
absent field is left untouched. Sending `"nameBn": null` clears it. Setting
`"isActive": false` is guarded exactly like `DELETE` below.

### `DELETE /api/locations/:id`

**Auth:** same as create.

**Soft deactivation.** Sets `is_active = false`. Returns `200`. The row is
retained because historical orders reference it, per policy P8.

Deactivating a location that still has orders in the current budget period
returns `409 LOCATION_HAS_ACTIVE_ORDERS`. Both this endpoint and `PATCH` with
`"isActive": false` apply the same guard; neither bypasses it. A location whose
only orders in the period are cancelled, or whose orders fall in a past period,
deactivates normally.

### `GET /api/locations/:id/menu`

**Auth:** any authenticated user.

Returns active and available items for an active location, ordered by category
and name. An inactive or missing location returns `404`.

```json
{
  "data": {
    "location": { "id": 1, "name": "Bot Tola" },
    "items": [
      {
        "id": 10,
        "name": "Chicken Meal",
        "description": "Rice, chicken curry, bhorta",
        "category": "lunch",
        "price": { "amountPaisa": 15000, "amountFormatted": "৳150.00" },
        "isAvailable": true
      }
    ]
  }
}
```

## Orders

### `POST /api/orders/checkout`

**Auth:** `TEACHER`.

Creates one atomic teacher checkout from items belonging to any number of
participating restaurants. The server re-prices every item, validates each
restaurant's operating day, checks the aggregate budget, and creates one
vendor-facing order per restaurant. `idempotencyKey` is generated once per
checkout attempt; retrying it returns the original consolidated result and
does not create another debit.

```json
{
  "orderDate": "2026-10-16",
  "idempotencyKey": "checkout-attempt-uuid",
  "items": [
    { "menuItemId": 10, "quantity": 1, "notes": null, "customizations": { "spice": "mild" } },
    { "menuItemId": 27, "quantity": 2, "notes": "no onion" }
  ]
}
```

The response contains `checkoutId`, `replayed`, and the complete list of
separate vendor orders. Each order retains its own restaurant, total, items,
fulfillment status, and historical price snapshots.

### `PATCH /api/orders/:id`

**Auth:** `TEACHER`, owning order only.

Replaces the item set for a confirmed vendor order before the applicable global
cutoff. The server revalidates availability and budget, writes a compensating
ledger entry for the price delta, and records the before/after item snapshots in
`order_edit_events` plus `audit_logs`. Orders that have passed the cutoff or
left `CONFIRMED` cannot be edited.

### `POST /api/orders`

**Auth:** `TEACHER`.

Request:

```json
{
  "orderDate": "2026-10-16",
  "foodLocationId": 1,
  "idempotencyKey": "a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  "items": [{ "menuItemId": 10, "quantity": 2, "notes": "less spicy" }]
}
```

`idempotencyKey` is client-generated and stable across retries of the same
checkout attempt. `orderDate` must be a valid business date covered by an active
budget period. `items` must contain 1–50 lines; quantities are limited to 100
per line. The supplied `foodLocationId` must match every active, available item.

`201` response:

```json
{
  "data": {
    "id": 501,
    "orderDate": "2026-10-16",
    "foodLocation": { "id": 1, "name": "Bot Tola" },
    "status": "CONFIRMED",
    "total": { "amountPaisa": 30000, "amountFormatted": "৳300.00" },
    "items": [
      {
        "id": 9001,
        "menuItemId": 10,
        "name": "Chicken Meal",
        "quantity": 2,
        "unitPrice": { "amountPaisa": 15000, "amountFormatted": "৳150.00" },
        "lineTotal": { "amountPaisa": 30000, "amountFormatted": "৳300.00" }
      }
    ],
    "confirmedAt": "2026-10-16T06:30:00.000Z"
  }
}
```

The total is calculated by the server from current database prices. A
client-supplied total is ignored.

Failure modes:

| Situation                             | Code                  | Status                          |
| ------------------------------------- | --------------------- | ------------------------------- |
| After the 12:00 PM Asia/Dhaka cutoff  | `ORDERING_CLOSED`     | 422                             |
| Ordering disabled for that date       | `ORDERING_DISABLED`   | 422                             |
| An item is inactive or unavailable    | `ITEM_UNAVAILABLE`    | 422                             |
| Quantity is not a positive integer    | `VALIDATION_ERROR`    | 400                             |
| Items span more than one location     | `MIXED_LOCATIONS`     | 422                             |
| Total exceeds the available balance   | `BUDGET_INSUFFICIENT` | 422                             |
| An order with this key already exists | none                  | 200, returns the original order |

The whole operation is one database transaction. If any part fails, no order,
no order items, and no ledger debit are written.

### `GET /api/orders/mine`

**Auth:** `TEACHER`.

The authenticated teacher's own orders. Supports `orderDate`, `from`, `to`,
`status`, and pagination (`page`, default `1`; `pageSize`, default `20`, maximum
`100`). Results are newest first. A teacher can never retrieve another
teacher's orders through this endpoint or through any parameter.

### `GET /api/orders/mine/:id`

Single order. `404` when the order does not belong to the caller.

Besides the item lines (original price snapshots, never rewritten), the detail
includes:

- `estimatedTotal` — the server-priced estimate debited at placement (`total`
  keeps returning the same figure for backwards compatibility).
- `actualTotal` and `actualCost` — the vendor's real charge recorded by staff
  at delivery, or `null` until delivery. `actualCost` also carries the recorded
  `note` and `recordedAt`.
- `costDifference` — `null` until an actual cost is recorded; otherwise
  `{ differs, difference, note }`, so when the actual cost differs from the
  estimate both amounts and the reason are visible.
- `cancellation` — `null` for live orders; for cancelled orders
  `{ reason, cancelledBy: { id, fullName }, cancelledAt, refund }`, where
  `refund` is the amount credited back in the ledger.
- `timeline` — the order-level status events (old/new status, actor, note,
  timestamp), oldest first.

### `POST /api/orders/:id/cancel`

**Auth:** the owning teacher before the cutoff, or staff with the
`orders:cancel` permission at any time.

```json
{ "reason": "changed my mind" }
```

`200` returns the cancelled order. The refund appears in the ledger
immediately.

A teacher attempting to cancel after the cutoff receives
`422 CUTOFF_PASSED`. A staff cancellation is recorded in `audit_logs` with the
actor, timestamp, and required reason. Only confirmed orders can be cancelled;
repeated cancellation attempts receive `422 INVALID_STATUS_TRANSITION`.

## Staff operations

All endpoints in this group reject `TEACHER` with `403 FORBIDDEN`.

### `GET /api/staff/orders?date=YYYY-MM-DD`

Orders for a date, with `locationId`, `status`, and `teacherId` filters plus
pagination (`page`, default `1`; `pageSize`, default `50`, maximum `100`).
Cancelled orders are excluded unless `status=CANCELLED` is requested.

```json
{
  "data": [
    {
      "id": 501,
      "teacher": { "id": 42, "fullName": "A. Teacher" },
      "foodLocation": { "id": 1, "name": "Bot Tola" },
      "status": "CONFIRMED",
      "total": { "amountPaisa": 30000, "amountFormatted": "৳300.00" },
      "items": [{ "name": "Chicken Meal", "quantity": 2 }]
    }
  ],
  "meta": { "total": 1, "page": 1, "pageSize": 50 }
}
```

### `GET /api/staff/orders/grouped?date=YYYY-MM-DD`

Non-cancelled orders grouped by food location, with item-level quantity sums.
This is the data source behind the collection sheet.

```json
{
  "data": {
    "date": "2026-10-16",
    "orderCount": 5,
    "locations": [
      {
        "location": { "id": 1, "name": "Bot Tola" },
        "teacherCount": 2,
        "total": { "amountPaisa": 32000, "amountFormatted": "৳320.00" },
        "itemSummary": [
          { "name": "Chicken Meal", "quantity": 2 },
          { "name": "Rice and fish", "quantity": 1 }
        ],
        "orders": [{ "id": 501, "teacherName": "A. Teacher", "items": [], "total": {} }]
      }
    ],
    "dailyTotal": { "amountPaisa": 73000, "amountFormatted": "৳730.00" }
  }
}
```

Every figure is calculated from persisted order records at request time.
Nothing is hard-coded or cached from a seed.

### `PATCH /api/staff/orders/:id/status`

**Auth:** `STAFF` or `ADMIN` with `orders:manage_status`.

```json
{ "status": "COLLECTED", "note": "collected from vendor at 12:40" }
```

Allowed transitions: `CONFIRMED → COLLECTED → DELIVERED`. Cancelling through
this endpoint requires `orders:cancel` (or `ADMIN`), a non-empty `note`, and
creates the refund. Any other combination returns `422 INVALID_STATUS_TRANSITION`.

Each transition appends an `order_status_events` row and an audit entry.

On the `DELIVERED` transition staff may record the vendor's real charge with
`actualTotalPaisa` and an optional `actualCostNote` (the generic `note` is used
as the actual-cost note when no separate one is given):

```json
{
  "status": "DELIVERED",
  "actualTotalPaisa": 1100,
  "actualCostNote": "vendor charged extra for packaging"
}
```

Rules: an actual cost above the estimate requires a note
(`422 ACTUAL_COST_NOTE_REQUIRED`); an actual cost more than 20% above the
estimate is rejected outright (`422 ACTUAL_COST_EXCEEDS_LIMIT`); exactly +20%
is allowed. A lower or equal actual cost needs no note. Recording an actual
cost on any non-delivery transition returns `422 INVALID_STATUS_TRANSITION`.
Delivery without an actual cost remains allowed. The estimate and the item
lines are never modified.

### `PATCH /api/staff/order-items/:id/status`

**Auth:** `STAFF` or `ADMIN` with `orders:manage_status`.

Item-level collection state, for when parts of an order are collected separately.
Allowed transitions are `PENDING → COLLECTED → DELIVERED`. Each change appends
an order status event and audit entry. Request body accepts `status` and an
optional `note`.

### `GET /api/staff/reports/daily?date=YYYY-MM-DD`

**Auth:** `STAFF` or `ADMIN`.

Totals and order counts by location plus the daily total, computed from
non-cancelled order records.

### `GET /api/staff/reports/budget?period=<periodId>`

**Auth:** `ADMIN`, or `STAFF` with `budgets:view`.

Per-teacher allocation, spending, refunds, signed adjustments, and remaining
balance for a period. Amounts come from the ledger.

## Administration

Every endpoint here requires `ADMIN`, or `STAFF` with the named permission.

### `POST /api/staff/budget-periods`

**Auth:** `ADMIN`, or `STAFF` with `budgets:allocate`.

Creates a budget period from `name`, `startsOn`, and `endsOn` business dates.
Rejects a duplicate name or overlapping dates with `409`.
When `budget_rollover` is enabled, positive unspent balances from the most
recent earlier period are added as `adjustment` ledger entries in the new
period. The response includes `rolledOverTeachers` and
`rolledOverAmountPaisa`. When disabled, no carryover entries are created.

### `POST /api/staff/budgets/allocations`

**Auth:** `ADMIN`, or `STAFF` with `budgets:allocate`.

```json
{ "teacherId": 42, "budgetPeriodId": 12, "amountPaisa": 70000, "reason": "weekly allocation" }
```

Creates the allocation and its matching positive ledger entry in one
transaction. `409 DUPLICATE_ALLOCATION` if the teacher already has one for that
period.

### `POST /api/staff/budgets/adjustments`

**Auth:** `ADMIN`, or `STAFF` with `budgets:adjust`.

```json
{ "teacherId": 42, "budgetPeriodId": 12, "amountPaisa": -5000, "reason": "correction" }
```

`reason` is required. Written as a signed `adjustment` ledger entry.

### `GET /api/staff/budgets/ledger?teacherId=<id>&period=<id>`

**Auth:** `ADMIN`, or `STAFF` with `budgets:view`.

Ledger entries for one teacher and period, newest first. Supports `page`
(default `1`) and `perPage` (default `20`, maximum `100`). The response includes
`meta.total`, `meta.page`, and `meta.perPage`.

### `GET /api/staff/budget-requests`

**Auth:** `ADMIN`, or `STAFF` with `budgets:decide_requests`.

The budget-request queue across teachers, newest first. Supports a `status`
filter (`PENDING`, `APPROVED`, `REJECTED`, `WITHDRAWN`).

### `PATCH /api/staff/budget-requests/:id`

**Auth:** `ADMIN`, or `STAFF` with `budgets:decide_requests`.

Decides a pending request with `decision` (`APPROVED` or `REJECTED`) and a
required `decisionNote`, which is shown to the teacher on their request list.

```json
{ "decision": "APPROVED", "decisionNote": "approved for lab week" }
```

Approval credits the requested amount to the teacher as a positive
`adjustment` ledger entry in the same transaction, using the decision note as
the ledger reason. Deciding a request that is no longer pending returns
`422 BUDGET_REQUEST_NOT_PENDING`.

### `POST /api/staff/menu-items`

**Auth:** `ADMIN`, or `STAFF` with `menu_items:manage`.

Creates a menu item for an active location. `isAvailable` defaults to `true`.

```json
{
  "foodLocationId": 1,
  "name": "Vegetable Meal",
  "description": "Rice, vegetables, and dal",
  "category": "lunch",
  "pricePaisa": 9000,
  "isAvailable": true
}
```

### `PATCH /api/staff/menu-items/:id`

**Auth:** `ADMIN`, or `STAFF` with `menu_items:manage`.

Partial update. Supports `foodLocationId`, `name`, `description`, `category`,
`pricePaisa`, `isAvailable`, and `isActive`. Setting `isActive` to `false` is
soft deactivation; setting it to `true` reactivates the item.

### `DELETE /api/staff/menu-items/:id`

**Auth:** `ADMIN`, or `STAFF` with `menu_items:manage`.

Soft-deactivates the item. Historical orders keep their price and name snapshots
regardless of menu changes.

### `PATCH /api/staff/users/:id`

**Auth:** `ADMIN`, or `STAFF` with `users:manage`.

Accepts any of `isActive`, `role`, and `permissions`. `ADMIN` can change all
three fields. Staff with `users:manage` may only activate or deactivate teacher
accounts. Every change revokes the user's active sessions and increments
`token_version`. Changes are audited. The last active administrator cannot be
deactivated or changed to another role.

```json
{ "isActive": false }
```

### `GET /api/staff/settings`, `PATCH /api/staff/settings/:key`

**Auth:** `ADMIN`, or `STAFF` with `settings:manage`.

The read endpoint returns the supported settings with their descriptions and
last update metadata. Update with `{ "value": ... }`. Supported keys and values:

- `order_cutoff_time`: 24-hour `HH:mm` string. Order placement and teacher
  cancellation evaluate this cutoff using the saved `timezone`.
- `timezone`: valid IANA timezone name, such as `Asia/Dhaka`.
- `budget_rollover`: boolean for the budget rollover policy.
- `ordering_disabled_dates`: array of up to 366 unique `YYYY-MM-DD` dates.

Each update is written to the audit log in the same transaction as the setting.
Rollover applies when a new budget period is created; changing the setting does
not recalculate existing periods.

## System

### `GET /health`

Unauthenticated liveness and readiness check. Reports database connectivity.
Returns `503` if the database is unreachable. Never exposes connection strings,
credentials, or internal error text.
