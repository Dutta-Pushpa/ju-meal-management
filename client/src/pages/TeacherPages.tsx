import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, apiAll, asMessage, currentDhakaMonth, dhakaClock, todayInDhaka } from '../api';
import { BudgetRing } from '../BudgetRing';
import { count, dhakaTime, longDate, money, takaToMinor } from '../format';
import { useLoad } from '../hooks';
import { Icon } from '../icons';
import { duration, LOW_BALANCE_MINOR, minutesUntil } from '../notices';
import { createCheckoutKeys } from '../checkout';
import { ENTRY_NAMES } from './admin/BudgetPage';
import type {
  BudgetRequest,
  BudgetSummary,
  LedgerEntry,
  Location,
  MenuItem,
  Order,
  Routine,
  User,
} from '../types';
import {
  Alert,
  Avatar,
  Button,
  Card,
  Empty,
  Field,
  Figures,
  Input,
  Loading,
  Modal,
  PageHeader,
  SearchInput,
  Select,
  StaffName,
  StatusPill,
  TableWrap,
  Tabs,
  Textarea,
} from '../ui';

/** Split 'YYYY-MM' (from a month input) into numeric year and month. */
function splitMonth(monthValue: string): { year: number; month: number } {
  const [year, month] = monthValue.split('-').map(Number);
  return { year: year ?? new Date().getFullYear(), month: month ?? new Date().getMonth() + 1 };
}

interface Deadlines {
  orderBy: string;
  cancelBy: string;
}

export function TeacherOverview({
  token,
  user,
  onNavigate,
}: {
  token: string;
  user: User;
  onNavigate: (view: 'meals' | 'my-orders' | 'budget') => void;
}) {
  const [budget, setBudget] = useState<BudgetSummary | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const today = todayInDhaka();
  const duty = useLoad(
    () => api<Routine>(`/delivery/routine?from=${today}&to=${today}`, { token }),
    [token, today],
  );

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError('');
      try {
        // The monthly summary defaults to the current Dhaka month on the API.
        const [orderData, budgetData] = await Promise.all([
          api<Order[]>('/orders/mine?pageSize=5', { token }),
          api<BudgetSummary>('/teacher/budget', { token }),
        ]);
        if (!cancelled) {
          setOrders(orderData);
          setBudget(budgetData);
        }
      } catch (e) {
        if (!cancelled) setError(asMessage(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const deadlines = useLoad(() => api<Deadlines>('/orders/deadlines', { token }), [token]);
  const minutesLeft = deadlines.data ? minutesUntil(dhakaClock(), deadlines.data.orderBy) : 0;
  const todaysOrders = orders.filter(
    (order) => order.orderDate === today && order.status !== 'CANCELLED',
  );
  const staff = duty.data?.days[0].staff;

  return (
    <>
      <PageHeader title={`Good ${getGreeting()}, ${user.fullName}`} />
      {error && <Alert>{error}</Alert>}
      {!loading && budget && <BalanceWarning budget={budget} />}
      {loading ? (
        <Loading />
      ) : (
        <>
          <div className="content-grid grid-wide-left">
            <Card>
              <div className="card-heading">
                <h2>{budget ? budget.period.name : 'My budget'}</h2>
                <Button variant="ghost" onClick={() => onNavigate('budget')}>
                  All entries <Icon name="arrowRight" />
                </Button>
              </div>
              {budget ? (
                <BudgetFigures budget={budget} />
              ) : (
                <Empty icon="wallet" title="No monthly budget yet" />
              )}
            </Card>
            <Card className="card-first">
              <div className="card-heading">
                <h2>Today</h2>
              </div>
              <div className="today">
                {todaysOrders.length > 0 ? (
                  <ul className="plain-list">
                    {todaysOrders.map((order) => (
                      <li key={order.id}>
                        <span>
                          <strong>{order.foodLocation.name}</strong>
                          <small className="table-subtitle">
                            {order.items
                              .map((item) => `${item.name} × ${item.quantity}`)
                              .join(', ')}
                          </small>
                        </span>
                        <StatusPill status={order.status} forTeacher />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>You have not ordered anything for today.</p>
                )}
                {deadlines.data && (
                  <p
                    className={
                      minutesLeft > 0 && minutesLeft <= 60 ? 'time-left soon' : 'time-left'
                    }
                  >
                    <Icon name="clock" size={20} />
                    {minutesLeft > 0
                      ? `Order before ${deadlines.data.orderBy}, ${duration(minutesLeft)} left`
                      : `Ordering closed at ${deadlines.data.orderBy}`}
                  </p>
                )}
                {minutesLeft > 0 && (
                  <Button block onClick={() => onNavigate('meals')}>
                    <Icon name="meal" />{' '}
                    {todaysOrders.length ? 'Order something else' : 'Order a meal'}
                  </Button>
                )}
                {duty.data && (
                  <div className="duty">
                    <Avatar name={staff?.fullName ?? '?'} />
                    <div>
                      <small>Delivers today</small>
                      <StaffName staff={staff ?? null} />
                    </div>
                  </div>
                )}
              </div>
            </Card>
          </div>
          <Card>
            <div className="card-heading">
              <h2>Latest orders</h2>
              <Button variant="ghost" onClick={() => onNavigate('my-orders')}>
                All orders <Icon name="arrowRight" />
              </Button>
            </div>
            {orders.length ? (
              <OrderTable orders={orders} />
            ) : (
              <Empty icon="meal" title="No orders yet" detail="Your orders will appear here." />
            )}
          </Card>
        </>
      )}
    </>
  );
}

function BalanceWarning({ budget }: { budget: BudgetSummary }) {
  const balance = budget.available.amountMinor;
  if (balance >= LOW_BALANCE_MINOR) return null;
  return balance < 0 ? (
    <Alert>
      <strong>You owe {money(-balance)}.</strong> Pay in cash to clear it, or it is taken off next
      month’s budget.
    </Alert>
  ) : (
    <Alert tone="warning">
      <strong>
        Only {money(balance)} left for {budget.period.name}.
      </strong>{' '}
      You can pay in more cash to the administrator.
    </Alert>
  );
}

/** The balance with what it is made of. */
function BudgetFigures({ budget }: { budget: BudgetSummary }) {
  const balance = budget.available.amountMinor;
  return (
    <div className="summary">
      <BudgetRing
        size={148}
        fundsMinor={budget.available.amountMinor + spentMinor(budget)}
        spentMinor={spentMinor(budget)}
      />
      <Figures
        items={[
          {
            label: 'Balance',
            value: money(balance),
            detail: budget.debtAllowance.amountMinor
              ? `You may owe up to ${money(budget.debtAllowance.amountMinor)}`
              : 'left to spend',
            tone: balance < 0 ? 'danger' : balance < LOW_BALANCE_MINOR ? 'warning' : undefined,
          },
          {
            label: 'Spent',
            value: money(spentMinor(budget)),
            detail: 'on meals, less refunds',
          },
          {
            label: 'Added this month',
            value: money(budget.allocated.amountMinor + budget.cashAdded.amountMinor),
            detail: `${money(budget.allocated.amountMinor)} allocated, ${money(budget.cashAdded.amountMinor)} cash`,
          },
          ...(budget.adjusted.amountMinor
            ? [
                {
                  label: 'Corrections',
                  value: money(budget.adjusted.amountMinor),
                  detail: 'made by an administrator',
                },
              ]
            : []),
          {
            label: 'From last month',
            value: money(budget.carryForward.amountMinor),
            detail: 'left over, or taken off if you owed',
          },
        ]}
      />
    </div>
  );
}

function OrderTable({ orders, action }: { orders: Order[]; action?: (order: Order) => ReactNode }) {
  return (
    <TableWrap stack>
      <thead>
        <tr>
          <th>Day</th>
          <th>Dishes</th>
          <th>Location</th>
          <th>Status</th>
          <th className="align-right">Total</th>
          {action && (
            <th>
              <span className="sr-only">Actions</span>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {orders.map((order) => (
          <tr key={order.id} className={order.status === 'CANCELLED' ? 'row-off' : undefined}>
            <td className="cell-date">
              <strong>{longDate(order.orderDate)}</strong>
              <small className="table-subtitle">
                Order #{order.id}, placed {dhakaTime(order.confirmedAt)}
              </small>
            </td>
            <td className="cell-text">
              {order.items.map((item) => (
                <div key={item.id}>
                  {item.name} <strong>× {item.quantity}</strong>
                </div>
              ))}
            </td>
            <td data-label="Location">{order.foodLocation.name}</td>
            <td>
              <StatusPill status={order.status} forTeacher />
            </td>
            <td className="align-right cell-strong" data-label="Total">
              {money(order.total.amountMinor)}
            </td>
            {action && <td className="align-right">{action(order)}</td>}
          </tr>
        ))}
      </tbody>
    </TableWrap>
  );
}

export function TeacherMeals({ token }: { token: string }) {
  const [locations, setLocations] = useState<Location[]>([]);
  const [locationId, setLocationId] = useState('');
  const [items, setItems] = useState<MenuItem[]>([]);
  const [cart, setCart] = useState<Record<number, number>>({});
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [search, setSearch] = useState('');
  const [alternativeName, setAlternativeName] = useState('');
  const [alternativePrice, setAlternativePrice] = useState('');
  const [budget, setBudget] = useState<BudgetSummary | null>(null);
  const checkoutKeys = useRef(createCheckoutKeys());
  const deadlines = useLoad(() => api<Deadlines>('/orders/deadlines', { token }), [token]);
  const closed = deadlines.data !== undefined && dhakaClock() >= deadlines.data.orderBy;

  useEffect(() => {
    let cancelled = false;
    api<BudgetSummary>('/teacher/budget', { token })
      .then((data) => {
        if (!cancelled) setBudget(data);
      })
      .catch(() => {
        /* A missing budget should not block ordering; the API enforces limits. */
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    let cancelled = false;
    api<Location[]>('/locations', { token })
      .then((data) => {
        if (cancelled) return;
        setLocations(data);
        if (data[0]) setLocationId(String(data[0].id));
      })
      .catch((e) => {
        if (!cancelled) setError(asMessage(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!locationId) {
      setItems([]);
      return;
    }
    let cancelled = false;
    setItems([]);
    setCart({});
    setNotes({});
    setError('');
    api<{ location: { id: number; name: string }; items: MenuItem[] }>(
      `/locations/${locationId}/menu`,
      { token },
    )
      .then((data) => {
        if (!cancelled) setItems(data.items);
      })
      .catch((e) => {
        if (!cancelled) setError(asMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [token, locationId]);

  const visibleItems = useMemo(
    () =>
      items.filter((item) =>
        `${item.name} ${item.description ?? ''} ${item.category ?? ''}`
          .toLowerCase()
          .includes(search.toLowerCase()),
      ),
    [items, search],
  );
  const cartItems = items.filter((item) => (cart[item.id] ?? 0) > 0);
  const totalMinor = cartItems.reduce(
    (sum, item) => sum + item.price.amountMinor * cart[item.id],
    0,
  );
  const setQuantity = (id: number, next: number) =>
    setCart((old) => ({ ...old, [id]: Math.min(100, Math.max(0, next)) }));

  async function submitOrder() {
    if (!locationId || !cartItems.length) return;
    const alternativeMinor = takaToMinor(alternativePrice);
    if (alternativeName.trim() && !alternativeMinor) {
      setError('Enter a price for the alternative dish, or leave its name blank.');
      return;
    }
    setSubmitting(true);
    setError('');
    setSuccess('');
    try {
      const request = {
        orderDate: todayInDhaka(),
        foodLocationId: Number(locationId),
        items: cartItems.map((item) => ({
          menuItemId: item.id,
          quantity: cart[item.id],
          notes: notes[item.id] || undefined,
        })),
        ...(alternativeName.trim() && alternativeMinor
          ? {
              alternativeItemName: alternativeName.trim(),
              alternativeUnitPriceMinor: alternativeMinor,
            }
          : {}),
      };
      const order = await api<Order>('/orders', {
        token,
        method: 'POST',
        body: { ...request, idempotencyKey: checkoutKeys.current.keyFor(request) },
      });
      checkoutKeys.current.confirmed();
      setSuccess(`Order #${order.id} confirmed. Total: ${order.total.amountFormatted}.`);
      setCart({});
      setNotes({});
      setAlternativeName('');
      setAlternativePrice('');
      setBudget(await api<BudgetSummary>('/teacher/budget', { token }).catch(() => budget));
    } catch (e) {
      setError(asMessage(e));
    } finally {
      setSubmitting(false);
      // The answer is shown at the top; the button may be a long way down.
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }

  /** Dishes under their category, in the order the location lists them. */
  const groups = new Map<string, MenuItem[]>();
  for (const item of visibleItems) {
    const name = item.category || 'Other dishes';
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  const minutesLeft = deadlines.data ? minutesUntil(dhakaClock(), deadlines.data.orderBy) : 0;
  const balanceAfter = budget && budget.available.amountMinor - totalMinor;

  return (
    <>
      <PageHeader
        title="Order a meal"
        description="Choose one food location, then the dishes you want for today."
        action={
          deadlines.data &&
          !closed && (
            <p className={minutesLeft <= 60 ? 'time-left soon' : 'time-left'}>
              <Icon name="clock" size={20} />
              Order before {deadlines.data.orderBy}, {duration(minutesLeft)} left
            </p>
          )
        }
      />
      {error && <Alert>{error}</Alert>}
      {closed && (
        <Alert tone="warning">
          <strong>Ordering for today closed at {deadlines.data!.orderBy}.</strong> You can look at
          the menus and order tomorrow.
        </Alert>
      )}
      {success && (
        <Alert tone="success" onClose={() => setSuccess('')}>
          {success}
        </Alert>
      )}
      {budget && <BalanceWarning budget={budget} />}
      {loading ? (
        <Loading />
      ) : locations.length === 0 ? (
        <Empty
          icon="pin"
          title="No locations available"
          detail="There are currently no active campus food locations."
        />
      ) : (
        <div className="meal-layout">
          <Card>
            <div className="places" role="group" aria-label="Food locations">
              {locations.map((location) => (
                <button
                  key={location.id}
                  aria-pressed={String(location.id) === locationId}
                  onClick={() => setLocationId(String(location.id))}
                >
                  {location.name} {location.nameBn && <small>{location.nameBn}</small>}
                </button>
              ))}
            </div>
            <div className="toolbar">
              <div>
                <h2>Menu at {locations.find((l) => String(l.id) === locationId)?.name}</h2>
                <p>{locations.find((l) => String(l.id) === locationId)?.description}</p>
              </div>
              <SearchInput
                label="Search menu"
                placeholder="Search dish"
                value={search}
                onChange={setSearch}
              />
            </div>
            {items.length === 0 ? (
              <Empty icon="meal" title="Nothing on the menu here today" />
            ) : visibleItems.length === 0 ? (
              <Empty icon="search" title="No matching dishes" detail="Try another search." />
            ) : (
              [...groups].map(([name, dishes]) => (
                <section className="dish-group" key={name}>
                  <h3>{name}</h3>
                  {dishes.map((item) => {
                    const quantity = cart[item.id] ?? 0;
                    return (
                      <div className={quantity ? 'dish chosen' : 'dish'} key={item.id}>
                        <div>
                          <strong>{item.name}</strong>
                          {item.description && <small>{item.description}</small>}
                        </div>
                        <span className="dish-price">{money(item.price.amountMinor)}</span>
                        <div className="stepper">
                          <button
                            aria-label={`Remove one ${item.name}`}
                            onClick={() => setQuantity(item.id, quantity - 1)}
                            disabled={!quantity}
                          >
                            <Icon name="minus" />
                          </button>
                          <span>{quantity}</span>
                          <button
                            aria-label={`Add one ${item.name}`}
                            onClick={() => setQuantity(item.id, quantity + 1)}
                            disabled={quantity >= 100}
                          >
                            <Icon name="plus" />
                          </button>
                        </div>
                        {quantity > 0 && (
                          <Input
                            aria-label={`Note for ${item.name}`}
                            placeholder="Note for this dish (optional)"
                            value={notes[item.id] ?? ''}
                            onChange={(e) =>
                              setNotes((old) => ({ ...old, [item.id]: e.target.value }))
                            }
                          />
                        )}
                      </div>
                    );
                  })}
                </section>
              ))
            )}
          </Card>
          <Card className="cart">
            <h2>
              Your order
              {cartItems.length > 0 &&
                ` (${count(
                  cartItems.reduce((sum, item) => sum + cart[item.id], 0),
                  'dish',
                  'dishes',
                )})`}
            </h2>
            {cartItems.length ? (
              <div>
                {cartItems.map((item) => (
                  <div className="cart-line" key={item.id}>
                    <div>
                      <strong>{item.name}</strong>
                      <small>
                        {cart[item.id]} × {money(item.price.amountMinor)}
                      </small>
                    </div>
                    <strong>{money(item.price.amountMinor * cart[item.id])}</strong>
                    <button
                      className="icon-button"
                      aria-label={`Remove ${item.name}`}
                      onClick={() => setQuantity(item.id, 0)}
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted">Nothing chosen yet. Add a dish with the + button.</p>
            )}
            {cartItems.length > 0 && (
              <>
                <details>
                  <summary>Name another dish in case one is sold out</summary>
                  <div className="form-stack">
                    <Field label="Other dish">
                      <Input
                        value={alternativeName}
                        onChange={(e) => setAlternativeName(e.target.value)}
                      />
                    </Field>
                    <Field label="Its price (৳)">
                      <Input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={alternativePrice}
                        onChange={(e) => setAlternativePrice(e.target.value)}
                        placeholder="e.g. 80"
                      />
                    </Field>
                  </div>
                </details>
                <dl className="cart-total">
                  <dt>Total</dt>
                  <dd>{money(totalMinor)}</dd>
                  {balanceAfter !== null && (
                    <>
                      <dt>Balance after this order</dt>
                      <dd className={balanceAfter < 0 ? 'amount-negative' : undefined}>
                        {money(balanceAfter)}
                      </dd>
                    </>
                  )}
                </dl>
              </>
            )}
            <Button
              block
              disabled={!cartItems.length || submitting || closed}
              onClick={() => void submitOrder()}
            >
              {submitting
                ? 'Sending…'
                : `Confirm order${totalMinor ? `, ${money(totalMinor)}` : ''}`}
            </Button>
            <small className="muted">
              The total is taken from your balance now. If the meal costs more or less in the end,
              the difference is settled on delivery.
            </small>
          </Card>
        </div>
      )}
    </>
  );
}

export function TeacherOrders({ token }: { token: string }) {
  const deadlines = useLoad(() => api<Deadlines>('/orders/deadlines', { token }), [token]);
  const today = todayInDhaka();
  /** Mirrors the server's rule, so the button is not offered in vain. */
  const canCancel = (order: Order) =>
    order.status === 'CONFIRMED' &&
    (order.orderDate > today ||
      (order.orderDate === today && (!deadlines.data || dhakaClock() < deadlines.data.cancelBy)));
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('ALL');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [cancelId, setCancelId] = useState<number | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [success, setSuccess] = useState('');
  async function load() {
    setLoading(true);
    setError('');
    setOrders([]);
    try {
      setOrders(await apiAll<Order>('/orders/mine', 'pageSize', { token }));
    } catch (e) {
      setError(asMessage(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [token]);
  async function cancelOrder(id: number) {
    setBusyId(id);
    setError('');
    setSuccess('');
    try {
      await api<Order>(`/orders/${id}/cancel`, {
        token,
        method: 'POST',
        body: cancelReason.trim() ? { reason: cancelReason.trim() } : {},
      });
      setCancelId(null);
      setCancelReason('');
      setSuccess(`Order #${id} cancelled. The amount is back in your balance.`);
      await load();
    } catch (e) {
      setError(asMessage(e));
    } finally {
      setBusyId(null);
    }
  }
  const filtered = status === 'ALL' ? orders : orders.filter((o) => o.status === status);
  return (
    <>
      <PageHeader
        title="My orders"
        description={
          deadlines.data
            ? `An order can be cancelled until ${deadlines.data.cancelBy} on its day.`
            : undefined
        }
        action={
          <Button variant="secondary" onClick={() => void load()}>
            <Icon name="refresh" /> Refresh
          </Button>
        }
      />
      {error && cancelId === null && <Alert>{error}</Alert>}
      {success && (
        <Alert tone="success" onClose={() => setSuccess('')}>
          {success}
        </Alert>
      )}
      <Card>
        <div className="toolbar">
          <h2>{count(filtered.length, 'order')}</h2>
          <Tabs
            label="Status"
            value={status}
            onChange={setStatus}
            options={[
              { value: 'ALL', label: 'All' },
              { value: 'CONFIRMED', label: 'Ordered' },
              { value: 'COLLECTED', label: 'On its way' },
              { value: 'DELIVERED', label: 'Delivered' },
              { value: 'CANCELLED', label: 'Cancelled' },
            ]}
          />
        </div>
        {loading ? (
          <Loading />
        ) : filtered.length === 0 ? (
          <Empty icon="meal" title="No orders here" detail="Orders you place will appear here." />
        ) : (
          <OrderTable
            orders={filtered}
            action={(order) =>
              canCancel(order) && (
                <Button
                  variant="danger"
                  onClick={() => {
                    setCancelId(order.id);
                    setCancelReason('');
                  }}
                >
                  Cancel order
                </Button>
              )
            }
          />
        )}
      </Card>
      {cancelId !== null && (
        <Modal title={`Cancel order #${cancelId}?`} onClose={() => setCancelId(null)}>
          <p>The full amount goes back to your balance.</p>
          <div className="form-stack">
            <Field label="Reason (optional)">
              <Textarea
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
              />
            </Field>
            {error && <Alert>{error}</Alert>}
            <div className="modal-actions">
              <Button variant="secondary" onClick={() => setCancelId(null)}>
                Keep the order
              </Button>
              <Button
                variant="danger"
                disabled={busyId === cancelId}
                onClick={() => void cancelOrder(cancelId)}
              >
                {busyId === cancelId ? 'Cancelling…' : 'Cancel the order'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

export function TeacherBudget({ token }: { token: string }) {
  const [month, setMonth] = useState(currentDhakaMonth());
  const [budget, setBudget] = useState<BudgetSummary | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [error, setError] = useState('');
  const { year, month: monthNumber } = splitMonth(month);
  useEffect(() => {
    if (!month) {
      setBudget(null);
      setLedger([]);
      return;
    }
    let cancelled = false;
    setLoadingData(true);
    setError('');
    setBudget(null);
    setLedger([]);
    Promise.all([
      api<BudgetSummary>(`/teacher/budget?year=${year}&month=${monthNumber}`, { token }),
      apiAll<LedgerEntry>(`/teacher/budget/ledger?year=${year}&month=${monthNumber}`, 'perPage', {
        token,
      }),
    ])
      .then(([summary, entries]) => {
        if (!cancelled) {
          setBudget(summary);
          setLedger(entries);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(asMessage(e));
      })
      .finally(() => {
        if (!cancelled) setLoadingData(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, month, year, monthNumber]);
  return (
    <>
      <PageHeader
        title="My budget"
        description="Money left at the end of a month is credited to the next one; debt is taken off it."
        action={
          <Input
            type="month"
            max={currentDhakaMonth()}
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            aria-label="Choose budget month"
          />
        }
      />
      {error && <Alert>{error}</Alert>}
      {loadingData ? (
        <Loading />
      ) : budget ? (
        <>
          {budget && !budget.hasAllocation && (
            <Alert tone="info">You have no allocation for {budget.period.name} yet.</Alert>
          )}
          <Card>
            <div className="card-heading">
              <h2>{budget.period.name}</h2>
            </div>
            <BudgetFigures budget={budget} />
          </Card>
          <Card>
            <div className="card-heading">
              <h2>Where the money came from and went</h2>
              <span className="muted">
                {ledger.length === 1 ? '1 entry' : `${ledger.length} entries`}
              </span>
            </div>
            {ledger.length === 0 ? (
              <Empty
                icon="wallet"
                title="Nothing in this month yet"
                detail="Allocations, meals and refunds will appear here."
              />
            ) : (
              <TableWrap stack>
                <thead>
                  <tr>
                    <th>What</th>
                    <th>Note</th>
                    <th>When</th>
                    <th className="align-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((entry) => (
                    <tr key={entry.id}>
                      <td>
                        <div className="person">
                          <span
                            className={
                              entry.amount.amountMinor < 0 ? 'flow flow-out' : 'flow flow-in'
                            }
                          >
                            <Icon
                              name={
                                entry.entryType === 'debit'
                                  ? 'meal'
                                  : entry.amount.amountMinor < 0
                                    ? 'minus'
                                    : 'plus'
                              }
                            />
                          </span>
                          <div>
                            <strong>{ENTRY_NAMES[entry.entryType] ?? entry.entryType}</strong>
                            {entry.orderId && (
                              <small className="table-subtitle">Order #{entry.orderId}</small>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="cell-text">
                        {entry.entryType === 'debit' ? '' : entry.reason}
                      </td>
                      <td data-label="When">{dhakaTime(entry.createdAt)}</td>
                      <td
                        className={`align-right cell-strong${entry.amount.amountMinor > 0 ? ' amount-positive' : ''}`}
                        data-label="Amount"
                      >
                        {entry.amount.amountMinor > 0 && '+'}
                        {money(entry.amount.amountMinor)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </Card>
        </>
      ) : (
        <Empty
          icon="wallet"
          title="No budget data yet"
          detail="Once a budget is allocated to you, the ledger and balance appear here."
        />
      )}
      {!loadingData && <TeacherBudgetRequests token={token} />}
    </>
  );
}

/** Request a budget increase or extra debt allowance, and track the decision. */
export function TeacherBudgetRequests({ token }: { token: string }) {
  const [requests, setRequests] = useState<BudgetRequest[]>([]);
  const [requestType, setRequestType] = useState<'budget_increase' | 'debt_allowance'>(
    'budget_increase',
  );
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function load() {
    try {
      setRequests(await api<BudgetRequest[]>('/teacher/budget-requests?perPage=20', { token }));
    } catch (e) {
      setError(asMessage(e));
    }
  }

  useEffect(() => {
    void load();
  }, [token]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const amountMinor = takaToMinor(amount);
    if (!amountMinor) {
      setError('Enter an amount in taka, up to 100,000.');
      return;
    }
    setSubmitting(true);
    setError('');
    setSuccess('');
    try {
      await api('/teacher/budget-requests', {
        token,
        method: 'POST',
        body: {
          requestType,
          amountMinor,
          reason,
        },
      });
      setSuccess('Request submitted. An administrator will review it soon.');
      setAmount('');
      setReason('');
      await load();
    } catch (err) {
      setError(asMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card>
      <div className="card-heading">
        <div>
          <h2>Ask for more</h2>
          <p>An administrator decides about more budget or permission to go into debt.</p>
        </div>
      </div>
      {error && <Alert>{error}</Alert>}
      {success && (
        <Alert tone="success" onClose={() => setSuccess('')}>
          {success}
        </Alert>
      )}
      <form className="request-form" onSubmit={(e) => void submit(e)}>
        <Field label="Request type">
          <Select
            value={requestType}
            onChange={(e) => setRequestType(e.target.value as typeof requestType)}
          >
            <option value="budget_increase">More budget this month</option>
            <option value="debt_allowance">Permission to owe more</option>
          </Select>
        </Field>
        <Field label="Amount (৳)">
          <Input
            type="number"
            min="1"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="500"
            required
          />
        </Field>
        <Field label="Reason">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={1} required />
        </Field>
        <Button disabled={submitting}>{submitting ? 'Sending…' : 'Send request'}</Button>
      </form>
      {requests.length === 0 ? (
        <p className="muted request-none">You have not sent any requests.</p>
      ) : (
        <TableWrap stack>
          <thead>
            <tr>
              <th>Type</th>
              <th className="align-right">Amount</th>
              <th>Reason</th>
              <th>Status</th>
              <th>Sent</th>
            </tr>
          </thead>
          <tbody>
            {requests.map((request) => (
              <tr key={request.id}>
                <td>
                  <strong>
                    {request.requestType === 'budget_increase'
                      ? 'More budget'
                      : 'Permission to owe more'}
                  </strong>
                </td>
                <td className="align-right cell-strong" data-label="Amount">
                  {money(request.amount.amountMinor)}
                </td>
                <td className="cell-text">{request.reason}</td>
                <td>
                  <StatusPill status={request.status.toUpperCase()} />
                </td>
                <td data-label="Sent">{dhakaTime(request.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
    </Card>
  );
}

function spentMinor(budget: BudgetSummary): number {
  return budget.spent.amountMinor - budget.refunded.amountMinor;
}

function getGreeting() {
  const hour = Number(
    new Intl.DateTimeFormat('en', {
      hour: '2-digit',
      hourCycle: 'h23',
      timeZone: 'Asia/Dhaka',
    }).format(new Date()),
  );
  return hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
}
