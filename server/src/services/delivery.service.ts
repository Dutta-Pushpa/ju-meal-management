import { withTransaction, type Database, type Queryable } from '../db/pool.js';
import { writeAudit } from '../models/audit.model.js';
import * as delivery from '../models/delivery.model.js';
import { badRequest, notFound } from '../utils/errors.js';
import { todayInDhaka } from '../utils/dhaka-month.js';

export interface RoutineAssignment {
  weekday: number;
  staffId: number | null;
}

/** The weekly routine as it stands today, and who delivers on each date asked for. */
export async function getRoutine(db: Database, from: string, to: string) {
  const [week, days] = await Promise.all([
    delivery.listRoutine(db, todayInDhaka()),
    delivery.listDeliveryDays(db, from, to),
  ]);
  return { week, days };
}

async function assertActiveStaff(tx: Queryable, ids: Array<number | null>): Promise<void> {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  if (wanted.length === 0) return;
  const found = await delivery.lockActiveStaff(tx, wanted);
  if (found.length !== wanted.length) {
    throw badRequest('Only an active staff member can be given a delivery day.');
  }
}

/** Change the weekly routine from today on. Days already past keep their record. */
export async function saveRoutine(
  db: Database,
  assignments: RoutineAssignment[],
  actorId: number,
): Promise<void> {
  const effectiveFrom = todayInDhaka();
  await withTransaction(db, async (tx) => {
    const current = new Map(
      (await delivery.listRoutine(tx, effectiveFrom)).map((row) => [row.weekday, row.staff_id]),
    );
    // Leaving a day as it is stays possible even if that person is now inactive.
    const changed = assignments.filter((day) => current.get(day.weekday) !== day.staffId);
    if (changed.length === 0) return;
    await assertActiveStaff(
      tx,
      changed.map((day) => day.staffId),
    );
    for (const day of changed) {
      await delivery.saveRoutineDay(tx, { ...day, effectiveFrom, actorId });
    }
    await writeAudit(tx, {
      actorUserId: actorId,
      action: 'delivery.routine.changed',
      entityType: 'delivery_routine',
      entityId: undefined,
      metadata: { effectiveFrom, changed },
    });
  });
}

function assertNotPast(date: string): void {
  if (date < todayInDhaka()) throw badRequest('A day that has passed cannot be changed.');
}

/** Put somebody else, or nobody, on one date without touching the routine. */
export async function saveDay(
  db: Database,
  input: { date: string; staffId: number | null; note: string | null; actorId: number },
): Promise<void> {
  assertNotPast(input.date);
  await withTransaction(db, async (tx) => {
    await assertActiveStaff(tx, [input.staffId]);
    await delivery.saveDayOverride(tx, input);
    await writeAudit(tx, {
      actorUserId: input.actorId,
      action: 'delivery.day.changed',
      entityType: 'delivery_day',
      entityId: undefined,
      metadata: { date: input.date, staffId: input.staffId, note: input.note },
    });
  });
}

/** Go back to the weekly routine for one date. */
export async function clearDay(db: Database, date: string, actorId: number): Promise<void> {
  assertNotPast(date);
  await withTransaction(db, async (tx) => {
    if (!(await delivery.removeDayOverride(tx, date))) {
      throw notFound('This day already follows the weekly routine.');
    }
    await writeAudit(tx, {
      actorUserId: actorId,
      action: 'delivery.day.cleared',
      entityType: 'delivery_day',
      entityId: undefined,
      metadata: { date },
    });
  });
}
