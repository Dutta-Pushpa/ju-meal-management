# Staff feature exploration guide

Run `npm run db:activity` against a disposable demonstration database after migrations and the existing users, vendors, and menus are in place. The command adds dated demo activity to the teacher accounts already in that database. It does not create accounts or change credentials.

## Start with the daily queue

Sign in with an existing staff account and open **Operations**. Choose today to see vendor-grouped quantities and the daily collection and delivery progress. Each teacher has a confirmed order with multiple dishes; one item is already collected to demonstrate partial progress. Use **Collect item** for single-item collection or the vendor collection action for bulk collection. A multi-vendor order appears in each vendor group.

The order list also includes yesterday's delivered orders and two-day-old orders awaiting delivery. Open **Orders** to search by teacher and filter by dates, vendor, or status. `teacher@juniv.edu` is a useful starting account because the original demo seed already gives it order and budget history; `shorif.uddin@juniv.edu` has a distinct existing history as well. The additive fixture creates ten new orders for every teacher present, so any existing teacher can be used for date and status filtering.

## Review completed deliveries and exceptions

Use **Orders** with the delivered status and date range to review delivery timestamps, responsible staff, item notes, alternative-meal preferences, and corrected costs. Fixture orders include completed deliveries, cancellations with refunds, collected-but-undelivered orders, and a delivered meal with a recorded cost correction. Existing seeded data also includes examples of higher and lower actual costs and substitutions.

## Review reports and schedules

Open **Reports** and select today, yesterday, or a historical date. The generated orders cover today, yesterday, the current week, and earlier months, so daily and monthly views have activity to show. Open **Routine** to review the existing delivery assignment and date overrides; the additive activity command does not change the rota.

## Review budgets and requests

The monthly report and the teacher budget view use allocations and ledger entries. The fixture fills missing monthly allocation months only, records order debits and cancellation refunds, and creates approved, pending-when-eligible, and rejected budget requests. Existing requests and balances remain unchanged. The request inbox is in the existing admin interface; the staff-side daily and order views remain available to staff accounts.

All generated dates use the Asia/Dhaka calendar. Order totals, item costs, debits, refunds, and top-ups are stored together in the database and can be inspected through the existing application screens.
