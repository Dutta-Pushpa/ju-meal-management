import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, apiAll, asMessage, currentDhakaMonth, dhakaClock, todayInDhaka } from '../api';
import { BudgetRing } from '../BudgetRing';
import {
  addCart,
  cartFromOrder,
  cartProblem,
  cartTotal,
  checkBalance,
  dishCount,
  emptyCart,
  MAX_QUANTITY,
  orderRequest,
  partTotal,
  quantityOf,
  readCart,
  refreshPart,
  setAlternative,
  setNote,
  setQuantity,
  storeCart,
  type Cart,
  type CartPart,
} from '../cart';
import { count, dhakaTime, longDate, money, takaToMinor } from '../format';
import { useLoad } from '../hooks';
import { Icon } from '../icons';
import { duration, LOW_BALANCE_MINOR, minutesUntil } from '../notices';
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
  LoadError,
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

interface Menu {
  location: { id: number; name: string };
  items: MenuItem[];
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
  const [retryCount, setRetryCount] = useState(0);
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
  }, [token, retryCount]);

  const deadlines = useLoad(() => api<Deadlines>('/orders/deadlines', { token }), [token]);
  const minutesLeft = deadlines.data ? minutesUntil(dhakaClock(), deadlines.data.orderBy) : 0;
  const todaysOrders = orders.filter(
    (order) => order.orderDate === today && order.status !== 'CANCELLED',
  );
  const staff = duty.data?.days[0].staff;

  return (
    <>
      <PageHeader title={`Good ${getGreeting()}, ${user.fullName}`} />
      {error && <LoadError error={error} onRetry={() => setRetryCount((count) => count + 1)} />}
      {!loading && budget && <BalanceWarning budget={budget} />}
      {loading ? (
        <Loading />
      ) : error ? null : (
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
                          <strong>
                            {order.foodLocations.map((place) => place.name).join(', ')}
                          </strong>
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
      <strong>You owe {money(-balance)}.</strong>{' '}
      {budget.orderLimit?.amountMinor === 0
        ? 'You can order again once this is paid in, or covered by your next budget.'
        : 'It is taken off the next money added to your account.'}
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
                  {order.foodLocations.length > 1 && (
                    <small className="muted"> {item.foodLocation.name}</small>
                  )}
                  {item.cost.amountMinor !== item.lineTotal.amountMinor && (
                    <small className="table-subtitle">
                      cost {money(item.cost.amountMinor)} instead of{' '}
                      {money(item.lineTotal.amountMinor)}
                    </small>
                  )}
                </div>
              ))}
            </td>
            <td data-label="Location">
              {order.foodLocations.map((place) => place.name).join(', ')}
            </td>
            <td>
              <StatusPill status={order.status} forTeacher />
              {order.cancellation?.automatic && (
                <small className="table-subtitle">Not delivered, money returned</small>
              )}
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

export function TeacherMeals({ token, user }: { token: string; user: User }) {
  const [locations, setLocations] = useState<Location[]>([]);
  const [locationId, setLocationId] = useState<number>();
  const [items, setItems] = useState<MenuItem[]>();
  const [cart, setCart] = useState(() => readCart(user.id));
  const [changes, setChanges] = useState<string[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [locationsError, setLocationsError] = useState('');
  const [menuError, setMenuError] = useState('');
  const [locationsAttempt, setLocationsAttempt] = useState(0);
  const [menuAttempt, setMenuAttempt] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [search, setSearch] = useState('');
  const [budget, setBudget] = useState<BudgetSummary | null>(null);
  const [recentOrders, setRecentOrders] = useState<Order[] | null>(null);
  const [reorderingId, setReorderingId] = useState<number | null>(null);
  const cartCard = useRef<HTMLDivElement>(null);
  const [cartInView, setCartInView] = useState(false);
  const deadlines = useLoad(() => api<Deadlines>('/orders/deadlines', { token }), [token]);
  const closed = deadlines.data !== undefined && dhakaClock() >= deadlines.data.orderBy;

  useEffect(() => storeCart(user.id, cart), [user.id, cart]);

  // The bar that leads to the cart is only in the way once the cart is on screen.
  const ready = !loading && !locationsError && locations.length > 0;
  useEffect(() => {
    const element = cartCard.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) =>
      setCartInView(entry?.isIntersecting ?? false),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ready]);

  /** Bring one location's part of the cart in line with its menu. */
  function followMenu(id: number, menu: MenuItem[]) {
    setCart((old) => refreshPart(old, id, menu).cart);
    const found = refreshPart(readCart(user.id), id, menu).changes;
    if (found.length) setChanges((old) => [...new Set([...old, ...found])]);
  }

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
    api<Order[]>('/orders/mine?pageSize=3', { token })
      .then((data) => {
        if (!cancelled) setRecentOrders(data.slice(0, 3));
      })
      .catch(() => {
        // The order form remains usable if the optional recent-order list fails.
        if (!cancelled) setRecentOrders([]);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLocationsError('');
    api<Location[]>('/locations', { token })
      .then((data) => {
        if (cancelled) return;
        setLocations(data);
        setLocationId(data[0]?.id);
        // The cart may be from earlier: a location can have closed since, and the
        // menus of the others can have changed.
        for (const part of readCart(user.id).parts) {
          if (!data.some((location) => location.id === part.locationId)) {
            followMenu(part.locationId, []);
          } else if (part.locationId !== data[0]?.id) {
            api<Menu>(`/locations/${part.locationId}/menu`, { token })
              .then((menu) => {
                if (!cancelled) followMenu(part.locationId, menu.items);
              })
              .catch(() => {
                /* The server checks every dish again when the order is placed. */
              });
          }
        }
      })
      .catch((e) => {
        if (!cancelled) setLocationsError(asMessage(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, user.id, locationsAttempt]);

  useEffect(() => {
    if (locationId === undefined) return;
    let cancelled = false;
    setItems(undefined);
    setMenuError('');
    api<Menu>(`/locations/${locationId}/menu`, { token })
      .then((data) => {
        if (cancelled) return;
        setItems(data.items);
        followMenu(locationId, data.items);
      })
      .catch((e) => {
        if (cancelled) return;
        setItems(undefined);
        setMenuError(asMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [token, locationId, menuAttempt]);

  /** Copy a past order into the editable cart; never place an order here. */
  async function orderAgain(order: Order) {
    setReorderingId(order.id);
    setError('');
    setSuccess('');
    const rebuilt = cartFromOrder(order);
    let proposed = rebuilt.cart;
    const notices: string[] = [];
    try {
      for (const part of rebuilt.cart.parts) {
        if (!locations.some((entry) => entry.id === part.locationId)) {
          const refreshed = refreshPart(proposed, part.locationId, []);
          proposed = refreshed.cart;
          notices.push(...refreshed.changes);
          continue;
        }
        try {
          const menu = await api<Menu>(`/locations/${part.locationId}/menu`, { token });
          const refreshed = refreshPart(proposed, part.locationId, menu.items);
          proposed = refreshed.cart;
          notices.push(...refreshed.changes);
        } catch {
          notices.push(
            `We could not check the latest menu at ${part.locationName}; its old prices are shown until the server checks your order.`,
          );
        }
      }
      if (rebuilt.skippedItems) {
        notices.push(
          `${count(rebuilt.skippedItems, 'past item')} could not be copied because it is not linked to a current menu dish.`,
        );
      }
      setChanges((existing) => [...new Set([...existing, ...notices])]);
      if (dishCount(proposed.parts) === 0) {
        setError(
          `Nothing from order #${order.id} could be added; those dishes are no longer available.`,
        );
        return;
      }
      setCart((current) => addCart(current, proposed));
      setSuccess(
        `Items from order #${order.id} were added to your cart. Review the current prices, edit quantities or notes, then choose Proceed to order when ready.`,
      );
      window.scrollTo({ top: 0, behavior: 'instant' });
    } finally {
      setReorderingId(null);
    }
  }

  const location = locations.find((entry) => entry.id === locationId);
  const visibleItems = useMemo(
    () =>
      (items ?? []).filter(
        (item) =>
          item.isActive !== false &&
          `${item.name} ${item.description ?? ''} ${item.category ?? ''}`
            .toLowerCase()
            .includes(search.trim().toLowerCase()),
      ),
    [items, search],
  );
  const totalMinor = cartTotal(cart);
  const dishes = count(dishCount(cart.parts), 'dish', 'dishes');

  function review() {
    const problem = cartProblem(cart);
    setError(problem ?? '');
    setSuccess('');
    if (problem) window.scrollTo({ top: 0, behavior: 'instant' });
    else setReviewing(true);
  }

  /** The whole cart is one order: either all of it is placed, or nothing. */
  async function submitOrder() {
    setSubmitting(true);
    setError('');
    setSuccess('');
    try {
      const order = await api<Order>('/orders', {
        token,
        method: 'POST',
        body: orderRequest(cart, todayInDhaka()),
      });
      setSuccess(
        `Order #${order.id} is confirmed: ${order.foodLocations.map((place) => place.name).join(' and ')}, ${money(order.total.amountMinor)}.`,
      );
      setCart(emptyCart());
      setChanges([]);
    } catch (e) {
      setError(`The order was not confirmed: ${asMessage(e)} It is still in your cart.`);
    }
    // Also after a refusal: the balance may have changed since the page was opened.
    setBudget(await api<BudgetSummary>('/teacher/budget', { token }).catch(() => budget));
    setSubmitting(false);
    setReviewing(false);
    // The answer is shown at the top; the button may be a long way down.
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  /** Dishes under their category, in the order the location lists them. */
  const groups = new Map<string, MenuItem[]>();
  for (const item of visibleItems) {
    const name = item.category || 'Other dishes';
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  const minutesLeft = deadlines.data ? minutesUntil(dhakaClock(), deadlines.data.orderBy) : 0;
  const filled = cart.parts.length > 0;
  const fits =
    budget &&
    checkBalance(
      totalMinor,
      budget.available.amountMinor,
      budget.orderLimit && budget.orderLimit.amountMinor,
    );
  const totals = (
    <>
      <dl className="cart-total">
        <dt>Estimated order total</dt>
        <dd>{money(totalMinor)}</dd>
        {budget && fits && (
          <>
            <dt>Current balance</dt>
            <dd>{money(budget.available.amountMinor)}</dd>
            <dt>Estimated balance after order</dt>
            <dd className={fits.afterMinor < 0 ? 'amount-negative' : undefined}>
              {money(fits.afterMinor)}
            </dd>
          </>
        )}
      </dl>
      {!budget && (
        <p className="cart-total-note">
          Your balance estimate is unavailable right now. The server will check your balance before
          confirming.
        </p>
      )}
      {fits && !fits.allowed && (
        <Alert>
          {budget.available.amountMinor < 0
            ? `You owe ${money(-budget.available.amountMinor)}. Add money to your account to order again.`
            : `This is more than you can spend now, ${money(budget.orderLimit!.amountMinor)}.`}
        </Alert>
      )}
      {budget && fits?.overdraft && (
        <Alert tone="warning">
          This order is more than your balance. You will owe {money(-fits.afterMinor)}, which is
          taken off the next money added to your account.
          {budget.debtAllowance.amountMinor === 0 && ' Until then you cannot order again.'}
        </Alert>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        title="Order a meal"
        description="Add dishes from any food location to your cart. They become one order."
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
      {success && (
        <Alert tone="success" onClose={() => setSuccess('')}>
          {success}
        </Alert>
      )}
      {error && <Alert>{error}</Alert>}
      {locationsError && (
        <LoadError
          error={locationsError}
          onRetry={() => setLocationsAttempt((attempt) => attempt + 1)}
        />
      )}
      {changes.length > 0 && (
        <Alert tone="warning" onClose={() => setChanges([])}>
          <strong>Your cart has changed.</strong> {changes.join(' ')}
        </Alert>
      )}
      {closed && (
        <Alert tone="warning">
          <strong>Ordering for today closed at {deadlines.data!.orderBy}.</strong> You can fill your
          cart now and order tomorrow.
        </Alert>
      )}
      {budget && <BalanceWarning budget={budget} />}
      {loading ? (
        <Loading />
      ) : locationsError ? null : locations.length === 0 ? (
        <Empty
          icon="pin"
          title="No locations available"
          detail="There are currently no active campus food locations."
        />
      ) : (
        <>
          <div className={`meal-top-grid ${recentOrders?.length ? 'has-reorder' : 'cart-only'}`}>
            {recentOrders && recentOrders.length > 0 && (
              <Card className="reorder-card">
                <div className="card-heading reorder-intro">
                  <div>
                    <h2>Order again</h2>
                    <p>
                      Add dishes and quantities from a recent order. We check today’s menu; review
                      and edit everything before checkout.
                    </p>
                  </div>
                </div>
                <ul className="reorder-list">
                  {recentOrders.map((order) => (
                    <li key={order.id}>
                      <div className="reorder-details">
                        <strong>
                          {longDate(order.orderDate)} · Order #{order.id}
                        </strong>
                        <small>{order.foodLocations.map((place) => place.name).join(', ')}</small>
                        <p>
                          {order.items.map((item) => `${item.name} × ${item.quantity}`).join(', ')}
                        </p>
                      </div>
                      <div className="reorder-action">
                        <StatusPill status={order.status} forTeacher />
                        <Button
                          variant="secondary"
                          disabled={reorderingId !== null}
                          onClick={() => void orderAgain(order)}
                        >
                          {reorderingId === order.id ? 'Checking menu…' : 'Add to cart'}
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            <div ref={cartCard} className="cart-anchor" tabIndex={-1}>
              <Card className="cart">
                <div className="card-heading">
                  <h2>Your cart{filled && ` (${dishes})`}</h2>
                  {filled && (
                    <Button variant="ghost" onClick={() => setCart(emptyCart())}>
                      Empty
                    </Button>
                  )}
                </div>
                {!filled && (
                  <p className="muted">
                    Nothing chosen yet. Add dishes with the + button, from as many locations as you
                    like.
                  </p>
                )}
                {cart.parts.map((part) => (
                  <CartPartView key={part.locationId} part={part} onChange={setCart} />
                ))}
                {filled && <OtherDish cart={cart} onChange={setCart} />}
                <div className="cart-foot">
                  {filled && totals}
                  <Button
                    block
                    disabled={!filled || closed || fits?.allowed === false}
                    onClick={review}
                  >
                    Proceed to order
                  </Button>
                </div>
                <small className="muted">
                  The total is taken from your balance when you confirm. If a dish costs more or
                  less in the end, staff correct it and the difference is settled with your balance.
                </small>
              </Card>
            </div>
          </div>

          <div
            className={filled && ready && !cartInView ? 'meal-menu has-floating-cart' : 'meal-menu'}
          >
            <Card className="meal-menu-card">
              <div className="places" role="group" aria-label="Food locations">
                {locations.map((entry) => {
                  const inCart = dishCount(
                    cart.parts.filter((part) => part.locationId === entry.id),
                  );
                  return (
                    <button
                      key={entry.id}
                      aria-pressed={entry.id === locationId}
                      onClick={() => setLocationId(entry.id)}
                    >
                      {entry.name} {entry.nameBn && <small>{entry.nameBn}</small>}
                      {inCart > 0 && (
                        <span className="place-count">
                          {inCart}
                          <span className="sr-only"> in the cart</span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="toolbar">
                <div>
                  <h2>Menu at {location?.name}</h2>
                  <p>{location?.description}</p>
                </div>
                <SearchInput
                  label="Search menu"
                  placeholder="Search dish"
                  value={search}
                  onChange={setSearch}
                />
              </div>
              {groups.size > 1 && (
                <nav className="category-nav" aria-label="Menu categories">
                  <span>Categories</span>
                  {[...groups.keys()].map((name, index) => (
                    <a key={name} href={`#menu-category-${index}`}>
                      {name}
                    </a>
                  ))}
                </nav>
              )}
              {menuError ? (
                <LoadError
                  error={menuError}
                  onRetry={() => setMenuAttempt((attempt) => attempt + 1)}
                />
              ) : !items || !location ? (
                <Loading />
              ) : !items.some((item) => item.isActive !== false) ? (
                <Empty icon="meal" title="Nothing on the menu here today" />
              ) : visibleItems.length === 0 ? (
                <Empty icon="search" title="No matching dishes" detail="Try another search." />
              ) : (
                <div className="menu-category-grid">
                  {[...groups].map(([name, dishesInGroup], index) => (
                    <section className="dish-group" id={`menu-category-${index}`} key={name}>
                      <h3>{name}</h3>
                      {dishesInGroup.map((item) => {
                        const quantity = quantityOf(cart, location.id, item.id);
                        return (
                          <div className={quantity ? 'dish chosen' : 'dish'} key={item.id}>
                            <div>
                              <strong>{item.name}</strong>
                              {item.description && <small>{item.description}</small>}
                            </div>
                            <span className="dish-price">{money(item.price.amountMinor)}</span>
                            {item.isAvailable ? (
                              <QuantityStepper
                                name={item.name}
                                quantity={quantity}
                                onChange={(next) =>
                                  setCart((old) =>
                                    setQuantity(
                                      old,
                                      location,
                                      {
                                        menuItemId: item.id,
                                        name: item.name,
                                        priceMinor: item.price.amountMinor,
                                      },
                                      next,
                                    ),
                                  )
                                }
                              />
                            ) : (
                              <small className="availability-note">Unavailable</small>
                            )}
                          </div>
                        );
                      })}
                    </section>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </>
      )}
      {filled && ready && !cartInView && (
        <button
          className="cart-bar"
          type="button"
          aria-label={`View cart with ${dishes}, estimated total ${money(totalMinor)}`}
          onClick={() => {
            const target = cartCard.current;
            target?.scrollIntoView({ block: 'start' });
            target?.focus({ preventScroll: true });
          }}
        >
          <span>View cart, {dishes}</span>
          <strong>{money(totalMinor)}</strong>
        </button>
      )}
      {reviewing && (
        <Modal title="Confirm your order" onClose={() => !submitting && setReviewing(false)}>
          {cart.parts.map((part) => (
            <section className="review-part" key={part.locationId}>
              <h3>
                {part.locationName} <span>{money(partTotal(part))}</span>
              </h3>
              <ul>
                {part.lines.map((line) => (
                  <li key={line.menuItemId}>
                    <span>
                      {line.name} <strong>× {line.quantity}</strong>
                      {line.note.trim() && <small>{line.note}</small>}
                    </span>
                    <strong>{money(line.priceMinor * line.quantity)}</strong>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {cart.alternativeName.trim() && (
            <p className="muted">If a dish is sold out: {cart.alternativeName}</p>
          )}
          {totals}
          <div className="modal-actions">
            <Button variant="secondary" disabled={submitting} onClick={() => setReviewing(false)}>
              Back to the cart
            </Button>
            <Button disabled={submitting} onClick={() => void submitOrder()}>
              {submitting ? 'Sending…' : `Confirm, ${money(totalMinor)}`}
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}

function QuantityStepper({
  name,
  quantity,
  onChange,
}: {
  name: string;
  quantity: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="stepper">
      <button
        aria-label={`Remove one ${name}`}
        onClick={() => onChange(quantity - 1)}
        disabled={!quantity}
      >
        <Icon name="minus" />
      </button>
      <span>{quantity}</span>
      <button
        aria-label={`Add one ${name}`}
        onClick={() => onChange(quantity + 1)}
        disabled={quantity >= MAX_QUANTITY}
      >
        <Icon name="plus" />
      </button>
    </div>
  );
}

/** What is in the cart from one location. */
function CartPartView({
  part,
  onChange,
}: {
  part: CartPart;
  onChange: (change: (cart: Cart) => Cart) => void;
}) {
  const location = { id: part.locationId, name: part.locationName };
  return (
    <section className="cart-part" aria-label={`From ${part.locationName}`}>
      <h3>
        {part.locationName} <span>{money(partTotal(part))}</span>
      </h3>
      {part.lines.map((line) => (
        <div className="cart-line" key={line.menuItemId}>
          <div>
            <strong>{line.name}</strong>
            <small>{money(line.priceMinor * line.quantity)}</small>
          </div>
          <QuantityStepper
            name={`${line.name} in the cart`}
            quantity={line.quantity}
            onChange={(next) => onChange((old) => setQuantity(old, location, line, next))}
          />
          <Input
            aria-label={`Note for ${line.name}`}
            placeholder="Note (optional)"
            maxLength={500}
            value={line.note}
            onChange={(e) =>
              onChange((old) => setNote(old, part.locationId, line.menuItemId, e.target.value))
            }
          />
        </div>
      ))}
    </section>
  );
}

/** What to bring instead, if a dish of the order is sold out. */
function OtherDish({
  cart,
  onChange,
}: {
  cart: Cart;
  onChange: (change: (cart: Cart) => Cart) => void;
}) {
  return (
    <details>
      <summary>Name another dish in case one is sold out</summary>
      <div className="form-stack">
        <Field label="Other dish">
          <Input
            maxLength={200}
            value={cart.alternativeName}
            onChange={(e) =>
              onChange((old) => setAlternative(old, { alternativeName: e.target.value }))
            }
          />
        </Field>
        <Field label="Its price (৳)">
          <Input
            type="number"
            min="0.01"
            step="0.01"
            placeholder="e.g. 80"
            value={cart.alternativePrice}
            onChange={(e) =>
              onChange((old) => setAlternative(old, { alternativePrice: e.target.value }))
            }
          />
        </Field>
      </div>
    </details>
  );
}

export function TeacherOrders({ token }: { token: string }) {
  const deadlines = useLoad(() => api<Deadlines>('/orders/deadlines', { token }), [token]);
  const today = todayInDhaka();
  /** Mirrors the server's rule, so the button is not offered in vain. */
  const canCancel = (order: Order) =>
    order.status === 'CONFIRMED' &&
    order.items.every((item) => item.status === 'PENDING') &&
    (order.orderDate > today ||
      (order.orderDate === today && (!deadlines.data || dhakaClock() < deadlines.data.cancelBy)));
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [status, setStatus] = useState('ALL');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [cancelId, setCancelId] = useState<number | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [success, setSuccess] = useState('');
  async function load() {
    setLoading(true);
    setError('');
    setLoadError('');
    setOrders([]);
    try {
      setOrders(await apiAll<Order>('/orders/mine', 'pageSize', { token }));
    } catch (e) {
      setLoadError(asMessage(e));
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
            ? `An order can be cancelled until ${deadlines.data.cancelBy} on its day. If it is not delivered that day, it is cancelled and the money returned.`
            : undefined
        }
        action={
          <Button variant="secondary" onClick={() => void load()}>
            <Icon name="refresh" /> Refresh
          </Button>
        }
      />
      {error && cancelId === null && <Alert>{error}</Alert>}
      {loadError && <LoadError error={loadError} onRetry={() => void load()} />}
      {success && (
        <Alert tone="success" onClose={() => setSuccess('')}>
          {success}
        </Alert>
      )}
      <Card>
        <div className="toolbar">
          <h2>{loading || loadError ? 'My orders' : count(filtered.length, 'order')}</h2>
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
        ) : loadError ? null : filtered.length === 0 ? (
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
  const [loadingData, setLoadingData] = useState(true);
  const [error, setError] = useState('');
  const [retryCount, setRetryCount] = useState(0);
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
  }, [token, month, year, monthNumber, retryCount]);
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
      {loadingData ? (
        <Loading />
      ) : error ? (
        <LoadError error={error} onRetry={() => setRetryCount((count) => count + 1)} />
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
                        {entry.reason === 'Meal order' ? '' : entry.reason}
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
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [requestType, setRequestType] = useState<'budget_increase' | 'debt_allowance'>(
    'budget_increase',
  );
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function load() {
    setLoading(true);
    setLoadError('');
    try {
      setRequests(await api<BudgetRequest[]>('/teacher/budget-requests?perPage=20', { token }));
    } catch (e) {
      setLoadError(asMessage(e));
    } finally {
      setLoading(false);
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
      {loadError && <LoadError error={loadError} onRetry={() => void load()} />}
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
      {loading ? (
        <Loading />
      ) : loadError ? null : requests.length === 0 ? (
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
