import type { Request, Response } from 'express';
import type { Database } from '../db/pool.js';
import { badRequest } from '../utils/errors.js';
import { requireInt, requireIsoDate } from '../utils/validation.js';
import {
  getBudgetReport,
  getDailyReport,
  getMonthlyTeacherReport,
} from '../services/staff-report.service.js';
import {
  presentBudgetReport,
  presentDailyReport,
  presentMonthlyTeacherReport,
} from '../views/staff-report.view.js';
import { readYearMonth } from './budget-admin.controller.js';

export function dailyReport(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const date = requireIsoDate(req.query['date'], 'date');
    const result = await getDailyReport(db, date);
    res.status(200).json({ data: presentDailyReport(result) });
  };
}

export function budgetReport(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const rawPeriod = req.query['period'];
    if (typeof rawPeriod !== 'string' || !/^\d+$/.test(rawPeriod)) {
      throw badRequest('period must be a positive integer.');
    }
    const periodId = requireInt(Number(rawPeriod), 'period', {
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
    });
    res.status(200).json(presentBudgetReport(await getBudgetReport(db, periodId)));
  };
}

/** GET /staff/reports/monthly?year&month — six-month per-teacher report. */
export function monthlyReport(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const { year, month } = readYearMonth(req.query);
    const months = await getMonthlyTeacherReport(db, year, month);
    res.status(200).json({ data: presentMonthlyTeacherReport(months) });
  };
}
