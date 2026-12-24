import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock3,
  Coffee,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu as MenuIcon,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  TrendingUp,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { api, ApiError } from './api';

export interface PortalSession {
  token: string;
  user: {
    id: number;
    fullName: string;
    email: string;
    role: 'TEACHER' | 'STAFF' | 'ADMIN';
    permissions: string[];
  };
}

export type OperationsRole = 'STAFF' | 'ADMIN';

interface Money {
  amountPaisa: number;
  amountFormatted: string;
}

interface StaffOrder {
  id: number;
  teacher: { id: number; fullName: string };
  foodLocation: { id: number; name: string };
  orderDate: string;
  status: 'CONFIRMED' | 'COLLECTED' | 'DELIVERED' | 'CANCELLED';
  total: Money;
  estimatedTotal: Money;
  actualTotal: Money | null;
  actualCostNote: string | null;
  items: Array<{ name: string; quantity: number }>;
  confirmedAt: string;
}

interface StaffOrderList {
  data: StaffOrder[];
  meta: { total: number; page: number; pageSize: number };
}

interface DailyReport {
  date: string;
  locations: Array<{ location: { id: number; name: string }; orderCount: number; total: Money }>;
  dailyTotal: Money;
}

interface GroupedOrders {
  date: string;
  orderCount: number;
  locations: Array<{
    location: { id: number; name: string };
    teacherCount: number;
    total: Money;
    itemSummary: Array<{ name: string; quantity: number }>;
    orders: Array<{
      id: number;
      teacherName: string;
      items: Array<{ name: string; quantity: number }>;
      total: Money;
    }>;
  }>;
  dailyTotal: Money;
}

interface BudgetRequest {
  id: number;
  teacherId: number;
  budgetPeriodId: number;
  requestedAmount: Money;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
}

interface BudgetRequestList {
  data: BudgetRequest[];
  meta: { total: number; page: number; pageSize: number };
}

const staffNavigation = [
  { to: '/staff/dashboard', label: 'Operations overview', icon: LayoutDashboard, end: true },
  { to: '/staff/orders', label: 'Order desk', icon: ShoppingBag },
  { to: '/staff/reports', label: 'Daily reports', icon: FileText },
];
const adminNavigation = [
  { to: '/admin/dashboard', label: 'Admin overview', icon: LayoutDashboard, end: true },
  { to: '/admin/orders', label: 'Order desk', icon: ShoppingBag },
  { to: '/admin/budget-requests', label: 'Budget requests', icon: Wallet },
  { to: '/admin/reports', label: 'Daily reports', icon: FileText },
];

export function RolePortalShell({
  role,
  session,
  onLogout,
}: {
  role: OperationsRole;
  session: PortalSession;
  onLogout: () => void;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const canDecideRequests =
    role === 'ADMIN' || session.user.permissions.includes('budgets:decide_requests');
  const navigation = useMemo(
    () =>
      role === 'ADMIN'
        ? adminNavigation
        : [
            ...staffNavigation,
            ...(canDecideRequests
              ? [{ to: '/staff/budget-requests', label: 'Budget requests', icon: Wallet }]
              : []),
          ],
    [role, canDecideRequests],
  );
  const activeItem = navigation.find(
    (item) =>
      location.pathname === item.to || (!item.end && location.pathname.startsWith(`${item.to}/`)),
  );
  const roleName = role === 'ADMIN' ? 'ADMIN PORTAL' : 'STAFF PORTAL';

  useEffect(() => setMobileOpen(false), [location.pathname]);

  return (
    <div className="app-shell operations-shell">
      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`}>
        <Link className="brand" to={role === 'ADMIN' ? '/admin/dashboard' : '/staff/dashboard'}>
          <span className="brand-mark">
            <Utensils size={21} />
          </span>
          <span>
            JU<span className="brand-light"> Meals</span>
            <small>{roleName}</small>
          </span>
        </Link>
        <div className="nav-label">WORKSPACE</div>
        <nav aria-label={`${role.toLowerCase()} navigation`} className="side-nav">
          {navigation.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
            >
              <Icon size={18} strokeWidth={1.9} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="privacy-card operations-access-card">
            <ShieldCheck size={17} />
            <div>
              <strong>Protected workspace</strong>
              <span>Controls follow your account role and assigned permissions.</span>
            </div>
          </div>
          <button onClick={onLogout} className="nav-link logout-button" type="button">
            <LogOut size={18} />
            <span>Sign out</span>
          </button>
        </div>
      </aside>
      {mobileOpen && (
        <button
          className="scrim"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <div className="main-column">
        <header className="topbar">
          <button
            className="icon-button mobile-menu"
            aria-label="Open navigation"
            onClick={() => setMobileOpen((open) => !open)}
          >
            <MenuIcon size={21} />
          </button>
          <div className="breadcrumb">
            <span>JU Meals</span>
            <span className="crumb-sep">/</span>
            <strong>{activeItem?.label ?? roleName}</strong>
          </div>
          <div className="topbar-right">
            <span className={`role-pill ${role.toLowerCase()}`}>
              {role === 'ADMIN' ? 'Administrator' : 'Staff'}
            </span>
            <div className="top-avatar" aria-label={`Signed in as ${session.user.fullName}`}>
              {initials(session.user.fullName)}
            </div>
          </div>
        </header>
        <main className="page-content">
          <Outlet />
        </main>
        <footer className="footer">
          <span>JU Meal Management System</span>
          <span>
            {role === 'ADMIN' ? 'Administrator workspace' : 'Staff workspace'} · Secure session
          </span>
        </footer>
      </div>
    </div>
  );
}

export function OperationsDashboard({
  role,
  session,
}: {
  role: OperationsRole;
  session: PortalSession;
}) {
  const [date, setDate] = useState(businessToday());
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<{
    orders: StaffOrderList;
    report: DailyReport;
    grouped: GroupedOrders;
    requests?: BudgetRequestList;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const canDecideRequests =
    role === 'ADMIN' || session.user.permissions.includes('budgets:decide_requests');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const requests = canDecideRequests
      ? api.get<BudgetRequestList>(
          '/staff/budget-requests?status=PENDING&page=1&pageSize=100',
          session.token,
        )
      : Promise.resolve(undefined);
    Promise.all([
      api.get<StaffOrderList>(`/staff/orders?date=${date}&page=1&pageSize=100`, session.token),
      api.get<DailyReport>(`/staff/reports/daily?date=${date}`, session.token),
      api.get<GroupedOrders>(`/staff/orders/grouped?date=${date}`, session.token),
      requests,
    ])
      .then(([orders, report, grouped, pendingRequests]) => {
        if (active)
          setData({
            orders,
            report,
            grouped,
            ...(pendingRequests ? { requests: pendingRequests } : {}),
          });
      })
      .catch((reason: unknown) => {
        if (active)
          setError(
            reason instanceof Error ? reason.message : 'Unable to load the operations dashboard.',
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [date, refresh, session.token, canDecideRequests]);

  if (loading) return <LoadingPage title="Loading operations" />;
  if (error || !data)
    return (
      <ErrorPanel
        message={error || 'Operations data is unavailable.'}
        onRetry={() => setRefresh((value) => value + 1)}
      />
    );

  const activeOrders = data.orders.data.filter((order) => order.status !== 'CANCELLED');
  const confirmed = activeOrders.filter((order) => order.status === 'CONFIRMED').length;
  const collected = activeOrders.filter((order) => order.status === 'COLLECTED').length;
  const delivered = activeOrders.filter((order) => order.status === 'DELIVERED').length;
  const pendingRequests = data.requests?.data.length ?? 0;
  const isAdmin = role === 'ADMIN';

  return (
    <div className="page-stack">
      <div className="page-heading operations-heading">
        <div>
          <div className="eyebrow">{isAdmin ? 'ADMINISTRATION' : 'SERVICE OPERATIONS'}</div>
          <h1>{isAdmin ? 'Good to see you' : 'Today’s operations'}</h1>
          <p className="muted">
            A live view of meal service, order progress and the team’s workload.
          </p>
        </div>
        <div className="heading-actions">
          <label className="date-filter">
            Service date
            <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </label>
          <button className="button subtle" onClick={() => setRefresh((value) => value + 1)}>
            <RefreshCw size={16} /> Refresh
          </button>
        </div>
      </div>
      <section className="operations-metric-grid" aria-label="Operations summary">
        <MetricCard
          label="Orders today"
          value={String(activeOrders.length)}
          icon={<ShoppingBag size={18} />}
          tone="green"
          detail={`${data.grouped.locations.length} service locations`}
        />
        <MetricCard
          label="Awaiting collection"
          value={String(confirmed)}
          icon={<Clock3 size={18} />}
          tone="amber"
          detail="Confirmed orders"
        />
        <MetricCard
          label="In progress"
          value={String(collected)}
          icon={<Coffee size={18} />}
          tone="blue"
          detail="Collected from vendors"
        />
        <MetricCard
          label="Delivered"
          value={String(delivered)}
          icon={<CheckCircle2 size={18} />}
          tone="violet"
          detail={data.report.dailyTotal.amountFormatted}
        />
      </section>
      <section className="operations-content-grid">
        <article className="card">
          <div className="card-heading">
            <div>
              <div className="eyebrow">SERVICE SNAPSHOT</div>
              <h2>Orders by location</h2>
            </div>
            <Link className="small-link" to={isAdmin ? '/admin/orders' : '/staff/orders'}>
              Open order desk <ArrowRight size={14} />
            </Link>
          </div>
          {data.grouped.locations.length ? (
            <div className="location-summary-list">
              {data.grouped.locations.map((group) => (
                <div className="location-summary" key={group.location.id}>
                  <div className="location-summary-top">
                    <span className="location-symbol">
                      <Utensils size={17} />
                    </span>
                    <div>
                      <strong>{group.location.name}</strong>
                      <span>
                        {group.teacherCount} teachers · {group.orders.length} orders
                      </span>
                    </div>
                    <b>{group.total.amountFormatted}</b>
                  </div>
                  <div className="item-quantity-list">
                    {group.itemSummary.map((item) => (
                      <span key={item.name}>
                        {item.name}
                        <b>× {item.quantity}</b>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyPanel
              title="No orders for this date"
              text="Confirmed meal orders will appear here."
            />
          )}
        </article>
        <article className="card operations-side-card">
          <div className="card-heading">
            <div>
              <div className="eyebrow">DAILY TOTAL</div>
              <h2>Service value</h2>
            </div>
            <div className="round-icon mint">
              <TrendingUp size={19} />
            </div>
          </div>
          <div className="report-total">{data.report.dailyTotal.amountFormatted}</div>
          <span className="muted">
            Across {activeOrders.length} active orders on {formatDate(date)}.
          </span>
          <div className="report-location-lines">
            {data.report.locations.map((row) => (
              <div key={row.location.id}>
                <span>
                  {row.location.name}
                  <small>{row.orderCount} orders</small>
                </span>
                <strong>{row.total.amountFormatted}</strong>
              </div>
            ))}
          </div>
          <Link className="button subtle full" to={isAdmin ? '/admin/reports' : '/staff/reports'}>
            View daily report <ArrowRight size={15} />
          </Link>
        </article>
      </section>
      {canDecideRequests && (
        <section className="card pending-request-banner">
          <span className="request-banner-icon">
            <Wallet size={19} />
          </span>
          <div>
            <strong>
              {pendingRequests
                ? `${pendingRequests} budget ${pendingRequests === 1 ? 'request needs' : 'requests need'} a decision`
                : 'Budget request queue is clear'}
            </strong>
            <span>
              {pendingRequests
                ? 'Review requests and record a decision note for each teacher.'
                : 'New requests will appear here when teachers ask for an adjustment.'}
            </span>
          </div>
          <Link
            className="button subtle"
            to={isAdmin ? '/admin/budget-requests' : '/staff/budget-requests'}
          >
            Review queue <ArrowRight size={15} />
          </Link>
        </section>
      )}
      <section className="card orders-preview-card">
        <div className="card-heading">
          <div>
            <div className="eyebrow">ORDER FLOW</div>
            <h2>Recent orders</h2>
          </div>
          <Link className="small-link" to={isAdmin ? '/admin/orders' : '/staff/orders'}>
            Manage all orders <ArrowRight size={14} />
          </Link>
        </div>
        <OrdersTable orders={data.orders.data.slice(0, 6)} canManage={canManageOrders(session)} />
      </section>
    </div>
  );
}

export function StaffOrdersPage({
  role,
  session,
}: {
  role: OperationsRole;
  session: PortalSession;
}) {
  const [date, setDate] = useState(businessToday());
  const [status, setStatus] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [orders, setOrders] = useState<StaffOrderList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [busyOrder, setBusyOrder] = useState<number | null>(null);
  const [actualCosts, setActualCosts] = useState<Record<number, string>>({});
  const [costNotes, setCostNotes] = useState<Record<number, string>>({});
  const canManage = canManageOrders(session);
  const isAdmin = role === 'ADMIN';

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const query = new URLSearchParams({ date, page: '1', pageSize: '100' });
    if (status) query.set('status', status);
    api
      .get<StaffOrderList>(`/staff/orders?${query.toString()}`, session.token)
      .then((result) => {
        if (active) setOrders(result);
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Unable to load orders.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [date, status, refresh, session.token]);

  async function updateStatus(order: StaffOrder, nextStatus: 'COLLECTED' | 'DELIVERED') {
    setBusyOrder(order.id);
    setActionError('');
    setActionMessage('');
    const enteredCost = actualCosts[order.id]?.trim() ?? '';
    const actualPaisa = enteredCost ? Math.round(Number(enteredCost) * 100) : undefined;
    const note = costNotes[order.id]?.trim() ?? '';
    if (
      nextStatus === 'DELIVERED' &&
      enteredCost &&
      (!Number.isFinite(actualPaisa) || actualPaisa! < 0)
    ) {
      setBusyOrder(null);
      setActionError('Enter a valid non-negative actual cost.');
      return;
    }
    if (
      nextStatus === 'DELIVERED' &&
      actualPaisa !== undefined &&
      actualPaisa > order.estimatedTotal.amountPaisa &&
      !note
    ) {
      setBusyOrder(null);
      setActionError(
        `Add a reason when actual cost is above the estimate (${order.estimatedTotal.amountFormatted}).`,
      );
      return;
    }
    try {
      await api.patch(
        `/staff/orders/${order.id}/status`,
        {
          status: nextStatus,
          ...(actualPaisa === undefined ? {} : { actualTotalPaisa: actualPaisa }),
          ...(note ? { actualCostNote: note } : {}),
        },
        session.token,
      );
      setActionMessage(`Order #${order.id} marked ${nextStatus.toLowerCase()}.`);
      setRefresh((value) => value + 1);
    } catch (reason) {
      const code = reason instanceof ApiError ? reason.code : '';
      setActionError(
        code === 'ACTUAL_COST_EXCEEDS_LIMIT'
          ? 'Actual cost cannot be more than 20% above the estimate.'
          : code === 'ACTUAL_COST_NOTE_REQUIRED'
            ? 'Add a note explaining why the actual cost is above the estimate.'
            : reason instanceof Error
              ? reason.message
              : 'The order could not be updated.',
      );
    } finally {
      setBusyOrder(null);
    }
  }

  return (
    <div className="page-stack">
      <div className="page-heading operations-heading">
        <div>
          <div className="eyebrow">{isAdmin ? 'ADMIN ORDER DESK' : 'STAFF ORDER DESK'}</div>
          <h1>Order service</h1>
          <p className="muted">
            Track collection and delivery, with optional actual-cost recording at delivery.
          </p>
        </div>
        <div className="heading-actions">
          <label className="date-filter">
            Service date
            <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </label>
          <button className="button subtle" onClick={() => setRefresh((value) => value + 1)}>
            <RefreshCw size={16} /> Refresh
          </button>
        </div>
      </div>
      <div className="order-filter-bar">
        <label>
          Status
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All active statuses</option>
            <option value="CONFIRMED">Confirmed</option>
            <option value="COLLECTED">Collected</option>
            <option value="DELIVERED">Delivered</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </label>
        <span>{orders?.meta.total ?? 0} matching orders</span>
      </div>
      {actionError && <InlineMessage tone="error" text={actionError} />}
      {actionMessage && <InlineMessage tone="success" text={actionMessage} />}
      {!canManage && (
        <InlineMessage
          tone="info"
          text="You can view today's orders. Status changes are available to accounts with the order-management permission."
        />
      )}
      {loading ? (
        <LoadingPage title="Loading order desk" />
      ) : error ? (
        <ErrorPanel message={error} onRetry={() => setRefresh((value) => value + 1)} />
      ) : orders?.data.length ? (
        <OrdersTable
          orders={orders.data}
          canManage={canManage}
          busyOrder={busyOrder}
          actualCosts={actualCosts}
          costNotes={costNotes}
          onActualCost={(id, value) => setActualCosts((current) => ({ ...current, [id]: value }))}
          onCostNote={(id, value) => setCostNotes((current) => ({ ...current, [id]: value }))}
          onUpdate={(order, nextStatus) => {
            void updateStatus(order, nextStatus);
          }}
        />
      ) : (
        <EmptyPanel
          title="No orders match these filters"
          text="Try another service date or status."
        />
      )}
    </div>
  );
}

export function StaffReportsPage({
  session,
  role,
}: {
  session: PortalSession;
  role: OperationsRole;
}) {
  const [date, setDate] = useState(businessToday());
  const [refresh, setRefresh] = useState(0);
  const [report, setReport] = useState<DailyReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api
      .get<DailyReport>(`/staff/reports/daily?date=${date}`, session.token)
      .then((result) => {
        if (active) setReport(result);
      })
      .catch((reason: unknown) => {
        if (active)
          setError(reason instanceof Error ? reason.message : 'Unable to load the report.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [date, refresh, session.token]);
  return (
    <div className="page-stack">
      <div className="page-heading operations-heading">
        <div>
          <div className="eyebrow">{role === 'ADMIN' ? 'ADMIN REPORTS' : 'STAFF REPORTS'}</div>
          <h1>Daily service report</h1>
          <p className="muted">
            Order totals by service location, calculated from the live order records.
          </p>
        </div>
        <label className="date-filter">
          Report date
          <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
      </div>
      {loading ? (
        <LoadingPage title="Loading daily report" />
      ) : error || !report ? (
        <ErrorPanel
          message={error || 'Report unavailable.'}
          onRetry={() => setRefresh((value) => value + 1)}
        />
      ) : (
        <>
          <section className="card report-hero">
            <span className="round-icon mint">
              <TrendingUp size={20} />
            </span>
            <div>
              <div className="eyebrow">SERVICE TOTAL · {formatDate(report.date)}</div>
              <strong>{report.dailyTotal.amountFormatted}</strong>
              <span>
                {report.locations.reduce((sum, row) => sum + row.orderCount, 0)} orders across{' '}
                {report.locations.length} locations
              </span>
            </div>
          </section>
          <section className="card">
            <div className="card-heading">
              <div>
                <div className="eyebrow">LOCATION BREAKDOWN</div>
                <h2>Daily totals</h2>
              </div>
              <button className="button subtle" onClick={() => setRefresh((value) => value + 1)}>
                <RefreshCw size={15} /> Refresh
              </button>
            </div>
            {report.locations.length ? (
              <div className="report-table">
                {report.locations.map((row) => (
                  <div className="report-table-row" key={row.location.id}>
                    <span className="location-symbol">
                      <Utensils size={17} />
                    </span>
                    <strong>{row.location.name}</strong>
                    <span>{row.orderCount} orders</span>
                    <b>{row.total.amountFormatted}</b>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyPanel
                title="No orders for this date"
                text="There is no service activity in the selected date."
              />
            )}
          </section>
        </>
      )}
    </div>
  );
}

export function BudgetRequestQueuePage({ session }: { session: PortalSession }) {
  const [status, setStatus] = useState('PENDING');
  const [refresh, setRefresh] = useState(0);
  const [requests, setRequests] = useState<BudgetRequestList | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyRequest, setBusyRequest] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const query = new URLSearchParams({ status, page: '1', pageSize: '100' });
    api
      .get<BudgetRequestList>(`/staff/budget-requests?${query.toString()}`, session.token)
      .then((result) => {
        if (active) setRequests(result);
      })
      .catch((reason: unknown) => {
        if (active)
          setError(reason instanceof Error ? reason.message : 'Unable to load budget requests.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [status, refresh, session.token]);

  async function decide(request: BudgetRequest, decision: 'APPROVED' | 'REJECTED') {
    const decisionNote = notes[request.id]?.trim() ?? '';
    if (!decisionNote) {
      setError('Add a decision note so the teacher can understand the outcome.');
      return;
    }
    setError('');
    setMessage('');
    setBusyRequest(request.id);
    try {
      await api.patch(
        `/staff/budget-requests/${request.id}`,
        { decision, decisionNote },
        session.token,
      );
      setMessage(`Request #${request.id} ${decision.toLowerCase()} with a decision note.`);
      setRefresh((value) => value + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The request could not be decided.');
    } finally {
      setBusyRequest(null);
    }
  }

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">BUDGET OVERSIGHT</div>
          <h1>Teacher requests</h1>
          <p className="muted">
            Review additional budget requests and leave a clear decision note for each teacher.
          </p>
        </div>
        <button className="button subtle" onClick={() => setRefresh((value) => value + 1)}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      <div className="order-filter-bar">
        <label>
          Status
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="WITHDRAWN">Withdrawn</option>
          </select>
        </label>
        <span>{requests?.meta.total ?? 0} requests</span>
      </div>
      {error && <InlineMessage tone="error" text={error} />}
      {message && <InlineMessage tone="success" text={message} />}
      {loading ? (
        <LoadingPage title="Loading budget requests" />
      ) : requests?.data.length ? (
        <div className="request-card-list">
          {requests.data.map((request) => (
            <article className="card budget-request-card" key={request.id}>
              <div className="request-card-top">
                <div>
                  <span className="request-id">REQUEST #{request.id}</span>
                  <h2>Teacher #{request.teacherId}</h2>
                  <p>
                    Budget period #{request.budgetPeriodId} · submitted{' '}
                    {formatDateTime(request.createdAt)}
                  </p>
                </div>
                <StatusBadge status={request.status} />
              </div>
              <div className="request-amount-row">
                <span>Requested amount</span>
                <strong>{request.requestedAmount.amountFormatted}</strong>
              </div>
              <div className="request-reason">
                <span>Teacher’s reason</span>
                <p>{request.reason}</p>
              </div>
              {request.status === 'PENDING' ? (
                <div className="request-decision">
                  <label>
                    Decision note
                    <textarea
                      maxLength={500}
                      value={notes[request.id] ?? ''}
                      onChange={(event) =>
                        setNotes((current) => ({ ...current, [request.id]: event.target.value }))
                      }
                      placeholder="Explain why this request is approved or declined"
                    />
                  </label>
                  <div className="request-decision-actions">
                    <button
                      className="button primary"
                      disabled={busyRequest === request.id}
                      onClick={() => void decide(request, 'APPROVED')}
                    >
                      <Check size={16} /> Approve request
                    </button>
                    <button
                      className="button danger-outline"
                      disabled={busyRequest === request.id}
                      onClick={() => void decide(request, 'REJECTED')}
                    >
                      <X size={16} /> Decline
                    </button>
                  </div>
                </div>
              ) : (
                <div className="decision-note">
                  <strong>Decision note</strong>
                  <span>{request.decisionNote || 'No note was recorded.'}</span>
                </div>
              )}
            </article>
          ))}
        </div>
      ) : (
        <EmptyPanel
          title="No requests in this queue"
          text={
            status === 'PENDING'
              ? 'Pending teacher budget requests will appear here.'
              : 'There are no requests with this status.'
          }
        />
      )}
    </div>
  );
}

function OrdersTable({
  orders,
  canManage,
  busyOrder,
  actualCosts,
  costNotes,
  onActualCost,
  onCostNote,
  onUpdate,
}: {
  orders: StaffOrder[];
  canManage: boolean;
  busyOrder?: number | null;
  actualCosts?: Record<number, string>;
  costNotes?: Record<number, string>;
  onActualCost?: (id: number, value: string) => void;
  onCostNote?: (id: number, value: string) => void;
  onUpdate?: (order: StaffOrder, status: 'COLLECTED' | 'DELIVERED') => void;
}) {
  return (
    <div className="operations-order-list">
      {orders.map((order) => (
        <article className="operations-order-row" key={order.id}>
          <div className="operations-order-main">
            <div className="order-id-mark">#{order.id}</div>
            <div className="operations-order-copy">
              <div className="operations-order-heading">
                <strong>{order.foodLocation.name}</strong>
                <StatusBadge status={order.status} />
              </div>
              <span>
                {order.teacher.fullName} ·{' '}
                {order.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')}
              </span>
              <small>{formatDateTime(order.confirmedAt)}</small>
            </div>
            <div className="operations-order-total">
              <span>Estimate</span>
              <strong>{order.estimatedTotal.amountFormatted}</strong>
              {order.actualTotal && <small>Actual {order.actualTotal.amountFormatted}</small>}
            </div>
          </div>
          {order.status === 'COLLECTED' && canManage && (
            <div className="delivery-cost-controls">
              <label>
                Actual cost (৳)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Optional"
                  value={actualCosts?.[order.id] ?? ''}
                  onChange={(event) => onActualCost?.(order.id, event.target.value)}
                />
              </label>
              <label>
                Cost reason, if above estimate
                <input
                  maxLength={500}
                  placeholder="Required only when higher"
                  value={costNotes?.[order.id] ?? ''}
                  onChange={(event) => onCostNote?.(order.id, event.target.value)}
                />
              </label>
              <button
                className="button primary small-button"
                disabled={busyOrder === order.id}
                onClick={() => onUpdate?.(order, 'DELIVERED')}
              >
                {busyOrder === order.id ? 'Saving…' : 'Mark delivered'} <ArrowRight size={14} />
              </button>
            </div>
          )}
          {order.status === 'CONFIRMED' && canManage && (
            <div className="order-action-strip">
              <span>
                <Clock3 size={14} /> Ready for collection
              </span>
              <button
                className="button subtle small-button"
                disabled={busyOrder === order.id}
                onClick={() => onUpdate?.(order, 'COLLECTED')}
              >
                {busyOrder === order.id ? 'Saving…' : 'Mark collected'} <ArrowRight size={14} />
              </button>
            </div>
          )}
        </article>
      ))}
    </div>
  );
}

function MetricCard({
  label,
  value,
  icon,
  tone,
  detail,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  tone: string;
  detail: string;
}) {
  return (
    <article className="card operations-metric-card">
      <div className={`metric-icon ${tone}`}>{icon}</div>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

function StatusBadge({ status }: { status: string }) {
  const label: Record<string, string> = {
    CONFIRMED: 'Confirmed',
    COLLECTED: 'Collected',
    DELIVERED: 'Delivered',
    CANCELLED: 'Cancelled',
    PENDING: 'Pending',
    APPROVED: 'Approved',
    REJECTED: 'Rejected',
    WITHDRAWN: 'Withdrawn',
  };
  return (
    <span className={`status-badge ${status.toLowerCase()}`}>
      <span />
      {label[status] ?? status}
    </span>
  );
}

function LoadingPage({ title }: { title: string }) {
  return (
    <div className="loading-page" role="status">
      <span className="spinner" />
      <strong>{title}</strong>
      <span>Fetching current information securely.</span>
    </div>
  );
}

function ErrorPanel({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="error-panel" role="alert">
      <div className="error-icon">
        <AlertCircle size={20} />
      </div>
      <div>
        <strong>We couldn’t load this information</strong>
        <span>{message}</span>
      </div>
      <button className="button subtle" onClick={onRetry}>
        <RefreshCw size={15} /> Try again
      </button>
    </div>
  );
}

function InlineMessage({ tone, text }: { tone: 'error' | 'success' | 'info'; text: string }) {
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'info' ? ShieldCheck : AlertCircle;
  return (
    <div className={`operations-notice ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon size={17} />
      <span>{text}</span>
    </div>
  );
}

function EmptyPanel({ title, text }: { title: string; text: string }) {
  return (
    <div className="operations-empty">
      <span>
        <ArrowDownRight size={18} />
      </span>
      <strong>{title}</strong>
      <p>{text}</p>
    </div>
  );
}

function canManageOrders(session: PortalSession) {
  return session.user.role === 'ADMIN' || session.user.permissions.includes('orders:manage_status');
}

function businessToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${value}T12:00:00+06:00`));
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}
