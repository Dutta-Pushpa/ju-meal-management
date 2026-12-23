import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bell,
  CalendarClock,
  Check,
  CircleHelp,
  Clock3,
  Coffee,
  CreditCard,
  Home,
  LogOut,
  Menu as MenuIcon,
  Minus,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  UserRound,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import { api, ApiError } from './api';
import './styles.css';

export interface SessionUser {
  id: number;
  fullName: string;
  email: string;
  role: string;
  designation?: string | null;
}
interface Session {
  token: string;
  user: SessionUser;
}
interface Money {
  amountPaisa: number;
  amountFormatted: string;
}
interface MenuCustomizationOption {
  key: string;
  label?: string;
  choices: string[];
}
interface DashboardMenuItem {
  id: number;
  name: string;
  description: string | null;
  category: string | null;
  price: Money;
  customizationOptions: MenuCustomizationOption[];
}
interface Restaurant {
  id: number;
  name: string;
  nameBn: string | null;
  description: string | null;
  menu: DashboardMenuItem[];
}
interface MealOrder {
  id: number;
  orderDate: string;
  status: 'CONFIRMED' | 'COLLECTED' | 'DELIVERED' | 'CANCELLED';
  foodLocation: { id: number; name: string };
  total: Money;
  confirmedAt: string;
  items: Array<{ id: number; name: string; quantity: number; unitPrice: Money; lineTotal: Money }>;
}
interface Transaction {
  id: number;
  entryType: string;
  amount: Money;
  reason: string | null;
  orderId: number | null;
  createdAt: string;
}
interface Dashboard {
  asOfDate: string;
  profile: {
    id: number;
    fullName: string;
    email: string;
    designation: string | null;
    department: string | null;
  };
  budget: null | {
    period: { id: number; name: string; startsOn: string; endsOn: string };
    allocated: Money;
    spent: Money;
    remaining: Money;
    utilizationPercent: number;
    isLow: boolean;
  };
  ordering: {
    date: string;
    cutoffTime: string;
    timezone: string;
    isOpenToday: boolean;
    nextOrderDate: string | null;
  };
  todayOrders: MealOrder[];
  restaurants: Restaurant[];
  recentTransactions: Transaction[];
  recentOrders: MealOrder[];
}
interface LedgerResponse {
  data: Transaction[];
  meta: { total: number; page: number; perPage: number };
}
interface OrderResponse {
  data: MealOrder[];
  meta: { total: number; page: number; pageSize: number };
}
interface BudgetResponse {
  period: { id: number; name: string; startsOn: string; endsOn: string };
  allocated: Money;
  spent: Money;
  refunded: Money;
  adjusted: Money;
  available: Money;
}

const SessionContext = createContext<{
  session: Session | null;
  setSession: (session: Session | null) => void;
}>({ session: null, setSession: () => undefined });
const useSession = () => useContext(SessionContext);

function useResource<T>(path: string | null, token: string, refresh = 0) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    if (!path) {
      setLoading(false);
      return () => {
        active = false;
      };
    }
    setLoading(true);
    setError(null);
    api
      .get<T>(path, token)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((reason: unknown) => {
        if (active)
          setError(reason instanceof Error ? reason.message : 'Unable to load this information.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [path, token, refresh]);
  return { data, loading, error, reload: () => setData((current) => current) };
}

function useDashboard() {
  const { session } = useSession();
  const [refresh, setRefresh] = useState(0);
  const resource = useResource<Dashboard>(
    session ? '/teacher/dashboard' : null,
    session?.token ?? '',
    refresh,
  );
  return { ...resource, refresh: () => setRefresh((value) => value + 1) };
}

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const provider = useMemo(() => ({ session, setSession }), [session]);
  return (
    <SessionContext.Provider value={provider}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        {session ? (
          <Route path="/" element={<AppShell />}>
            <Route index element={<DashboardPage />} />
            <Route path="menu" element={<MenuPage orderMode={false} />} />
            <Route path="place-order" element={<MenuPage orderMode />} />
            <Route path="orders" element={<OrderHistoryPage />} />
            <Route path="budget" element={<BudgetPage />} />
            <Route path="support" element={<SupportPage />} />
          </Route>
        ) : (
          <Route path="*" element={<RedirectToLogin />} />
        )}
        <Route path="*" element={<RedirectToHome />} />
      </Routes>
    </SessionContext.Provider>
  );
}

function RedirectToLogin() {
  return <NavigateTo to="/login" />;
}
function RedirectToHome() {
  return <NavigateTo to="/" />;
}
function NavigateTo({ to }: { to: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    navigate(to, { replace: true });
  }, [navigate, to]);
  return null;
}

function LoginPage() {
  const { session, setSession } = useSession();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (session) navigate('/', { replace: true });
  }, [session, navigate]);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await api.post<{ accessToken: string; user: SessionUser }>('/auth/login', {
        email,
        password,
      });
      if (result.user.role !== 'TEACHER')
        throw new Error(
          'This portal is for teacher accounts. Please sign in through your staff portal.',
        );
      setSession({ token: result.accessToken, user: result.user });
      navigate('/', { replace: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login-wrap">
      <section className="login-brand">
        <div className="brand-mark">
          <Utensils size={25} />
        </div>
        <span>JU MEALS</span>
        <p>
          Meal management,
          <br />
          made simple.
        </p>
        <div className="login-note">
          <ShieldCheck size={18} /> Your account and meal activity stay private.
        </div>
      </section>
      <section className="login-card">
        <div className="eyebrow">TEACHER PORTAL</div>
        <h1>Welcome back</h1>
        <p className="muted">Sign in to manage your meals and weekly budget.</p>
        <form
          onSubmit={(event) => {
            void submit(event);
          }}
          className="form-stack"
        >
          <label>
            Email address
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="name@juniv.edu"
            />
          </label>
          <label>
            Password
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Enter your password"
            />
          </label>
          {error && (
            <div className="inline-error" role="alert">
              <AlertCircle size={17} />
              {error}
            </div>
          )}
          <button className="button primary full" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={17} />
          </button>
        </form>
        <p className="login-foot">Access is limited to your own teacher account.</p>
      </section>
    </main>
  );
}

const navigation = [
  { to: '/', label: 'Overview', icon: Home, end: true },
  { to: '/menu', label: 'Browse menu', icon: Search },
  { to: '/place-order', label: 'Place order', icon: ShoppingBag },
  { to: '/orders', label: 'Order history', icon: Clock3 },
  { to: '/budget', label: 'Budget details', icon: Wallet },
  { to: '/support', label: 'Support', icon: CircleHelp },
];

function AppShell() {
  const { session, setSession } = useSession();
  const [mobileOpen, setMobileOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);
  async function logout() {
    try {
      await api.post('/auth/logout', {}, session?.token);
    } catch {
      /* Expired session is already unusable. */
    }
    setSession(null);
    navigate('/login', { replace: true });
  }
  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`}>
        <Link className="brand" to="/">
          <span className="brand-mark">
            <Utensils size={21} />
          </span>
          <span>
            JU<span className="brand-light"> Meals</span>
            <small>TEACHER PORTAL</small>
          </span>
        </Link>
        <div className="nav-label">WORKSPACE</div>
        <nav aria-label="Teacher navigation" className="side-nav">
          {navigation.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
            >
              <Icon size={18} strokeWidth={1.9} />
              <span>{label}</span>
              {to === '/orders' && (
                <span className="nav-arrow">
                  <ArrowRight size={14} />
                </span>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="privacy-card">
            <ShieldCheck size={17} />
            <div>
              <strong>Private workspace</strong>
              <span>Your meals &amp; budget are visible only to you.</span>
            </div>
          </div>
          <button
            onClick={() => {
              void logout();
            }}
            className="nav-link logout-button"
          >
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
            <strong>
              {navigation.find((item) => item.to === location.pathname)?.label ??
                (location.pathname === '/' ? 'Overview' : 'Teacher portal')}
            </strong>
          </div>
          <div className="topbar-right">
            <span className="today-label">
              <CalendarClock size={16} />{' '}
              {new Intl.DateTimeFormat('en-GB', {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
              }).format(new Date())}
            </span>
            <div className="top-avatar" aria-label={`Signed in as ${session?.user.fullName}`}>
              {initials(session?.user.fullName ?? 'Teacher')}
            </div>
          </div>
        </header>
        <main className="page-content">
          <Outlet />
        </main>
        <footer className="footer">
          <span>JU Meal Management System</span>
          <span>Teacher workspace · Secure session</span>
        </footer>
      </div>
    </div>
  );
}

function DashboardPage() {
  const { session } = useSession();
  const { data, loading, error, refresh } = useDashboard();
  const [editingDepartment, setEditingDepartment] = useState(false);
  const [department, setDepartment] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState('');
  useEffect(() => {
    setDepartment(data?.profile.department ?? '');
  }, [data?.profile.department]);
  if (loading) return <LoadingPage title="Loading your dashboard" />;
  if (error || !data)
    return <ErrorPanel message={error ?? 'Dashboard data is unavailable.'} onRetry={refresh} />;
  async function saveDepartment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProfileBusy(true);
    setProfileError('');
    try {
      await api.patch(
        '/teacher/profile',
        { department: department.trim() || null },
        session?.token,
      );
      setEditingDepartment(false);
      refresh();
    } catch (reason) {
      setProfileError(reason instanceof Error ? reason.message : 'Unable to update profile.');
    } finally {
      setProfileBusy(false);
    }
  }
  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">TEACHER DASHBOARD</div>
          <h1>
            Good {greeting()}, {data.profile.fullName.split(' ')[0]}
          </h1>
          <p className="muted">Here’s your meal activity for {formatDate(data.asOfDate)}.</p>
        </div>
        <button className="button subtle" onClick={refresh}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      {data.budget?.isLow && (
        <div className="alert-banner warning" role="status">
          <div className="alert-symbol">
            <Bell size={19} />
          </div>
          <div>
            <strong>Your weekly meal budget is running low</strong>
            <span>
              {data.budget.remaining.amountFormatted} remains from{' '}
              {data.budget.allocated.amountFormatted}. Review your balance before placing another
              order.
            </span>
          </div>
          <Link to="/budget" className="alert-link">
            Budget details <ArrowRight size={15} />
          </Link>
        </div>
      )}
      {!data.budget && (
        <div className="alert-banner info">
          <div className="alert-symbol">
            <CircleHelp size={18} />
          </div>
          <div>
            <strong>No active weekly budget period</strong>
            <span>
              Your dashboard will show budget details when an administrator assigns an active period
              for today.
            </span>
          </div>
          <Link to="/support" className="alert-link">
            Get help <ArrowRight size={15} />
          </Link>
        </div>
      )}
      <section className="overview-grid">
        <article className="card profile-card">
          <div className="card-heading">
            <div>
              <div className="eyebrow">YOUR PROFILE</div>
              <h2>Teacher details</h2>
            </div>
            <UserRound className="heading-icon" size={19} />
          </div>
          <div className="profile-person">
            <div className="profile-avatar">{initials(data.profile.fullName)}</div>
            <div>
              <strong>{data.profile.fullName}</strong>
              <span>{data.profile.designation || 'Designation not provided'}</span>
            </div>
          </div>
          <div className="profile-details">
            <div>
              <span>Department</span>
              <strong>{data.profile.department || <span className="not-set">Not set</span>}</strong>
            </div>
            <div>
              <span>Email address</span>
              <strong className="email-text">{data.profile.email}</strong>
            </div>
          </div>
          {editingDepartment ? (
            <form
              className="inline-profile-form"
              onSubmit={(event) => {
                void saveDepartment(event);
              }}
            >
              <label htmlFor="department">Department</label>
              <div className="inline-input">
                <input
                  id="department"
                  maxLength={200}
                  value={department}
                  onChange={(event) => setDepartment(event.target.value)}
                  placeholder="Enter your department"
                />
                <button
                  className="icon-button save-icon"
                  aria-label="Save department"
                  disabled={profileBusy}
                >
                  <Check size={17} />
                </button>
                <button
                  className="icon-button"
                  type="button"
                  aria-label="Cancel"
                  onClick={() => setEditingDepartment(false)}
                >
                  <X size={17} />
                </button>
              </div>
              {profileError && <span className="field-error">{profileError}</span>}
            </form>
          ) : (
            <button className="text-button profile-edit" onClick={() => setEditingDepartment(true)}>
              Update department <ArrowRight size={14} />
            </button>
          )}
        </article>
        <article className="card budget-card">
          <div className="card-heading">
            <div>
              <div className="eyebrow">WEEKLY BUDGET</div>
              <h2>{data.budget?.period.name ?? 'Current period'}</h2>
            </div>
            <div className="round-icon mint">
              <Wallet size={19} />
            </div>
          </div>
          {data.budget ? (
            <>
              <div className="budget-main">
                <div>
                  <span>Available balance</span>
                  <strong>{data.budget.remaining.amountFormatted}</strong>
                </div>
                <div className="budget-period">
                  {formatDate(data.budget.period.startsOn, false)} –{' '}
                  {formatDate(data.budget.period.endsOn, false)}
                </div>
              </div>
              <div className="progress-meta">
                <span>Spent {data.budget.spent.amountFormatted}</span>
                <span>{data.budget.utilizationPercent}% used</span>
              </div>
              <div
                className="progress-track"
                role="progressbar"
                aria-label="Weekly budget utilization"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={data.budget.utilizationPercent}
              >
                <div
                  className={`progress-value ${data.budget.isLow ? 'danger' : ''}`}
                  style={{ width: `${data.budget.utilizationPercent}%` }}
                />
              </div>
              <div className="budget-foot">
                <span>Total allocated</span>
                <strong>{data.budget.allocated.amountFormatted}</strong>
                <Link to="/budget" aria-label="View budget details">
                  <ArrowRight size={17} />
                </Link>
              </div>
            </>
          ) : (
            <EmptyInline
              title="Budget not available"
              body="No active allocation covers today."
              link="/support"
              linkText="Get help"
            />
          )}
        </article>
        <article className="card deadline-card">
          <div className="card-heading">
            <div>
              <div className="eyebrow">ORDERING WINDOW</div>
              <h2>Today’s deadline</h2>
            </div>
            <div className={`round-icon ${data.ordering.isOpenToday ? 'mint' : 'sand'}`}>
              <Clock3 size={19} />
            </div>
          </div>
          <div className="deadline-time">
            {data.ordering.cutoffTime}
            <small>{data.ordering.timezone}</small>
          </div>
          <div className={`deadline-status ${data.ordering.isOpenToday ? 'open' : 'closed'}`}>
            <span className="status-dot" />
            {data.ordering.isOpenToday ? 'Ordering is open' : 'Today’s ordering is closed'}
          </div>
          <div className="deadline-next">
            {data.ordering.isOpenToday
              ? 'Place your order before the daily cutoff.'
              : data.ordering.nextOrderDate
                ? `Next ordering day: ${formatDate(data.ordering.nextOrderDate)}.`
                : 'No ordering day is currently available.'}
          </div>
          <Link className="deadline-link" to={data.ordering.isOpenToday ? '/place-order' : '/menu'}>
            {data.ordering.isOpenToday ? 'Place an order' : 'Browse the menu'}{' '}
            <ArrowRight size={15} />
          </Link>
        </article>
      </section>
      <section className="stat-row" aria-label="Today's meal activity">
        <div className="stat-card">
          <div className="stat-icon soft-green">
            <ShoppingBag size={17} />
          </div>
          <div>
            <span>Today’s orders</span>
            <strong>{data.todayOrders.length}</strong>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-icon soft-blue">
            <Utensils size={17} />
          </div>
          <div>
            <span>Restaurants available</span>
            <strong>{data.restaurants.length}</strong>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-icon soft-sand">
            <CreditCard size={17} />
          </div>
          <div>
            <span>Recent transactions</span>
            <strong>{data.recentTransactions.length}</strong>
          </div>
        </div>
        <div className="stat-card stat-period">
          <div className="stat-icon soft-violet">
            <CalendarClock size={17} />
          </div>
          <div>
            <span>Budget period</span>
            <strong>{data.budget?.period.name ?? 'Unavailable'}</strong>
          </div>
        </div>
      </section>
      <section className="content-grid">
        <article className="card">
          <div className="card-heading">
            <div>
              <div className="eyebrow">MEAL ACTIVITY</div>
              <h2>Today’s orders</h2>
            </div>
            <Link to="/orders" className="small-link">
              Order history <ArrowRight size={14} />
            </Link>
          </div>
          {data.todayOrders.length ? (
            <div className="order-list">
              {data.todayOrders.map((order) => (
                <OrderRow key={order.id} order={order} />
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<ShoppingBag size={20} />}
              title="No orders for today"
              body="Your orders will appear here after checkout."
              action="Browse menu"
              to="/menu"
            />
          )}
        </article>
        <article className="card reminders-card">
          <div className="card-heading">
            <div>
              <div className="eyebrow">UP NEXT</div>
              <h2>Reminders</h2>
            </div>
            <Bell className="heading-icon" size={18} />
          </div>
          <div className="reminder-item">
            <div className="reminder-icon">
              <Clock3 size={17} />
            </div>
            <div>
              <strong>
                {data.ordering.isOpenToday ? 'Ordering closes today' : 'Next ordering window'}
              </strong>
              <span>
                {data.ordering.isOpenToday
                  ? `Submit before ${data.ordering.cutoffTime} (${data.ordering.timezone}).`
                  : data.ordering.nextOrderDate
                    ? `${formatDate(data.ordering.nextOrderDate)} · ${data.ordering.cutoffTime}.`
                    : 'No upcoming ordering deadline is configured.'}
              </span>
            </div>
          </div>
          {data.budget && (
            <div className="reminder-item">
              <div className={`reminder-icon ${data.budget.isLow ? 'red' : ''}`}>
                <Wallet size={17} />
              </div>
              <div>
                <strong>{data.budget.isLow ? 'Balance needs attention' : 'Budget balance'}</strong>
                <span>
                  {data.budget.remaining.amountFormatted} of {data.budget.allocated.amountFormatted}{' '}
                  is available for this period.
                </span>
              </div>
            </div>
          )}
          <Link to="/support" className="support-note">
            <CircleHelp size={16} />
            <span>Need help with an order or allocation?</span>
            <ArrowRight size={15} />
          </Link>
        </article>
      </section>
      <section className="content-grid lower-grid">
        <article className="card">
          <div className="card-heading">
            <div>
              <div className="eyebrow">AVAILABLE TODAY</div>
              <h2>Restaurants &amp; menus</h2>
            </div>
            <Link to="/menu" className="small-link">
              Browse all <ArrowRight size={14} />
            </Link>
          </div>
          {data.restaurants.length ? (
            <div className="restaurant-list">
              {data.restaurants.slice(0, 4).map((restaurant) => (
                <div className="restaurant-card" key={restaurant.id}>
                  <div className="restaurant-mark">
                    <Coffee size={19} />
                  </div>
                  <div className="restaurant-info">
                    <strong>{restaurant.name}</strong>
                    <span>
                      {restaurant.menu.length
                        ? `${restaurant.menu.length} available ${restaurant.menu.length === 1 ? 'item' : 'items'}`
                        : 'No available menu items'}
                    </span>
                    {restaurant.menu.slice(0, 2).map((item) => (
                      <span className="mini-menu" key={item.id}>
                        {item.name} <b>{item.price.amountFormatted}</b>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<Utensils size={20} />}
              title="No restaurants available"
              body="There are no active restaurants at the moment."
            />
          )}
        </article>
        <article className="card">
          <div className="card-heading">
            <div>
              <div className="eyebrow">BUDGET ACTIVITY</div>
              <h2>Recent transactions</h2>
            </div>
            <Link to="/budget" className="small-link">
              See details <ArrowRight size={14} />
            </Link>
          </div>
          {data.recentTransactions.length ? (
            <div className="transaction-list">
              {data.recentTransactions.slice(0, 5).map((transaction) => (
                <TransactionRow key={transaction.id} transaction={transaction} />
              ))}
            </div>
          ) : (
            <EmptyInline
              title="No transactions yet"
              body="Budget activity will show here."
              link="/budget"
              linkText="Budget details"
            />
          )}
        </article>
      </section>
      <section className="card history-card">
        <div className="card-heading">
          <div>
            <div className="eyebrow">RECENT ACTIVITY</div>
            <h2>Order history</h2>
          </div>
          <Link to="/orders" className="small-link">
            View all orders <ArrowRight size={14} />
          </Link>
        </div>
        {data.recentOrders.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Date</th>
                  <th>Restaurant</th>
                  <th>Status</th>
                  <th className="align-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {data.recentOrders.slice(0, 4).map((order) => (
                  <tr key={order.id}>
                    <td className="order-number">#{order.id}</td>
                    <td>{formatDate(order.orderDate, false)}</td>
                    <td>{order.foodLocation.name}</td>
                    <td>
                      <StatusBadge status={order.status} />
                    </td>
                    <td className="align-right amount">{order.total.amountFormatted}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyInline
            title="Your order history is clear"
            body="Placed meal orders will appear here."
            link="/place-order"
            linkText="Place an order"
          />
        )}
      </section>
    </div>
  );
}

function MenuPage({ orderMode }: { orderMode: boolean }) {
  const { session } = useSession();
  const { data, loading, error, refresh } = useDashboard();
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [customizations, setCustomizations] = useState<Record<number, Record<string, string>>>({});
  const [orderDate, setOrderDate] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [orderError, setOrderError] = useState('');
  useEffect(() => {
    if (data && !orderDate) {
      const availableDate = data.ordering.isOpenToday ? data.asOfDate : data.ordering.nextOrderDate;
      if (typeof availableDate === 'string') setOrderDate(availableDate);
    }
  }, [data, orderDate]);
  if (loading) return <LoadingPage title="Loading restaurant menus" />;
  if (error || !data)
    return <ErrorPanel message={error ?? 'Menus are unavailable.'} onRetry={refresh} />;
  const selected = data.restaurants.flatMap((restaurant) =>
    restaurant.menu
      .filter((item) => (quantities[item.id] ?? 0) > 0)
      .map((item) => ({
        restaurant,
        item,
        quantity: quantities[item.id] ?? 0,
        customizations: customizations[item.id] ?? {},
      })),
  );
  const total = selected.reduce(
    (sum, line) => sum + line.item.price.amountPaisa * line.quantity,
    0,
  );
  const grouped = data.restaurants
    .map((restaurant) => ({
      restaurant,
      lines: selected.filter((line) => line.restaurant.id === restaurant.id),
    }))
    .filter((group) => group.lines.length > 0);
  async function submitCheckout() {
    if (!selected.length || !orderDate) return;
    setBusy(true);
    setOrderError('');
    try {
      const result = await api.post<{ checkoutId: string; replayed: boolean; orders: MealOrder[] }>(
        '/orders/checkout',
        {
          orderDate,
          idempotencyKey: crypto.randomUUID(),
          items: selected.map(({ item, quantity, customizations }) => ({
            menuItemId: item.id,
            quantity,
            notes: notes[item.id] || null,
            customizations: Object.fromEntries(
              Object.entries(customizations).filter(([, value]) => value.length > 0),
            ),
          })),
        },
        session?.token,
      );
      setConfirmation(
        `${result.orders.length} restaurant order${result.orders.length === 1 ? '' : 's'} confirmed in checkout ${result.checkoutId.slice(0, 8)}.`,
      );
      setQuantities({});
      setNotes({});
      setCustomizations({});
      setReviewing(false);
    } catch (reason) {
      const code = reason instanceof ApiError ? reason.code : '';
      setOrderError(
        code === 'BUDGET_INSUFFICIENT'
          ? 'This cart exceeds your remaining budget.'
          : reason instanceof Error
            ? reason.message
            : 'Your checkout could not be completed.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">{orderMode ? 'CHECKOUT' : 'FOOD DIRECTORY'}</div>
          <h1>{orderMode ? 'Build your meal' : 'Browse the menu'}</h1>
          <p className="muted">
            {orderMode
              ? 'Add items from any participating restaurant. They will be sent as separate vendor orders.'
              : 'Explore every participating restaurant and its available menu.'}
          </p>
        </div>
      </div>
      {confirmation && (
        <div className="alert-banner success" role="status">
          <Check size={19} /> {confirmation}{' '}
          <Link to="/orders" className="small-link">
            View order history
          </Link>
        </div>
      )}
      {orderMode && (
        <div className={`alert-banner ${data.ordering.isOpenToday ? 'info' : 'warning'}`}>
          <CalendarClock size={18} />
          <div>
            <strong>
              {data.ordering.isOpenToday
                ? 'Ordering is open today'
                : 'Choose an upcoming ordering date'}
            </strong>
            <span>
              {data.ordering.isOpenToday
                ? `Global cutoff is ${data.ordering.cutoffTime} (${data.ordering.timezone}). Each restaurant may have its own operating hours.`
                : data.ordering.nextOrderDate
                  ? `Next available date: ${formatDate(data.ordering.nextOrderDate)}.`
                  : 'No ordering dates are currently open.'}
            </span>
          </div>
        </div>
      )}
      {orderMode && (
        <section className="card date-select-card">
          <label htmlFor="order-date">Order date</label>
          <input
            id="order-date"
            type="date"
            min={data.asOfDate}
            value={orderDate}
            onChange={(event) => setOrderDate(event.target.value)}
          />
          <span>Vendor availability and budget are checked again at checkout.</span>
        </section>
      )}
      {!data.restaurants.length ? (
        <EmptyState
          icon={<Utensils size={20} />}
          title="No restaurants available"
          body="There are no active restaurants at the moment."
        />
      ) : (
        <div className={orderMode ? 'menu-layout' : 'menu-layout single-column'}>
          <section className="card menu-panel">
            <div className="card-heading menu-title">
              <div>
                <div className="eyebrow">PARTICIPATING RESTAURANTS</div>
                <h2>Menus and availability</h2>
              </div>
              <span className="menu-count">{data.restaurants.length} restaurants</span>
            </div>
            {data.restaurants.map((restaurant) => (
              <div key={restaurant.id} className="restaurant-menu-block">
                <div className="card-heading">
                  <div>
                    <h3>{restaurant.name}</h3>
                    <p className="muted">
                      {restaurant.description || 'Restaurant menu'} · Available items only
                    </p>
                  </div>
                  <span className="menu-count">{restaurant.menu.length} items</span>
                </div>
                {restaurant.menu.length ? (
                  <div className="menu-items">
                    {restaurant.menu.map((item) => (
                      <article className="menu-item" key={item.id}>
                        <div className="menu-item-symbol">
                          <Utensils size={18} />
                        </div>
                        <div className="menu-item-copy">
                          <strong>{item.name}</strong>
                          <span>{item.description || item.category || 'Menu item'}</span>
                          {item.category && <small>{item.category}</small>}
                          {orderMode && (quantities[item.id] ?? 0) > 0 && (
                            <input
                              aria-label={`Notes for ${item.name}`}
                              placeholder="Optional preparation note"
                              value={notes[item.id] ?? ''}
                              onChange={(event) =>
                                setNotes((old) => ({ ...old, [item.id]: event.target.value }))
                              }
                            />
                          )}
                          {orderMode &&
                            item.customizationOptions.map((option) => (
                              <label className="customization-field" key={option.key}>
                                {option.label || option.key}
                                <select
                                  value={customizations[item.id]?.[option.key] ?? ''}
                                  onChange={(event) =>
                                    setCustomizations((old) => ({
                                      ...old,
                                      [item.id]: {
                                        ...(old[item.id] ?? {}),
                                        [option.key]: event.target.value,
                                      },
                                    }))
                                  }
                                >
                                  <option value="">Choose…</option>
                                  {option.choices.map((choice) => (
                                    <option key={choice} value={choice}>
                                      {choice}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            ))}
                        </div>
                        <strong className="menu-price">{item.price.amountFormatted}</strong>
                        {orderMode && (
                          <div className="quantity-control">
                            <button
                              aria-label={`Remove one ${item.name}`}
                              disabled={!quantities[item.id]}
                              onClick={() =>
                                setQuantities((old) => ({
                                  ...old,
                                  [item.id]: Math.max(0, (old[item.id] ?? 0) - 1),
                                }))
                              }
                            >
                              <Minus size={14} />
                            </button>
                            <span>{quantities[item.id] ?? 0}</span>
                            <button
                              aria-label={`Add one ${item.name}`}
                              onClick={() =>
                                setQuantities((old) => ({
                                  ...old,
                                  [item.id]: (old[item.id] ?? 0) + 1,
                                }))
                              }
                            >
                              <Plus size={14} />
                            </button>
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                ) : (
                  <EmptyInline
                    title="No available items"
                    body="This restaurant has no orderable items right now."
                  />
                )}
              </div>
            ))}
          </section>
          {orderMode && (
            <aside className="card restaurant-selector">
              <div className="eyebrow">YOUR CART</div>
              {!selected.length ? (
                <p className="muted">Add items from multiple restaurants to review them here.</p>
              ) : (
                <>
                  {grouped.map(({ restaurant, lines }) => (
                    <div key={restaurant.id} className="cart-group">
                      <strong>{restaurant.name}</strong>
                      {lines.map(({ item, quantity }) => (
                        <div className="cart-line" key={item.id}>
                          <span>
                            {quantity} × {item.name}
                          </span>
                          <strong>{((item.price.amountPaisa * quantity) / 100).toFixed(2)}৳</strong>
                        </div>
                      ))}
                      <div className="cart-vendor-total">
                        Restaurant total:{' '}
                        {(
                          lines.reduce(
                            (sum, line) => sum + line.item.price.amountPaisa * line.quantity,
                            0,
                          ) / 100
                        ).toFixed(2)}
                        ৳
                      </div>
                    </div>
                  ))}
                  <div className="checkout-bar">
                    <div>
                      <span>{selected.reduce((sum, line) => sum + line.quantity, 0)} items</span>
                      <strong>৳{(total / 100).toFixed(2)}</strong>
                    </div>
                    <button
                      className="button primary"
                      disabled={busy || !orderDate}
                      onClick={() => setReviewing(true)}
                    >
                      <ShoppingCart size={17} /> Review checkout
                    </button>
                  </div>
                  <div className="checkout-hint">
                    Available budget:{' '}
                    <strong>{data.budget?.remaining.amountFormatted ?? 'Unavailable'}</strong>
                  </div>
                </>
              )}
            </aside>
          )}
        </div>
      )}
      {reviewing && (
        <div className="modal-backdrop">
          <section className="card checkout-review" role="dialog" aria-modal="true">
            <div className="card-heading">
              <div>
                <div className="eyebrow">FINAL REVIEW</div>
                <h2>Confirm your complete order</h2>
                <p className="muted">
                  Each restaurant receives its own order. Different vendor fulfillment times are
                  preserved.
                </p>
              </div>
              <button
                className="icon-button"
                onClick={() => setReviewing(false)}
                aria-label="Close review"
              >
                <X size={18} />
              </button>
            </div>
            {grouped.map(({ restaurant, lines }) => (
              <div className="review-group" key={restaurant.id}>
                <strong>{restaurant.name}</strong>
                {lines.map(({ item, quantity }) => (
                  <div className="cart-line" key={item.id}>
                    <span>
                      {quantity} × {item.name}
                    </span>
                    <strong>{((item.price.amountPaisa * quantity) / 100).toFixed(2)}৳</strong>
                  </div>
                ))}
              </div>
            ))}
            <div className="review-total">
              <span>Overall total</span>
              <strong>৳{(total / 100).toFixed(2)}</strong>
            </div>
            {orderError && (
              <div className="inline-error" role="alert">
                <AlertCircle size={17} />
                {orderError}
              </div>
            )}
            <div className="checkout-bar">
              <button className="button subtle" onClick={() => setReviewing(false)}>
                Back to cart
              </button>
              <button
                className="button primary"
                disabled={busy}
                onClick={() => void submitCheckout()}
              >
                {busy ? 'Submitting…' : 'Confirm and place orders'}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function OrderHistoryPage() {
  const { session } = useSession();
  const [filter, setFilter] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [canceling, setCanceling] = useState<number | null>(null);
  const query = filter ? `?status=${filter}&page=1&pageSize=50` : '?page=1&pageSize=50';
  const { data, loading, error } = useResource<OrderResponse>(
    `/orders/mine${query}`,
    session?.token ?? '',
    refresh,
  );
  async function cancelOrder(orderId: number) {
    setCanceling(orderId);
    setFeedback('');
    try {
      await api.post(`/orders/${orderId}/cancel`, {}, session?.token);
      setFeedback(`Order #${orderId} cancelled. The refund is included in your budget ledger.`);
      setRefresh((value) => value + 1);
    } catch (reason) {
      setFeedback(reason instanceof Error ? reason.message : 'This order cannot be cancelled.');
    } finally {
      setCanceling(null);
    }
  }
  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">YOUR MEALS</div>
          <h1>Order history</h1>
          <p className="muted">Review your meal orders and current statuses.</p>
        </div>
        <Link to="/place-order" className="button primary">
          <Plus size={17} /> New order
        </Link>
      </div>
      <section className="card history-page-card">
        <div className="history-toolbar">
          <div className="filter-label">
            <Search size={17} />
            <label htmlFor="order-filter">Filter orders</label>
          </div>
          <select
            id="order-filter"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            <option value="">All statuses</option>
            <option value="CONFIRMED">Confirmed</option>
            <option value="COLLECTED">Collected</option>
            <option value="DELIVERED">Delivered</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </div>
        {feedback && (
          <div
            className={`inline-notice ${feedback.includes('cannot') ? 'error' : 'success'}`}
            role="status"
          >
            {feedback}
          </div>
        )}
        {loading ? (
          <LoadingBlock title="Loading your orders" />
        ) : error ? (
          <ErrorPanel message={error} onRetry={() => setRefresh((value) => value + 1)} />
        ) : data?.data.length ? (
          <div className="order-history-list">
            {data.data.map((order) => (
              <article className="history-order" key={order.id}>
                <div className="history-order-top">
                  <div>
                    <span className="order-number">Order #{order.id}</span>
                    <span className="history-date">
                      {formatDate(order.orderDate)} · {order.foodLocation.name}
                    </span>
                  </div>
                  <StatusBadge status={order.status} />
                </div>
                <div className="history-order-items">
                  {order.items.map((item) => (
                    <span key={item.id}>
                      {item.quantity} × {item.name}
                    </span>
                  ))}
                </div>
                <div className="history-order-bottom">
                  <span>
                    {order.items.length} {order.items.length === 1 ? 'item' : 'items'} ·{' '}
                    {order.total.amountFormatted}
                  </span>
                  {order.status === 'CONFIRMED' && (
                    <button
                      className="text-button cancel-button"
                      disabled={canceling === order.id}
                      onClick={() => {
                        void cancelOrder(order.id);
                      }}
                    >
                      {canceling === order.id ? 'Cancelling…' : 'Cancel order'}
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<ShoppingBag size={20} />}
            title={filter ? 'No orders match this status' : 'No orders yet'}
            body={
              filter
                ? 'Try another status filter.'
                : 'Your completed and active meal orders will appear here.'
            }
            action="Browse menu"
            to="/menu"
          />
        )}
      </section>
    </div>
  );
}

function BudgetPage() {
  const { session } = useSession();
  const {
    data: dashboard,
    loading: dashboardLoading,
    error: dashboardError,
    refresh,
  } = useDashboard();
  const periodId = dashboard?.budget?.period.id;
  const budgetPath = periodId ? `/teacher/budget?period=${periodId}` : null;
  const ledgerPath = periodId
    ? `/teacher/budget/ledger?period=${periodId}&page=1&perPage=50`
    : null;
  const budget = useResource<BudgetResponse>(budgetPath, session?.token ?? '');
  const ledger = useResource<LedgerResponse>(ledgerPath, session?.token ?? '');
  const loading = dashboardLoading || (!!periodId && (budget.loading || ledger.loading));
  const error = dashboardError || budget.error || ledger.error;
  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">PERSONAL FINANCE</div>
          <h1>Budget details</h1>
          <p className="muted">Your weekly meal allocation and ledger activity.</p>
        </div>
        <button className="button subtle" onClick={refresh}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      {loading ? (
        <LoadingPage title="Loading budget details" />
      ) : error ? (
        <ErrorPanel message={error} onRetry={refresh} />
      ) : !dashboard?.budget ? (
        <EmptyState
          icon={<Wallet size={20} />}
          title="No active budget period"
          body="There is no budget period that covers today. Contact your department administrator if you think this is unexpected."
          to="/support"
          action="Get support"
        />
      ) : (
        <>
          <section className="budget-hero card">
            <div className="budget-hero-head">
              <div>
                <div className="eyebrow">ACTIVE PERIOD</div>
                <h2>{dashboard.budget.period.name}</h2>
                <p>
                  {formatDate(dashboard.budget.period.startsOn)} –{' '}
                  {formatDate(dashboard.budget.period.endsOn)}
                </p>
              </div>
              <div className="round-icon mint">
                <Wallet size={21} />
              </div>
            </div>
            <div className="budget-hero-balance">
              <span>Remaining balance</span>
              <strong>
                {budget.data?.available.amountFormatted ??
                  dashboard.budget.remaining.amountFormatted}
              </strong>
            </div>
            <div className="progress-track large">
              <div
                className={`progress-value ${dashboard.budget.isLow ? 'danger' : ''}`}
                style={{ width: `${dashboard.budget.utilizationPercent}%` }}
              />
            </div>
            <div className="progress-meta">
              <span>{dashboard.budget.utilizationPercent}% utilized</span>
              <span>
                {budget.data?.allocated.amountFormatted ??
                  dashboard.budget.allocated.amountFormatted}{' '}
                allocated
              </span>
            </div>
          </section>
          <section className="budget-metric-grid">
            <Metric
              label="Allocated this period"
              value={
                budget.data?.allocated.amountFormatted ?? dashboard.budget.allocated.amountFormatted
              }
              icon={<ArrowDownRight size={18} />}
            />
            <Metric
              label="Meal spending"
              value={budget.data?.spent.amountFormatted ?? dashboard.budget.spent.amountFormatted}
              icon={<ShoppingBag size={18} />}
            />
            <Metric
              label="Refunded"
              value={budget.data?.refunded.amountFormatted ?? '৳0.00'}
              icon={<ArrowUpRight size={18} />}
            />
            <Metric
              label="Available"
              value={
                budget.data?.available.amountFormatted ?? dashboard.budget.remaining.amountFormatted
              }
              icon={<Wallet size={18} />}
            />
          </section>
          <section className="card">
            <div className="card-heading">
              <div>
                <div className="eyebrow">APPEND-ONLY LEDGER</div>
                <h2>Recent transactions</h2>
              </div>
              <span className="muted">{ledger.data?.meta.total ?? 0} entries in this period</span>
            </div>
            {ledger.loading ? (
              <LoadingBlock title="Loading ledger" />
            ) : ledger.error ? (
              <ErrorPanel message={ledger.error} onRetry={refresh} />
            ) : ledger.data?.data.length ? (
              <div className="transaction-list ledger-list">
                {ledger.data.data.map((transaction) => (
                  <TransactionRow transaction={transaction} key={transaction.id} />
                ))}
              </div>
            ) : (
              <EmptyInline
                title="No budget activity"
                body="Your allocation, orders and refunds appear here."
              />
            )}
          </section>
          <div className="privacy-note">
            <ShieldCheck size={16} /> This budget information is private to your signed-in teacher
            account.
          </div>
        </>
      )}
    </div>
  );
}

function SupportPage() {
  const { session } = useSession();
  const { data, loading, error } = useDashboard();
  const [copied, setCopied] = useState(false);
  async function copySupportSummary() {
    const content = [
      `JU Meal Management support request`,
      `Teacher: ${data?.profile.fullName ?? session?.user.fullName ?? 'Not available'}`,
      `Email: ${data?.profile.email ?? session?.user.email ?? 'Not available'}`,
      `Account ID: ${data?.profile.id ?? session?.user.id ?? 'Not available'}`,
      `Issue: `,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">HELP CENTRE</div>
          <h1>Support</h1>
          <p className="muted">Find help with orders, weekly budgets and account details.</p>
        </div>
        <div className="round-icon mint">
          <CircleHelp size={20} />
        </div>
      </div>
      {loading && <LoadingBlock title="Loading your account details" />}
      {error && (
        <div className="inline-notice error" role="alert">
          Account details could not be loaded. You can still review the help topics below.
        </div>
      )}
      <div className="support-grid">
        <article className="card support-contact">
          <div className="support-illustration">
            <CircleHelp size={27} />
          </div>
          <div className="eyebrow">CONTACT YOUR ADMINISTRATOR</div>
          <h2>Need a hand?</h2>
          <p>
            For changes to your account, missing weekly allocations, or restaurant availability,
            contact your department’s meal-management administrator.
          </p>
          <button
            className="button primary"
            onClick={() => {
              void copySupportSummary();
            }}
          >
            <span>{copied ? <Check size={17} /> : <UserRound size={17} />}</span>
            {copied ? 'Support details copied' : 'Copy account details'}
          </button>
          <small>Paste the copied details into your university’s support channel.</small>
        </article>
        <div className="support-topics">
          <article className="card support-topic">
            <div className="topic-icon">
              <ShoppingBag size={18} />
            </div>
            <div>
              <h3>Order questions</h3>
              <p>
                Orders may be cancelled while they are confirmed and before the daily cutoff. A
                successful cancellation returns funds to your budget ledger.
              </p>
              <Link to="/orders">
                Review order history <ArrowRight size={14} />
              </Link>
            </div>
          </article>
          <article className="card support-topic">
            <div className="topic-icon">
              <Wallet size={18} />
            </div>
            <div>
              <h3>Budget questions</h3>
              <p>
                Your balance is calculated from the allocation, orders, adjustments and refunds
                recorded in the ledger.
              </p>
              <Link to="/budget">
                View budget details <ArrowRight size={14} />
              </Link>
            </div>
          </article>
          <article className="card support-topic">
            <div className="topic-icon">
              <Utensils size={18} />
            </div>
            <div>
              <h3>Restaurant and menu</h3>
              <p>
                Only currently active restaurants and available menu items can be ordered. Menu
                availability can change before checkout.
              </p>
              <Link to="/menu">
                Browse available menus <ArrowRight size={14} />
              </Link>
            </div>
          </article>
        </div>
      </div>
    </div>
  );
}

function OrderRow({ order }: { order: MealOrder }) {
  return (
    <div className="order-row">
      <div className="order-restaurant-mark">
        <Utensils size={18} />
      </div>
      <div className="order-row-copy">
        <strong>{order.foodLocation.name}</strong>
        <span>{order.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')}</span>
      </div>
      <div className="order-row-right">
        <StatusBadge status={order.status} />
        <strong>{order.total.amountFormatted}</strong>
      </div>
    </div>
  );
}
function TransactionRow({ transaction }: { transaction: Transaction }) {
  const debit = transaction.amount.amountPaisa < 0;
  return (
    <div className="transaction-row">
      <div className={`transaction-icon ${debit ? 'debit' : 'credit'}`}>
        {debit ? <ArrowDownRight size={16} /> : <ArrowUpRight size={16} />}
      </div>
      <div className="transaction-copy">
        <strong>
          {transaction.reason ||
            transaction.entryType[0]?.toUpperCase() + transaction.entryType.slice(1)}
        </strong>
        <span>
          {formatDateTime(transaction.createdAt)}
          {transaction.orderId ? ` · Order #${transaction.orderId}` : ''}
        </span>
      </div>
      <strong className={`transaction-amount ${debit ? 'negative' : 'positive'}`}>
        {transaction.amount.amountFormatted}
      </strong>
    </div>
  );
}
function StatusBadge({ status }: { status: string }) {
  const mapping: Record<string, string> = {
    CONFIRMED: 'Confirmed',
    COLLECTED: 'Collected',
    DELIVERED: 'Delivered',
    CANCELLED: 'Cancelled',
  };
  return (
    <span className={`status-badge ${status.toLowerCase()}`}>
      <span />
      {mapping[status] ?? status}
    </span>
  );
}
function Metric({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <article className="metric-card card">
      <div className="metric-icon">{icon}</div>
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}
function LoadingPage({ title }: { title: string }) {
  return (
    <div className="loading-page" role="status">
      <span className="spinner" />
      <strong>{title}</strong>
      <span>Fetching the latest information securely.</span>
    </div>
  );
}
function LoadingBlock({ title }: { title: string }) {
  return (
    <div className="loading-block" role="status">
      <span className="spinner small" />
      {title}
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
function EmptyState({
  icon,
  title,
  body,
  action,
  to,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  action?: string;
  to?: string;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{icon}</div>
      <strong>{title}</strong>
      <span>{body}</span>
      {action && to && (
        <Link className="button subtle" to={to}>
          {action} <ArrowRight size={14} />
        </Link>
      )}
    </div>
  );
}
function EmptyInline({
  title,
  body,
  link,
  linkText,
}: {
  title: string;
  body: string;
  link?: string;
  linkText?: string;
}) {
  return (
    <div className="empty-inline">
      <strong>{title}</strong>
      <span>{body}</span>
      {link && linkText && (
        <Link to={link}>
          {linkText} <ArrowRight size={13} />
        </Link>
      )}
    </div>
  );
}
function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}
function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
}
function formatDate(value: string, weekday = true) {
  const date = new Date(`${value}T12:00:00`);
  return new Intl.DateTimeFormat('en-GB', {
    ...(weekday ? { weekday: 'short' } : {}),
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}
function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export default App;
