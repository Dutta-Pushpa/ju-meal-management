import type { Role } from '@ju/shared';
import type { Database, Queryable } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { writeAudit } from '../models/audit.model.js';
import * as users from '../models/user.model.js';
import { conflict, notFound, unprocessable, type AppError } from '../utils/errors.js';
import { isForeignKeyViolation, isUniqueViolation } from '../utils/pg-errors.js';
import { assertPasswordAcceptable, hashPassword } from '../utils/password.js';
import { revokeAllForUser } from './auth.service.js';

const ROLE_NAMES: Record<Role, string> = {
  ADMIN: 'an admin',
  STAFF: 'a staff',
  TEACHER: 'a teacher',
};

/**
 * The error an administrator sees for an address that is taken. It names the
 * account, because one address can belong to only one role and the holder is
 * often the same person under another role. The public form never says this much.
 */
export async function emailTaken(db: Queryable, email: string): Promise<AppError> {
  const holder = await users.findUserByEmail(db, email);
  if (!holder) return conflict('EMAIL_ALREADY_EXISTS', 'That email address is already in use.');
  const state = holder.is_active ? '' : ' (inactive)';
  return conflict(
    'EMAIL_ALREADY_EXISTS',
    `${holder.email} already belongs to ${ROLE_NAMES[holder.role]} account${state}: ${holder.full_name}. One email address can be used for one account only.`,
  );
}

export interface UpdateUserInput {
  userId: number;
  actorId: number;
  isActive?: boolean;
  fullName?: string;
  email?: string;
  designation?: string | null;
  phone?: string | null;
}

export async function updateUser(db: Database, input: UpdateUserInput) {
  const email = input.email?.trim().toLowerCase();
  try {
    return await withTransaction(db, async (tx) => {
      // Before the account itself, so that every such change locks in one order.
      const admins = input.isActive === false ? await users.lockActiveAdmins(tx) : [];
      const current = await users.lockUserForManagement(tx, input.userId);
      if (!current) throw notFound('User not found.');

      const isActive = input.isActive ?? current.is_active;
      if (current.is_active && !isActive) {
        if (current.id === input.actorId) {
          throw unprocessable(
            'INVALID_STATUS_TRANSITION',
            'You cannot deactivate your own account.',
          );
        }
        assertAnotherAdmin(current, admins, 'deactivated');
      }

      const next = {
        isActive,
        fullName: input.fullName ?? current.full_name,
        email: email ?? current.email,
        designation:
          input.designation === undefined ? (current.designation ?? null) : input.designation,
        phone: input.phone === undefined ? current.phone : input.phone,
      };
      const updated = await users.updateManagedUser(tx, current.id, next);

      // Only losing access ends the user's sessions. Correcting a name or an
      // address must not sign somebody out in the middle of an order.
      if (current.is_active && !isActive) await revokeAllForUser(tx, updated.id);

      await writeAudit(tx, {
        actorUserId: input.actorId,
        action: 'user.updated',
        entityType: 'user',
        entityId: updated.id,
        metadata: { before: auditedFields(current), after: auditedFields(updated) },
      });
      return updated;
    });
  } catch (error) {
    if (email && isUniqueViolation(error)) throw await emailTaken(db, email);
    throw error;
  }
}

function auditedFields(user: users.UserRow) {
  return {
    fullName: user.full_name,
    email: user.email,
    role: user.role,
    designation: user.designation ?? null,
    phone: user.phone,
    isActive: user.is_active,
  };
}

function assertAnotherAdmin(user: users.UserRow, activeAdmins: number[], done: string): void {
  if (user.role === 'ADMIN' && user.is_active && !activeAdmins.some((id) => id !== user.id)) {
    throw unprocessable(
      'INVALID_STATUS_TRANSITION',
      `The last active administrator cannot be ${done}.`,
    );
  }
}

/**
 * Give a user a new password chosen by the administrator. Every session ends,
 * and the user has to pick a password of their own at the next sign-in.
 */
export async function resetPassword(
  db: Database,
  input: { userId: number; actorId: number; password: string; bcryptCost: number },
): Promise<void> {
  if (input.userId === input.actorId) {
    throw unprocessable(
      'INVALID_STATUS_TRANSITION',
      'Use "Change password" on your own account page instead.',
    );
  }
  assertPasswordAcceptable(input.password);
  const passwordHash = await hashPassword(input.password, input.bcryptCost);
  await withTransaction(db, async (tx) => {
    const user = await users.lockUserForManagement(tx, input.userId);
    if (!user) throw notFound('User not found.');
    await users.setPassword(tx, user.id, passwordHash, true);
    await revokeAllForUser(tx, user.id);
    await writeAudit(tx, {
      actorUserId: input.actorId,
      action: 'user.password_reset',
      entityType: 'user',
      entityId: user.id,
      metadata: {},
    });
  });
}

/** Permanently remove an account that has never been used for anything. */
export async function deleteUser(db: Database, input: { userId: number; actorId: number }) {
  try {
    return await withTransaction(db, async (tx) => {
      const admins = await users.lockActiveAdmins(tx);
      const current = await users.lockUserForManagement(tx, input.userId);
      if (!current) throw notFound('User not found.');
      if (current.id === input.actorId) {
        throw unprocessable('INVALID_STATUS_TRANSITION', 'You cannot delete your own account.');
      }
      assertAnotherAdmin(current, admins, 'deleted');

      await users.deleteUserById(tx, current.id);
      await writeAudit(tx, {
        actorUserId: input.actorId,
        action: 'user.deleted',
        entityType: 'user',
        entityId: current.id,
        metadata: { deletedUser: { id: current.id, ...auditedFields(current) } },
      });
      return { id: current.id };
    });
  } catch (error) {
    if (isForeignKeyViolation(error)) {
      throw unprocessable(
        'INVALID_STATUS_TRANSITION',
        'This account has records such as orders, budget entries or delivery days, so it cannot be deleted. Deactivate it instead: the person can no longer sign in and the history stays.',
      );
    }
    throw error;
  }
}
