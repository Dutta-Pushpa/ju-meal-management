import { count, money } from './format';
import type {
  BudgetRequest,
  BudgetSummary,
  DeliveryDay,
  MonthlyBudgetMeta,
  Order,
  Role,
} from './types';

/** What each role should know about right now. Free of the network, so it can be tested. */

export interface Notice {
  id: string;
  /** Problems and work to do are counted on the bell; news is only listed. */
  tone: 'danger' | 'warning' | 'info';
  title: string;
  detail: string;
  /** The page where it is dealt with. */
  view: string;
  /** The number shown beside that page in the menu. */
  badge?: number;
}

/** Balances below this (100 taka) are low. */
export const LOW_BALANCE_MINOR = 10_000;
/** A decision on a request, or a refund, stays news for this long. */
const NEWS_MS = 3 * 24 * 60 * 60 * 1000;

export function minutesUntil(clock: string, deadline: string): number {
  const minutes = (time: string) => {
    const [hours = 0, mins = 0] = time.split(':').map(Number);
    return hours * 60 + mins;
  };
  return minutes(deadline) - minutes(clock);
}

/** 95 as "1 h 35 min". */
export function duration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours} h` : '', rest || !hours ? `${rest} min` : ''].filter(Boolean).join(' ');
}

export function teacherNotices({
  budget,
  todaysOrders,
  recentOrders,
  requests,
  clock,
  orderBy,
  now,
}: {
  budget: BudgetSummary;
  todaysOrders: Order[];
  recentOrders: Order[];
  requests: BudgetRequest[];
  /** `HH:mm` in Dhaka. */
  clock: string;
  orderBy: string;
  now: number;
}): Notice[] {
  const notices: Notice[] = [];
  const balance = budget.available.amountMinor;
  if (balance < 0) {
    notices.push({
      id: 'debt',
      tone: 'danger',
      title: `You owe ${money(-balance)}`,
      detail: 'You can order again once it is paid in, or covered by your next budget.',
      view: 'budget',
      badge: 1,
    });
  } else if (balance < LOW_BALANCE_MINOR) {
    notices.push({
      id: 'low',
      tone: 'warning',
      title: `Only ${money(balance)} left`,
      detail: budget.hasAllocation
        ? 'Pay in more cash to the administrator to keep ordering.'
        : `No budget has been allocated for ${budget.period.name} yet.`,
      view: 'budget',
      badge: 1,
    });
  }
  const live = todaysOrders.filter((order) => order.status !== 'CANCELLED');
  const left = minutesUntil(clock, orderBy);
  if (!live.length && left > 0 && left <= 60) {
    notices.push({
      id: 'deadline',
      tone: 'warning',
      title: `Ordering closes in ${duration(left)}`,
      detail: `You have not ordered for today. The deadline is ${orderBy}.`,
      view: 'meals',
      badge: 1,
    });
  }
  for (const order of live.filter((o) => o.status === 'COLLECTED')) {
    notices.push({
      id: `order-${order.id}`,
      tone: 'info',
      title: 'Your meal is on its way',
      detail: `Order #${order.id} was collected at ${order.foodLocations.map((place) => place.name).join(' and ')}.`,
      view: 'my-orders',
    });
  }
  for (const { id, total, cancellation } of recentOrders) {
    if (!cancellation?.automatic || now - Date.parse(cancellation.at) > NEWS_MS) continue;
    notices.push({
      id: `undelivered-${id}`,
      tone: 'info',
      title: `Order #${id} was not delivered`,
      detail: `It was cancelled and ${money(total.amountMinor)} is back in your balance.`,
      view: 'my-orders',
    });
  }
  for (const request of requests) {
    if (!request.decidedAt || now - Date.parse(request.decidedAt) > NEWS_MS) continue;
    notices.push({
      id: `request-${request.id}`,
      tone: 'info',
      title: `Your request was ${request.status}`,
      detail: `${request.requestType === 'budget_increase' ? 'More budget' : 'Debt allowance'}: ${money(request.amount.amountMinor)}.`,
      view: 'budget',
    });
  }
  return notices;
}

export function deliveryNotices({
  role,
  userId,
  day,
  toCollect,
  toDeliver,
}: {
  role: Role;
  userId: number;
  day: DeliveryDay;
  toCollect: number;
  toDeliver: number;
}): Notice[] {
  const notices: Notice[] = [];
  const open = toCollect + toDeliver;
  if (open > 0 && !day.staff) {
    notices.push({
      id: 'nobody',
      tone: 'danger',
      title: 'Nobody is assigned to deliver today',
      detail: `${count(open, 'order')} still open.`,
      view: 'routine',
      badge: role === 'ADMIN' ? 1 : undefined,
    });
  }
  if (open > 0) {
    notices.push({
      id: 'open',
      tone: 'warning',
      title: `${count(open, 'order')} still open today`,
      detail: `${toCollect} to collect, ${toDeliver} to deliver. Those not marked as delivered by midnight are cancelled and refunded.`,
      view: 'operations',
      badge: open,
    });
  }
  if (day.staff?.id === userId) {
    notices.push({
      id: 'duty',
      tone: 'info',
      title: 'You deliver today',
      detail: day.note || 'You are on the routine for today.',
      view: 'operations',
    });
  }
  return notices;
}

export function budgetNotices(meta: MonthlyBudgetMeta, pendingRequests: number): Notice[] {
  const notices: Notice[] = [];
  if (pendingRequests > 0) {
    notices.push({
      id: 'requests',
      tone: 'warning',
      title: `${count(pendingRequests, 'budget request')} to decide`,
      detail: 'Teachers are waiting for an answer.',
      view: 'monthly-budget',
      badge: pendingRequests,
    });
  }
  if (meta.withoutAllocation > 0) {
    notices.push({
      id: 'unallocated',
      tone: 'warning',
      title: `${count(meta.withoutAllocation, 'teacher')} without a budget`,
      detail: `Nothing has been allocated to them for ${meta.month.label}.`,
      view: 'monthly-budget',
    });
  }
  if (meta.inDebt > 0) {
    notices.push({
      id: 'in-debt',
      tone: 'info',
      title: `${count(meta.inDebt, 'teacher')} below zero`,
      detail: 'What they owe is taken off next month’s budget.',
      view: 'monthly-budget',
    });
  }
  return notices;
}
