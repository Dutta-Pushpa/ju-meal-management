import { createHash, timingSafeEqual } from 'node:crypto';
import type { Permission, Role } from '@ju/shared';
import { badRequest, conflict, forbidden, unauthorized } from '../utils/errors.js';
import {
  PASSWORD_MIN_LENGTH,
  assertPasswordAcceptable,
  hashPassword,
  needsRehash,
  verifyPassword,
} from '../utils/password.js';
import { type IssuedToken, signAccessToken, verifyAccessToken } from '../utils/token.js';
import { isUniqueViolation } from '../utils/pg-errors.js';
import { requireString, ValidationError } from '../utils/validation.js';
import * as users from '../models/user.model.js';
import { writeAudit } from '../models/audit.model.js';
import { withTransaction, type Database, type Queryable } from '../db/pool.js';
import { emailTaken } from './user-admin.service.js';

/**
 * Authentication and account creation.
 *
 * Every rule here is server-side. The client is never trusted to say who a user
 * is, what role they have, or what a password costs.
 */

export interface AuthUser {
  id: number;
  fullName: string;
  email: string;
  role: Role;
  designation?: string | null;
  phone: string | null;
  permissions: Permission[];
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: Date;
}

export interface RegisterInput {
  fullName: string;
  email: string;
  password: string;
  role: 'TEACHER' | 'STAFF' | 'ADMIN';
  designation?: string | null;
  phone?: string | null;
  adminKey?: string | null;
}

export interface LoginInput {
  email: string;
  password: string;
  role?: string | null;
}

export interface RequestMeta {
  ipAddress: string | undefined;
  userAgent: string | undefined;
}

export interface LoginResult {
  user: AuthUser;
  token: IssuedToken;
}

export interface AuthDeps {
  db: Database;
  jwtSecret: string;
  tokenLifetimeMinutes: number;
  bcryptCost: number;
  adminKey?: string;
}

export function toAuthUser(row: users.ManagedUserRow): AuthUser {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    designation: row.designation ?? null,
    phone: row.phone,
    // A TEACHER never carries permissions, whatever the row says. The
    // permission list is only meaningful for staff and admin accounts.
    permissions: row.role === 'TEACHER' ? [] : (row.permissions ?? []),
    role: row.role,
    isActive: row.is_active,
    mustChangePassword: row.must_change_password,
    createdAt: row.created_at,
  };
}

/** Basic email shape check. Deliberately permissive; deliverability is not knowable here. */
export function isValidEmail(email: string): boolean {
  return email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
}

/** Read an address the way it is stored and compared: trimmed and lower case. */
export function requireEmail(value: unknown): string {
  const email = requireString(value, 'email', { maxLength: 254 }).toLowerCase();
  if (!isValidEmail(email)) {
    throw new ValidationError([
      { field: 'email', issue: 'invalid_format', message: 'email is not a valid address' },
    ]);
  }
  return email;
}

/** Read an optional contact number. Empty means none; the digits are kept as typed. */
export function readPhone(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  const phone = requireString(value, 'phone', { maxLength: 20 });
  if (!/^\+?[0-9][0-9 -]{5,18}[0-9]$/.test(phone)) {
    throw new ValidationError([
      {
        field: 'phone',
        issue: 'invalid_format',
        message: 'phone must be a phone number, for example 01712-345678',
      },
    ]);
  }
  return phone;
}

/** Compare in constant time, so the answer's timing says nothing about the key. */
function sameSecret(a: string, b: string): boolean {
  const digest = (text: string) => createHash('sha256').update(text).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/**
 * Create a user.
 *
 * The password is checked for acceptability and hashed here, so no caller can
 * store an unhashed or oversized value by forgetting to.
 */
export async function registerUser(
  deps: AuthDeps,
  input: RegisterInput,
  actor: AuthUser | undefined,
): Promise<AuthUser> {
  assertPasswordAcceptable(input.password);

  const email = input.email.trim().toLowerCase();

  // TEACHER and STAFF accounts are never given permissions. Granting them at
  // creation would create an account that could act beyond its role.
  const permissions: Permission[] = [];

  // Teacher and staff accounts are created by a signed-in administrator only.
  // An administrator may also sign up without a session, using the shared admin
  // key, so that a new site can get its first one. The key is never echoed back
  // in responses or audit metadata.
  if (actor?.role !== 'ADMIN') {
    if (input.role !== 'ADMIN') {
      throw forbidden('Only an administrator may create teacher and staff accounts.');
    }
    if (!input.adminKey || !deps.adminKey || !sameSecret(input.adminKey, deps.adminKey)) {
      throw forbidden('The admin key is incorrect or missing.');
    }
  }

  const passwordHash = await hashPassword(input.password, deps.bcryptCost);

  try {
    const user = await withTransaction(deps.db, async (tx) => {
      const created = await users.insertUser(tx, {
        fullName: input.fullName.trim(),
        email,
        passwordHash,
        role: input.role,
        designation: input.designation ?? null,
        phone: input.phone ?? null,
        permissions,
        // Somebody else knows this password, so it is only good for signing in once.
        mustChangePassword: actor !== undefined,
      });

      await writeAudit(tx, {
        actorUserId: actor?.id,
        action: 'user.created',
        entityType: 'user',
        entityId: created.id,
        // No password, no hash, no admin key. The metadata column is readable by
        // anyone with audit access, so it must never hold a credential or secret.
        metadata: {
          email: created.email,
          role: created.role,
          viaSelfRegistration: actor === undefined,
        },
      });
      return created;
    });

    return toAuthUser(user);
  } catch (error) {
    // The unique index on lower(email) is what actually enforces uniqueness;
    // this branch only turns it into a meaningful message.
    if (isUniqueViolation(error)) {
      if (actor?.role === 'ADMIN') throw await emailTaken(deps.db, email);
      throw conflict('EMAIL_ALREADY_EXISTS', 'An account with that email address already exists.');
    }
    throw error;
  }
}

/**
 * Verify credentials and issue a token.
 *
 * A wrong email and a wrong password produce the same error, deliberately. A
 * different message would let someone enumerate which addresses have accounts.
 */
export async function login(
  deps: AuthDeps,
  input: LoginInput,
  meta: RequestMeta,
): Promise<LoginResult> {
  const email = input.email.trim().toLowerCase();
  const user = await users.findUserByEmail(deps.db, email);

  if (!user) {
    // Still hash something, so a missing account and a wrong password take
    // comparable time and cannot be told apart by timing.
    await hashPassword(input.password, deps.bcryptCost);
    throw unauthorized('The email or password is incorrect.');
  }

  const passwordMatches = await verifyPassword(input.password, user.password_hash);

  if (!passwordMatches) {
    throw unauthorized('The email or password is incorrect.');
  }

  if (!user.is_active) {
    // Deliberately after the password check, so this cannot be used to probe for
    // whether an account exists.
    throw forbidden('This account has been deactivated. Contact an administrator.');
  }

  // Validate the requested login role against the user's actual role. A teacher
  // cannot log in as staff or admin, and vice versa. When no role is sent, the
  // user's actual role is used.
  const requestedRole = input.role ?? user.role;
  if (requestedRole !== user.role) {
    throw forbidden(`The selected role does not match your account role (${user.role}).`);
  }

  // Upgrade the stored hash if it was made at a weaker cost than the current
  // setting. This is what makes raising BCRYPT_COST safe for existing accounts.
  if (needsRehash(user.password_hash, deps.bcryptCost)) {
    const upgraded = await hashPassword(input.password, deps.bcryptCost);
    await users.updatePasswordHash(deps.db, user.id, upgraded, user.password_hash);
  }

  const { token, sessionId } = await startSession(deps, deps.db, user, meta);

  await writeAudit(deps.db, {
    actorUserId: user.id,
    action: 'auth.login',
    entityType: 'user',
    entityId: user.id,
    metadata: { sessionId },
  });

  return { user: toAuthUser(user), token };
}

/** Record a session and issue the token that belongs to it. */
async function startSession(
  deps: AuthDeps,
  db: Queryable,
  user: users.UserRow,
  meta: RequestMeta,
): Promise<{ token: IssuedToken; sessionId: string }> {
  const expiresAt = new Date(Date.now() + deps.tokenLifetimeMinutes * 60_000);
  const sessionId = await users.insertSession(db, {
    userId: user.id,
    tokenVersion: user.token_version,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    expiresAt,
  });

  const token = signAccessToken(
    {
      userId: user.id,
      role: user.role,
      permissions: toAuthUser(user).permissions,
      tokenVersion: user.token_version,
      sessionId,
    },
    deps.jwtSecret,
    deps.tokenLifetimeMinutes,
  );
  return { token, sessionId };
}

/**
 * Replace the signed-in user's own password.
 *
 * Every existing session ends, including on other devices, and the caller gets
 * a fresh one so that they can carry on.
 */
export async function changePassword(
  deps: AuthDeps,
  input: { userId: number; currentPassword: string; newPassword: string },
  meta: RequestMeta,
): Promise<LoginResult> {
  const before = await users.findUserById(deps.db, input.userId);
  if (!before || !(await verifyPassword(input.currentPassword, before.password_hash))) {
    throw badRequest('The current password is incorrect.');
  }
  if (input.newPassword === input.currentPassword) {
    throw badRequest('Choose a password that is different from the current one.');
  }
  assertPasswordAcceptable(input.newPassword);
  const passwordHash = await hashPassword(input.newPassword, deps.bcryptCost);

  return withTransaction(deps.db, async (tx) => {
    const user = await users.lockUserForManagement(tx, input.userId);
    // An administrator may have reset the password or closed the account while
    // the new one was being hashed. Their change wins.
    if (!user?.is_active || user.password_hash !== before.password_hash) {
      throw unauthorized('This session has been signed out.');
    }
    await users.setPassword(tx, user.id, passwordHash, false);
    await revokeAllForUser(tx, user.id);
    const updated = (await users.findUserById(tx, user.id))!;
    const { token } = await startSession(deps, tx, updated, meta);
    await writeAudit(tx, {
      actorUserId: user.id,
      action: 'auth.password_changed',
      entityType: 'user',
      entityId: user.id,
      metadata: {},
    });
    return { user: toAuthUser(updated), token };
  });
}

/**
 * Resolve a bearer token to the user it identifies.
 *
 * Both checks must pass: the token must verify cryptographically, and the
 * session behind it must still be live. Verifying only the signature would mean
 * a token kept after logout still worked until it expired.
 *
 * This costs one database lookup per authenticated request. That is the price
 * of real revocation, and at this system's scale it is a fair trade.
 */
export async function resolveToken(
  db: Queryable,
  token: string,
  jwtSecret: string,
): Promise<AuthUser> {
  const claims = verifyAccessToken(token, jwtSecret);

  const session = await users.findActiveSession(db, claims.sid, claims.tokenVersion);

  if (!session) {
    throw unauthorized('This session has been signed out.');
  }

  const user = await users.findUserById(db, Number(claims.sub));

  if (!user) {
    throw unauthorized('The account for this token no longer exists.');
  }

  if (!user.is_active) {
    throw forbidden('This account has been deactivated.');
  }

  if (user.token_version !== claims.tokenVersion) {
    throw unauthorized('This token has been revoked.');
  }

  return toAuthUser(user);
}

/** Revoke the session behind a token, so the token stops working immediately. */
export async function logout(db: Queryable, token: string, jwtSecret: string): Promise<void> {
  const claims = verifyAccessToken(token, jwtSecret);
  await users.revokeSession(db, claims.sid);
}

/**
 * Reject every session and token for a user.
 *
 * Used when a password changes or an account is deactivated, where keeping
 * existing tokens alive would defeat the purpose.
 */
export async function revokeAllForUser(db: Queryable, userId: number): Promise<void> {
  await users.bumpTokenVersion(db, userId);
  await users.revokeAllSessionsForUser(db, userId);
}

export const PASSWORD_POLICY_MIN_LENGTH = PASSWORD_MIN_LENGTH;
