import type { LedgerEntryType } from '@ju/shared';
import type { Queryable } from '../db/pool.js';

export interface BudgetPeriodRow {
  id: number;
  name: string;
  starts_on: string;
  ends_on: string;
  is_active: boolean;
  created_at: Date;
}

export interface BudgetEntryRow {
  id: number;
  teacher_id: number;
  budget_period_id?: number | null;
  year?: number | null;
  month?: number | null;
  entry_type: LedgerEntryType;
  amount_minor: number;
  order_id?: number | null;
  reason: string | null;
  /** Null when the system made the entry. */
  created_by: number | null;
  created_at: Date;
}

export interface TeacherMonthlyBalanceRow {
  teacher_id: number;
  teacher_name: string;
  email: string;
  is_active: boolean;
  /** Extra debt an administrator permits this teacher. */
  debt_allowance_minor: number;
  /** Orders dated in this month that were not cancelled. */
  order_count: number;
  has_allocation: boolean;
  /** Base allocation stored in budget_monthly_allocations for the month. */
  allocated_minor: number;
  /** Cash the teacher paid in during the month. */
  topup_minor: number;
  /** Net admin adjustments recorded on the ledger for the month (may be ±). */
  adjusted_minor: number;
  /**
   * Budget carried into this month from all previous months: base allocations
   * of prior months plus non-allocation ledger activity (debits, refunds,
   * adjustments). Unused budget rolls forward and overdrafts roll forward too.
   */
  carry_forward_minor: number;
  /** Confirmed order debits in this month (positive). */
  spent_minor: number;
  /** Cancellation refunds in this month (positive). */
  refunded_minor: number;
  /** allocated + topup + adjusted + carry_forward - spent + refunded. May be negative. */
  available_minor: number;
}

/** Lock an account before its balance is changed. */
export async function lockTeacher(
  db: Queryable,
  teacherId: number,
): Promise<{ full_name: string; is_active: boolean } | undefined> {
  const { rows } = await db.query<{ full_name: string; is_active: boolean }>(
    `SELECT full_name, is_active FROM users WHERE id = $1 AND role = 'TEACHER' FOR UPDATE`,
    [teacherId],
  );
  return rows[0];
}

/** Active teachers who have no allocation for the month yet, locked in id order. */
export async function lockTeachersWithoutAllocation(
  db: Queryable,
  year: number,
  month: number,
): Promise<number[]> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT u.id FROM users u
      WHERE u.role = 'TEACHER' AND u.is_active
        AND NOT EXISTS (SELECT 1 FROM budget_monthly_allocations a
                         WHERE a.teacher_id = u.id AND a.year = $1 AND a.month = $2)
      ORDER BY u.id FOR UPDATE OF u`,
    [year, month],
  );
  return rows.map((row) => row.id);
}

export async function teacherExists(db: Queryable, teacherId: number): Promise<boolean> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM users WHERE id = $1 AND role = 'TEACHER'`,
    [teacherId],
  );
  return rows.length > 0;
}

export async function budgetPeriodExists(db: Queryable, periodId: number): Promise<boolean> {
  const { rows } = await db.query<{ id: number }>(`SELECT id FROM budget_periods WHERE id = $1`, [
    periodId,
  ]);
  return rows.length > 0;
}

export async function insertPeriod(
  db: Queryable,
  input: { name: string; startsOn: string; endsOn: string },
): Promise<BudgetPeriodRow> {
  const { rows } = await db.query<BudgetPeriodRow>(
    `INSERT INTO budget_periods (name, starts_on, ends_on)
     VALUES ($1, $2, $3)
     RETURNING id, name, starts_on, ends_on, is_active, created_at`,
    [input.name, input.startsOn, input.endsOn],
  );
  return rows[0]!;
}

export interface RolloverBalance {
  teacher_id: number;
  source_period_name: string;
  amount_minor: number;
}

export async function listRolloverBalances(
  db: Queryable,
  startsOn: string,
): Promise<RolloverBalance[]> {
  const { rows } = await db.query<RolloverBalance>(
    `SELECT l.teacher_id, source.name AS source_period_name, SUM(l.amount_minor)::bigint AS amount_minor
       FROM budget_periods source
       JOIN budget_ledger l ON l.budget_period_id = source.id
       JOIN users u ON u.id = l.teacher_id AND u.role = 'TEACHER' AND u.is_active
      WHERE source.id = (
        SELECT id FROM budget_periods WHERE ends_on < $1 ORDER BY ends_on DESC, id DESC LIMIT 1
      )
      GROUP BY l.teacher_id, source.name
     HAVING SUM(l.amount_minor) > 0
      ORDER BY l.teacher_id`,
    [startsOn],
  );
  return rows;
}

const MONTHLY_BALANCE_SELECT = `
  WITH cur AS (
    SELECT l.teacher_id,
           SUM(l.amount_minor) FILTER (WHERE l.entry_type = 'debit') AS debit_minor,
           SUM(l.amount_minor) FILTER (WHERE l.entry_type = 'refund') AS refund_minor,
           SUM(l.amount_minor) FILTER (WHERE l.entry_type = 'topup') AS topup_minor,
           SUM(l.amount_minor) FILTER (WHERE l.entry_type = 'adjustment') AS adjustment_minor
      FROM budget_ledger l
     WHERE l.year = $1 AND l.month = $2 AND l.entry_type <> 'allocation'
     GROUP BY l.teacher_id
  ),
  prior_ledger AS (
    SELECT l.teacher_id, SUM(l.amount_minor) AS carry_minor
      FROM budget_ledger l
     WHERE l.year IS NOT NULL AND l.month IS NOT NULL
       AND (l.year < $1 OR (l.year = $1 AND l.month < $2))
       AND l.entry_type <> 'allocation'
     GROUP BY l.teacher_id
  ),
  prior_alloc AS (
    SELECT a.teacher_id, SUM(a.allocated_minor) AS carry_minor
      FROM budget_monthly_allocations a
     WHERE a.year < $1 OR (a.year = $1 AND a.month < $2)
     GROUP BY a.teacher_id
  ),
  month_orders AS (
    SELECT o.teacher_id, count(*)::int AS order_count
      FROM orders o
     WHERE o.status <> 'CANCELLED'
       AND o.order_date >= make_date($1, $2, 1)
       AND o.order_date < make_date($1, $2, 1) + INTERVAL '1 month'
     GROUP BY o.teacher_id
  )
  SELECT u.id AS teacher_id,
         u.full_name AS teacher_name,
         u.email,
         u.is_active,
         u.debt_allowance_minor,
         COALESCE(mo.order_count, 0) AS order_count,
         (ma.id IS NOT NULL) AS has_allocation,
         COALESCE(ma.allocated_minor, 0)::bigint AS allocated_minor,
         COALESCE(c.topup_minor, 0)::bigint AS topup_minor,
         COALESCE(c.adjustment_minor, 0)::bigint AS adjusted_minor,
         (COALESCE(pl.carry_minor, 0) + COALESCE(pa.carry_minor, 0))::bigint AS carry_forward_minor,
         -COALESCE(c.debit_minor, 0)::bigint AS spent_minor,
         COALESCE(c.refund_minor, 0)::bigint AS refunded_minor,
         (COALESCE(ma.allocated_minor, 0)
          + COALESCE(c.topup_minor, 0)
          + COALESCE(c.adjustment_minor, 0)
          + COALESCE(c.debit_minor, 0)
          + COALESCE(c.refund_minor, 0)
          + COALESCE(pl.carry_minor, 0)
          + COALESCE(pa.carry_minor, 0))::bigint AS available_minor
    FROM users u
    LEFT JOIN budget_monthly_allocations ma
           ON ma.teacher_id = u.id AND ma.year = $1 AND ma.month = $2
    LEFT JOIN cur c ON c.teacher_id = u.id
    LEFT JOIN prior_ledger pl ON pl.teacher_id = u.id
    LEFT JOIN prior_alloc pa ON pa.teacher_id = u.id
    LEFT JOIN month_orders mo ON mo.teacher_id = u.id
`;

/**
 * One row per teacher for a month: every active teacher, and an inactive one for
 * as long as money is left over or something happened in that month. Leaving
 * those out would make the totals disagree with the ledger.
 */
export async function findMonthlyTeacherBalances(
  db: Queryable,
  year: number,
  month: number,
): Promise<TeacherMonthlyBalanceRow[]> {
  const { rows } = await db.query<TeacherMonthlyBalanceRow>(
    `SELECT * FROM (${MONTHLY_BALANCE_SELECT} WHERE u.role = 'TEACHER') balances
      WHERE is_active OR has_allocation OR order_count > 0 OR available_minor <> 0
         OR spent_minor <> 0 OR refunded_minor <> 0 OR topup_minor <> 0 OR adjusted_minor <> 0
      ORDER BY teacher_name, teacher_id`,
    [year, month],
  );
  return rows;
}

export async function findTeacherMonthlyBalance(
  db: Queryable,
  teacherId: number,
  year: number,
  month: number,
): Promise<TeacherMonthlyBalanceRow | undefined> {
  const { rows } = await db.query<TeacherMonthlyBalanceRow>(
    `${MONTHLY_BALANCE_SELECT}
      WHERE u.id = $3`,
    [year, month, teacherId],
  );
  return rows[0];
}

export interface MonthlyFundingRow {
  teacher_id: number;
  teacher_name: string;
  year: number;
  month: number;
  funded_minor: number;
}

/**
 * Money put into each teacher's budget per month: allocations, cash and
 * corrections. A month that has only cash or corrections is included.
 */
export async function listMonthlyFunding(
  db: Queryable,
  from: { year: number; month: number },
  to: { year: number; month: number },
): Promise<MonthlyFundingRow[]> {
  const { rows } = await db.query<MonthlyFundingRow>(
    `SELECT l.teacher_id, u.full_name AS teacher_name, l.year, l.month,
            SUM(l.amount_minor)::bigint AS funded_minor
       FROM budget_ledger l
       JOIN users u ON u.id = l.teacher_id
      WHERE l.entry_type IN ('allocation', 'topup', 'adjustment')
        AND l.year * 12 + l.month BETWEEN $1::int * 12 + $2::int AND $3::int * 12 + $4::int
      GROUP BY l.teacher_id, u.full_name, l.year, l.month
      ORDER BY l.year, l.month, u.full_name, l.teacher_id`,
    [from.year, from.month, to.year, to.month],
  );
  return rows;
}

export interface MonthTransactionRow {
  id: number;
  teacher_id: number;
  teacher_name: string;
  order_date: string;
  total_minor: number;
  status: string;
}

/** Successful (non-cancelled) orders placed within the budget month. */
export async function countMonthTransactions(
  db: Queryable,
  year: number,
  month: number,
  teacherId: number | undefined,
): Promise<number> {
  const { rows } = await db.query<{ total: number }>(
    `SELECT count(*)::int AS total
       FROM orders o
      WHERE o.status <> 'CANCELLED'
        AND o.order_date >= make_date($2, $3, 1)
        AND o.order_date < make_date($2, $3, 1) + INTERVAL '1 month'
        AND ($1::bigint IS NULL OR o.teacher_id = $1)`,
    [teacherId ?? null, year, month],
  );
  return rows[0]!.total;
}

export async function listMonthTransactions(
  db: Queryable,
  year: number,
  month: number,
  teacherId: number | undefined,
  limit: number,
  offset: number,
): Promise<MonthTransactionRow[]> {
  const { rows } = await db.query<MonthTransactionRow>(
    `SELECT o.id, o.teacher_id, u.full_name AS teacher_name,
            to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
            o.total_minor, o.status
       FROM orders o
       JOIN users u ON u.id = o.teacher_id
      WHERE o.status <> 'CANCELLED'
        AND o.order_date >= make_date($2, $3, 1)
        AND o.order_date < make_date($2, $3, 1) + INTERVAL '1 month'
        AND ($1::bigint IS NULL OR o.teacher_id = $1)
      ORDER BY o.order_date DESC, o.id DESC
      LIMIT $4 OFFSET $5`,
    [teacherId ?? null, year, month, limit, offset],
  );
  return rows;
}

export async function insertMonthlyAllocation(
  db: Queryable,
  input: {
    teacherId: number;
    year: number;
    month: number;
    amountMinor: number;
    actorUserId: number;
    reason: string;
  },
): Promise<{ allocationId: number; entry: BudgetEntryRow }> {
  const allocation = await db.query<{ id: number }>(
    `INSERT INTO budget_monthly_allocations (teacher_id, year, month, allocated_minor, created_by)
      VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [input.teacherId, input.year, input.month, input.amountMinor, input.actorUserId],
  );
  const { rows } = await db.query<BudgetEntryRow>(
    `INSERT INTO budget_ledger
        (teacher_id, year, month, entry_type, amount_minor, reason, created_by)
      VALUES ($1, $2, $3, 'allocation', $4, $5, $6)
      RETURNING id, teacher_id, budget_period_id, year, month, entry_type, amount_minor, order_id, reason, created_by, created_at`,
    [input.teacherId, input.year, input.month, input.amountMinor, input.reason, input.actorUserId],
  );
  return { allocationId: allocation.rows[0]!.id, entry: rows[0]! };
}

/** Insert a debit ledger entry for a delivered order. The caller must ensure
 * no duplicate debit exists for the same order (see staff-order.service.ts). */
export async function insertDebit(
  db: Queryable,
  input: {
    teacherId: number;
    periodId?: number | undefined;
    orderId: number;
    amountMinor: number;
    year: number;
    month: number;
    reason: string;
    actorUserId: number;
  },
): Promise<BudgetEntryRow> {
  const { rows } = await db.query<BudgetEntryRow>(
    `INSERT INTO budget_ledger
       (teacher_id, budget_period_id, year, month, entry_type, amount_minor, order_id, reason, created_by)
     VALUES ($1, $2, $3, $4, 'debit', $5, $6, $7, $8)
     RETURNING id, teacher_id, budget_period_id, year, month, entry_type, amount_minor, order_id, reason, created_by, created_at`,
    [
      input.teacherId,
      input.periodId ?? null,
      input.year,
      input.month,
      input.amountMinor,
      input.orderId,
      input.reason,
      input.actorUserId,
    ],
  );
  return rows[0]!;
}

export async function countLedgerEntries(
  db: Queryable,
  teacherId: number,
  year: number,
  month: number,
): Promise<number> {
  const { rows } = await db.query<{ total: number }>(
    `SELECT count(*)::int AS total FROM budget_ledger
      WHERE teacher_id = $1 AND year = $2 AND month = $3`,
    [teacherId, year, month],
  );
  return rows[0]!.total;
}

export async function listLedgerEntries(
  db: Queryable,
  teacherId: number,
  year: number,
  month: number,
  limit: number,
  offset: number,
): Promise<BudgetEntryRow[]> {
  const { rows } = await db.query<BudgetEntryRow>(
    `SELECT id, teacher_id, year, month, entry_type, amount_minor, reason, created_by, created_at, order_id
        FROM budget_ledger
       WHERE teacher_id = $1 AND year = $2 AND month = $3
       ORDER BY created_at DESC, id DESC
       LIMIT $4 OFFSET $5`,
    [teacherId, year, month, limit, offset],
  );
  return rows;
}

/** Record cash paid in ('topup') or a correction ('adjustment') for a month. */
export async function insertMoneyEntry(
  db: Queryable,
  input: {
    entryType: 'topup' | 'adjustment';
    teacherId: number;
    year: number;
    month: number;
    amountMinor: number;
    actorUserId: number;
    reason: string;
  },
): Promise<BudgetEntryRow> {
  const { rows } = await db.query<BudgetEntryRow>(
    `INSERT INTO budget_ledger
       (teacher_id, year, month, entry_type, amount_minor, reason, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, teacher_id, budget_period_id, year, month, entry_type, amount_minor, reason, created_by, created_at`,
    [
      input.teacherId,
      input.year,
      input.month,
      input.entryType,
      input.amountMinor,
      input.reason,
      input.actorUserId,
    ],
  );
  return rows[0]!;
}

/** Set how far below zero one teacher may go. Returns the previous amount. */
export async function setDebtAllowance(
  db: Queryable,
  teacherId: number,
  amountMinor: number,
): Promise<number> {
  const { rows } = await db.query<{ previous: number }>(
    `UPDATE users u SET debt_allowance_minor = $2
       FROM (SELECT id, debt_allowance_minor AS previous FROM users WHERE id = $1 FOR UPDATE) old
      WHERE u.id = old.id
      RETURNING old.previous`,
    [teacherId, amountMinor],
  );
  return rows[0]!.previous;
}

/** Budget periods are safe to expose to authenticated users so they can select their own period. */
export async function listBudgetPeriods(db: Queryable): Promise<BudgetPeriodRow[]> {
  const { rows } = await db.query<BudgetPeriodRow>(
    `SELECT id, name, starts_on, ends_on, is_active, created_at
       FROM budget_periods
      ORDER BY starts_on DESC, id DESC`,
  );
  return rows;
}
