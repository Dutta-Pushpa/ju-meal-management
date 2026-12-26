import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TestApi, type Account } from '../helpers/api.js';
import { closePool, query, truncateAll } from '../helpers/database.js';
import { currentDhakaMonth } from '../../src/utils/dhaka-month.js';

/** Policy settings, debt, and money moving between months. */

const MEAL = 1_000;

const api = new TestApi();
let admin: Account;
let staff: Account;
let locationId: number;
let itemId: number;
let counter = 0;

beforeAll(async () => {
  await truncateAll();
  admin = await api.createAccount('admin@rules.test', 'ADMIN');
  staff = await api.createAccount('staff@rules.test', 'STAFF');
  locationId = (
    await query<{ id: number }>(`INSERT INTO food_locations (name) VALUES ('Rules') RETURNING id`)
  )[0]!.id;
  itemId = (
    await query<{ id: number }>(
      `INSERT INTO menu_items (food_location_id, name, price_minor) VALUES ($1, 'Meal', $2) RETURNING id`,
      [locationId, MEAL],
    )
  )[0]!.id;
});

afterAll(async () => {
  await truncateAll();
  await api.db.end();
  await closePool();
});

async function setPolicy(values: Record<string, unknown>) {
  const response = await api.call(admin, 'patch', '/staff/settings', { values });
  expect(response.status).toBe(200);
}

const NO_DEBT = { negative_balance_allowed: false, max_debt_minor: 0 };

beforeEach(() => setPolicy(NO_DEBT));

function newTeacher(): Promise<Account> {
  counter += 1;
  return api.createAccount(`teacher${counter}@rules.test`, 'TEACHER');
}

async function order(teacher: Account, date = '2091-01-10', quantity = 1) {
  counter += 1;
  return api.call(teacher, 'post', '/orders', {
    orderDate: date,
    idempotencyKey: `rules-${counter}`,
    items: [{ menuItemId: itemId, quantity }],
  });
}

type Money = 'allocations' | 'cash' | 'adjustments';
function give(kind: Money, teacher: Account, amountMinor: number, at: object = {}) {
  return api.call(admin, 'post', `/staff/budgets/${kind}`, {
    teacherId: teacher.id,
    amountMinor,
    reason: 'test',
    year: 2091,
    month: 1,
    ...at,
  });
}

async function rowFor(teacher: Account, year = 2091, month = 1) {
  const response = await api.call(
    admin,
    'get',
    `/staff/budgets/monthly?year=${year}&month=${month}`,
  );
  const rows = response.body.data as Array<{ teacher: { id: number } }>;
  return rows.find((row) => row.teacher.id === teacher.id);
}

describe('policy settings', () => {
  it('moves both deadlines in one step and refuses them the wrong way round', async () => {
    await setPolicy({ order_placement_deadline: '15:00', order_cancellation_deadline: '16:00' });
    await setPolicy({ order_placement_deadline: '10:00', order_cancellation_deadline: '11:00' });
    const wrong = await api.call(admin, 'patch', '/staff/settings', {
      values: { order_placement_deadline: '12:00', max_debt_minor: 5_000 },
    });
    expect(wrong.status).toBe(400);
    // Nothing of a refused change is kept.
    const list = await api.call(admin, 'get', '/staff/settings');
    const values = Object.fromEntries(
      (list.body.data as Array<{ key: string; value: unknown }>).map((s) => [s.key, s.value]),
    );
    expect(values).toMatchObject({ order_placement_deadline: '10:00', max_debt_minor: 0 });
  });

  it('creates a missing setting and hides unknown ones', async () => {
    await query(`DELETE FROM app_settings WHERE key = 'max_debt_minor'`);
    await query(`INSERT INTO app_settings (key, value) VALUES ('old_leftover', 'true')`);
    await setPolicy({ max_debt_minor: 7_000 });
    const list = await api.call(admin, 'get', '/staff/settings');
    const settings = list.body.data as Array<{ key: string; value: unknown }>;
    expect(settings).toHaveLength(4);
    expect(settings.find((s) => s.key === 'max_debt_minor')?.value).toBe(7_000);
  });

  it('refuses amounts beyond the limits and any non-administrator', async () => {
    for (const values of [{ max_debt_minor: 10_000_001 }, { max_debt_minor: -1 }, {}]) {
      expect((await api.call(admin, 'patch', '/staff/settings', { values })).status).toBe(400);
    }
    const byStaff = await api.call(staff, 'patch', '/staff/settings', { values: NO_DEBT });
    expect(byStaff.status).toBe(403);
  });
});

describe('ordering below zero', () => {
  const allow = (max_debt_minor = 0) =>
    setPolicy({ negative_balance_allowed: true, max_debt_minor });

  it('is refused while it is switched off', async () => {
    await setPolicy({ ...NO_DEBT, max_debt_minor: 5_000 });
    const response = await order(await newTeacher());
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('BUDGET_INSUFFICIENT');
  });

  it('is possible once, then only after the debt has been paid in', async () => {
    await allow();
    const teacher = await newTeacher();
    await give('cash', teacher, 1_500);
    expect((await order(teacher, undefined, 4)).status).toBe(201);
    expect(await rowFor(teacher)).toMatchObject({ remaining: { amountMinor: -2_500 } });

    const refused = await order(teacher);
    expect(refused.status).toBe(422);
    expect(refused.body.error.message).toContain('৳25.00 below zero');

    // Part of the debt is not enough; what is owed comes off the money paid in.
    await give('cash', teacher, 2_000);
    expect((await order(teacher)).status).toBe(422);
    await give('cash', teacher, 1_700);
    expect(await rowFor(teacher)).toMatchObject({ remaining: { amountMinor: 1_200 } });
    expect((await order(teacher)).status).toBe(201);
    expect((await order(teacher)).status).toBe(201);
    expect(await rowFor(teacher)).toMatchObject({ remaining: { amountMinor: -800 } });
    expect((await order(teacher)).status).toBe(422);
  });

  it('is possible again when that order is cancelled', async () => {
    await allow();
    const teacher = await newTeacher();
    const first = await order(teacher);
    expect((await order(teacher)).status).toBe(422);
    await api.call(teacher, 'post', `/orders/${first.body.data.id}/cancel`, {});
    expect((await order(teacher)).status).toBe(201);
  });

  it('is granted to only one of several orders sent at once', async () => {
    await allow();
    const teacher = await newTeacher();
    const responses = await Promise.all([order(teacher), order(teacher), order(teacher)]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 422, 422]);
    expect(await rowFor(teacher)).toMatchObject({ remaining: { amountMinor: -MEAL } });
  });

  it('is cleared by the budget of the next month', async () => {
    await allow();
    const teacher = await newTeacher();
    expect((await order(teacher, '2091-01-10', 3)).status).toBe(201);
    expect((await order(teacher, '2091-02-10')).status).toBe(422);
    await give('allocations', teacher, 5_000, { month: 2 });
    expect((await order(teacher, '2091-02-10')).status).toBe(201);
    expect(await rowFor(teacher, 2091, 2)).toMatchObject({ remaining: { amountMinor: 1_000 } });
  });

  it('goes no further than the maximum, and the teacher is told the limit', async () => {
    await allow(2 * MEAL);
    const teacher = await newTeacher();
    const limit = async () =>
      (await api.call(teacher, 'get', '/teacher/budget?year=2091&month=1')).body.data
        .orderLimit as unknown;
    await give('cash', teacher, MEAL);
    expect(await limit()).toMatchObject({ amountMinor: 3 * MEAL });
    expect((await order(teacher, undefined, 4)).status).toBe(422);
    expect((await order(teacher, undefined, 3)).status).toBe(201);
    expect(await limit()).toMatchObject({ amountMinor: 0 });
    await give('cash', teacher, 2 * MEAL);
    await allow();
    expect(await limit()).toBeNull();
  });

  it('lets a personal allowance work by itself, up to its amount', async () => {
    const teacher = await newTeacher();
    const set = (amountMinor: number) =>
      api.call(admin, 'put', '/staff/budgets/debt-allowance', {
        teacherId: teacher.id,
        amountMinor,
      });
    expect((await set(2 * MEAL)).status).toBe(200);
    expect((await order(teacher)).status).toBe(201);
    expect((await order(teacher)).status).toBe(201);
    expect((await order(teacher)).status).toBe(422);
    await set(0);
    expect((await order(teacher)).status).toBe(422);
  });
});

describe('from one month to the next', () => {
  it('credits what is left and takes off what was overspent', async () => {
    const [saver, spender] = [await newTeacher(), await newTeacher()];
    await give('allocations', saver, 5_000);
    await order(saver);
    await api.call(admin, 'put', '/staff/budgets/debt-allowance', {
      teacherId: spender.id,
      amountMinor: 5_000,
    });
    await give('allocations', spender, 2_500);
    await order(spender, '2091-01-31', 3);

    for (const teacher of [saver, spender]) {
      await give('allocations', teacher, 5_000, { month: 2 });
    }
    expect(await rowFor(saver, 2091, 2)).toMatchObject({
      carryForward: { amountMinor: 4_000 },
      remaining: { amountMinor: 9_000 },
    });
    expect(await rowFor(spender, 2091, 2)).toMatchObject({
      carryForward: { amountMinor: -500 },
      remaining: { amountMinor: 4_500 },
    });
  });

  it('adds cash that can be spent straight away', async () => {
    const teacher = await newTeacher();
    expect((await order(teacher)).status).toBe(422);
    expect((await give('cash', teacher, MEAL)).status).toBe(201);
    expect((await order(teacher)).status).toBe(201);
    expect(await rowFor(teacher)).toMatchObject({
      hasAllocation: false,
      cashAdded: { amountMinor: MEAL },
      netSpent: { amountMinor: MEAL },
      remaining: { amountMinor: 0 },
      orderCount: 1,
    });
  });

  it('refuses to change a month that is over', async () => {
    const teacher = await newTeacher();
    const now = currentDhakaMonth();
    const past =
      now.month === 1 ? { year: now.year - 1, month: 12 } : { ...now, month: now.month - 1 };
    for (const kind of ['allocations', 'cash', 'adjustments'] as const) {
      expect((await give(kind, teacher, 500, past)).status).toBe(422);
      expect((await give(kind, teacher, 500, now)).status).toBe(201);
    }
  });

  it('asks before a correction takes more than the teacher has', async () => {
    const teacher = await newTeacher();
    await give('cash', teacher, 1_000);
    const refused = await give('adjustments', teacher, -1_500);
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('BALANCE_WOULD_BE_NEGATIVE');
    expect((await give('adjustments', teacher, -1_500, { allowNegative: true })).status).toBe(201);
    expect(await rowFor(teacher)).toMatchObject({ remaining: { amountMinor: -500 } });
  });

  it('never lets an order and a correction spend the same money', async () => {
    for (let round = 0; round < 5; round += 1) {
      const teacher = await newTeacher();
      await give('cash', teacher, MEAL);
      const [placed, corrected] = await Promise.all([
        order(teacher),
        give('adjustments', teacher, -MEAL),
      ]);
      expect([placed.status, corrected.status].sort()).toEqual([201, 422]);
      expect(await rowFor(teacher)).toMatchObject({ remaining: { amountMinor: 0 } });
    }
  });
});

describe('the monthly table', () => {
  it('allocates to everyone who has nothing yet, once', async () => {
    const [done, open] = [await newTeacher(), await newTeacher()];
    await give('allocations', done, 9_000, { month: 7 });
    const body = { year: 2091, month: 7, amountMinor: 4_000 };
    const path = '/staff/budgets/allocations/remaining';
    const first = await api.call(admin, 'post', path, body);
    expect(first.status).toBe(201);
    expect(first.body.data.teacherIds).toContain(open.id);
    expect(first.body.data.teacherIds).not.toContain(done.id);
    expect((await api.call(admin, 'post', path, body)).body.data.allocatedCount).toBe(0);
    expect(await rowFor(done, 2091, 7)).toMatchObject({ allocated: { amountMinor: 9_000 } });
  });

  it('keeps an inactive teacher in the totals while money is left', async () => {
    const teacher = await newTeacher();
    await give('cash', teacher, 1_234);
    await api.call(admin, 'patch', `/staff/users/${teacher.id}`, { isActive: false });
    expect(await rowFor(teacher)).toMatchObject({ teacher: { isActive: false } });
    expect((await give('allocations', teacher, 500)).status).toBe(404);
    expect((await give('cash', teacher, 500)).status).toBe(404);

    // The remaining money can be paid back, and then the row disappears.
    expect((await give('adjustments', teacher, -1_234)).status).toBe(201);
    expect(await rowFor(teacher, 2091, 2)).toBeUndefined();
  });

  it('has totals that are the sum of its rows and of the ledger', async () => {
    const response = await api.call(admin, 'get', '/staff/budgets/monthly?year=2091&month=2');
    const { data, meta } = response.body as {
      data: Array<Record<string, { amountMinor: number }>>;
      meta: { totals: Record<string, { amountMinor: number }>; month: object };
    };
    const [ledger] = await query<{ total: number }>(
      `SELECT sum(amount_minor)::bigint AS total FROM budget_ledger WHERE year * 12 + month <= 2091 * 12 + 2`,
    );
    expect(meta.month).toEqual({ year: 2091, month: 2, label: 'February 2091', isCurrent: false });
    expect(meta.totals['remaining']!.amountMinor).toBe(Number(ledger!.total));
    for (const [key, total] of Object.entries(meta.totals)) {
      expect(data.reduce((sum, row) => sum + row[key]!.amountMinor, 0)).toBe(total.amountMinor);
    }
  });
});

describe('requests from teachers', () => {
  const ask = (teacher: Account) =>
    api.call(teacher, 'post', '/teacher/budget-requests', {
      requestType: 'budget_increase',
      amountMinor: 500,
      reason: 'guests',
    });

  it('allows one open request of a kind, even with a double click', async () => {
    const teacher = await newTeacher();
    const responses = await Promise.all([ask(teacher), ask(teacher), ask(teacher)]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  });

  it('cannot be approved for a teacher who has left', async () => {
    const teacher = await newTeacher();
    const id = (await ask(teacher)).body.data.id as number;
    await api.call(admin, 'patch', `/staff/users/${teacher.id}`, { isActive: false });
    const decide = (decision: string) =>
      api.call(admin, 'post', `/staff/budget-requests/${id}/decision`, { decision });
    expect((await decide('approved')).status).toBe(422);
    expect((await decide('rejected')).status).toBe(200);
  });
});
