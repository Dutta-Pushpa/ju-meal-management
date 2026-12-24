import { withTransaction, type Database, type Queryable } from '../db/pool.js';
import { conflict, notFound, unprocessable } from '../utils/errors.js';
import { isExclusionViolation, isUniqueViolation } from '../utils/pg-errors.js';
import { writeAudit } from '../models/audit.model.js';
import * as budget from '../models/budget.model.js';
import { getAvailableBalance } from '../models/order.model.js';
import { currentDhakaMonth, monthIndex, monthLabel, monthsEndingAt } from '../utils/dhaka-month.js';
import { formatMoney } from '../utils/money.js';

export async function createBudgetPeriod(
  db: Database,
  input: { name: string; startsOn: string; endsOn: string },
  actorUserId: number,
) {
  try {
    return await withTransaction(db, async (tx) => {
      const period = await budget.insertPeriod(tx, input);
      await writeAudit(tx, {
        actorUserId,
        action: 'budget.period.created',
        entityType: 'budget_period',
        entityId: period.id,
        metadata: {
          name: period.name,
          startsOn: period.starts_on,
          endsOn: period.ends_on,
          rolledOverBalance: await budget.listRolloverBalances(tx, input.startsOn),
        },
      });
      return {
        ...period,
        rolledOverBalance: await budget.listRolloverBalances(tx, input.startsOn),
      };
    });
  } catch (error) {
    if (isExclusionViolation(error)) {
      throw conflict('BUDGET_PERIOD_ALREADY_EXISTS', 'Budget periods cannot overlap.');
    }
    if (isUniqueViolation(error)) {
      throw conflict(
        'BUDGET_PERIOD_ALREADY_EXISTS',
        'A budget period with that name already exists.',
      );
    }
    throw error;
  }
}

/** The most that can be entered at once: 100,000 taka. It catches extra zeros. */
export const MAX_ENTRY_MINOR = 10_000_000;

interface MoneyInput {
  teacherId: number;
  year: number;
  month: number;
  amountMinor: number;
  reason: string;
  actorUserId: number;
}

/**
 * A finished month is history: its balance has already been carried forward, and
 * reports for it have been read. Corrections belong in the current month.
 */
function assertMonthOpen(year: number, month: number): void {
  const now = currentDhakaMonth();
  if (monthIndex(year, month) < monthIndex(now.year, now.month)) {
    throw unprocessable(
      'INVALID_STATUS_TRANSITION',
      `${monthLabel(year, month)} is over. Record this in ${monthLabel(now.year, now.month)} instead.`,
    );
  }
}

async function lockActiveTeacher(tx: Queryable, teacherId: number): Promise<void> {
  const teacher = await budget.lockTeacher(tx, teacherId);
  if (!teacher?.is_active) throw notFound('No active teacher with that id.');
}

/** Set a teacher's budget for a month. Each teacher gets one allocation a month. */
export async function allocateBudget(db: Database, input: MoneyInput) {
  assertMonthOpen(input.year, input.month);
  try {
    return await withTransaction(db, async (tx) => {
      await lockActiveTeacher(tx, input.teacherId);
      return writeAllocation(tx, input);
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict(
        'DUPLICATE_ALLOCATION',
        'The teacher already has an allocation for this month. Add cash or make a correction to change it.',
      );
    }
    throw error;
  }
}

/**
 * Give the same allocation to every active teacher who has none for the month.
 * Running it again is harmless: teachers who already have one are left alone.
 */
export async function allocateToRemaining(
  db: Database,
  input: Omit<MoneyInput, 'teacherId'>,
): Promise<{ teacherIds: number[] }> {
  assertMonthOpen(input.year, input.month);
  try {
    return await withTransaction(db, async (tx) => {
      const teacherIds = await budget.lockTeachersWithoutAllocation(tx, input.year, input.month);
      for (const teacherId of teacherIds) await writeAllocation(tx, { ...input, teacherId });
      return { teacherIds };
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict(
        'DUPLICATE_ALLOCATION',
        'Somebody else allocated a budget at the same moment, so nothing was saved. Try again.',
      );
    }
    throw error;
  }
}

async function writeAllocation(tx: Queryable, input: MoneyInput) {
  const { allocationId, entry } = await budget.insertMonthlyAllocation(tx, input);
  await writeAudit(tx, {
    actorUserId: input.actorUserId,
    action: 'budget.monthly.allocated',
    entityType: 'budget_monthly_allocation',
    entityId: allocationId,
    metadata: {
      teacherId: input.teacherId,
      year: input.year,
      month: input.month,
      amountMinor: input.amountMinor,
    },
  });
  return {
    allocation: {
      id: allocationId,
      teacherId: input.teacherId,
      year: input.year,
      month: input.month,
      amountMinor: input.amountMinor,
    },
    ledgerEntry: entry,
  };
}

/** Record cash a teacher paid in. It can be spent straight away. */
export async function addCash(db: Database, input: MoneyInput) {
  assertMonthOpen(input.year, input.month);
  return withTransaction(db, async (tx) => {
    await lockActiveTeacher(tx, input.teacherId);
    return writeMoneyEntry(tx, 'topup', input);
  });
}

/**
 * Correct a teacher's budget up or down. It counts at once and is part of what
 * later months carry forward.
 *
 * Taking away more than the teacher has is refused unless `allowNegative` is
 * set, because it is usually a slip. It runs SERIALIZABLE, like placing an
 * order, so neither can act on a balance the other is changing.
 */
export async function adjustBudget(db: Database, input: MoneyInput & { allowNegative: boolean }) {
  assertMonthOpen(input.year, input.month);
  return withTransaction(
    db,
    async (tx) => {
      // An inactive teacher may still have money to be paid back.
      if (!(await budget.lockTeacher(tx, input.teacherId))) {
        throw notFound('No teacher with that id.');
      }
      if (input.amountMinor < 0 && !input.allowNegative) {
        const available = await getAvailableBalance(tx, input.teacherId, input.year, input.month);
        if (available + input.amountMinor < 0) {
          throw unprocessable(
            'BALANCE_WOULD_BE_NEGATIVE',
            `The teacher has ${formatMoney(available)} left, so this would leave ${formatMoney(available + input.amountMinor)}.`,
          );
        }
      }
      return writeMoneyEntry(tx, 'adjustment', input);
    },
    'SERIALIZABLE',
  );
}

/** Insert a cash or correction entry with its audit record. */
export async function writeMoneyEntry(
  tx: Queryable,
  entryType: 'topup' | 'adjustment',
  input: MoneyInput,
  extraMetadata: Record<string, unknown> = {},
) {
  const entry = await budget.insertMoneyEntry(tx, { ...input, entryType });
  await writeAudit(tx, {
    actorUserId: input.actorUserId,
    action: entryType === 'topup' ? 'budget.cash_added' : 'budget.monthly.adjusted',
    entityType: 'budget_ledger',
    entityId: entry.id,
    metadata: {
      teacherId: input.teacherId,
      year: input.year,
      month: input.month,
      amountMinor: input.amountMinor,
      ...extraMetadata,
    },
  });
  return entry;
}

/** Change how far below zero one teacher may go. Zero takes the permission away. */
export async function changeDebtAllowance(
  db: Database,
  input: { teacherId: number; amountMinor: number; actorUserId: number },
): Promise<void> {
  await withTransaction(db, async (tx) => {
    if (!(await budget.lockTeacher(tx, input.teacherId))) {
      throw notFound('No teacher with that id.');
    }
    const previousMinor = await budget.setDebtAllowance(tx, input.teacherId, input.amountMinor);
    await writeAudit(tx, {
      actorUserId: input.actorUserId,
      action: 'budget.debt_allowance.changed',
      entityType: 'user',
      entityId: input.teacherId,
      metadata: { previousMinor, amountMinor: input.amountMinor },
    });
  });
}

export async function getBudgetLedger(
  db: Database,
  teacherId: number,
  year: number,
  month: number,
  page: number,
  perPage: number,
) {
  if (!(await budget.teacherExists(db, teacherId))) throw notFound('Teacher not found.');
  const total = await budget.countLedgerEntries(db, teacherId, year, month);
  const entries = await budget.listLedgerEntries(
    db,
    teacherId,
    year,
    month,
    perPage,
    (page - 1) * perPage,
  );
  return { entries, total };
}

/** The monthly budget table: one row per teacher, see the model for who is in it. */
export function getMonthlySummary(db: Database, year: number, month: number) {
  return budget.findMonthlyTeacherBalances(db, year, month);
}

/** Successful (non-cancelled) orders of one budget month. */
export async function getMonthTransactions(
  db: Database,
  input: {
    year: number;
    month: number;
    teacherId?: number | undefined;
    page: number;
    perPage: number;
  },
) {
  const total = await budget.countMonthTransactions(db, input.year, input.month, input.teacherId);
  const rows = await budget.listMonthTransactions(
    db,
    input.year,
    input.month,
    input.teacherId,
    input.perPage,
    (input.page - 1) * input.perPage,
  );
  return { rows, total };
}

export interface BudgetHistory {
  anchor: { year: number; month: number };
  months: Array<{
    year: number;
    month: number;
    label: string;
    totalAllocatedMinor: number;
    teachers: Array<{ teacherId: number; teacherName: string; allocatedMinor: number }>;
  }>;
  grandTotalMinor: number;
}

/** Money put into the budgets in the six months ending with the given one. */
export async function getBudgetHistory(
  db: Database,
  anchorYear: number,
  anchorMonth: number,
): Promise<BudgetHistory> {
  const anchor = { year: anchorYear, month: anchorMonth };
  const window = monthsEndingAt(anchorYear, anchorMonth, 6);
  const rows = await budget.listMonthlyFunding(db, window[0]!, anchor);
  const months = window.map((at) => {
    const teachers = rows
      .filter((row) => row.year === at.year && row.month === at.month)
      .map((row) => ({
        teacherId: row.teacher_id,
        teacherName: row.teacher_name,
        allocatedMinor: row.funded_minor,
      }));
    return {
      ...at,
      totalAllocatedMinor: teachers.reduce((sum, teacher) => sum + teacher.allocatedMinor, 0),
      teachers,
    };
  });
  return {
    anchor,
    months,
    grandTotalMinor: months.reduce((sum, month) => sum + month.totalAllocatedMinor, 0),
  };
}
