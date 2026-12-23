import type { Database } from '../db/pool.js';
import { notFound } from '../utils/errors.js';
import { getMyOrders } from './order.service.js';
import * as budgets from '../models/teacher-budget.model.js';
import * as dashboard from '../models/teacher-dashboard.model.js';

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export async function getTeacherDashboard(db: Database, teacherId: number) {
  const profile = await dashboard.findTeacherProfile(db, teacherId);
  if (!profile) throw notFound('Teacher account not found.');

  const orderingContext = await dashboard.findOrderingContext(db);
  const disabledDates = new Set(orderingContext.disabled_dates ?? []);
  const orderingOpenToday =
    !disabledDates.has(orderingContext.today) &&
    orderingContext.local_time < orderingContext.cutoff_time;

  let nextOrderDate: string | null = null;
  for (let offset = orderingOpenToday ? 0 : 1; offset <= 31; offset += 1) {
    const candidate = addDays(orderingContext.today, offset);
    if (!disabledDates.has(candidate)) {
      nextOrderDate = candidate;
      break;
    }
  }

  const period = await dashboard.findActiveBudgetPeriod(db, orderingContext.today);
  const budget = period ? await budgets.findBudgetSummary(db, teacherId, period.id) : undefined;
  const [todayOrders, recentOrders, restaurantRows, transactions] = await Promise.all([
    getMyOrders(db, teacherId, { orderDate: orderingContext.today }, 1, 100),
    getMyOrders(db, teacherId, {}, 1, 5),
    dashboard.listAvailableRestaurants(db),
    dashboard.listRecentTransactions(db, teacherId),
  ]);

  const restaurants = new Map<
    number,
    {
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
    }
  >();

  for (const row of restaurantRows) {
    let restaurant = restaurants.get(row.id);
    if (!restaurant) {
      restaurant = {
        id: row.id,
        name: row.name,
        nameBn: row.name_bn,
        description: row.description,
        menu: [],
      };
      restaurants.set(row.id, restaurant);
    }
    if (row.menu_item_id !== null && row.menu_item_name !== null && row.price_paisa !== null) {
      restaurant.menu.push({
        id: row.menu_item_id,
        name: row.menu_item_name,
        description: row.menu_item_description,
        category: row.category,
        pricePaisa: row.price_paisa,
        customizationOptions: row.customization_options ?? [],
      });
    }
  }

  return {
    profile,
    asOfDate: orderingContext.today,
    ordering: {
      date: orderingContext.today,
      cutoffTime: orderingContext.cutoff_time,
      timezone: orderingContext.timezone,
      isOpenToday: orderingOpenToday,
      nextOrderDate,
    },
    budget: budget
      ? {
          period: {
            id: budget.period_id,
            name: budget.period_name,
            startsOn: budget.starts_on,
            endsOn: budget.ends_on,
          },
          allocatedPaisa: budget.allocated_paisa,
          availablePaisa: budget.available_paisa,
          spentPaisa:
            budget.allocated_paisa +
            budget.refunded_paisa +
            budget.adjusted_paisa -
            budget.available_paisa,
        }
      : null,
    todayOrders: todayOrders.orders.map(({ row, items }) => ({ row, items })),
    restaurants: [...restaurants.values()],
    recentTransactions: transactions,
    recentOrders: recentOrders.orders.map(({ row, items }) => ({ row, items })),
  };
}

export async function updateOwnDepartment(
  db: Database,
  teacherId: number,
  department: string | null,
) {
  const updated = await dashboard.updateTeacherDepartment(db, teacherId, department);
  if (!updated) throw notFound('Teacher account not found.');
  return updated;
}
