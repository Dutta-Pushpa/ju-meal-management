import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { AppConfig } from '../../src/config/env.js';
import type { Database } from '../../src/db/pool.js';
import type { Logger } from '../../src/utils/logger.js';
import { createApp } from '../../src/app.js';
import { closePool, getPool, query, truncateAll } from '../helpers/database.js';

const config: AppConfig = {
  NODE_ENV: 'test',
  PORT: 4000,
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/ju_meal_test',
  DATABASE_ADMIN_URL: undefined,
  DB_POOL_MAX: 5,
  DB_POOL_IDLE_TIMEOUT_MS: 30000,
  DB_CONNECTION_TIMEOUT_MS: 5000,
  DB_SSL: false,
  JWT_SECRET: 'integration-test-secret-long-enough-32-chars',
  JWT_EXPIRES_IN_MINUTES: 15,
  BCRYPT_COST: 10,
  APP_TIMEZONE: 'Asia/Dhaka',
  ORDER_CUTOFF_TIME: '12:00',
  BUDGET_ROLLOVER: false,
  DEFAULT_WEEKLY_BUDGET_PAISA: 70000,
  CORS_ORIGIN: ['http://localhost:5173'],
  TRUST_PROXY: false,
  RATE_LIMIT_WINDOW_MINUTES: 15,
  RATE_LIMIT_MAX_REQUESTS: 300,
  LOGIN_RATE_LIMIT_MAX_ATTEMPTS: 10,
  LOG_LEVEL: 'silent',
  LOG_PRETTY: false,
};
const logger = {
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
let token: string;
let firstItem: number;
let secondItem: number;

beforeAll(async () => {
  db = getPool();
  await truncateAll();
  app = createApp({ config, logger, db });
  const { hashPassword } = await import('../../src/utils/password.js');
  const passwordHash = await hashPassword('CheckoutPass123!', 10);
  const teacher = await query<{ id: number }>(
    `INSERT INTO users (full_name,email,password_hash,role) VALUES ('Checkout Teacher','checkout@juniv.edu',$1,'TEACHER') RETURNING id`,
    [passwordHash],
  );
  const admin = await query<{ id: number }>(
    `INSERT INTO users (full_name,email,password_hash,role) VALUES ('Checkout Admin','checkout-admin@juniv.edu',$1,'ADMIN') RETURNING id`,
    [passwordHash],
  );
  const locations = await query<{ id: number }>(
    `INSERT INTO food_locations (name) VALUES ('Vendor A'),('Vendor B') RETURNING id`,
  );
  const items = await query<{ id: number; name: string }>(
    `INSERT INTO menu_items (food_location_id,name,price_paisa) VALUES ($1,'Rice',1000),($2,'Fish',2000) RETURNING id,name`,
    [locations[0]!.id, locations[1]!.id],
  );
  firstItem = items.find((row) => row.name === 'Rice')!.id;
  secondItem = items.find((row) => row.name === 'Fish')!.id;
  const period = await query<{ id: number }>(
    `INSERT INTO budget_periods (name,starts_on,ends_on) VALUES ('Checkout period','2092-01-01','2092-01-07') RETURNING id`,
  );
  await query(
    `INSERT INTO budget_allocations (teacher_id,budget_period_id,amount_paisa,created_by) VALUES ($1,$2,10000,$3)`,
    [teacher[0]!.id, period[0]!.id, admin[0]!.id],
  );
  await query(
    `INSERT INTO budget_ledger (teacher_id,budget_period_id,entry_type,amount_paisa,reason,created_by) VALUES ($1,$2,'allocation',10000,'test allocation',$3)`,
    [teacher[0]!.id, period[0]!.id, admin[0]!.id],
  );
  const login = await request(app)
    .post('/api/auth/login')
    .send({ email: 'checkout@juniv.edu', password: 'CheckoutPass123!' });
  token = login.body.data.accessToken as string;
});

afterAll(async () => {
  await truncateAll();
  await closePool();
});

describe('multi-restaurant teacher checkout', () => {
  it('creates vendor orders atomically, debits the aggregate once, replays, and edits before cutoff', async () => {
    const body = {
      orderDate: '2092-01-02',
      idempotencyKey: 'checkout-1',
      items: [
        { menuItemId: firstItem, quantity: 1 },
        { menuItemId: secondItem, quantity: 1 },
      ],
    };
    const created = await request(app)
      .post('/api/orders/checkout')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
    expect(created.status).toBe(201);
    const orders = created.body.data.orders as Array<{
      total: { amountPaisa: number };
    }>;
    expect(orders).toHaveLength(2);
    expect(orders.map((order) => order.total.amountPaisa)).toEqual([1000, 2000]);
    expect(
      await query(`SELECT id FROM orders WHERE checkout_batch_id = $1`, [
        created.body.data.checkoutId,
      ]),
    ).toHaveLength(2);
    expect(await query(`SELECT id FROM budget_ledger WHERE entry_type='debit'`)).toHaveLength(2);
    const replay = await request(app)
      .post('/api/orders/checkout')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.data.replayed).toBe(true);
    expect(replay.body.data.orders).toHaveLength(2);
    const orderId = created.body.data.orders[0].id as number;
    const edited = await request(app)
      .patch(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        items: [{ menuItemId: firstItem, quantity: 2 }],
        reason: 'Added one colleague portion',
      });
    expect(edited.status).toBe(200);
    expect(edited.body.data.total.amountPaisa).toBe(2000);
    expect(
      await query(`SELECT id FROM order_edit_events WHERE order_id=$1`, [orderId]),
    ).toHaveLength(1);
    expect(
      await query(`SELECT id FROM audit_logs WHERE action='order.edited' AND entity_id=$1`, [
        orderId,
      ]),
    ).toHaveLength(1);
  });
});
