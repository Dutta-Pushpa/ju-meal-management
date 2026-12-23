import type { Database } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { notFound, unprocessable } from '../utils/errors.js';
import { writeAudit } from '../models/audit.model.js';
import * as requests from '../models/budget-request.model.js';
import * as budget from '../models/budget.model.js';
import type { BudgetRequestFilters, BudgetRequestRow } from '../models/budget-request.model.js';

/**
 * Teacher budget requests.
 *
 * A teacher asks for an amount in a period with a reason. An administrator
 * (ADMIN, or STAFF with `budgets:decide_requests`) approves or rejects it
 * with a decision note that the teacher can read. The teacher may withdraw
 * the request while it is still pending. Approving credits the requested
 * amount as an explicit ledger adjustment in the same transaction, so the
 * ledger remains the source of truth and the decision note is the reason
 * recorded against that money.
 */

export async function createBudgetRequest(
  db: Database,
  input: {
    teacherId: number;
    periodId: number;
    amountPaisa: number;
    reason: string;
  },
): Promise<BudgetRequestRow> {
  return withTransaction(db, async (tx) => {
    if (!(await requests.teacherExists(tx, input.teacherId))) {
      throw notFound('Teacher not found.');
    }
    if (!(await requests.budgetPeriodExists(tx, input.periodId))) {
      throw notFound('Budget period not found.');
    }
    const row = await requests.insertBudgetRequest(tx, input);
    await writeAudit(tx, {
      actorUserId: input.teacherId,
      action: 'budget.request.created',
      entityType: 'budget_request',
      entityId: row.id,
      metadata: {
        teacherId: input.teacherId,
        budgetPeriodId: input.periodId,
        amountPaisa: input.amountPaisa,
        reason: input.reason,
      },
    });
    return row;
  });
}

export async function getTeacherBudgetRequests(
  db: Database,
  teacherId: number,
  filters: BudgetRequestFilters,
  page: number,
  pageSize: number,
) {
  const total = await requests.countTeacherBudgetRequests(db, teacherId, filters);
  const rows = await requests.listTeacherBudgetRequests(
    db,
    teacherId,
    filters,
    pageSize,
    (page - 1) * pageSize,
  );
  return { requests: rows, total };
}

export async function getBudgetRequestsForAdmin(
  db: Database,
  filters: BudgetRequestFilters & { teacherId?: number | undefined },
  page: number,
  pageSize: number,
) {
  const total = await requests.countBudgetRequests(db, filters);
  const rows = await requests.listBudgetRequests(db, filters, pageSize, (page - 1) * pageSize);
  return { requests: rows, total };
}

export async function decideBudgetRequest(
  db: Database,
  input: {
    requestId: number;
    decision: 'APPROVED' | 'REJECTED';
    decisionNote: string | null;
    actorId: number;
  },
): Promise<BudgetRequestRow> {
  return withTransaction(db, async (tx) => {
    const existing = await requests.lockBudgetRequest(tx, input.requestId);
    if (!existing) throw notFound('Budget request not found.');
    if (existing.status !== 'PENDING') {
      throw unprocessable(
        'BUDGET_REQUEST_NOT_PENDING',
        'Only a pending budget request can be decided.',
      );
    }
    const decided = await requests.decideBudgetRequest(tx, input.requestId, {
      status: input.decision,
      decisionNote: input.decisionNote,
      decidedBy: input.actorId,
    });
    if (input.decision === 'APPROVED') {
      await budget.insertAdjustment(tx, {
        teacherId: existing.teacher_id,
        periodId: existing.budget_period_id,
        amountPaisa: existing.requested_amount_paisa,
        actorUserId: input.actorId,
        reason: input.decisionNote ?? `Budget request #${existing.id} approved`,
      });
    }
    await writeAudit(tx, {
      actorUserId: input.actorId,
      action: 'budget.request.decided',
      entityType: 'budget_request',
      entityId: existing.id,
      metadata: {
        teacherId: existing.teacher_id,
        budgetPeriodId: existing.budget_period_id,
        amountPaisa: existing.requested_amount_paisa,
        decision: input.decision,
        decisionNote: input.decisionNote,
      },
    });
    return decided;
  });
}

export async function withdrawBudgetRequest(
  db: Database,
  input: { requestId: number; teacherId: number },
): Promise<BudgetRequestRow> {
  return withTransaction(db, async (tx) => {
    const existing = await requests.lockBudgetRequest(tx, input.requestId);
    // Another teacher's request is indistinguishable from a missing one.
    if (!existing || existing.teacher_id !== input.teacherId) {
      throw notFound('Budget request not found.');
    }
    if (existing.status !== 'PENDING') {
      throw unprocessable(
        'BUDGET_REQUEST_NOT_PENDING',
        'Only a pending budget request can be withdrawn.',
      );
    }
    const withdrawn = await requests.withdrawBudgetRequest(tx, input.requestId);
    await writeAudit(tx, {
      actorUserId: input.teacherId,
      action: 'budget.request.withdrawn',
      entityType: 'budget_request',
      entityId: existing.id,
      metadata: {
        teacherId: existing.teacher_id,
        budgetPeriodId: existing.budget_period_id,
        amountPaisa: existing.requested_amount_paisa,
      },
    });
    return withdrawn;
  });
}
