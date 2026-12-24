import type { Request, Response } from 'express';
import type { Database } from '../db/pool.js';
import { currentUser } from '../middleware/auth.js';
import { badRequest } from '../utils/errors.js';
import {
  requireBoolean,
  requireInt,
  requireIsoDate,
  requireObject,
  requireString,
} from '../utils/validation.js';
import { presentMoney } from '../utils/money.js';
import {
  addCash,
  adjustBudget,
  allocateBudget,
  allocateToRemaining,
  changeDebtAllowance,
  createBudgetPeriod,
  getBudgetHistory,
  getBudgetLedger as getBudgetLedgerService,
  getMonthlySummary,
  getMonthTransactions,
  MAX_ENTRY_MINOR,
} from '../services/budget-admin.service.js';
import {
  presentAllocation,
  presentBudgetEntry,
  presentMonthTransactions,
  presentMonthlyBudget,
  presentBudgetHistory,
} from '../views/budget-admin.view.js';
import { currentDhakaMonth } from '../utils/dhaka-month.js';

const NAME_MAX_LENGTH = 100;
const REASON_MAX_LENGTH = 500;

export function createPeriod(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const actor = currentUser(req);
    const body = requireObject(req.body ?? {}, 'body');
    const name = requireString(body['name'], 'name', { maxLength: NAME_MAX_LENGTH });
    const startsOn = requireIsoDate(body['startsOn'], 'startsOn');
    const endsOn = requireIsoDate(body['endsOn'], 'endsOn');

    if (endsOn < startsOn) throw badRequest('endsOn must be on or after startsOn.');

    const period = await createBudgetPeriod(db, { name, startsOn, endsOn }, actor.id);
    res.status(201).json({
      data: {
        id: period.id,
        name: period.name,
        startsOn: period.starts_on,
        endsOn: period.ends_on,
        isActive: period.is_active,
        createdAt: period.created_at.toISOString(),
        rolledOverBalance: period.rolledOverBalance,
      },
    });
  };
}

/** The part that allocations, cash and corrections have in common. */
function readMoneyEntry(req: Request, options: { min: number; fallbackReason?: string }) {
  const body = requireObject(req.body ?? {}, 'body');
  const amountMinor = requireInt(body['amountMinor'], 'amountMinor', {
    min: options.min,
    max: MAX_ENTRY_MINOR,
  });
  if (amountMinor === 0) throw badRequest('amountMinor must not be zero.');
  const reason = body['reason'] ?? options.fallbackReason;
  return {
    ...readYearMonth(body),
    amountMinor,
    reason: requireString(reason, 'reason', { maxLength: REASON_MAX_LENGTH }),
    actorUserId: currentUser(req).id,
  };
}

function readTeacherId(req: Request): number {
  const body = requireObject(req.body ?? {}, 'body');
  return requireInt(body['teacherId'], 'teacherId', { min: 1 });
}

export function allocate(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const result = await allocateBudget(db, {
      ...readMoneyEntry(req, { min: 1, fallbackReason: 'Monthly allocation' }),
      teacherId: readTeacherId(req),
    });
    res.status(201).json({ data: presentAllocation(result) });
  };
}

/** POST /staff/budgets/allocations/remaining: one amount for everyone without one. */
export function allocateRemaining(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const input = readMoneyEntry(req, { min: 1, fallbackReason: 'Monthly allocation' });
    const { teacherIds } = await allocateToRemaining(db, input);
    res.status(201).json({ data: { allocatedCount: teacherIds.length, teacherIds } });
  };
}

/** POST /staff/budgets/cash: money a teacher paid in. */
export function topUp(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const entry = await addCash(db, {
      ...readMoneyEntry(req, { min: 1, fallbackReason: 'Cash paid in' }),
      teacherId: readTeacherId(req),
    });
    res.status(201).json({ data: presentBudgetEntry(entry) });
  };
}

export function adjust(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const { allowNegative } = requireObject(req.body ?? {}, 'body');
    const entry = await adjustBudget(db, {
      ...readMoneyEntry(req, { min: -MAX_ENTRY_MINOR }),
      teacherId: readTeacherId(req),
      allowNegative:
        allowNegative === undefined ? false : requireBoolean(allowNegative, 'allowNegative'),
    });
    res.status(201).json({ data: presentBudgetEntry(entry) });
  };
}

/** PUT /staff/budgets/debt-allowance: how far below zero one teacher may go. */
export function putDebtAllowance(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const body = requireObject(req.body ?? {}, 'body');
    const teacherId = readTeacherId(req);
    const amountMinor = requireInt(body['amountMinor'], 'amountMinor', {
      min: 0,
      max: MAX_ENTRY_MINOR,
    });
    await changeDebtAllowance(db, { teacherId, amountMinor, actorUserId: currentUser(req).id });
    res.status(200).json({ data: { teacherId, debtAllowance: presentMoney(amountMinor) } });
  };
}

/** GET /staff/budgets/monthly?year&month: the monthly budget table and its totals. */
export function getMonthlyBudget(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const at = readYearMonth(req.query);
    const rows = await getMonthlySummary(db, at.year, at.month);
    res.status(200).json(presentMonthlyBudget(rows, at));
  };
}

/** GET /staff/budgets/ledger?teacherId&year&month — teacher ledger of one month. */
export function getBudgetLedger(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const teacherId = readQueryInt(req, 'teacherId');
    const { year, month } = readYearMonth(req.query);
    const page = readOptionalQueryInt(req, 'page', 1, 1_000_000);
    const perPage = readOptionalQueryInt(req, 'perPage', 20, 100);
    const result = await getBudgetLedgerService(db, teacherId, year, month, page, perPage);
    res.status(200).json({
      data: result.entries.map(presentBudgetEntry),
      meta: { total: result.total, page, perPage },
    });
  };
}

/** GET /staff/budgets/transactions?year&month&teacherId — successful orders of the month. */
export function getTransactions(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const { year, month } = readYearMonth(req.query);
    const teacherQuery = req.query['teacherId'];
    const teacherId =
      teacherQuery === undefined || teacherQuery === ''
        ? undefined
        : readOptionalQueryInt(req, 'teacherId', undefined, Number.MAX_SAFE_INTEGER);
    const page = readOptionalQueryInt(req, 'page', 1, 1_000_000);
    const perPage = readOptionalQueryInt(req, 'perPage', 50, 100);
    const result = await getMonthTransactions(db, {
      year,
      month,
      teacherId,
      page,
      perPage,
    });
    res.status(200).json({
      ...presentMonthTransactions(result.rows),
      meta: { total: result.total, page, perPage },
    });
  };
}

/** GET /staff/budgets/history?year&month — last six months of allocations. */
export function getHistory(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const { year, month } = readYearMonth(req.query);
    const history = await getBudgetHistory(db, year, month);
    res.status(200).json({ data: presentBudgetHistory(history) });
  };
}

/** Reads year/month from a body or query object; defaults to the current
 * Dhaka month when both are omitted. Exported for reuse by report controllers. */
export function readYearMonth(source: unknown): { year: number; month: number } {
  const record = (source ?? {}) as Record<string, unknown>;
  const yearRaw = record['year'];
  const monthRaw = record['month'];
  if (yearRaw === undefined && monthRaw === undefined) return currentDhakaMonth();
  const year = readYearMonthInt(yearRaw, 'year', 2000, 2099);
  const month = readYearMonthInt(monthRaw, 'month', 1, 12);
  return { year, month };
}

function readYearMonthInt(raw: unknown, name: string, min: number, max: number): number {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw)) throw badRequest(`${name} must be an integer.`);
    return requireInt(raw, name, { min, max });
  }
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw badRequest(`${name} must be a positive integer.`);
  }
  return requireInt(Number(raw), name, { min, max });
}

function readQueryInt(req: Request, key: string): number {
  return readOptionalQueryInt(req, key, undefined, Number.MAX_SAFE_INTEGER);
}

function readOptionalQueryInt(
  req: Request,
  key: string,
  fallback: number | undefined,
  max: number,
): number {
  const raw = req.query[key];
  if (raw === undefined && fallback !== undefined) return fallback;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw badRequest(`${key} must be a positive integer.`);
  }
  return requireInt(Number(raw), key, { min: 1, max });
}
