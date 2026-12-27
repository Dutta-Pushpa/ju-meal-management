import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { resolveConnectionString } from '../../../db/migrate.js';
import { loadConfig } from '../../src/config/env.js';
import { checkCancellationRules, checkOrderingRules } from '../../src/models/order.model.js';
import { updatePasswordHash } from '../../src/models/user.model.js';
import { createLocation } from '../../src/services/location.service.js';
import { createMenuItem, updateMenuItem } from '../../src/services/menu.service.js';
import { registerUser } from '../../src/services/auth.service.js';
import { TestApi, dhakaDate, type Account } from '../helpers/api.js';
import { closePool, query, truncateAll } from '../helpers/database.js';

/** One test per defect of docs/CODEBASE_AUDIT.md, named by its id there. */

const MAX_PRICE = 10_000_000;

let api: TestApi;
let admin: Account;
let teacher: Account;
let locationId: number;
let itemId: number;

beforeAll(async () => {
  api = new TestApi();
  await truncateAll();
  admin = await api.createAccount('audit-admin@test.local', 'ADMIN');
  teacher = await api.createAccount('audit-teacher@test.local', 'TEACHER');
  const location = await api.call(admin, 'post', '/locations', { name: 'Audit Place' });
  locationId = location.body.data.id as number;
  const dish = await api.call(admin, 'post', '/staff/menu-items', {
    foodLocationId: locationId,
    name: 'Audit dish',
    priceMinor: 5_000,
  });
  itemId = dish.body.data.id as number;
});

afterAll(async () => {
  await api.db.end();
  await closePool();
});

describe('F-01: deadlines do not depend on the time zone of the database session', () => {
  /** A moment some hours from now, as the clock and calendar in Dhaka show it. */
  function dhakaMoment(hours: number): { date: string; time: string } {
    const [date, time] = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Dhaka',
      dateStyle: 'short',
      timeStyle: 'short',
    })
      .format(new Date(Date.now() + hours * 3_600_000))
      .split(' ');
    return { date: date!, time: time! };
  }

  it.each(['UTC', 'Asia/Dhaka', 'Pacific/Auckland'])('with a session in %s', async (zone) => {
    for (const [hours, closed] of [
      [2, false],
      [-2, true],
    ] as const) {
      const { date, time } = dhakaMoment(hours);
      const client = await api.db.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL TIME ZONE '${zone}'`);
        await client.query(
          `UPDATE app_settings SET value = to_jsonb($1::text)
            WHERE key IN ('order_placement_deadline', 'order_cancellation_deadline')`,
          [time],
        );
        expect(await checkOrderingRules(client, date)).toEqual({ closed });
        expect(await checkCancellationRules(client, date)).toEqual({ closed });
      } finally {
        await client.query('ROLLBACK');
        await client.release();
      }
    }
  });
});

describe('F-02: the migration connection', () => {
  const before = process.env['DATABASE_ADMIN_URL'];
  afterEach(() => {
    if (before === undefined) delete process.env['DATABASE_ADMIN_URL'];
    else process.env['DATABASE_ADMIN_URL'] = before;
  });

  it('treats an empty DATABASE_ADMIN_URL as absent', () => {
    process.env['DATABASE_ADMIN_URL'] = '';
    expect(resolveConnectionString({ DATABASE_URL: 'postgresql://api' })).toBe('postgresql://api');
  });
});

describe('F-03: bad input is the client’s error, not the server’s', () => {
  it('refuses a NUL character', async () => {
    const response = await api.call(admin, 'post', '/locations', { name: 'A', nameBn: 'a\u0000b' });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it.each([
    '/staff/orders/grouped?date=0000-01-01',
    '/staff/reports/daily?date=0000-01-01',
    '/orders/mine?from=0000-01-01',
  ])('refuses the year 0000 in %s', async (path) => {
    const as = path.startsWith('/staff') ? admin : teacher;
    expect((await api.call(as, 'get', path)).status).toBe(400);
  });

  it('refuses a malformed percent sign in a path', async () => {
    const response = await api.call(teacher, 'get', '/locations/%E0%A4%A/menu');
    expect(response.status).toBe(400);
  });

  it.each([
    ['content-type', 'application/json; charset=unknown'],
    ['content-encoding', 'unknown'],
  ])('refuses an unknown %s', async (header, value) => {
    const response = await request(api.app)
      .post('/api/auth/login')
      .set('content-type', 'application/json')
      .set(header, value)
      .send('{}');
    expect(response.status).toBe(415);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });
});

it('F-04: a body that cannot be read has a request id and counts towards the limit', async () => {
  const response = await request(api.app)
    .post('/api/auth/login')
    .set('content-type', 'application/json')
    .send('{bad');
  expect(response.status).toBe(400);
  expect(response.headers['x-request-id']).toBeTruthy();
  expect(response.headers['ratelimit']).toBeTruthy();
});

it('R-01: an id is written in plain digits', async () => {
  for (const id of ['0x1', '1e1', '%201']) {
    expect((await api.call(teacher, 'get', `/locations/${id}`)).status).toBe(400);
    expect((await api.call(teacher, 'get', `/locations/${id}/menu`)).status).toBe(400);
    expect((await api.call(admin, 'delete', `/staff/menu-items/${id}`)).status).toBe(400);
    const decision = { decision: 'rejected' };
    const path = `/staff/budget-requests/${id}/decision`;
    expect((await api.call(admin, 'post', path, decision)).status).toBe(400);
  }
});

describe('D-01: nothing is stored without its audit row', () => {
  // The audit row refers to its actor, so an unknown actor makes it fail.
  const nobody = 999_999_999;
  const count = async (table: string, column: string, value: string) =>
    (await query(`SELECT 1 FROM ${table} WHERE ${column} = $1`, [value])).length;

  it('for a location', async () => {
    const input = { name: 'Orphan Place', nameBn: null, description: null };
    await expect(createLocation({ db: api.db }, input, nobody)).rejects.toThrow();
    expect(await count('food_locations', 'name', 'Orphan Place')).toBe(0);
  });

  it('for a dish', async () => {
    const dish = {
      foodLocationId: locationId,
      name: 'Orphan dish',
      description: null,
      category: null,
      priceMinor: 100,
      isAvailable: true,
    };
    await expect(createMenuItem(api.db, dish, nobody)).rejects.toThrow();
    await expect(updateMenuItem(api.db, itemId, { name: 'Orphan dish' }, nobody)).rejects.toThrow();
    expect(await count('menu_items', 'name', 'Orphan dish')).toBe(0);
  });

  it('for an account', async () => {
    const deps = { db: api.db, jwtSecret: 'x', tokenLifetimeMinutes: 1, bcryptCost: 10 };
    const input = {
      fullName: 'Orphan',
      email: 'orphan@test.local',
      password: 'LongEnough12345',
      role: 'TEACHER' as const,
    };
    const actor = { id: nobody, role: 'ADMIN' } as Parameters<typeof registerUser>[2];
    await expect(registerUser(deps, input, actor)).rejects.toThrow();
    expect(await count('users', 'email', 'orphan@test.local')).toBe(0);
  });
});

it('D-02: a dish costs at most 100,000 taka', async () => {
  const price = (priceMinor: number) =>
    api.call(admin, 'patch', `/staff/menu-items/${itemId}`, { priceMinor });
  expect((await price(MAX_PRICE + 1)).status).toBe(400);
  expect((await price(MAX_PRICE)).status).toBe(200);
  expect((await price(5_000)).status).toBe(200);

  const create = await api.call(admin, 'post', '/staff/menu-items', {
    foodLocationId: locationId,
    name: 'Too dear',
    priceMinor: MAX_PRICE + 1,
  });
  expect(create.status).toBe(400);

  const order = await api.call(teacher, 'post', '/orders', {
    orderDate: dhakaDate(1),
    items: [{ menuItemId: itemId, quantity: 1 }],
    alternativeItemName: 'Other',
    alternativeUnitPriceMinor: MAX_PRICE + 1,
    idempotencyKey: 'audit-alternative',
  });
  expect(order.status).toBe(400);
});

describe('S-01: the admin key cannot be guessed', () => {
  it('stops wrong keys without stopping teachers or an administrator', async () => {
    const own = new TestApi();
    try {
      const register = (as: Account | null, name: string, extra: object) =>
        own.call(as, 'post', '/auth/register', {
          fullName: name,
          email: `${name}@test.local`,
          password: 'LongEnough12345',
          ...extra,
        });
      for (let guess = 0; guess < 5; guess += 1) {
        const wrong = await register(null, `guess${guess}`, {
          role: 'ADMIN',
          adminKey: `k${guess}`,
        });
        expect(wrong.status).toBe(403);
      }
      const blocked = await register(null, 'guess-last', { role: 'STAFF', adminKey: 'k' });
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('RATE_LIMITED');

      expect((await register(null, 'late-teacher', { role: 'TEACHER' })).status).toBe(201);
      expect((await register(admin, 'late-staff', { role: 'STAFF' })).status).toBe(201);
    } finally {
      await own.db.end();
    }
  });
});

describe('S-02: the example admin key', () => {
  const source = (NODE_ENV: string, ADMIN_KEY: string) => ({
    NODE_ENV,
    ADMIN_KEY,
    DATABASE_URL: 'postgresql://x',
    JWT_SECRET: 'a-secret-that-is-longer-than-32-characters',
    LOG_PRETTY: 'false',
    DB_SSL: 'true',
  });
  const keyOf = (NODE_ENV: string, key: string) => {
    const result = loadConfig(source(NODE_ENV, key));
    if (!result.ok) throw new Error(result.issues.join());
    return result.config.ADMIN_KEY;
  };

  it('is worthless in production only', () => {
    expect(keyOf('production', 'replace-with-a-secret-admin-key')).toBeUndefined();
    expect(keyOf('production', 'a-real-key')).toBe('a-real-key');
    expect(keyOf('development', 'replace-with-a-secret-admin-key')).toBeTruthy();
  });
});

it('S-04: one client cannot try a password on any number of accounts', async () => {
  const own = new TestApi();
  try {
    const attempt = (n: number) =>
      own.call(null, 'post', '/auth/login', { email: `spray${n}@test.local`, password: 'x' });
    for (let n = 0; n < 50; n += 1) expect((await attempt(n)).status).toBe(401);
    expect((await attempt(50)).status).toBe(429);
  } finally {
    await own.db.end();
  }
}, 60_000);

it('S-05: upgrading a hash does not undo a password change', async () => {
  const stored = async () =>
    (
      await query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [
        teacher.id,
      ])
    )[0]!.password_hash;
  const current = await stored();
  await updatePasswordHash(api.db, teacher.id, 'upgraded', 'the hash before the change');
  expect(await stored()).toBe(current);
  await updatePasswordHash(api.db, teacher.id, current, current);
  expect(await stored()).toBe(current);
});
