import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { AppConfig } from '../../src/config/env.js';
import type { Database } from '../../src/db/pool.js';
import type { Logger } from '../../src/utils/logger.js';
import { createApp } from '../../src/app.js';
import { createPool } from '../../src/db/pool.js';
import { hashPassword } from '../../src/utils/password.js';
import { closePool, query, truncateAll } from '../helpers/database.js';

/**
 * One test per defect found in review, each written to fail before its fix.
 *
 * The app runs on the production pool from `createPool` rather than the test
 * helper's pool, so anything that depends on how that pool is set up, such as
 * the DATE parser, is exercised for real.
 */

const PASSWORD = 'RegressionPass123!';
const OVERSIZED_ID = '99999999999999999999';

const config: AppConfig = {
  NODE_ENV: 'test',
  PORT: 4000,
  DATABASE_URL: process.env['DATABASE_URL']!,
  DATABASE_ADMIN_URL: undefined,
  DB_POOL_MAX: 10,
  DB_POOL_IDLE_TIMEOUT_MS: 30_000,
  DB_CONNECTION_TIMEOUT_MS: 5_000,
  DB_SSL: false,
  JWT_SECRET: 'integration-test-secret-long-enough-32-chars',
  JWT_EXPIRES_IN_MINUTES: 15,
  BCRYPT_COST: 10,
  CORS_ORIGIN: ['http://localhost:5173'],
  TRUST_PROXY: false,
  RATE_LIMIT_WINDOW_MINUTES: 15,
  RATE_LIMIT_MAX_REQUESTS: 1000,
  LOGIN_RATE_LIMIT_MAX_ATTEMPTS: 5,
  LOG_LEVEL: 'silent',
  LOG_PRETTY: false,
};
const silentLogger = {
  fatal: () => undefined,
  error: () => undefined,
  warn: () => undefined,
  info: () => undefined,
  debug: () => undefined,
  trace: () => undefined,
  silent: () => undefined,
} as unknown as Logger;

let app: Express;
let db: Database;
let passwordHash: string;
let adminId: number;
let adminToken: string;
let staffToken: string;
let locationId: number;
let itemId: number;

function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
}

async function createUser(
  email: string,
  role: 'TEACHER' | 'STAFF' | 'ADMIN',
): Promise<{ id: number; token: string }> {
  const rows = await query<{ id: number }>(
    `INSERT INTO users (full_name, email, password_hash, role)
     VALUES ($1, $1, $2, $3) RETURNING id`,
    [email, passwordHash, role],
  );
  const response = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  expect(response.status).toBe(200);
  return { id: rows[0]!.id, token: response.body.data.accessToken as string };
}

/** A teacher with one allocation in the given month. */
async function createFundedTeacher(email: string, year: number, month: number, amount: number) {
  const teacher = await createUser(email, 'TEACHER');
  const allocated = await request(app)
    .post('/api/staff/budgets/allocations')
    .set(auth(adminToken))
    .send({ teacherId: teacher.id, year, month, amountMinor: amount, reason: 'test' });
  expect(allocated.status).toBe(201);
  return teacher;
}

function placeOrder(token: string, orderDate: string, idempotencyKey: string, quantity = 1) {
  return request(app)
    .post('/api/orders')
    .set(auth(token))
    .send({
      orderDate,
      idempotencyKey,
      items: [{ menuItemId: itemId, quantity }],
    });
}

function setOrderStatus(orderId: number, status: string) {
  return request(app)
    .patch(`/api/staff/orders/${orderId}/status`)
    .set(auth(staffToken))
    .send({ status });
}

async function itemStatuses(orderId: number): Promise<string[]> {
  const rows = await query<{ status: string }>(
    `SELECT status FROM order_items WHERE order_id = $1 ORDER BY id`,
    [orderId],
  );
  return rows.map((row) => row.status);
}

beforeAll(async () => {
  await truncateAll();
  // The balance itself is under test here, so no order may exceed it.
  await query(`UPDATE app_settings SET value = 'false' WHERE key = 'negative_balance_allowed'`);
  db = createPool(config, silentLogger);
  app = createApp({ config, logger: silentLogger, db });
  passwordHash = await hashPassword(PASSWORD, 10);
  ({ id: adminId, token: adminToken } = await createUser('reg-admin@example.test', 'ADMIN'));
  ({ token: staffToken } = await createUser('reg-staff@example.test', 'STAFF'));
  locationId = (
    await query<{ id: number }>(
      `INSERT INTO food_locations (name) VALUES ('Regression location') RETURNING id`,
    )
  )[0]!.id;
  itemId = (
    await query<{ id: number }>(
      `INSERT INTO menu_items (food_location_id, name, price_minor)
       VALUES ($1, 'Regression meal', 1000) RETURNING id`,
      [locationId],
    )
  )[0]!.id;
});

afterAll(async () => {
  await truncateAll();
  await db.end();
  await closePool();
});

describe('business dates', () => {
  it('returns budget period dates exactly as they were sent', async () => {
    const created = await request(app)
      .post('/api/staff/budget-periods')
      .set(auth(adminToken))
      .send({ name: 'Date check', startsOn: '2091-12-24', endsOn: '2091-12-31' });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ startsOn: '2091-12-24', endsOn: '2091-12-31' });

    const listed = await request(app).get('/api/teacher/budget-periods').set(auth(staffToken));
    expect(listed.body.data[0]).toMatchObject({ startsOn: '2091-12-24', endsOn: '2091-12-31' });
  });

  it.each([
    [2, '2091-02-28'],
    [4, '2091-04-30'],
    [12, '2091-12-31'],
  ])('ends the budget summary of month %i on a day that exists', async (month, endsOn) => {
    const teacher = await createUser(`month-end-${month}@example.test`, 'TEACHER');
    const summary = await request(app)
      .get(`/api/teacher/budget?year=2091&month=${month}`)
      .set(auth(teacher.token));
    expect(summary.status).toBe(200);
    expect(summary.body.data.period.endsOn).toBe(endsOn);
  });
});

describe('simultaneous orders', () => {
  it('replays the original order when the same checkout is submitted at once', async () => {
    const teacher = await createFundedTeacher('double-click@example.test', 2091, 1, 100_000);
    const responses = await Promise.all(
      Array.from({ length: 6 }, () => placeOrder(teacher.token, '2091-01-10', 'same-key')),
    );

    expect(responses.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 200, 201]);
    expect(new Set(responses.map((r) => r.body.data.id as number)).size).toBe(1);
    expect(
      await query(`SELECT id FROM budget_ledger WHERE teacher_id = $1 AND entry_type = 'debit'`, [
        teacher.id,
      ]),
    ).toHaveLength(1);
  });

  it('accepts different orders placed at once without overspending the balance', async () => {
    const teacher = await createFundedTeacher('two-tabs@example.test', 2091, 1, 3_000);
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, i) => placeOrder(teacher.token, '2091-01-11', `tab-${i}`)),
    );

    // 3000 minor units covers exactly three orders of 1000; the rest are refused.
    expect(responses.map((r) => r.status).sort()).toEqual([201, 201, 201, 422, 422]);
  });
});

describe('carry-forward', () => {
  it('does not let money already spent in a later month be spent again', async () => {
    const teacher = await createFundedTeacher('carry@example.test', 2091, 1, 1_000);

    // January's balance carries into February and is spent there first.
    expect((await placeOrder(teacher.token, '2091-02-02', 'later-month')).status).toBe(201);

    const second = await placeOrder(teacher.token, '2091-01-20', 'earlier-month');
    expect(second.status).toBe(422);
    expect(second.body.error.code).toBe('BUDGET_INSUFFICIENT');
  });

  it('does not make a future allocation spendable early', async () => {
    const teacher = await createFundedTeacher('early@example.test', 2091, 3, 5_000);
    expect((await placeOrder(teacher.token, '2091-02-10', 'too-early')).status).toBe(422);
    expect((await placeOrder(teacher.token, '2091-03-10', 'on-time')).status).toBe(201);
  });
});

describe('order item statuses', () => {
  it('moves the items along with their order', async () => {
    const teacher = await createFundedTeacher('items@example.test', 2091, 1, 10_000);
    const orderId = (await placeOrder(teacher.token, '2091-01-15', 'item-sync')).body.data
      .id as number;

    expect((await setOrderStatus(orderId, 'COLLECTED')).status).toBe(200);
    expect(await itemStatuses(orderId)).toEqual(['COLLECTED']);
    expect((await setOrderStatus(orderId, 'DELIVERED')).status).toBe(200);
    expect(await itemStatuses(orderId)).toEqual(['DELIVERED']);

    const events = await query<{ old_status: string; new_status: string }>(
      `SELECT old_status, new_status FROM order_status_events
        WHERE order_id = $1 AND order_item_id IS NOT NULL ORDER BY id`,
      [orderId],
    );
    expect(events).toEqual([
      { old_status: 'PENDING', new_status: 'COLLECTED' },
      { old_status: 'COLLECTED', new_status: 'DELIVERED' },
    ]);
  });

  it('leaves an item that staff already moved further ahead', async () => {
    const teacher = await createFundedTeacher('item-ahead@example.test', 2091, 1, 10_000);
    const order = await placeOrder(teacher.token, '2091-01-16', 'item-ahead');
    const orderId = order.body.data.id as number;
    for (const status of ['COLLECTED', 'DELIVERED']) {
      await request(app)
        .patch(`/api/staff/order-items/${order.body.data.items[0].id}/status`)
        .set(auth(staffToken))
        .send({ status });
    }

    await setOrderStatus(orderId, 'COLLECTED');
    expect(await itemStatuses(orderId)).toEqual(['DELIVERED']);
  });
});

describe('daily and monthly report counts', () => {
  it('counts an order awaiting collection as pending and a collected one as processing', async () => {
    const teacher = await createFundedTeacher('counts@example.test', 2091, 5, 10_000);
    await placeOrder(teacher.token, '2091-05-05', 'count-waiting');
    const collected = await placeOrder(teacher.token, '2091-05-05', 'count-collected');
    await setOrderStatus(collected.body.data.id as number, 'COLLECTED');

    const daily = await request(app)
      .get('/api/staff/reports/daily?date=2091-05-05')
      .set(auth(staffToken));
    expect(daily.body.data.statusSummary).toMatchObject({ total: 2, pending: 1, processing: 1 });

    const monthly = await request(app)
      .get('/api/staff/reports/monthly?year=2091&month=5')
      .set(auth(adminToken));
    const months = monthly.body.data.months as Array<{
      teachers: Array<{ teacher: { id: number }; orders: unknown }>;
    }>;
    const row = months.at(-1)?.teachers.find((entry) => entry.teacher.id === teacher.id);
    expect(row?.orders).toMatchObject({ total: 2, pending: 1, processing: 1 });
  });
});

describe('sign-in rate limit', () => {
  it('counts attempts against one address however the email is padded', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      const response = await request(app)
        .post('/api/auth/login')
        .send({ email: `${' '.repeat(i)}Padded@example.test`, password: 'WrongPassword123!' });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429]);
  });
});

describe('registration', () => {
  it('stores the designation it is given', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: 'Designated Teacher',
        email: 'designated@example.test',
        password: PASSWORD,
        designation: '  Associate Professor ',
      });
    expect(response.status).toBe(201);
    expect(response.body.data.designation).toBe('Associate Professor');
  });

  it('rejects a designation that is not text', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: 'Bad Designation',
        email: 'bad-designation@example.test',
        password: PASSWORD,
        designation: 42,
      });
    expect(response.status).toBe(400);
  });

  it('never creates an administrator for an anonymous caller without the admin key', async () => {
    for (const adminKey of [undefined, '', 'guess']) {
      const response = await request(app).post('/api/auth/register').send({
        fullName: 'Not An Admin',
        email: 'not-an-admin@example.test',
        password: PASSWORD,
        role: 'ADMIN',
        adminKey,
      });
      expect(response.status).toBe(403);
    }
    expect(
      await query(`SELECT id FROM users WHERE role = 'ADMIN' AND id <> $1`, [adminId]),
    ).toHaveLength(0);
  });
});

describe('oversized ids', () => {
  it('answers 400 rather than 500', async () => {
    const teacher = await createUser('big-id@example.test', 'TEACHER');
    const responses = await Promise.all([
      request(app).get(`/api/orders/mine/${OVERSIZED_ID}`).set(auth(teacher.token)),
      request(app).post(`/api/orders/${OVERSIZED_ID}/cancel`).set(auth(teacher.token)).send({}),
      request(app).get(`/api/locations/${OVERSIZED_ID}/menu`).set(auth(teacher.token)),
      request(app)
        .patch(`/api/staff/orders/${OVERSIZED_ID}/status`)
        .set(auth(staffToken))
        .send({ status: 'COLLECTED' }),
      request(app)
        .patch(`/api/staff/users/${OVERSIZED_ID}`)
        .set(auth(adminToken))
        .send({ isActive: false }),
      request(app)
        .post('/api/staff/budgets/allocations')
        .set(auth(adminToken))
        .send({ teacherId: 1e20, year: 2091, month: 1, amountMinor: 100, reason: 'x' }),
    ]);
    expect(responses.map((r) => r.status)).toEqual([400, 400, 400, 400, 400, 400]);
  });
});
