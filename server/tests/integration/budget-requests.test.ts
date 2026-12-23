import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { Database } from '../../src/db/pool.js';
import type { AppConfig } from '../../src/config/env.js';
import type { Logger } from '../../src/utils/logger.js';
import { createApp } from '../../src/app.js';
import { closePool, getPool, query, truncateAll } from '../helpers/database.js';

const PASSWORD = 'BudgetRequestPass123!';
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
let adminToken: string;
let deciderToken: string;
let plainStaffToken: string;
let teacherId: number;
let periodId: number;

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

async function createRequest(
  token: string,
  amountPaisa = 5000,
  reason = 'need extra for lab week',
): Promise<{ status: number; body: { data?: { id: number }; error?: { code: string } } }> {
  return request(app)
    .post('/api/teacher/budget-requests')
    .set(auth(token))
    .send({ budgetPeriodId: periodId, amountPaisa, reason });
}

beforeAll(async () => {
  db = getPool();
  await truncateAll();
  app = createApp({ config, logger: silentLogger, db });
  teacherId = await seedUser('request-teacher@juniv.edu', 'TEACHER');
  await seedUser('request-other@juniv.edu', 'TEACHER');
  const adminId = await seedUser('request-admin@juniv.edu', 'ADMIN');
  await seedUser('request-decider@juniv.edu', 'STAFF', ['budgets:decide_requests']);
  await seedUser('request-plain@juniv.edu', 'STAFF', ['budgets:view']);
  teacherToken = await login('request-teacher@juniv.edu');
  otherTeacherToken = await login('request-other@juniv.edu');
  adminToken = await login('request-admin@juniv.edu');
  deciderToken = await login('request-decider@juniv.edu');
  plainStaffToken = await login('request-plain@juniv.edu');

  const periods = await query<{ id: number }>(
    `INSERT INTO budget_periods (name, starts_on, ends_on)
     VALUES ('Request period', '2094-01-01', '2094-01-07') RETURNING id`,
  );
  periodId = periods[0]!.id;
  await query(
    `INSERT INTO budget_ledger (teacher_id, budget_period_id, entry_type, amount_paisa, reason, created_by)
     VALUES ($1, $2, 'allocation', 10000, 'test allocation', $3)`,
    [teacherId, periodId, adminId],
  );
});

afterAll(async () => {
  await truncateAll();
  await closePool();
});

describe('teacher budget requests', () => {
  it('creates a pending request and lists it for the teacher', async () => {
    const created = await createRequest(teacherToken);
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({
      teacherId,
      budgetPeriodId: periodId,
      requestedAmount: { amountPaisa: 5000 },
      reason: 'need extra for lab week',
      status: 'PENDING',
      decisionNote: null,
    });

    const list = await request(app)
      .get('/api/teacher/budget-requests?status=PENDING')
      .set(auth(teacherToken));
    expect(list.status).toBe(200);
    const listed = list.body.data as { id: number }[];
    expect(listed.some((row) => row.id === created.body.data!.id)).toBe(true);

    // Another teacher cannot see it.
    const otherList = await request(app)
      .get('/api/teacher/budget-requests')
      .set(auth(otherTeacherToken));
    expect(otherList.status).toBe(200);
    expect(otherList.body.data).toHaveLength(0);

    // Staff/admin accounts cannot create teacher requests.
    const asAdmin = await createRequest(adminToken);
    expect(asAdmin.status).toBe(403);
  });

  it('lets the teacher withdraw a pending request', async () => {
    const created = await createRequest(teacherToken, 3000, 'will withdraw this');
    expect(created.status).toBe(201);
    const id = created.body.data!.id;

    const withdrawn = await request(app)
      .post(`/api/teacher/budget-requests/${id}/withdraw`)
      .set(auth(teacherToken))
      .send({});
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.data.status).toBe('WITHDRAWN');
    expect(withdrawn.body.data.withdrawnAt).toBeTruthy();

    // Withdrawing again is rejected.
    const again = await request(app)
      .post(`/api/teacher/budget-requests/${id}/withdraw`)
      .set(auth(teacherToken))
      .send({});
    expect(again.status).toBe(422);
    expect(again.body.error.code).toBe('BUDGET_REQUEST_NOT_PENDING');

    // Another teacher cannot withdraw it (404, not 403).
    const other = await createRequest(teacherToken, 2000, 'not yours to withdraw');
    const stolen = await request(app)
      .post(`/api/teacher/budget-requests/${other.body.data!.id}/withdraw`)
      .set(auth(otherTeacherToken))
      .send({});
    expect(stolen.status).toBe(404);
  });
});

describe('admin decision on budget requests', () => {
  it('shows the decision note to the teacher and credits the ledger on approval', async () => {
    const created = await createRequest(teacherToken, 4000, 'approve me');
    const id = created.body.data!.id;

    const decided = await request(app)
      .patch(`/api/staff/budget-requests/${id}`)
      .set(auth(adminToken))
      .send({ decision: 'APPROVED', decisionNote: 'approved for lab week' });
    expect(decided.status).toBe(200);
    expect(decided.body.data).toMatchObject({
      status: 'APPROVED',
      decisionNote: 'approved for lab week',
    });
    expect(decided.body.data.decidedAt).toBeTruthy();

    const list = await request(app)
      .get('/api/teacher/budget-requests?status=APPROVED')
      .set(auth(teacherToken));
    expect(list.status).toBe(200);
    expect(list.body.data[0]).toMatchObject({
      id,
      status: 'APPROVED',
      decisionNote: 'approved for lab week',
    });

    // Approval credited the requested amount as a ledger adjustment.
    const ledger = await query<{ amount_paisa: number; reason: string }>(
      `SELECT amount_paisa, reason FROM budget_ledger
        WHERE teacher_id = $1 AND budget_period_id = $2 AND entry_type = 'adjustment'`,
      [teacherId, periodId],
    );
    expect(ledger).toEqual([{ amount_paisa: 4000, reason: 'approved for lab week' }]);

    const summary = await request(app)
      .get(`/api/teacher/budget?period=${periodId}`)
      .set(auth(teacherToken));
    expect(summary.body.data.available.amountPaisa).toBe(14000);

    // A decided request can no longer be withdrawn or re-decided.
    const withdraw = await request(app)
      .post(`/api/teacher/budget-requests/${id}/withdraw`)
      .set(auth(teacherToken))
      .send({});
    expect(withdraw.status).toBe(422);
    expect(withdraw.body.error.code).toBe('BUDGET_REQUEST_NOT_PENDING');
    const redecide = await request(app)
      .patch(`/api/staff/budget-requests/${id}`)
      .set(auth(adminToken))
      .send({ decision: 'REJECTED', decisionNote: 'changed mind' });
    expect(redecide.status).toBe(422);
    expect(redecide.body.error.code).toBe('BUDGET_REQUEST_NOT_PENDING');
  });

  it('records a rejection note without crediting anything, and requires a note to approve', async () => {
    const created = await createRequest(teacherToken, 6000, 'reject me');
    const id = created.body.data!.id;

    const noNote = await request(app)
      .patch(`/api/staff/budget-requests/${id}`)
      .set(auth(deciderToken))
      .send({ decision: 'APPROVED' });
    expect(noNote.status).toBe(400);

    const decided = await request(app)
      .patch(`/api/staff/budget-requests/${id}`)
      .set(auth(deciderToken))
      .send({ decision: 'REJECTED', decisionNote: 'budget is sufficient this week' });
    expect(decided.status).toBe(200);
    expect(decided.body.data).toMatchObject({
      status: 'REJECTED',
      decisionNote: 'budget is sufficient this week',
    });

    const list = await request(app)
      .get('/api/teacher/budget-requests?status=REJECTED')
      .set(auth(teacherToken));
    expect(list.body.data[0].decisionNote).toBe('budget is sufficient this week');

    const adjustments = await query<{ amount_paisa: number }>(
      `SELECT amount_paisa FROM budget_ledger
        WHERE teacher_id = $1 AND entry_type = 'adjustment' AND amount_paisa = 6000`,
      [teacherId],
    );
    expect(adjustments).toHaveLength(0);
  });

  it('requires the decide permission for the admin queue and decisions', async () => {
    const created = await createRequest(teacherToken, 1000, 'permission check');
    const id = created.body.data!.id;

    const queue = await request(app)
      .get('/api/staff/budget-requests?status=PENDING')
      .set(auth(plainStaffToken));
    expect(queue.status).toBe(403);

    const decide = await request(app)
      .patch(`/api/staff/budget-requests/${id}`)
      .set(auth(plainStaffToken))
      .send({ decision: 'APPROVED', decisionNote: 'should fail' });
    expect(decide.status).toBe(403);

    const teacherQueue = await request(app)
      .get('/api/staff/budget-requests')
      .set(auth(teacherToken));
    expect(teacherQueue.status).toBe(403);

    const allowed = await request(app)
      .get('/api/staff/budget-requests?status=PENDING')
      .set(auth(deciderToken));
    expect(allowed.status).toBe(200);
    const allowedQueue = allowed.body.data as { id: number }[];
    expect(allowedQueue.some((row) => row.id === id)).toBe(true);
  });
});
