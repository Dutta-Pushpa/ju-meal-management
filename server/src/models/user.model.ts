import type { Permission, Role } from '@ju/shared';
import type { Queryable } from '../db/pool.js';

/**
 * Users and sessions.
 *
 * Every query here is parameterised. String interpolation into SQL is not
 * permitted anywhere in this codebase, so a value that needs to be dynamic, such
 * as a filter column, is chosen from a fixed allow-list in the service layer
 * rather than concatenated.
 */

export interface UserRow {
  id: number;
  full_name: string;
  email: string;
  password_hash: string;
  role: Role;
  designation?: string | null;
  phone: string | null;
  permissions: Permission[];
  is_active: boolean;
  token_version: number;
  /** An administrator chose the current password; the user must replace it. */
  must_change_password: boolean;
  created_at: Date;
  updated_at: Date;
}

/** Columns that are always returned. The password hash is added only where needed. */
const USER_COLUMNS = `
  id, full_name, email, password_hash, role, designation, phone, permissions, is_active,
  token_version, must_change_password, created_at, updated_at
`;

export interface CreateUserInput {
  fullName: string;
  email: string;
  passwordHash: string;
  role: Role;
  designation?: string | null;
  phone?: string | null;
  permissions: Permission[];
  mustChangePassword?: boolean;
}

export async function insertUser(db: Queryable, input: CreateUserInput): Promise<UserRow> {
  const { rows } = await db.query<UserRow>(
    `INSERT INTO users (full_name, email, password_hash, role, designation, permissions, must_change_password, phone)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
     RETURNING ${USER_COLUMNS}`,
    [
      input.fullName,
      input.email,
      input.passwordHash,
      input.role,
      input.designation ?? null,
      JSON.stringify(input.permissions),
      input.mustChangePassword ?? false,
      input.phone ?? null,
    ],
  );

  return rows[0]!;
}

/** Look up by email. The caller passes an already lower-cased address. */
export async function findUserByEmail(db: Queryable, email: string): Promise<UserRow | undefined> {
  const { rows } = await db.query<UserRow>(
    `SELECT ${USER_COLUMNS} FROM users WHERE lower(email) = lower($1) LIMIT 1`,
    [email],
  );

  return rows[0];
}

export async function findUserById(db: Queryable, id: number): Promise<UserRow | undefined> {
  const { rows } = await db.query<UserRow>(
    `SELECT ${USER_COLUMNS} FROM users WHERE id = $1 LIMIT 1`,
    [id],
  );

  return rows[0];
}

export async function lockUserForManagement(
  db: Queryable,
  userId: number,
): Promise<UserRow | undefined> {
  const { rows } = await db.query<UserRow>(
    `SELECT ${USER_COLUMNS} FROM users WHERE id = $1 FOR UPDATE`,
    [userId],
  );
  return rows[0];
}

/**
 * Lock every active administrator, in a fixed order, and return their ids.
 *
 * Two administrators removing each other at the same moment would otherwise both
 * see the other one still active, leaving nobody able to manage the system.
 */
export async function lockActiveAdmins(db: Queryable): Promise<number[]> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM users WHERE role = 'ADMIN' AND is_active ORDER BY id FOR UPDATE`,
  );
  return rows.map((row) => row.id);
}

export async function updateManagedUser(
  db: Queryable,
  userId: number,
  input: {
    isActive: boolean;
    fullName: string;
    email: string;
    designation: string | null;
    phone: string | null;
  },
): Promise<UserRow> {
  const { rows } = await db.query<UserRow>(
    `UPDATE users
        SET is_active = $2, full_name = $3, email = $4, designation = $5, phone = $6
      WHERE id = $1
      RETURNING ${USER_COLUMNS}`,
    [userId, input.isActive, input.fullName, input.email, input.designation, input.phone],
  );
  return rows[0]!;
}

export async function deleteUserById(db: Queryable, userId: number): Promise<boolean> {
  const { rowCount } = await db.query(`DELETE FROM users WHERE id = $1`, [userId]);
  return (rowCount ?? 0) > 0;
}

/**
 * Replace a password hash.
 *
 * Used after a successful sign-in to upgrade an account that was hashed at a
 * weaker cost than the current setting.
 */
export async function updatePasswordHash(
  db: Queryable,
  userId: number,
  passwordHash: string,
  /** The hash that was checked. If it has changed since, the newer password wins. */
  checkedHash: string,
): Promise<void> {
  await db.query('UPDATE users SET password_hash = $2 WHERE id = $1 AND password_hash = $3', [
    userId,
    passwordHash,
    checkedHash,
  ]);
}

/**
 * Set a new password. `mustChange` is true when somebody other than the user
 * chose it.
 */
export async function setPassword(
  db: Queryable,
  userId: number,
  passwordHash: string,
  mustChange: boolean,
): Promise<void> {
  await db.query('UPDATE users SET password_hash = $2, must_change_password = $3 WHERE id = $1', [
    userId,
    passwordHash,
    mustChange,
  ]);
}

/** Increment the token version, invalidating every token the user holds. */
export async function bumpTokenVersion(db: Queryable, userId: number): Promise<number> {
  const { rows } = await db.query<{ token_version: number }>(
    `UPDATE users SET token_version = token_version + 1 WHERE id = $1 RETURNING token_version`,
    [userId],
  );

  return rows[0]!.token_version;
}

// ---------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------

export interface CreateSessionInput {
  userId: number;
  tokenVersion: number;
  ipAddress: string | undefined;
  userAgent: string | undefined;
  expiresAt: Date;
}

export async function insertSession(db: Queryable, input: CreateSessionInput): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO sessions (user_id, token_version, ip_address, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [
      input.userId,
      input.tokenVersion,
      input.ipAddress ?? null,
      input.userAgent ?? null,
      input.expiresAt,
    ],
  );

  return rows[0]!.id;
}

export interface SessionRow {
  id: string;
  user_id: number;
  revoked_at: Date | null;
  expires_at: Date;
  token_version: number;
}

/**
 * Fetch a session only if it is still usable.
 *
 * The token version must also match: a session created before a password change
 * or an explicit revocation must not come back to life.
 */
export async function findActiveSession(
  db: Queryable,
  sessionId: string,
  expectedTokenVersion: number,
): Promise<SessionRow | undefined> {
  const { rows } = await db.query<SessionRow>(
    `SELECT id, user_id, revoked_at, expires_at, token_version
     FROM sessions
     WHERE id = $1
       AND revoked_at IS NULL
       AND expires_at > now()
       AND token_version = $2
     LIMIT 1`,
    [sessionId, expectedTokenVersion],
  );

  return rows[0];
}

export async function revokeSession(db: Queryable, sessionId: string): Promise<boolean> {
  const result = await db.query(
    `UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`,
    [sessionId],
  );

  return (result.rowCount ?? 0) > 0;
}

export async function revokeAllSessionsForUser(db: Queryable, userId: number): Promise<number> {
  const result = await db.query(
    `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId],
  );

  return result.rowCount ?? 0;
}

/** Every account for the user list; never selects password hashes or token versions. */
export type ManagedUserRow = Omit<UserRow, 'password_hash' | 'token_version' | 'updated_at'>;

export async function listManagedUsers(db: Queryable): Promise<ManagedUserRow[]> {
  const { rows } = await db.query<ManagedUserRow>(
    `SELECT id, full_name, email, role, designation, phone, permissions, is_active,
            must_change_password, created_at
       FROM users
      ORDER BY CASE role WHEN 'ADMIN' THEN 0 WHEN 'STAFF' THEN 1 ELSE 2 END,
               full_name, id`,
  );
  return rows;
}

/** Active teacher choices for budget allocation; returns no authentication secrets. */
export async function listActiveTeachers(
  db: Queryable,
): Promise<Array<{ id: number; full_name: string; email: string }>> {
  const { rows } = await db.query<{ id: number; full_name: string; email: string }>(
    `SELECT id, full_name, email FROM users
      WHERE role = 'TEACHER' AND is_active
      ORDER BY full_name, id`,
  );
  return rows;
}
