import type { Request, Response } from 'express';
import { ROLES } from '@ju/shared';
import type { Database } from '../db/pool.js';
import {
  changePassword as changePasswordService,
  login as loginService,
  logout as logoutService,
  readPhone,
  registerUser,
  requireEmail,
  type AuthDeps,
  type AuthUser,
} from '../services/auth.service.js';
import { currentUser } from '../middleware/auth.js';
import { tokenFromHeader } from '../utils/token.js';
import { forbidden, unauthorized } from '../utils/errors.js';
import { requireEnum, requireString, ValidationError } from '../utils/validation.js';
import { presentLogin, presentUser } from '../views/auth.view.js';

/**
 * Authentication controller.
 *
 * HTTP concerns only: read the request, validate it, call one service, choose a
 * status code, hand off to a view. There is no business logic here.
 */

export interface AuthControllerDeps extends AuthDeps {
  db: Database;
  jwtSecret: string;
  /** Open self-registration, allowed only outside production. */
  allowSelfRegistration: boolean;
  /** Admin key for creating ADMIN accounts (may be undefined when not configured). */
  adminKey?: string;
}

function requestMeta(req: Request): {
  ipAddress: string | undefined;
  userAgent: string | undefined;
} {
  return {
    ipAddress: req.ip,
    userAgent: req.header('user-agent'),
  };
}

/** POST /api/auth/register */
export function register(deps: AuthControllerDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    const actor = req.auth;

    // In production, creating accounts is an administrative act. An open
    // registration endpoint would let anyone create a TEACHER or STAFF account.
    if (!deps.allowSelfRegistration && !actor) {
      throw unauthorized('Account creation requires an administrator.');
    }

    const fullName = requireString(readBody(req, 'fullName'), 'fullName', {
      minLength: 1,
      maxLength: 200,
    });
    const email = requireEmail(readBody(req, 'email'));
    const password = requirePassword(readBody(req, 'password'), 'password');
    const role = requireEnum(readBody(req, 'role') ?? 'TEACHER', 'role', ROLES);
    const designationInput = readBody(req, 'designation');
    const designation =
      designationInput === undefined || designationInput === null
        ? null
        : requireString(designationInput, 'designation', { maxLength: 200 });
    const phone = readPhone(readBody(req, 'phone'));
    const adminKeyInput = readBody(req, 'adminKey');
    const adminKey = typeof adminKeyInput === 'string' ? adminKeyInput : null;

    // Creating accounts for other people is the administrator's job. The service
    // checks the admin key for anonymous STAFF and ADMIN registrations.
    if (actor && actor.role !== 'ADMIN') {
      throw forbidden('Only an administrator may create accounts.');
    }

    const user = await registerUser(
      deps,
      { fullName, email, password, role, designation, phone, adminKey },
      actor,
    );

    res.status(201).json({ data: presentUser(user) });
  };
}

/** POST /api/auth/login */
export function login(deps: AuthControllerDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    const email = requireString(readBody(req, 'email'), 'email', { maxLength: 254 });
    const password = requirePassword(readBody(req, 'password'), 'password');
    const roleInput = readBody(req, 'role');
    const role = typeof roleInput === 'string' ? roleInput : null;

    const result = await loginService(deps, { email, password, role }, requestMeta(req));

    res.status(200).json(presentLogin(presentUser(result.user), result.token));
  };
}

/** POST /api/auth/password: the signed-in user picks a new password. */
export function changePassword(deps: AuthControllerDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    const result = await changePasswordService(
      deps,
      {
        userId: currentUser(req).id,
        currentPassword: requirePassword(readBody(req, 'currentPassword'), 'currentPassword'),
        newPassword: requirePassword(readBody(req, 'newPassword'), 'newPassword'),
      },
      requestMeta(req),
    );
    res.status(200).json(presentLogin(presentUser(result.user), result.token));
  };
}

/** POST /api/auth/logout */
export function logout(deps: AuthControllerDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    const token = tokenFromHeader(req.header('authorization'));

    if (!token) {
      throw unauthorized('An access token is required.');
    }

    await logoutService(deps.db, token, deps.jwtSecret);

    res.status(200).json({ data: { message: 'Signed out.' } });
  };
}

/** GET /api/auth/me */
export function me() {
  return (req: Request, res: Response): void => {
    const user: AuthUser = currentUser(req);

    res.status(200).json({ data: presentUser(user) });
  };
}

/** Passwords are taken exactly as typed: never trimmed. */
function requirePassword(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new ValidationError([
      { field, issue: 'invalid_type', message: `${field} must be a string` },
    ]);
  }
  return value;
}

function readBody(req: Request, field: string): unknown {
  const body = req.body as Record<string, unknown> | undefined;
  return body?.[field];
}
