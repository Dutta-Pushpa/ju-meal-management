import { withTransaction, type Database, type Queryable } from '../db/pool.js';
import { badRequest, isAppError, notFound, unprocessable } from '../utils/errors.js';
import { monthOf } from '../utils/dhaka-month.js';
import { formatMoney } from '../utils/money.js';
import { writeAudit } from '../models/audit.model.js';
import type { ItemCost } from '../models/staff-order.model.js';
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

type Stage = 'CONFIRMED' | 'COLLECTED' | 'DELIVERED';

/** How far the dishes from one location have got: as far as the slowest of them. */
function stageOf(items: staffOrders.StaffOrderItemRow[]): Stage {
  if (items.some((item) => item.status === 'PENDING')) return 'CONFIRMED';
  return items.some((item) => item.status === 'COLLECTED') ? 'COLLECTED' : 'DELIVERED';
}

function countProgress(stages: string[]) {
  const having = (stage: Stage) => stages.filter((entry) => entry === stage).length;
  return {
    toCollect: having('CONFIRMED'),
    toDeliver: having('COLLECTED'),
    delivered: having('DELIVERED'),
  };
}

/**
 * One day's orders by location: what to buy where, and how far it has got. An
 * order with dishes from two locations appears at both, each time with the
 * stage and the cost of the dishes from there.
 */
export async function getGroupedStaffOrders(db: Database, date: string) {
  const rows = await staffOrders.listStaffOrders(db, { from: date, to: date }, WHOLE_DAY, 0);
  const all = await withItems(db, rows);
  const names = new Map(
    all.flatMap(({ items }) => items.map((item) => [item.food_location_id, item.location_name])),
  );

  const locations = [...names]
    .sort(([, a], [, b]) => a.localeCompare(b))
    .map(([locationId, name]) => {
      const orders = all.flatMap(({ row, items }) => {
        const here = items.filter((item) => item.food_location_id === locationId);
        if (here.length === 0) return [];
        const costMinor = here.reduce((sum, item) => sum + item.cost_minor, 0);
        return [{ row, items, here, stage: stageOf(here), costMinor }];
      });
      const dishes = new Map<string, { quantity: number; toCollect: number }>();
      for (const item of orders.flatMap((order) => order.here)) {
        const dish = dishes.get(item.item_name_snapshot) ?? { quantity: 0, toCollect: 0 };
        dish.quantity += item.quantity;
        if (item.status === 'PENDING') dish.toCollect += item.quantity;
        dishes.set(item.item_name_snapshot, dish);
      }
      return {
        location: { id: locationId, name },
        teacherCount: new Set(orders.map(({ row }) => row.teacher_id)).size,
        totalMinor: orders.reduce((sum, order) => sum + order.costMinor, 0),
        progress: countProgress(orders.map((order) => order.stage)),
        itemSummary: [...dishes].map(([dish, counts]) => ({ name: dish, ...counts })),
        orders,
      };
    });

  return {
    date,
    orderCount: rows.length,
    progress: countProgress(rows.map((row) => row.status)),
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
        locationId: input.locationId,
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

/**
 * Set what dishes of an order really cost, and settle the difference with the
 * teacher. The new total is always added up here from all the dishes, so the
 * order, its dishes and the ledger cannot drift apart.
 */
async function applyItemCosts(
  tx: Queryable,
  order: { id: number; teacher_id: number; order_date: string; total_minor: number },
  costs: ItemCost[],
  reason: string | null,
  actorId: number,
): Promise<{ costMinor: number; changed: boolean }> {
  const items = await orders.findOrderItems(tx, order.id);
  const wanted = new Map(costs.map((cost) => [cost.itemId, cost.costMinor]));
  if (
    wanted.size !== costs.length ||
    costs.some(({ itemId }) => !items.some((i) => i.id === itemId))
  ) {
    throw badRequest('Each cost must name a different dish of this order.');
  }
  const changes = items.filter(
    (item) => (wanted.get(item.id) ?? item.cost_minor) !== item.cost_minor,
  );
  if (changes.length === 0) return { costMinor: order.total_minor, changed: false };
  if (changes.some((item) => item.status === 'PENDING')) {
    throw unprocessable(
      'INVALID_STATUS_TRANSITION',
      'The cost of a dish can be changed once it has been collected.',
    );
  }

  const costMinor = items.reduce((sum, item) => sum + (wanted.get(item.id) ?? item.cost_minor), 0);
  const described = changes
    .map(
      (item) =>
        `${item.item_name_snapshot} changed from ${formatMoney(item.cost_minor)} to ${formatMoney(wanted.get(item.id)!)}`,
    )
    .join(', ');
  for (const item of changes) await staffOrders.setItemCost(tx, item.id, wanted.get(item.id)!);
  await staffOrders.setOrderCost(tx, order.id, costMinor);
  await bookCostDifference(
    tx,
    order,
    costMinor,
    `Real cost of ${described}${reason ? `: ${reason}` : ''}`,
    actorId,
  );
  await writeAudit(tx, {
    actorUserId: actorId,
    action: 'order.cost_adjusted',
    entityType: 'order',
    entityId: order.id,
    metadata: {
      teacherId: order.teacher_id,
      previousMinor: order.total_minor,
      costMinor,
      items: changes.map((item) => ({
        itemId: item.id,
        previousMinor: item.cost_minor,
        costMinor: wanted.get(item.id)!,
      })),
      reason,
    },
  });
  return { costMinor, changed: true };
}

/**
 * Correct what dishes cost, for example when one was dearer than on the menu.
 * Possible from the moment a dish is collected, and also after delivery.
 */
export async function adjustOrderCost(
  db: Database,
  input: { orderId: number; costs: ItemCost[]; reason: string; actorId: number },
): Promise<{ previousMinor: number; costMinor: number }> {
  return withTransaction(
    db,
    async (tx) => {
      const order = await staffOrders.lockOrderStatus(tx, input.orderId);
      if (!order) throw notFound('Order not found.');
      if (order.status === 'CANCELLED') {
        throw unprocessable('INVALID_STATUS_TRANSITION', 'A cancelled order costs nothing.');
      }
      const result = await applyItemCosts(tx, order, input.costs, input.reason, input.actorId);
      if (!result.changed) throw badRequest('Those are already the recorded costs.');
      return { previousMinor: order.total_minor, costMinor: result.costMinor };
    },
    'SERIALIZABLE',
  );
}

/** Move an order on to COLLECTED or DELIVERED, with its history. */
async function advanceOrder(
  tx: Queryable,
  order: { id: number; status: string },
  input: { status: 'COLLECTED' | 'DELIVERED'; actorId: number; note: string | null },
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await staffOrders.setOrderStatus(tx, order.id, input.status);
  await staffOrders.insertStatusEvent(tx, {
    orderId: order.id,
    oldStatus: order.status,
    newStatus: input.status,
    actorId: input.actorId,
    note: input.note,
  });
  await writeAudit(tx, {
    actorUserId: input.actorId,
    action: 'order.status.changed',
    entityType: 'order',
    entityId: order.id,
    metadata: { oldStatus: order.status, newStatus: input.status, note: input.note, ...metadata },
  });
}

export async function changeOrderStatus(
  db: Database,
  input: {
    orderId: number;
    status: 'COLLECTED' | 'DELIVERED';
    actorId: number;
    note: string | null;
    /** Collect only the dishes from this location; the order follows when it has them all. */
    locationId?: number | undefined;
    /** What dishes really cost, if known on delivery. */
    costs?: ItemCost[] | undefined;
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

        // The menu price was debited when the order was placed. If the dishes
        // turned out dearer or cheaper, only the difference is booked now.
        await applyItemCosts(tx, order, input.costs ?? [], input.note, input.actorId);
        await staffOrders.setOrderDelivered(tx, order.id, {
          alternativeItemName: input.alternativeItemName,
          actorId: input.actorId,
        });
      }

      const moved = await staffOrders.advanceOrderItems(
        tx,
        order.id,
        input.status,
        input.locationId,
      );
      if (input.locationId !== undefined && moved.length === 0) {
        throw unprocessable(
          'INVALID_STATUS_TRANSITION',
          'Nothing of this order is waiting to be collected there.',
        );
      }
      for (const item of moved) {
        await staffOrders.insertStatusEvent(tx, {
          orderId: order.id,
          itemId: item.id,
          oldStatus: item.old_status,
          newStatus: input.status,
          actorId: input.actorId,
          note: input.note,
        });
      }

      if (input.status === 'COLLECTED' && !(await staffOrders.isFullyCollected(tx, order.id))) {
        await writeAudit(tx, {
          actorUserId: input.actorId,
          action: 'order.partly_collected',
          entityType: 'order',
          entityId: order.id,
          metadata: { locationId: input.locationId, note: input.note },
        });
        return { oldStatus: order.status, status: order.status };
      }
      await advanceOrder(
        tx,
        order,
        input,
        input.status === 'DELIVERED'
          ? { alternativeItemName: input.alternativeItemName ?? null }
          : {},
      );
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
    // With its last dish collected, the whole order is ready to be delivered.
    if (
      item.order_status === 'CONFIRMED' &&
      (await staffOrders.isFullyCollected(tx, item.order_id))
    ) {
      await advanceOrder(
        tx,
        { id: item.order_id, status: item.order_status },
        { status: 'COLLECTED', actorId: input.actorId, note: input.note },
      );
    }
    return { oldStatus: item.status, status: input.status };
  });
}
