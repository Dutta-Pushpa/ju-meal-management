import type { Queryable } from '../db/pool.js';
import type { BudgetRequestStatus } from '@ju/shared';

export interface BudgetRequestRow {
  id: number;
  teacher_id: number;
  budget_period_id: number;
  requested_amount_paisa: number;
  reason: string;
  status: BudgetRequestStatus;
  decision_note: string | null;
  decided_by: number | null;
  decided_at: Date | null;
  withdrawn_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface BudgetRequestFilters {
  status?: BudgetRequestStatus | undefined;
  periodId?: number | undefined;
}

const REQUEST_COLUMNS = `
  id, teacher_id, budget_period_id, requested_amount_paisa, reason, status,
  decision_note, decided_by, decided_at, withdrawn_at, created_at, updated_at`;

export async function insertBudgetRequest(
  db: Queryable,
  input: {
    teacherId: number;
    periodId: number;
    amountPaisa: number;
    reason: string;
  },
): Promise<BudgetRequestRow> {
  const { rows } = await db.query<BudgetRequestRow>(
    `INSERT INTO budget_requests (teacher_id, budget_period_id, requested_amount_paisa, reason)
     VALUES ($1, $2, $3, $4)
     RETURNING ${REQUEST_COLUMNS}`,
    [input.teacherId, input.periodId, input.amountPaisa, input.reason],
  );
  return rows[0]!;
}

export async function lockBudgetRequest(
  db: Queryable,
  id: number,
): Promise<BudgetRequestRow | undefined> {
  const { rows } = await db.query<BudgetRequestRow>(
    `SELECT ${REQUEST_COLUMNS} FROM budget_requests WHERE id = $1 FOR UPDATE`,
    [id],
  );
  return rows[0];
}

export async function findBudgetRequest(
  db: Queryable,
  id: number,
): Promise<BudgetRequestRow | undefined> {
  const { rows } = await db.query<BudgetRequestRow>(
    `SELECT ${REQUEST_COLUMNS} FROM budget_requests WHERE id = $1`,
    [id],
  );
  return rows[0];
}

export async function countTeacherBudgetRequests(
  db: Queryable,
  teacherId: number,
  filters: BudgetRequestFilters,
): Promise<number> {
  const { rows } = await db.query<{ total: number }>(
    `SELECT count(*)::int AS total FROM budget_requests
      WHERE teacher_id = $1
        AND ($2::text IS NULL OR status = $2)
        AND ($3::bigint IS NULL OR budget_period_id = $3)`,
    [teacherId, filters.status ?? null, filters.periodId ?? null],
  );
  return rows[0]!.total;
}

export async function listTeacherBudgetRequests(
  db: Queryable,
  teacherId: number,
  filters: BudgetRequestFilters,
  limit: number,
  offset: number,
): Promise<BudgetRequestRow[]> {
  const { rows } = await db.query<BudgetRequestRow>(
    `SELECT ${REQUEST_COLUMNS} FROM budget_requests
      WHERE teacher_id = $1
        AND ($2::text IS NULL OR status = $2)
        AND ($3::bigint IS NULL OR budget_period_id = $3)
      ORDER BY created_at DESC, id DESC
      LIMIT $4 OFFSET $5`,
    [teacherId, filters.status ?? null, filters.periodId ?? null, limit, offset],
  );
  return rows;
}

export async function countBudgetRequests(
  db: Queryable,
  filters: BudgetRequestFilters & { teacherId?: number | undefined },
): Promise<number> {
  const { rows } = await db.query<{ total: number }>(
    `SELECT count(*)::int AS total FROM budget_requests
      WHERE ($1::text IS NULL OR status = $1)
        AND ($2::bigint IS NULL OR budget_period_id = $2)
        AND ($3::bigint IS NULL OR teacher_id = $3)`,
    [filters.status ?? null, filters.periodId ?? null, filters.teacherId ?? null],
  );
  return rows[0]!.total;
}

export async function listBudgetRequests(
  db: Queryable,
  filters: BudgetRequestFilters & { teacherId?: number | undefined },
  limit: number,
  offset: number,
): Promise<BudgetRequestRow[]> {
  const { rows } = await db.query<BudgetRequestRow>(
    `SELECT ${REQUEST_COLUMNS} FROM budget_requests
      WHERE ($1::text IS NULL OR status = $1)
        AND ($2::bigint IS NULL OR budget_period_id = $2)
        AND ($3::bigint IS NULL OR teacher_id = $3)
      ORDER BY created_at DESC, id DESC
      LIMIT $4 OFFSET $5`,
    [filters.status ?? null, filters.periodId ?? null, filters.teacherId ?? null, limit, offset],
  );
  return rows;
}

export async function decideBudgetRequest(
  db: Queryable,
  id: number,
  input: {
    status: 'APPROVED' | 'REJECTED';
    decisionNote: string | null;
    decidedBy: number;
  },
): Promise<BudgetRequestRow> {
  const { rows } = await db.query<BudgetRequestRow>(
    `UPDATE budget_requests
        SET status = $2, decision_note = $3, decided_by = $4, decided_at = now()
      WHERE id = $1 AND status = 'PENDING'
      RETURNING ${REQUEST_COLUMNS}`,
    [id, input.status, input.decisionNote, input.decidedBy],
  );
  return rows[0]!;
}

export async function withdrawBudgetRequest(db: Queryable, id: number): Promise<BudgetRequestRow> {
  const { rows } = await db.query<BudgetRequestRow>(
    `UPDATE budget_requests
        SET status = 'WITHDRAWN', withdrawn_at = now()
      WHERE id = $1 AND status = 'PENDING'
      RETURNING ${REQUEST_COLUMNS}`,
    [id],
  );
  return rows[0]!;
}

export async function budgetPeriodExists(db: Queryable, periodId: number): Promise<boolean> {
  const { rows } = await db.query<{ id: number }>(`SELECT id FROM budget_periods WHERE id = $1`, [
    periodId,
  ]);
  return rows.length > 0;
}

export async function teacherExists(db: Queryable, teacherId: number): Promise<boolean> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM users WHERE id = $1 AND role = 'TEACHER'`,
    [teacherId],
  );
  return rows.length > 0;
}
