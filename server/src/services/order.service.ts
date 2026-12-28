import { withTransaction, type Database, type Queryable } from '../db/pool.js';
import type { OrderItemInput, OrderQueryFilters } from '../models/order.model.js';
import * as orders from '../models/order.model.js';
import { internal, notFound, unprocessable } from '../utils/errors.js';
import { writeAudit } from '../models/audit.model.js';
import { listSettings } from './settings.service.js';
import { formatMoney } from '../utils/money.js';

export interface PlaceOrderInput {
  teacherId: number;
  orderDate: string;
  idempotencyKey: string;
  items: OrderItemInput[];
  alternativeItemName?: string | null;
  alternativeUnitPriceMinor?: number | null;
}

export async function placeOrder(db: Database, input: PlaceOrderInput) {
  return withTransaction(
    db,
    async (tx) => {
      if (!(await orders.lockTeacher(tx, input.teacherId))) {
        throw notFound('Active teacher account not found.');
      }

      const existingId = await orders.findByIdempotencyKey(
        tx,
        input.teacherId,
        input.idempotencyKey,
      );
      if (existingId !== undefined) {
        const existing = await loadOrder(tx, existingId);
        return { ...existing, replayed: true };
      }

      const rule = await orders.checkOrderingRules(tx, input.orderDate);
      if (rule.closed) {
        throw unprocessable('ORDERING_CLOSED', 'The ordering cutoff for this date has passed.');
      }

      // Monthly budgets do not require a legacy budget period; the debit is
      // booked to the order's Dhaka month (year/month) in the ledger.
      const periodId = await orders.findPeriodForDate(tx, input.orderDate);

      const itemIds = [...new Set(input.items.map((item) => item.menuItemId))];
      const pricedItems = await orders.findPricedItems(tx, itemIds);
      if (pricedItems.length !== itemIds.length) {
        throw unprocessable('ITEM_UNAVAILABLE', 'A requested menu item is unavailable.');
      }
      const byId = new Map(pricedItems.map((item) => [item.id, item]));
      const totalMinor = input.items.reduce((sum, line) => {
        const item = byId.get(line.menuItemId)!;
        const lineTotal = item.price_minor * line.quantity;
        if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(sum + lineTotal)) {
          throw unprocessable(
            'BUDGET_INSUFFICIENT',
            'The order total exceeds the supported amount.',
          );
        }
        return sum + lineTotal;
      }, 0);

      const orderYear = parseInt(input.orderDate.slice(0, 4), 10);
      const orderMonth = parseInt(input.orderDate.slice(5, 7), 10);

      await assertAffordable(tx, input.teacherId, totalMinor, {
        year: orderYear,
        month: orderMonth,
      });

      const orderId = await orders.createOrder(tx, {
        teacherId: input.teacherId,
        orderDate: input.orderDate,
        totalMinor,
        idempotencyKey: input.idempotencyKey,
        alternativeItemName: input.alternativeItemName ?? null,
        alternativeUnitPriceMinor: input.alternativeUnitPriceMinor ?? null,
      });
      for (const line of input.items) {
        await orders.createOrderItem(tx, orderId, byId.get(line.menuItemId)!, line);
      }
      await orders.createDebit(tx, {
        teacherId: input.teacherId,
        periodId,
        orderId,
        totalMinor,
        year: orderYear,
        month: orderMonth,
      });
      await orders.insertConfirmedEvent(tx, orderId, input.teacherId);
      return { ...(await loadOrder(tx, orderId)), replayed: false };
    },
    'SERIALIZABLE',
  );
}

/**
 * The most one order may cost this teacher now, or `null` for no limit.
 *
 * One order may exceed the balance, as far as the policy allows. After it the
 * balance is below zero, and nothing more can be ordered until money is added
 * that covers the debt; what is owed comes off that money by itself, because
 * the balance is the sum of the ledger. A personal allowance, which an
 * administrator granted this teacher, can be used in any number of orders.
 */
export function orderLimit(
  balanceMinor: number,
  allowanceMinor: number,
  policy: { overdraftAllowed: boolean; maxDebtMinor: number },
): number | null {
  const own = Math.max(0, balanceMinor + allowanceMinor);
  if (!policy.overdraftAllowed || balanceMinor < 0) return own;
  return policy.maxDebtMinor === 0 ? null : own + policy.maxDebtMinor;
}

export async function getOrderLimit(
  db: Queryable,
  teacherId: number,
  at: { year: number; month: number },
): Promise<{ balanceMinor: number; limitMinor: number | null }> {
  const balanceMinor = await orders.getAvailableBalance(db, teacherId, at.year, at.month);
  const allowance = await orders.getTeacherDebtAllowance(db, teacherId);
  const settings = new Map((await listSettings(db)).map((row) => [row.key, row.value]));
  const limitMinor = orderLimit(balanceMinor, allowance, {
    overdraftAllowed: settings.get('negative_balance_allowed') === true,
    maxDebtMinor: Number(settings.get('max_debt_minor')),
  });
  return { balanceMinor, limitMinor };
}

async function assertAffordable(
  tx: Queryable,
  teacherId: number,
  totalMinor: number,
  at: { year: number; month: number },
): Promise<void> {
  const { balanceMinor, limitMinor } = await getOrderLimit(tx, teacherId, at);
  if (limitMinor === null || totalMinor <= limitMinor) return;
  throw unprocessable(
    'BUDGET_INSUFFICIENT',
    balanceMinor < 0
      ? `Your account is ${formatMoney(-balanceMinor)} below zero. Add money to it before you order again.`
      : `This order costs ${formatMoney(totalMinor)}, but you can spend at most ${formatMoney(limitMinor)}.`,
  );
}

async function loadOrder(db: Parameters<typeof orders.findOrder>[0], id: number) {
  const order = await orders.findOrder(db, id);
  if (!order) throw notFound('Order not found.');
  return { order, items: await orders.findOrderItems(db, id) };
}

export async function getMyOrders(
  db: Database,
  teacherId: number,
  filters: OrderQueryFilters,
  page: number,
  pageSize: number,
) {
  const total = await orders.countTeacherOrders(db, teacherId, filters);
  const rows = await orders.listTeacherOrders(
    db,
    teacherId,
    filters,
    pageSize,
    (page - 1) * pageSize,
  );
  const items = await orders.findItemsForOrders(
    db,
    rows.map((row) => row.id),
  );
  const grouped = new Map<number, typeof items>();
  for (const item of items)
    grouped.set(item.order_id, [...(grouped.get(item.order_id) ?? []), item]);
  return {
    orders: rows.map((row) => ({ row, items: grouped.get(row.id) ?? [] })),
    total,
  };
}

export async function getMyOrder(db: Database, orderId: number, teacherId: number) {
  const order = await orders.findTeacherOrder(db, orderId, teacherId);
  if (!order) throw notFound('Order not found.');
  return { order, items: await orders.findOrderItems(db, orderId) };
}

export async function cancelOrder(
  db: Database,
  input: {
    orderId: number;
    actorId: number;
    actorRole: 'TEACHER' | 'STAFF' | 'ADMIN';
    reason: string | undefined;
  },
) {
  return withTransaction(db, async (tx) => {
    const order = await orders.lockOrderForCancellation(tx, input.orderId);
    if (!order || (input.actorRole === 'TEACHER' && order.teacher_id !== input.actorId)) {
      throw notFound('Order not found.');
    }
    if (order.status !== 'CONFIRMED') {
      throw unprocessable('INVALID_STATUS_TRANSITION', 'Only confirmed orders can be cancelled.');
    }

    // Food that has been bought cannot be given back. Staff set the cost of a
    // dish that was not available to zero instead.
    if ((await orders.findOrderItems(tx, order.id)).some((item) => item.status !== 'PENDING')) {
      throw unprocessable(
        'INVALID_STATUS_TRANSITION',
        'Some dishes of this order have already been collected, so it cannot be cancelled.',
      );
    }

    const staffOverride = input.actorRole !== 'TEACHER';
    if (!staffOverride) {
      const cutoff = await orders.checkCancellationRules(tx, order.order_date);
      if (cutoff.closed) {
        throw unprocessable('CUTOFF_PASSED', 'The cancellation cutoff for this date has passed.');
      }
    }

    // The refund returns the money to the month the debit was recorded in, so
    // monthly balances (and any carried-forward overdraft) stay consistent.
    const debit = await orders.findOrderDebitRecord(tx, input.orderId);
    if (debit === undefined) throw internal('Order debit record is missing.');
    const reason = input.reason ?? 'Cancelled by teacher before cutoff';
    await orders.cancelOrder(tx, input.orderId);
    await orders.insertRefund(tx, {
      teacherId: order.teacher_id,
      periodId: debit.budget_period_id ?? undefined,
      year: debit.year ?? undefined,
      month: debit.month ?? undefined,
      orderId: order.id,
      amountMinor: order.total_minor,
      reason,
      actorId: input.actorId,
    });
    await orders.insertCancelledEvent(tx, order.id, order.status, input.actorId, reason);
    if (staffOverride) {
      await writeAudit(tx, {
        actorUserId: input.actorId,
        action: 'order.cancelled_by_staff',
        entityType: 'order',
        entityId: order.id,
        metadata: { teacherId: order.teacher_id, reason },
      });
    }
    return loadOrder(tx, order.id);
  });
}
