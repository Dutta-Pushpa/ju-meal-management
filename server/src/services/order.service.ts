import { withTransaction, type Database, type Queryable } from '../db/pool.js';
import type {
  MultiRestaurantOrderInput,
  OrderItemInput,
  OrderQueryFilters,
} from '../models/order.model.js';
import * as orders from '../models/order.model.js';
import { internal, notFound, unprocessable } from '../utils/errors.js';
import { writeAudit } from '../models/audit.model.js';

export interface PlaceOrderInput {
  teacherId: number;
  orderDate: string;
  foodLocationId: number;
  idempotencyKey: string;
  items: OrderItemInput[];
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
      if (rule.disabled) {
        throw unprocessable('ORDERING_DISABLED', 'Ordering is disabled for this date.');
      }
      if (rule.closed) {
        throw unprocessable('ORDERING_CLOSED', 'The ordering cutoff for this date has passed.');
      }

      const periodId = await orders.findPeriodForDate(tx, input.orderDate);
      if (periodId === undefined) throw notFound('No active budget period covers this order date.');

      const itemIds: number[] = [
        ...new Set(input.items.map((item: OrderItemInput) => item.menuItemId)),
      ];
      const pricedItems = await orders.findPricedItems(tx, itemIds);
      if (pricedItems.length !== itemIds.length) {
        throw unprocessable('ITEM_UNAVAILABLE', 'A requested menu item is unavailable.');
      }
      const locations = new Set(pricedItems.map((item) => item.food_location_id));
      if (locations.size !== 1 || !locations.has(input.foodLocationId)) {
        throw unprocessable(
          'MIXED_LOCATIONS',
          'An order must contain items from exactly one location.',
        );
      }

      const byId = new Map(pricedItems.map((item) => [item.id, item]));
      const totalPaisa = input.items.reduce((sum, line) => {
        const item = byId.get(line.menuItemId)!;
        const lineTotal = item.price_paisa * line.quantity;
        if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(sum + lineTotal)) {
          throw unprocessable(
            'BUDGET_INSUFFICIENT',
            'The order total exceeds the supported amount.',
          );
        }
        return sum + lineTotal;
      }, 0);

      const available = await orders.getAvailableBalance(tx, input.teacherId, periodId);
      if (totalPaisa > available) {
        throw unprocessable('BUDGET_INSUFFICIENT', 'Order total exceeds the available balance.');
      }

      const orderId = await orders.createOrder(tx, {
        teacherId: input.teacherId,
        orderDate: input.orderDate,
        locationId: input.foodLocationId,
        totalPaisa,
        idempotencyKey: input.idempotencyKey,
      });
      for (const line of input.items) {
        await orders.createOrderItem(tx, orderId, byId.get(line.menuItemId)!, line);
      }
      await orders.createDebit(tx, { teacherId: input.teacherId, periodId, orderId, totalPaisa });
      await orders.insertConfirmedEvent(tx, orderId, input.teacherId);
      return { ...(await loadOrder(tx, orderId)), replayed: false };
    },
    'SERIALIZABLE',
  );
}

async function loadOrder(db: Parameters<typeof orders.findOrder>[0], id: number) {
  const order = await orders.findOrder(db, id);
  if (!order) throw notFound('Order not found.');
  return {
    order,
    items: await orders.findOrderItems(db, id),
    refundPaisa: await orders.findOrderRefundPaisa(db, id),
    timeline: await orders.findOrderTimeline(db, id),
  };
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
  return {
    order,
    items: await orders.findOrderItems(db, orderId),
    refundPaisa: await orders.findOrderRefundPaisa(db, orderId),
    timeline: await orders.findOrderTimeline(db, orderId),
  };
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

    const staffOverride = input.actorRole !== 'TEACHER';
    if (!staffOverride) {
      const cutoff = await orders.checkOrderingRules(tx, order.order_date);
      if (cutoff.closed) {
        throw unprocessable('CUTOFF_PASSED', 'The cancellation cutoff for this date has passed.');
      }
    }

    const periodId = await orders.findOrderBudgetPeriod(tx, input.orderId);
    if (periodId === undefined) throw internal('Order debit record is missing.');
    const reason = input.reason ?? 'Cancelled by teacher before cutoff';
    await orders.cancelOrder(tx, input.orderId, {
      reason,
      cancelledBy: input.actorId,
    });
    await orders.insertRefund(tx, {
      teacherId: order.teacher_id,
      periodId,
      orderId: order.id,
      amountPaisa: order.total_paisa,
      reason,
      actorId: input.actorId,
    });
    await orders.insertCancelledEvent(tx, order.id, input.actorId, reason);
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

/** One teacher submission, many vendor orders, one budget debit per vendor order. */
export async function placeMultiRestaurantOrder(db: Database, input: MultiRestaurantOrderInput) {
  return withTransaction(
    db,
    async (tx) => {
      if (!(await orders.lockTeacher(tx, input.teacherId)))
        throw notFound('Active teacher account not found.');
      const existingBatch = await orders.findCheckoutBatch(
        tx,
        input.teacherId,
        input.idempotencyKey,
      );
      if (existingBatch)
        return {
          batchId: existingBatch.id,
          replayed: true,
          orders: await ordersForBatch(tx, existingBatch.id),
        };
      const rule = await orders.checkOrderingRules(tx, input.orderDate);
      if (rule.disabled)
        throw unprocessable('ORDERING_DISABLED', 'Ordering is disabled for this date.');
      if (rule.closed)
        throw unprocessable('ORDERING_CLOSED', 'The ordering cutoff for this date has passed.');
      const periodId = await orders.findPeriodForDate(tx, input.orderDate);
      if (periodId === undefined) throw notFound('No active budget period covers this order date.');
      if (!input.items.length)
        throw unprocessable('ITEM_UNAVAILABLE', 'At least one item is required.');
      const itemIds: number[] = [
        ...new Set(input.items.map((item: OrderItemInput) => item.menuItemId)),
      ];
      const priced = await orders.findPricedItems(tx, itemIds);
      if (priced.length !== itemIds.length)
        throw unprocessable('ITEM_UNAVAILABLE', 'A requested menu item is unavailable.');
      const byId = new Map(priced.map((item) => [item.id, item]));
      const grouped = new Map<
        number,
        Array<{ item: (typeof priced)[number]; input: OrderItemInput }>
      >();
      for (const line of input.items) {
        const item = byId.get(line.menuItemId)!;
        if (
          line.customizations &&
          !validCustomizations(item.customization_options, line.customizations)
        ) {
          throw unprocessable(
            'ITEM_UNAVAILABLE',
            `Customization is not available for ${item.name}.`,
          );
        }
        const lines = grouped.get(item.food_location_id) ?? [];
        lines.push({ item, input: line });
        grouped.set(item.food_location_id, lines);
      }
      let totalPaisa = 0;
      for (const lines of grouped.values()) {
        const schedule = await orders.findVendorSchedule(
          tx,
          lines[0]!.item.food_location_id,
          input.orderDate,
        );
        if (!schedule)
          throw unprocessable(
            'ITEM_UNAVAILABLE',
            'A restaurant is not operating on the selected date.',
          );
        totalPaisa += lines.reduce(
          (sum, line) => sum + line.item.price_paisa * line.input.quantity,
          0,
        );
      }
      const available = await orders.getAvailableBalance(tx, input.teacherId, periodId);
      if (totalPaisa > available)
        throw unprocessable('BUDGET_INSUFFICIENT', 'Order total exceeds the available balance.');
      const batchId = await orders.createCheckoutBatch(tx, {
        teacherId: input.teacherId,
        orderDate: input.orderDate,
        idempotencyKey: input.idempotencyKey,
        totalPaisa,
      });
      const created = [];
      for (const [locationId, lines] of grouped) {
        const vendorTotal = lines.reduce(
          (sum, line) => sum + line.item.price_paisa * line.input.quantity,
          0,
        );
        const orderId = await orders.createOrder(tx, {
          teacherId: input.teacherId,
          orderDate: input.orderDate,
          locationId,
          totalPaisa: vendorTotal,
          idempotencyKey: `${input.idempotencyKey}:${locationId}`,
        });
        for (const line of lines) await orders.createOrderItem(tx, orderId, line.item, line.input);
        await orders.attachOrderToCheckoutBatch(tx, orderId, batchId);
        await orders.createDebit(tx, {
          teacherId: input.teacherId,
          periodId,
          orderId,
          totalPaisa: vendorTotal,
        });
        await orders.insertConfirmedEvent(tx, orderId, input.teacherId);
        created.push(await loadOrder(tx, orderId));
      }
      return { batchId, replayed: false, orders: created };
    },
    'SERIALIZABLE',
  );
}

async function ordersForBatch(db: Queryable, batchId: string) {
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM orders WHERE checkout_batch_id=$1 ORDER BY id`,
    [batchId],
  );
  return Promise.all(rows.map((row) => loadOrder(db, row.id)));
}

function validCustomizations(options: unknown[], selections: Record<string, string>) {
  if (!options.length) return Object.keys(selections).length === 0;
  return Object.entries(selections).every(([key, value]) =>
    options.some((option) => {
      if (!option || typeof option !== 'object') return false;
      const entry = option as { key?: string; choices?: string[] };
      return entry.key === key && Array.isArray(entry.choices) && entry.choices.includes(value);
    }),
  );
}

export async function editOrder(
  db: Database,
  input: { orderId: number; teacherId: number; items: OrderItemInput[]; reason: string | null },
) {
  return withTransaction(
    db,
    async (tx) => {
      const order = await orders.findTeacherOrder(tx, input.orderId, input.teacherId);
      if (!order) throw notFound('Order not found.');
      if (order.status !== 'CONFIRMED')
        throw unprocessable('INVALID_STATUS_TRANSITION', 'Only confirmed orders can be edited.');
      const rule = await orders.checkOrderingRules(tx, order.order_date);
      if (rule.closed) throw unprocessable('CUTOFF_PASSED', 'This order can no longer be edited.');
      const priced = await orders.findPricedItems(tx, [
        ...new Set(input.items.map((item) => item.menuItemId)),
      ]);
      if (priced.length !== new Set(input.items.map((item) => item.menuItemId)).size)
        throw unprocessable('ITEM_UNAVAILABLE', 'A requested menu item is unavailable.');
      const byId = new Map(priced.map((item) => [item.id, item]));
      if (
        new Set(priced.map((item) => item.food_location_id)).size !== 1 ||
        priced[0]?.food_location_id !== order.food_location_id
      )
        throw unprocessable(
          'MIXED_LOCATIONS',
          'An edited vendor order must stay with the same restaurant.',
        );
      const newTotal = input.items.reduce(
        (sum, line) => sum + byId.get(line.menuItemId)!.price_paisa * line.quantity,
        0,
      );
      const periodId = await orders.findOrderBudgetPeriod(tx, input.orderId);
      if (periodId === undefined) throw internal('Order debit record is missing.');
      const oldItems = await orders.findOrderItems(tx, input.orderId);
      const delta = newTotal - order.total_paisa;
      if (
        delta > 0 &&
        newTotal >
          order.total_paisa + (await orders.getAvailableBalance(tx, input.teacherId, periodId))
      )
        throw unprocessable(
          'BUDGET_INSUFFICIENT',
          'The edited order exceeds the available budget.',
        );
      if (delta !== 0)
        await orders.insertOrderAdjustment(tx, {
          teacherId: input.teacherId,
          periodId,
          orderId: input.orderId,
          amountPaisa: -delta,
          reason: 'Order edited before cutoff',
        });
      await orders.replaceOrderItems(
        tx,
        input.orderId,
        input.items.map((item) => ({ item: byId.get(item.menuItemId)!, input: item })),
      );
      await orders.updateOrderTotal(tx, input.orderId, newTotal);
      await orders.insertOrderEditEvent(tx, {
        orderId: input.orderId,
        teacherId: input.teacherId,
        previousTotalPaisa: order.total_paisa,
        newTotalPaisa: newTotal,
        previousItems: oldItems,
        newItems: input.items,
        reason: input.reason,
      });
      await writeAudit(tx, {
        actorUserId: input.teacherId,
        action: 'order.edited',
        entityType: 'order',
        entityId: input.orderId,
        metadata: {
          previousTotalPaisa: order.total_paisa,
          newTotalPaisa: newTotal,
          deltaPaisa: delta,
        },
      });
      return loadOrder(tx, input.orderId);
    },
    'SERIALIZABLE',
  );
}
