import { useEffect, useRef, useState } from 'react';
import { api, apiWithMeta, DATA_CHANGED, dhakaClock, queryString, todayInDhaka } from './api';
import { addDays } from './format';
import { Icon } from './icons';
import { budgetNotices, deliveryNotices, teacherNotices, type Notice } from './notices';
import type {
  BudgetRequest,
  BudgetSummary,
  GroupedOrders,
  MonthlyBudgetMeta,
  Order,
  Routine,
  StaffOrder,
  User,
} from './types';

const REFRESH_MS = 2 * 60 * 1000;

/** Orders of the last 30 days that are neither delivered nor cancelled. */
export async function loadOverdue(token: string, today: string) {
  const lists = await Promise.all(
    ['CONFIRMED', 'COLLECTED'].map((status) =>
      apiWithMeta<StaffOrder[], { total: number }>(
        `/staff/orders${queryString({ from: addDays(today, -30), to: addDays(today, -1), status, pageSize: 1 })}`,
        { token },
      ),
    ),
  );
  return {
    total: lists.reduce((sum, list) => sum + list.meta.total, 0),
    latest: lists
      .flatMap((list) => list.data)
      .map((order) => order.orderDate)
      .sort()
      .at(-1),
  };
}

async function loadNotices(token: string, user: User): Promise<Notice[]> {
  const today = todayInDhaka();
  if (user.role === 'TEACHER') {
    const [budget, orders, requests, deadlines] = await Promise.all([
      api<BudgetSummary>('/teacher/budget', { token }),
      api<Order[]>('/orders/mine?pageSize=10', { token }),
      api<BudgetRequest[]>('/teacher/budget-requests?perPage=10', { token }),
      api<{ orderBy: string }>('/orders/deadlines', { token }),
    ]);
    return teacherNotices({
      budget,
      requests,
      todaysOrders: orders.filter((order) => order.orderDate === today),
      clock: dhakaClock(),
      orderBy: deadlines.orderBy,
      now: Date.now(),
    });
  }
  const admin = user.role === 'ADMIN';
  const [grouped, routine, overdue, budgets, requests] = await Promise.all([
    api<GroupedOrders>(`/staff/orders/grouped?date=${today}`, { token }),
    api<Routine>(`/delivery/routine?from=${today}&to=${today}`, { token }),
    loadOverdue(token, today),
    admin
      ? apiWithMeta<unknown, MonthlyBudgetMeta>('/staff/budgets/monthly', { token })
      : undefined,
    admin
      ? apiWithMeta<unknown, { total: number }>('/staff/budget-requests?status=pending&perPage=1', {
          token,
        })
      : undefined,
  ]);
  const open = (key: 'toCollect' | 'toDeliver') =>
    grouped.locations.reduce((sum, group) => sum + group.progress[key], 0);
  return [
    ...deliveryNotices({
      role: user.role,
      userId: user.id,
      day: routine.days[0],
      toCollect: open('toCollect'),
      toDeliver: open('toDeliver'),
      overdue,
    }),
    ...(budgets && requests ? budgetNotices(budgets.meta, requests.meta.total) : []),
  ];
}

/** Kept up to date in the background, and at once after any change made here. */
export function useNotices(token: string | undefined, user: User | undefined): Notice[] {
  const [notices, setNotices] = useState<Notice[]>([]);
  const active = Boolean(token && user && !user.mustChangePassword);
  useEffect(() => {
    setNotices([]);
    if (!active || !token || !user) return;
    let stopped = false;
    let run = 0;
    const load = () => {
      const mine = ++run;
      loadNotices(token, user)
        .then((next) => {
          if (!stopped && mine === run) setNotices(next);
        })
        // The pages report problems themselves; the bell keeps what it last knew.
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, REFRESH_MS);
    window.addEventListener(DATA_CHANGED, load);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener(DATA_CHANGED, load);
    };
  }, [token, user?.id, active]);
  return notices;
}

const ICONS = { danger: 'alert', warning: 'alert', info: 'info' } as const;

export function NoticeBell({
  notices,
  onOpen,
}: {
  notices: Notice[];
  onOpen: (view: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const urgent = notices.filter((notice) => notice.tone !== 'info').length;

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="bell" ref={box}>
      <button
        className="icon-button"
        aria-expanded={open}
        aria-label={urgent ? `Notifications, ${urgent} need attention` : 'Notifications'}
        onClick={() => setOpen(!open)}
      >
        <Icon name="bell" size={21} />
        {urgent > 0 && <span className="bell-count">{urgent}</span>}
      </button>
      {open && (
        <div className="bell-panel" role="region" aria-label="Notifications">
          <h2>Notifications</h2>
          {notices.length === 0 ? (
            <p className="bell-empty">
              <Icon name="checkCircle" size={22} />
              Nothing needs your attention.
            </p>
          ) : (
            <ul>
              {notices.map((notice) => (
                <li key={notice.id}>
                  <button
                    className={`notice notice-${notice.tone}`}
                    onClick={() => {
                      setOpen(false);
                      onOpen(notice.view);
                    }}
                  >
                    <span className="notice-icon">
                      <Icon name={ICONS[notice.tone]} size={18} />
                    </span>
                    <span>
                      <strong>{notice.title}</strong>
                      <small>{notice.detail}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
