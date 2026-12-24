-- =============================================================================
-- 0003_delivery_routine_and_topups.sql
--
-- Adds the delivery routine and cash top-ups, and renames the money columns.
-- Nothing is deleted: columns are renamed in place and every amount keeps its
-- value. Money stays a bigint count of hundredths of a taka ("minor units").
--
-- There is deliberately no 0002 in this repository. A shared database already
-- records a migration called 0002_user_password_change, which was applied from a
-- branch that was never merged. The IF NOT EXISTS clauses below bring such a
-- database and a brand new one to exactly the same schema.
-- =============================================================================

-- Columns that some existing databases are missing.
ALTER TABLE users ADD COLUMN IF NOT EXISTS debt_allowance_paisa bigint NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;
ALTER TABLE orders ALTER COLUMN status SET DEFAULT 'CONFIRMED';

COMMENT ON COLUMN users.must_change_password IS
  'Set when an administrator chose the password; the user must replace it first.';

-- -----------------------------------------------------------------------------
-- Money columns: renamed, never recalculated.
-- -----------------------------------------------------------------------------
ALTER TABLE users RENAME COLUMN debt_allowance_paisa TO debt_allowance_minor;
ALTER TABLE menu_items RENAME COLUMN price_paisa TO price_minor;
ALTER TABLE budget_allocations RENAME COLUMN amount_paisa TO amount_minor;
ALTER TABLE budget_monthly_allocations RENAME COLUMN allocated_paisa TO allocated_minor;
ALTER TABLE budget_monthly_allocations RENAME COLUMN carried_forward_paisa TO carried_forward_minor;
ALTER TABLE budget_requests RENAME COLUMN amount_paisa TO amount_minor;
ALTER TABLE budget_ledger RENAME COLUMN amount_paisa TO amount_minor;
ALTER TABLE orders RENAME COLUMN total_paisa TO total_minor;
ALTER TABLE orders RENAME COLUMN alternative_unit_price_paisa TO alternative_unit_price_minor;
ALTER TABLE orders RENAME COLUMN actual_cost_paisa TO actual_cost_minor;
ALTER TABLE order_items RENAME COLUMN unit_price_paisa_snapshot TO unit_price_minor_snapshot;
ALTER TABLE order_items RENAME COLUMN line_total_paisa TO line_total_minor;

UPDATE app_settings SET key = 'max_debt_minor' WHERE key = 'max_debt_paisa';
UPDATE app_settings
   SET description = 'How far below zero a balance may go when debt is allowed. Zero means no debt.'
 WHERE key = 'max_debt_minor';
UPDATE app_settings
   SET description = 'How many orders a teacher may place while below zero, counted since the balance was last clear. Zero means none.'
 WHERE key = 'max_additional_orders';

-- -----------------------------------------------------------------------------
-- Cash a teacher pays in during the month, kept apart from corrections.
-- -----------------------------------------------------------------------------
ALTER TABLE budget_ledger DROP CONSTRAINT budget_ledger_entry_type_check;
ALTER TABLE budget_ledger ADD CONSTRAINT budget_ledger_entry_type_check
  CHECK (entry_type IN ('allocation', 'topup', 'debit', 'refund', 'adjustment'));
ALTER TABLE budget_ledger ADD CONSTRAINT budget_ledger_topup_positive_check
  CHECK (entry_type <> 'topup' OR amount_minor > 0);

-- -----------------------------------------------------------------------------
-- Who delivers on which day.
--
-- The weekly routine is versioned by effective_from, so changing next week's
-- rota never rewrites who was on duty last week. A row for a single date in
-- delivery_day_overrides wins over the weekly routine; one with no staff member
-- means there is no delivery that day.
-- -----------------------------------------------------------------------------
CREATE TABLE delivery_routine (
  id             bigserial   PRIMARY KEY,
  -- 0 is Sunday, as in EXTRACT(DOW).
  weekday        smallint    NOT NULL,
  -- NULL means nobody is assigned from this date on.
  staff_id       bigint      REFERENCES users (id) ON DELETE RESTRICT,
  effective_from date        NOT NULL,
  created_by     bigint      REFERENCES users (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT delivery_routine_weekday_check CHECK (weekday BETWEEN 0 AND 6),
  CONSTRAINT delivery_routine_weekday_from_unique UNIQUE (weekday, effective_from)
);

CREATE TABLE delivery_day_overrides (
  delivery_date date        PRIMARY KEY,
  staff_id      bigint      REFERENCES users (id) ON DELETE RESTRICT,
  note          text,
  created_by    bigint      REFERENCES users (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX delivery_routine_staff_idx ON delivery_routine (staff_id);
CREATE INDEX delivery_day_overrides_staff_idx ON delivery_day_overrides (staff_id);

CREATE TRIGGER delivery_day_overrides_set_updated_at
  BEFORE UPDATE ON delivery_day_overrides
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
