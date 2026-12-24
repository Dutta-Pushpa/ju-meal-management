import type { BudgetRequestRow } from '../models/budget-request.model.js';
import { presentMoney } from '../utils/money.js';

export function presentBudgetRequest(row: BudgetRequestRow) {
  return {
    id: row.id,
    teacher: { id: row.teacher_id, fullName: row.teacher_name },
    requestType: row.request_type,
    amount: presentMoney(Number(row.amount_minor)),
    reason: row.reason,
    status: row.status,
    decidedBy: row.decided_by ? { id: row.decided_by, fullName: row.decided_by_name } : null,
    decidedAt: row.decided_at ? row.decided_at : null,
    createdAt: row.created_at,
  };
}
