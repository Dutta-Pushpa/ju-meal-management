import type { ApiSuccessResponse, Permission, Role } from '@ju/shared';
import type { ManagedUserRow } from '../models/user.model.js';
import { toAuthUser, type AuthUser } from '../services/auth.service.js';

/**
 * Response presenters.
 *
 * Views are pure functions that turn model output into the public JSON shape.
 * They contain no database access and no business rules, which is what keeps
 * the wire format in one place instead of spread across controllers.
 */

export interface UserView {
  id: number;
  fullName: string;
  email: string;
  role: Role;
  designation?: string | null;
  phone: string | null;
  permissions: Permission[];
  isActive: boolean;
  /** The user has to choose a password of their own before doing anything else. */
  mustChangePassword: boolean;
  createdAt: string;
}

/**
 * Present a user.
 *
 * `password_hash` is never part of this function's input, which is deliberate:
 * there is no code path that can add it by accident later.
 */
export function presentUser(user: AuthUser): UserView {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    role: user.role,
    designation: user.designation ?? null,
    phone: user.phone,
    permissions: user.permissions,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt.toISOString(),
  };
}

/** The same shape, straight from a database row. */
export function presentUserRow(row: ManagedUserRow): UserView {
  return presentUser(toAuthUser(row));
}

export interface SessionView {
  accessToken: string;
  tokenType: 'Bearer';
  expiresAt: string;
  user: UserView;
}

export function presentLogin(
  user: UserView,
  token: { accessToken: string; tokenType: 'Bearer'; expiresAt: Date },
): ApiSuccessResponse<SessionView> {
  return {
    data: {
      accessToken: token.accessToken,
      tokenType: token.tokenType,
      expiresAt: token.expiresAt.toISOString(),
      user,
    },
  };
}
