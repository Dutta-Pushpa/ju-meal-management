import type {
  DashboardTransactionRow,
  TeacherDashboardProfileRow,
} from '../models/teacher-dashboard.model.js';
import type { CreatedOrder, OrderItemRow } from '../models/order.model.js';
import { presentOrder } from './order.view.js';

function money(amountPaisa: number) {
  const sign = amountPaisa < 0 ? '-' : '';
  return { amountPaisa, amountFormatted: `${sign}৳${(Math.abs(amountPaisa) / 100).toFixed(2)}` };
}

type OrderEntry = { row: CreatedOrder; items: OrderItemRow[] };

export function presentTeacherDashboard(data: {
  profile: TeacherDashboardProfileRow;
  asOfDate: string;
  ordering: {
    date: string;
    cutoffTime: string;
    timezone: string;
    isOpenToday: boolean;
    nextOrderDate: string | null;
  };
  budget: null | {
    period: { id: number; name: string; startsOn: string; endsOn: string };
    allocatedPaisa: number;
    availablePaisa: number;
    spentPaisa: number;
  };
  todayOrders: OrderEntry[];
  restaurants: Array<{
    id: number;
    name: string;
    nameBn: string | null;
    description: string | null;
    menu: Array<{
      id: number;
      name: string;
      description: string | null;
      category: string | null;
      pricePaisa: number;
      customizationOptions: unknown[];
    }>;
  }>;
  recentTransactions: DashboardTransactionRow[];
  recentOrders: OrderEntry[];
}) {
  const utilizationPercent =
    data.budget && data.budget.allocatedPaisa > 0
      ? Math.round(
          Math.min(100, Math.max(0, (data.budget.spentPaisa / data.budget.allocatedPaisa) * 100)),
        )
      : 0;

  return {
    asOfDate: data.asOfDate,
    profile: {
      id: data.profile.id,
      fullName: data.profile.full_name,
      email: data.profile.email,
      designation: data.profile.designation,
      department: data.profile.department,
    },
    budget: data.budget
      ? {
          period: data.budget.period,
          allocated: money(data.budget.allocatedPaisa),
          spent: money(data.budget.spentPaisa),
          remaining: money(data.budget.availablePaisa),
          utilizationPercent,
          isLow:
            data.budget.allocatedPaisa > 0 &&
            data.budget.availablePaisa <= data.budget.allocatedPaisa * 0.2,
        }
      : null,
    ordering: data.ordering,
    todayOrders: data.todayOrders.map(({ row, items }) => presentOrder(row, items)),
    restaurants: data.restaurants.map((restaurant) => ({
      id: restaurant.id,
      name: restaurant.name,
      nameBn: restaurant.nameBn,
      description: restaurant.description,
      menu: restaurant.menu.map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        category: item.category,
        price: money(item.pricePaisa),
        customizationOptions: item.customizationOptions,
      })),
    })),
    recentTransactions: data.recentTransactions.map((row) => ({
      id: row.id,
      budgetPeriodId: row.budget_period_id,
      entryType: row.entry_type,
      amount: money(row.amount_paisa),
      orderId: row.order_id,
      reason: row.reason,
      createdBy: row.created_by,
      createdAt: row.created_at.toISOString(),
    })),
    recentOrders: data.recentOrders.map(({ row, items }) => presentOrder(row, items)),
  };
}

export function presentTeacherProfile(profile: TeacherDashboardProfileRow) {
  return {
    id: profile.id,
    fullName: profile.full_name,
    email: profile.email,
    designation: profile.designation,
    department: profile.department,
  };
}
