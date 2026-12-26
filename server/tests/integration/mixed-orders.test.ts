import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestApi, type Account } from '../helpers/api.js';
import { closePool, query, truncateAll } from '../helpers/database.js';

/** One order with dishes from several locations, and what each dish really cost. */

const api = new TestApi();
let admin: Account;
let staff: Account;
let teacher: Account;
let prantik: number;
let dairyGate: number;
let pizza: number;
let burger: number;
let counter = 0;

beforeAll(async () => {
  await truncateAll();
  admin = await api.createAccount('admin@mixed.test', 'ADMIN');
  staff = await api.createAccount('staff@mixed.test', 'STAFF');
  teacher = await api.createAccount('teacher@mixed.test', 'TEACHER');
  const places = await query<{ id: number }>(
    `INSERT INTO food_locations (name) VALUES ('Prantik'), ('Dairy Gate') RETURNING id`,
  );
  [prantik, dairyGate] = places.map((place) => place.id) as [number, number];
  const dishes = await query<{ id: number }>(
    `INSERT INTO menu_items (food_location_id, name, price_minor)
     VALUES ($1, 'Pizza', 18000), ($2, 'Burger', 7000) RETURNING id`,
    [prantik, dairyGate],
  );
  [pizza, burger] = dishes.map((dish) => dish.id) as [number, number];
  await api.call(admin, 'post', '/staff/budgets/cash', {
    teacherId: teacher.id,
    amountMinor: 1_000_000,
    year: 2091,
    month: 5,
  });
});

afterAll(async () => {
  // Whatever the tests did, orders, dishes and ledger must agree.
  const wrong = await query(
    `SELECT o.id FROM orders o
      WHERE o.total_minor <> (SELECT sum(COALESCE(i.actual_cost_minor, i.line_total_minor))
                                FROM order_items i WHERE i.order_id = o.id)
         OR -(SELECT sum(l.amount_minor) FROM budget_ledger l WHERE l.order_id = o.id)
            <> CASE WHEN o.status = 'CANCELLED' THEN 0 ELSE o.total_minor END`,
  );
  await truncateAll();
  await api.db.end();
  await closePool();
  expect(wrong).toEqual([]);
});

interface Placed {
  id: number;
  status: string;
  items: Array<{ id: number; name: string }>;
}

async function place(date: string): Promise<Placed> {
  counter += 1;
  const response = await api.call(teacher, 'post', '/orders', {
    orderDate: date,
    idempotencyKey: `mixed-${counter}`,
    items: [
      { menuItemId: pizza, quantity: 1 },
      { menuItemId: burger, quantity: 2 },
    ],
  });
  expect(response.status).toBe(201);
  return response.body.data as Placed;
}

const setStatus = (id: number, body: object) =>
  api.call(staff, 'patch', `/staff/orders/${id}/status`, body);
const setCost = (id: number, items: object[], reason = 'price rose') =>
  api.call(staff, 'patch', `/staff/orders/${id}/cost`, { items, reason });
const mine = async (id: number) =>
  (await api.call(teacher, 'get', `/orders/mine/${id}`)).body.data as Placed;
const balance = async () =>
  (await api.call(teacher, 'get', '/teacher/budget?year=2091&month=5')).body.data.available
    .amountMinor as number;

describe('an order from two locations', () => {
  it('is one order, debited once', async () => {
    const before = await balance();
    const order = await place('2091-05-01');
    expect(order).toMatchObject({
      foodLocations: [{ name: 'Prantik' }, { name: 'Dairy Gate' }],
      total: { amountMinor: 32_000 },
      items: [
        { name: 'Pizza', foodLocation: { id: prantik } },
        { name: 'Burger', foodLocation: { id: dairyGate } },
      ],
    });
    expect(await balance()).toBe(before - 32_000);
    const debits = await query(`SELECT id FROM budget_ledger WHERE order_id = $1`, [order.id]);
    expect(debits).toHaveLength(1);
  });

  it('is refused as a whole when one dish is not available', async () => {
    const before = await balance();
    await query(`UPDATE menu_items SET is_available = false WHERE id = $1`, [burger]);
    const response = await api.call(teacher, 'post', '/orders', {
      orderDate: '2091-05-01',
      idempotencyKey: 'mixed-unavailable',
      items: [
        { menuItemId: pizza, quantity: 1 },
        { menuItemId: burger, quantity: 1 },
      ],
    });
    await query(`UPDATE menu_items SET is_available = true WHERE id = $1`, [burger]);
    expect(response.status).toBe(422);
    expect(await balance()).toBe(before);
  });

  it('is listed at both, each with its own dishes and cost', async () => {
    const date = '2091-05-02';
    await place(date);
    const { data } = (await api.call(staff, 'get', `/staff/orders/grouped?date=${date}`)).body;
    expect(data).toMatchObject({
      orderCount: 1,
      progress: { toCollect: 1, toDeliver: 0, delivered: 0 },
      dailyTotal: { amountMinor: 32_000 },
      locations: [
        { location: { id: dairyGate }, total: { amountMinor: 14_000 } },
        { location: { id: prantik }, total: { amountMinor: 18_000 } },
      ],
    });
    expect(data.locations[0].itemSummary).toEqual([{ name: 'Burger', quantity: 2, toCollect: 2 }]);

    const report = (await api.call(staff, 'get', `/staff/reports/daily?date=${date}`)).body.data;
    expect(report).toMatchObject({
      statusSummary: { total: 1 },
      dailyTotal: { amountMinor: 32_000 },
      locations: [
        { orderCount: 1, total: { amountMinor: 14_000 } },
        { orderCount: 1, total: { amountMinor: 18_000 } },
      ],
    });
    const atPrantik = await api.call(
      staff,
      'get',
      `/staff/orders?date=${date}&locationId=${prantik}`,
    );
    expect(atPrantik.body.meta).toMatchObject({ total: 1, totalAmount: { amountMinor: 18_000 } });
  });

  it('is collected place by place and delivered once complete', async () => {
    const date = '2091-05-03';
    const order = await place(date);
    const collect = (locationId: number) =>
      api.call(staff, 'post', '/staff/orders/collect', { date, locationId });
    expect((await collect(prantik)).body.data).toEqual({ collected: 1, skipped: 0 });
    expect((await collect(prantik)).body.data).toEqual({ collected: 0, skipped: 0 });
    expect((await mine(order.id)).status).toBe('CONFIRMED');
    expect((await setStatus(order.id, { status: 'DELIVERED' })).status).toBe(422);
    expect((await setStatus(order.id, { status: 'COLLECTED', locationId: prantik })).status).toBe(
      422,
    );

    const { data } = (await api.call(staff, 'get', `/staff/orders/grouped?date=${date}`)).body;
    const stages = (data.locations as Array<{ orders: Array<{ stage: string }> }>).map(
      (group) => group.orders[0]!.stage,
    );
    expect(stages).toEqual(['CONFIRMED', 'COLLECTED']);

    const last = await setStatus(order.id, { status: 'COLLECTED', locationId: dairyGate });
    expect(last.body.data).toMatchObject({ status: 'COLLECTED' });
    expect((await setStatus(order.id, { status: 'DELIVERED' })).status).toBe(200);
  });

  it('becomes collected when both places are collected at the same moment', async () => {
    const order = await place('2091-05-04');
    const both = await Promise.all(
      [prantik, dairyGate].map((locationId) =>
        setStatus(order.id, { status: 'COLLECTED', locationId }),
      ),
    );
    expect(both.map((response) => response.status)).toEqual([200, 200]);
    expect((await mine(order.id)).status).toBe('COLLECTED');
  });

  it('cannot be cancelled once part of it has been bought', async () => {
    const order = await place('2091-05-05');
    await setStatus(order.id, { status: 'COLLECTED', locationId: prantik });
    const byTeacher = await api.call(teacher, 'post', `/orders/${order.id}/cancel`, {});
    expect(byTeacher.status).toBe(422);
    expect((await setStatus(order.id, { status: 'CANCELLED', note: 'x' })).status).toBe(422);
  });

  it('keeps both of its locations from being closed', async () => {
    await place('2091-05-06');
    for (const id of [prantik, dairyGate]) {
      expect((await api.call(admin, 'delete', `/locations/${id}`)).status).toBe(409);
    }
  });
});

describe('what a dish really cost', () => {
  it('can be set once it is collected, on delivery and afterwards', async () => {
    const order = await place('2091-05-10');
    const [first, second] = order.items as [Placed['items'][0], Placed['items'][0]];
    const before = await balance();
    expect((await setCost(order.id, [{ id: first.id, actualCostMinor: 20_000 }])).status).toBe(422);

    await setStatus(order.id, { status: 'COLLECTED', locationId: prantik });
    expect((await setCost(order.id, [{ id: first.id, actualCostMinor: 20_000 }])).status).toBe(200);
    expect(await balance()).toBe(before - 2_000);

    await setStatus(order.id, { status: 'COLLECTED' });
    await setStatus(order.id, {
      status: 'DELIVERED',
      items: [{ id: second.id, actualCostMinor: 12_000 }],
    });
    expect(await balance()).toBe(before);

    // Afterwards, two dishes in one step: one dearer, one that never came.
    const changed = await setCost(order.id, [
      { id: first.id, actualCostMinor: 21_000 },
      { id: second.id, actualCostMinor: 0 },
    ]);
    expect(changed.body.data).toMatchObject({
      previousTotal: { amountMinor: 32_000 },
      total: { amountMinor: 21_000 },
    });
    expect(await balance()).toBe(before + 11_000);
    expect(await mine(order.id)).toMatchObject({
      total: { amountMinor: 21_000 },
      items: [
        { lineTotal: { amountMinor: 18_000 }, cost: { amountMinor: 21_000 } },
        { lineTotal: { amountMinor: 14_000 }, cost: { amountMinor: 0 } },
      ],
    });
  });

  it('is reported at the location of the dish', async () => {
    const date = '2091-05-11';
    const order = await place(date);
    await setStatus(order.id, { status: 'COLLECTED' });
    await setCost(order.id, [{ id: order.items[1]!.id, actualCostMinor: 15_500 }]);
    const report = (await api.call(staff, 'get', `/staff/reports/daily?date=${date}`)).body.data;
    expect(report).toMatchObject({
      dailyTotal: { amountMinor: 33_500 },
      locations: [{ total: { amountMinor: 15_500 } }, { total: { amountMinor: 18_000 } }],
    });
  });

  it('is refused for a dish of another order, twice the same dish, or a cancelled order', async () => {
    const [order, other] = [await place('2091-05-12'), await place('2091-05-12')];
    await setStatus(order.id, { status: 'COLLECTED' });
    const cost = { id: order.items[0]!.id, actualCostMinor: 1 };
    expect((await setCost(order.id, [{ id: other.items[0]!.id, actualCostMinor: 1 }])).status).toBe(
      400,
    );
    expect((await setCost(order.id, [cost, cost])).status).toBe(400);
    expect((await setCost(order.id, [])).status).toBe(400);
    await setStatus(other.id, { status: 'CANCELLED', note: 'closed' });
    expect((await setCost(other.id, [{ id: other.items[0]!.id, actualCostMinor: 1 }])).status).toBe(
      422,
    );
  });

  it('may take the balance below zero, which then has to be paid in first', async () => {
    const poor = await api.createAccount('poor@mixed.test', 'TEACHER');
    const pay = (amountMinor: number) =>
      api.call(admin, 'post', '/staff/budgets/cash', {
        teacherId: poor.id,
        amountMinor,
        year: 2091,
        month: 5,
      });
    const orderPizza = (key: string) =>
      api.call(poor, 'post', '/orders', {
        orderDate: '2091-05-13',
        idempotencyKey: key,
        items: [{ menuItemId: pizza, quantity: 1 }],
      });
    await pay(18_000);
    const order = (await orderPizza('poor-1')).body.data as Placed;
    await setStatus(order.id, { status: 'COLLECTED' });
    await setStatus(order.id, { status: 'DELIVERED' });
    await setCost(order.id, [{ id: order.items[0]!.id, actualCostMinor: 19_000 }]);
    expect((await orderPizza('poor-2')).status).toBe(422);
    await pay(1_000);
    expect((await orderPizza('poor-3')).status).toBe(201);
  });
});
