-- =============================================================================
-- 0005_budget_requests.sql
--
-- Teacher budget requests.
--
-- A teacher who needs more (or different) budget asks, an administrator
-- decides, and the teacher can withdraw the ask while it is still pending.
-- Until now there was no such table: allocations were created directly by
-- staff, so a teacher had no way to ask and an admin's reasoning had nowhere
-- to live.
--
-- Lifecycle: PENDING -> APPROVED | REJECTED | WITHDRAWN. Decided and
-- withdrawn rows are terminal and kept for history; nothing is deleted.
--
-- `decision_note` is the admin's explanation and is what the teacher sees
-- alongside the outcome. `withdrawn_at` records when the teacher took the
-- request back, so "pending" is always derivable from the row itself.
--
-- Approving a request does NOT move money by itself in this migration: the
-- service records an explicit adjustment ledger entry (with the decision
-- note as its reason) in the same transaction as the approval, so the
-- ledger stays the single source of truth for balances.
-- =============================================================================

CREATE TABLE budget_requests (
  id                bigserial   PRIMARY KEY,
  teacher_id        bigint      NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  budget_period_id  bigint      NOT NULL REFERENCES budget_periods (id) ON DELETE RESTRICT,
  requested_amount_paisa bigint NOT NULL,
  reason            text        NOT NULL,
  status            text        NOT NULL DEFAULT 'PENDING',
  decision_note     text,
  decided_by        bigint      REFERENCES users (id) ON DELETE RESTRICT,
  decided_at        timestamptz,
  withdrawn_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT budget_requests_amount_check CHECK (requested_amount_paisa > 0),
  CONSTRAINT budget_requests_reason_check CHECK (length(btrim(reason)) > 0),
  CONSTRAINT budget_requests_status_check
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN')),
  -- A decision and a withdrawal are mutually exclusive ways to leave PENDING.
  CONSTRAINT budget_requests_outcome_check
    CHECK (
      (status = 'PENDING' AND decided_by IS NULL AND decided_at IS NULL
        AND decision_note IS NULL AND withdrawn_at IS NULL)
      OR (status IN ('APPROVED', 'REJECTED') AND decided_by IS NOT NULL
        AND decided_at IS NOT NULL AND withdrawn_at IS NULL)
      OR (status = 'WITHDRAWN' AND withdrawn_at IS NOT NULL
        AND decided_by IS NULL AND decided_at IS NULL)
    ),
  CONSTRAINT budget_requests_decision_note_check
    CHECK (
      status <> 'APPROVED'
      OR COALESCE(length(btrim(decision_note)), 0) > 0
    )
);

-- The teacher's inbox and the admin's queue both filter on teacher/period
-- plus status; these indexes cover exactly those reads.
CREATE INDEX budget_requests_teacher_status_idx
  ON budget_requests (teacher_id, status, created_at DESC);
CREATE INDEX budget_requests_period_status_idx
  ON budget_requests (budget_period_id, status, created_at DESC);
CREATE INDEX budget_requests_pending_idx
  ON budget_requests (status, created_at) WHERE status = 'PENDING';

CREATE TRIGGER budget_requests_set_updated_at
  BEFORE UPDATE ON budget_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
