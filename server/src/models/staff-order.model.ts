import type { Queryable } from '../db/pool.js';
import {
  CANCELLATION_COLUMNS,
  ORDER_ITEM_COLUMNS,
  type CancellationRow,
  type OrderItemRow,
} from './order.model.js';

export interface StaffOrderFilters {
  from: string;
  to: string;
  /** Part of the teacher's name, in any case. */
  search?: string | undefined;
  locationId?: number | undefined;
  itemStatus?: 'PENDING' | 'COLLECTED' | 'DELIVERED' | undefined;
  status?: 'CONFIRMED' | 'COLLECTED' | 'DELIVERED' | 'CANCELLED' | undefined;
  teacherId?: number | undefined;
}

export interface StaffOrderRow extends CancellationRow {
  id: number;
  teacher_id: number;
  teacher_name: string;
  order_date: string;
  status: 'CONFIRMED' | 'COLLECTED' | 'DELIVERED' | 'CANCELLED';
  total_minor: number;
  alternative_item_name: string | null;
  alternative_unit_price_minor: number | null;
  confirmed_at: Date;
  delivered_at: Date | null;
  delivered_by_name: string | null;
  /** Price of the dishes as ordered, before any change of the cost. */
  ordered_minor: number;
}

/** What one dish of an order, the whole line, really cost. */
export interface ItemCost {
  itemId: number;
  costMinor: number;
}

export type StaffOrderItemRow = OrderItemRow & { order_id: number; notes: string | null };

export async function lockOrderStatus(db: Queryable, orderId: number) {
  const { rows } = await db.query<{
    id: number;
    teacher_id: number;
    order_date: string;
    status: StaffOrderRow['status'];
    total_minor: number;
  }>(
    `SELECT o.id, o.teacher_id, o.total_minor, to_char(o.order_date, 'YYYY-MM-DD') AS order_date, o.status
       FROM orders o WHERE o.id = $1 FOR UPDATE`,
    [orderId],
  );
  return rows[0];
}

export async function setOrderStatus(
  db: Queryable,
  orderId: number,
  status: Exclude<StaffOrderRow['status'], 'CANCELLED'>,
): Promise<void> {
  await db.query(`UPDATE orders SET status = $2 WHERE id = $1`, [orderId, status]);
}

/** Record who handed the order over, and what was served instead of a dish, if anything. */
export async function setOrderDelivered(
  db: Queryable,
  orderId: number,
  input: { alternativeItemName?: string | undefined; actorId: number },
): Promise<void> {
  await db.query(
    `UPDATE orders
        SET actual_cost_minor = total_minor,
            alternative_item_name = COALESCE($2, alternative_item_name),
            delivery_confirmed_at = now(),
            delivery_confirmed_by = $3
      WHERE id = $1`,
    [orderId, input.alternativeItemName ?? null, input.actorId],
  );
}

/** Whether every dish of an order has been collected. */
export async function isFullyCollected(db: Queryable, orderId: number): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM order_items WHERE order_id = $1 AND status = 'PENDING' LIMIT 1`,
    [orderId],
  );
  return rows.length === 0;
}

export async function lockOrderItemStatus(db: Queryable, itemId: number) {
  const { rows } = await db.query<{
    id: number;
    order_id: number;
    order_status: StaffOrderRow['status'];
    status: 'PENDING' | 'COLLECTED' | 'DELIVERED';
  }>(
    `SELECT i.id, i.order_id, o.status AS order_status, i.status
       FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE i.id = $1 FOR UPDATE OF i, o`,
    [itemId],
  );
  return rows[0];
}

export async function setOrderItemStatus(
  db: Queryable,
  itemId: number,
  status: 'COLLECTED' | 'DELIVERED',
): Promise<void> {
  await db.query(`UPDATE order_items SET status = $2 WHERE id = $1`, [itemId, status]);
}

/**
 * Bring the items of an order up to the order's own status, and return the ones
 * that changed with the status they had. Items staff already moved further ahead
 * one by one are left alone.
 */
export async function advanceOrderItems(
  db: Queryable,
  orderId: number,
  status: 'COLLECTED' | 'DELIVERED',
  /** Only the dishes from this location. */
  locationId?: number,
): Promise<Array<{ id: number; old_status: string }>> {
  const behind = status === 'COLLECTED' ? ['PENDING'] : ['PENDING', 'COLLECTED'];
  const { rows } = await db.query<{ id: number; old_status: string }>(
    `UPDATE order_items i SET status = $2
       FROM (SELECT id, status FROM order_items
              WHERE order_id = $1 AND status = ANY($3::text[])
                AND ($4::bigint IS NULL OR food_location_id = $4) FOR UPDATE) old
      WHERE i.id = old.id
      RETURNING i.id, old.status AS old_status`,
    [orderId, status, behind, locationId ?? null],
  );
  return rows;
}

export async function insertStatusEvent(
  db: Queryable,
  input: {
    orderId: number;
    itemId?: number;
    oldStatus: string;
    newStatus: string;
    actorId: number;
    note: string | null;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO order_status_events
       (order_id, order_item_id, old_status, new_status, changed_by, note)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      input.orderId,
      input.itemId ?? null,
      input.oldStatus,
      input.newStatus,
      input.actorId,
      input.note,
    ],
  );
}

const ORDER_FILTERS = `
      WHERE o.order_date BETWEEN $1::date AND $2::date
        AND ($3::bigint IS NULL OR EXISTS (
              SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.food_location_id = $3))
        AND ($4::text IS NOT NULL OR o.status <> 'CANCELLED')
        AND ($4::text IS NULL OR o.status = $4)
        AND ($5::bigint IS NULL OR o.teacher_id = $5)
        AND ($6::text IS NULL OR strpos(lower(u.full_name), lower($6)) > 0)
        AND ($7::text IS NULL OR EXISTS (
              SELECT 1 FROM order_items i
               WHERE i.order_id = o.id AND i.status = $7
                 AND ($3::bigint IS NULL OR i.food_location_id = $3)))`;

function filterValues(filters: StaffOrderFilters): unknown[] {
  return [
    filters.from,
    filters.to,
    filters.locationId ?? null,
    filters.status ?? null,
    filters.teacherId ?? null,
    filters.search ?? null,
    filters.itemStatus ?? null,
  ];
}

/**
 * How many orders match, and what they cost together, whatever page is shown.
 * For one location only the dishes from there are added up.
 */
export async function totalStaffOrders(
  db: Queryable,
  filters: StaffOrderFilters,
): Promise<{ count: number; total_minor: number }> {
  const { rows } = await db.query<{ count: number; total_minor: number }>(
    `SELECT count(*)::int AS count, COALESCE(sum(
              CASE WHEN $3::bigint IS NULL THEN o.total_minor
                   ELSE (SELECT sum(COALESCE(i.actual_cost_minor, i.line_total_minor))
                           FROM order_items i
                          WHERE i.order_id = o.id AND i.food_location_id = $3)
              END), 0)::bigint AS total_minor
       FROM orders o JOIN users u ON u.id = o.teacher_id ${ORDER_FILTERS}`,
    filterValues(filters),
  );
  return rows[0]!;
}

export async function listStaffOrders(
  db: Queryable,
  filters: StaffOrderFilters,
  pageSize: number,
  offset: number,
): Promise<StaffOrderRow[]> {
  const { rows } = await db.query<StaffOrderRow>(
    `SELECT o.id, o.teacher_id, u.full_name AS teacher_name,
            to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
            o.status, o.total_minor, o.confirmed_at, ${CANCELLATION_COLUMNS},
            o.alternative_item_name, o.alternative_unit_price_minor,
            o.delivery_confirmed_at AS delivered_at, deliverer.full_name AS delivered_by_name,
            COALESCE((SELECT sum(i.line_total_minor) FROM order_items i WHERE i.order_id = o.id),
                     o.total_minor)::bigint AS ordered_minor
       FROM orders o
       JOIN users u ON u.id = o.teacher_id
       LEFT JOIN users deliverer ON deliverer.id = o.delivery_confirmed_by
       ${ORDER_FILTERS}
      ORDER BY o.order_date DESC, u.full_name, o.created_at, o.id
      LIMIT $8 OFFSET $9`,
    [...filterValues(filters), pageSize, offset],
  );
  return rows;
}

/** Orders of one day with dishes that are still to be collected at a location. */
export async function listUncollectedOrderIds(
  db: Queryable,
  date: string,
  locationId: number,
): Promise<number[]> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT o.id FROM orders o
      WHERE o.order_date = $1::date AND o.status = 'CONFIRMED'
        AND EXISTS (SELECT 1 FROM order_items i
                     WHERE i.order_id = o.id AND i.food_location_id = $2 AND i.status = 'PENDING')
      ORDER BY o.id`,
    [date, locationId],
  );
  return rows.map((row) => row.id);
}

export async function findStaffOrderItems(
  db: Queryable,
  orderIds: number[],
): Promise<StaffOrderItemRow[]> {
  if (orderIds.length === 0) return [];
  const { rows } = await db.query<StaffOrderItemRow>(
    `SELECT i.order_id, i.notes, ${ORDER_ITEM_COLUMNS}
       FROM order_items i JOIN food_locations l ON l.id = i.food_location_id
      WHERE i.order_id = ANY($1::bigint[]) ORDER BY i.order_id, i.id`,
    [orderIds],
  );
  return rows;
}

/** Record what one dish of an order really cost. */
export async function setItemCost(db: Queryable, itemId: number, costMinor: number): Promise<void> {
  await db.query(`UPDATE order_items SET actual_cost_minor = $2 WHERE id = $1`, [
    itemId,
    costMinor,
  ]);
}

/** Record what the dishes of an order cost together. */
export async function setOrderCost(
  db: Queryable,
  orderId: number,
  costMinor: number,
): Promise<void> {
  await db.query(`UPDATE orders SET total_minor = $2, actual_cost_minor = $2 WHERE id = $1`, [
    orderId,
    costMinor,
  ]);
}
