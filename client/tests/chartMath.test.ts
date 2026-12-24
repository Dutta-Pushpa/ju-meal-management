import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arcs, biggest, percent, shareOf } from '../src/chartMath';

void test('a share stays between nothing and all of it', () => {
  assert.equal(shareOf(25, 100), 0.25);
  assert.equal(shareOf(150, 100), 1);
  assert.equal(shareOf(0, 0), 0);
  assert.equal(shareOf(-5, 100), 0);
  assert.equal(shareOf(5, 0), 1);
  assert.equal(shareOf(5, -20), 1);
});

void test('a percentage never claims all or nothing when it is not', () => {
  assert.equal(percent(0), '0%');
  assert.equal(percent(0.002), '<1%');
  assert.equal(percent(0.333), '33%');
  assert.equal(percent(0.997), '99%');
  assert.equal(percent(1), '100%');
});

void test('the arcs follow each other and close the circle', () => {
  assert.deepEqual(arcs([1, 1, 2]), [
    { start: 0, length: 0.25 },
    { start: 0.25, length: 0.25 },
    { start: 0.5, length: 0.5 },
  ]);
  assert.deepEqual(arcs([0, 0]), [
    { start: 0, length: 0 },
    { start: 0, length: 0 },
  ]);
});

void test('small parts are added up, and nothing gets lost', () => {
  const parts = [5, 40, 0, 10, 30, 15].map((value) => ({ name: `T${value}`, value }));
  assert.deepEqual(biggest(parts, 3, 'Others'), [
    { name: 'T40', value: 40 },
    { name: 'T30', value: 30 },
    { name: 'T15', value: 15 },
    { name: 'Others', value: 15 },
  ]);
  // One more than asked for is shown by name: "Others" would only hide who it is.
  assert.equal(biggest(parts, 4, 'Others').at(-1)?.name, 'T5');
});
