import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { Database } from '../../src/db/pool.js';
import type { AppConfig } from '../../src/config/env.js';
import type { Logger } from '../../src/utils/logger.js';
import { createApp } from '../../src/app.js';
import { closePool, getPool, query, truncateAll } from '../helpers/database.js';
import { validateActualCost } from '../../src/services/staff-order.service.js';

const PASSWORD = 'OrderCostPass123!';
const config: AppConfig = {
  NODE_ENV: 'test',
  PORT: 4000,
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/ju_meal_test',
  DATABASE_ADMIN_URL: undefined,
  DB_POOL_MAX: 5,
  DB_POOL_IDLE_TIMEOUT_MS: 30_000,
  DB_CONNECTION_TIMEOUT_MS: 5_000,
  DB_SSL: false,
  JWT_SECRET: 'integration-test-secret-long-enough-32-chars',
  JWT_EXPIRES_IN_MINUTES: 15,
  BCRYPT_COST: 10,
  APP_TIMEZONE: 'Asia/Dhaka',
  ORDER_CUTOFF_TIME: '12:00',
  BUDGET_ROLLOVER: false,
  DEFAULT_WEEKLY_BUDGET_PAISA: 70_000,
  CORS_ORIGIN: ['http://localhost:5173'],
  TRUST_PROXY: false,
  RATE_LIMIT_WINDOW_MINUTES: 15,
  RATE_LIMIT_MAX_REQUESTS: 300,
  LOGIN_RATE_LIMIT_MAX_ATTEMPTS: 10,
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
let teacherToken: string;
let staffToken: string;
let teacherId: number;
let staffId: number;
let itemId: number;
let locationId: number;
let periodId: number;
let keySeq = 0;

function nextKey(): string {
  keySeq += 1;
  return `cost-key-${keySeq}`;
}

async function seedUser(
  email: string,
  role: 'TEACHER' | 'STAFF' | 'ADMIN',
  permissions: string[] = [],
): Promise<number> {
  const { hashPassword } = await import('../../src/utils/password.js');
  const rows = await query<{ id: number }>(
    `INSERT INTO users (full_name, email, password_hash, role, permissions)
     VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING id`,
    [
      email.split('@')[0],
      email,
      await hashPassword(PASSWORD, 10),
      role,
      JSON.stringify(permissions),
    ],
  );
  return rows[0]!.id;
}

async function login(email: string): Promise<string> {
  const response = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  expect(response.status).toBe(200);
  return response.body.data.accessToken as string;
}

function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
}

/** Place a fresh order for the teacher and return its id. Estimate = 1000 paisa. */
async function placeOrder(orderDate = '2093-01-02'): Promise<number> {
  const created = await request(app)
    .post('/api/orders')
    .set(auth(teacherToken))
    .send({
      orderDate,
      foodLocationId: locationId,
      idempotencyKey: nextKey(),
      items: [{ menuItemId: itemId, quantity: 1 }],
    });
  expect(created.status).toBe(201);
  expect(created.body.data.estimatedTotal.amountPaisa).toBe(1000);
  expect(created.body.data.actualTotal).toBeNull();
  return created.body.data.id as number;
}

async function collect(orderId: number): Promise<void> {
  const res = await request(app)
    .patch(`/api/staff/orders/${orderId}/status`)
    .set(auth(staffToken))
    .send({ status: 'COLLECTED' });
  expect(res.status).toBe(200);
}

beforeAll(async () => {
  db = getPool();
  await truncateAll();
  app = createApp({ config, logger: silentLogger, db });
  teacherId = await seedUser('cost-teacher@juniv.edu', 'TEACHER');
  staffId = await seedUser('cost-staff@juniv.edu', 'STAFF', [
    'orders:cancel',
    'orders:manage_status',
    'budgets:view',
  ]);
  const adminId = await seedUser('cost-admin@juniv.edu', 'ADMIN');
  teacherToken = await login('cost-teacher@juniv.edu');
  staffToken = await login('cost-staff@juniv.edu');
  await login('cost-admin@juniv.edu');

  const locations = await query<{ id: number }>(
    `INSERT INTO food_locations (name) VALUES ('Cost location') RETURNING id`,
  );
  locationId = locations[0]!.id;
  const items = await query<{ id: number }>(
    `INSERT INTO menu_items (food_location_id, name, price_paisa)
     VALUES ($1, 'Cost meal', 1000) RETURNING id`,
    [locationId],
  );
  itemId = items[0]!.id;
  const periods = await query<{ id: number }>(
    `INSERT INTO budget_periods (name, starts_on, ends_on)
     VALUES ('Cost period', '2093-01-01', '2093-01-07') RETURNING id`,
  );
  periodId = periods[0]!.id;
  await query(
    `INSERT INTO budget_ledger (teacher_id, budget_period_id, entry_type, amount_paisa, reason, created_by)
     VALUES ($1, $2, 'allocation', 100000, 'test allocation', $3)`,
    [teacherId, periodId, adminId],
  );
});

afterAll(async () => {
  await truncateAll();
  await closePool();
});

describe('teacher order detail: cancellation, refund, timeline', () => {
  it('shows cancel reason, cancelled by, refund amount and the status timeline', async () => {
    const orderId = await placeOrder();
    const cancelled = await request(app)
      .post(`/api/orders/${orderId}/cancel`)
      .set(auth(teacherToken))
      .send({ reason: 'changed my mind' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.cancellation).toMatchObject({
      reason: 'changed my mind',
      cancelledBy: { id: teacherId },
      refund: { amountPaisa: 1000 },
    });
    expect(cancelled.body.data.cancellation.cancelledAt).toBeTruthy();

    const detail = await request(app).get(`/api/orders/mine/${orderId}`).set(auth(teacherToken));
    expect(detail.status).toBe(200);
    expect(detail.body.data.status).toBe('CANCELLED');
    expect(detail.body.data.cancellation.reason).toBe('changed my mind');
    expect(detail.body.data.cancellation.cancelledBy.id).toBe(teacherId);
    expect(detail.body.data.cancellation.refund.amountPaisa).toBe(1000);
    const statuses = (detail.body.data.timeline as Array<{ newStatus: string }>).map(
      (event) => event.newStatus,
    );
    expect(statuses).toEqual(['CONFIRMED', 'CANCELLED']);
    expect(detail.body.data.timeline[1].note).toBe('changed my mind');
    expect(detail.body.data.timeline[1].changedBy.id).toBe(teacherId);
  });

  it('records who cancelled when staff cancels, and shows it to the teacher', async () => {
    const orderId = await placeOrder('2093-01-03');
    const cancelled = await request(app)
      .patch(`/api/staff/orders/${orderId}/status`)
      .set(auth(staffToken))
      .send({ status: 'CANCELLED', note: 'vendor closed early' });
    expect(cancelled.status).toBe(200);

    const detail = await request(app).get(`/api/orders/mine/${orderId}`).set(auth(teacherToken));
    expect(detail.status).toBe(200);
    expect(detail.body.data.cancellation).toMatchObject({
      reason: 'vendor closed early',
      cancelledBy: { id: staffId },
      refund: { amountPaisa: 1000 },
    });
  });

  it('shows an empty cancellation block for a live order', async () => {
    const orderId = await placeOrder('2093-01-04');
    const detail = await request(app).get(`/api/orders/mine/${orderId}`).set(auth(teacherToken));
    expect(detail.status).toBe(200);
    expect(detail.body.data.cancellation).toBeNull();
    const timeline = detail.body.data.timeline as { newStatus: string }[];
    expect(timeline.map((e) => e.newStatus)).toEqual(['CONFIRMED']);
  });
});

describe('actual cost at delivery', () => {
  it('shows both amounts and the reason when actual differs, keeping item lines unchanged', async () => {
    const orderId = await placeOrder('2093-01-05');
    await collect(orderId);
    const delivered = await request(app)
      .patch(`/api/staff/orders/${orderId}/status`)
      .set(auth(staffToken))
      .send({
        status: 'DELIVERED',
        actualTotalPaisa: 1100,
        actualCostNote: 'vendor charged extra for packaging',
      });
    expect(delivered.status).toBe(200);
    expect(delivered.body.data).toMatchObject({
      estimatedTotalPaisa: 1000,
      actualTotalPaisa: 1100,
    });

    const detail = await request(app).get(`/api/orders/mine/${orderId}`).set(auth(teacherToken));
    expect(detail.status).toBe(200);
    expect(detail.body.data.estimatedTotal.amountPaisa).toBe(1000);
    expect(detail.body.data.actualTotal.amountPaisa).toBe(1100);
    expect(detail.body.data.costDifference).toMatchObject({
      differs: true,
      difference: { amountPaisa: 100 },
      note: 'vendor charged extra for packaging',
    });
    // Item lines are the original snapshots and are not rewritten.
    expect(detail.body.data.items).toHaveLength(1);
    expect(detail.body.data.items[0]).toMatchObject({
      name: 'Cost meal',
      quantity: 1,
      unitPrice: { amountPaisa: 1000 },
      lineTotal: { amountPaisa: 1000 },
    });
    const timeline = detail.body.data.timeline as { newStatus: string }[];
    expect(timeline.map((e) => e.newStatus)).toEqual(['CONFIRMED', 'COLLECTED', 'DELIVERED']);
  });

  it('requires a note when the actual cost exceeds the estimate', async () => {
    const orderId = await placeOrder('2093-01-06');
    await collect(orderId);
    const res = await request(app)
      .patch(`/api/staff/orders/${orderId}/status`)
      .set(auth(staffToken))
      .send({ status: 'DELIVERED', actualTotalPaisa: 1050 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('ACTUAL_COST_NOTE_REQUIRED');

    // The order was not delivered and no actual cost was recorded.
    const rows = await query<{ status: string; actual_total_paisa: number | null }>(
      `SELECT status, actual_total_paisa FROM orders WHERE id = $1`,
      [orderId],
    );
    expect(rows[0]).toMatchObject({ status: 'COLLECTED', actual_total_paisa: null });
  });

  it('rejects an actual cost more than 20% above the estimate, and allows exactly +20%', async () => {
    const orderId = await placeOrder('2093-01-07');
    await collect(orderId);
    const tooHigh = await request(app)
      .patch(`/api/staff/orders/${orderId}/status`)
      .set(auth(staffToken))
      .send({
        status: 'DELIVERED',
        actualTotalPaisa: 1201,
        actualCostNote: 'vendor raised the price',
      });
    expect(tooHigh.status).toBe(422);
    expect(tooHigh.body.error.code).toBe('ACTUAL_COST_EXCEEDS_LIMIT');

    const atLimit = await request(app)
      .patch(`/api/staff/orders/${orderId}/status`)
      .set(auth(staffToken))
      .send({
        status: 'DELIVERED',
        actualTotalPaisa: 1200,
        actualCostNote: 'vendor raised the price',
      });
    expect(atLimit.status).toBe(200);
  });

  it('accepts a lower actual cost without a note and reports differs=true', async () => {
    const orderId = await placeOrder('2093-01-02');
    await collect(orderId);
    const delivered = await request(app)
      .patch(`/api/staff/orders/${orderId}/status`)
      .set(auth(staffToken))
      .send({ status: 'DELIVERED', actualTotalPaisa: 900 });
    expect(delivered.status).toBe(200);

    const detail = await request(app).get(`/api/orders/mine/${orderId}`).set(auth(teacherToken));
    expect(detail.body.data.costDifference).toMatchObject({
      differs: true,
      difference: { amountPaisa: -100 },
    });
  });

  it('rejects actual cost on a non-delivery transition', async () => {
    const orderId = await placeOrder('2093-01-03');
    const res = await request(app)
      .patch(`/api/staff/orders/${orderId}/status`)
      .set(auth(staffToken))
      .send({ status: 'COLLECTED', actualTotalPaisa: 1000 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_STATUS_TRANSITION');
  });

  it('still allows delivery without an actual cost (backwards compatible)', async () => {
    const orderId = await placeOrder('2093-01-04');
    await collect(orderId);
    const delivered = await request(app)
      .patch(`/api/staff/orders/${orderId}/status`)
      .set(auth(staffToken))
      .send({ status: 'DELIVERED' });
    expect(delivered.status).toBe(200);
    const detail = await request(app).get(`/api/orders/mine/${orderId}`).set(auth(teacherToken));
    expect(detail.body.data.actualTotal).toBeNull();
    expect(detail.body.data.costDifference).toBeNull();
  });
});

describe('validateActualCost (unit)', () => {
  it('enforces the note rule and the 20% ceiling with integer arithmetic', () => {
    expect(() => validateActualCost(1000, { actualTotalPaisa: 1000, note: null })).not.toThrow();
    expect(() => validateActualCost(1000, { actualTotalPaisa: 900, note: null })).not.toThrow();
    expect(() => validateActualCost(1000, { actualTotalPaisa: 1100, note: 'extra' })).not.toThrow();
    expect(() => validateActualCost(1000, { actualTotalPaisa: 1200, note: 'extra' })).not.toThrow();
    expect(() => validateActualCost(1000, { actualTotalPaisa: 1100, note: null })).toThrowError(
      expect.objectContaining({ code: 'ACTUAL_COST_NOTE_REQUIRED' }),
    );
    expect(() => validateActualCost(1000, { actualTotalPaisa: 1201, note: 'extra' })).toThrowError(
      expect.objectContaining({ code: 'ACTUAL_COST_EXCEEDS_LIMIT' }),
    );
    // Odd estimate: 999 * 1.2 = 1198.8, so 1199 is over and 1198 is within.
    expect(() => validateActualCost(999, { actualTotalPaisa: 1198, note: 'x' })).not.toThrow();
    expect(() => validateActualCost(999, { actualTotalPaisa: 1199, note: 'x' })).toThrowError(
      expect.objectContaining({ code: 'ACTUAL_COST_EXCEEDS_LIMIT' }),
    );
  });
});
