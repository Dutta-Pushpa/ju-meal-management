import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcrypt';
import { closePool, count, getPool, query } from '../helpers/database.js';

/**
 * Seed data tests.
 *
 * The seed is what a reviewer sees first, so it must be internally consistent
 * and repeatable. A ledger that disagrees with the orders it paid for would be
 * worse than no demo data at all.
 */

const SEEDS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../db/seeds');

/** Run seed fixtures against the test database, generating fresh hashes. */
async function runSeed(includeActivity = true): Promise<void> {
  getPool();

  const cost = 4; // lowest valid cost, to keep the test fast
  const [admin, staff, teacher] = await Promise.all([
    bcrypt.hash('AdminPass123!', cost),
    bcrypt.hash('StaffPass123!', cost),
    bcrypt.hash('TeacherPass123!', cost),
  ]);

  const literal = (value: string): string => `'${value.replaceAll("'", "''")}'`;
  const files = (await readdir(SEEDS_DIR))
    .filter(
      (f) =>
        f.endsWith('.sql') &&
        f !== '005_staff_order_fixture_additive.sql' &&
        (includeActivity || f !== '004_demo_activity_additive.sql'),
    )
    .sort();
  for (const file of files) {
    const sql = await readFile(path.join(SEEDS_DIR, file), 'utf8');
    await query(
      sql
        .replace(/:admin_password_hash\b/g, literal(admin))
        .replace(/:staff_password_hash\b/g, literal(staff))
        .replace(/:teacher_password_hash\b/g, literal(teacher)),
    );
  }
}

/** Run only in the dedicated _test database, with test-only temporary passwords. */
async function runStaffOrderFixture(): Promise<void> {
  getPool();
  const cost = 4;
  const passwords = Array.from(
    { length: 5 },
    (_, index) => `Fixture-only-temporary-password-${index + 1}!`,
  );
  const hashes = await Promise.all(passwords.map((password) => bcrypt.hash(password, cost)));
  const literal = (value: string): string => `'${value.replaceAll("'", "''")}'`;
  const sql = await readFile(path.join(SEEDS_DIR, '005_staff_order_fixture_additive.sql'), 'utf8');
  const withHashes = sql.replace(/:staff_password_hash_([1-5])\b/g, (match, slot: string) => {
    const hash = hashes[Number(slot) - 1];
    return hash ? literal(hash) : match;
  });
  await query(withHashes);
}

beforeAll(async () => {
  await runSeed();
});

afterAll(async () => {
  await closePool();
});

describe('seed data', () => {
  it('creates locations, menus, users, periods, orders, and ledger entries', async () => {
    expect(await count('users')).toBeGreaterThan(0);
    expect(await count('food_locations')).toBeGreaterThan(0);
    expect(await count('menu_items')).toBeGreaterThan(0);
    expect(await count('budget_periods')).toBeGreaterThan(0);
    expect(await count('orders')).toBeGreaterThan(0);
    expect(await count('order_items')).toBeGreaterThan(0);
    expect(await count('budget_ledger')).toBeGreaterThan(0);
  });

  it('seeds the four Bot Tola shops with the shared Bengali menu', async () => {
    const shops = await query<{ name: string; item_count: string }>(`
      SELECT l.name_bn AS name, count(m.id)::text AS item_count
      FROM food_locations l
      LEFT JOIN menu_items m ON m.food_location_id = l.id
      WHERE l.name_bn IN ('রাধুনী', 'রাফি', 'নূরজাহান', 'জ্যাক্স কিচেন')
        AND l.description = 'বটতলা'
      GROUP BY l.id, l.name
      ORDER BY l.id
    `);

    expect(shops).toEqual([
      { name: 'রাধুনী', item_count: '18' },
      { name: 'রাফি', item_count: '18' },
      { name: 'নূরজাহান', item_count: '18' },
      { name: 'জ্যাক্স কিচেন', item_count: '18' },
    ]);
  });

  it('gives Prantik and Dairy Gate the fast-food card and Gerua rice and curry', async () => {
    const rows = await query<{ name: string; items: string[] }>(`
      SELECT l.name, array_agg(m.name ORDER BY m.name) AS items
      FROM food_locations l JOIN menu_items m ON m.food_location_id = l.id
      WHERE l.name IN ('Prantik', 'Dairy Gate', 'Gerua') AND l.is_active
      GROUP BY l.name ORDER BY l.name
    `);
    const menus = new Map(rows.map((row) => [row.name, row.items]));
    const fastFood = [
      'Burger',
      'Cold coffee',
      'Corn soup',
      'Meat box',
      'Mini burger',
      'Mixed chowmin',
      'Nachos',
      'Pasta',
      'Pizza',
      'Sandwich',
      'Sub sandwich',
      'Thai soup',
    ];
    expect([...(menus.get('Prantik') ?? [])].sort()).toEqual(fastFood);
    expect([...(menus.get('Dairy Gate') ?? [])].sort()).toEqual(fastFood);
    expect(menus.get('Gerua')).toHaveLength(15);
  });

  it('adds menu cards without touching what is already there', async () => {
    const menus = await readFile(path.join(SEEDS_DIR, '002_vendor_menus.sql'), 'utf8');
    await query(`UPDATE menu_items SET price_minor = 123 WHERE name = 'Pizza'`);
    const [items, orders] = [await count('menu_items'), await count('orders')];
    await query(menus);
    expect(await count('menu_items')).toBe(items);
    expect(await count('orders')).toBe(orders);
    const pizza = await query(
      `SELECT 1 FROM menu_items WHERE name = 'Pizza' AND price_minor = 123`,
    );
    expect(pizza).toHaveLength(2);
  });

  it('gives everybody on the delivery routine a phone number', async () => {
    const rows = await query<{ phone: string | null }>(
      `SELECT DISTINCT u.id, u.phone FROM delivery_routine r JOIN users u ON u.id = r.staff_id`,
    );
    expect(rows.length).toBeGreaterThan(2);
    for (const row of rows) expect(row.phone).toBeTruthy();
  });

  it('leaves no plaintext password anywhere in the database', async () => {
    const rows = await query<{ count: string }>(
      `SELECT count(*)::text AS count FROM users
       WHERE password_hash LIKE '%AdminPass123%'
          OR password_hash LIKE '%StaffPass123%'
          OR password_hash LIKE '%TeacherPass123%'`,
    );

    expect(Number(rows[0]?.count)).toBe(0);

    // Every stored hash looks like a bcrypt hash.
    const all = await query<{ password_hash: string }>('SELECT password_hash FROM users');
    for (const row of all) {
      expect(row.password_hash).toMatch(/^\$2[aby]\$\d{2}\$/);
    }
  });

  it('charges for every order exactly its total, and nothing for a cancelled one', async () => {
    const rows = await query<{ mismatches: string }>(`
      WITH debits AS (
        SELECT order_id, SUM(amount_minor) AS total
        FROM budget_ledger
        WHERE entry_type IN ('debit', 'refund')
        GROUP BY order_id
      )
      SELECT count(*)::text AS mismatches
      FROM orders o
      LEFT JOIN debits d ON d.order_id = o.id
      WHERE COALESCE(d.total, 0) <> CASE WHEN o.status = 'CANCELLED' THEN 0 ELSE -o.total_minor END
    `);

    expect(Number(rows[0]?.mismatches)).toBe(0);
  });

  it('makes every order total agree with the sum of its line items', async () => {
    const rows = await query<{ mismatches: string }>(`
      SELECT count(*)::text AS mismatches
      FROM orders o
      WHERE o.total_minor IS DISTINCT FROM (
        SELECT SUM(COALESCE(i.actual_cost_minor, i.line_total_minor))
        FROM order_items i WHERE i.order_id = o.id)
    `);

    expect(Number(rows[0]?.mismatches)).toBe(0);
  });

  it('keeps every teacher inside the configured debt policy', async () => {
    const settings = await query<{ key: string; value: unknown }>(
      `SELECT key, value FROM app_settings
        WHERE key IN ('negative_balance_allowed', 'max_debt_minor')`,
    );
    const map = new Map(settings.map((row) => [row.key, row.value]));
    const negativeAllowed =
      map.get('negative_balance_allowed') === true ||
      map.get('negative_balance_allowed') === 'true';
    const maxDebtMinor = Number(map.get('max_debt_minor') ?? 0);

    const negatives = await query<{ teacher_id: number; balance: string }>(
      `SELECT teacher_id, SUM(amount_minor)::text AS balance
         FROM budget_ledger GROUP BY teacher_id
        HAVING SUM(amount_minor) < 0`,
    );

    // Switched off, nobody may be negative at all; switched on, zero means no limit.
    if (negativeAllowed && maxDebtMinor === 0) return;
    const lowest = negativeAllowed ? -maxDebtMinor : 0;
    for (const row of negatives) expect(Number(row.balance)).toBeGreaterThanOrEqual(lowest);
  });

  it('mirrors every allocation with a matching ledger entry', async () => {
    const rows = await query<{ missing: string }>(`
      SELECT count(*)::text AS missing
      FROM budget_allocations a
      WHERE NOT EXISTS (
        SELECT 1 FROM budget_ledger l
        WHERE l.teacher_id = a.teacher_id
          AND l.budget_period_id = a.budget_period_id
          AND l.entry_type = 'allocation'
          AND l.amount_minor = a.amount_minor
      )
    `);

    expect(Number(rows[0]?.missing)).toBe(0);
  });

  it('refunds the cancelled order exactly once', async () => {
    const cancelled = await query<{ id: number; total_minor: number }>(
      `SELECT id, total_minor FROM orders WHERE status = 'CANCELLED'`,
    );

    expect(cancelled.length).toBeGreaterThan(0);

    for (const order of cancelled) {
      const refunds = await query<{ total: string }>(
        `SELECT SUM(amount_minor)::text AS total FROM budget_ledger
         WHERE order_id = $1 AND entry_type = 'refund'`,
        [order.id],
      );

      expect(Number(refunds[0]?.total)).toBe(order.total_minor);
    }
  });

  it('uses only juniv.edu addresses, so no real personal data is seeded', async () => {
    const rows = await query<{ non_example: string }>(
      `SELECT count(*)::text AS non_example FROM users WHERE email NOT LIKE '%@juniv.edu'`,
    );

    expect(Number(rows[0]?.non_example)).toBe(0);
  });

  it('produces identical results when run again', async () => {
    const before = await count('orders');
    const ledgerBefore = await count('budget_ledger');

    await runSeed();

    expect(await count('orders')).toBe(before);
    expect(await count('budget_ledger')).toBe(ledgerBefore);

    // Repeating the seed must still leave the books consistent.
    const rows = await query<{ mismatches: string }>(`
      WITH debits AS (
        SELECT order_id, SUM(amount_minor) AS total
        FROM budget_ledger WHERE entry_type IN ('debit', 'refund') GROUP BY order_id
      )
      SELECT count(*)::text AS mismatches
      FROM orders o LEFT JOIN debits d ON d.order_id = o.id
      WHERE COALESCE(d.total, 0) <> CASE WHEN o.status = 'CANCELLED' THEN 0 ELSE -o.total_minor END
    `);

    expect(Number(rows[0]?.mismatches)).toBe(0);
  });

  it('adds activity to existing accounts once without changing users, vendors, or menus', async () => {
    await runSeed(false);
    const usersBefore = await query(
      `SELECT id, full_name, email, role, password_hash FROM users ORDER BY id`,
    );
    const locationsBefore = await query(
      `SELECT id, name, name_bn, is_active FROM food_locations ORDER BY id`,
    );
    const menusBefore = await query(
      `SELECT id, food_location_id, name, price_minor, is_available, is_active FROM menu_items ORDER BY id`,
    );
    const teacherCount = await count('users', "role = 'TEACHER'");
    const ordersBefore = await count('orders');
    const fixture = await readFile(path.join(SEEDS_DIR, '004_demo_activity_additive.sql'), 'utf8');

    await query(fixture);
    const firstCounts = await Promise.all(
      [
        'orders',
        'order_items',
        'budget_monthly_allocations',
        'budget_ledger',
        'budget_requests',
        'order_status_events',
        'audit_logs',
      ].map((table) => count(table)),
    );

    expect(await count('orders')).toBe(ordersBefore + teacherCount * 10);
    const perTeacher = await query<{ count: string }>(`
      SELECT count(*)::text AS count
      FROM users u
      WHERE u.role = 'TEACHER'
        AND (SELECT count(*) FROM orders o
             WHERE o.teacher_id = u.id
               AND o.idempotency_key LIKE 'demo-activity-v1:%') = 10
    `);
    expect(Number(perTeacher[0]?.count)).toBe(teacherCount);

    await query(fixture);
    const secondCounts = await Promise.all(
      [
        'orders',
        'order_items',
        'budget_monthly_allocations',
        'budget_ledger',
        'budget_requests',
        'order_status_events',
        'audit_logs',
      ].map((table) => count(table)),
    );
    expect(secondCounts).toEqual(firstCounts);
    expect(
      await query(`SELECT id, full_name, email, role, password_hash FROM users ORDER BY id`),
    ).toEqual(usersBefore);
    expect(
      await query(`SELECT id, name, name_bn, is_active FROM food_locations ORDER BY id`),
    ).toEqual(locationsBefore);
    expect(
      await query(
        `SELECT id, food_location_id, name, price_minor, is_available, is_active FROM menu_items ORDER BY id`,
      ),
    ).toEqual(menusBefore);

    const badOrderTotals = await query<{ count: string }>(`
      SELECT count(*)::text AS count
      FROM orders o
      WHERE o.idempotency_key LIKE 'demo-activity-v1:%'
        AND o.total_minor IS DISTINCT FROM (
          SELECT sum(coalesce(i.actual_cost_minor, i.line_total_minor))
          FROM order_items i WHERE i.order_id = o.id
        )
    `);
    expect(Number(badOrderTotals[0]?.count)).toBe(0);

    const badLedgerTotals = await query<{ count: string }>(`
      SELECT count(*)::text AS count
      FROM orders o
      WHERE o.idempotency_key LIKE 'demo-activity-v1:%'
        AND coalesce((SELECT sum(l.amount_minor) FROM budget_ledger l
                      WHERE l.order_id = o.id
                        AND l.entry_type IN ('debit', 'refund', 'adjustment')), 0)
            <> CASE WHEN o.status = 'CANCELLED' THEN 0 ELSE -o.total_minor END
    `);
    expect(Number(badLedgerTotals[0]?.count)).toBe(0);

    const duplicatePendingRequests = await query<{ count: string }>(`
      SELECT count(*)::text AS count FROM (
        SELECT teacher_id, request_type FROM budget_requests
        WHERE status = 'pending' GROUP BY teacher_id, request_type HAVING count(*) > 1
      ) duplicates
    `);
    expect(Number(duplicatePendingRequests[0]?.count)).toBe(0);

    const badTransitions = await query<{ count: string }>(`
      SELECT count(*)::text AS count FROM orders o
      WHERE o.idempotency_key LIKE 'demo-activity-v1:%'
        AND ((o.status = 'DELIVERED' AND (o.delivery_confirmed_at IS NULL OR o.delivery_confirmed_by IS NULL
              OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.status <> 'DELIVERED')))
          OR (o.status = 'COLLECTED' AND NOT EXISTS (
              SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.status = 'COLLECTED')))
    `);
    expect(Number(badTransitions[0]?.count)).toBe(0);
  });

  it('adds exactly five staff and 30 repeat-safe orders without changing menus or allocations', async () => {
    // The base demo seed offsets some vendor prices and marks one Chattor dish
    // sold out; use reviewed live values in this disposable test database only.
    await query(`
      UPDATE menu_items m
      SET price_minor = p.price_minor, is_available = true
      FROM food_locations l
      JOIN (VALUES
        ('Cafeteria', '১ প্লেট ভাত', 1000),
        ('Cafeteria', 'মুরগির মাংস (ঝাল ফ্রাই)', 5000),
        ('Cafeteria', 'লাল শাক', 2000),
        ('Cafeteria', 'হাফ প্লেট ভাত', 500),
        ('Cafeteria', 'রুই মাছ', 5000),
        ('Cafeteria', 'ডাল বড়া', 1000),
        ('Chattor', '১ প্লেট ভাত', 1000),
        ('Chattor', 'রুই মাছ', 5000),
        ('Chattor', 'ঘন ডাল', 1500),
        ('Chattor', 'মুরগির মাংস (ডাল)', 5000),
        ('Chattor', 'আলু ভর্তা', 1000)
      ) AS p(location_name, item_name, price_minor) ON true
      WHERE m.food_location_id = l.id
        AND l.name = p.location_name
        AND m.name = p.item_name
    `);
    const alignedMenuCount = await query<{ count: string }>(`
      SELECT count(*)::text AS count
      FROM menu_items m JOIN food_locations l ON l.id = m.food_location_id
      JOIN (VALUES
        ('Cafeteria', '১ প্লেট ভাত', 1000),
        ('Cafeteria', 'মুরগির মাংস (ঝাল ফ্রাই)', 5000),
        ('Cafeteria', 'লাল শাক', 2000),
        ('Cafeteria', 'হাফ প্লেট ভাত', 500),
        ('Cafeteria', 'রুই মাছ', 5000),
        ('Cafeteria', 'ডাল বড়া', 1000),
        ('Chattor', '১ প্লেট ভাত', 1000),
        ('Chattor', 'রুই মাছ', 5000),
        ('Chattor', 'ঘন ডাল', 1500),
        ('Chattor', 'মুরগির মাংস (ডাল)', 5000),
        ('Chattor', 'আলু ভর্তা', 1000)
      ) AS p(location_name, item_name, price_minor)
        ON p.location_name = l.name AND p.item_name = m.name
      WHERE m.price_minor = p.price_minor AND m.is_active AND m.is_available
    `);
    expect(Number(alignedMenuCount[0]?.count)).toBe(11);

    const menusBefore = await query(
      `SELECT id, food_location_id, name, price_minor, is_available, is_active
       FROM menu_items ORDER BY id`,
    );
    const allocationsBefore = await query(
      `SELECT teacher_id, year, month, allocated_minor, carried_forward_minor
       FROM budget_monthly_allocations ORDER BY teacher_id, year, month`,
    );
    const before = await Promise.all(
      ['users', 'orders', 'order_items', 'budget_ledger', 'order_status_events', 'audit_logs'].map(
        (table) => count(table),
      ),
    );

    await runStaffOrderFixture();

    const afterFirstRun = await Promise.all(
      ['users', 'orders', 'order_items', 'budget_ledger', 'order_status_events', 'audit_logs'].map(
        (table) => count(table),
      ),
    );
    expect(afterFirstRun[0]).toBe(before[0]! + 5);
    expect(afterFirstRun[1]).toBe(before[1]! + 30);
    expect(afterFirstRun[2]).toBe(before[2]! + 84);
    expect(afterFirstRun[3]).toBe(before[3]! + 40);

    const staff = await query<{
      full_name: string;
      email: string;
      role: string;
      is_active: boolean;
      must_change_password: boolean;
      password_hash: string;
    }>(`
      SELECT full_name, email, role, is_active, must_change_password, password_hash
      FROM users WHERE email LIKE '%.staff@example.com' ORDER BY email
    `);
    expect(staff).toHaveLength(5);
    expect(staff.every((row) => row.role === 'STAFF' && row.is_active)).toBe(true);
    expect(staff.every((row) => row.must_change_password)).toBe(true);
    expect(staff.every((row) => /^\$2[aby]\$\d{2}\$/.test(row.password_hash))).toBe(true);
    expect(staff.map((row) => row.full_name).sort()).toEqual([
      'Farhan Kabir',
      'Imran Chowdhury',
      'Nabila Hossain',
      'Rifat Sultana',
      'Sadia Rahman',
    ]);

    const fixtureOrders = await query<{
      order_count: string;
      delivered_count: string;
      cancelled_count: string;
      gross_minor: string;
      cancelled_minor: string;
      net_ledger_minor: string;
      pending_queue_count: string;
      item_count: string;
    }>(`
      SELECT count(*)::text AS order_count,
             count(*) FILTER (WHERE o.status = 'DELIVERED')::text AS delivered_count,
             count(*) FILTER (WHERE o.status = 'CANCELLED')::text AS cancelled_count,
             sum(o.total_minor)::text AS gross_minor,
             sum(o.total_minor) FILTER (WHERE o.status = 'CANCELLED')::text AS cancelled_minor,
             (SELECT sum(l.amount_minor)::text FROM budget_ledger l
               WHERE l.order_id IN (SELECT id FROM orders WHERE idempotency_key LIKE 'ju-meal-staff-order-fixture-v1:%')
                 AND l.entry_type IN ('debit', 'refund')) AS net_ledger_minor,
             count(*) FILTER (WHERE o.status IN ('PENDING', 'ACCEPTED', 'CONFIRMED', 'COLLECTED'))::text AS pending_queue_count,
             (SELECT count(*)::text FROM order_items i
               WHERE i.order_id IN (SELECT id FROM orders WHERE idempotency_key LIKE 'ju-meal-staff-order-fixture-v1:%')) AS item_count
      FROM orders o WHERE o.idempotency_key LIKE 'ju-meal-staff-order-fixture-v1:%'
    `);
    expect(fixtureOrders[0]).toEqual({
      order_count: '30',
      delivered_count: '20',
      cancelled_count: '10',
      gross_minor: '240600',
      cancelled_minor: '80200',
      net_ledger_minor: '-160400',
      pending_queue_count: '0',
      item_count: '84',
    });

    const teacherOrderCounts = await query<{ teacher_count: string; correct_count: string }>(`
      SELECT count(*)::text AS teacher_count,
             count(*) FILTER (WHERE order_count = 3)::text AS correct_count
      FROM (
        SELECT teacher_id, count(*) AS order_count FROM orders
        WHERE idempotency_key LIKE 'ju-meal-staff-order-fixture-v1:%'
        GROUP BY teacher_id
      ) per_teacher
    `);
    expect(teacherOrderCounts[0]).toEqual({ teacher_count: '10', correct_count: '10' });
    expect(
      await query(
        `SELECT id, food_location_id, name, price_minor, is_available, is_active
         FROM menu_items ORDER BY id`,
      ),
    ).toEqual(menusBefore);
    expect(
      await query(
        `SELECT teacher_id, year, month, allocated_minor, carried_forward_minor
         FROM budget_monthly_allocations ORDER BY teacher_id, year, month`,
      ),
    ).toEqual(allocationsBefore);

    await runStaffOrderFixture();
    const afterSecondRun = await Promise.all(
      ['users', 'orders', 'order_items', 'budget_ledger', 'order_status_events', 'audit_logs'].map(
        (table) => count(table),
      ),
    );
    expect(afterSecondRun).toEqual(afterFirstRun);
  });

  it('preserves migration history across a seed', async () => {
    // The seed truncates demo tables but must never touch schema_migrations,
    // because that would break the next migrate run.
    expect(await count('schema_migrations')).toBeGreaterThan(0);
  });
});
