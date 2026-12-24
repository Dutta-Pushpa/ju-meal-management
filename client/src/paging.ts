/** One page of a list, with the total number of rows the server holds. */
export interface Page<T> {
  items: T[];
  total: number;
}

/**
 * Read every page of a list.
 *
 * The API returns at most 100 rows a page, so a single request silently drops
 * the rest of a busy day or month. Rows are keyed by id because one added while
 * the pages are being read shifts the others and would show one of them twice.
 */
export async function collectPages<T extends { id: number }>(
  fetchPage: (page: number) => Promise<Page<T>>,
): Promise<T[]> {
  const rows = new Map<number, T>();
  let received = 0;

  for (let page = 1; ; page += 1) {
    const { items, total } = await fetchPage(page);
    for (const item of items) rows.set(item.id, item);
    received += items.length;
    if (items.length === 0 || received >= total) return [...rows.values()];
  }
}
