import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import type { ApiErrorResponse } from '@ju/shared';
import type { Database } from '../db/pool.js';
import type { AppConfig } from '../config/env.js';
import {
  changePassword,
  login,
  logout,
  me,
  register,
  type AuthControllerDeps,
} from '../controllers/auth.controller.js';
import { currentUser, requireAuth, requireRole, optionalAuth } from '../middleware/auth.js';

/** Anonymous registrations accepted from one address in one rate-limit window. */
const REGISTRATIONS_PER_WINDOW = 100;

const tooMany = (message: string): ApiErrorResponse => ({
  error: { code: 'RATE_LIMITED', message },
});

/**
 * Authentication routes.
 */
export function createAuthRouter(deps: { db: Database; config: AppConfig }): Router {
  const router = Router();

  const controllerDeps: AuthControllerDeps = {
    db: deps.db,
    jwtSecret: deps.config.JWT_SECRET,
    tokenLifetimeMinutes: deps.config.JWT_EXPIRES_IN_MINUTES,
    bcryptCost: deps.config.BCRYPT_COST,
    ...(deps.config.ADMIN_KEY !== undefined ? { adminKey: deps.config.ADMIN_KEY } : {}),
  };

  const auth = { db: deps.db, jwtSecret: deps.config.JWT_SECRET };

  /** Counted per client address, unless a limiter has its own key. */
  const perAddress = {
    windowMs: deps.config.RATE_LIMIT_WINDOW_MINUTES * 60_000,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  } as const;

  /**
   * A much tighter limit than the global one, and keyed on both the client
   * address and the submitted email.
   *
   * Keying on the address alone would let one attacker lock every account out
   * of signing in. Keying on the email alone would let a determined attacker
   * block an account from elsewhere.
   */
  const loginLimiter = rateLimit({
    ...perAddress,
    limit: deps.config.LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => {
      const body = req.body as { email?: unknown } | undefined;
      // Normalised exactly as the sign-in lookup does. Otherwise padding the
      // address with spaces would give the same account a fresh allowance.
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';

      // ipKeyGenerator normalises IPv6 into a /64 subnet, which is required so
      // one client cannot rotate addresses to reset the limit.
      return `${ipKeyGenerator(req.ip ?? '')}:${email}`;
    },
    message: tooMany('Too many sign-in attempts. Please wait before trying again.'),
  });

  /**
   * One password tried on many accounts gets past the limit above. A campus
   * shares one address, so this one is generous and counts failures only.
   */
  const sprayLimiter = rateLimit({
    ...perAddress,
    limit: deps.config.LOGIN_RATE_LIMIT_MAX_ATTEMPTS * 10,
    skipSuccessfulRequests: true,
    message: tooMany('Too many sign-in attempts. Please wait before trying again.'),
  });

  /** Stops the admin key being guessed. Teachers and administrators never use it. */
  const adminKeyLimiter = rateLimit({
    ...perAddress,
    limit: deps.config.LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
    skip: (req) => {
      const role = (req.body as { role?: unknown } | undefined)?.role;
      return req.auth !== undefined || (role !== 'STAFF' && role !== 'ADMIN');
    },
    skipSuccessfulRequests: true,
    // Only a wrong key counts, not a form that was filled in wrongly.
    requestWasSuccessful: (_req, res) => res.statusCode !== 403,
    message: tooMany('Too many attempts with a wrong admin key. Please wait.'),
  });

  /** Stops accounts being created in bulk; enough for a department signing up together. */
  const registerLimiter = rateLimit({
    ...perAddress,
    limit: REGISTRATIONS_PER_WINDOW,
    skip: (req) => req.auth !== undefined,
    message: tooMany('Too many registrations. Please wait before trying again.'),
  });

  /** Stops an unattended browser being used to guess the current password. */
  const passwordLimiter = rateLimit({
    windowMs: deps.config.RATE_LIMIT_WINDOW_MINUTES * 60_000,
    limit: deps.config.LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `user:${currentUser(req).id}`,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many attempts. Please wait before trying again.',
      },
    } satisfies ApiErrorResponse,
  });

  // Registration needs no token. One is still read when supplied, so a signed-in
  // administrator can create any account from the user panel without the shared
  // admin key. Anonymous STAFF and ADMIN registration needs that key.
  router.post(
    '/register',
    optionalAuth(auth),
    registerLimiter,
    adminKeyLimiter,
    register(controllerDeps),
  );
  router.post('/login', sprayLimiter, loginLimiter, login(controllerDeps));
  // These three stay open to a user who still has to replace a password an
  // administrator chose; everything else waits until they have.
  const anySession = requireAuth({ ...auth, allowPendingPasswordChange: true });
  router.post('/logout', anySession, logout(controllerDeps));
  router.get('/me', anySession, me());
  router.post('/password', anySession, passwordLimiter, changePassword(controllerDeps));

  /**
   * A deliberate, minimal probe that exercises the role guard without needing a
   * business feature to exist yet. It reveals nothing about the database and is
   * replaced by real staff endpoints in the next phase.
   */
  router.get('/staff-check', requireAuth(auth), requireRole('STAFF', 'ADMIN'), (_req, res) => {
    res.status(200).json({ data: { allowed: true } });
  });

  return router;
}
