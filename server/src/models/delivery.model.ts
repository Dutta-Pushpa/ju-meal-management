import type { Queryable } from '../db/pool.js';

/**
 * Who delivers on which day.
 *
 * The weekly routine is versioned by the date it starts, so a change never
 * rewrites past days. An entry for a single date wins over the routine.
 */

export interface DeliveryDayRow {
  delivery_date: string;
  /** 0 is Sunday. */
  weekday: number;
  staff_id: number | null;
  staff_name: string | null;
  staff_phone: string | null;
  /** False when the person on the rota can no longer sign in. */
  staff_active: boolean | null;
  is_override: boolean;
  note: string | null;
}

/** The person responsible for each day in a range of dates. */
export async function listDeliveryDays(
  db: Queryable,
  from: string,
  to: string,
): Promise<DeliveryDayRow[]> {
  const { rows } = await db.query<DeliveryDayRow>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS delivery_date,
            EXTRACT(DOW FROM day)::int AS weekday,
            staff.id AS staff_id, staff.full_name AS staff_name, staff.phone AS staff_phone,
            staff.is_active AS staff_active,
            (o.delivery_date IS NOT NULL) AS is_override, o.note
       FROM generate_series($1::date, $2::date, INTERVAL '1 day') AS day
       LEFT JOIN delivery_day_overrides o ON o.delivery_date = day::date
       LEFT JOIN LATERAL (
         SELECT r.staff_id FROM delivery_routine r
          WHERE r.weekday = EXTRACT(DOW FROM day) AND r.effective_from <= day::date
          ORDER BY r.effective_from DESC LIMIT 1
       ) routine ON true
       LEFT JOIN users staff
         ON staff.id = CASE WHEN o.delivery_date IS NOT NULL THEN o.staff_id ELSE routine.staff_id END
      ORDER BY day`,
    [from, to],
  );
  return rows;
}

export interface RoutineDayRow {
  weekday: number;
  staff_id: number | null;
  staff_name: string | null;
  staff_phone: string | null;
  staff_active: boolean | null;
}

/** The weekly routine in force on a date: always seven rows, from Sunday. */
export async function listRoutine(db: Queryable, onDate: string): Promise<RoutineDayRow[]> {
  const { rows } = await db.query<RoutineDayRow>(
    `SELECT d.weekday, staff.id AS staff_id, staff.full_name AS staff_name,
            staff.phone AS staff_phone, staff.is_active AS staff_active
       FROM generate_series(0, 6) AS d(weekday)
       LEFT JOIN LATERAL (
         SELECT r.staff_id FROM delivery_routine r
          WHERE r.weekday = d.weekday AND r.effective_from <= $1::date
          ORDER BY r.effective_from DESC LIMIT 1
       ) routine ON true
       LEFT JOIN users staff ON staff.id = routine.staff_id
      ORDER BY d.weekday`,
    [onDate],
  );
  return rows;
}

/** The given ids that belong to active staff, locked so they stay that way. */
export async function lockActiveStaff(db: Queryable, ids: number[]): Promise<number[]> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM users
      WHERE id = ANY($1::bigint[]) AND role = 'STAFF' AND is_active
      ORDER BY id FOR SHARE`,
    [ids],
  );
  return rows.map((row) => row.id);
}

export async function saveRoutineDay(
  db: Queryable,
  input: { weekday: number; staffId: number | null; effectiveFrom: string; actorId: number },
): Promise<void> {
  await db.query(
    `INSERT INTO delivery_routine (weekday, staff_id, effective_from, created_by)
     VALUES ($1, $2, $3::date, $4)
     ON CONFLICT (weekday, effective_from) DO UPDATE
        SET staff_id = EXCLUDED.staff_id, created_by = EXCLUDED.created_by, created_at = now()`,
    [input.weekday, input.staffId, input.effectiveFrom, input.actorId],
  );
}

export async function saveDayOverride(
  db: Queryable,
  input: { date: string; staffId: number | null; note: string | null; actorId: number },
): Promise<void> {
  await db.query(
    `INSERT INTO delivery_day_overrides (delivery_date, staff_id, note, created_by)
     VALUES ($1::date, $2, $3, $4)
     ON CONFLICT (delivery_date) DO UPDATE
        SET staff_id = EXCLUDED.staff_id, note = EXCLUDED.note, created_by = EXCLUDED.created_by`,
    [input.date, input.staffId, input.note, input.actorId],
  );
}

export async function removeDayOverride(db: Queryable, date: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `DELETE FROM delivery_day_overrides WHERE delivery_date = $1::date`,
    [date],
  );
  return (rowCount ?? 0) > 0;
}
