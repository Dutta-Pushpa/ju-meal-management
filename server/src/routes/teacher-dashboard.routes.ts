import { Router } from 'express';
import type { Database } from '../db/pool.js';
import { getDashboard, patchOwnProfile } from '../controllers/teacher-dashboard.controller.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

export function createTeacherDashboardRouter(deps: { db: Database; jwtSecret: string }): Router {
  const router = Router();
  const auth = requireAuth({ db: deps.db, jwtSecret: deps.jwtSecret });
  const teacher = requireRole('TEACHER');
  router.get('/dashboard', auth, teacher, getDashboard(deps.db));
  router.patch('/profile', auth, teacher, patchOwnProfile(deps.db));
  return router;
}
