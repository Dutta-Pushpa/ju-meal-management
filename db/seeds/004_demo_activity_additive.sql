-- =============================================================================
-- 004_demo_activity_additive.sql
--
-- Add fictional demonstration activity to the accounts, vendors, and menus that
-- already exist. This file never creates or updates users, vendors, menu items,
-- policies, or delivery schedules. Stable order keys and fixture notes make it
-- safe to run repeatedly. Run through `npm run db:activity` on a disposable
-- demonstration database only.
-- =============================================================================

DO $$
DECLARE
  admin_id bigint;
  staff_id bigint;
BEGIN
  SELECT id INTO admin_id FROM users WHERE role = 'ADMIN' AND is_active ORDER BY id LIMIT 1;
  SELECT id INTO staff_id FROM users WHERE role = 'STAFF' AND is_active ORDER BY id LIMIT 1;

  IF admin_id IS NULL OR staff_id IS NULL THEN
    RAISE EXCEPTION '004_demo_activity_additive.sql requires an existing active ADMIN and STAFF account';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE role = 'TEACHER') THEN
    RAISE EXCEPTION '004_demo_activity_additive.sql requires existing TEACHER accounts';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM menu_items mi
    JOIN food_locations l ON l.id = mi.food_location_id
    WHERE l.is_active AND mi.is_active AND mi.is_available
  ) THEN
    RAISE EXCEPTION '004_demo_activity_additive.sql requires active, available menu items at active vendors';
  END IF;
END $$;

CREATE TEMP TABLE demo_activity_actor ON COMMIT DROP AS
SELECT
  (SELECT id FROM users WHERE role = 'ADMIN' AND is_active ORDER BY id LIMIT 1) AS admin_id,
  (SELECT id FROM users WHERE role = 'STAFF' AND is_active ORDER BY id LIMIT 1) AS staff_id;

-- Fill missing monthly allocations only. Existing allocations and their amounts
-- remain untouched; every inserted allocation receives its matching ledger row.
WITH month_list AS (
  SELECT month_start::date AS month_start
  FROM generate_series(
    date_trunc('month', (now() AT TIME ZONE 'Asia/Dhaka')::date) - interval '5 months',
    date_trunc('month', (now() AT TIME ZONE 'Asia/Dhaka')::date),
    interval '1 month'
  ) AS month_start
)
INSERT INTO budget_monthly_allocations
  (teacher_id, year, month, allocated_minor, carried_forward_minor, created_by)
SELECT u.id,
       EXTRACT(YEAR FROM m.month_start)::int,
       EXTRACT(MONTH FROM m.month_start)::int,
       CASE WHEN m.month_start = date_trunc('month', (now() AT TIME ZONE 'Asia/Dhaka')::date)::date
            THEN 280000 ELSE 60000 END,
       0,
       a.admin_id
FROM users u
CROSS JOIN month_list m
CROSS JOIN demo_activity_actor a
WHERE u.role = 'TEACHER'
ON CONFLICT (teacher_id, year, month) DO NOTHING;

INSERT INTO budget_ledger
  (teacher_id, year, month, entry_type, amount_minor, reason, created_by, created_at)
SELECT ma.teacher_id, ma.year, ma.month, 'allocation', ma.allocated_minor,
       'Monthly demo allocation ' || ma.year || '-' || lpad(ma.month::text, 2, '0'),
       a.admin_id,
       timezone('Asia/Dhaka', make_date(ma.year, ma.month, 1) + time '08:00')
FROM budget_monthly_allocations ma
CROSS JOIN demo_activity_actor a
WHERE (ma.year, ma.month) >= (
        EXTRACT(YEAR FROM date_trunc('month', (now() AT TIME ZONE 'Asia/Dhaka')::date) - interval '5 months')::int,
        EXTRACT(MONTH FROM date_trunc('month', (now() AT TIME ZONE 'Asia/Dhaka')::date) - interval '5 months')::int
      )
  AND (ma.year, ma.month) <= (
        EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Dhaka'))::int,
        EXTRACT(MONTH FROM (now() AT TIME ZONE 'Asia/Dhaka'))::int
      )
  AND ma.allocated_minor > 0
  AND NOT EXISTS (
    SELECT 1 FROM budget_ledger l
    WHERE l.teacher_id = ma.teacher_id
      AND l.year = ma.year AND l.month = ma.month
      AND l.entry_type = 'allocation'
  );

-- Ten dated transactions per existing teacher: today, yesterday, this week, and
-- five earlier months. A couple are mixed-vendor orders; today's mixed order is
-- deliberately partially collected. Statuses represent supported system states.
CREATE TEMP TABLE demo_activity_order_plan ON COMMIT DROP AS
WITH slots(slot, day_offset, status) AS (VALUES
  (1,    0, 'CONFIRMED'),
  (2,   -1, 'DELIVERED'),
  (3,   -2, 'COLLECTED'),
  (4,   -7, 'CANCELLED'),
  (5,  -14, 'DELIVERED'),
  (6,  -30, 'CONFIRMED'),
  (7,  -60, 'DELIVERED'),
  (8,  -90, 'DELIVERED'),
  (9, -120, 'COLLECTED'),
  (10,-150, 'DELIVERED')
), today AS (
  SELECT (now() AT TIME ZONE 'Asia/Dhaka')::date AS date
)
SELECT u.id AS teacher_id,
       s.slot,
       'demo-activity-v1:' || u.id || ':' || s.slot AS idempotency_key,
       t.date + s.day_offset AS order_date,
       s.status,
       LEAST(timezone('Asia/Dhaka', (t.date + s.day_offset) + time '09:00'), now()) AS placed_at,
       CASE WHEN s.status = 'CANCELLED'
            THEN LEAST(timezone('Asia/Dhaka', (t.date + s.day_offset) + time '10:30'), now()) END AS cancelled_at,
       CASE WHEN s.status = 'DELIVERED'
            THEN LEAST(timezone('Asia/Dhaka', (t.date + s.day_offset) + time '11:00'), now()) END AS delivered_at,
       CASE WHEN s.slot IN (1, 6) THEN 'If unavailable, offer a seasonal vegetable dish' END AS alternative_item_name,
       NULL::bigint AS order_id
FROM users u
CROSS JOIN slots s
CROSS JOIN today t
WHERE u.role = 'TEACHER';

CREATE TEMP TABLE demo_activity_lines ON COMMIT DROP AS
SELECT p.teacher_id,
       p.slot,
       p.idempotency_key,
       p.order_date,
       p.status,
       p.placed_at,
       p.cancelled_at,
       p.delivered_at,
       p.alternative_item_name,
       line.line_no,
       mi.id AS menu_item_id,
       mi.food_location_id,
       mi.name AS item_name,
       mi.price_minor AS unit_price_minor,
       1 + ((p.teacher_id + p.slot + line.line_no) % 2)::int AS quantity,
       mi.price_minor * (1 + ((p.teacher_id + p.slot + line.line_no) % 2)::int) AS line_total_minor,
       CASE WHEN p.slot = 7 AND line.line_no = 1
            THEN mi.price_minor * (1 + ((p.teacher_id + p.slot + line.line_no) % 2)::int) + 100 END AS actual_cost_minor,
       CASE
         WHEN (p.teacher_id + p.slot + line.line_no) % 5 = 0 THEN 'Less spicy; keep the sauce separate'
         WHEN (p.teacher_id + p.slot + line.line_no) % 5 = 1 THEN 'No onion, please'
         WHEN (p.teacher_id + p.slot + line.line_no) % 5 = 2 THEN 'Serve hot if possible'
         ELSE NULL
       END AS notes,
       CASE
         WHEN p.status = 'CANCELLED' THEN 'PENDING'
         WHEN p.status = 'DELIVERED' THEN 'DELIVERED'
         WHEN p.status = 'COLLECTED' THEN 'COLLECTED'
         WHEN p.slot = 1 AND line.line_no = 1 THEN 'COLLECTED'
         ELSE 'PENDING'
       END AS item_status
FROM demo_activity_order_plan p
CROSS JOIN LATERAL generate_series(1, CASE WHEN p.slot IN (1, 4, 7, 10) THEN 2 ELSE 1 END) AS line(line_no)
JOIN LATERAL (
  SELECT l.id
  FROM food_locations l
  WHERE l.is_active
    AND EXISTS (
      SELECT 1 FROM menu_items available
      WHERE available.food_location_id = l.id
        AND available.is_active AND available.is_available
    )
  ORDER BY l.id
  OFFSET (
    (p.teacher_id + p.slot + line.line_no - 1) %
    (SELECT count(*) FROM food_locations l2
     WHERE l2.is_active AND EXISTS (
       SELECT 1 FROM menu_items available
       WHERE available.food_location_id = l2.id
         AND available.is_active AND available.is_available
     ))
  )
  LIMIT 1
) location ON true
JOIN LATERAL (
  SELECT available.id, available.food_location_id, available.name, available.price_minor
  FROM menu_items available
  WHERE available.food_location_id = location.id
    AND available.is_active AND available.is_available
  ORDER BY available.id
  OFFSET (
    (p.teacher_id * 7 + p.slot * 3 + line.line_no) %
    (SELECT count(*) FROM menu_items available_count
     WHERE available_count.food_location_id = location.id
       AND available_count.is_active AND available_count.is_available)
  )
  LIMIT 1
) mi ON true;

-- Existing matching order keys are reused without changing any saved order.
INSERT INTO orders
  (teacher_id, order_date, status, total_minor, idempotency_key,
   alternative_item_name, alternative_unit_price_minor,
   delivery_confirmed_at, delivery_confirmed_by, confirmed_at, created_at, cancelled_at)
SELECT p.teacher_id,
       p.order_date,
       p.status,
       totals.total_minor,
       p.idempotency_key,
       p.alternative_item_name,
       alternative.price_minor,
       p.delivered_at,
       CASE WHEN p.status = 'DELIVERED' THEN actor.staff_id END,
       p.placed_at,
       p.placed_at,
       p.cancelled_at
FROM demo_activity_order_plan p
JOIN (
  SELECT idempotency_key,
         sum(coalesce(actual_cost_minor, line_total_minor))::bigint AS total_minor
  FROM demo_activity_lines
  GROUP BY idempotency_key
) totals USING (idempotency_key)
CROSS JOIN demo_activity_actor actor
LEFT JOIN LATERAL (
  SELECT mi.price_minor
  FROM menu_items mi
  WHERE mi.is_active AND mi.is_available
  ORDER BY mi.id
  OFFSET ((p.teacher_id + p.slot + 1) %
    (SELECT count(*) FROM menu_items candidates
     JOIN food_locations l ON l.id = candidates.food_location_id
     WHERE candidates.is_active AND candidates.is_available AND l.is_active))
  LIMIT 1
) alternative ON p.alternative_item_name IS NOT NULL
WHERE NOT EXISTS (
  SELECT 1 FROM orders existing
  WHERE existing.teacher_id = p.teacher_id
    AND existing.idempotency_key = p.idempotency_key
)
ON CONFLICT (teacher_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;

UPDATE demo_activity_order_plan p
SET order_id = o.id
FROM orders o
WHERE o.teacher_id = p.teacher_id AND o.idempotency_key = p.idempotency_key;

INSERT INTO order_items
  (order_id, menu_item_id, food_location_id, item_name_snapshot,
   unit_price_minor_snapshot, quantity, line_total_minor, actual_cost_minor,
   status, notes, created_at)
SELECT p.order_id,
       l.menu_item_id,
       l.food_location_id,
       l.item_name,
       l.unit_price_minor,
       l.quantity,
       l.line_total_minor,
       l.actual_cost_minor,
       l.item_status,
       l.notes,
       p.placed_at
FROM demo_activity_lines l
JOIN demo_activity_order_plan p USING (teacher_id, slot, idempotency_key)
WHERE NOT EXISTS (
  SELECT 1 FROM order_items existing
  WHERE existing.order_id = p.order_id
    AND existing.menu_item_id = l.menu_item_id
    AND existing.item_name_snapshot = l.item_name
);

-- Requests are fictional, but they use existing teachers and an existing admin.
-- Approved increases have their corresponding top-up ledger record below.
INSERT INTO budget_requests
  (teacher_id, request_type, amount_minor, reason, status, decided_by, decided_at, created_at)
SELECT u.id, request.request_type, request.amount_minor,
       'demo-activity-v1: ' || request.reason,
       request.status,
       CASE WHEN request.status = 'pending' THEN NULL ELSE actor.admin_id END,
       CASE request.status
         WHEN 'approved' THEN now() - interval '8 days'
         WHEN 'rejected' THEN now() - interval '14 days'
         ELSE NULL
       END,
       CASE request.status
         WHEN 'approved' THEN now() - interval '9 days'
         WHEN 'rejected' THEN now() - interval '15 days'
         ELSE now() - interval '2 hours'
       END
FROM users u
CROSS JOIN demo_activity_actor actor
CROSS JOIN (VALUES
  ('budget_increase', 20000::bigint, 'approved', 'Approved meal budget request for seminar week'),
  ('budget_increase', 15000::bigint, 'pending', 'Pending meal budget request for visiting examiner'),
  ('debt_allowance',  30000::bigint, 'rejected', 'Rejected request for temporary debt allowance')
) AS request(request_type, amount_minor, status, reason)
WHERE u.role = 'TEACHER'
  AND NOT EXISTS (
    SELECT 1 FROM budget_requests existing
    WHERE existing.teacher_id = u.id
      AND existing.reason = 'demo-activity-v1: ' || request.reason
  )
  AND (
    request.status <> 'pending'
    OR NOT EXISTS (
      SELECT 1 FROM budget_requests pending
      WHERE pending.teacher_id = u.id
        AND pending.request_type = request.request_type
        AND pending.status = 'pending'
    )
  );

INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata, created_at)
SELECT actor.admin_id, 'demo.budget_request.seeded', 'budget_request', request.id,
       jsonb_build_object('fixture', 'demo-activity-v1', 'status', request.status,
                          'requestType', request.request_type, 'teacherId', request.teacher_id),
       request.created_at
FROM budget_requests request
CROSS JOIN demo_activity_actor actor
WHERE request.reason LIKE 'demo-activity-v1: %'
  AND NOT EXISTS (
    SELECT 1 FROM audit_logs existing
    WHERE existing.action = 'demo.budget_request.seeded'
      AND existing.entity_type = 'budget_request'
      AND existing.entity_id = request.id
      AND existing.metadata->>'fixture' = 'demo-activity-v1'
  );

-- Cash recorded against approved budget requests. Stable reasons preserve the
-- append-only ledger and prevent duplicate credits on repeat runs.
INSERT INTO budget_ledger
  (teacher_id, year, month, entry_type, amount_minor, reason, created_by, created_at)
SELECT request.teacher_id,
       EXTRACT(YEAR FROM (request.decided_at AT TIME ZONE 'Asia/Dhaka'))::int,
       EXTRACT(MONTH FROM (request.decided_at AT TIME ZONE 'Asia/Dhaka'))::int,
       'topup', request.amount_minor,
       'demo-activity-v1: approved budget request #' || request.id,
       actor.admin_id,
       request.decided_at
FROM budget_requests request
CROSS JOIN demo_activity_actor actor
WHERE request.reason LIKE 'demo-activity-v1: Approved meal budget request%'
  AND request.status = 'approved'
  AND NOT EXISTS (
    SELECT 1 FROM budget_ledger existing
  WHERE existing.teacher_id = request.teacher_id
      AND existing.reason = 'demo-activity-v1: approved budget request #' || request.id
  );

INSERT INTO budget_ledger
  (teacher_id, year, month, entry_type, amount_minor, reason, created_by, created_at)
SELECT teacher.id,
       EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Dhaka'))::int,
       EXTRACT(MONTH FROM (now() AT TIME ZONE 'Asia/Dhaka'))::int,
       'topup', 30000,
       'demo-activity-v1: cash paid at office',
       actor.admin_id,
       now() - interval '1 day'
FROM (SELECT id FROM users WHERE role = 'TEACHER' ORDER BY id LIMIT 1) teacher
CROSS JOIN demo_activity_actor actor
WHERE NOT EXISTS (
  SELECT 1 FROM budget_ledger existing
  WHERE existing.teacher_id = teacher.id
    AND existing.reason = 'demo-activity-v1: cash paid at office'
);

INSERT INTO audit_logs (actor_user_id, action, entity_type, metadata, created_at)
SELECT actor.admin_id, 'demo.budget.topup_recorded', 'budget_ledger',
       jsonb_build_object('fixture', 'demo-activity-v1', 'teacherId', teacher.id,
                          'amountMinor', 30000, 'source', 'cash paid at office'),
       now() - interval '1 day'
FROM (SELECT id FROM users WHERE role = 'TEACHER' ORDER BY id LIMIT 1) teacher
CROSS JOIN demo_activity_actor actor
WHERE NOT EXISTS (
  SELECT 1 FROM audit_logs existing
  WHERE existing.action = 'demo.budget.topup_recorded'
    AND existing.entity_type = 'budget_ledger'
    AND existing.metadata->>'fixture' = 'demo-activity-v1'
    AND (existing.metadata->>'teacherId')::bigint = teacher.id
);

-- Add a cash top-up only when the existing cumulative balance cannot cover the
-- fixture's new order debits. Credits are distributed by month and use the
-- ledger as the balance source; no balance is hardcoded or stored separately.
WITH months AS (
  SELECT month_start::date AS month_start,
         EXTRACT(YEAR FROM month_start)::int AS year,
         EXTRACT(MONTH FROM month_start)::int AS month
  FROM generate_series(
    date_trunc('month', (now() AT TIME ZONE 'Asia/Dhaka')::date) - interval '5 months',
    date_trunc('month', (now() AT TIME ZONE 'Asia/Dhaka')::date),
    interval '1 month'
  ) AS month_start
), per_month AS (
  SELECT u.id AS teacher_id,
         m.year,
         m.month,
         coalesce((
           SELECT sum(l.amount_minor)
           FROM budget_ledger l
           WHERE l.teacher_id = u.id
             AND (l.year, l.month) <= (m.year, m.month)
         ), 0)::bigint AS base_balance,
         coalesce((
           SELECT sum(o.total_minor)
           FROM demo_activity_order_plan p
           JOIN orders o ON o.id = p.order_id
           WHERE p.teacher_id = u.id
             AND EXTRACT(YEAR FROM p.order_date)::int = m.year
             AND EXTRACT(MONTH FROM p.order_date)::int = m.month
             AND NOT EXISTS (
               SELECT 1 FROM budget_ledger existing
               WHERE existing.order_id = o.id
                 AND existing.entry_type = 'debit'
                 AND existing.reason = 'demo-activity-v1: order placement debit'
             )
         ), 0)::bigint AS unbooked_order_cost
  FROM users u CROSS JOIN months m
  WHERE u.role = 'TEACHER'
), cumulative AS (
  SELECT *,
         sum(unbooked_order_cost) OVER (PARTITION BY teacher_id ORDER BY year, month) AS cumulative_cost,
         greatest(0::numeric,
           sum(unbooked_order_cost) OVER (PARTITION BY teacher_id ORDER BY year, month)
           - base_balance
         ) AS required_credit
  FROM per_month
), targets AS (
  SELECT *,
         max(required_credit) OVER (
           PARTITION BY teacher_id ORDER BY year, month
           ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
         ) AS cumulative_credit
  FROM cumulative
), incremental AS (
  SELECT *,
         cumulative_credit - coalesce(lag(cumulative_credit) OVER (
           PARTITION BY teacher_id ORDER BY year, month
         ), 0) AS credit_this_month
  FROM targets
)
INSERT INTO budget_ledger
  (teacher_id, year, month, entry_type, amount_minor, reason, created_by, created_at)
SELECT i.teacher_id, i.year, i.month, 'topup', i.credit_this_month,
       'demo-activity-v1: cash top-up ' || i.year || '-' || lpad(i.month::text, 2, '0'),
       actor.admin_id,
       timezone('Asia/Dhaka', make_date(i.year, i.month, 1) + time '08:30')
FROM incremental i
CROSS JOIN demo_activity_actor actor
WHERE i.credit_this_month > 0
  AND NOT EXISTS (
    SELECT 1 FROM budget_ledger existing
    WHERE existing.teacher_id = i.teacher_id
      AND existing.reason = 'demo-activity-v1: cash top-up ' || i.year || '-' || lpad(i.month::text, 2, '0')
  );

-- Book every order once: placement debit, cancellation refund, and any actual
-- cost correction at delivery. The amount at placement comes from snapshots.
INSERT INTO budget_ledger
  (teacher_id, year, month, entry_type, amount_minor, order_id, reason, created_by, created_at)
SELECT o.teacher_id,
       EXTRACT(YEAR FROM o.order_date)::int,
       EXTRACT(MONTH FROM o.order_date)::int,
       'debit',
       -sum(i.line_total_minor),
       o.id,
       'demo-activity-v1: order placement debit',
       o.teacher_id,
       o.created_at
FROM demo_activity_order_plan p
JOIN orders o ON o.id = p.order_id
JOIN order_items i ON i.order_id = o.id
WHERE NOT EXISTS (
  SELECT 1 FROM budget_ledger existing
  WHERE existing.order_id = o.id
    AND existing.reason = 'demo-activity-v1: order placement debit'
)
GROUP BY o.id, o.teacher_id, o.order_date, o.created_at;

INSERT INTO budget_ledger
  (teacher_id, year, month, entry_type, amount_minor, order_id, reason, created_by, created_at)
SELECT o.teacher_id,
       EXTRACT(YEAR FROM o.order_date)::int,
       EXTRACT(MONTH FROM o.order_date)::int,
       'debit',
       -(o.total_minor - sum(i.line_total_minor)),
       o.id,
       'demo-activity-v1: delivered cost correction',
       actor.admin_id,
       o.delivery_confirmed_at
FROM demo_activity_order_plan p
JOIN orders o ON o.id = p.order_id
JOIN order_items i ON i.order_id = o.id
CROSS JOIN demo_activity_actor actor
WHERE o.status = 'DELIVERED'
  AND NOT EXISTS (
    SELECT 1 FROM budget_ledger existing
    WHERE existing.order_id = o.id
      AND existing.reason = 'demo-activity-v1: delivered cost correction'
  )
GROUP BY o.id, o.teacher_id, o.order_date, o.total_minor, o.delivery_confirmed_at, actor.admin_id
HAVING o.total_minor > sum(i.line_total_minor);

INSERT INTO budget_ledger
  (teacher_id, year, month, entry_type, amount_minor, order_id, reason, created_by, created_at)
SELECT o.teacher_id,
       EXTRACT(YEAR FROM o.order_date)::int,
       EXTRACT(MONTH FROM o.order_date)::int,
       'refund', o.total_minor, o.id,
       'demo-activity-v1: cancellation refund',
       o.teacher_id,
       o.cancelled_at
FROM demo_activity_order_plan p
JOIN orders o ON o.id = p.order_id
WHERE o.status = 'CANCELLED'
  AND NOT EXISTS (
    SELECT 1 FROM budget_ledger existing
    WHERE existing.order_id = o.id
      AND existing.reason = 'demo-activity-v1: cancellation refund'
  );

-- Preserve the complete order and item lifecycle for staff history and audit.
INSERT INTO order_status_events
  (order_id, old_status, new_status, changed_by, note, created_at)
SELECT o.id, NULL, 'CONFIRMED', o.teacher_id,
       'demo-activity-v1: order placed', o.confirmed_at
FROM demo_activity_order_plan p
JOIN orders o ON o.id = p.order_id
WHERE NOT EXISTS (
  SELECT 1 FROM order_status_events e
  WHERE e.order_id = o.id AND e.order_item_id IS NULL
    AND e.note = 'demo-activity-v1: order placed'
);

INSERT INTO order_status_events
  (order_id, old_status, new_status, changed_by, note, created_at)
SELECT o.id, 'CONFIRMED', 'COLLECTED', actor.staff_id,
       'demo-activity-v1: vendor collection complete',
       LEAST(timezone('Asia/Dhaka', o.order_date + time '10:00'), now())
FROM demo_activity_order_plan p
JOIN orders o ON o.id = p.order_id
CROSS JOIN demo_activity_actor actor
WHERE o.status IN ('COLLECTED', 'DELIVERED')
  AND NOT EXISTS (
    SELECT 1 FROM order_status_events e
    WHERE e.order_id = o.id AND e.order_item_id IS NULL
      AND e.note = 'demo-activity-v1: vendor collection complete'
  );

INSERT INTO order_status_events
  (order_id, old_status, new_status, changed_by, note, created_at)
SELECT o.id, 'COLLECTED', 'DELIVERED', o.delivery_confirmed_by,
       'demo-activity-v1: delivered to teacher', o.delivery_confirmed_at
FROM demo_activity_order_plan p
JOIN orders o ON o.id = p.order_id
WHERE o.status = 'DELIVERED'
  AND NOT EXISTS (
    SELECT 1 FROM order_status_events e
    WHERE e.order_id = o.id AND e.order_item_id IS NULL
      AND e.note = 'demo-activity-v1: delivered to teacher'
  );

INSERT INTO order_status_events
  (order_id, old_status, new_status, changed_by, note, created_at)
SELECT o.id, 'CONFIRMED', 'CANCELLED', o.teacher_id,
       'demo-activity-v1: cancelled before cutoff', o.cancelled_at
FROM demo_activity_order_plan p
JOIN orders o ON o.id = p.order_id
WHERE o.status = 'CANCELLED'
  AND NOT EXISTS (
    SELECT 1 FROM order_status_events e
    WHERE e.order_id = o.id AND e.order_item_id IS NULL
      AND e.note = 'demo-activity-v1: cancelled before cutoff'
  );

INSERT INTO order_status_events
  (order_id, order_item_id, old_status, new_status, changed_by, note, created_at)
SELECT o.id, i.id, 'PENDING', 'COLLECTED', actor.staff_id,
       'demo-activity-v1: item collected from vendor',
       LEAST(timezone('Asia/Dhaka', o.order_date + time '10:00'), now())
FROM demo_activity_order_plan p
JOIN orders o ON o.id = p.order_id
JOIN order_items i ON i.order_id = o.id
CROSS JOIN demo_activity_actor actor
WHERE i.status IN ('COLLECTED', 'DELIVERED')
  AND NOT EXISTS (
    SELECT 1 FROM order_status_events e
    WHERE e.order_item_id = i.id
      AND e.note = 'demo-activity-v1: item collected from vendor'
  );

INSERT INTO order_status_events
  (order_id, order_item_id, old_status, new_status, changed_by, note, created_at)
SELECT o.id, i.id, 'COLLECTED', 'DELIVERED', o.delivery_confirmed_by,
       'demo-activity-v1: item delivered to teacher', o.delivery_confirmed_at
FROM demo_activity_order_plan p
JOIN orders o ON o.id = p.order_id
JOIN order_items i ON i.order_id = o.id
WHERE i.status = 'DELIVERED'
  AND NOT EXISTS (
    SELECT 1 FROM order_status_events e
    WHERE e.order_item_id = i.id
      AND e.note = 'demo-activity-v1: item delivered to teacher'
  );

INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata, created_at)
SELECT actor.admin_id, 'demo.order.seeded', 'order', o.id,
       jsonb_build_object('fixture', 'demo-activity-v1', 'teacherId', o.teacher_id,
                          'orderDate', o.order_date, 'status', o.status),
       o.created_at
FROM demo_activity_order_plan p
JOIN orders o ON o.id = p.order_id
CROSS JOIN demo_activity_actor actor
WHERE NOT EXISTS (
  SELECT 1 FROM audit_logs a
  WHERE a.action = 'demo.order.seeded' AND a.entity_type = 'order'
    AND a.entity_id = o.id AND a.metadata->>'fixture' = 'demo-activity-v1'
);
