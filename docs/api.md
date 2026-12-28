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
| `amountMinor`     | `integer` | The authoritative value. Use this for arithmetic |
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
    "message": "Order total exceeds the available budget for this month.",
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

| Code                           | Status | Meaning                                                               |
| ------------------------------ | ------ | --------------------------------------------------------------------- |
| `VALIDATION_ERROR`             | 400    | Request failed schema validation                                      |
| `UNAUTHORIZED`                 | 401    | No token, or the token is invalid or expired                          |
| `FORBIDDEN`                    | 403    | The role does not allow this action                                   |
| `PASSWORD_CHANGE_REQUIRED`     | 403    | An administrator chose the password; the user must replace it first   |
| `NOT_FOUND`                    | 404    | Resource does not exist or is not visible to the caller               |
| `EMAIL_ALREADY_EXISTS`         | 409    | Registration or update used an existing email                         |
| `LOCATION_ALREADY_EXISTS`      | 409    | A location with that name already exists                              |
| `LOCATION_HAS_ACTIVE_ORDERS`   | 409    | The location has undelivered orders for today or later                |
| `DUPLICATE_ALLOCATION`         | 409    | The teacher already has an allocation for this calendar month         |
| `DUPLICATE_VALUE`              | 409    | Another record already uses a value that must be unique               |
| `REQUEST_ALREADY_PENDING`      | 409    | The teacher already has a request of this type waiting for a decision |
| `BUDGET_PERIOD_ALREADY_EXISTS` | 409    | The period name is already used or its dates overlap another period   |
| `ORDERING_CLOSED`              | 422    | The cutoff for this date has passed                                   |
| `ITEM_UNAVAILABLE`             | 422    | A requested item is inactive or unavailable                           |
| `BUDGET_INSUFFICIENT`          | 422    | The order costs more than the teacher may spend now                   |
| `BALANCE_WOULD_BE_NEGATIVE`    | 422    | A correction would push the balance below zero and was not confirmed  |
| `INVALID_STATUS_TRANSITION`    | 422    | The requested status change is not allowed from the current status    |
| `CUTOFF_PASSED`                | 422    | Modification attempted after the cutoff                               |
| `RATE_LIMITED`                 | 429    | Too many requests                                                     |

Returning `404` rather than `403` for a resource belonging to another teacher
prevents an authenticated user from probing for the existence of other
teachers' records.

## Authentication

### `POST /api/auth/register`

Creates a user. One email address belongs to one account, and one account has
one role.

**Auth:** `ADMIN`. Teachers and staff cannot sign up; an administrator creates
their accounts. Without a token the only role accepted is `ADMIN`, and only with
`adminKey` matching the server's `ADMIN_KEY`. Anything else answers `403`.

Without a token, refused attempts are limited like failed sign-ins and answer
`429`.

An account an administrator creates starts with `mustChangePassword: true`: until
the person replaces the password, every other endpoint answers
`403 PASSWORD_CHANGE_REQUIRED`.

Request:

```json
{
  "fullName": "A. Teacher",
  "email": "teacher@juniv.edu",
  "password": "Str0ngPassw0rd!",
  "role": "TEACHER",
  "phone": "01712-345678"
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
    "phone": "01712-345678",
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
one of the three defined roles. `designation` is optional text of at most 200
characters, such as `"Associate Professor"`. `phone` is optional: 7 to 20 digits,
spaces and dashes, with an optional leading `+`.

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
enumeration. Failed attempts are rate limited per IP and email, and, ten times
as generously, per IP over all emails.

### `POST /api/auth/logout`

**Auth:** bearer.

Revokes the current session and records the logout. `200` with an empty data
object.

### `POST /api/auth/password`

**Auth:** bearer. Body: `{ "currentPassword": "...", "newPassword": "..." }`.

Changes the caller's own password, ends their other sessions and returns a new
session in the same shape as login. Rate limited per user.

### `GET /api/auth/me`

**Auth:** bearer.

Returns the authenticated user. Used by the frontend to restore a session and
to decide which navigation to render. `401` if the token has expired or the
user's `token_version` has changed since it was issued.

## Teacher — budget

Budgets are planned per calendar month (Asia/Dhaka time). `year` and `month`
default to the current Dhaka month when both are omitted; supplying only one of
them is a `400`.

### `GET /api/teacher/budget?year=2026&month=10`

**Auth:** `TEACHER`, `STAFF`, or `ADMIN`.

Returns the teacher's budget summary for one month. A `TEACHER` always receives
their own budget; supplying another `teacherId` is rejected. `STAFF` and `ADMIN`
must supply `teacherId` to view a teacher's budget.

```json
{
  "data": {
    "year": 2026,
    "month": 10,
    "period": {
      "id": "2026-10",
      "name": "October 2026",
      "startsOn": "2026-10-01",
      "endsOn": "2026-10-31"
    },
    "hasAllocation": true,
    "allocated": { "amountMinor": 70000, "amountFormatted": "৳700.00" },
    "cashAdded": { "amountMinor": 3000, "amountFormatted": "৳30.00" },
    "adjusted": { "amountMinor": 0, "amountFormatted": "৳0.00" },
    "carryForward": { "amountMinor": 12000, "amountFormatted": "৳120.00" },
    "spent": { "amountMinor": 45000, "amountFormatted": "৳450.00" },
    "refunded": { "amountMinor": 5000, "amountFormatted": "৳50.00" },
    "available": { "amountMinor": 45000, "amountFormatted": "৳450.00" },
    "debtAllowance": { "amountMinor": 0, "amountFormatted": "৳0.00" },
    "orderLimit": null
  }
}
```

`orderLimit` is the most the next order may cost, or `null` when there is no
limit. It is `0` while the balance is below zero, unless the teacher has a debt
allowance.

`available = carryForward + allocated + cashAdded + adjusted − spent + refunded`. The
carry-forward is computed from earlier months' ledger activity (positive
remaining balances roll into the month; a negative remaining balance rolls in
as a negative carry-forward). It is computed, never read from a stored column.
`period` is a presentation label derived from `year`/`month`, not a legacy
budget period record.

### `GET /api/teacher/budget/ledger?year=2026&month=10`

Paginated ledger entries of the authenticated teacher for one month, newest
first. Supports `page` (default `1`) and `perPage` (default `20`, maximum
`100`). `STAFF` and `ADMIN` must supply `teacherId`; teachers cannot override
their own identity. The response includes `meta.total`, `meta.page`, and
`meta.perPage`.

> Legacy: `GET /api/teacher/budget-periods` still returns the old budget-period
> records, but the UI no longer uses it. Monthly planning replaced budget
> periods.

### `POST /api/teacher/budget-requests`

**Auth:** any authenticated role; the request belongs to the signed-in user.

Body: `{ "requestType": "budget_increase" | "debt_allowance", "amountMinor": <positive integer>, "reason": "<text>" }`.
Creates a pending budget request for an administrator to review. Returns `201`
with the created request, or `409 REQUEST_ALREADY_PENDING` while an earlier
request of the same type is undecided.

### `GET /api/teacher/budget-requests?page=1&perPage=20&status=pending`

The signed-in teacher's own requests, newest first, each with `status`
(`pending` | `approved` | `rejected`), `amount`, `reason`, and — once decided —
`decidedBy` and `decidedAt`.

## Locations and menus

### `GET /api/locations`

**Auth:** any authenticated user.

Returns active locations. Inactive locations are excluded.

### `GET /api/locations/manage/all`

**Auth:** `ADMIN`, or `STAFF` with `locations:manage`.

Returns the management directory, including soft-deactivated locations. The
response includes the active-state field so authorized users can reactivate or
deactivate a location without a browser-maintained copy of the directory.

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

**Auth:** `ADMIN`. Staff may read every location, including inactive ones, at
`GET /api/locations/manage/all`, but cannot change them.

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

Deactivating a location that still has undelivered orders for today or a later
date returns `409 LOCATION_HAS_ACTIVE_ORDERS`. Both this endpoint and `PATCH`
with `"isActive": false` apply the same guard; neither bypasses it. Delivered,
cancelled and past orders do not block it.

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
        "price": { "amountMinor": 15000, "amountFormatted": "৳150.00" },
        "isAvailable": true
      }
    ]
  }
}
```

## Orders

### `POST /api/orders`

**Auth:** `TEACHER`.

Request:

```json
{
  "orderDate": "2026-10-16",
  "idempotencyKey": "a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  "items": [
    { "menuItemId": 10, "quantity": 2, "notes": "less spicy" },
    { "menuItemId": 57, "quantity": 1 }
  ]
}
```

`idempotencyKey` is client-generated and stable across retries of the same
checkout attempt. `orderDate` must be a valid business date; the debit is booked
to its month. `items` must contain 1–50 lines; quantities are limited to 100 per
line. The dishes may come from any number of active locations and become one
order with one debit. If one of them is unavailable, nothing is ordered.

An order may cost more than the balance while the balance is not below zero.
After it, orders are refused with `BUDGET_INSUFFICIENT` until the debt is
covered. See policy P4.

Optionally the teacher may declare a fallback dish:
`alternativeItemName` (string) and `alternativeUnitPriceMinor` (positive
integer). Both must be sent together. This records what the teacher accepts if
their first choice is unavailable; the estimated total is still debited at
placement and settled against the actual delivered cost later.

`201` response:

```json
{
  "data": {
    "id": 501,
    "orderDate": "2026-10-16",
    "foodLocations": [{ "id": 1, "name": "Bot Tola" }],
    "status": "CONFIRMED",
    "total": { "amountMinor": 30000, "amountFormatted": "৳300.00" },
    "items": [
      {
        "id": 9001,
        "menuItemId": 10,
        "name": "Chicken Meal",
        "quantity": 2,
        "unitPrice": { "amountMinor": 15000, "amountFormatted": "৳150.00" },
        "lineTotal": { "amountMinor": 30000, "amountFormatted": "৳300.00" },
        "cost": { "amountMinor": 30000, "amountFormatted": "৳300.00" },
        "status": "PENDING",
        "foodLocation": { "id": 1, "name": "Bot Tola" }
      }
    ],
    "confirmedAt": "2026-10-16T06:30:00.000Z"
  }
}
```

The total is calculated by the server from current database prices. A
client-supplied total is ignored. `lineTotal` is the menu price; `cost` is what is
charged, which differs once staff have recorded another price. `total` is always
the sum of the costs.

Failure modes:

| Situation                             | Code                  | Status                                                               |
| ------------------------------------- | --------------------- | -------------------------------------------------------------------- |
| After the 12:00 PM Asia/Dhaka cutoff  | `ORDERING_CLOSED`     | 422                                                                  |
| An item is inactive or unavailable    | `ITEM_UNAVAILABLE`    | 422                                                                  |
| Quantity is not a positive integer    | `VALIDATION_ERROR`    | 400                                                                  |
| Total exceeds what may be spent now   | `BUDGET_INSUFFICIENT` | 422                                                                  |
| `BALANCE_WOULD_BE_NEGATIVE`           | 422                   | A correction would push the balance below zero and was not confirmed |
| An order with this key already exists | none                  | 200, returns the original order                                      |

The whole operation is one database transaction. If any part fails, no order,
no order items, and no ledger debit are written. Simultaneous orders from one
teacher are applied one after another, so a double submission with the same key
returns the original order.

Carried-forward money that an order in a later month has already used is not
available to an earlier month, so the amount that can be ordered may be lower
than the balance shown for that month.

### `GET /api/orders/mine`

**Auth:** `TEACHER`.

The authenticated teacher's own orders. Supports `orderDate`, `from`, `to`,
`status`, and pagination (`page`, default `1`; `pageSize`, default `20`, maximum
`100`). Results are newest first. A teacher can never retrieve another
teacher's orders through this endpoint or through any parameter.

### `GET /api/orders/mine/:id`

Single order. `404` when the order does not belong to the caller.

### `GET /api/orders/deadlines`

**Auth:** any signed-in user. Today's limits, in Dhaka time:
`{ "data": { "orderBy": "12:30", "cancelBy": "13:00" } }`.

### `POST /api/orders/:id/cancel`

**Auth:** the owning teacher before the cutoff, or `STAFF`/`ADMIN` at any time.

```json
{ "reason": "changed my mind" }
```

`200` returns the cancelled order. The refund appears in the ledger
immediately.

A teacher attempting to cancel after the cutoff receives
`422 CUTOFF_PASSED`. A staff cancellation is recorded in `audit_logs` with the
actor, timestamp, and required reason. Only confirmed orders of which nothing has
been collected can be cancelled;
repeated cancellation attempts receive `422 INVALID_STATUS_TRANSITION`.

### Undelivered orders

No request is involved: the server cancels and refunds orders that are not
`DELIVERED` when their day ends in Dhaka. It checks just after midnight, every ten
minutes, and when it starts. The refund goes to the month the order was charged
to and has `createdBy: null`; the audit action is `order.cancelled_automatically`.

Every order carries `cancellation`: `null`, or
`{ "at": "...", "reason": "...", "automatic": true }`.

## Staff operations

All endpoints in this group reject `TEACHER` with `403 FORBIDDEN`.

### `GET /api/staff/orders`

Orders of one day (`date`) or a range (`from` and `to`, at most 92 days), today
when neither is given. Filters: `search` (teacher name), `locationId`, `status`,
`teacherId`. Paging: `page` (default `1`), `pageSize` (default `50`, maximum
`100`). Cancelled orders are left out unless `status=CANCELLED`.

```json
{
  "data": [
    {
      "id": 501,
      "teacher": { "id": 42, "fullName": "A. Teacher" },
      "foodLocations": [{ "id": 1, "name": "Bot Tola" }],
      "orderDate": "2026-10-16",
      "status": "DELIVERED",
      "total": { "amountMinor": 32000, "amountFormatted": "৳320.00" },
      "orderedTotal": { "amountMinor": 30000, "amountFormatted": "৳300.00" },
      "alternativeItemName": null,
      "alternativeUnitPrice": null,
      "items": [
        {
          "id": 9001,
          "name": "Chicken Meal",
          "quantity": 2,
          "unitPrice": { "amountMinor": 15000, "amountFormatted": "৳150.00" },
          "lineTotal": { "amountMinor": 30000, "amountFormatted": "৳300.00" },
          "cost": { "amountMinor": 32000, "amountFormatted": "৳320.00" },
          "status": "DELIVERED",
          "foodLocation": { "id": 1, "name": "Bot Tola" },
          "notes": null
        }
      ],
      "confirmedAt": "2026-10-16T04:10:00.000Z",
      "deliveredAt": "2026-10-16T07:20:00.000Z",
      "deliveredBy": "Demo Staff"
    }
  ],
  "meta": {
    "total": 1,
    "page": 1,
    "pageSize": 50,
    "totalAmount": { "amountMinor": 32000, "amountFormatted": "৳320.00" }
  }
}
```

`total` is what the teacher is charged now, `orderedTotal` what the order cost
when it was placed. `meta.totalAmount` covers every matching order, not just the
page; with `locationId` it adds up only the dishes from that location.

### `GET /api/staff/orders/grouped?date=YYYY-MM-DD`

Non-cancelled orders of a day grouped by food location: the daily operations
page and the collection list. Each location carries `teacherCount`, `total`,
`progress` (`toCollect`, `toDeliver`, `delivered` order counts), `itemSummary`
(`name`, `quantity`, and `toCollect`, the part not collected yet) and its
`orders`, in the shape above plus `teacherName`, `stage` and `costHere`.

An order with dishes from two locations is listed at both. `items` always holds
the whole order; `stage`, `costHere` and the figures of the location are only
about the dishes from there. The day has `date`, `orderCount`, `progress` and
`dailyTotal`, in which every order counts once.

### `POST /api/staff/orders/collect`

Body: `{ "date": "2026-10-16", "locationId": 1 }`. Marks every dish that is
waiting at one location as collected. An order moves to `COLLECTED` with its last
dish. Returns `{ "collected": 5, "skipped": 0 }`; skipped
orders were changed by somebody else in the meantime.

### `PATCH /api/staff/orders/:id/cost`

Body: `{ "items": [{ "id": 9001, "actualCostMinor": 27500 }], "reason": "price of chicken went up" }`.

Corrects what dishes really cost. `actualCostMinor` is for the whole line, not one
portion, and may be `0`. Dishes left out keep their cost. Possible once a dish has
been collected, and also after delivery; before that, or for a cancelled order,
the answer is `422 INVALID_STATUS_TRANSITION`.

The server adds up the new total. The difference is taken from, or given back to,
the teacher's balance in the month of the order, with the dishes and the reason in
the ledger and an audit entry. The balance may go below zero.

### `PATCH /api/staff/orders/:id/status`

**Auth:** `STAFF` or `ADMIN`.

```json
{ "status": "COLLECTED", "note": "collected from vendor at 12:40" }
```

Allowed transitions: `CONFIRMED → COLLECTED → DELIVERED`. Cancelling through
this endpoint requires a non-empty `note` and creates the refund. Any other
combination returns `422 INVALID_STATUS_TRANSITION`.

`COLLECTED` may carry a `locationId` to collect only the dishes from there. The
returned `status` stays `CONFIRMED` until every dish has been collected.

When delivering, the staff member may settle the real cost of dishes:

```json
{
  "status": "DELIVERED",
  "items": [{ "id": 9001, "actualCostMinor": 27500 }],
  "alternativeItemName": "Beef Tehari",
  "note": "chicken unavailable"
}
```

Both fields are optional. `items` works as in `/cost`, with `note` as the reason.
`alternativeItemName` records what was served instead. Omitting both delivers the
order at the cost recorded so far.

The order's items move to the same status, except those already further ahead.
Each transition appends an `order_status_events` row for the order and for every
item that changed, and one audit entry.

### `PATCH /api/staff/order-items/:id/status`

**Auth:** `STAFF` or `ADMIN`.

Item-level collection state, for when parts of an order are collected separately.
Allowed transitions are `PENDING → COLLECTED → DELIVERED`. Each change appends
an order status event and audit entry. Request body accepts `status` and an
optional `note`.

### `GET /api/staff/reports/daily?date=YYYY-MM-DD`

**Auth:** `STAFF` or `ADMIN`.

Totals and order counts by location plus the daily total, computed from
non-cancelled order records. The response also carries a `statusSummary`
object with per-status counts for every order of the date (including
cancelled ones) and the spending on delivered orders. `pending` counts orders
waiting for collection (`CONFIRMED`) and `processing` those already `COLLECTED`;
the monthly report uses the same meaning. `onDuty` says who delivers that day, in
the shape of a routine day:

```json
{
  "data": {
    "date": "2026-10-28",
    "statusSummary": {
      "total": 12,
      "pending": 2,
      "processing": 4,
      "delivered": 5,
      "cancelled": 1,
      "spendingOnDelivered": { "amountMinor": 95000, "amountFormatted": "৳950.00" }
    },
    "locations": [
      {
        "location": { "id": 1, "name": "Cafeteria" },
        "orderCount": 10,
        "total": { "amountMinor": 180000, "amountFormatted": "৳1800.00" }
      }
    ],
    "dailyTotal": { "amountMinor": 180000, "amountFormatted": "৳1800.00" }
  }
}
```

### `GET /api/staff/reports/monthly?year=2026&month=10`

**Auth:** `ADMIN`.

The six months ending at the given month (default: the current Dhaka month).
Each month has `totals` (the totals of the monthly budget table plus `orders`
and `cancelled`) and `teachers`: a row of the monthly budget table plus `orders`,
the counts by status with `deliveredSpending`. Both come from the same query as
the budget page, so the two always agree.

### `GET /api/staff/reports/budget?period=<periodId>` (legacy)

**Auth:** `ADMIN`. Per-teacher figures for an old budget period, kept for
historical reporting only.

## Delivery routine

A weekly routine says who delivers on each weekday; a single date can be changed
without touching the week. Changing the week never rewrites days that have
passed. Weekdays are numbered from `0` (Sunday).

### `GET /api/delivery/routine?from=2026-10-16&to=2026-10-29`

**Auth:** any signed-in user. Default: today and the next 13 days; at most 62.
`phone` is the number to call about a meal, or `null`. Email addresses are left out.

```json
{
  "data": {
    "week": [
      {
        "weekday": 0,
        "staff": { "id": 2, "fullName": "Demo Staff", "phone": "01700-000001", "isActive": true }
      }
    ],
    "days": [
      {
        "date": "2026-10-16",
        "weekday": 5,
        "staff": null,
        "isOverride": true,
        "note": "Department closed"
      }
    ]
  }
}
```

### `PUT /api/delivery/routine`

**Auth:** `ADMIN`. Body: `{ "week": [{ "weekday": 0, "staffId": 2 }, { "weekday": 5, "staffId": null }] }`.
Applies from today. Only active staff accounts can be assigned.

### `PUT /api/delivery/days/:date`, `DELETE /api/delivery/days/:date`

**Auth:** `ADMIN`. Sets one day (`{ "staffId": 2, "note": "swap" }`, `staffId`
may be `null`) or returns it to the weekly routine. Past dates are refused.

## Administration

Access depends on the role alone. Everything in this section needs `ADMIN`
unless it says otherwise.

### `GET /api/staff/budgets/monthly?year=2026&month=10`

**Auth:** `STAFF` (read-only) or `ADMIN`.

The monthly table: every active teacher, and any deactivated one with a balance
or entries that month. `year`/`month` default to the current Dhaka month.

```json
{
  "data": [
    {
      "teacher": {
        "id": 42,
        "fullName": "Dr. Ahsan Karim",
        "email": "teacher@juniv.edu",
        "isActive": true
      },
      "hasAllocation": true,
      "carryForward": { "amountMinor": 12000, "amountFormatted": "৳120.00" },
      "allocated": { "amountMinor": 280000, "amountFormatted": "৳2800.00" },
      "cashAdded": { "amountMinor": 5000, "amountFormatted": "৳50.00" },
      "adjusted": { "amountMinor": 0, "amountFormatted": "৳0.00" },
      "spent": { "amountMinor": 45000, "amountFormatted": "৳450.00" },
      "refunded": { "amountMinor": 0, "amountFormatted": "৳0.00" },
      "netSpent": { "amountMinor": 45000, "amountFormatted": "৳450.00" },
      "remaining": { "amountMinor": 252000, "amountFormatted": "৳2520.00" },
      "orderCount": 4,
      "debtAllowance": { "amountMinor": 0, "amountFormatted": "৳0.00" }
    }
  ],
  "meta": {
    "total": 1,
    "month": { "year": 2026, "month": 10, "label": "October 2026", "isCurrent": true },
    "totals": {},
    "withoutAllocation": 0,
    "inDebt": 0
  }
}
```

`meta.totals` adds up the money columns. `remaining` may be negative; it becomes
the `carryForward` of the next month either way.

### `GET /api/staff/budgets/transactions?year=2026&month=10&teacherId=42`

Successful (non-cancelled) orders placed in the budget month — date, amount,
status, and a transaction id `TXN-<orderId padded to 6 digits>`. Optional
`teacherId` filters to one teacher; supports `page` (default `1`) and `perPage`
(default `50`, maximum `100`).

```json
{
  "data": [
    {
      "id": 8,
      "transactionId": "TXN-000008",
      "teacher": { "id": 42, "fullName": "Dr. Ahsan Karim" },
      "orderDate": "2026-10-14",
      "amount": { "amountMinor": 8500, "amountFormatted": "৳85.00" },
      "status": "delivered"
    }
  ],
  "meta": { "total": 1, "page": 1, "perPage": 50 }
}
```

### `GET /api/staff/budgets/history?year=2026&month=10`

Allocation history for the six months ending at `year`/`month` (inclusive),
plus per-month totals and a grand total.

```json
{
  "anchor": { "year": 2026, "month": 10 },
  "months": [
    {
      "year": 2026,
      "month": 10,
      "label": "October 2026",
      "totalAllocated": { "amountMinor": 1680000, "amountFormatted": "৳16800.00" },
      "teachers": [
        {
          "teacherId": 42,
          "fullName": "Dr. Ahsan Karim",
          "allocated": { "amountMinor": 280000, "amountFormatted": "৳2800.00" }
        }
      ]
    }
  ],
  "grandTotal": { "amountMinor": 8400000, "amountFormatted": "৳84000.00" }
}
```

### `POST /api/staff/budget-periods` (legacy)

Creates an old-style budget period from `name`, `startsOn` and `endsOn`. The
monthly pages do not use it.

### Adding and correcting money

`year`/`month` default to the current Dhaka month in all of these. A month that
is over cannot be changed: its balance has already moved on.

| Endpoint                                        | Body                                                                  | Effect                                                                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `POST /api/staff/budgets/allocations`           | `teacherId`, `amountMinor`, optional `year`, `month`, `reason`        | The month's allocation. `409 DUPLICATE_ALLOCATION` if there is one already                                              |
| `POST /api/staff/budgets/allocations/remaining` | `amountMinor`, optional `year`, `month`, `reason`                     | The same allocation for every active teacher without one. Returns `allocatedCount` and `teacherIds`                     |
| `POST /api/staff/budgets/cash`                  | `teacherId`, `amountMinor`, optional `reason`                         | Cash the teacher paid in, a positive `topup` entry                                                                      |
| `POST /api/staff/budgets/adjustments`           | `teacherId`, signed `amountMinor`, `reason`, optional `allowNegative` | A correction. `422 BALANCE_WOULD_BE_NEGATIVE` if it would push the balance below zero, unless `allowNegative` is `true` |
| `PUT /api/staff/budgets/debt-allowance`         | `teacherId`, `amountMinor` (`0` for none)                             | How much this teacher may owe on top of `max_debt_minor`                                                                |

### `GET /api/staff/budgets/ledger?teacherId=<id>&year=2026&month=10`

Ledger entries for one teacher and calendar month, newest first. `year`/`month`
default to the current Dhaka month; `teacherId` is required and `404`s when the
teacher does not exist. Supports `page` (default `1`) and `perPage` (default
`20`, maximum `100`). The response includes `meta.total`, `meta.page`, and
`meta.perPage`.

### `GET /api/staff/budget-requests?status=pending&teacherId=42`

Review inbox of teacher budget requests, newest first. Both filters are
optional; `status` must be `pending`, `approved` or `rejected` when present.

### `POST /api/staff/budget-requests/:id/decision`

Body: `{ "decision": "approved" | "rejected", "note": "optional text" }`.
Only pending requests can be decided; deciding again returns `400`. Approving a
`budget_increase` request writes a positive `topup` ledger entry for the
teacher's current Dhaka month; approving a `debt_allowance` request raises
that teacher's personal `debt_allowance_minor`, which may be owed in any number of
orders and comes on top of `max_debt_minor`. Both decisions
are recorded in the audit trail.

### `GET /api/staff/menu-items`

**Auth:** `STAFF` or `ADMIN`.

Returns all menu items for the management screen, including inactive or
currently unavailable items, with their location ID/name and the real persisted
price/status fields.

### `POST /api/staff/menu-items`

**Auth:** `STAFF` or `ADMIN`.

Creates a menu item for an active location. `isAvailable` defaults to `true`.

```json
{
  "foodLocationId": 1,
  "name": "Vegetable Meal",
  "description": "Rice, vegetables, and dal",
  "category": "lunch",
  "priceMinor": 9000,
  "isAvailable": true
}
```

### `PATCH /api/staff/menu-items/:id`

**Auth:** `STAFF` or `ADMIN`.

`priceMinor` is 1 to 10,000,000 (৳100,000).

Partial update. Supports `foodLocationId`, `name`, `description`, `category`,
`priceMinor`, `isAvailable`, and `isActive`. Setting `isActive` to `false` is
soft deactivation; setting it to `true` reactivates the item.

### `DELETE /api/staff/menu-items/:id`

**Auth:** `STAFF` or `ADMIN`.

Soft-deactivates the item. Historical orders keep their price and name snapshots
regardless of menu changes.

### `GET /api/staff/users`

Every account, with `isActive`, `mustChangePassword` and `createdAt`. Password
hashes and token versions are never included.

### `GET /api/staff/teachers`

**Auth:** `STAFF` or `ADMIN`. Active teachers: id, name and email address.

### `PATCH /api/staff/users/:id`

Accepts any of `isActive`, `fullName`, `email`, `designation` and `phone` (`null`
or empty removes the last two). A role cannot
be changed: create a second account with its own email address instead. An email
address in use, by any role, returns `409 EMAIL_ALREADY_EXISTS`. Deactivating an
account or changing its email address ends its sessions. Administrators cannot
deactivate themselves, and the last active administrator cannot be deactivated.

### `POST /api/staff/users/:id/password`

Body: `{ "password": "a temporary password" }`. Ends the person's sessions; they
must choose their own password at the next sign-in.

### `DELETE /api/staff/users/:id`

Deletes an account that was never used. An account with orders, budget entries or
delivery days returns `422`; deactivate it instead, which keeps the history.

### `GET /api/staff/settings`, `PATCH /api/staff/settings`

The read returns every setting with its description and last change. The update
takes the settings to change together, and saves all of them or none:

```json
{ "values": { "order_placement_deadline": "12:30", "order_cancellation_deadline": "13:00" } }
```

`PATCH /api/staff/settings/:key` with `{ "value": ... }` changes a single one.

| Key                           | Value                                                                              |
| ----------------------------- | ---------------------------------------------------------------------------------- |
| `order_placement_deadline`    | `"HH:mm"`. Orders for today are accepted before this time                          |
| `order_cancellation_deadline` | `"HH:mm"`, not earlier than the order deadline                                     |
| `negative_balance_allowed`    | `true` or `false`. Whether one order may exceed the balance                        |
| `max_debt_minor`              | Whole number, `0` for no limit. How far below zero that order may take the balance |

Each change is written to the audit log in the same transaction. Times are Dhaka
times.

## System

### `GET /health`

Unauthenticated liveness and readiness check. Reports database connectivity.
Returns `503` if the database is unreachable. Never exposes connection strings,
credentials, or internal error text.
