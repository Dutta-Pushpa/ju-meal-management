-- =============================================================================
-- 0006_cancel_undelivered_orders.sql
--
-- An order that is not delivered on its day is cancelled when the day is over,
-- and the teacher gets the money back. Nobody does this by hand, so the refund
-- and the history of the order may be without a person.
-- =============================================================================

ALTER TABLE budget_ledger ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE budget_ledger ADD CONSTRAINT budget_ledger_actor_check
  CHECK (created_by IS NOT NULL OR (entry_type = 'refund' AND order_id IS NOT NULL));

ALTER TABLE order_status_events ALTER COLUMN changed_by DROP NOT NULL;
ALTER TABLE order_status_events ADD CONSTRAINT order_status_events_actor_check
  CHECK (changed_by IS NOT NULL OR new_status = 'CANCELLED');

COMMENT ON COLUMN budget_ledger.created_by IS
  'Who made the entry. NULL for the refund of an order that was cancelled automatically.';
COMMENT ON COLUMN order_status_events.changed_by IS
  'Who made the change. NULL when the order was cancelled automatically.';

-- Finds the orders that are still open without reading all the others.
CREATE INDEX orders_open_date_idx ON orders (order_date)
  WHERE status IN ('CONFIRMED', 'COLLECTED');

-- The rule starts today. Earlier orders were placed without it, and many were
-- delivered but never marked, so staff decide about those.
INSERT INTO app_settings (key, value, description) VALUES
  ('auto_cancel_from', to_jsonb(to_char(now() AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD')),
   'Orders for this day and later are cancelled and refunded when they are not delivered by the end of their day.')
ON CONFLICT (key) DO NOTHING;
