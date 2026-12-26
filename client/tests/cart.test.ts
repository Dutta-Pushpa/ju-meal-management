import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cartProblem,
  cartTotal,
  checkBalance,
  dishCount,
  emptyCart,
  orderRequest,
  parseCart,
  quantityOf,
  refreshPart,
  setAlternative,
  setNote,
  setQuantity,
  type Cart,
} from '../src/cart';
import type { MenuItem } from '../src/types';

const prantik = { id: 12, name: 'Prantik' };
const gerua = { id: 11, name: 'Gerua' };
const pizza = { menuItemId: 1, name: 'Pizza', priceMinor: 18_000 };
const coffee = { menuItemId: 2, name: 'Cold coffee', priceMinor: 5_000 };
const rice = { menuItemId: 3, name: 'Rice', priceMinor: 1_000 };

const menuItem = (id: number, name: string, amountMinor: number): MenuItem => ({
  id,
  foodLocationId: 12,
  name,
  description: null,
  category: null,
  price: { amountMinor, amountFormatted: '' },
  isAvailable: true,
});

function filled(): Cart {
  let cart = setQuantity(emptyCart(), prantik, pizza, 1);
  cart = setQuantity(cart, prantik, coffee, 2);
  return setQuantity(cart, gerua, rice, 2);
}

void test('dishes from several locations stay in one cart', () => {
  const cart = filled();
  assert.deepEqual(
    cart.parts.map((part) => part.locationName),
    ['Prantik', 'Gerua'],
  );
  assert.equal(cartTotal(cart), 18_000 + 10_000 + 2_000);
  assert.equal(dishCount(cart.parts), 5);
  assert.equal(quantityOf(cart, prantik.id, coffee.menuItemId), 2);
});

void test('the whole cart becomes one order, whatever the locations', () => {
  const request = orderRequest(filled(), '2091-01-10');
  assert.deepEqual(
    request.items.map((item) => [item.menuItemId, item.quantity]),
    [
      [1, 1],
      [2, 2],
      [3, 2],
    ],
  );
});

void test('an order may exceed the balance as far as the server allows', () => {
  assert.deepEqual(checkBalance(300, 500, null), {
    afterMinor: 200,
    allowed: true,
    overdraft: false,
  });
  assert.deepEqual(checkBalance(700, 500, null), {
    afterMinor: -200,
    allowed: true,
    overdraft: true,
  });
  assert.equal(checkBalance(700, 500, 600).allowed, false);
  assert.equal(checkBalance(1, -200, 0).allowed, false);
  assert.equal(checkBalance(700, 500, 600).overdraft, false);
});

void test('taking out the last dish of a location removes the location', () => {
  const cart = setQuantity(filled(), gerua, rice, 0);
  assert.deepEqual(
    cart.parts.map((part) => part.locationId),
    [12],
  );
  const empty = setQuantity(setQuantity(cart, prantik, pizza, 0), prantik, coffee, 0);
  assert.equal(empty.parts.length, 0);
});

void test('a quantity stays between nothing and one hundred', () => {
  assert.equal(quantityOf(setQuantity(emptyCart(), gerua, rice, 500), 11, 3), 100);
  assert.equal(setQuantity(emptyCart(), gerua, rice, -1).parts.length, 0);
});

void test('sending an unchanged order again repeats its key', () => {
  const cart = filled();
  const reloaded = parseCart(JSON.stringify(cart));
  const key = (c: Cart) => orderRequest(c, '2091-01-10').idempotencyKey;
  assert.equal(key(reloaded), key(cart));
  assert.notEqual(key(setNote(cart, 12, 1, 'less spicy')), key(cart));
  assert.notEqual(key(setAlternative(cart, { alternativeName: 'Pasta' })), key(cart));
  // The same dishes chosen again are a new order.
  assert.notEqual(key(filled()), key(cart));
});

void test('the same cart on another day is another order', () => {
  const cart = filled();
  assert.notEqual(
    orderRequest(cart, '2091-01-10').idempotencyKey,
    orderRequest(cart, '2091-01-11').idempotencyKey,
  );
});

void test('another dish needs a price', () => {
  const named = setAlternative(filled(), { alternativeName: 'Pasta' });
  assert.match(cartProblem(named) ?? '', /price/);
  assert.ok(!('alternativeItemName' in orderRequest(named, '2091-01-10')));
  const priced = setAlternative(named, { alternativePrice: '90' });
  assert.equal(cartProblem(priced), undefined);
  const request = orderRequest(priced, '2091-01-10');
  assert.ok('alternativeItemName' in request && request.alternativeUnitPriceMinor === 9_000);
});

void test('a cart filled earlier follows the menu as it is now', () => {
  const { cart, changes } = refreshPart(filled(), 12, [menuItem(1, 'Pizza', 20_000)]);
  assert.equal(changes.length, 2);
  assert.equal(quantityOf(cart, 12, 2), 0);
  assert.equal(cartTotal(cart), 20_000 + 2_000);

  const same = refreshPart(cart, 12, [menuItem(1, 'Pizza', 20_000)]);
  assert.equal(same.cart, cart);
  assert.deepEqual(same.changes, []);
});

void test('something else in the storage counts as an empty cart', () => {
  for (const stored of [
    null,
    '',
    '{',
    '{}',
    '[1]',
    '[null]',
    '[{"locationId":1}]',
    '{"key":"a","parts":[{}]}',
  ]) {
    assert.deepEqual(parseCart(stored).parts, []);
  }
});
