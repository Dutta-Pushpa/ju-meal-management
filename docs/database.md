# Database Reference

Schema design, conventions, and the migration process.

> **সংক্ষিপ্ত:** এখানে ডেটাবেসের সব টেবিল, কলাম, সম্পর্ক, এবং নিয়মগুলো লেখা আছে।

## Conventions

| Concern                    | Rule                                                                                                             |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Money                      | `bigint` holding whole minor units. ৳1 = 100 minor units. Never `float` or `numeric` with a scale for arithmetic |
| Timestamps                 | `timestamptz`, written in UTC                                                                                    |
| Business dates             | `date`, holding the `Asia/Dhaka` calendar day                                                                    |
| Primary keys               | `bigserial` for entities, `uuid` for sessions                                                                    |
| Naming                     | `snake_case` tables and columns; `created_at` / `updated_at` on every mutable table                              |
| Soft deletion              | `is_active boolean` on locations and menu items. Historical tables are never deleted                             |
| Enumerations               | `text` with a `CHECK` constraint. No native PostgreSQL enum types, so adding a value is not a migration hazard   |
| Deletion of financial data | Not supported for any role                                                                                       |

## Entity relationships

```mermaid
erDiagram
    users ||--o{ budget_allocations : receives
    users ||--o{ budget_ledger : "owns"
    users ||--o{ orders : places
    users ||--o{ sessions : holds
    users ||--o{ budget_requests : submits
    budget_periods ||--o{ budget_allocations : "allocated in"
    budget_periods ||--o{ budget_ledger : "booked in"
    budget_ledger }o--o| orders : references
    food_locations ||--o{ menu_items : offers
    food_locations ||--o{ order_items : "bought at"
    orders ||--|{ order_items : contains
    orders ||--o{ order_status_events : logs
    order_items ||--o{ order_status_events : logs
    users ||--o{ audit_logs : acts

    users {
        bigserial id PK
        text full_name
        text email UK
        text password_hash
        text role
        text designation "nullable"
        text phone "nullable"
        text permissions "legacy, always empty"
        bigint debt_allowance_minor "extra personal debt headroom"
        boolean is_active
        integer token_version
        timestamptz created_at
        timestamptz updated_at
    }
    food_locations {
        bigserial id PK
        text name UK
        text name_bn
        text description
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    menu_items {
        bigserial id PK
        bigint food_location_id FK
        text name
        text description
        text category
        bigint price_minor
        boolean is_available
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    budget_periods {
        bigserial id PK
        text name
        date starts_on
        date ends_on
        boolean is_active
        timestamptz created_at
    }
    budget_allocations {
        bigserial id PK
        bigint teacher_id FK
        bigint budget_period_id FK
        bigint amount_minor
        bigint created_by FK
        timestamptz created_at
    }
    budget_ledger {
        bigserial id PK
        bigint teacher_id FK
        bigint budget_period_id FK
        text entry_type
        bigint amount_minor "signed"
        bigint order_id FK "nullable"
        text reason
        bigint created_by FK
        timestamptz created_at
    }
    orders {
        bigserial id PK
        bigint teacher_id FK
        date order_date
        text status
        bigint total_minor
        text idempotency_key
        timestamptz confirmed_at
        timestamptz cancelled_at
        timestamptz created_at
        timestamptz updated_at
    }
    order_items {
        bigserial id PK
        bigint order_id FK
        bigint food_location_id FK
        bigint menu_item_id FK "nullable"
        text item_name_snapshot
        bigint unit_price_minor_snapshot
        integer quantity
        bigint line_total_minor
        text status
        timestamptz created_at
    }
    order_status_events {
        bigserial id PK
        bigint order_id FK
        bigint order_item_id FK "nullable"
        text old_status
        text new_status
        bigint changed_by FK
        text note
        timestamptz created_at
    }
```

## Tables

### `users`

Every teacher, staff member, and administrator.

| Column                      | Type          | Notes                                                                                                                               |
| --------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `id`                        | `bigserial`   | Primary key                                                                                                                         |
| `full_name`                 | `text`        | Required                                                                                                                            |
| `email`                     | `text`        | Required, **unique**, stored lower-cased                                                                                            |
| `password_hash`             | `text`        | bcrypt hash, always with the `$2b$` prefix. Plaintext is never stored or logged                                                     |
| `role`                      | `text`        | `TEACHER`, `STAFF`, or `ADMIN`, enforced by a `CHECK` constraint                                                                    |
| `designation`               | `text`        | Academic or staff designation (e.g. Professor, Lecturer). Nullable                                                                  |
| `phone`                     | `text`        | Contact number, format-checked. For staff it is shown on the delivery routine to everybody signed in. Nullable                      |
| `permissions`               | `jsonb`       | Legacy column, always `[]`. Access is purely role-based; kept only so old data retains meaning                                      |
| `debt_allowance_minor`      | `bigint`      | Extra debt headroom granted on top of the global `max_debt_minor` policy, typically via an approved budget request. Defaults to `0` |
| `is_active`                 | `boolean`     | A deactivated user cannot log in and their tokens stop working                                                                      |
| `token_version`             | `integer`     | Embedded in every JWT. Incrementing it revokes all of that user's tokens                                                            |
| `created_at` / `updated_at` | `timestamptz` |                                                                                                                                     |

Indexes: unique on `email`, index on `role` for staff listings.

### `sessions`

Login audit trail and refresh-token storage. The primary authentication
mechanism is the JWT; this table records logins and supports revocation.

| Column          | Type          | Notes                                                   |
| --------------- | ------------- | ------------------------------------------------------- |
| `id`            | `uuid`        | Primary key                                             |
| `user_id`       | `bigint`      | Foreign key to `users`, `ON DELETE CASCADE`             |
| `token_version` | `integer`     | Value at issue time. A mismatch invalidates the session |
| `ip_address`    | `inet`        | Recorded for abuse investigation                        |
| `user_agent`    | `text`        |                                                         |
| `expires_at`    | `timestamptz` |                                                         |
| `revoked_at`    | `timestamptz` | Nullable. Set on logout                                 |
| `created_at`    | `timestamptz` |                                                         |

### `food_locations`

Participating vendors. The CRUD demonstration entity for this project.

| Column                      | Type          | Notes                                 |
| --------------------------- | ------------- | ------------------------------------- |
| `id`                        | `bigserial`   | Primary key                           |
| `name`                      | `text`        | Required, unique                      |
| `name_bn`                   | `text`        | Bengali display name                  |
| `description`               | `text`        |                                       |
| `is_active`                 | `boolean`     | Soft deactivation. Never hard-deleted |
| `created_at` / `updated_at` | `timestamptz` |                                       |

### `menu_items`

| Column                      | Type          | Notes                                        |
| --------------------------- | ------------- | -------------------------------------------- |
| `id`                        | `bigserial`   | Primary key                                  |
| `food_location_id`          | `bigint`      | Foreign key, `ON DELETE RESTRICT`            |
| `name`                      | `text`        | Required                                     |
| `description`               | `text`        |                                              |
| `category`                  | `text`        | Optional grouping such as `lunch` or `snack` |
| `price_minor`               | `bigint`      | `CHECK (price_minor > 0)`                    |
| `is_available`              | `boolean`     | Orderable right now                          |
| `is_active`                 | `boolean`     | Soft deactivation                            |
| `created_at` / `updated_at` | `timestamptz` |                                              |

Indexes: `(food_location_id, is_available)` for menu browsing.

### `budget_periods`

Legacy. Budget windows from before budgets became monthly; kept for old records.

| Column       | Type          | Notes                                 |
| ------------ | ------------- | ------------------------------------- |
| `id`         | `bigserial`   | Primary key                           |
| `name`       | `text`        | Display label, for example `2026-W42` |
| `starts_on`  | `date`        | `CHECK (ends_on >= starts_on)`        |
| `ends_on`    | `date`        |                                       |
| `is_active`  | `boolean`     |                                       |
| `created_at` | `timestamptz` |                                       |

Periods must not overlap. Enforced by an exclusion constraint using `daterange`.

### `budget_allocations`

The intended amount for a teacher in a period.

| Column             | Type          | Notes                                               |
| ------------------ | ------------- | --------------------------------------------------- |
| `id`               | `bigserial`   | Primary key                                         |
| `teacher_id`       | `bigint`      | Foreign key to `users`                              |
| `budget_period_id` | `bigint`      | Foreign key to `budget_periods`                     |
| `amount_minor`     | `bigint`      | `CHECK (amount_minor >= 0)`                         |
| `created_by`       | `bigint`      | Foreign key to `users`, the allocating staff member |
| `created_at`       | `timestamptz` |                                                     |

**Unique constraint** on `(teacher_id, budget_period_id)`. This is what enforces
policy P4: a duplicate allocation is rejected, and changing an amount requires
an explicit adjustment with a reason.

### `budget_ledger`

Append-only. Every financial movement for every teacher. **This table is the
source of truth for balances.**

| Column             | Type          | Notes                                                     |
| ------------------ | ------------- | --------------------------------------------------------- |
| `id`               | `bigserial`   | Primary key                                               |
| `teacher_id`       | `bigint`      | Foreign key to `users`                                    |
| `budget_period_id` | `bigint`      | Nullable, only set on old entries                         |
| `year`, `month`    | `integer`     | The budget month the entry belongs to                     |
| `entry_type`       | `text`        | `allocation`, `topup`, `debit`, `refund`, or `adjustment` |
| `amount_minor`     | `bigint`      | **Signed.** Credits positive, debits negative             |
| `order_id`         | `bigint`      | Nullable foreign key to `orders`                          |
| `reason`           | `text`        | Required for `adjustment` and for staff refunds           |
| `created_by`       | `bigint`      | Foreign key to `users`                                    |
| `created_at`       | `timestamptz` |                                                           |

**Sign convention.** Credits are positive, debits are negative. Available
balance for a teacher in a month is the sum of everything up to and including
that month, which is also how leftover money and debt reach the next month:

```sql
SELECT COALESCE(SUM(amount_minor), 0)
FROM budget_ledger
WHERE teacher_id = $1 AND (year, month) <= ($2, $3);
```

There is deliberately **no stored balance column**. A mutable balance can drift
from the ledger through a single missed write; a `SUM` cannot. The ledger is
append-only and rows are never updated or deleted.

### `budget_requests`

Teacher requests for additional budget or extra personal debt allowance,
approved or rejected by an administrator.

| Column         | Type          | Notes                                                                                                            |
| -------------- | ------------- | ---------------------------------------------------------------------------------------------------------------- |
| `id`           | `bigserial`   | Primary key                                                                                                      |
| `teacher_id`   | `bigint`      | Foreign key to `users`                                                                                           |
| `request_type` | `text`        | `budget_increase` (adds to the current month's budget) or `debt_allowance` (raises `users.debt_allowance_minor`) |
| `amount_minor` | `bigint`      | Positive, enforced by a `CHECK` constraint                                                                       |
| `reason`       | `text`        | Why the teacher needs it                                                                                         |
| `status`       | `text`        | `pending`, `approved`, or `rejected`                                                                             |
| `decided_by`   | `bigint`      | Nullable foreign key to `users`, the deciding administrator                                                      |
| `decided_at`   | `timestamptz` | Nullable                                                                                                         |
| `created_at`   | `timestamptz` |                                                                                                                  |

Approving a `budget_increase` writes a positive `topup` ledger entry for
the teacher's current Dhaka month. Approving a `debt_allowance` increments the
teacher's `debt_allowance_minor`, which may be owed in any number of orders and
comes on top of the global `max_debt_minor` policy.

### `orders`

| Column                                            | Type          | Notes                                                                           |
| ------------------------------------------------- | ------------- | ------------------------------------------------------------------------------- |
| `id`                                              | `bigserial`   | Primary key                                                                     |
| `teacher_id`                                      | `bigint`      | Foreign key to `users`                                                          |
| `order_date`                                      | `date`        | The `Asia/Dhaka` business date                                                  |
| `status`                                          | `text`        | `CONFIRMED`, `COLLECTED`, `DELIVERED`, `CANCELLED`                              |
| `total_minor`                                     | `bigint`      | What is charged: the sum of the real or menu cost of the items                  |
| `idempotency_key`                                 | `text`        | Nullable                                                                        |
| `alternative_item_name`                           | `text`        | Nullable. The fallback dish the teacher declared, or what staff actually served |
| `alternative_unit_price_minor`                    | `bigint`      | Nullable. Declared unit price of the alternative dish                           |
| `actual_cost_minor`                               | `bigint`      | Nullable. Same as `total_minor` once delivered or corrected                     |
| `delivery_confirmed_at` / `delivery_confirmed_by` |               | Nullable. Set when the order is marked delivered                                |
| `confirmed_at`                                    | `timestamptz` |                                                                                 |
| `cancelled_at`                                    | `timestamptz` | Nullable                                                                        |
| `created_at` / `updated_at`                       | `timestamptz` |                                                                                 |

**Unique constraint** on `(teacher_id, idempotency_key)` where the key is not
null. This is what prevents a double-click or a network retry from creating two
orders and two debits. The client generates the key once per checkout attempt.

Indexes: `(order_date, status)` for the staff daily view, `(teacher_id,
order_date)` for teacher history.

### `order_items`

| Column                      | Type          | Notes                                                          |
| --------------------------- | ------------- | -------------------------------------------------------------- |
| `id`                        | `bigserial`   | Primary key                                                    |
| `order_id`                  | `bigint`      | Foreign key, `ON DELETE CASCADE`                               |
| `menu_item_id`              | `bigint`      | Nullable foreign key. Retained even if the item is deactivated |
| `food_location_id`          | `bigint`      | Foreign key. Where the dish is bought; may differ per item     |
| `item_name_snapshot`        | `text`        | Name at the time of ordering                                   |
| `unit_price_minor_snapshot` | `bigint`      | Price at the time of ordering                                  |
| `quantity`                  | `integer`     | `CHECK (quantity > 0)`                                         |
| `line_total_minor`          | `bigint`      | `unit_price_minor_snapshot * quantity`                         |
| `actual_cost_minor`         | `bigint`      | Nullable. What the line really cost, if that differed          |
| `status`                    | `text`        | Item-level collection state                                    |
| `notes`                     | `text`        |                                                                |
| `created_at`                | `timestamptz` |                                                                |

The two snapshot columns satisfy policy P7. A later menu price change must not
rewrite history, so nothing in the reporting path ever joins back to
`menu_items.price_minor` to recompute a historical total.

### `order_status_events`

Append-only history of every status transition, at order level or item level.

| Column          | Type          | Notes                                 |
| --------------- | ------------- | ------------------------------------- |
| `id`            | `bigserial`   | Primary key                           |
| `order_id`      | `bigint`      | Foreign key to `orders`               |
| `order_item_id` | `bigint`      | Nullable foreign key to `order_items` |
| `old_status`    | `text`        | Nullable for the first transition     |
| `new_status`    | `text`        |                                       |
| `changed_by`    | `bigint`      | Foreign key to `users`                |
| `note`          | `text`        |                                       |
| `created_at`    | `timestamptz` |                                       |

### `audit_logs`

Administrative actions outside ordinary order flow.

| Column          | Type          | Notes                                                              |
| --------------- | ------------- | ------------------------------------------------------------------ |
| `id`            | `bigserial`   | Primary key                                                        |
| `actor_user_id` | `bigint`      | Nullable foreign key to `users`                                    |
| `action`        | `text`        | For example `budget.allocation.created`, `menu_item.price.updated` |
| `entity_type`   | `text`        |                                                                    |
| `entity_id`     | `bigint`      | Nullable                                                           |
| `metadata`      | `jsonb`       | Must never contain passwords, hashes, or tokens                    |
| `created_at`    | `timestamptz` |                                                                    |

### `delivery_routine` and `delivery_day_overrides`

Who delivers on which day. `delivery_routine` holds one row per weekday and
`effective_from` date (`weekday` 0 is Sunday); the newest row on or before a date
applies, so a change never rewrites the past. A row in `delivery_day_overrides`
(`delivery_date`, `staff_id`, `note`) wins for that one date. A `NULL` `staff_id`
means nobody is assigned. Staff members named here cannot be deleted.

### `app_settings`

Configuration an administrator may change without a deployment.

| Column        | Type          | Notes                           |
| ------------- | ------------- | ------------------------------- |
| `key`         | `text`        | Primary key                     |
| `value`       | `jsonb`       |                                 |
| `description` | `text`        |                                 |
| `updated_by`  | `bigint`      | Nullable foreign key to `users` |
| `updated_at`  | `timestamptz` |                                 |

Keys: `order_placement_deadline`, `order_cancellation_deadline`,
`negative_balance_allowed` and `max_debt_minor`. `auto_cancel_from` is the first day
whose undelivered orders are cancelled automatically; it is not on the settings page. See the
settings section of [api.md](api.md) for what they do.

## What the database enforces, and what it cannot

Most rules live in the schema as constraints, triggers, or unique indexes, so a
service, a script, or a future endpoint cannot quietly bypass them: the append-only
ledger, non-overlapping budget periods, one allocation per teacher per period,
case-insensitive unique email, idempotent orders, positive prices and quantities,
`line_total_minor` equal to unit price times quantity, and `cancelled_at` present
exactly when an order is cancelled.

One rule is **not** enforceable this way and is stated here so nobody assumes
otherwise:

- **`orders.total_minor` equals the sum of its items,** each counted
  at `actual_cost_minor`, or `line_total_minor` while that is null. A `CHECK`
  constraint cannot span rows. The order service computes both inside one
  transaction, and the seed test asserts the invariant across all seeded data.

## Truncating and `app_settings`

`TRUNCATE ... CASCADE` follows every foreign key pointing at the truncated
tables. Because `app_settings.updated_by` references `users`, truncating `users`
also empties `app_settings`. Both the seed script and the test helper restore the
settings defaults immediately afterwards, so neither leaves the database
unconfigured. Any future reset script must do the same.

## int8 and money

Every money column is `bigint`. `node-postgres` returns int8 as a string by
default, which would contradict the API contract of an integer `amountMinor`.
`server/src/db/int8.ts` installs a type parser that converts int8 to a number,
and it is imported by both the application pool and the test pool, because the
parser is process-wide. Minor amounts are many orders of magnitude below
`Number.MAX_SAFE_INTEGER`, so this is exact.

Two operations must be atomic. If either half fails, both roll back, so an order
can never exist without its ledger debit, and a debit can never exist without its
order.

**Order creation** runs at `SERIALIZABLE` isolation:

1. Begin transaction.
2. `SELECT ... FROM users WHERE id = $1 FOR UPDATE` — lock the teacher row. This
   serialises concurrent orders by the same teacher so two simultaneous requests
   cannot both read the same balance and both succeed.
3. Check ordering is open for the date and the cutoff has not passed.
4. Load the requested menu items and verify availability, active state, and
   quantity bounds.
5. Calculate the total from database prices.
6. Sum the ledger for the teacher's period and verify sufficient balance.
7. Insert the order, insert the order items, insert the ledger debit.
8. Commit.

**Cancellation** opens a transaction, marks the order cancelled, inserts the
matching positive ledger refund, and appends a status event.

## Migration runner

There is no ORM, so `db/migrate.ts` implements migrations directly.

- Migrations are numbered SQL files in `db/migrations/`, applied in filename
  order: `0001_single_schema.sql`, `0003_delivery_routine_and_topups.sql`,
  `0004_user_phone.sql`, `0005_mixed_orders_and_overdraft.sql`, then
  `0006_cancel_undelivered_orders.sql`.
  There is no `0002` here: a shared database records one from a branch that was
  never merged, and `0003` brings both kinds of database to the same schema.
- Each file runs inside a transaction and is recorded in `schema_migrations`
  with a checksum.
- A **PostgreSQL advisory lock** is held for the duration of the run, so two
  concurrent deployments cannot apply migrations simultaneously.
- On start-up the runner verifies that every applied migration's checksum still
  matches its file. A mismatch means an already-applied migration was edited,
  which is a hard failure rather than a silent drift.
- `db:migrate` applies pending migrations. `db:migrate:status` reports what has
  and has not been applied without changing anything.

Editing a migration that has already been applied is not permitted. Add a new
migration instead.

## Seed data

`npm run db:seed` runs every file in `db/seeds/` in order. **It deletes existing
demo-table rows first**, so it always produces the same result. Never run it on a
database with real records.

- `001_demo_data.sql` clears the tables, then loads accounts, locations and history.
- `002_vendor_menus.sql` adds the menu cards of Prantik, Dairy Gate, Gerua and Bottola.
- `003_demo_activity.sql` adds a delivery team with phone numbers, today's orders in
  every status, cash payments and budget requests.
- `004_demo_activity_additive.sql` adds ten dated orders per existing teacher, monthly
  allocations where missing, ledger activity, request examples and audit history.

`npm run db:menus` runs `002_vendor_menus.sql` alone. It adds missing dishes and
locations and preserves administrator-set prices. It also applies the fixture's
documented Dairy Farm to Dairy Gate rename.

`npm run db:activity` runs only `004_demo_activity_additive.sql`. It is idempotent
and does not delete or update existing accounts, vendors, menus, policies, delivery
schedules, or financial entries. It requires existing active admin and staff users,
at least one teacher, and at least one available menu item at an active vendor. It
uses the Asia/Dhaka calendar for dates and inserts fictional demonstration activity.
The command refuses to run when `NODE_ENV=production`; use it only with a disposable
demo database. Existing current-month allocations and pending requests are preserved.

The full seed creates fictional accounts, locations, menus, a delivery routine, and
historical orders with matching ledger entries. The additive activity mode creates
no users or menu records.

**Every seeded record is fictional.** Restaurant names are illustrative. Prices
are not verified real-world prices and must be confirmed before production use.
No real teacher personal data is ever seeded.
