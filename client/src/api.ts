interface ApiEnvelope<T> {
  data: T;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

const configuredBase = import.meta.env.VITE_API_BASE_URL;
const baseUrl = (configuredBase || '/api').replace(/\/$/, '');

async function request<T>(
  path: string,
  method: string,
  token?: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = (await response.json().catch(() => null)) as
    ApiEnvelope<T> | { error?: { code?: string; message?: string } } | null;
  if (!response.ok) {
    const failure = payload && 'error' in payload ? payload.error : undefined;
    throw new ApiError(
      failure?.message || 'The request could not be completed.',
      failure?.code || 'REQUEST_FAILED',
      response.status,
    );
  }
  if (!payload || !('data' in payload))
    throw new ApiError(
      'The server returned an unexpected response.',
      'INVALID_RESPONSE',
      response.status,
    );
  if ('meta' in payload) return payload as T;
  return payload.data;
}

export const api = {
  get: <T>(path: string, token?: string) => request<T>(path, 'GET', token),
  post: <T = unknown>(path: string, body: unknown, token?: string) =>
    request<T>(path, 'POST', token, body),
  patch: <T = unknown>(path: string, body: unknown, token?: string) =>
    request<T>(path, 'PATCH', token, body),
};

export type { ApiEnvelope };
