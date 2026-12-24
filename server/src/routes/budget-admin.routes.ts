import { Router } from 'express';
import type { Database } from '../db/pool.js';
import {
  adjust,
  allocate,
  allocateRemaining,
  createPeriod,
  getBudgetLedger,
  getHistory,
  getMonthlyBudget,
  getTransactions,
  putDebtAllowance,
  topUp,
} from '../controllers/budget-admin.controller.js';
import { decideRequest, staffListRequests } from '../controllers/budget-request.controller.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

/**
 * Budgets belong to the administrator. Staff may read the monthly table, so
 * that they can answer a teacher's question, and nothing else.
 */
export function createBudgetAdminRouter(deps: { db: Database; jwtSecret: string }): Router {
  const router = Router();
  const auth = requireAuth({ db: deps.db, jwtSecret: deps.jwtSecret });
  const admin = requireRole('ADMIN');

  router.get('/budgets/monthly', auth, requireRole('STAFF', 'ADMIN'), getMonthlyBudget(deps.db));

  router.post('/budgets/allocations', auth, admin, allocate(deps.db));
  router.post('/budgets/allocations/remaining', auth, admin, allocateRemaining(deps.db));
  router.post('/budgets/cash', auth, admin, topUp(deps.db));
  router.post('/budgets/adjustments', auth, admin, adjust(deps.db));
  router.put('/budgets/debt-allowance', auth, admin, putDebtAllowance(deps.db));
  router.get('/budgets/ledger', auth, admin, getBudgetLedger(deps.db));
  router.get('/budgets/transactions', auth, admin, getTransactions(deps.db));
  router.get('/budgets/history', auth, admin, getHistory(deps.db));

  // Requests from teachers for more budget or permission to go into debt.
  router.get('/budget-requests', auth, admin, staffListRequests(deps.db));
  router.post('/budget-requests/:id/decision', auth, admin, decideRequest(deps.db));

  // Budget periods predate monthly budgets and are kept for old records only.
  router.post('/budget-periods', auth, admin, createPeriod(deps.db));
  return router;
}
