import { useState } from 'react';
import { api, apiAll, apiWithMeta, queryString, todayInDhaka } from '../api';
import { count, dhakaTime, longDate, money } from '../format';
import { useAction, useLoad, useSettled } from '../hooks';
import { Icon } from '../icons';
import type { Location, Money, StaffOrder } from '../types';
import {
  Alert,
  Button,
  Card,
  Empty,
  Field,
  Input,
  LoadError,
  Loading,
  PageHeader,
  Person,
  PrintSheet,
  Select,
  StatusPill,
  statusName,
  TableWrap,
} from '../ui';
import { OrderItems, rowClass, useOrderActions } from './orderActions';

/** Every order the teachers have placed: find them, work on them, print them. */

const PAGE_SIZE = 25;

export function OrdersPage({ token }: { token: string }) {
  const [filters, setFilters] = useState({
    from: todayInDhaka(),
    to: todayInDhaka(),
    locationId: '',
    itemStatus: '',
    status: '',
    search: '',
  });
  const [page, setPage] = useState(1);
  const [printing, setPrinting] = useState<StaffOrder[]>();
  const printAction = useAction();
  // Typing a name should not send a request for every letter.
  const search = useSettled(filters.search.trim());
  const query = `/staff/orders${queryString({ ...filters, search })}`;
  const validDates = Boolean(filters.from && filters.to && filters.from <= filters.to);

  const locations = useLoad(() => api<Location[]>('/locations/manage/all', { token }), [token]);
  const { data, error, loading, reload } = useLoad(
    async () =>
      validDates
        ? apiWithMeta<StaffOrder[], { total: number; totalAmount: Money }>(
            `${query}&page=${page}&pageSize=${PAGE_SIZE}`,
            { token },
          )
        : undefined,
    [token, query, page, validDates],
  );
  const actions = useOrderActions(token, reload);

  function filter(change: Partial<typeof filters>) {
    setFilters({ ...filters, ...change });
    setPage(1);
  }

  async function print() {
    await printAction.run(async () => {
      setPrinting(await apiAll<StaffOrder>(query, 'pageSize', { token }));
      return '';
    });
  }

  const pages = Math.max(1, Math.ceil((data?.meta.total ?? 0) / PAGE_SIZE));
  const place = locations.data?.find((entry) => String(entry.id) === filters.locationId);
  const oneDay = filters.from === filters.to;
  const period = oneDay
    ? longDate(filters.from || todayInDhaka())
    : validDates
      ? `${longDate(filters.from)} – ${longDate(filters.to)}`
      : '';

  return (
    <>
      <PageHeader
        title="Orders"
        description="Every order placed by the teachers. Update it after delivery, or correct the price of a dish."
        action={
          <Button
            variant="secondary"
            disabled={!data?.meta.total || printAction.busy}
            onClick={() => void print()}
          >
            <Icon name="print" /> {printAction.busy ? 'Preparing…' : 'Print list'}
          </Button>
        }
      />
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {locations.error && (
        <LoadError error={locations.error} onRetry={() => void locations.reload()} />
      )}
      {printAction.error && <Alert>{printAction.error}</Alert>}
      {actions.messages}
      <Card>
        <div className="filter-grid orders-filter-grid">
          <Field label="From">
            <Input
              type="date"
              value={filters.from}
              max={filters.to}
              onChange={(e) => filter({ from: e.target.value })}
            />
          </Field>
          <Field label="To">
            <Input
              type="date"
              value={filters.to}
              min={filters.from}
              onChange={(e) => filter({ to: e.target.value })}
            />
          </Field>
          <Field label="Food location">
            <Select
              value={filters.locationId}
              onChange={(e) => filter({ locationId: e.target.value })}
            >
              <option value="">All locations</option>
              {locations.data?.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Teacher">
            <Input
              type="search"
              placeholder="Name…"
              maxLength={100}
              value={filters.search}
              onChange={(e) => filter({ search: e.target.value })}
            />
          </Field>
          <Field label="Dish progress">
            <Select
              value={filters.itemStatus}
              onChange={(e) => filter({ itemStatus: e.target.value })}
            >
              <option value="">Any dish status</option>
              <option value="PENDING">Waiting to collect</option>
              <option value="COLLECTED">Collected</option>
              <option value="DELIVERED">Delivered</option>
            </Select>
          </Field>
        </div>
      </Card>
      <div className="tabs orders-status-strip" role="group" aria-label="Status">
        {[
          { value: '', label: 'All but cancelled' },
          { value: 'CONFIRMED', label: 'To collect' },
          { value: 'COLLECTED', label: 'To deliver' },
          { value: 'DELIVERED', label: 'Delivered' },
          { value: 'CANCELLED', label: 'Cancelled' },
        ].map((option) => (
          <button
            key={option.value || 'all'}
            type="button"
            aria-pressed={filters.status === option.value}
            onClick={() => filter({ status: option.value })}
          >
            {option.label}
          </button>
        ))}
      </div>
      {!validDates ? (
        <Empty
          title="Choose a first and a last day"
          detail="The first day must not be after the last."
        />
      ) : !data ? (
        loading ? (
          <Loading />
        ) : null
      ) : (
        <Card>
          <div className="toolbar">
            <div>
              <h2>{period}</h2>
              <p>
                {count(data.meta.total, 'order')}, {money(data.meta.totalAmount.amountMinor)}{' '}
                {place ? `for the dishes from ${place.name}` : 'in total'}
              </p>
            </div>
          </div>
          {data.data.length === 0 ? (
            <Empty
              icon="search"
              title="No orders found"
              detail="Try other days, or clear the filters."
            />
          ) : (
            <TableWrap stack="wide">
              <thead>
                <tr>
                  <th>Teacher</th>
                  <th>Dishes</th>
                  <th>Location</th>
                  <th>{oneDay ? 'Ordered' : 'Day'}</th>
                  <th>Status</th>
                  <th className="align-right">Cost</th>
                  <th>
                    <span className="sr-only">Next step</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((order) => (
                  <tr key={order.id} className={rowClass(order.status)}>
                    <td>
                      <Person name={order.teacher.fullName} detail={`Order #${order.id}`} />
                    </td>
                    <td className="cell-text">
                      <OrderItems
                        order={order}
                        canCollect={order.orderDate <= todayInDhaka()}
                        collecting={actions.busy}
                        onCollectItem={(itemId) => actions.collectItem(order, itemId)}
                      />
                    </td>
                    <td data-label="Location">
                      {order.foodLocations.map((place) => place.name).join(', ')}
                    </td>
                    <td className="cell-date" data-label={oneDay ? 'Ordered' : 'Day'}>
                      {oneDay ? (
                        // The day is in the heading; "25 Dec, 11:40" is only 11:40 here.
                        dhakaTime(order.confirmedAt).split(', ').at(-1)
                      ) : (
                        <span>
                          {longDate(order.orderDate)}
                          <small className="table-subtitle">
                            ordered {dhakaTime(order.confirmedAt)}
                          </small>
                        </span>
                      )}
                    </td>
                    <td>
                      <StatusPill status={order.status} />
                      {order.cancellation && (
                        <small className="table-subtitle">
                          {order.cancellation.automatic
                            ? 'Not delivered, money returned'
                            : order.cancellation.reason}
                        </small>
                      )}
                      {order.deliveredAt && (
                        <small className="table-subtitle">
                          {dhakaTime(order.deliveredAt)}
                          {order.deliveredBy && ` by ${order.deliveredBy}`}
                        </small>
                      )}
                    </td>
                    <td className="align-right cell-strong" data-label="Cost">
                      <span>
                        {money(order.total.amountMinor)}
                        {order.total.amountMinor !== order.orderedTotal.amountMinor && (
                          <small className="table-subtitle">
                            was {money(order.orderedTotal.amountMinor)}
                          </small>
                        )}
                      </span>
                    </td>
                    <td>
                      <div className="button-row table-actions">{actions.buttons(order)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
          {pages > 1 && (
            <div className="pager">
              <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                <Icon name="arrowLeft" /> Previous
              </Button>
              <span>
                Page {page} of {pages}
              </span>
              <Button
                variant="secondary"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                Next <Icon name="arrowRight" />
              </Button>
            </div>
          )}
        </Card>
      )}
      {actions.dialog}
      {printing && (
        <PrintSheet title="Orders" subtitle={period} onDone={() => setPrinting(undefined)}>
          <OrdersByTeacher orders={printing} />
        </PrintSheet>
      )}
    </>
  );
}

/** The printed list: for each teacher every order in full, with a total. */
function OrdersByTeacher({ orders }: { orders: StaffOrder[] }) {
  const teachers = new Map<number, StaffOrder[]>();
  for (const order of orders) {
    const list = teachers.get(order.teacher.id);
    if (list) list.push(order);
    else teachers.set(order.teacher.id, [order]);
  }
  const sum = (list: StaffOrder[]) =>
    money(list.reduce((total, order) => total + order.total.amountMinor, 0));

  return (
    <>
      {[...teachers.values()]
        .sort((a, b) => a[0].teacher.fullName.localeCompare(b[0].teacher.fullName))
        .map((list) => (
          <section key={list[0].teacher.id}>
            <h2>{list[0].teacher.fullName}</h2>
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Day</th>
                  <th>Location</th>
                  <th>Dishes</th>
                  <th>Status</th>
                  <th className="align-right">Cost</th>
                </tr>
              </thead>
              <tbody>
                {[...list]
                  .sort((a, b) => a.orderDate.localeCompare(b.orderDate) || a.id - b.id)
                  .map((order) => (
                    <tr key={order.id}>
                      <td>#{order.id}</td>
                      <td>{longDate(order.orderDate)}</td>
                      <td>{order.foodLocations.map((place) => place.name).join(', ')}</td>
                      <td>
                        {order.items.map((item, index) => (
                          <div key={index}>
                            {item.name} × {item.quantity} at {money(item.unitPrice.amountMinor)}
                            {order.foodLocations.length > 1 && `, ${item.foodLocation.name}`}
                            {item.cost.amountMinor !== item.lineTotal.amountMinor &&
                              `, cost ${money(item.cost.amountMinor)}`}
                            {item.notes && ` (${item.notes})`}
                          </div>
                        ))}
                        {order.alternativeItemName && (
                          <div>
                            {order.status === 'DELIVERED' ? 'Served instead' : 'If unavailable'}:{' '}
                            {order.alternativeItemName}
                          </div>
                        )}
                      </td>
                      <td>{statusName(order.status)}</td>
                      <td className="align-right">{money(order.total.amountMinor)}</td>
                    </tr>
                  ))}
              </tbody>
              <tfoot>
                <tr>
                  <th colSpan={5}>{count(list.length, 'order')}</th>
                  <th className="align-right">{sum(list)}</th>
                </tr>
              </tfoot>
            </table>
          </section>
        ))}
      <p className="print-total">
        {count(teachers.size, 'teacher')}, {count(orders.length, 'order')}, total {sum(orders)}
      </p>
    </>
  );
}
