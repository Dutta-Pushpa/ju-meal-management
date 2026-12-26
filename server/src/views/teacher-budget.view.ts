import type { TeacherBudgetSummaryRow } from '../models/teacher-budget.model.js';
import type { BudgetEntryRow } from '../models/budget.model.js';
import { monthLabel } from '../utils/dhaka-month.js';
import { presentMoney } from '../utils/money.js';
import { presentBalance } from './budget-admin.view.js';

export function presentTeacherBudget(
  row: TeacherBudgetSummaryRow,
  year: number,
  month: number,
  orderLimitMinor: number | null,
) {
  const yearMonth = `${year}-${String(month).padStart(2, '0')}`;
  // Day 0 of the next month is the last day of this one.
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    year,
    month,
    period: {
      id: yearMonth,
      name: monthLabel(year, month),
      startsOn: `${yearMonth}-01`,
      endsOn: `${yearMonth}-${lastDay}`,
    },
    hasAllocation: row.has_allocation,
    ...presentBalance(row),
    available: presentMoney(row.available_minor),
    debtAllowance: presentMoney(row.debt_allowance_minor),
    /** The most the next order may cost; `null` when there is no limit. */
    orderLimit: orderLimitMinor === null ? null : presentMoney(orderLimitMinor),
  };
}

export function presentTeacherLedgerEntry(row: BudgetEntryRow) {
  return {
    id: row.id,
    teacherId: row.teacher_id,
    budgetPeriodId: row.budget_period_id ?? null,
    entryType: row.entry_type,
    amount: presentMoney(row.amount_minor),
    orderId: row.order_id ?? null,
    reason: row.reason,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
  };
}
