-- =============================================================================
-- 0005_mixed_orders_and_overdraft.sql
--
-- 1. One order may hold dishes from several food locations. The location moves
--    from the order to each of its dishes.
-- 2. The real cost is recorded for each dish, so a price that turned out
--    different is charged, and reported, where it belongs.
-- 3. One order may exceed the balance; the next needs the account topped up.
--
-- Always true from here on, for every order:
--   orders.total_minor = SUM(COALESCE(actual_cost_minor, line_total_minor))
-- =============================================================================

ALTER TABLE order_items
  ADD COLUMN food_location_id  bigint REFERENCES food_locations (id) ON DELETE RESTRICT,
  ADD COLUMN actual_cost_minor bigint,
  ADD CONSTRAINT order_items_actual_cost_check
    CHECK (actual_cost_minor IS NULL OR actual_cost_minor >= 0);

UPDATE order_items i SET food_location_id = o.food_location_id
  FROM orders o WHERE o.id = i.order_id;

ALTER TABLE order_items ALTER COLUMN food_location_id SET NOT NULL;
CREATE INDEX order_items_location_idx ON order_items (food_location_id, order_id);

-- Orders whose cost was changed as a whole: share the new cost out over the
-- dishes by price. The differences of a running total always add up exactly.
WITH lines AS (
  SELECT i.id, i.line_total_minor AS line, o.total_minor AS cost,
         SUM(i.line_total_minor) OVER (PARTITION BY i.order_id)::bigint AS ordered,
         SUM(i.line_total_minor) OVER (PARTITION BY i.order_id ORDER BY i.id)::bigint AS running
    FROM order_items i JOIN orders o ON o.id = i.order_id
)
UPDATE order_items i
   SET actual_cost_minor = l.cost * l.running / l.ordered - l.cost * (l.running - l.line) / l.ordered
  FROM lines l
 WHERE l.id = i.id AND l.cost <> l.ordered;

-- The dishes now decide what is still to be collected, so they must agree with
-- orders that were moved on as a whole.
UPDATE order_items i SET status = o.status
  FROM orders o
 WHERE o.id = i.order_id
   AND ((o.status = 'DELIVERED' AND i.status <> 'DELIVERED')
     OR (o.status = 'COLLECTED' AND i.status = 'PENDING'));

UPDATE orders o SET status = 'COLLECTED'
 WHERE o.status = 'CONFIRMED'
   AND EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id)
   AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.status = 'PENDING');

-- Also drops orders_location_date_idx.
ALTER TABLE orders DROP COLUMN food_location_id;

COMMENT ON COLUMN order_items.food_location_id IS
  'Where the dish is bought. Dishes of one order may come from different locations.';
COMMENT ON COLUMN order_items.actual_cost_minor IS
  'What the whole line really cost, if that differed from line_total_minor.';

-- The new rule replaces the count of orders permitted while in debt: exactly one
-- order may go below zero, and max_debt_minor = 0 now means no limit on it.
DELETE FROM app_settings WHERE key = 'max_additional_orders';

INSERT INTO app_settings (key, value, description) VALUES
  ('negative_balance_allowed', 'true',
   'Whether one order may exceed the balance. The next one has to wait until the balance is no longer below zero.'),
  ('max_debt_minor', '0',
   'How far below zero that order may take the balance, in minor units. Zero means no limit.')
ON CONFLICT (key) DO UPDATE
   SET value = EXCLUDED.value, description = EXCLUDED.description, updated_at = now();
