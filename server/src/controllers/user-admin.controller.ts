import type { Request, Response } from 'express';
import type { Database } from '../db/pool.js';
import { currentUser } from '../middleware/auth.js';
import {
  deleteUser,
  resetPassword as resetPasswordService,
  updateUser,
} from '../services/user-admin.service.js';
import { presentUserRow } from '../views/auth.view.js';
import {
  listActiveTeachers as listActiveTeacherRows,
  listManagedUsers as listManagedUserRows,
} from '../models/user.model.js';
import { badRequest } from '../utils/errors.js';
import { hasField, readPathId } from '../utils/request.js';
import {
  requireBoolean,
  requireObject,
  requireString,
  ValidationError,
} from '../utils/validation.js';
import { readPhone, requireEmail } from '../services/auth.service.js';

const EDITABLE_FIELDS = ['isActive', 'fullName', 'email', 'designation', 'phone'];

export function patchUser(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const userId = readPathId(req);
    const body = requireObject(req.body ?? {}, 'body');
    const fields = Object.keys(body);
    if (fields.length === 0 || fields.some((key) => !EDITABLE_FIELDS.includes(key))) {
      throw badRequest('Only isActive, fullName, email, designation and phone may be changed.');
    }

    const designation = body['designation'];
    const updated = await updateUser(db, {
      userId,
      actorId: currentUser(req).id,
      ...(hasField(body, 'isActive')
        ? { isActive: requireBoolean(body['isActive'], 'isActive') }
        : {}),
      ...(hasField(body, 'fullName')
        ? { fullName: requireString(body['fullName'], 'fullName', { maxLength: 200 }) }
        : {}),
      ...(hasField(body, 'email') ? { email: requireEmail(body['email']) } : {}),
      ...(hasField(body, 'designation')
        ? {
            designation:
              designation === null || designation === ''
                ? null
                : requireString(designation, 'designation', { maxLength: 200 }),
          }
        : {}),
      ...(hasField(body, 'phone') ? { phone: readPhone(body['phone']) } : {}),
    });
    res.status(200).json({ data: presentUserRow(updated) });
  };
}

/** POST /api/staff/users/:id/password: an administrator sets a temporary password. */
export function resetPassword(deps: { db: Database; bcryptCost: number }) {
  return async (req: Request, res: Response): Promise<void> => {
    const userId = readPathId(req);
    const { password } = requireObject(req.body ?? {}, 'body');
    if (typeof password !== 'string') {
      throw new ValidationError([
        { field: 'password', issue: 'invalid_type', message: 'password must be a string' },
      ]);
    }
    await resetPasswordService(deps.db, {
      userId,
      actorId: currentUser(req).id,
      password,
      bcryptCost: deps.bcryptCost,
    });
    res.status(200).json({ data: { id: userId } });
  };
}

export function removeUser(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const result = await deleteUser(db, { userId: readPathId(req), actorId: currentUser(req).id });
    res.status(200).json({ data: result });
  };
}

/** GET /api/staff/users: every account, without credentials, for administrators. */
export function listManagedUsers(db: Database) {
  return async (_req: Request, res: Response): Promise<void> => {
    const rows = await listManagedUserRows(db);
    res.status(200).json({ data: rows.map(presentUserRow), meta: { total: rows.length } });
  };
}

/** GET /api/staff/teachers: active teachers, for filters and forms. */
export function listActiveTeachers(db: Database) {
  return async (_req: Request, res: Response): Promise<void> => {
    const rows = await listActiveTeacherRows(db);
    res.status(200).json({
      data: rows.map((row) => ({ id: row.id, fullName: row.full_name, email: row.email })),
      meta: { total: rows.length },
    });
  };
}
