import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dhakaDate, TestApi, type Account, type Method } from '../helpers/api.js';
import { closePool, query, truncateAll } from '../helpers/database.js';

/** The delivery routine, the order list, cost corrections, and what staff may do. */

const DAY = '2091-03-05';

const api = new TestApi();
let admin: Account;
let staff: Account;
let secondStaff: Account;
let teacher: Account;
let locationId: number;
let itemId: number;
let counter = 0;

beforeAll(async () => {
  await truncateAll();
  admin = await api.createAccount('admin@daily.test', 'ADMIN');
  staff = await api.createAccount('staff@daily.test', 'STAFF', 'Karim');
  secondStaff = await api.createAccount('staff2@daily.test', 'STAFF', 'Salma');
  teacher = await api.createAccount('teacher@daily.test', 'TEACHER', 'Nusrat 100%');
  locationId = (
    await query<{ id: number }>(`INSERT INTO food_locations (name) VALUES ('Daily') RETURNING id`)
  )[0]!.id;
  itemId = (
    await query<{ id: number }>(
      `INSERT INTO menu_items (food_location_id, name, price_minor) VALUES ($1, 'Meal', 1000) RETURNING id`,
      [locationId],
    )
  )[0]!.id;
  await api.call(admin, 'post', '/staff/budgets/cash', {
    teacherId: teacher.id,
    amountMinor: 20_000,
    year: 2091,
    month: 3,
  });
});

afterAll(async () => {
  await truncateAll();
  await api.db.end();
  await closePool();
});

async function placeOrder(date = DAY, notes?: string): Promise<number> {
  counter += 1;
  const response = await api.call(teacher, 'post', '/orders', {
    orderDate: date,
    idempotencyKey: `daily-${counter}`,
    items: [{ menuItemId: itemId, quantity: 2, notes }],
  });
  expect(response.status).toBe(201);
  return response.body.data.id as number;
}

const setStatus = (id: number, status: string, extra: object = {}) =>
  api.call(staff, 'patch', `/staff/orders/${id}/status`, { status, ...extra });

async function balance(): Promise<number> {
  const response = await api.call(teacher, 'get', '/teacher/budget?year=2091&month=3');
  return response.body.data.available.amountMinor as number;
}

describe('the delivery routine', () => {
  const week = (staffId: number | null) =>
    Array.from({ length: 7 }, (_, weekday) => ({ weekday, staffId }));

  it('is set by an administrator and read by everybody', async () => {
    for (const person of [staff, teacher]) {
      const refused = await api.call(person, 'put', '/delivery/routine', { week: week(staff.id) });
      expect(refused.status).toBe(403);
    }
    const saved = await api.call(admin, 'put', '/delivery/routine', { week: week(staff.id) });
    expect(saved.status).toBe(200);
    for (const person of [admin, staff, teacher]) {
      const read = await api.call(person, 'get', '/delivery/routine');
      expect(read.body.data.days).toHaveLength(14);
      expect(read.body.data.days[0]).toMatchObject({
        date: dhakaDate(),
        staff: { fullName: 'Karim' },
        isOverride: false,
      });
      expect(JSON.stringify(read.body)).not.toContain('@daily.test');
    }
  });

  it('shows everybody whom to call, but no email address', async () => {
    await api.call(admin, 'patch', `/staff/users/${staff.id}`, { phone: '01712-345678' });
    await api.call(admin, 'put', '/delivery/routine', { week: week(staff.id) });
    const read = await api.call(teacher, 'get', '/delivery/routine');
    const person = { fullName: 'Karim', phone: '01712-345678' };
    expect(read.body.data.week[0].staff).toMatchObject(person);
    expect(read.body.data.days[0].staff).toMatchObject(person);
    expect(JSON.stringify(read.body)).not.toContain('@daily.test');
  });

  it('puts somebody else on one date and goes back to the routine', async () => {
    const date = dhakaDate(3);
    const changed = await api.call(admin, 'put', `/delivery/days/${date}`, {
      staffId: secondStaff.id,
      note: 'Karim is on leave',
    });
    expect(changed.body.data).toMatchObject({
      staff: { fullName: 'Salma' },
      isOverride: true,
      note: 'Karim is on leave',
    });
    const none = await api.call(admin, 'put', `/delivery/days/${date}`, { staffId: null });
    expect(none.body.data).toMatchObject({ staff: null, isOverride: true });
    const cleared = await api.call(admin, 'delete', `/delivery/days/${date}`);
    expect(cleared.body.data).toMatchObject({ staff: { fullName: 'Karim' }, isOverride: false });
  });

  it('does not rewrite past days when the routine changes', async () => {
    await query(`UPDATE delivery_routine SET effective_from = effective_from - 30`);
    await api.call(admin, 'put', '/delivery/routine', { week: week(secondStaff.id) });
    const read = await api.call(
      staff,
      'get',
      `/delivery/routine?from=${dhakaDate(-2)}&to=${dhakaDate(1)}`,
    );
    const names = (read.body.data.days as Array<{ staff: { fullName: string } }>).map(
      (day) => day.staff.fullName,
    );
    expect(names).toEqual(['Karim', 'Karim', 'Salma', 'Salma']);
    const past = await api.call(admin, 'put', `/delivery/days/${dhakaDate(-1)}`, { staffId: null });
    expect(past.status).toBe(400);
  });

  it('accepts only active staff, and marks somebody who has since left', async () => {
    for (const staffId of [teacher.id, admin.id, 999_999]) {
      const response = await api.call(admin, 'put', '/delivery/routine', { week: week(staffId) });
      expect(response.status).toBe(400);
    }
    const leaver = await api.createAccount('leaver@daily.test', 'STAFF');
    await api.call(admin, 'put', '/delivery/routine', { week: week(leaver.id) });
    await api.call(admin, 'patch', `/staff/users/${leaver.id}`, { isActive: false });
    const read = await api.call(admin, 'get', '/delivery/routine');
    expect(read.body.data.days[0].staff.isActive).toBe(false);
  });

  it('is shown in the daily report', async () => {
    await api.call(admin, 'put', `/delivery/days/${DAY}`, { staffId: staff.id });
    const report = await api.call(staff, 'get', `/staff/reports/daily?date=${DAY}`);
    expect(report.body.data.onDuty.staff.fullName).toBe('Karim');
  });
});

describe('the order list', () => {
  it('has every detail needed for the printed list', async () => {
    const id = await placeOrder('2091-03-01', 'no onion');
    const list = await api.call(staff, 'get', '/staff/orders?from=2091-03-01&to=2091-03-02');
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({
      id,
      teacher: { fullName: 'Nusrat 100%' },
      foodLocations: [{ name: 'Daily' }],
      items: [
        {
          name: 'Meal',
          quantity: 2,
          unitPrice: { amountMinor: 1_000 },
          lineTotal: { amountMinor: 2_000 },
          notes: 'no onion',
        },
      ],
      total: { amountMinor: 2_000 },
      deliveredAt: null,
    });
    expect(list.body.meta.totalAmount.amountMinor).toBe(2_000);
  });

  it('searches names literally and checks the dates', async () => {
    const found = async (search: string) =>
      (
        await api.call(
          staff,
          'get',
          `/staff/orders?from=2091-03-01&to=2091-03-02&search=${encodeURIComponent(search)}`,
        )
      ).body.meta.total as number;
    expect(await found('nusrat')).toBe(1);
    expect(await found('100%')).toBe(1);
    expect(await found('_')).toBe(0);

    for (const range of ['from=2091-03-02&to=2091-03-01', 'from=2091-01-01&to=2091-12-31', '']) {
      expect((await api.call(staff, 'get', `/staff/orders?${range}`)).status).toBe(400);
    }
    expect((await api.call(teacher, 'get', '/staff/orders?date=2091-03-01')).status).toBe(403);
  });

  it('filters orders by the state of their dishes', async () => {
    const id = await placeOrder('2091-03-01');
    const [item] = await query<{ id: number }>(`SELECT id FROM order_items WHERE order_id = $1`, [
      id,
    ]);
    const matching = async (status: string) =>
      api.call(staff, 'get', `/staff/orders?from=2091-03-01&to=2091-03-02&itemStatus=${status}`);

    expect(
      (await matching('PENDING')).body.data.map((order: { id: number }) => order.id),
    ).toContain(id);
    expect(
      (
        await api.call(staff, 'patch', `/staff/order-items/${item!.id}/status`, {
          status: 'COLLECTED',
        })
      ).status,
    ).toBe(200);
    expect(
      (await matching('PENDING')).body.data.map((order: { id: number }) => order.id),
    ).not.toContain(id);
    expect(
      (await matching('COLLECTED')).body.data.map((order: { id: number }) => order.id),
    ).toContain(id);
    expect(
      (
        await api.call(staff, 'patch', `/staff/order-items/${item!.id}/status`, {
          status: 'DELIVERED',
        })
      ).status,
    ).toBe(200);
    expect(
      (await matching('COLLECTED')).body.data.map((order: { id: number }) => order.id),
    ).not.toContain(id);
    expect(
      (await matching('DELIVERED')).body.data.map((order: { id: number }) => order.id),
    ).toContain(id);
    expect((await matching('UNKNOWN')).status).toBe(400);
  });

  it('collects everything at one location in one go', async () => {
    const date = '2091-03-08';
    const ids = [await placeOrder(date), await placeOrder(date), await placeOrder(date)];
    await setStatus(ids[0]!, 'CANCELLED', { note: 'sold out' });
    const collect = () => api.call(staff, 'post', '/staff/orders/collect', { date, locationId });
    expect((await collect()).body.data).toEqual({ collected: 2, skipped: 0 });
    expect((await collect()).body.data).toEqual({ collected: 0, skipped: 0 });
    const grouped = await api.call(staff, 'get', `/staff/orders/grouped?date=${date}`);
    expect(grouped.body.data.locations[0]).toMatchObject({
      progress: { toCollect: 0, toDeliver: 2, delivered: 0 },
      itemSummary: [{ name: 'Meal', quantity: 4, toCollect: 0 }],
    });
  });
});

describe('correcting the cost of a delivered order', () => {
  const costs = async (id: number, actualCostMinor: number) => {
    const [item] = await query<{ id: number }>(`SELECT id FROM order_items WHERE order_id = $1`, [
      id,
    ]);
    return [{ id: item!.id, actualCostMinor }];
  };
  const adjust = async (id: number, actualCostMinor: number, reason = 'price rose') =>
    api.call(staff, 'patch', `/staff/orders/${id}/cost`, {
      items: await costs(id, actualCostMinor),
      reason,
    });

  it('charges or gives back the difference, and the order shows the new cost', async () => {
    const id = await placeOrder();
    expect((await adjust(id, 2_500)).status).toBe(422);
    await setStatus(id, 'COLLECTED');
    const before = await balance();
    await setStatus(id, 'DELIVERED', { items: await costs(id, 2_200) });
    expect(await balance()).toBe(before - 200);

    expect((await adjust(id, 2_700)).status).toBe(200);
    expect(await balance()).toBe(before - 700);
    expect((await adjust(id, 1_500)).status).toBe(200);
    expect(await balance()).toBe(before + 500);

    const mine = await api.call(teacher, 'get', `/orders/mine/${id}`);
    expect(mine.body.data.total.amountMinor).toBe(1_500);
    const ledger = await api.call(teacher, 'get', '/teacher/budget/ledger?year=2091&month=3');
    expect(ledger.body.data[0].reason).toContain('changed from ৳27.00 to ৳15.00: price rose');
    expect(
      await query(`SELECT id FROM audit_logs WHERE action = 'order.cost_adjusted'`),
    ).toHaveLength(3);
  });

  it('needs a reason, a real change and a member of staff', async () => {
    const id = await placeOrder();
    await setStatus(id, 'COLLECTED');
    await setStatus(id, 'DELIVERED');
    expect((await adjust(id, 2_100, '')).status).toBe(400);
    expect((await adjust(id, 2_000)).status).toBe(400);
    expect((await adjust(id, -5)).status).toBe(400);
    const byTeacher = await api.call(teacher, 'patch', `/staff/orders/${id}/cost`, {
      items: await costs(id, 0),
      reason: 'free',
    });
    expect(byTeacher.status).toBe(403);
  });

  it('books two corrections made at once one after the other', async () => {
    const id = await placeOrder();
    await setStatus(id, 'COLLECTED');
    await setStatus(id, 'DELIVERED');
    const before = await balance();
    await Promise.all([adjust(id, 2_300), adjust(id, 2_600)]);
    const [saved] = await query<{ total_minor: number }>(
      `SELECT total_minor FROM orders WHERE id = $1`,
      [id],
    );
    expect(await balance()).toBe(before - (Number(saved!.total_minor) - 2_000));
  });
});

describe('what staff may not do', () => {
  const money = { teacherId: 1, amountMinor: 100, reason: 'x' };
  const calls: Array<[Method, string, object?]> = [
    ['post', '/staff/budgets/allocations', money],
    ['post', '/staff/budgets/allocations/remaining', money],
    ['post', '/staff/budgets/cash', money],
    ['post', '/staff/budgets/adjustments', money],
    ['put', '/staff/budgets/debt-allowance', money],
    ['get', '/staff/budgets/ledger?teacherId=1'],
    ['get', '/teacher/budget/ledger?teacherId=1'],
    ['get', '/staff/budgets/transactions'],
    ['get', '/staff/budgets/history'],
    ['get', '/staff/budget-requests'],
    ['post', '/staff/budget-requests/1/decision', { decision: 'approved' }],
    ['post', '/teacher/budget-requests', money],
    ['get', '/staff/reports/monthly'],
    ['get', '/staff/reports/budget?period=1'],
    ['post', '/staff/budget-periods', { name: 'x' }],
    ['post', '/locations', { name: 'x' }],
    ['patch', '/locations/1', { name: 'x' }],
    ['delete', '/locations/1'],
    ['get', '/staff/settings'],
    ['get', '/staff/users'],
    ['put', '/delivery/routine', { week: [] }],
    ['put', `/delivery/days/${DAY}`, { staffId: null }],
    ['delete', `/delivery/days/${DAY}`],
  ];

  it.each(calls)('%s %s', async (method, path, body) => {
    expect((await api.call(staff, method, path, body)).status).toBe(403);
  });

  it.each([
    '/staff/budgets/monthly',
    '/staff/reports/daily?date=2091-03-05',
    '/staff/orders?date=2091-03-05',
    '/locations/manage/all',
    '/delivery/routine',
  ])('but may read %s', async (path) => {
    expect((await api.call(staff, 'get', path)).status).toBe(200);
  });
});
