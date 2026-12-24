import { Router } from 'express';
import type { Database } from '../db/pool.js';
import {
  budgetReport,
  dailyReport,
  monthlyReport,
} from '../controllers/staff-report.controller.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

export function createStaffReportRouter(deps: { db: Database; jwtSecret: string }): Router {
  const router = Router();
  const auth = requireAuth({ db: deps.db, jwtSecret: deps.jwtSecret });
  // Staff see the day they are working on. Teachers' money is for administrators.
  const admin = requireRole('ADMIN');
  router.get('/reports/daily', auth, requireRole('STAFF', 'ADMIN'), dailyReport(deps.db));
  router.get('/reports/monthly', auth, admin, monthlyReport(deps.db));
  router.get('/reports/budget', auth, admin, budgetReport(deps.db));
  return router;
}
