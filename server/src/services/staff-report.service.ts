import type { Database } from '../db/pool.js';
import { notFound } from '../utils/errors.js';
import * as reports from '../models/staff-report.model.js';
import * as budgets from '../models/budget.model.js';
import type { TeacherMonthlyBalanceRow } from '../models/budget.model.js';
import { listDeliveryDays } from '../models/delivery.model.js';
import { monthsEndingAt } from '../utils/dhaka-month.js';

export async function getDailyReport(db: Database, date: string) {
  const [totals, statusCounts, deliveryDays] = await Promise.all([
    reports.getDailyTotals(db, date),
    reports.getDailyStatusCounts(db, date),
    listDeliveryDays(db, date, date),
  ]);
  const count = (statuses: string[]) =>
    statusCounts
      .filter((row) => statuses.includes(row.status))
      .reduce((sum, row) => sum + row.count, 0);
  return {
    date,
    deliveryDay: deliveryDays[0]!,
    locations: totals.filter((row) => row.location_id !== null),
    dailyTotalMinor: totals.find((row) => row.is_total === 1)?.total_minor ?? 0,
    statusSummary: {
      total: count(statusCounts.map((row) => row.status)),
      // Orders are born CONFIRMED, so that is what "waiting for collection"
      // means; PENDING and ACCEPTED only exist in historical data.
      pending: count(['PENDING', 'ACCEPTED', 'CONFIRMED']),
      processing: count(['COLLECTED']),
      delivered: count(['DELIVERED']),
      cancelled: count(['CANCELLED']),
      spendingOnDeliveredMinor:
        statusCounts.find((row) => row.status === 'DELIVERED')?.total_minor ?? 0,
    },
  };
}

export async function getBudgetReport(db: Database, periodId: number) {
  if (!(await budgets.budgetPeriodExists(db, periodId))) throw notFound('Budget period not found.');
  return reports.listTeacherBudgetReport(db, periodId);
}

/** One teacher in one month: the balance of the month and the orders in it. */
export interface MonthlyTeacherReportRow {
  balance: TeacherMonthlyBalanceRow;
  orders: {
    total: number;
    pending: number;
    processing: number;
    delivered: number;
    cancelled: number;
  };
  deliveredSpendingMinor: number;
}

export interface MonthlyTeacherReportMonth {
  year: number;
  month: number;
  label: string;
  teachers: MonthlyTeacherReportRow[];
}

/**
 * The six months ending at the given one. The balances come from the same query
 * as the monthly budget page, so the two can never disagree.
 */
export async function getMonthlyTeacherReport(
  db: Database,
  anchorYear: number,
  anchorMonth: number,
): Promise<MonthlyTeacherReportMonth[]> {
  const window = monthsEndingAt(anchorYear, anchorMonth, 6);
  const [stats, ...balances] = await Promise.all([
    reports.getMonthlyOrderStats(db, anchorYear, anchorMonth),
    ...window.map((at) => budgets.findMonthlyTeacherBalances(db, at.year, at.month)),
  ]);
  const statsByKey = new Map(stats.map((row) => [`${row.ym}:${row.teacher_id}`, row]));

  return window.map((at, position) => {
    const ym = `${at.year}-${String(at.month).padStart(2, '0')}`;
    return {
      ...at,
      teachers: balances[position]!.map((balance) => {
        const stat = statsByKey.get(`${ym}:${balance.teacher_id}`);
        return {
          balance,
          orders: {
            total: stat?.total_orders ?? 0,
            pending: stat?.pending_orders ?? 0,
            processing: stat?.processing_orders ?? 0,
            delivered: stat?.delivered_orders ?? 0,
            cancelled: stat?.cancelled_orders ?? 0,
          },
          deliveredSpendingMinor: stat?.delivered_spent_minor ?? 0,
        };
      }),
    };
  });
}
