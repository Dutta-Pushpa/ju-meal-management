import type { Queryable } from '../db/pool.js';

export interface TeacherDashboardProfileRow {
  id: number;
  full_name: string;
  email: string;
  designation: string | null;
  department: string | null;
}

export interface DashboardPeriodRow {
  id: number;
  name: string;
  starts_on: string;
  ends_on: string;
}

export interface OrderingContextRow {
  today: string;
  local_time: string;
  cutoff_time: string;
  timezone: string;
  disabled_dates: string[];
}

export interface DashboardRestaurantRow {
  id: number;
  name: string;
  name_bn: string | null;
  description: string | null;
  menu_item_id: number | null;
  menu_item_name: string | null;
  menu_item_description: string | null;
  category: string | null;
  price_paisa: number | null;
  customization_options: unknown[] | null;
}

export async function findTeacherProfile(
  db: Queryable,
  teacherId: number,
): Promise<TeacherDashboardProfileRow | undefined> {
  const { rows } = await db.query<TeacherDashboardProfileRow>(
    `SELECT id, full_name, email, designation, department
       FROM users
      WHERE id = $1 AND role = 'TEACHER' AND is_active`,
    [teacherId],
  );
  return rows[0];
}

export async function updateTeacherDepartment(
  db: Queryable,
  teacherId: number,
  department: string | null,
): Promise<TeacherDashboardProfileRow | undefined> {
  const { rows } = await db.query<TeacherDashboardProfileRow>(
    `UPDATE users
        SET department = $2, updated_at = now()
      WHERE id = $1 AND role = 'TEACHER' AND is_active
      RETURNING id, full_name, email, designation, department`,
    [teacherId, department],
  );
  return rows[0];
}

export async function findOrderingContext(db: Queryable): Promise<OrderingContextRow> {
  const { rows } = await db.query<OrderingContextRow>(
    `WITH settings AS (
       SELECT
         COALESCE((SELECT value #>> '{}' FROM app_settings WHERE key = 'timezone'), 'Asia/Dhaka') AS timezone,
         COALESCE((SELECT value #>> '{}' FROM app_settings WHERE key = 'order_cutoff_time'), '12:00') AS cutoff_time,
         COALESCE((SELECT value FROM app_settings WHERE key = 'ordering_disabled_dates'), '[]'::jsonb) AS disabled_dates
     )
     SELECT to_char((now() AT TIME ZONE timezone)::date, 'YYYY-MM-DD') AS today,
            to_char(now() AT TIME ZONE timezone, 'HH24:MI') AS local_time,
            cutoff_time, timezone, disabled_dates
       FROM settings`,
  );
  return rows[0]!;
}

export async function findActiveBudgetPeriod(
  db: Queryable,
  businessDate: string,
): Promise<DashboardPeriodRow | undefined> {
  const { rows } = await db.query<DashboardPeriodRow>(
    `SELECT id, name, to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(ends_on, 'YYYY-MM-DD') AS ends_on
       FROM budget_periods
      WHERE is_active AND $1::date BETWEEN starts_on AND ends_on
      LIMIT 1`,
    [businessDate],
  );
  return rows[0];
}

export async function listAvailableRestaurants(db: Queryable): Promise<DashboardRestaurantRow[]> {
  const { rows } = await db.query<DashboardRestaurantRow>(
    `SELECT l.id, l.name, l.name_bn, l.description,
            m.id AS menu_item_id, m.name AS menu_item_name,
            m.description AS menu_item_description, m.category, m.price_paisa, m.customization_options
       FROM food_locations l
       LEFT JOIN menu_items m
         ON m.food_location_id = l.id AND m.is_active AND m.is_available
      WHERE l.is_active
      ORDER BY l.name, m.category NULLS LAST, m.name, m.id`,
  );
  return rows;
}

export interface DashboardTransactionRow {
  id: number;
  budget_period_id: number;
  entry_type: 'allocation' | 'debit' | 'refund' | 'adjustment';
  amount_paisa: number;
  order_id: number | null;
  reason: string | null;
  created_by: number;
  created_at: Date;
}

export async function listRecentTransactions(
  db: Queryable,
  teacherId: number,
): Promise<DashboardTransactionRow[]> {
  const { rows } = await db.query<DashboardTransactionRow>(
    `SELECT id, budget_period_id, entry_type, amount_paisa, order_id, reason, created_by, created_at
       FROM budget_ledger
      WHERE teacher_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT 6`,
    [teacherId],
  );
  return rows;
}
