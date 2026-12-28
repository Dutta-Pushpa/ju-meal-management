# Business Policies

The confirmed rules of the system, the assumptions made where the department has
not yet decided, and the questions that remain open.

> **সংক্ষিপ্ত:** এখানে সিস্টেমের নিয়মগুলো, যেসব বিষয়ে এখনো সিদ্ধান্ত নেওয়া
> হয়নি তার অনুমান, এবং উন্মুক্ত প্রশ্নগুলো লেখা আছে।

## Confirmed policies

These decisions are settled. Code and interface both enforce them.

### P1 — Deadlines

- An order is for one date and must be placed before the **order deadline** of
  that date. The page orders for today. It may be cancelled until the
  **cancellation deadline**, which is never earlier.
- Both are set by an administrator in the policy settings, in `Asia/Dhaka` time.
- The **backend** enforces them. A late request is rejected even if the browser
  thought ordering was still open.

### P2 — Orders per day

- A teacher may place **multiple orders per day**.
- One order may contain dishes from **several food locations**. The cart shows
  them by location and becomes one order, charged once. If one dish cannot be
  had, the whole order is refused and stays in the cart.
- Every dish keeps its own location. Staff collect location by location: the
  order appears at each of its locations with the dishes from there, and can be
  delivered once all of them have been collected.

### P3 — Cancellation, delivery and refund

- A teacher may **cancel their own order** until the cancellation deadline.
  After it, only staff or an administrator may, with a reason.
- Cancelling **refunds the full amount** in the month the order belongs to.
- An order can be cancelled only while none of its dishes has been collected.
- An order goes `CONFIRMED → COLLECTED → DELIVERED`.
- The menu price is charged when the order is placed. If a dish really costs more
  or less, staff **correct the price of that dish**: once it is collected, on
  delivery, or at any time after delivery. A reason is required, except on
  delivery. The cost of a dish that was not available is set to `0`.
- Only the difference is taken from, or returned to, the teacher's balance. The
  food has been bought, so this may take the balance below zero.
- An order that is **not marked as delivered by midnight** of its day, in Dhaka, is
  **cancelled automatically** and its full current cost returned, even if it was
  already collected. It cannot be delivered afterwards. If the meal was in fact
  handed over, an administrator corrects the balance with a reason.
- This applies to orders from the day the rule was installed (migration `0006`).
  Older open orders are left for staff to deliver or cancel.
- A cancelled order is retained for reporting. It is never deleted.

### P4 — Budget

- Budgets are **monthly**. Teachers **pay in advance**; an administrator allocates
  the money at the start of the month and adds cash paid in later.
- A teacher has at most **one allocation per month**. Later changes are cash
  added or a correction with a reason.
- **What is left at the end of a month is credited to the next one. What was
  overspent is taken off the next one.** Both happen by themselves.
- A month that is over cannot be changed. Corrections go in the current month.
- **One order may exceed the balance.** The balance is then below zero, and no
  further order is accepted until it is back at zero or more: by cash, by a
  correction, or by the next month's allocation. What is owed comes off the new
  money by itself. After that, one order may exceed the balance again.
- An administrator can switch this off or limit how far below zero that order may
  go (`0` means no limit). One teacher can be allowed to owe a certain amount in
  any number of orders.
- The budget **ledger is the source of truth**. Balances are computed from it, and
  every allocation, cash payment, debit, refund and correction is a row in it.

### P5 — Roles

An account has exactly one role, and an email address belongs to exactly one
account. Two people may share a name; the administrator is warned.

|                                                   | `TEACHER`   | `STAFF` | `ADMIN` |
| ------------------------------------------------- | ----------- | ------- | ------- |
| Order meals, see own orders and budget            | Yes         | —       | —       |
| Delivery routine                                  | View        | View    | Edit    |
| Orders: collect, deliver, correct the cost, print | —           | Yes     | Yes     |
| Daily operations and daily report                 | —           | Yes     | Yes     |
| Monthly reports                                   | —           | —       | Yes     |
| Monthly budget                                    | Own         | View    | Edit    |
| Food locations                                    | Active ones | View    | Edit    |
| Menus and prices                                  | View        | Edit    | Edit    |
| Users and policy settings                         | —           | —       | Yes     |

### P6 — Accounts and access

- The server checks the role on every request. Hiding a control in the user
  interface is not access control.
- A teacher may only read and change **their own** orders and budget. A request
  that names another teacher is rejected, not silently ignored.
- Somebody whose password was chosen by an administrator must replace it before
  doing anything else.
- Changing a password or email address, or deactivating an account, ends that
  account's sessions.
- An account with history cannot be deleted, only deactivated. The last active
  administrator can be neither deleted nor deactivated.

### P7 — Prices and history

- Prices are stored as **whole minor units**. Floating-point arithmetic is never
  used for money.
- The **server** calculates order totals, using current database prices. The
  client-supplied total is ignored even if present.
- Each order item stores a **snapshot** of the item name and unit price, so a
  later menu price change never rewrites a historical order.

### P8 — Record retention

- Locations and menu items are **soft deactivated** (`is_active = false`). They
  are never hard-deleted, because historical orders reference them.
- Orders, order items, ledger entries, and audit rows are **never deleted**.
- Deleting financial or audit records is not a supported operation for any
  role.

### P9 — Delivery routine

- An administrator decides which staff member delivers on which weekday, and may
  change a single date. Everybody signed in can see the routine, with the name
  and phone number of the person who delivers.
- Changing the week applies from today. Days that have passed stay as they were.
- The routine is information: any staff member can collect and deliver.

## Assumptions pending department confirmation

| #   | Assumption                                                                                  | Can be changed                     |
| --- | ------------------------------------------------------------------------------------------- | ---------------------------------- |
| A1  | "Cafeteria" and "Central Cafeteria" are the same vendor                                     | Food locations                     |
| A2  | There is no weekend or holiday calendar; every day can be ordered for                       | Deactivate the locations meanwhile |
| A3  | Only an administrator creates teacher and staff accounts; admin sign-up needs the admin key | `ADMIN_KEY` sets the key           |
| A4  | A teacher may order from any active location                                                | Not configurable                   |
| A5  | Staff may edit menus and prices                                                             | Not configurable                   |

## Open questions for the department

These need a decision from the department. Each one is recorded here so it is not
silently resolved in code.

1. **Holidays.** If the department observes a holiday on a working day, should an
   administrator be able to close ordering for that date from the screen?
2. **Leaving teachers.** Should the balance of a teacher who leaves be paid back,
   and how should that be recorded?
3. **Authentication.** Should institutional single sign-on replace passwords?
4. **Data retention.** How long should order and financial records be kept?
5. **Price history.** Should staff see the price of an item at any past date?

## Change control

A policy change requires all three of the following:

1. Update the relevant section of this document.
2. Update the corresponding rule in [api.md](api.md) or [database.md](database.md).
3. Update the tests that assert the old behaviour, and add a test that asserts
   the new behaviour.

A policy that is not written here is not implemented. If code and this document
disagree, this document is corrected first, and the discrepancy is treated as a
defect.
