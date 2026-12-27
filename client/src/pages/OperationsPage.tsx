import { useState } from 'react';
import { api, todayInDhaka } from '../api';
import { shareOf } from '../chartMath';
import { Donut, Ring } from '../charts';
import { count, longDate, money } from '../format';
import { useLoad } from '../hooks';
import { Icon } from '../icons';
import { loadOverdue } from '../NoticeBell';
import type { GroupedOrders, LocationOrders, OrderStatus, Routine, User } from '../types';
import {
  Alert,
  Avatar,
  Button,
  Card,
  Empty,
  Input,
  LoadError,
  Loading,
  PageHeader,
  Person,
  PrintSheet,
  StaffName,
  StatusPill,
  TableWrap,
} from '../ui';
import { OrderItems, rowClass, useOrderActions } from './orderActions';

/** One day's work: who delivers, what to collect where, and who gets it. */

/** Work still to do comes first. */
const STATUS_ORDER: OrderStatus[] = ['CONFIRMED', 'COLLECTED', 'DELIVERED', 'CANCELLED'];

export function OperationsPage({ token, user }: { token: string; user: User }) {
  const today = todayInDhaka();
  const [date, setDate] = useState(today);
  const [printing, setPrinting] = useState<LocationOrders>();
  const { data, error, loading, reload } = useLoad(async () => {
    if (!date) return undefined;
    const [orders, routine] = await Promise.all([
      api<GroupedOrders>(`/staff/orders/grouped?date=${date}`, { token }),
      api<Routine>(`/delivery/routine?from=${date}&to=${date}`, { token }),
    ]);
    return { orders, day: routine.days[0] };
  }, [token, date]);
  const actions = useOrderActions(token, reload);

  function collectAll(group: LocationOrders) {
    void actions.change(async () => {
      const { collected, skipped } = await api<{ collected: number; skipped: number }>(
        '/staff/orders/collect',
        { token, method: 'POST', body: { date, locationId: group.location.id } },
      );
      return `${group.location.name}: ${count(collected, 'order')} collected.${
        skipped ? ` ${skipped} had changed meanwhile.` : ''
      }`;
    });
  }

  const { toCollect, toDeliver, delivered } = data?.orders.progress ?? {
    toCollect: 0,
    toDeliver: 0,
    delivered: 0,
  };
  const uniqueOrders = [
    ...new Map(
      (data?.orders.locations.flatMap((group) => group.orders) ?? []).map((order) => [
        order.id,
        order,
      ]),
    ).values(),
  ];
  const pendingItems = uniqueOrders.reduce(
    (sum, order) =>
      sum +
      order.items.reduce(
        (items, item) => items + (item.status === 'PENDING' ? item.quantity : 0),
        0,
      ),
    0,
  );
  const collectedItems = uniqueOrders.reduce(
    (sum, order) =>
      sum +
      order.items.reduce(
        (items, item) => items + (item.status !== 'PENDING' ? item.quantity : 0),
        0,
      ),
    0,
  );

  return (
    <>
      <PageHeader
        title={date === today ? 'Today’s deliveries' : date ? longDate(date) : 'Choose a day'}
        description="Collect the meals at each location, then mark each one when it is delivered."
        action={
          <div className="button-row">
            {date !== today && (
              <Button variant="secondary" onClick={() => setDate(today)}>
                Back to today
              </Button>
            )}
            <Input
              type="date"
              aria-label="Day"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
            <Button variant="secondary" onClick={() => void reload()}>
              <Icon name="refresh" /> Refresh
            </Button>
          </div>
        }
      />
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {actions.messages}
      <Overdue token={token} today={today} onOpen={setDate} />
      {!data ? (
        loading && <Loading />
      ) : (
        <>
          <div className="content-grid">
            <Card>
              <div className="card-heading">
                <h2>Progress</h2>
              </div>
              {data.orders.orderCount === 0 ? (
                <Empty icon="meal" title="No orders for this day" />
              ) : (
                <Donut
                  total={`${delivered} of ${data.orders.orderCount}`}
                  caption="delivered"
                  parts={[
                    {
                      name: 'To collect',
                      value: toCollect,
                      text: String(toCollect),
                      color: 'var(--warning-mark)',
                    },
                    {
                      name: 'To deliver',
                      value: toDeliver,
                      text: String(toDeliver),
                      color: 'var(--info-mark)',
                    },
                    {
                      name: 'Delivered',
                      value: delivered,
                      text: String(delivered),
                      color: 'var(--good-mark)',
                    },
                  ]}
                />
              )}
              <dl className="sum-list sum-list-spaced">
                <dt>Total orders</dt>
                <dd>{data.orders.orderCount}</dd>
                <dt>Pending collection items</dt>
                <dd>{pendingItems}</dd>
                <dt>Collected items</dt>
                <dd>{collectedItems}</dd>
                <dt>Completed deliveries</dt>
                <dd>{delivered}</dd>
                <dt>Outstanding deliveries</dt>
                <dd>{toDeliver}</dd>
              </dl>
            </Card>
            <Card>
              <div className="card-heading">
                <h2>Who delivers</h2>
                <a className="button button-ghost" href="#routine">
                  {user.role === 'ADMIN' ? 'Change the routine' : 'See the routine'}
                </a>
              </div>
              <div className="duty">
                <Avatar
                  name={data.day.staff?.fullName ?? '?'}
                  highlight={data.day.staff?.id === user.id}
                />
                <div>
                  <StaffName staff={data.day.staff} markGap />
                  {data.day.staff?.id === user.id && ' (you)'}
                  <small>
                    {data.day.note ||
                      (data.day.staff
                        ? longDate(date)
                        : user.role === 'ADMIN'
                          ? 'Choose somebody in the routine'
                          : 'An administrator sets the routine')}
                  </small>
                </div>
              </div>
              {user.role === 'ADMIN' && (
                <dl className="sum-list sum-list-spaced">
                  <dt>Cost of the day</dt>
                  <dd>
                    <strong>{money(data.orders.dailyTotal.amountMinor)}</strong>
                  </dd>
                  <dt>Food locations</dt>
                  <dd>{data.orders.locations.length}</dd>
                </dl>
              )}
            </Card>
          </div>
          {data.orders.locations.map((group) => (
            <Card key={group.location.id}>
              <div className="toolbar">
                <div className="place-heading">
                  <Ring
                    size={52}
                    tone={group.progress.delivered === group.orders.length ? 'good' : 'primary'}
                    share={shareOf(group.progress.delivered, group.orders.length)}
                    label={`${group.progress.delivered} of ${group.orders.length} delivered`}
                  >
                    <b>
                      {group.progress.delivered}/{group.orders.length}
                    </b>
                  </Ring>
                  <div>
                    <h2>{group.location.name}</h2>
                    <p>
                      {count(group.orders.length, 'order')} for{' '}
                      {count(group.teacherCount, 'teacher')}, {money(group.total.amountMinor)}
                    </p>
                  </div>
                </div>
                <div className="button-row">
                  <Button variant="secondary" onClick={() => setPrinting(group)}>
                    <Icon name="print" /> Collection list
                  </Button>
                  {group.progress.toCollect > 0 && date <= today && (
                    <Button disabled={actions.busy} onClick={() => collectAll(group)}>
                      <Icon name="check" /> All {group.progress.toCollect} collected
                    </Button>
                  )}
                </div>
              </div>
              <ul className="dishes" aria-label="Dishes to buy">
                {group.itemSummary.map((dish) => (
                  <li key={dish.name} className={dish.toCollect ? 'dish-open' : undefined}>
                    <b>{dish.quantity}</b>
                    <span>
                      {dish.name}
                      {dish.toCollect > 0 &&
                        dish.toCollect < dish.quantity &&
                        ` (${dish.toCollect} to collect)`}
                    </span>
                  </li>
                ))}
              </ul>
              <TableWrap stack="wide">
                <thead>
                  <tr>
                    <th>Teacher</th>
                    <th>Dishes</th>
                    <th>Status</th>
                    <th className="align-right">Cost</th>
                    <th>
                      <span className="sr-only">Next step</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {[...group.orders]
                    .sort((a, b) => STATUS_ORDER.indexOf(a.stage) - STATUS_ORDER.indexOf(b.stage))
                    .map((order) => (
                      <tr key={order.id} className={rowClass(order.stage)}>
                        <td>
                          <Person name={order.teacher.fullName} detail={`Order #${order.id}`} />
                        </td>
                        <td className="cell-text">
                          <OrderItems
                            order={order}
                            locationId={group.location.id}
                            canCollect={date <= today}
                            collecting={actions.busy}
                            onCollectItem={(itemId) => actions.collectItem(order, itemId)}
                          />
                        </td>
                        <td>
                          <StatusPill status={order.stage} />
                        </td>
                        <td className="align-right cell-strong" data-label="Cost">
                          {money(order.costHere.amountMinor)}
                        </td>
                        <td>
                          <div className="button-row table-actions">
                            {actions.buttons(order, {
                              place: group.location,
                              stage: order.stage,
                            })}
                          </div>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </TableWrap>
            </Card>
          ))}
        </>
      )}
      {actions.dialog}
      {printing && (
        <PrintSheet
          title={`Collection list: ${printing.location.name}`}
          subtitle={longDate(date)}
          onDone={() => setPrinting(undefined)}
        >
          <CollectionList group={printing} />
        </PrintSheet>
      )}
    </>
  );
}

/** Orders from the past weeks that nobody marked as delivered. */
function Overdue({
  token,
  today,
  onOpen,
}: {
  token: string;
  today: string;
  onOpen: (date: string) => void;
}) {
  const { data } = useLoad(() => loadOverdue(token, today), [token, today]);
  if (!data?.latest) return null;
  const latest = data.latest;
  return (
    <Alert
      tone="warning"
      action={
        <Button variant="secondary" onClick={() => onOpen(latest)}>
          Open {longDate(latest)}
        </Button>
      }
    >
      <strong>{count(data.total, 'order')}</strong> from the last 30 days not marked as delivered
      yet.
    </Alert>
  );
}

function CollectionList({ group }: { group: LocationOrders }) {
  return (
    <>
      <section>
        <h2>To buy</h2>
        <table>
          <tbody>
            {group.itemSummary.map((dish) => (
              <tr key={dish.name}>
                <td>{dish.name}</td>
                <td className="align-right">{dish.quantity}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <h2>For whom</h2>
        <table>
          <thead>
            <tr>
              <th>Teacher</th>
              <th>Dishes</th>
              <th className="align-right">Cost</th>
              <th>Real cost</th>
              <th>Delivered</th>
            </tr>
          </thead>
          <tbody>
            {group.orders.map((order) => (
              <tr key={order.id}>
                <td>
                  {order.teacher.fullName} (#{order.id})
                </td>
                <td>
                  <OrderItems order={order} locationId={group.location.id} />
                </td>
                <td className="align-right">{money(order.costHere.amountMinor)}</td>
                <td>________</td>
                <td>☐</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={2}>{count(group.orders.length, 'order')}</th>
              <th className="align-right">{money(group.total.amountMinor)}</th>
              <th colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </section>
    </>
  );
}
