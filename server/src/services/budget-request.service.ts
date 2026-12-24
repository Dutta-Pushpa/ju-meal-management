import type { Database } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { badRequest, conflict, notFound, unprocessable } from '../utils/errors.js';
import { writeMoneyEntry } from './budget-admin.service.js';
import { writeAudit } from '../models/audit.model.js';
import * as requests from '../models/budget-request.model.js';
import * as budget from '../models/budget.model.js';
import { currentDhakaMonth } from '../utils/dhaka-month.js';

export type BudgetRequestType = 'budget_increase' | 'debt_allowance';

export async function createBudgetRequest(
  db: Database,
  input: {
    teacherId: number;
    requestType: BudgetRequestType;
    amountMinor: number;
    reason: string;
  },
) {
  return withTransaction(db, async (tx) => {
    // Locking the teacher makes a double click wait, so it finds the first one.
    if (!(await budget.lockTeacher(tx, input.teacherId))) throw notFound('Teacher not found.');
    if (await requests.hasPendingRequest(tx, input.teacherId, input.requestType)) {
      throw conflict(
        'REQUEST_ALREADY_PENDING',
        'You already have a request of this kind waiting for a decision.',
      );
    }
    const id = await requests.insertBudgetRequest(tx, input);
    await writeAudit(tx, {
      actorUserId: input.teacherId,
      action: 'budget.request.created',
      entityType: 'budget_request',
      entityId: id,
      metadata: {
        requestType: input.requestType,
        amountMinor: input.amountMinor,
        reason: input.reason,
      },
    });
    return (await requests.findBudgetRequest(tx, id))!;
  });
}

export async function listBudgetRequests(
  db: Database,
  filters: { teacherId?: number | undefined; status?: string | undefined },
  page: number,
  perPage: number,
) {
  const total = await requests.countBudgetRequests(db, filters);
  const rows = await requests.listBudgetRequests(db, filters, perPage, (page - 1) * perPage);
  return { rows, total };
}

/**
 * Approve or reject a pending budget request. An approved budget_increase is
 * recorded as cash added to the current Dhaka month; an approved debt_allowance
 * raises how far below zero this teacher may go.
 */
export async function decideBudgetRequest(
  db: Database,
  input: {
    requestId: number;
    decision: 'approved' | 'rejected';
    note: string | undefined;
    actorUserId: number;
  },
) {
  return withTransaction(db, async (tx) => {
    const existing = await requests.findBudgetRequest(tx, input.requestId);
    if (!existing) throw notFound('Budget request not found.');
    const decided = await requests.decideBudgetRequest(tx, input.requestId, {
      status: input.decision,
      decidedBy: input.actorUserId,
    });
    if (!decided) throw badRequest('This request was already decided.');

    if (input.decision === 'approved') {
      const teacher = await budget.lockTeacher(tx, existing.teacher_id);
      if (!teacher?.is_active) {
        throw unprocessable(
          'INVALID_STATUS_TRANSITION',
          'This teacher is inactive, so the request can only be rejected.',
        );
      }
      if (existing.request_type === 'budget_increase') {
        await writeMoneyEntry(
          tx,
          'topup',
          {
            ...currentDhakaMonth(),
            teacherId: existing.teacher_id,
            amountMinor: existing.amount_minor,
            actorUserId: input.actorUserId,
            reason: `Budget request #${existing.id} approved${input.note ? `: ${input.note}` : ''}`,
          },
          { budgetRequestId: existing.id },
        );
      } else {
        await requests.addDebtAllowance(tx, existing.teacher_id, existing.amount_minor);
      }
    }

    await writeAudit(tx, {
      actorUserId: input.actorUserId,
      action: 'budget.request.decided',
      entityType: 'budget_request',
      entityId: input.requestId,
      metadata: {
        decision: input.decision,
        requestType: existing.request_type,
        amountMinor: existing.amount_minor,
        teacherId: existing.teacher_id,
        note: input.note ?? null,
      },
    });
    return (await requests.findBudgetRequest(tx, input.requestId))!;
  });
}
