import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { money } from './format';
import { Icon, type IconName } from './icons';
import type { Money, RoutineStaff } from './types';
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

export function Button({
  className = '',
  variant = 'primary',
  block = false,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  block?: boolean;
}) {
  return (
    <button
      {...props}
      className={`button button-${variant} ${block ? 'button-block' : ''} ${className}`.trim()}
    />
  );
}
export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`card ${className}`.trim()}>{children}</section>;
}
export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}
export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`input ${props.className ?? ''}`.trim()} />;
}
export function SearchInput({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="input-search">
      <Icon name="search" />
      <Input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`input ${props.className ?? ''}`.trim()} />;
}
export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`input textarea ${props.className ?? ''}`.trim()} />;
}
export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action && <div className="page-header-action">{action}</div>}
    </div>
  );
}

export interface Figure {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: 'good' | 'warning' | 'danger';
}
/** The key numbers of a page side by side; the most important one comes first and is larger. */
export function Figures({ items }: { items: Figure[] }) {
  return (
    <dl className="figures">
      {items.map((item) => (
        <div key={item.label} className={item.tone ? `figure-${item.tone}` : undefined}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
          {item.detail && <dd className="figure-detail">{item.detail}</dd>}
        </div>
      ))}
    </dl>
  );
}

type PillTone = 'warning' | 'info' | 'good' | 'danger' | 'neutral';
const STATUS: Record<string, { icon: IconName; tone: PillTone; label: string; teacher?: string }> =
  {
    CONFIRMED: { icon: 'bag', tone: 'warning', label: 'To collect', teacher: 'Ordered' },
    COLLECTED: { icon: 'bike', tone: 'info', label: 'To deliver', teacher: 'On its way' },
    DELIVERED: { icon: 'check', tone: 'good', label: 'Delivered' },
    CANCELLED: { icon: 'cancel', tone: 'neutral', label: 'Cancelled' },
    PENDING: { icon: 'clock', tone: 'warning', label: 'Waiting' },
    APPROVED: { icon: 'check', tone: 'good', label: 'Approved' },
    REJECTED: { icon: 'cancel', tone: 'danger', label: 'Rejected' },
    ACTIVE: { icon: 'check', tone: 'good', label: 'Active' },
    INACTIVE: { icon: 'cancel', tone: 'neutral', label: 'Inactive' },
  };
/** The same words on paper, where there is no room for a label. */
export function statusName(status: string): string {
  return STATUS[status]?.label ?? status;
}
/** Staff read an order's status as the work left to do, a teacher as where the meal is. */
export function StatusPill({
  status,
  forTeacher = false,
}: {
  status: string;
  forTeacher?: boolean;
}) {
  const { icon, tone, label, teacher } = STATUS[status] ?? {
    icon: 'info' as const,
    tone: 'neutral' as const,
    label: status,
  };
  return (
    <Pill tone={tone} icon={icon}>
      {(forTeacher && teacher) || label}
    </Pill>
  );
}
export function Pill({
  tone = 'neutral',
  icon,
  children,
}: {
  tone?: PillTone;
  icon?: IconName;
  children: ReactNode;
}) {
  return (
    <span className={`pill pill-${tone}`}>
      {icon && <Icon name={icon} size={15} />}
      {children}
    </span>
  );
}

const TOAST_MS = 6000;
const ALERT_ICONS = {
  error: 'alert',
  warning: 'alert',
  success: 'checkCircle',
  info: 'info',
} as const;
/**
 * A message in the page. A success that can be dismissed pops up in the corner
 * instead and goes away by itself; problems stay until they are dealt with.
 */
export function Alert({
  children,
  tone = 'error',
  action,
  onClose,
}: {
  children: ReactNode;
  tone?: 'error' | 'warning' | 'success' | 'info';
  action?: ReactNode;
  onClose?: () => void;
}) {
  const toast = tone === 'success' && onClose !== undefined;
  const [held, setHeld] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!toast || held) return;
    const timer = window.setTimeout(() => close.current?.(), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast, held, children]);

  const box = (
    <div
      className={`alert alert-${tone}${toast ? ' toast' : ''}`}
      // The corner itself is announced as a whole.
      role={toast ? undefined : tone === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
    >
      <Icon name={ALERT_ICONS[tone]} size={20} />
      <div>{children}</div>
      {action}
      {onClose && (
        <button className="icon-button" onClick={onClose} aria-label="Dismiss">
          <Icon name="close" size={17} />
        </button>
      )}
    </div>
  );
  const corner = toast ? document.getElementById('toasts') : null;
  return corner ? createPortal(box, corner) : box;
}
export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="loading" role="status" aria-label={label} aria-busy="true">
      <div className="skeleton-lines" aria-hidden="true">
        <span className="skeleton-line skeleton-title" />
        <span className="skeleton-line" />
        <span className="skeleton-line skeleton-short" />
        <span className="skeleton-line skeleton-medium" />
      </div>
    </div>
  );
}
export function LoadError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <Alert
      action={
        <Button variant="secondary" onClick={() => void onRetry()}>
          <Icon name="refresh" size={16} /> Try again
        </Button>
      }
    >
      {error}
    </Alert>
  );
}
export function Empty({
  title,
  detail,
  icon = 'info',
  action,
}: {
  title: string;
  detail?: string;
  icon?: IconName;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-mark">
        <Icon name={icon} size={24} />
      </span>
      <strong>{title}</strong>
      {detail && <span>{detail}</span>}
      {action}
    </div>
  );
}

const TITLES = /^(dr|prof|professor|md|mr|mrs|ms|engr)\.?$/i;
/** "Dr. Anika Rahman" as "AR"; titles would give half the department the same letters. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  const plain = words.filter((word) => !TITLES.test(word));
  const used = plain.length ? plain : words;
  const letters = used.length > 1 ? [used[0], used[used.length - 1]] : used;
  return letters.map((word) => [...word][0]?.toUpperCase() ?? '').join('');
}
export function Avatar({ name, highlight = false }: { name: string; highlight?: boolean }) {
  return (
    <span className={highlight ? 'avatar avatar-highlight' : 'avatar'} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
/** A person in a table or list. */
export function Person({
  name,
  note,
  detail,
}: {
  name: string;
  /** A few words after the name, such as "(you)". */
  note?: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <div className="person">
      <Avatar name={name} />
      <div>
        <strong>{name}</strong> {note}
        {detail && <small className="table-subtitle">{detail}</small>}
      </div>
    </div>
  );
}

/** A few views of the same thing, one of them chosen. */
export function Tabs<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; count?: number }>;
  onChange: (value: T) => void;
}) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
          {option.count !== undefined && <span>{option.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** What is done now and then with a row, out of the way until it is asked for. */
export function RowMenu({
  label,
  items,
}: {
  label: string;
  items: Array<{ label: string; danger?: boolean; onSelect: () => void }>;
}) {
  const [at, setAt] = useState<{ top: number; right: number }>();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    menu.current?.querySelector('button')?.focus();
    const close = (event: Event) => {
      if (event.type === 'pointerdown' && menu.current?.contains(event.target as Node)) return;
      setAt(undefined);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAt(undefined);
        button.current?.focus();
      }
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [at]);

  function toggle() {
    const box = button.current?.getBoundingClientRect();
    if (at || !box) return setAt(undefined);
    // Below the button, or above it where the window ends.
    const height = items.length * 44 + 12;
    const below = box.bottom + 4;
    setAt({
      top: below + height > window.innerHeight ? Math.max(8, box.top - height - 4) : below,
      right: document.documentElement.clientWidth - box.right,
    });
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        className="icon-button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={Boolean(at)}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={toggle}
      >
        <Icon name="more" size={20} />
      </button>
      {at &&
        createPortal(
          <div className="row-menu" role="menu" ref={menu} style={at}>
            {items.map((item) => (
              <button
                key={item.label}
                role="menuitem"
                className={item.danger ? 'danger' : undefined}
                onClick={() => {
                  setAt(undefined);
                  item.onSelect();
                }}
              >
                {item.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

/** Rows in the order of one column; choosing that column again turns it round. */
export function useSort<T, K extends string>(
  rows: readonly T[],
  columns: Record<K, (row: T) => string | number>,
  start: { by: NoInfer<K>; descending?: boolean },
) {
  const [{ by, descending }, setSort] = useState({ descending: false, ...start });
  const sorted = useMemo(() => {
    const value = columns[by];
    const direction = descending ? -1 : 1;
    return [...rows].sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      return (
        direction *
        (typeof x === 'string' && typeof y === 'string'
          ? x.localeCompare(y)
          : Number(x) - Number(y))
      );
    });
    // The columns are the same functions every time, written in place.
  }, [rows, by, descending]);

  /** A heading that sorts. Numbers start with the largest, names with A. */
  const heading = (key: K, label: string, numeric = false) => (
    <th
      className={numeric ? 'align-right' : undefined}
      aria-sort={by === key ? (descending ? 'descending' : 'ascending') : 'none'}
    >
      <button
        type="button"
        className="sort-button"
        onClick={() => setSort({ by: key, descending: by === key ? !descending : numeric })}
      >
        {label}
        <Icon name={by === key ? (descending ? 'down' : 'up') : 'sort'} size={14} />
      </button>
    </th>
  );
  return { sorted, heading };
}

export function TableWrap({
  stack = false,
  children,
}: {
  /**
   * Without enough room, show each row as a block, so nothing needs sideways
   * scrolling. A cell with a `data-label` then names its column. A table with
   * many columns or buttons is "wide": it needs more room than others.
   */
  stack?: boolean | 'wide';
  children: ReactNode;
}) {
  return (
    <div
      className={
        stack === 'wide'
          ? 'table-wrap table-stack-wide'
          : stack
            ? 'table-wrap table-stack'
            : 'table-wrap'
      }
    >
      <table>{children}</table>
    </div>
  );
}

/** An amount; red when it is below zero. */
export function Amount({ value }: { value: Money }) {
  return (
    <span className={value.amountMinor < 0 ? 'amount-negative' : undefined}>
      {money(value.amountMinor)}
    </span>
  );
}

/** An empty amount in a table; on a phone the whole line is left out. */
export function Nothing() {
  return <span className="nothing muted">—</span>;
}

/** Who delivers on a day. A gap is only marked for the people who can fill it. */
/** Somebody on the delivery routine, with the number to call. */
export function StaffName({
  staff,
  markGap = false,
}: {
  staff: RoutineStaff | null;
  markGap?: boolean;
}) {
  if (!staff) {
    return <span className={markGap ? 'amount-negative' : 'muted'}>Nobody assigned</span>;
  }
  return (
    <>
      <strong>{staff.fullName}</strong>
      {!staff.isActive && <span className="amount-negative"> (inactive account)</span>}
      {staff.phone ? (
        <a className="phone" href={`tel:${staff.phone.replace(/[ -]/g, '')}`}>
          {staff.phone}
        </a>
      ) : (
        markGap && <span className="phone muted">No phone number</span>
      )}
    </>
  );
}

/** A dialog. The browser keeps the keyboard inside it and returns to where it was opened. */
export function Modal({
  title,
  wide = false,
  onClose,
  children,
}: {
  title: string;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const headingId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    // The first thing to fill in, or the harmless button of a question.
    element
      .querySelector<HTMLElement>('.modal-body :is(input, select, textarea), .modal-actions button')
      ?.focus();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={`modal ${wide ? 'modal-wide' : ''}`.trim()}
      aria-labelledby={headingId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="modal-header">
        <h2 id={headingId}>{title}</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          <Icon name="close" size={20} />
        </button>
      </div>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}

/** The end of a dialog: what went wrong, a way back, and the one thing it does. */
export function DialogButtons({
  error,
  busy,
  blocked = false,
  label,
  danger = false,
  onCancel,
  onConfirm,
}: {
  error: string;
  busy: boolean;
  /** Something in the form has to be corrected first. */
  blocked?: boolean;
  label: string;
  danger?: boolean;
  onCancel: () => void;
  /** Left out inside a form, which has its own submit. */
  onConfirm?: () => void;
}) {
  return (
    <>
      {error && <Alert>{error}</Alert>}
      <div className="modal-actions">
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type={onConfirm ? 'button' : 'submit'}
          variant={danger ? 'danger' : 'primary'}
          disabled={busy || blocked}
          onClick={onConfirm}
        >
          {busy ? 'Saving…' : label}
        </Button>
      </div>
    </>
  );
}

/**
 * Print only its content. Mounting it opens the print dialog; `onDone` is called
 * when that closes, and should unmount it.
 */
export function PrintSheet({
  title,
  subtitle,
  onDone,
  children,
}: {
  title: string;
  subtitle: string;
  onDone: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    document.body.classList.add('printing-sheet');
    window.addEventListener('afterprint', onDone);
    // Give the browser a moment to lay the sheet out first.
    const timer = window.setTimeout(() => window.print(), 50);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', onDone);
      document.body.classList.remove('printing-sheet');
    };
    // Printing happens once, whatever the parent renders meanwhile.
  }, []);
  return createPortal(
    <div className="print-sheet">
      <header>
        <small>JU Meals · Department of CSE, Jahangirnagar University</small>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </header>
      {children}
    </div>,
    document.body,
  );
}
