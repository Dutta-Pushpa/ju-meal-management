import { expect } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { AppConfig } from '../../src/config/env.js';
import type { Database } from '../../src/db/pool.js';
import type { Logger } from '../../src/utils/logger.js';
import { createApp } from '../../src/app.js';
import { createPool } from '../../src/db/pool.js';
import { hashPassword } from '../../src/utils/password.js';
import { query } from './database.js';

/** A running application on the production pool, and short ways to call it. */

export const PASSWORD = 'IntegrationPass123!';
export const ADMIN_KEY = 'test-admin-key-for-registration';

const config: AppConfig = {
  NODE_ENV: 'test',
  PORT: 4000,
  DATABASE_URL: process.env['DATABASE_URL']!,
  DATABASE_ADMIN_URL: undefined,
  DB_POOL_MAX: 10,
  DB_POOL_IDLE_TIMEOUT_MS: 30_000,
  DB_CONNECTION_TIMEOUT_MS: 5_000,
  DB_SSL: false,
  JWT_SECRET: 'integration-test-secret-long-enough-32-chars',
  JWT_EXPIRES_IN_MINUTES: 15,
  BCRYPT_COST: 10,
  ADMIN_KEY,
  CORS_ORIGIN: ['http://localhost:5173'],
  TRUST_PROXY: false,
  RATE_LIMIT_WINDOW_MINUTES: 15,
  RATE_LIMIT_MAX_REQUESTS: 5000,
  LOGIN_RATE_LIMIT_MAX_ATTEMPTS: 5,
  LOG_LEVEL: 'silent',
  LOG_PRETTY: false,
};

const noop = () => undefined;
const silentLogger = {
  fatal: noop,
  error: noop,
  warn: noop,
  info: noop,
  debug: noop,
  trace: noop,
  silent: noop,
} as unknown as Logger;

export type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
export interface Account {
  id: number;
  email: string;
  token: string;
}

export class TestApi {
  readonly db: Database = createPool(config, silentLogger);
  readonly app: Express = createApp({ config, logger: silentLogger, db: this.db });
  private passwordHash: string | undefined;

  /** Call the API as an account (or a raw token), or anonymously. */
  call(as: Account | string | null, method: Method, path: string, body?: object) {
    const pending = request(this.app)[method](`/api${path}`);
    if (as) pending.set('Authorization', `Bearer ${typeof as === 'string' ? as : as.token}`);
    return body === undefined ? pending : pending.send(body);
  }

  async createAccount(
    email: string,
    role: 'TEACHER' | 'STAFF' | 'ADMIN',
    fullName = email.split('@')[0]!,
  ): Promise<Account> {
    this.passwordHash ??= await hashPassword(PASSWORD, 10);
    const rows = await query<{ id: number }>(
      `INSERT INTO users (full_name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
      [fullName, email, this.passwordHash, role],
    );
    return { id: rows[0]!.id, email, token: await this.signIn(email) };
  }

  async signIn(email: string, password = PASSWORD): Promise<string> {
    const response = await this.call(null, 'post', '/auth/login', { email, password });
    expect(response.status).toBe(200);
    return response.body.data.accessToken as string;
  }
}

/** Today in Dhaka, moved by a number of days, as `YYYY-MM-DD`. */
export function dhakaDate(days = 0): string {
  const date = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Dhaka' }).format(date);
}
