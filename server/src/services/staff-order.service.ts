import { withTransaction, type Database, type Queryable } from '../db/pool.js';
import { badRequest, isAppError, notFound, unprocessable } from '../utils/errors.js';
import { monthOf } from '../utils/dhaka-month.js';
import { formatMoney } from '../utils/money.js';
import { writeAudit } from '../models/audit.model.js';
import * as staffOrders from '../models/staff-order.model.js';
import * as orders from '../models/order.model.js';
import * as budget from '../models/budget.model.js';

async function withItems(db: Database, rows: staffOrders.StaffOrderRow[]) {
  const items = await staffOrders.findStaffOrderItems(
    db,
    rows.map((row) => row.id),
  );
  const byOrder = new Map<number, staffOrders.StaffOrderItemRow[]>();
  for (const item of items) {
    const list = byOrder.get(item.order_id);
    if (list) list.push(item);
    else byOrder.set(item.order_id, [item]);
  }
  return rows.map((row) => ({ row, items: byOrder.get(row.id) ?? [] }));
}

export async function getStaffOrders(
  db: Database,
  filters: staffOrders.StaffOrderFilters,
  page: number,
  pageSize: number,
) {
  const totals = await staffOrders.totalStaffOrders(db, filters);
  const rows = await staffOrders.listStaffOrders(db, filters, pageSize, (page - 1) * pageSize);
  return { orders: await withItems(db, rows), total: totals.count, totalMinor: totals.total_minor };
}

/** More orders than one day will ever have. */
const WHOLE_DAY = 10_000;

/** One day's orders by location: what to buy where, and how far it has got. */
export async function getGroupedStaffOrders(db: Database, date: string) {
  const rows = await staffOrders.listStaffOrders(db, { from: date, to: date }, WHOLE_DAY, 0);
  const all = await withItems(db, rows);

  const locations = [...new Set(rows.map((row) => row.food_location_id))].map((locationId) => {
    const orders = all.filter(({ row }) => row.food_location_id === locationId);
    const dishes = new Map<string, { quantity: number; toCollect: number }>();
    for (const { row, items } of orders) {
      for (const item of items) {
        const dish = dishes.get(item.item_name_snapshot) ?? { quantity: 0, toCollect: 0 };
        dish.quantity += item.quantity;
        if (row.status === 'CONFIRMED') dish.toCollect += item.quantity;
        dishes.set(item.item_name_snapshot, dish);
      }
    }
    const having = (status: string) => orders.filter(({ row }) => row.status === status).length;
    return {
      location: { id: locationId, name: orders[0]!.row.location_name },
      teacherCount: new Set(orders.map(({ row }) => row.teacher_id)).size,
      totalMinor: orders.reduce((sum, { row }) => sum + row.total_minor, 0),
      progress: {
        toCollect: having('CONFIRMED'),
        toDeliver: having('COLLECTED'),
        delivered: having('DELIVERED'),
      },
      itemSummary: [...dishes].map(([name, counts]) => ({ name, ...counts })),
      orders,
    };
  });

  return {
    date,
    orderCount: rows.length,
    locations,
    dailyTotalMinor: rows.reduce((sum, row) => sum + row.total_minor, 0),
  };
}

/**
 * Mark everything still waiting at one location as collected. Each order moves
 * in its own transaction, so one that somebody else has just changed does not
 * hold up the rest; those are counted and reported.
 */
export async function collectAll(
  db: Database,
  input: { date: string; locationId: number; actorId: number },
): Promise<{ collected: number; skipped: number }> {
  const ids = await staffOrders.listUncollectedOrderIds(db, input.date, input.locationId);
  let collected = 0;
  for (const orderId of ids) {
    try {
      await changeOrderStatus(db, {
        orderId,
        status: 'COLLECTED',
        actorId: input.actorId,
        note: null,
      });
      collected += 1;
    } catch (error) {
      if (!isAppError(error)) throw error;
    }
  }
  return { collected, skipped: ids.length - collected };
}

/**
 * Charge the teacher for the difference between two costs of one order, or give
 * it back. It is booked to the month of the order, like the order itself. The
 * food has been bought by then, so this may take the balance below zero; the
 * debt is carried into the next month.
 */
async function bookCostDifference(
  tx: Queryable,
  order: { id: number; teacher_id: number; order_date: string; total_minor: number },
  newCostMinor: number,
  reason: string,
  actorId: number,
): Promise<void> {
  const difference = newCostMinor - order.total_minor;
  if (difference === 0) return;
  const entry = { ...monthOf(order.order_date), teacherId: order.teacher_id, orderId: order.id };
  if (difference > 0) {
    await budget.insertDebit(tx, {
      ...entry,
      amountMinor: -difference,
      reason,
      actorUserId: actorId,
    });
  } else {
    await orders.insertRefund(tx, { ...entry, amountMinor: -difference, reason, actorId });
  }
}

/** Correct what a delivered order cost, for example when a dish was dearer. */
export async function adjustOrderCost(
  db: Database,
  input: { orderId: number; actualCostMinor: number; reason: string; actorId: number },
): Promise<{ previousMinor: number; costMinor: number }> {
  return withTransaction(
    db,
    async (tx) => {
      const order = await staffOrders.lockOrderStatus(tx, input.orderId);
      if (!order) throw notFound('Order not found.');
      if (order.status !== 'DELIVERED') {
        throw unprocessable(
          'INVALID_STATUS_TRANSITION',
          'The cost can be adjusted once the order has been delivered.',
        );
      }
      if (order.total_minor === input.actualCostMinor) {
        throw badRequest('That is already the recorded cost of this order.');
      }
      const change = `${formatMoney(order.total_minor)} to ${formatMoney(input.actualCostMinor)}`;
      await bookCostDifference(
        tx,
        order,
        input.actualCostMinor,
        `Cost of order #${order.id} changed from ${change}: ${input.reason}`,
        input.actorId,
      );
      await staffOrders.setOrderCost(tx, order.id, input.actualCostMinor);
      await writeAudit(tx, {
        actorUserId: input.actorId,
        action: 'order.cost_adjusted',
        entityType: 'order',
        entityId: order.id,
        metadata: {
          teacherId: order.teacher_id,
          previousMinor: order.total_minor,
          costMinor: input.actualCostMinor,
          reason: input.reason,
        },
      });
      return { previousMinor: order.total_minor, costMinor: input.actualCostMinor };
    },
    'SERIALIZABLE',
  );
}

export async function changeOrderStatus(
  db: Database,
  input: {
    orderId: number;
    status: 'COLLECTED' | 'DELIVERED';
    actorId: number;
    note: string | null;
    actualCostMinor?: number | undefined;
    alternativeItemName?: string | undefined;
  },
) {
  return withTransaction(
    db,
    async (tx) => {
      const order = await staffOrders.lockOrderStatus(tx, input.orderId);
      if (!order) throw notFound('Order not found.');
      const allowed =
        (order.status === 'CONFIRMED' && input.status === 'COLLECTED') ||
        (order.status === 'COLLECTED' && input.status === 'DELIVERED');
      if (!allowed) {
        throw unprocessable(
          'INVALID_STATUS_TRANSITION',
          'The requested order status transition is not allowed.',
        );
      }

      if (input.status === 'DELIVERED') {
        // Only orders from before budgets were debited at placement have no debit.
        if (!(await orders.findOrderDebitRecord(tx, order.id))) {
          await budget.insertDebit(tx, {
            ...monthOf(order.order_date),
            teacherId: order.teacher_id,
            orderId: order.id,
            amountMinor: -order.total_minor,
            reason: 'Meal delivery debit',
            actorUserId: input.actorId,
          });
        }

        // The price of the dishes was debited when the order was placed. If they
        // turned out dearer or cheaper, only the difference is booked now.
        const actualCost = input.actualCostMinor ?? order.total_minor;
        await bookCostDifference(
          tx,
          order,
          actualCost,
          `Actual cost of order #${order.id} on delivery`,
          input.actorId,
        );
        await staffOrders.setOrderDelivered(tx, order.id, {
          actualCostMinor: actualCost,
          alternativeItemName: input.alternativeItemName ?? undefined,
          actorId: input.actorId,
        });
      }

      await staffOrders.setOrderStatus(tx, order.id, input.status);
      await staffOrders.insertStatusEvent(tx, {
        orderId: order.id,
        oldStatus: order.status,
        newStatus: input.status,
        actorId: input.actorId,
        note: input.note,
      });
      for (const item of await staffOrders.advanceOrderItems(tx, order.id, input.status)) {
        await staffOrders.insertStatusEvent(tx, {
          orderId: order.id,
          itemId: item.id,
          oldStatus: item.old_status,
          newStatus: input.status,
          actorId: input.actorId,
          note: input.note,
        });
      }
      await writeAudit(tx, {
        actorUserId: input.actorId,
        action: 'order.status.changed',
        entityType: 'order',
        entityId: order.id,
        metadata: {
          oldStatus: order.status,
          newStatus: input.status,
          note: input.note,
          ...(input.status === 'DELIVERED'
            ? {
                actualCostMinor: input.actualCostMinor ?? null,
                alternativeItemName: input.alternativeItemName ?? null,
              }
            : {}),
        },
      });
      return { oldStatus: order.status, status: input.status };
    },
    // Changing a balance must not slip past an order being placed meanwhile.
    'SERIALIZABLE',
  );
}

export async function changeOrderItemStatus(
  db: Database,
  input: {
    itemId: number;
    status: 'COLLECTED' | 'DELIVERED';
    actorId: number;
    note: string | null;
  },
) {
  return withTransaction(db, async (tx) => {
    const item = await staffOrders.lockOrderItemStatus(tx, input.itemId);
    if (!item) throw notFound('Order item not found.');
    const allowed =
      (item.status === 'PENDING' && input.status === 'COLLECTED') ||
      (item.status === 'COLLECTED' && input.status === 'DELIVERED');
    if (item.order_status === 'CANCELLED' || !allowed) {
      throw unprocessable(
        'INVALID_STATUS_TRANSITION',
        'The requested order item status transition is not allowed.',
      );
    }
    await staffOrders.setOrderItemStatus(tx, item.id, input.status);
    await staffOrders.insertStatusEvent(tx, {
      orderId: item.order_id,
      itemId: item.id,
      oldStatus: item.status,
      newStatus: input.status,
      actorId: input.actorId,
      note: input.note,
    });
    await writeAudit(tx, {
      actorUserId: input.actorId,
      action: 'order.item_status.changed',
      entityType: 'order_item',
      entityId: item.id,
      metadata: {
        orderId: item.order_id,
        oldStatus: item.status,
        newStatus: input.status,
        note: input.note,
      },
    });
    return { oldStatus: item.status, status: input.status };
  });
}
