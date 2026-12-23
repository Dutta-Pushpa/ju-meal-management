-- =============================================================================
-- 0004_order_costs_and_cancellation.sql
--
-- Order cancellation detail and actual-cost tracking.
--
-- `total_paisa` remains the estimate: the server-priced snapshot total that
-- was debited when the order was placed. The new columns record what really
-- happened afterwards without rewriting that estimate or any item line:
--
--   * cancelled_reason / cancelled_by -- who cancelled and why. The refund
--     amount itself stays derivable from budget_ledger, which remains the
--     source of truth for money; these columns exist so the teacher-facing
--     order detail can show the cancellation without a ledger join and so a
--     cancelled order is self-describing in history.
--   * actual_total_paisa / actual_cost_note / actual_cost_recorded_at --
--     the vendor's real charge, recorded by staff at delivery. NULL until
--     delivery. The item lines and the estimate are never touched.
--   * estimated_total_paisa -- GENERATED from total_paisa so readers (and
--     the API) have an unambiguous name for the estimate. It is stored so
--     it can be indexed and selected like any other column.
--
-- The 20% ceiling on actual cost and the "note required above the estimate"
-- rule are enforced by the service layer, because they need the order row
-- locked and a readable error. The CHECK constraints below keep impossible
-- values out even if a future code path forgets those checks.
-- =============================================================================

ALTER TABLE orders
  ADD COLUMN estimated_total_paisa bigint GENERATED ALWAYS AS (total_paisa) STORED,
  ADD COLUMN cancelled_reason text,
  ADD COLUMN cancelled_by bigint REFERENCES users (id) ON DELETE RESTRICT,
  ADD COLUMN actual_total_paisa bigint,
  ADD COLUMN actual_cost_note text,
  ADD COLUMN actual_cost_recorded_at timestamptz,
  ADD COLUMN actual_cost_recorded_by bigint REFERENCES users (id) ON DELETE RESTRICT;

ALTER TABLE orders
  ADD CONSTRAINT orders_actual_total_check
    CHECK (actual_total_paisa IS NULL OR actual_total_paisa >= 0),
  ADD CONSTRAINT orders_actual_cost_note_check
    CHECK (
      actual_total_paisa IS NULL
      OR actual_total_paisa <= total_paisa
      OR COALESCE(length(btrim(actual_cost_note)), 0) > 0
    ),
  ADD CONSTRAINT orders_actual_cost_fields_check
    CHECK (
      (actual_total_paisa IS NULL) = (actual_cost_recorded_at IS NULL)
      AND (actual_total_paisa IS NULL) = (actual_cost_recorded_by IS NULL)
    );

-- Backfill for orders cancelled before this migration: the actor and reason
-- survive in order_status_events and the refund in budget_ledger, so history
-- stays complete instead of going blank at the migration boundary. This must
-- run before the cancellation constraints below are added: existing cancelled
-- rows have NULL cancelled_by / cancelled_reason until this UPDATE runs, and
-- PostgreSQL validates a new CHECK against existing rows immediately.
-- Old cancellations recorded no reason (order_status_events.note is nullable),
-- so those rows get an explicit fallback rather than a blank reason.
UPDATE orders o
   SET cancelled_reason = COALESCE(NULLIF(btrim(e.note), ''), 'Cancelled before cancellation details were recorded'),
       cancelled_by = e.changed_by
  FROM order_status_events e
 WHERE o.status = 'CANCELLED'
   AND e.order_id = o.id
   AND e.order_item_id IS NULL
   AND e.new_status = 'CANCELLED';

-- Any cancelled order still missing an actor (no matching order-level event)
-- falls back to the teacher who placed the order, who is the only actor that
-- can be derived safely from the order row itself.
UPDATE orders o
   SET cancelled_reason = COALESCE(NULLIF(btrim(o.cancelled_reason), ''), 'Cancelled before cancellation details were recorded'),
       cancelled_by = COALESCE(o.cancelled_by, o.teacher_id)
 WHERE o.status = 'CANCELLED';

ALTER TABLE orders
  ADD CONSTRAINT orders_cancelled_by_check
    CHECK (
      (status = 'CANCELLED' AND cancelled_by IS NOT NULL)
      OR (status <> 'CANCELLED' AND cancelled_by IS NULL)
    ),
  ADD CONSTRAINT orders_cancelled_reason_check
    CHECK (
      (status = 'CANCELLED' AND COALESCE(length(btrim(cancelled_reason)), 0) > 0)
      OR status <> 'CANCELLED'
    );

CREATE INDEX orders_cancelled_by_idx ON orders (cancelled_by)
  WHERE cancelled_by IS NOT NULL;
CREATE INDEX orders_actual_cost_idx ON orders (actual_total_paisa)
  WHERE actual_total_paisa IS NOT NULL;
