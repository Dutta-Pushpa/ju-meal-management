import type { Request, Response } from 'express';
import type { Database } from '../db/pool.js';
import { currentUser } from '../middleware/auth.js';
import { badRequest } from '../utils/errors.js';
import { requireObject, requireString } from '../utils/validation.js';
import { getTeacherDashboard, updateOwnDepartment } from '../services/teacher-dashboard.service.js';
import { presentTeacherDashboard, presentTeacherProfile } from '../views/teacher-dashboard.view.js';

export function getDashboard(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const actor = currentUser(req);
    const data = await getTeacherDashboard(db, actor.id);
    res.status(200).json({ data: presentTeacherDashboard(data) });
  };
}

export function patchOwnProfile(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const actor = currentUser(req);
    const body = requireObject(req.body ?? {}, 'body');
    if (Object.keys(body).length !== 1 || !Object.hasOwn(body, 'department')) {
      throw badRequest('Only the department field may be updated.');
    }
    const raw = body['department'];
    let department: string | null;
    if (raw === null) {
      department = null;
    } else {
      department = requireString(raw, 'department', { maxLength: 200 }).trim() || null;
    }
    const profile = await updateOwnDepartment(db, actor.id, department);
    res.status(200).json({ data: presentTeacherProfile(profile) });
  };
}
