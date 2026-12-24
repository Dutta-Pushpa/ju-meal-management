import { collectPages } from './paging';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

export class ApiError extends Error {
  status: number;
  code: string;
  details?: Array<{ field: string; issue: string; message?: string }>;
  constructor(message: string, status: number, code = 'API_ERROR', details?: ApiError['details']) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type RequestOptions = Omit<RequestInit, 'body'> & { body?: unknown; token?: string | null };

/**
 * Told when the API turns a session away: it has ended, or its password must be
 * changed first. The token says which session, as a late answer may belong to
 * one that has already been replaced.
 */
type SessionProblem = 'ended' | 'password';
let onSessionProblem: ((problem: SessionProblem, token: string) => void) | undefined;

export function setSessionProblemHandler(handler: typeof onSessionProblem): void {
  onSessionProblem = handler;
}

/** Sent on `window` after every change that was saved, so counts can be brought up to date. */
export const DATA_CHANGED = 'ju-meal-data-changed';

interface Payload<T, M = { total?: number }> {
  data?: T;
  meta?: M;
  error?: { message?: string; code?: string; details?: ApiError['details'] };
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return (await request<T>(path, options)).data as T;
}

/** A response whose totals (`meta`) matter as well as its rows. */
export async function apiWithMeta<T, M>(
  path: string,
  options: RequestOptions = {},
): Promise<{ data: T; meta: M }> {
  const payload = await request<T, M>(path, options);
  return { data: payload.data as T, meta: payload.meta as M };
}

/**
 * Every row of a paginated list, whatever its length. `sizeParam` is the name
 * the endpoint gives its page size.
 */
export function apiAll<T extends { id: number }>(
  path: string,
  sizeParam: 'pageSize' | 'perPage',
  options: RequestOptions = {},
): Promise<T[]> {
  const separator = path.includes('?') ? '&' : '?';
  return collectPages<T>(async (page) => {
    const payload = await request<T[]>(`${path}${separator}${sizeParam}=100&page=${page}`, options);
    const items = payload.data ?? [];
    return { items, total: payload.meta?.total ?? items.length };
  });
}

async function request<T, M = { total?: number }>(
  path: string,
  options: RequestOptions,
): Promise<Payload<T, M>> {
  const { token, body, headers, ...rest } = options;
  const requestHeaders = new Headers(headers);
  requestHeaders.set('Accept', 'application/json');
  if (body !== undefined) requestHeaders.set('Content-Type', 'application/json');
  if (token) requestHeaders.set('Authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path.startsWith('/') ? path : `/${path}`}`, {
      ...rest,
      headers: requestHeaders,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError(
      'Could not reach the server. Check your connection and try again.',
      0,
      'NETWORK_ERROR',
    );
  }

  const payload = (await response.json().catch(() => ({}))) as Payload<T, M>;
  if (!response.ok) {
    if (token && response.status === 401) onSessionProblem?.('ended', token);
    if (token && payload.error?.code === 'PASSWORD_CHANGE_REQUIRED') {
      onSessionProblem?.('password', token);
    }
    throw new ApiError(
      payload.error?.message || `Request failed (${response.status}).`,
      response.status,
      payload.error?.code,
      payload.error?.details,
    );
  }
  if (rest.method && rest.method !== 'GET') window.dispatchEvent(new Event(DATA_CHANGED));
  return payload;
}

/** `?a=1&b=2` from the values that are set. */
export function queryString(values: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  return `?${query}`;
}

export function asMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Please try again.';
}

export function todayInDhaka(): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values['year']}-${values['month']}-${values['day']}`;
}

/** The clock in Dhaka as `HH:mm`, to compare with a deadline. */
export function dhakaClock(): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Asia/Dhaka',
  }).format(new Date());
}

/** Current Dhaka business month as 'YYYY-MM' (used by month inputs). */
export function currentDhakaMonth(): string {
  return todayInDhaka().slice(0, 7);
}
