import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectPages } from '../src/paging';

function serve(total: number, pageSize = 100) {
  const rows = Array.from({ length: total }, (_, i) => ({ id: i + 1 }));
  const requested: number[] = [];
  const fetchPage = (page: number) => {
    requested.push(page);
    return Promise.resolve({ items: rows.slice((page - 1) * pageSize, page * pageSize), total });
  };
  return { fetchPage, requested };
}

void test('reads every page of a long list, in order', async () => {
  const { fetchPage, requested } = serve(250);
  const rows = await collectPages(fetchPage);
  assert.equal(rows.length, 250);
  assert.deepEqual([rows[0]?.id, rows.at(-1)?.id], [1, 250]);
  assert.deepEqual(requested, [1, 2, 3]);
});

void test('asks once when everything fits on one page', async () => {
  for (const total of [0, 1, 100]) {
    const { fetchPage, requested } = serve(total);
    assert.equal((await collectPages(fetchPage)).length, total);
    assert.deepEqual(requested, [1]);
  }
});

void test('shows a row once when a new one shifts the pages while they are read', async () => {
  const pages = [
    { items: [{ id: 3 }, { id: 2 }], total: 3 },
    { items: [{ id: 2 }, { id: 1 }], total: 4 },
  ];
  const rows = await collectPages((page) => Promise.resolve(pages[page - 1]));
  assert.deepEqual(
    rows.map((row) => row.id),
    [3, 2, 1],
  );
});

void test('stops when the server returns fewer rows than it announced', async () => {
  const rows = await collectPages((page) =>
    Promise.resolve({ items: page === 1 ? [{ id: 1 }] : [], total: 5 }),
  );
  assert.equal(rows.length, 1);
});

void test('passes a failed request on', async () => {
  await assert.rejects(
    collectPages(() => Promise.reject(new Error('offline'))),
    /offline/,
  );
});
