-- Multi-restaurant teacher checkout, vendor schedules, item customizations, and edits.
-- Existing orders remain vendor orders; checkout_batches provides the consolidated
-- teacher-side summary without changing historical order semantics.

ALTER TABLE food_locations
  ADD COLUMN IF NOT EXISTS operating_days jsonb NOT NULL DEFAULT '[1,2,3,4,5,6]'::jsonb,
  ADD COLUMN IF NOT EXISTS opens_at time,
  ADD COLUMN IF NOT EXISTS closes_at time,
  ADD COLUMN IF NOT EXISTS collection_time time,
  ADD COLUMN IF NOT EXISTS delivery_time time;

ALTER TABLE menu_items
  ADD COLUMN IF NOT EXISTS customization_options jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS customizations jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE checkout_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  order_date date NOT NULL,
  idempotency_key text NOT NULL,
  total_paisa bigint NOT NULL CHECK (total_paisa > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT checkout_batches_key_unique UNIQUE (teacher_id, idempotency_key)
);
CREATE INDEX checkout_batches_teacher_date_idx ON checkout_batches (teacher_id, order_date DESC);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS checkout_batch_id uuid REFERENCES checkout_batches (id) ON DELETE SET NULL;
CREATE INDEX orders_checkout_batch_idx ON orders (checkout_batch_id) WHERE checkout_batch_id IS NOT NULL;

CREATE TABLE order_edit_events (
  id bigserial PRIMARY KEY,
  order_id bigint NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  teacher_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  previous_total_paisa bigint NOT NULL,
  new_total_paisa bigint NOT NULL,
  delta_paisa bigint NOT NULL CHECK (delta_paisa <> 0),
  previous_items jsonb NOT NULL,
  new_items jsonb NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_edit_events_order_idx ON order_edit_events (order_id, created_at DESC);

ALTER TABLE menu_items
  ADD CONSTRAINT menu_items_customization_options_array_check
  CHECK (jsonb_typeof(customization_options) = 'array');
ALTER TABLE food_locations
  ADD CONSTRAINT food_locations_operating_days_array_check
  CHECK (jsonb_typeof(operating_days) = 'array');
