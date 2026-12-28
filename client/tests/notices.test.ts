import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  budgetNotices,
  deliveryNotices,
  duration,
  minutesUntil,
  teacherNotices,
} from '../src/notices';
import type { BudgetRequest, BudgetSummary, DeliveryDay, Order } from '../src/types';

const taka = (amount: number) => ({ amountMinor: amount * 100, amountFormatted: '' });
const now = Date.parse('2026-12-25T06:00:00Z');

function teacher(balance: number, change: Partial<Parameters<typeof teacherNotices>[0]> = {}) {
  const budget = {
    available: taka(balance),
    hasAllocation: true,
    period: { name: 'December 2026' },
  } as BudgetSummary;
  return teacherNotices({
    budget,
    todaysOrders: [],
    recentOrders: [],
    requests: [],
    clock: '09:00',
    orderBy: '12:30',
    now,
    ...change,
  }).map((notice) => notice.id);
}

void test('a teacher hears about debt and a low balance, never both', () => {
  assert.deepEqual(teacher(500), []);
  assert.deepEqual(teacher(99), ['low']);
  assert.deepEqual(teacher(0), ['low']);
  assert.deepEqual(teacher(-1), ['debt']);
});

void test('the deadline is announced in its last hour, unless something is ordered', () => {
  const order = (status: string) =>
    ({ id: 7, status, foodLocations: [{ id: 1, name: 'Bottola' }] }) as Order;
  assert.deepEqual(teacher(500, { clock: '11:29' }), []);
  assert.deepEqual(teacher(500, { clock: '11:30' }), ['deadline']);
  assert.deepEqual(teacher(500, { clock: '12:30' }), []);
  assert.deepEqual(teacher(500, { clock: '12:00', todaysOrders: [order('CONFIRMED')] }), []);
  assert.deepEqual(teacher(500, { clock: '12:00', todaysOrders: [order('CANCELLED')] }), [
    'deadline',
  ]);
  assert.deepEqual(teacher(500, { todaysOrders: [order('COLLECTED')] }), ['order-7']);
});

void test('a teacher hears when an order was not delivered and the money came back', () => {
  const order = (id: number, at: string, automatic: boolean) =>
    ({ id, total: taka(80), cancellation: { at, reason: null, automatic } }) as Order;
  assert.deepEqual(
    teacher(500, {
      recentOrders: [
        order(1, '2026-12-24T18:00:01Z', true),
        order(2, '2026-12-20T18:00:01Z', true),
        order(3, '2026-12-24T18:00:01Z', false),
        { id: 4, cancellation: null } as Order,
      ],
    }),
    ['undelivered-1'],
  );
});

void test('a decision is news for three days', () => {
  const request = (id: number, decidedAt: string | null) =>
    ({ id, decidedAt, status: 'approved', amount: taka(5) }) as BudgetRequest;
  assert.deepEqual(
    teacher(500, {
      requests: [
        request(1, '2026-12-24T06:00:00Z'),
        request(2, '2026-12-20T06:00:00Z'),
        request(3, null),
      ],
    }),
    ['request-1'],
  );
});

void test('open deliveries are counted, and a day without staff is a problem', () => {
  const day = (id?: number) =>
    ({ staff: id ? { id, fullName: 'S', isActive: true } : null, note: null }) as DeliveryDay;
  const base = { role: 'STAFF' as const, userId: 5, toCollect: 0, toDeliver: 0 };
  assert.deepEqual(deliveryNotices({ ...base, day: day() }), []);
  const open = deliveryNotices({ ...base, day: day(), toCollect: 2, toDeliver: 1 });
  assert.deepEqual(
    open.map((n) => [n.id, n.tone, n.badge]),
    [
      ['nobody', 'danger', undefined],
      ['open', 'warning', 3],
    ],
  );
  assert.deepEqual(
    deliveryNotices({ ...base, day: day(5) }).map((n) => n.id),
    ['duty'],
  );
});

void test('an administrator is told about requests and missing budgets', () => {
  const meta = {
    month: { year: 2026, month: 12, label: 'December 2026', isCurrent: true },
    totals: {} as never,
    withoutAllocation: 1,
    inDebt: 0,
  };
  const notices = budgetNotices(meta, 3);
  assert.deepEqual(
    notices.map((n) => n.title),
    ['3 budget requests to decide', '1 teacher without a budget'],
  );
});

void test('times until a deadline are written the way people say them', () => {
  assert.equal(minutesUntil('11:05', '12:30'), 85);
  assert.equal(duration(85), '1 h 25 min');
  assert.equal(duration(60), '1 h');
  assert.equal(duration(0), '0 min');
});
