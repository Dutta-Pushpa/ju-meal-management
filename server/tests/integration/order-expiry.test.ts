import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  cancelUndeliveredOrders,
  NOT_DELIVERED,
  untilNextCheck,
} from '../../src/services/order-expiry.service.js';
import type { Logger } from '../../src/utils/logger.js';
import { TestApi, type Account } from '../helpers/api.js';
import { closePool, query, truncateAll } from '../helpers/database.js';

/** Orders that are not delivered on their day are cancelled and refunded. */

const api = new TestApi();
const errors: unknown[] = [];
const logger = {
  info: () => undefined,
  error: (entry: unknown) => errors.push(entry),
} as unknown as Logger;
const DAY = '2091-05-31';
const NEXT_DAY = '2091-06-01';
const MEAL = 10_000;

let staff: Account;
let teacher: Account;
let dish: number;
let counter = 0;

beforeAll(async () => {
  await truncateAll();
  const admin = await api.createAccount('admin@expiry.test', 'ADMIN');
  staff = await api.createAccount('staff@expiry.test', 'STAFF');
  teacher = await api.createAccount('teacher@expiry.test', 'TEACHER');
  const [place] = await query<{ id: number }>(
    `INSERT INTO food_locations (name) VALUES ('Prantik') RETURNING id`,
  );
  const [item] = await query<{ id: number }>(
    `INSERT INTO menu_items (food_location_id, name, price_minor)
     VALUES ($1, 'Meal', $2) RETURNING id`,
    [place!.id, MEAL],
  );
  dish = item!.id;
  await api.call(admin, 'post', '/staff/budgets/cash', {
    teacherId: teacher.id,
    amountMinor: 5 * MEAL,
    year: 2091,
    month: 5,
  });
});

beforeEach(async () => {
  errors.length = 0;
  await query(`UPDATE app_settings SET value = '"2091-01-01"' WHERE key = 'auto_cancel_from'`);
  // Leftovers of the test before must not count here.
  await cancelUndeliveredOrders(api.db, logger, '2092-01-01');
});

afterAll(async () => {
  await truncateAll();
  await api.db.end();
  await closePool();
});

async function place(orderDate = DAY) {
  counter += 1;
  const response = await api.call(teacher, 'post', '/orders', {
    orderDate,
    idempotencyKey: `expiry-${counter}`,
    items: [{ menuItemId: dish, quantity: 1 }],
  });
  expect(response.status).toBe(201);
  return response.body.data as { id: number; items: Array<{ id: number }> };
}
const setStatus = (id: number, body: object) =>
  api.call(staff, 'patch', `/staff/orders/${id}/status`, body);
const order = async (id: number) =>
  (await api.call(teacher, 'get', `/orders/mine/${id}`)).body.data as {
    status: string;
    cancellation: { reason: string; automatic: boolean } | null;
  };
const available = async (month: number) =>
  (await api.call(teacher, 'get', `/teacher/budget?year=2091&month=${month}`)).body.data.available
    .amountMinor as number;

describe('undelivered orders', () => {
  it('are cancelled and refunded once their day is over, but not before', async () => {
    const before = await available(5);
    const waiting = await place();
    const collected = await place();
    await setStatus(collected.id, { status: 'COLLECTED' });
    const later = await place(NEXT_DAY);
    expect(await available(5)).toBe(before - 2 * MEAL);

    expect(await cancelUndeliveredOrders(api.db, logger, DAY)).toBe(0);
    expect((await order(waiting.id)).status).toBe('CONFIRMED');

    expect(await cancelUndeliveredOrders(api.db, logger, NEXT_DAY)).toBe(2);
    for (const { id } of [waiting, collected]) {
      expect(await order(id)).toMatchObject({
        status: 'CANCELLED',
        cancellation: { reason: NOT_DELIVERED, automatic: true },
      });
    }
    expect((await order(later.id)).status).toBe('CONFIRMED');
    // The refund is in the month of the order and carried into the next.
    expect(await available(5)).toBe(before);
    expect(await available(6)).toBe(before - MEAL);
    expect(errors).toEqual([]);
  });

  it('are refunded only once, also when two servers check together', async () => {
    const before = await available(5);
    const { id } = await place();
    const runs = await Promise.all([
      cancelUndeliveredOrders(api.db, logger, NEXT_DAY),
      cancelUndeliveredOrders(api.db, logger, NEXT_DAY),
    ]);
    expect(runs[0] + runs[1]).toBe(1);
    expect(await cancelUndeliveredOrders(api.db, logger, NEXT_DAY)).toBe(0);
    expect(await available(5)).toBe(before);
    const refunds = await query<{ created_by: number | null }>(
      `SELECT created_by FROM budget_ledger WHERE order_id = $1 AND entry_type = 'refund'`,
      [id],
    );
    expect(refunds).toEqual([{ created_by: null }]);
    const audit = await query(
      `SELECT 1 FROM audit_logs WHERE action = 'order.cancelled_automatically' AND entity_id = $1`,
      [id],
    );
    expect(audit).toHaveLength(1);
  });

  it('give back what was really charged after a price change', async () => {
    const before = await available(5);
    const placed = await place();
    await setStatus(placed.id, { status: 'COLLECTED' });
    const changed = await api.call(staff, 'patch', `/staff/orders/${placed.id}/cost`, {
      items: [{ id: placed.items[0]!.id, actualCostMinor: 12_500 }],
      reason: 'dearer today',
    });
    expect(changed.status).toBe(200);
    expect(await available(5)).toBe(before - 12_500);
    await cancelUndeliveredOrders(api.db, logger, NEXT_DAY);
    expect(await available(5)).toBe(before);
  });

  it('are cancelled without a refund when they cost nothing', async () => {
    const before = await available(5);
    const placed = await place();
    await setStatus(placed.id, { status: 'COLLECTED' });
    await api.call(staff, 'patch', `/staff/orders/${placed.id}/cost`, {
      items: [{ id: placed.items[0]!.id, actualCostMinor: 0 }],
      reason: 'sold out',
    });
    expect(await cancelUndeliveredOrders(api.db, logger, NEXT_DAY)).toBe(1);
    expect(errors).toEqual([]);
    expect(await available(5)).toBe(before);
  });

  it('clear the debt they caused, so the teacher can order again', async () => {
    counter += 1;
    const big = await api.call(teacher, 'post', '/orders', {
      orderDate: DAY,
      idempotencyKey: `expiry-${counter}`,
      items: [{ menuItemId: dish, quantity: 9 }],
    });
    expect(big.status).toBe(201);
    expect(await available(5)).toBeLessThan(0);
    await cancelUndeliveredOrders(api.db, logger, NEXT_DAY);
    await place(NEXT_DAY);
  });

  it('leaves delivered orders and those from before the rule alone', async () => {
    const delivered = await place();
    await setStatus(delivered.id, { status: 'COLLECTED' });
    await setStatus(delivered.id, { status: 'DELIVERED' });
    const old = await place('2091-05-30');
    await query(`UPDATE app_settings SET value = '"2091-05-31"' WHERE key = 'auto_cancel_from'`);
    expect(await cancelUndeliveredOrders(api.db, logger, NEXT_DAY)).toBe(0);
    expect((await order(delivered.id)).status).toBe('DELIVERED');
    expect((await order(old.id)).status).toBe('CONFIRMED');
  });

  it('cannot be delivered afterwards, and staff see why', async () => {
    const { id } = await place();
    await cancelUndeliveredOrders(api.db, logger, NEXT_DAY);
    expect((await setStatus(id, { status: 'COLLECTED' })).status).toBe(422);
    const list = await api.call(staff, 'get', `/staff/orders?date=${DAY}&status=CANCELLED`);
    expect(
      (list.body.data as Array<{ id: number }>).find((entry) => entry.id === id),
    ).toMatchObject({ cancellation: { automatic: true, reason: NOT_DELIVERED } });
  });

  it('are looked for just after midnight in Dhaka', () => {
    expect(untilNextCheck(new Date('2026-12-29T06:00:00Z'))).toBe(600_000);
    expect(untilNextCheck(new Date('2026-12-29T17:58:00Z'))).toBe(121_000);
    expect(untilNextCheck(new Date('2026-12-29T18:00:00Z'))).toBe(600_000);
  });
});
