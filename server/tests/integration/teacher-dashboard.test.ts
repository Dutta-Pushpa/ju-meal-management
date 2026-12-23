import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { Database } from '../../src/db/pool.js';
import type { AppConfig } from '../../src/config/env.js';
import type { Logger } from '../../src/utils/logger.js';
import { createApp } from '../../src/app.js';
import { closePool, getPool, query, truncateAll } from '../helpers/database.js';

const PASSWORD = 'DashboardPass123!';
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
let otherTeacherToken: string;
let staffToken: string;
let teacherId: number;
let otherTeacherId: number;
let periodId: number;
let ownOrderId: number;
let otherOrderId: number;

async function seedUser(
  email: string,
  role: 'TEACHER' | 'STAFF',
  department?: string,
): Promise<number> {
  const { hashPassword } = await import('../../src/utils/password.js');
  const rows = await query<{ id: number }>(
    `INSERT INTO users (full_name, email, password_hash, role, designation, department)
     VALUES ($1, $2, $3, $4, 'Lecturer', $5) RETURNING id`,
    [
      email.includes('-other@') ? 'Dr Other Teacher' : 'Dr Dashboard Teacher',
      email,
      await hashPassword(PASSWORD, 10),
      role,
      department ?? null,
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

beforeAll(async () => {
  db = getPool();
  await truncateAll();
  app = createApp({ config, logger: silentLogger, db });
  teacherId = await seedUser('dashboard-teacher@juniv.edu', 'TEACHER', 'Computer Science');
  otherTeacherId = await seedUser('dashboard-other@juniv.edu', 'TEACHER', 'Mathematics');
  await seedUser('dashboard-staff@juniv.edu', 'STAFF');
  teacherToken = await login('dashboard-teacher@juniv.edu');
  otherTeacherToken = await login('dashboard-other@juniv.edu');
  staffToken = await login('dashboard-staff@juniv.edu');

  await query(`UPDATE app_settings SET value = '"23:59"'::jsonb WHERE key = 'order_cutoff_time'`);
  const periods = await query<{ id: number }>(
    `INSERT INTO budget_periods (name, starts_on, ends_on)
     VALUES ('Dashboard current week', (now() AT TIME ZONE 'Asia/Dhaka')::date - 3,
             (now() AT TIME ZONE 'Asia/Dhaka')::date + 3)
     RETURNING id`,
  );
  periodId = periods[0]!.id;
  const locations = await query<{ id: number }>(
    `INSERT INTO food_locations (name, description) VALUES ('Dashboard Restaurant', 'Campus meals') RETURNING id`,
  );
  const locationId = locations[0]!.id;
  const menus = await query<{ id: number }>(
    `INSERT INTO menu_items (food_location_id, name, description, category, price_paisa)
     VALUES ($1, 'Lunch plate', 'Rice, vegetables and dal', 'Lunch', 2500) RETURNING id`,
    [locationId],
  );
  const menuId = menus[0]!.id;
  await query(
    `INSERT INTO budget_allocations (teacher_id, budget_period_id, amount_paisa, created_by)
     VALUES ($1, $2, 10000, $3), ($4, $2, 8000, $3)`,
    [
      teacherId,
      periodId,
      (await query<{ id: number }>(`SELECT id FROM users WHERE role = 'STAFF' LIMIT 1`))[0]!.id,
      otherTeacherId,
    ],
  );
  await query(
    `INSERT INTO budget_ledger (teacher_id, budget_period_id, entry_type, amount_paisa, reason, created_by)
     VALUES ($1, $2, 'allocation', 10000, 'Weekly allocation', $3),
            ($4, $2, 'allocation', 8000, 'Weekly allocation', $3)`,
    [
      teacherId,
      periodId,
      (await query<{ id: number }>(`SELECT id FROM users WHERE role = 'STAFF' LIMIT 1`))[0]!.id,
      otherTeacherId,
    ],
  );
  const ownOrders = await query<{ id: number }>(
    `INSERT INTO orders (teacher_id, food_location_id, order_date, total_paisa, idempotency_key)
     VALUES ($1, $2, (now() AT TIME ZONE 'Asia/Dhaka')::date, 2500, 'dashboard-own') RETURNING id`,
    [teacherId, locationId],
  );
  ownOrderId = ownOrders[0]!.id;
  const otherOrders = await query<{ id: number }>(
    `INSERT INTO orders (teacher_id, food_location_id, order_date, total_paisa, idempotency_key)
     VALUES ($1, $2, (now() AT TIME ZONE 'Asia/Dhaka')::date, 1000, 'dashboard-other') RETURNING id`,
    [otherTeacherId, locationId],
  );
  otherOrderId = otherOrders[0]!.id;
  await query(
    `INSERT INTO order_items (order_id, menu_item_id, item_name_snapshot, unit_price_paisa_snapshot, quantity, line_total_paisa)
     VALUES ($1, $2, 'Lunch plate', 2500, 1, 2500), ($3, $2, 'Lunch plate', 1000, 1, 1000)`,
    [ownOrderId, menuId, otherOrderId],
  );
  await query(
    `INSERT INTO budget_ledger (teacher_id, budget_period_id, entry_type, amount_paisa, order_id, reason, created_by)
     VALUES ($1, $2, 'debit', -2500, $3, 'Meal order', $1)`,
    [teacherId, periodId, ownOrderId],
  );
});

afterAll(async () => {
  await truncateAll();
  await closePool();
});

describe('GET /api/teacher/dashboard', () => {
  it('returns real profile, weekly ledger balance, today orders and available menus', async () => {
    const response = await request(app).get('/api/teacher/dashboard').set(auth(teacherToken));
    expect(response.status).toBe(200);
    expect(response.body.data.profile).toMatchObject({
      id: teacherId,
      fullName: 'Dr Dashboard Teacher',
      designation: 'Lecturer',
      department: 'Computer Science',
    });
    expect(response.body.data.budget).toMatchObject({
      period: { id: periodId },
      allocated: { amountPaisa: 10000 },
      spent: { amountPaisa: 2500 },
      remaining: { amountPaisa: 7500 },
      utilizationPercent: 25,
      isLow: false,
    });
    expect(response.body.data.todayOrders).toHaveLength(1);
    expect(response.body.data.todayOrders[0]).toMatchObject({
      id: ownOrderId,
      status: 'CONFIRMED',
    });
    expect(response.body.data.restaurants).toMatchObject([
      {
        name: 'Dashboard Restaurant',
        menu: [{ id: expect.any(Number), name: 'Lunch plate', price: { amountPaisa: 2500 } }],
      },
    ]);
    expect(response.body.data.recentTransactions).toHaveLength(2);
    const todayOrders = response.body.data.todayOrders as Array<{ id: number }>;
    expect(todayOrders.map((order) => order.id)).not.toContain(otherOrderId);
    expect(response.body.data.profile.id).not.toBe(otherTeacherId);
  });

  it('does not allow a different teacher or non-teacher role to read this dashboard', async () => {
    const otherResponse = await request(app)
      .get('/api/teacher/dashboard')
      .set(auth(otherTeacherToken));
    expect(otherResponse.status).toBe(200);
    expect(otherResponse.body.data.profile.id).toBe(otherTeacherId);
    expect(otherResponse.body.data.todayOrders).toHaveLength(1);
    expect(otherResponse.body.data.todayOrders[0].id).toBe(otherOrderId);
    const staffResponse = await request(app).get('/api/teacher/dashboard').set(auth(staffToken));
    expect(staffResponse.status).toBe(403);
    const anonymousResponse = await request(app).get('/api/teacher/dashboard');
    expect(anonymousResponse.status).toBe(401);
  });

  it('lets a teacher update only their own department profile field', async () => {
    const updated = await request(app)
      .patch('/api/teacher/profile')
      .set(auth(teacherToken))
      .send({ department: 'Computer Science and Engineering' });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({
      id: teacherId,
      department: 'Computer Science and Engineering',
    });
    const dashboard = await request(app).get('/api/teacher/dashboard').set(auth(teacherToken));
    expect(dashboard.body.data.profile.department).toBe('Computer Science and Engineering');
    const attemptedCrossAccount = await request(app)
      .patch('/api/teacher/profile')
      .set(auth(teacherToken))
      .send({ teacherId: otherTeacherId, department: 'Unauthorized edit' });
    expect(attemptedCrossAccount.status).toBe(400);
    const peer = await request(app).get('/api/teacher/dashboard').set(auth(otherTeacherToken));
    expect(peer.body.data.profile.department).toBe('Mathematics');
  });
});
