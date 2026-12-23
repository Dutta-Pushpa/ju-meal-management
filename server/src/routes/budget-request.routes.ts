import { Router } from 'express';
import type { Database } from '../db/pool.js';
import {
  createBudgetRequest,
  decideBudgetRequest,
  listBudgetRequests,
  listMyBudgetRequests,
  withdrawBudgetRequest,
} from '../controllers/budget-request.controller.js';
import { requireAuth, requireRole, requireRoleWithPermission } from '../middleware/auth.js';

/**
 * Teacher budget requests.
 *
 * Teacher routes live under `/teacher` (mounted alongside the existing
 * teacher-budget router); the admin queue lives under `/staff` next to the
 * other staff budget endpoints. Decisions require ADMIN or STAFF with
 * `budgets:decide_requests`.
 */
export function createTeacherBudgetRequestRouter(deps: {
  db: Database;
  jwtSecret: string;
}): Router {
  const router = Router();
  const auth = requireAuth({ db: deps.db, jwtSecret: deps.jwtSecret });
  const teacher = requireRole('TEACHER');
  router.post('/budget-requests', auth, teacher, createBudgetRequest(deps.db));
  router.get('/budget-requests', auth, teacher, listMyBudgetRequests(deps.db));
  router.post('/budget-requests/:id/withdraw', auth, teacher, withdrawBudgetRequest(deps.db));
  return router;
}

export function createStaffBudgetRequestRouter(deps: { db: Database; jwtSecret: string }): Router {
  const router = Router();
  const auth = requireAuth({ db: deps.db, jwtSecret: deps.jwtSecret });
  const canDecide = requireRoleWithPermission(['STAFF'], 'budgets:decide_requests');
  router.get('/budget-requests', auth, canDecide, listBudgetRequests(deps.db));
  router.patch('/budget-requests/:id', auth, canDecide, decideBudgetRequest(deps.db));
  return router;
}
