import type { Request, Response } from 'express';
import type { Database } from '../db/pool.js';
import { currentUser } from '../middleware/auth.js';
import {
  clearDay,
  getRoutine,
  saveDay,
  saveRoutine,
  type RoutineAssignment,
} from '../services/delivery.service.js';
import { todayInDhaka } from '../utils/dhaka-month.js';
import { badRequest } from '../utils/errors.js';
import { readDateQuery } from '../utils/request.js';
import { requireInt, requireIsoDate, requireObject, requireString } from '../utils/validation.js';
import { presentDeliveryDay, presentRoutineDay } from '../views/delivery.view.js';

const DEFAULT_DAYS = 14;
const MAX_DAYS = 62;

function addDays(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00.000Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

/** GET /api/delivery/routine?from&to: open to every signed-in role. */
export function readRoutine(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const from = readDateQuery(req, 'from') ?? todayInDhaka();
    const to = readDateQuery(req, 'to') ?? addDays(from, DEFAULT_DAYS - 1);
    if (to < from) throw badRequest('from must be on or before to.');
    if (to > addDays(from, MAX_DAYS - 1)) throw badRequest(`Ask for at most ${MAX_DAYS} days.`);
    const { week, days } = await getRoutine(db, from, to);
    res.status(200).json({
      data: { week: week.map(presentRoutineDay), days: days.map(presentDeliveryDay) },
    });
  };
}

function readStaffId(value: unknown): number | null {
  if (value === undefined) throw badRequest('staffId is required; use null for nobody.');
  return value === null ? null : requireInt(value, 'staffId', { min: 1 });
}

/** PUT /api/delivery/routine: `{ week: [{ weekday, staffId }] }`. */
export function putRoutine(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const { week } = requireObject(req.body ?? {}, 'body');
    if (!Array.isArray(week) || week.length === 0) {
      throw badRequest('week must list at least one day.');
    }
    const assignments: RoutineAssignment[] = week.map((entry) => {
      const day = requireObject(entry, 'week');
      return {
        weekday: requireInt(day['weekday'], 'weekday', { min: 0, max: 6 }),
        staffId: readStaffId(day['staffId']),
      };
    });
    if (new Set(assignments.map((day) => day.weekday)).size !== assignments.length) {
      throw badRequest('Each day of the week may appear only once.');
    }
    await saveRoutine(db, assignments, currentUser(req).id);
    await readRoutine(db)(req, res);
  };
}

/** PUT /api/delivery/days/:date: `{ staffId, note }`. */
export function putDay(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const date = requireIsoDate(req.params['date'], 'date');
    const body = requireObject(req.body ?? {}, 'body');
    const note = body['note'];
    await saveDay(db, {
      date,
      staffId: readStaffId(body['staffId']),
      note:
        note === undefined || note === null || note === ''
          ? null
          : requireString(note, 'note', { maxLength: 200 }),
      actorId: currentUser(req).id,
    });
    res.status(200).json({ data: await readOneDay(db, date) });
  };
}

/** DELETE /api/delivery/days/:date: follow the weekly routine again. */
export function deleteDay(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const date = requireIsoDate(req.params['date'], 'date');
    await clearDay(db, date, currentUser(req).id);
    res.status(200).json({ data: await readOneDay(db, date) });
  };
}

async function readOneDay(db: Database, date: string) {
  const { days } = await getRoutine(db, date, date);
  return presentDeliveryDay(days[0]!);
}
