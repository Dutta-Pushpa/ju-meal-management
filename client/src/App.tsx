import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, asMessage, setSessionProblemHandler, todayInDhaka } from './api';
import { longDate } from './format';
import type { LoginResponse, Role, User } from './types';
import { AdminBudget, AdminLocations, AdminMenus, AdminSettings, AdminUsers } from './pages/admin';
import { AccountPage, ChangePassword } from './pages/AccountPage';
import { OperationsPage } from './pages/OperationsPage';
import { OrdersPage } from './pages/OrdersPage';
import { ReportsPage } from './pages/ReportsPage';
import { RoutinePage } from './pages/RoutinePage';
import { TeacherBudget, TeacherMeals, TeacherOrders, TeacherOverview } from './pages/TeacherPages';
import { Icon, type IconName } from './icons';
import { NoticeBell, useNotices } from './NoticeBell';
import { ThemeButton } from './ThemeButton';
import { Alert, Avatar, Button, Field, Input, Select, Tabs } from './ui';

interface NavigationItem {
  id: string;
  label: string;
  icon: IconName;
  /** Items of one group stand together in the menu. */
  group: 1 | 2 | 3;
  roles: Role[];
}

/** Every page, and the roles that see it. The server enforces the same rules. */
const NAVIGATION = [
  { id: 'overview', label: 'Overview', icon: 'home', group: 1, roles: ['TEACHER'] },
  { id: 'meals', label: 'Order a meal', icon: 'meal', group: 1, roles: ['TEACHER'] },
  { id: 'my-orders', label: 'My orders', icon: 'list', group: 1, roles: ['TEACHER'] },
  { id: 'budget', label: 'My budget', icon: 'wallet', group: 1, roles: ['TEACHER'] },
  {
    id: 'operations',
    label: 'Daily operations',
    icon: 'today',
    group: 2,
    roles: ['STAFF', 'ADMIN'],
  },
  { id: 'orders', label: 'Orders', icon: 'list', group: 2, roles: ['STAFF', 'ADMIN'] },
  {
    id: 'routine',
    label: 'Delivery routine',
    icon: 'calendar',
    group: 2,
    roles: ['STAFF', 'ADMIN', 'TEACHER'],
  },
  { id: 'reports', label: 'Reports', icon: 'chart', group: 2, roles: ['STAFF', 'ADMIN'] },
  {
    id: 'monthly-budget',
    label: 'Monthly budget',
    icon: 'wallet',
    group: 3,
    roles: ['STAFF', 'ADMIN'],
  },
  { id: 'locations', label: 'Food locations', icon: 'pin', group: 3, roles: ['STAFF', 'ADMIN'] },
  { id: 'menus', label: 'Menus & prices', icon: 'book', group: 3, roles: ['STAFF', 'ADMIN'] },
  { id: 'users', label: 'Users & access', icon: 'users', group: 3, roles: ['ADMIN'] },
  { id: 'settings', label: 'Policy settings', icon: 'settings', group: 3, roles: ['ADMIN'] },
] as const satisfies readonly NavigationItem[];

type ViewId = (typeof NAVIGATION)[number]['id'] | 'account';

interface Session {
  token: string;
  user: User;
  expiresAt: string;
}

const SESSION_KEY = 'ju_meal_session';
const ROLE_NAMES: Record<Role, string> = {
  TEACHER: 'Teacher',
  STAFF: 'Meal staff',
  ADMIN: 'Administrator',
};
const ENDED = 'Your session has ended. Please sign in again.';

function readSession(stored: string | null): Session | null {
  try {
    const session = JSON.parse(stored ?? 'null') as Session | null;
    return session?.token && session.user && Date.parse(session.expiresAt) > Date.now()
      ? session
      : null;
  } catch {
    return null;
  }
}

/** The page is kept in the address, so reload and the back button work. */
function useView(): [string, (view: ViewId) => void] {
  const [view, setView] = useState(window.location.hash.slice(1));
  useEffect(() => {
    const read = () => setView(window.location.hash.slice(1));
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  return [view, (next) => (window.location.hash = next)];
}

export default function App() {
  const [session, setSession] = useState(() => readSession(localStorage.getItem(SESSION_KEY)));
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [view, setView] = useView();
  const [offline, setOffline] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [globalNotice, setGlobalNotice] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const latestSession = useRef(session);
  latestSession.current = session;
  const token = session?.token;
  const user = session?.user;
  const notices = useNotices(token, user);

  useEffect(() => {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  }, [session]);

  // Signing in or out in another tab applies here too. Otherwise two accounts
  // would be in use side by side, each overwriting the other's session.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === SESSION_KEY) setSession(readSession(event.newValue));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    setSessionProblemHandler((problem, usedToken) => {
      const current = latestSession.current;
      if (current?.token !== usedToken) return;
      if (problem === 'password') {
        setSession({ ...current, user: { ...current.user, mustChangePassword: true } });
      } else {
        setSession(null);
        setGlobalNotice(ENDED);
      }
    });
    return () => setSessionProblemHandler(undefined);
  }, []);

  // The stored user may be out of date. If the server cannot be reached the
  // session is kept: being offline is no reason to sign somebody out.
  useEffect(() => {
    if (!token) return;
    api<User>('/auth/me', { token })
      .then((fresh) =>
        setSession((current) => (current?.token === token ? { ...current, user: fresh } : current)),
      )
      .catch(() => undefined);
  }, [token]);

  useEffect(() => {
    const check = () =>
      fetch('/health')
        .then((response) => setOffline(!response.ok))
        .catch(() => setOffline(true));
    void check();
    const timer = window.setInterval(() => void check(), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  function startSession(login: LoginResponse) {
    setSession({ token: login.accessToken, user: login.user, expiresAt: login.expiresAt });
  }

  async function signIn(email: string, password: string, role: Role) {
    setGlobalNotice('');
    startSession(
      await api<LoginResponse>('/auth/login', { method: 'POST', body: { email, password, role } }),
    );
  }

  async function signOut() {
    setSession(null);
    window.location.hash = '';
    try {
      await api('/auth/logout', { token, method: 'POST', body: {} });
      setGlobalNotice('You have been signed out.');
    } catch (e) {
      const ended = e instanceof ApiError && e.status === 401;
      setGlobalNotice(
        ended
          ? 'You have been signed out.'
          : 'You are signed out on this device, but the server could not be told.',
      );
    }
  }

  if (!token || !user) {
    return (
      <AuthScreen
        mode={authMode}
        onModeChange={setAuthMode}
        onLogin={signIn}
        notice={globalNotice}
        onDismissNotice={() => setGlobalNotice('')}
        showPassword={showPassword}
        onTogglePassword={() => setShowPassword((v) => !v)}
      />
    );
  }

  if (user.mustChangePassword) {
    return (
      <main className="password-gate">
        <section className="card">
          <h1>Choose your own password</h1>
          <p>
            Hello {user.fullName}. Your current password was set by an administrator. Replace it to
            continue.
          </p>
          <ChangePassword token={token} onNewSession={startSession} />
          <Button variant="ghost" onClick={() => void signOut()}>
            Sign out
          </Button>
        </section>
      </main>
    );
  }

  const navigation = NAVIGATION.filter((item) =>
    (item.roles as readonly Role[]).includes(user.role),
  );
  const currentNav = navigation.find((item) => item.id === view);
  const page: ViewId = view === 'account' ? 'account' : (currentNav ?? navigation[0]).id;
  const open = (next: string) => {
    setMenuOpen(false);
    setView(next as ViewId);
  };
  const badge = (id: string) =>
    notices.reduce((sum, notice) => sum + (notice.view === id ? (notice.badge ?? 0) : 0), 0);
  return (
    <div className="app-shell">
      <a
        className="skip-link"
        href="#content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('content')?.focus();
        }}
      >
        Skip to the page
      </a>
      <aside className={menuOpen ? 'sidebar open' : 'sidebar'}>
        <Brand />
        <nav aria-label="Main navigation">
          {([1, 2, 3] as const).map((group) => {
            const items = navigation.filter((item) => item.group === group);
            if (!items.length) return null;
            return (
              <div className="nav-section" key={group}>
                {items.map((item) => (
                  <button
                    key={item.id}
                    aria-current={page === item.id ? 'page' : undefined}
                    className="nav-item"
                    onClick={() => open(item.id)}
                  >
                    <Icon name={item.icon} size={20} />
                    {item.label}
                    {badge(item.id) > 0 && (
                      <span className="nav-badge" title="Needs attention">
                        {badge(item.id)}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
      </aside>
      {menuOpen && (
        <button
          className="nav-shade"
          aria-label="Close the menu"
          onClick={() => setMenuOpen(false)}
        />
      )}
      <div>
        {offline && (
          <div className="offline-bar" role="alert">
            <Icon name="offline" />
            No connection to the server. What you see may be out of date.
          </div>
        )}
        <header className="topbar">
          <button
            className="icon-button menu-button"
            aria-label="Open the menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          >
            <Icon name="menu" size={24} />
          </button>
          <span className="topbar-date">{longDate(todayInDhaka())}</span>
          <ThemeButton />
          <NoticeBell notices={notices} onOpen={open} />
          <button className="account-button" onClick={() => open('account')} title="My account">
            <Avatar name={user.fullName} />
            <span>
              <strong>{user.fullName}</strong>
              <small>{ROLE_NAMES[user.role]}</small>
            </span>
          </button>
          <Button variant="secondary" onClick={() => void signOut()}>
            <Icon name="signOut" /> Sign out
          </Button>
        </header>
        <main className="page-wrap" id="content" tabIndex={-1} key={`${page}-${user.id}`}>
          {page === 'overview' && (
            <TeacherOverview token={token} user={user} onNavigate={setView} />
          )}
          {page === 'meals' && <TeacherMeals token={token} user={user} />}
          {page === 'my-orders' && <TeacherOrders token={token} />}
          {page === 'budget' && <TeacherBudget token={token} />}
          {page === 'operations' && <OperationsPage token={token} user={user} />}
          {page === 'orders' && <OrdersPage token={token} />}
          {page === 'routine' && <RoutinePage token={token} user={user} />}
          {page === 'reports' && <ReportsPage token={token} user={user} />}
          {page === 'monthly-budget' && <AdminBudget token={token} user={user} />}
          {page === 'locations' && <AdminLocations token={token} user={user} />}
          {page === 'menus' && <AdminMenus token={token} />}
          {page === 'users' && <AdminUsers token={token} sessionUser={user} />}
          {page === 'settings' && <AdminSettings token={token} />}
          {page === 'account' && (
            <AccountPage token={token} user={user} onNewSession={startSession} />
          )}
          <footer className="page-footer">
            Department of CSE, Jahangirnagar University. For help, ask the department’s meal
            administrator.
          </footer>
        </main>
      </div>
    </div>
  );
}

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark">
        <Icon name="meal" size={23} />
      </span>
      <div>
        <strong>JU Meals</strong>
        <small>Department of CSE</small>
      </div>
    </div>
  );
}

function AuthScreen({
  mode,
  onModeChange,
  onLogin,
  notice,
  onDismissNotice,
  showPassword,
  onTogglePassword,
}: {
  mode: 'login' | 'register';
  onModeChange: (mode: 'login' | 'register') => void;
  onLogin: (email: string, password: string, role: Role) => Promise<void>;
  notice: string;
  onDismissNotice: () => void;
  showPassword: boolean;
  onTogglePassword: () => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [role, setRole] = useState<Role>('TEACHER');
  const [loginRole, setLoginRole] = useState<Role>('TEACHER');
  const [adminKey, setAdminKey] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  function switchMode(newMode: 'login' | 'register') {
    setError('');
    setSuccess('');
    setPassword('');
    setConfirmPassword('');
    setAdminKey('');
    setEmail('');
    setFullName('');
    setRole('TEACHER');
    setLoginRole('TEACHER');
    onModeChange(newMode);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      if (mode === 'register') {
        if (password !== confirmPassword) throw new Error('Passwords do not match.');
        await api<User>('/auth/register', {
          method: 'POST',
          body: {
            fullName: fullName.trim(),
            email: email.trim(),
            password,
            role,
            adminKey: role !== 'TEACHER' ? adminKey.trim() : undefined,
          },
        });
        setSuccess('Account created successfully. Please sign in with your email and password.');
        setPassword('');
        setConfirmPassword('');
        setAdminKey('');
        // The account can only sign in with the role it has.
        setLoginRole(role);
        onModeChange('login');
      } else {
        await onLogin(email.trim(), password, loginRole);
      }
    } catch (e) {
      setError(asMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth-screen">
      <section className="auth-about">
        <Brand />
        <div>
          <h1>Meals for the CSE department</h1>
          <p>
            Teachers order lunch from the campus food locations and pay for it from a monthly
            budget.
          </p>
        </div>
        <small>Jahangirnagar University, Savar, Dhaka</small>
      </section>
      <section className="auth-panel">
        <ThemeButton />
        <div>
          <h2>{mode === 'login' ? 'Sign in' : 'Create an account'}</h2>
          {notice && (
            <Alert tone="info" onClose={onDismissNotice}>
              {notice}
            </Alert>
          )}
          {error && <Alert>{error}</Alert>}
          {success && <Alert tone="success">{success}</Alert>}
          <form className="form-stack" onSubmit={(e) => void submit(e)}>
            {mode === 'login' && (
              <div className="field">
                <span className="field-label">Your role</span>
                <Tabs
                  label="Account role"
                  value={loginRole}
                  onChange={setLoginRole}
                  options={[
                    { value: 'TEACHER', label: 'Teacher' },
                    { value: 'STAFF', label: 'Staff' },
                    { value: 'ADMIN', label: 'Admin' },
                  ]}
                />
              </div>
            )}
            {mode === 'register' && (
              <>
                <Field label="Full name">
                  <Input
                    autoComplete="name"
                    required
                    maxLength={200}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </Field>
                <Field label="Account role">
                  <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
                    <option value="TEACHER">Teacher</option>
                    <option value="STAFF">Staff (Operations)</option>
                    <option value="ADMIN">Administrator</option>
                  </Select>
                </Field>
                {role !== 'TEACHER' && (
                  <Field
                    label="Admin key"
                    hint="Staff and administrator accounts need the department's key."
                  >
                    <Input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="off"
                      required
                      value={adminKey}
                      onChange={(e) => setAdminKey(e.target.value)}
                    />
                  </Field>
                )}
              </>
            )}
            <Field label="University email">
              <Input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@juniv.edu"
              />
            </Field>
            <Field
              label="Password"
              hint={mode === 'register' ? 'At least 12 characters.' : undefined}
            >
              <span className="password-line">
                <Input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  required
                  minLength={mode === 'register' ? 12 : 1}
                  maxLength={72}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <Button type="button" variant="secondary" onClick={onTogglePassword}>
                  {showPassword ? 'Hide' : 'Show'}
                </Button>
              </span>
            </Field>
            {mode === 'register' && (
              <Field label="Confirm password">
                <Input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={12}
                  maxLength={72}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </Field>
            )}
            <Button block type="submit" disabled={busy}>
              {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
            </Button>
          </form>
          <div className="auth-switch">
            {mode === 'login' ? (
              <>
                No account yet?{' '}
                <button
                  type="button"
                  className="link-button"
                  onClick={() => switchMode('register')}
                >
                  Create an account
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button type="button" className="link-button" onClick={() => switchMode('login')}>
                  Sign in
                </button>
              </>
            )}
          </div>
          {import.meta.env.DEV && (
            <p className="auth-demo">
              Development version: the demo accounts are listed in the README.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
