import type { Queryable } from '../db/pool.js';

export interface OrderItemInput {
  menuItemId: number;
  quantity: number;
  notes: string | null;
}

export interface PricedMenuItem {
  id: number;
  food_location_id: number;
  name: string;
  price_minor: number;
}

export interface CreatedOrder {
  id: number;
  order_date: string;
  food_location_id: number;
  location_name: string;
  status: 'PENDING' | 'ACCEPTED' | 'CONFIRMED' | 'COLLECTED' | 'DELIVERED' | 'CANCELLED';
  total_minor: number;
  confirmed_at: Date;
}

export interface OrderReadRow extends CreatedOrder {
  teacher_id: number;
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
  unit_price_minor_snapshot: number;
  quantity: number;
  line_total_minor: number;
}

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
): Promise<{ closed: boolean }> {
  const { rows } = await db.query<{ closed: boolean }>(
    `SELECT (now() AT TIME ZONE 'Asia/Dhaka') >=
            (($1::date +
              COALESCE(
                (SELECT value #>> '{}' FROM app_settings WHERE key = 'order_placement_deadline'), '12:30'
              )::time) AT TIME ZONE 'Asia/Dhaka') AS closed`,
    [orderDate],
  );
  return { closed: rows[0]!.closed };
}

/**
 * Check whether an order can still be cancelled against the configured
 * cancellation deadline and the order's own state.
 */
export async function checkCancellationRules(
  db: Queryable,
  orderDate: string,
): Promise<{ closed: boolean }> {
  const { rows } = await db.query<{ closed: boolean }>(
    `SELECT (now() AT TIME ZONE 'Asia/Dhaka') >=
            (($1::date + COALESCE(
              (SELECT value #>> '{}' FROM app_settings WHERE key = 'order_cancellation_deadline'), '13:00'
            )::time) AT TIME ZONE 'Asia/Dhaka') AS closed`,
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
    `SELECT m.id, m.food_location_id, m.name, m.price_minor
       FROM menu_items m
       JOIN food_locations l ON l.id = m.food_location_id AND l.is_active
      WHERE m.id = ANY($1::bigint[]) AND m.is_active AND m.is_available
      ORDER BY m.id
      FOR SHARE OF m, l`,
    [ids],
  );
  return rows;
}

export interface DebtPolicy {
  negativeBalanceAllowed: boolean;
  maxDebtMinor: number;
  maxAdditionalOrders: number;
}

export async function getDebtPolicy(db: Queryable): Promise<DebtPolicy> {
  const { rows } = await db.query<{ key: string; value: unknown }>(
    `SELECT key, value FROM app_settings
      WHERE key IN ('negative_balance_allowed', 'max_debt_minor', 'max_additional_orders')`,
  );
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    negativeBalanceAllowed:
      map.get('negative_balance_allowed') === true ||
      map.get('negative_balance_allowed') === 'true',
    maxDebtMinor: Number(map.get('max_debt_minor') ?? 0),
    maxAdditionalOrders: Number(map.get('max_additional_orders') ?? 0),
  };
}

/**
 * Counts the orders that currently keep the teacher in debt: orders placed since
 * the balance was last clear that left it below zero, without cancelled ones.
 * Paying the debt off starts the count again.
 *
 * Only money up to the order's own month counts, so an allocation already made
 * for a later month does not hide a debt.
 */
export async function countDebtOrders(
  db: Queryable,
  teacherId: number,
  at: { year: number; month: number },
): Promise<number> {
  const { rows } = await db.query<{ count: number }>(
    `WITH flow AS (
        SELECT order_id, entry_type,
               row_number() OVER entries AS position,
               row_number() OVER (PARTITION BY order_id, entry_type ORDER BY created_at, id) AS nth,
               SUM(amount_minor) OVER entries AS running
          FROM budget_ledger
         WHERE teacher_id = $1
           AND (year IS NULL OR year * 12 + month <= $2::int * 12 + $3::int)
        WINDOW entries AS (ORDER BY created_at, id)
      )
      SELECT count(DISTINCT f.order_id)::int AS count
        FROM flow f
        JOIN orders o ON o.id = f.order_id AND o.status <> 'CANCELLED'
       -- Only the debit made when the order was placed, not later cost changes.
       WHERE f.entry_type = 'debit' AND f.nth = 1 AND f.running < 0
         AND f.position > COALESCE((SELECT max(position) FROM flow WHERE running >= 0), 0)`,
    [teacherId, at.year, at.month],
  );
  return rows[0]?.count ?? 0;
}

/** Per-teacher extra debt headroom (minor units) granted on top of the global policy. */
export async function getTeacherDebtAllowance(db: Queryable, teacherId: number): Promise<number> {
  const { rows } = await db.query<{ debt_allowance_minor: number }>(
    `SELECT debt_allowance_minor FROM users WHERE id = $1`,
    [teacherId],
  );
  return Number(rows[0]?.debt_allowance_minor ?? 0);
}

export async function getAvailableBalance(
  db: Queryable,
  teacherId: number,
  year: number,
  month: number,
): Promise<number> {
  // The balance at the end of a month is every base allocation and every other
  // ledger entry up to and including it, so unused budget and overdrafts both
  // roll forward. 'allocation' ledger entries are excluded because the
  // budget_monthly_allocations row is the source of truth for the base amount.
  //
  // What may be spent in a month is the lowest such balance from that month
  // onwards. Carried-forward money can be spent in a later month first, and
  // counting only up to this month would let it be spent a second time here. A
  // later allocation never raises the result, because this month's own balance
  // is part of the minimum.
  const { rows } = await db.query<{ amount_minor: number }>(
    `WITH activity AS (
       SELECT l.year * 12 + l.month AS month_index, l.amount_minor
         FROM budget_ledger l
        WHERE l.teacher_id = $1
          AND l.year IS NOT NULL AND l.month IS NOT NULL
          AND l.entry_type <> 'allocation'
       UNION ALL
       SELECT a.year * 12 + a.month, a.allocated_minor
         FROM budget_monthly_allocations a
        WHERE a.teacher_id = $1
       UNION ALL
       -- Guarantees a row for the requested month even without any activity.
       SELECT $2::int * 12 + $3::int, 0
     ),
     balances AS (
       SELECT month_index, SUM(SUM(amount_minor)) OVER (ORDER BY month_index) AS balance
         FROM activity
        GROUP BY month_index
     )
     SELECT MIN(balance)::bigint AS amount_minor
       FROM balances
      WHERE month_index >= $2::int * 12 + $3::int`,
    [teacherId, year, month],
  );
  return Number(rows[0]?.amount_minor ?? 0);
}

export async function createOrder(
  db: Queryable,
  input: {
    teacherId: number;
    orderDate: string;
    locationId: number;
    totalMinor: number;
    idempotencyKey: string;
    alternativeItemName?: string | null;
    alternativeUnitPriceMinor?: number | null;
    status?: string;
  },
): Promise<number> {
  const status = input.status ?? 'CONFIRMED';
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO orders (teacher_id, food_location_id, order_date, total_minor, idempotency_key,
             alternative_item_name, alternative_unit_price_minor, status)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      input.teacherId,
      input.locationId,
      input.orderDate,
      input.totalMinor,
      input.idempotencyKey,
      input.alternativeItemName ?? null,
      input.alternativeUnitPriceMinor ?? null,
      status,
    ],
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
        (order_id, menu_item_id, item_name_snapshot, unit_price_minor_snapshot, quantity, line_total_minor, notes)
      VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      orderId,
      item.id,
      item.name,
      item.price_minor,
      input.quantity,
      item.price_minor * input.quantity,
      input.notes,
    ],
  );
}

export async function createDebit(
  db: Queryable,
  input: {
    teacherId: number;
    periodId?: number | undefined;
    orderId: number;
    totalMinor: number;
    year?: number | undefined;
    month?: number | undefined;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO budget_ledger
       (teacher_id, budget_period_id, entry_type, amount_minor, order_id, reason, created_by, year, month)
     VALUES ($1, $2, 'debit', $3, $4, 'Meal order', $1, $5, $6)`,
    [
      input.teacherId,
      input.periodId ?? null,
      -input.totalMinor,
      input.orderId,
      input.year ?? null,
      input.month ?? null,
    ],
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
    `SELECT o.id, to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
            o.food_location_id, l.name AS location_name, o.status, o.total_minor, o.confirmed_at
       FROM orders o JOIN food_locations l ON l.id = o.food_location_id WHERE o.id = $1`,
    [orderId],
  );
  return rows[0];
}

export async function findOrderItems(db: Queryable, orderId: number): Promise<OrderItemRow[]> {
  const { rows } = await db.query<OrderItemRow>(
    `SELECT id, menu_item_id, item_name_snapshot, unit_price_minor_snapshot,
            quantity, line_total_minor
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
    `SELECT o.id, o.teacher_id, to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
            o.food_location_id, l.name AS location_name, o.status, o.total_minor, o.confirmed_at
       FROM orders o JOIN food_locations l ON l.id = o.food_location_id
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
    `SELECT o.id, o.teacher_id, to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
            o.food_location_id, l.name AS location_name, o.status, o.total_minor, o.confirmed_at
       FROM orders o JOIN food_locations l ON l.id = o.food_location_id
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
    `SELECT order_id, id, menu_item_id, item_name_snapshot, unit_price_minor_snapshot,
            quantity, line_total_minor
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
    `SELECT o.id, o.teacher_id, to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
            o.food_location_id, l.name AS location_name, o.status, o.total_minor, o.confirmed_at
       FROM orders o JOIN food_locations l ON l.id = o.food_location_id
      WHERE o.id = $1 FOR UPDATE OF o`,
    [orderId],
  );
  return rows[0];
}

export interface OrderDebitRecord {
  id: number;
  budget_period_id: number | null;
  year: number | null;
  month: number | null;
}

/** The debit ledger row created for an order, if one exists. Refunds reuse the
 * debit's year/month so the money returns to the same budget month. */
export async function findOrderDebitRecord(
  db: Queryable,
  orderId: number,
): Promise<OrderDebitRecord | undefined> {
  const { rows } = await db.query<OrderDebitRecord>(
    `SELECT id, budget_period_id, year, month FROM budget_ledger
       WHERE order_id = $1 AND entry_type = 'debit'
       ORDER BY id DESC LIMIT 1`,
    [orderId],
  );
  return rows[0];
}

export async function cancelOrder(db: Queryable, orderId: number): Promise<void> {
  await db.query(
    `UPDATE orders SET status = 'CANCELLED', cancelled_at = now()
      WHERE id = $1 AND status IN ('PENDING', 'ACCEPTED', 'CONFIRMED')`,
    [orderId],
  );
}

export async function insertRefund(
  db: Queryable,
  input: {
    teacherId: number;
    periodId?: number | undefined;
    year?: number | undefined;
    month?: number | undefined;
    orderId: number;
    amountMinor: number;
    reason: string;
    actorId: number;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO budget_ledger
       (teacher_id, budget_period_id, year, month, entry_type, amount_minor, order_id, reason, created_by)
     VALUES ($1, $2, $3, $4, 'refund', $5, $6, $7, $8)`,
    [
      input.teacherId,
      input.periodId ?? null,
      input.year ?? null,
      input.month ?? null,
      input.amountMinor,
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
