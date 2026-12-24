import type {
  BudgetEntryRow,
  MonthTransactionRow,
  TeacherMonthlyBalanceRow,
} from '../models/budget.model.js';
import type { BudgetHistory } from '../services/budget-admin.service.js';
import { currentDhakaMonth, monthLabel } from '../utils/dhaka-month.js';
import { presentMoney } from '../utils/money.js';

export function presentBudgetEntry(entry: BudgetEntryRow) {
  return {
    id: entry.id,
    teacherId: entry.teacher_id,
    budgetPeriodId: entry.budget_period_id ?? null,
    year: entry.year ?? null,
    month: entry.month ?? null,
    entryType: entry.entry_type,
    amount: presentMoney(entry.amount_minor),
    orderId: entry.order_id ?? null,
    reason: entry.reason,
    createdBy: entry.created_by,
    createdAt: entry.created_at.toISOString(),
  };
}

export function presentAllocation(result: {
  allocation: { id: number; teacherId: number; amountMinor: number; year: number; month: number };
  ledgerEntry: BudgetEntryRow;
}) {
  return {
    allocation: {
      id: result.allocation.id,
      teacherId: result.allocation.teacherId,
      year: result.allocation.year,
      month: result.allocation.month,
      amount: presentMoney(result.allocation.amountMinor),
    },
    ledgerEntry: presentBudgetEntry(result.ledgerEntry),
  };
}

export function presentMonthlyBudgetRow(row: TeacherMonthlyBalanceRow) {
  return {
    teacher: {
      id: row.teacher_id,
      fullName: row.teacher_name,
      email: row.email,
      isActive: row.is_active,
    },
    hasAllocation: row.has_allocation,
    ...presentBalance(row),
    /** Orders less refunds: what the teacher's meals really cost. */
    netSpent: presentMoney(row.spent_minor - row.refunded_minor),
    remaining: presentMoney(row.available_minor),
    orderCount: row.order_count,
    debtAllowance: presentMoney(row.debt_allowance_minor),
  };
}

/** The parts that make up a month's balance, the same wherever it is shown. */
export function presentBalance(row: TeacherMonthlyBalanceRow) {
  return {
    allocated: presentMoney(row.allocated_minor),
    cashAdded: presentMoney(row.topup_minor),
    adjusted: presentMoney(row.adjusted_minor),
    carryForward: presentMoney(row.carry_forward_minor),
    spent: presentMoney(row.spent_minor),
    refunded: presentMoney(row.refunded_minor),
  };
}

export function presentMonthlyBudget(
  rows: TeacherMonthlyBalanceRow[],
  at: { year: number; month: number },
) {
  const now = currentDhakaMonth();
  const sum = (pick: (row: TeacherMonthlyBalanceRow) => number) =>
    presentMoney(rows.reduce((total, row) => total + pick(row), 0));
  return {
    data: rows.map(presentMonthlyBudgetRow),
    meta: {
      total: rows.length,
      month: {
        ...at,
        label: monthLabel(at.year, at.month),
        isCurrent: at.year === now.year && at.month === now.month,
      },
      totals: {
        carryForward: sum((row) => row.carry_forward_minor),
        allocated: sum((row) => row.allocated_minor),
        cashAdded: sum((row) => row.topup_minor),
        adjusted: sum((row) => row.adjusted_minor),
        netSpent: sum((row) => row.spent_minor - row.refunded_minor),
        remaining: sum((row) => row.available_minor),
      },
      withoutAllocation: rows.filter((row) => row.is_active && !row.has_allocation).length,
      inDebt: rows.filter((row) => row.available_minor < 0).length,
    },
  };
}

/** Transaction id shown to users, derived from the order id. */
export function formatTransactionId(orderId: number): string {
  return `TXN-${String(orderId).padStart(6, '0')}`;
}

export function presentMonthTransaction(row: MonthTransactionRow) {
  return {
    id: row.id,
    transactionId: formatTransactionId(row.id),
    teacher: { id: row.teacher_id, fullName: row.teacher_name },
    orderDate: row.order_date,
    amount: presentMoney(row.total_minor),
    status: row.status,
  };
}

export function presentMonthTransactions(rows: MonthTransactionRow[]) {
  return { data: rows.map(presentMonthTransaction) };
}

export function presentBudgetHistory(history: BudgetHistory) {
  return {
    anchor: history.anchor,
    months: history.months.map((month) => ({
      year: month.year,
      month: month.month,
      label: month.label,
      totalAllocated: presentMoney(month.totalAllocatedMinor),
      teachers: month.teachers.map((teacher) => ({
        teacherId: teacher.teacherId,
        fullName: teacher.teacherName,
        allocated: presentMoney(teacher.allocatedMinor),
      })),
    })),
    grandTotal: presentMoney(history.grandTotalMinor),
  };
}
