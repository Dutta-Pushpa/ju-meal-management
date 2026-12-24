import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCheckoutKeys } from '../src/checkout';

function keys() {
  let count = 0;
  return createCheckoutKeys(() => `key-${(count += 1)}`);
}

const order = { orderDate: '2091-01-10', items: [{ menuItemId: 1, quantity: 1 }] };

void test('retrying an unchanged order repeats its key', () => {
  const checkout = keys();
  assert.equal(checkout.keyFor(order), 'key-1');
  assert.equal(checkout.keyFor(structuredClone(order)), 'key-1');
});

void test('changing the order gives it a new key', () => {
  const checkout = keys();
  checkout.keyFor(order);
  assert.equal(checkout.keyFor({ ...order, orderDate: '2091-01-11' }), 'key-2');
});

void test('the same meal can be ordered again once the first order is confirmed', () => {
  const checkout = keys();
  checkout.keyFor(order);
  checkout.confirmed();
  assert.equal(checkout.keyFor(order), 'key-2');
});

void test('generated keys are unique', () => {
  assert.notEqual(createCheckoutKeys().keyFor(order), createCheckoutKeys().keyFor(order));
});
