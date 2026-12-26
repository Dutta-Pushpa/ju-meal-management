import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cartTotal,
  dishCount,
  orderRequest,
  parseCart,
  partProblem,
  quantityOf,
  refreshPart,
  removePart,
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
  let cart = setQuantity([], prantik, pizza, 1);
  cart = setQuantity(cart, prantik, coffee, 2);
  return setQuantity(cart, gerua, rice, 2);
}

void test('dishes from several locations stay in one cart', () => {
  const cart = filled();
  assert.deepEqual(
    cart.map((part) => part.locationName),
    ['Prantik', 'Gerua'],
  );
  assert.equal(cartTotal(cart), 18_000 + 10_000 + 2_000);
  assert.equal(dishCount(cart), 5);
  assert.equal(quantityOf(cart, prantik.id, coffee.menuItemId), 2);
});

void test('every location becomes an order of its own', () => {
  const requests = filled().map((part) => orderRequest(part, '2091-01-10'));
  assert.deepEqual(
    requests.map((r) => [r.foodLocationId, r.items.map((item) => item.menuItemId)]),
    [
      [12, [1, 2]],
      [11, [3]],
    ],
  );
  assert.notEqual(requests[0].idempotencyKey, requests[1].idempotencyKey);
});

void test('taking out the last dish of a location removes the location', () => {
  const cart = setQuantity(filled(), gerua, rice, 0);
  assert.deepEqual(
    cart.map((part) => part.locationId),
    [12],
  );
  assert.equal(removePart(cart, 12).length, 0);
});

void test('a quantity stays between nothing and one hundred', () => {
  assert.equal(quantityOf(setQuantity([], gerua, rice, 500), 11, 3), 100);
  assert.equal(setQuantity([], gerua, rice, -1).length, 0);
});

void test('sending an unchanged order again repeats its key', () => {
  const cart = filled();
  const reloaded = parseCart(JSON.stringify(cart));
  const key = (c: Cart, index: number) => orderRequest(c[index], '2091-01-10').idempotencyKey;
  assert.equal(key(reloaded, 0), key(cart, 0));

  // Only the part that was changed is a new order.
  const changed = setNote(cart, 12, 1, 'less spicy');
  assert.notEqual(key(changed, 0), key(cart, 0));
  assert.equal(key(changed, 1), key(cart, 1));
});

void test('the same cart on another day is another order', () => {
  const [part] = filled();
  assert.notEqual(
    orderRequest(part, '2091-01-10').idempotencyKey,
    orderRequest(part, '2091-01-11').idempotencyKey,
  );
});

void test('another dish needs a price, and belongs to one location', () => {
  const named = setAlternative(filled(), 12, { alternativeName: 'Pasta' });
  assert.match(partProblem(named[0]) ?? '', /Prantik/);
  const priced = setAlternative(named, 12, { alternativePrice: '90' });
  assert.equal(partProblem(priced[0]), undefined);
  const first = orderRequest(priced[0], '2091-01-10');
  assert.ok('alternativeItemName' in first && first.alternativeUnitPriceMinor === 9_000);
  assert.ok(!('alternativeItemName' in orderRequest(priced[1], '2091-01-10')));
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
  for (const stored of [null, '', '{', '{}', '[1]', '[null]', '[{"locationId":1}]']) {
    assert.deepEqual(parseCart(stored), []);
  }
});
