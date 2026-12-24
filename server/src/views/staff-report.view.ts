import type { TeacherBudgetReportRow } from '../models/staff-report.model.js';
import type {
  getDailyReport,
  MonthlyTeacherReportMonth,
} from '../services/staff-report.service.js';
import { presentMoney } from '../utils/money.js';
import { presentMonthlyBudget, presentMonthlyBudgetRow } from './budget-admin.view.js';
import { presentDeliveryDay } from './delivery.view.js';

export function presentDailyReport(result: Awaited<ReturnType<typeof getDailyReport>>) {
  return {
    date: result.date,
    onDuty: presentDeliveryDay(result.deliveryDay),
    statusSummary: {
      total: result.statusSummary.total,
      pending: result.statusSummary.pending,
      processing: result.statusSummary.processing,
      delivered: result.statusSummary.delivered,
      cancelled: result.statusSummary.cancelled,
      spendingOnDelivered: presentMoney(result.statusSummary.spendingOnDeliveredMinor),
    },
    locations: result.locations.map((row) => ({
      location: { id: row.location_id!, name: row.location_name! },
      orderCount: row.order_count,
      total: presentMoney(row.total_minor),
    })),
    dailyTotal: presentMoney(result.dailyTotalMinor),
  };
}

export function presentBudgetReport(rows: TeacherBudgetReportRow[]) {
  return {
    data: rows.map((row) => ({
      teacher: { id: row.teacher_id, fullName: row.teacher_name },
      allocated: presentMoney(row.allocated_minor),
      spent: presentMoney(row.spent_minor),
      refunded: presentMoney(row.refunded_minor),
      adjusted: presentMoney(row.adjusted_minor),
      available: presentMoney(row.available_minor),
    })),
    meta: { total: rows.length },
  };
}

export function presentMonthlyTeacherReport(months: MonthlyTeacherReportMonth[]) {
  return {
    months: months.map((month) => {
      const { totals } = presentMonthlyBudget(
        month.teachers.map((teacher) => teacher.balance),
        month,
      ).meta;
      return {
        year: month.year,
        month: month.month,
        label: month.label,
        totals: {
          ...totals,
          orders: month.teachers.reduce((sum, teacher) => sum + teacher.orders.total, 0),
          cancelled: month.teachers.reduce((sum, teacher) => sum + teacher.orders.cancelled, 0),
        },
        teachers: month.teachers.map(({ balance, orders, deliveredSpendingMinor }) => ({
          ...presentMonthlyBudgetRow(balance),
          orders: { ...orders, deliveredSpending: presentMoney(deliveredSpendingMinor) },
        })),
      };
    }),
  };
}
