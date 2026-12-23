import type { Queryable } from '../db/pool.js';

export interface OrderItemInput {
  menuItemId: number;
  quantity: number;
  notes: string | null;
  customizations?: Record<string, string>;
}

export interface PricedMenuItem {
  id: number;
  food_location_id: number;
  name: string;
  price_paisa: number;
  customization_options: unknown[];
}

export interface CreatedOrder {
  id: number;
  order_date: string;
  food_location_id: number;
  location_name: string;
  status: 'CONFIRMED' | 'COLLECTED' | 'DELIVERED' | 'CANCELLED';
  total_paisa: number;
  estimated_total_paisa: number;
  actual_total_paisa: number | null;
  actual_cost_note: string | null;
  actual_cost_recorded_at: Date | null;
  confirmed_at: Date;
  cancelled_at: Date | null;
  cancelled_reason: string | null;
  cancelled_by: number | null;
  cancelled_by_name: string | null;
}

export interface OrderReadRow extends CreatedOrder {
  teacher_id: number;
}

export interface MultiRestaurantOrderInput {
  teacherId: number;
  orderDate: string;
  idempotencyKey: string;
  items: OrderItemInput[];
}

export interface OrderQueryFilters {
  orderDate?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  status?: 'CONFIRMED' | 'COLLECTED' | 'DELIVERED' | 'CANCELLED' | undefined;
}

export interface OrderItemRow {
  id: number;
  menu_item_id: number | null;
  item_name_snapshot: string;
  unit_price_paisa_snapshot: number;
  quantity: number;
  line_total_paisa: number;
  notes?: string | null;
  customizations?: Record<string, string>;
}

export interface OrderStatusEventRow {
  id: number;
  order_item_id: number | null;
  old_status: string | null;
  new_status: string;
  changed_by: number;
  changed_by_name: string;
  note: string | null;
  created_at: Date;
}

/**
 * Columns shared by every order read. `total_paisa` is the estimate (the
 * amount debited at placement); `estimated_total_paisa` is its generated
 * alias. Cancellation and actual-cost columns are nullable until the
 * corresponding event happens.
 */
const ORDER_COLUMNS = `
  o.id, to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
  o.food_location_id, l.name AS location_name, o.status,
  o.total_paisa, o.estimated_total_paisa,
  o.actual_total_paisa, o.actual_cost_note, o.actual_cost_recorded_at,
  o.confirmed_at, o.cancelled_at, o.cancelled_reason, o.cancelled_by,
  cb.full_name AS cancelled_by_name`;

export async function findByIdempotencyKey(
  db: Queryable,
  teacherId: number,
  key: string,
): Promise<number | undefined> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM orders WHERE teacher_id = $1 AND idempotency_key = $2`,
    [teacherId, key],
  );
  return rows[0]?.id;
}

export async function lockTeacher(db: Queryable, teacherId: number): Promise<boolean> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM users WHERE id = $1 AND role = 'TEACHER' AND is_active FOR UPDATE`,
    [teacherId],
  );
  return rows.length > 0;
}

export async function checkOrderingRules(
  db: Queryable,
  orderDate: string,
): Promise<{ closed: boolean; disabled: boolean }> {
  const { rows } = await db.query<{ closed: boolean; disabled: boolean }>(
    `SELECT now() >= (($1::date + COALESCE(
              (SELECT value #>> '{}' FROM app_settings WHERE key = 'order_cutoff_time'), '12:00'
            )::time) AT TIME ZONE COALESCE(
              (SELECT value #>> '{}' FROM app_settings WHERE key = 'timezone'), 'Asia/Dhaka'
            )) AS closed,
            EXISTS (
              SELECT 1 FROM app_settings
               WHERE key = 'ordering_disabled_dates'
                 AND value @> to_jsonb($1::text)
            ) AS disabled`,
    [orderDate],
  );
  return rows[0]!;
}

export async function findPeriodForDate(
  db: Queryable,
  orderDate: string,
): Promise<number | undefined> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM budget_periods
      WHERE is_active AND $1::date BETWEEN starts_on AND ends_on
      LIMIT 1 FOR SHARE`,
    [orderDate],
  );
  return rows[0]?.id;
}

export async function findPricedItems(db: Queryable, ids: number[]): Promise<PricedMenuItem[]> {
  const { rows } = await db.query<PricedMenuItem>(
    `SELECT m.id, m.food_location_id, m.name, m.price_paisa, m.customization_options
       FROM menu_items m
       JOIN food_locations l ON l.id = m.food_location_id AND l.is_active
      WHERE m.id = ANY($1::bigint[]) AND m.is_active AND m.is_available
      ORDER BY m.id
      FOR SHARE OF m, l`,
    [ids],
  );
  return rows;
}

export async function getAvailableBalance(
  db: Queryable,
  teacherId: number,
  periodId: number,
): Promise<number> {
  const { rows } = await db.query<{ amount_paisa: number }>(
    `SELECT COALESCE(SUM(amount_paisa), 0)::bigint AS amount_paisa
       FROM budget_ledger WHERE teacher_id = $1 AND budget_period_id = $2`,
    [teacherId, periodId],
  );
  return rows[0]!.amount_paisa;
}

export async function createOrder(
  db: Queryable,
  input: {
    teacherId: number;
    orderDate: string;
    locationId: number;
    totalPaisa: number;
    idempotencyKey: string;
  },
): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO orders (teacher_id, food_location_id, order_date, total_paisa, idempotency_key)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [input.teacherId, input.locationId, input.orderDate, input.totalPaisa, input.idempotencyKey],
  );
  return rows[0]!.id;
}

export async function createOrderItem(
  db: Queryable,
  orderId: number,
  item: PricedMenuItem,
  input: OrderItemInput,
): Promise<void> {
  await db.query(
    `INSERT INTO order_items
       (order_id, menu_item_id, item_name_snapshot, unit_price_paisa_snapshot, quantity, line_total_paisa, notes, customizations)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      orderId,
      item.id,
      item.name,
      item.price_paisa,
      input.quantity,
      item.price_paisa * input.quantity,
      input.notes,
      JSON.stringify(input.customizations ?? {}),
    ],
  );
}

export async function createDebit(
  db: Queryable,
  input: { teacherId: number; periodId: number; orderId: number; totalPaisa: number },
): Promise<void> {
  await db.query(
    `INSERT INTO budget_ledger
       (teacher_id, budget_period_id, entry_type, amount_paisa, order_id, reason, created_by)
     VALUES ($1, $2, 'debit', $3, $4, 'Meal order', $1)`,
    [input.teacherId, input.periodId, -input.totalPaisa, input.orderId],
  );
}

export async function insertConfirmedEvent(
  db: Queryable,
  orderId: number,
  actorId: number,
): Promise<void> {
  await db.query(
    `INSERT INTO order_status_events (order_id, old_status, new_status, changed_by)
     VALUES ($1, NULL, 'CONFIRMED', $2)`,
    [orderId, actorId],
  );
}

export async function findOrder(db: Queryable, orderId: number): Promise<CreatedOrder | undefined> {
  const { rows } = await db.query<CreatedOrder>(
    `SELECT ${ORDER_COLUMNS}
       FROM orders o JOIN food_locations l ON l.id = o.food_location_id
       LEFT JOIN users cb ON cb.id = o.cancelled_by
      WHERE o.id = $1`,
    [orderId],
  );
  return rows[0];
}

export async function findOrderItems(db: Queryable, orderId: number): Promise<OrderItemRow[]> {
  const { rows } = await db.query<OrderItemRow>(
    `SELECT id, menu_item_id, item_name_snapshot, unit_price_paisa_snapshot,
            quantity, line_total_paisa, notes, customizations
       FROM order_items WHERE order_id = $1 ORDER BY id`,
    [orderId],
  );
  return rows;
}

export async function findTeacherOrder(
  db: Queryable,
  orderId: number,
  teacherId: number,
): Promise<OrderReadRow | undefined> {
  const { rows } = await db.query<OrderReadRow>(
    `SELECT o.teacher_id, ${ORDER_COLUMNS}
       FROM orders o JOIN food_locations l ON l.id = o.food_location_id
       LEFT JOIN users cb ON cb.id = o.cancelled_by
      WHERE o.id = $1 AND o.teacher_id = $2`,
    [orderId, teacherId],
  );
  return rows[0];
}

export async function countTeacherOrders(
  db: Queryable,
  teacherId: number,
  filters: OrderQueryFilters,
): Promise<number> {
  const { rows } = await db.query<{ total: number }>(
    `SELECT count(*)::int AS total FROM orders
      WHERE teacher_id = $1
        AND ($2::date IS NULL OR order_date = $2::date)
        AND ($3::date IS NULL OR order_date >= $3::date)
        AND ($4::date IS NULL OR order_date <= $4::date)
        AND ($5::text IS NULL OR status = $5)`,
    [
      teacherId,
      filters.orderDate ?? null,
      filters.from ?? null,
      filters.to ?? null,
      filters.status ?? null,
    ],
  );
  return rows[0]!.total;
}

export async function listTeacherOrders(
  db: Queryable,
  teacherId: number,
  filters: OrderQueryFilters,
  limit: number,
  offset: number,
): Promise<OrderReadRow[]> {
  const { rows } = await db.query<OrderReadRow>(
    `SELECT o.teacher_id, ${ORDER_COLUMNS}
       FROM orders o JOIN food_locations l ON l.id = o.food_location_id
       LEFT JOIN users cb ON cb.id = o.cancelled_by
      WHERE o.teacher_id = $1
        AND ($2::date IS NULL OR o.order_date = $2::date)
        AND ($3::date IS NULL OR o.order_date >= $3::date)
        AND ($4::date IS NULL OR o.order_date <= $4::date)
        AND ($5::text IS NULL OR o.status = $5)
      ORDER BY o.order_date DESC, o.created_at DESC, o.id DESC
      LIMIT $6 OFFSET $7`,
    [
      teacherId,
      filters.orderDate ?? null,
      filters.from ?? null,
      filters.to ?? null,
      filters.status ?? null,
      limit,
      offset,
    ],
  );
  return rows;
}

export async function findItemsForOrders(db: Queryable, orderIds: number[]) {
  if (orderIds.length === 0) return [];
  const { rows } = await db.query<OrderItemRow & { order_id: number }>(
    `SELECT order_id, id, menu_item_id, item_name_snapshot, unit_price_paisa_snapshot,
            quantity, line_total_paisa, notes, customizations
       FROM order_items WHERE order_id = ANY($1::bigint[]) ORDER BY order_id, id`,
    [orderIds],
  );
  return rows;
}

export async function lockOrderForCancellation(
  db: Queryable,
  orderId: number,
): Promise<OrderReadRow | undefined> {
  const { rows } = await db.query<OrderReadRow>(
    `SELECT o.teacher_id, ${ORDER_COLUMNS}
       FROM orders o JOIN food_locations l ON l.id = o.food_location_id
       LEFT JOIN users cb ON cb.id = o.cancelled_by
      WHERE o.id = $1 FOR UPDATE OF o`,
    [orderId],
  );
  return rows[0];
}

export async function findOrderBudgetPeriod(
  db: Queryable,
  orderId: number,
): Promise<number | undefined> {
  const { rows } = await db.query<{ budget_period_id: number }>(
    `SELECT budget_period_id FROM budget_ledger
      WHERE order_id = $1 AND entry_type = 'debit' LIMIT 1`,
    [orderId],
  );
  return rows[0]?.budget_period_id;
}

export async function cancelOrder(
  db: Queryable,
  orderId: number,
  input: { reason: string; cancelledBy: number },
): Promise<void> {
  await db.query(
    `UPDATE orders
        SET status = 'CANCELLED', cancelled_at = now(),
            cancelled_reason = $2, cancelled_by = $3
      WHERE id = $1 AND status = 'CONFIRMED'`,
    [orderId, input.reason, input.cancelledBy],
  );
}

export async function insertRefund(
  db: Queryable,
  input: {
    teacherId: number;
    periodId: number;
    orderId: number;
    amountPaisa: number;
    reason: string;
    actorId: number;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO budget_ledger
       (teacher_id, budget_period_id, entry_type, amount_paisa, order_id, reason, created_by)
     VALUES ($1, $2, 'refund', $3, $4, $5, $6)`,
    [
      input.teacherId,
      input.periodId,
      input.amountPaisa,
      input.orderId,
      input.reason,
      input.actorId,
    ],
  );
}

export async function insertCancelledEvent(
  db: Queryable,
  orderId: number,
  actorId: number,
  reason: string,
): Promise<void> {
  await db.query(
    `INSERT INTO order_status_events (order_id, old_status, new_status, changed_by, note)
     VALUES ($1, 'CONFIRMED', 'CANCELLED', $2, $3)`,
    [orderId, actorId, reason],
  );
}

/** Order-level timeline, oldest first, with the actor's display name. */
export async function findOrderTimeline(
  db: Queryable,
  orderId: number,
): Promise<OrderStatusEventRow[]> {
  const { rows } = await db.query<OrderStatusEventRow>(
    `SELECT e.id, e.order_item_id, e.old_status, e.new_status,
            e.changed_by, u.full_name AS changed_by_name, e.note, e.created_at
       FROM order_status_events e
       JOIN users u ON u.id = e.changed_by
      WHERE e.order_id = $1 AND e.order_item_id IS NULL
      ORDER BY e.created_at ASC, e.id ASC`,
    [orderId],
  );
  return rows;
}

/** Total refunded for an order, read from the ledger (source of truth). */
export async function findOrderRefundPaisa(db: Queryable, orderId: number): Promise<number> {
  const { rows } = await db.query<{ amount_paisa: number }>(
    `SELECT COALESCE(SUM(amount_paisa), 0)::bigint AS amount_paisa
       FROM budget_ledger
      WHERE order_id = $1 AND entry_type = 'refund'`,
    [orderId],
  );
  return rows[0]!.amount_paisa;
}

export async function recordActualCost(
  db: Queryable,
  orderId: number,
  input: { actualTotalPaisa: number; note: string | null; recordedBy: number },
): Promise<void> {
  await db.query(
    `UPDATE orders
        SET actual_total_paisa = $2, actual_cost_note = $3,
            actual_cost_recorded_at = now(), actual_cost_recorded_by = $4
      WHERE id = $1`,
    [orderId, input.actualTotalPaisa, input.note, input.recordedBy],
  );
}

export async function findVendorSchedule(db: Queryable, locationId: number, orderDate: string) {
  const { rows } = await db.query<{
    operating_days: number[];
    opens_at: string | null;
    closes_at: string | null;
    collection_time: string | null;
    delivery_time: string | null;
  }>(
    `SELECT operating_days, opens_at, closes_at, collection_time, delivery_time
         FROM food_locations WHERE id = $1 AND is_active
          AND operating_days @> jsonb_build_array(EXTRACT(ISODOW FROM $2::date)::int) LIMIT 1`,
    [locationId, orderDate],
  );
  return rows[0];
}

export async function createCheckoutBatch(
  db: Queryable,
  input: { teacherId: number; orderDate: string; idempotencyKey: string; totalPaisa: number },
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO checkout_batches (teacher_id, order_date, idempotency_key, total_paisa) VALUES ($1,$2,$3,$4) RETURNING id`,
    [input.teacherId, input.orderDate, input.idempotencyKey, input.totalPaisa],
  );
  return rows[0]!.id;
}

export async function findCheckoutBatch(db: Queryable, teacherId: number, key: string) {
  const { rows } = await db.query<{ id: string; order_date: string; total_paisa: number }>(
    `SELECT id, to_char(order_date, 'YYYY-MM-DD') AS order_date, total_paisa FROM checkout_batches WHERE teacher_id=$1 AND idempotency_key=$2`,
    [teacherId, key],
  );
  return rows[0];
}

export async function attachOrderToCheckoutBatch(db: Queryable, orderId: number, batchId: string) {
  await db.query(`UPDATE orders SET checkout_batch_id=$2 WHERE id=$1`, [orderId, batchId]);
}

export async function updateOrderTotal(db: Queryable, orderId: number, totalPaisa: number) {
  await db.query(`UPDATE orders SET total_paisa=$2 WHERE id=$1`, [orderId, totalPaisa]);
}

export async function replaceOrderItems(
  db: Queryable,
  orderId: number,
  items: Array<{ item: PricedMenuItem; input: OrderItemInput }>,
) {
  await db.query(`DELETE FROM order_items WHERE order_id=$1`, [orderId]);
  for (const line of items) await createOrderItem(db, orderId, line.item, line.input);
}

export async function insertOrderEditEvent(
  db: Queryable,
  input: {
    orderId: number;
    teacherId: number;
    previousTotalPaisa: number;
    newTotalPaisa: number;
    previousItems: unknown;
    newItems: unknown;
    reason: string | null;
  },
) {
  await db.query(
    `INSERT INTO order_edit_events (order_id,teacher_id,previous_total_paisa,new_total_paisa,delta_paisa,previous_items,new_items,reason) VALUES ($1,$2,$3,$4,$4-$3,$5,$6,$7)`,
    [
      input.orderId,
      input.teacherId,
      input.previousTotalPaisa,
      input.newTotalPaisa,
      JSON.stringify(input.previousItems),
      JSON.stringify(input.newItems),
      input.reason,
    ],
  );
}

export async function insertOrderAdjustment(
  db: Queryable,
  input: {
    teacherId: number;
    periodId: number;
    orderId: number;
    amountPaisa: number;
    reason: string;
  },
) {
  await db.query(
    `INSERT INTO budget_ledger (teacher_id,budget_period_id,entry_type,amount_paisa,order_id,reason,created_by) VALUES ($1,$2,$3,$4,$5,$6,$1)`,
    [
      input.teacherId,
      input.periodId,
      input.amountPaisa < 0 ? 'debit' : 'refund',
      input.amountPaisa,
      input.orderId,
      input.reason,
    ],
  );
}
