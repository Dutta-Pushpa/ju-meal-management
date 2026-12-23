import type { Request, Response } from 'express';
import type { Database } from '../db/pool.js';
import { currentUser } from '../middleware/auth.js';
import { badRequest } from '../utils/errors.js';
import { requireEnum, requireInt, requireObject, requireString } from '../utils/validation.js';
import {
  createBudgetRequest as createBudgetRequestService,
  decideBudgetRequest as decideBudgetRequestService,
  getBudgetRequestsForAdmin,
  getTeacherBudgetRequests,
  withdrawBudgetRequest as withdrawBudgetRequestService,
} from '../services/budget-request.service.js';
import { presentBudgetRequest } from '../views/budget-request.view.js';
import type { BudgetRequestFilters } from '../models/budget-request.model.js';
import { BUDGET_REQUEST_STATUSES } from '@ju/shared';

const MAX_AMOUNT_PAISA = Number.MAX_SAFE_INTEGER;

/** POST /teacher/budget-requests — the authenticated teacher asks. */
export function createBudgetRequest(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const actor = currentUser(req);
    const body = requireObject(req.body ?? {}, 'body');
    const row = await createBudgetRequestService(db, {
      teacherId: actor.id,
      periodId: requireInt(body['budgetPeriodId'], 'budgetPeriodId', { min: 1 }),
      amountPaisa: requireInt(body['amountPaisa'], 'amountPaisa', {
        min: 1,
        max: MAX_AMOUNT_PAISA,
      }),
      reason: requireString(body['reason'], 'reason', { maxLength: 500 }),
    });
    res.status(201).json({ data: presentBudgetRequest(row) });
  };
}

/** GET /teacher/budget-requests — the authenticated teacher's own requests. */
export function listMyBudgetRequests(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const actor = currentUser(req);
    const filters = readFilters(req);
    const page = readIntQuery(req, 'page', 1, 1_000_000);
    const pageSize = readIntQuery(req, 'pageSize', 20, 100);
    const result = await getTeacherBudgetRequests(db, actor.id, filters, page, pageSize);
    res.status(200).json({
      data: result.requests.map(presentBudgetRequest),
      meta: { total: result.total, page, pageSize },
    });
  };
}

/** POST /teacher/budget-requests/:id/withdraw — teacher withdraws a pending request. */
export function withdrawBudgetRequest(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const actor = currentUser(req);
    const row = await withdrawBudgetRequestService(db, {
      requestId: readId(req),
      teacherId: actor.id,
    });
    res.status(200).json({ data: presentBudgetRequest(row) });
  };
}

/** GET /staff/budget-requests — admin queue, newest first. */
export function listBudgetRequests(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const filters = {
      ...readFilters(req),
      teacherId: readOptionalIntQuery(req, 'teacherId'),
    };
    const page = readIntQuery(req, 'page', 1, 1_000_000);
    const pageSize = readIntQuery(req, 'pageSize', 20, 100);
    const result = await getBudgetRequestsForAdmin(db, filters, page, pageSize);
    res.status(200).json({
      data: result.requests.map(presentBudgetRequest),
      meta: { total: result.total, page, pageSize },
    });
  };
}

/** PATCH /staff/budget-requests/:id — approve or reject with a decision note. */
export function decideBudgetRequest(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const actor = currentUser(req);
    const body = requireObject(req.body ?? {}, 'body');
    const decision = requireEnum(body['decision'], 'decision', ['APPROVED', 'REJECTED'] as const);
    const decisionNote = readDecisionNote(body, decision);
    const row = await decideBudgetRequestService(db, {
      requestId: readId(req),
      decision,
      decisionNote,
      actorId: actor.id,
    });
    res.status(200).json({ data: presentBudgetRequest(row) });
  };
}

function readDecisionNote(
  body: Record<string, unknown>,
  decision: 'APPROVED' | 'REJECTED',
): string | null {
  const raw = body['decisionNote'] ?? body['note'];
  if (raw === undefined || raw === null) {
    if (decision === 'APPROVED') {
      throw badRequest('decisionNote is required when approving a budget request.');
    }
    return null;
  }
  return requireString(raw, 'decisionNote', { maxLength: 500 });
}

function readFilters(req: Request): BudgetRequestFilters {
  const rawStatus = req.query['status'];
  const status =
    rawStatus === undefined ? undefined : requireEnum(rawStatus, 'status', BUDGET_REQUEST_STATUSES);
  const periodId = readOptionalIntQuery(req, 'period');
  return {
    ...(status !== undefined ? { status } : {}),
    ...(periodId !== undefined ? { periodId } : {}),
  };
}

function readId(req: Request): number {
  const raw = req.params['id'];
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw badRequest('id must be a positive integer.');
  }
  return requireInt(Number(raw), 'id', { min: 1 });
}

function readOptionalIntQuery(req: Request, key: string): number | undefined {
  const raw = req.query[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw badRequest(`${key} must be a positive integer.`);
  }
  return requireInt(Number(raw), key, { min: 1, max: Number.MAX_SAFE_INTEGER });
}

function readIntQuery(req: Request, key: string, fallback: number, max: number): number {
  const raw = req.query[key];
  if (raw === undefined) return fallback;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw badRequest(`${key} must be a positive integer.`);
  }
  return requireInt(Number(raw), key, { min: 1, max });
}
