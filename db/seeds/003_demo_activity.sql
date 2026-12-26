-- =============================================================================
-- 003_demo_activity.sql
--
-- FICTIONAL DEMONSTRATION DATA, on top of 001 and 002: a delivery team with phone
-- numbers, a filled routine, orders at the new vendors in every status, cash
-- payments, more budget requests and accounts in every state.
--
-- Every amount an order costs has its ledger entry, and every date is relative to
-- today in Dhaka, exactly as in 001. The phone numbers are invented.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- People. The new staff share the demo staff password.
-- ---------------------------------------------------------------------------
UPDATE users SET phone = '01700-000001' WHERE email = 'staff@juniv.edu';
UPDATE users SET phone = '01700-000010' WHERE email = 'admin@juniv.edu';
UPDATE users SET phone = '01700-000020' WHERE email = 'teacher@juniv.edu';

INSERT INTO users
  (full_name, email, password_hash, role, designation, phone, is_active, must_change_password)
SELECT v.full_name, v.email, u.password_hash, v.role, v.designation, v.phone, v.is_active, v.must_change
FROM (VALUES
  ('Abdul Karim',   'abdul.karim@juniv.edu',   'STAFF',   'Meal assistant', '01700-000002', true,  false, 'staff@juniv.edu'),
  ('Rahima Begum',  'rahima.begum@juniv.edu',  'STAFF',   'Meal assistant', '01700-000003', true,  false, 'staff@juniv.edu'),
  ('Jasim Uddin',   'jasim.uddin@juniv.edu',   'STAFF',   'Office assistant', '01700-000004', true, false, 'staff@juniv.edu'),
  ('Selim Mia',     'selim.mia@juniv.edu',     'STAFF',   'Meal assistant', '01700-000005', false, false, 'staff@juniv.edu'),
  ('Demo New Lecturer', 'new.lecturer@juniv.edu', 'TEACHER', 'Lecturer', NULL,            true,  true,  'teacher@juniv.edu')
) AS v(full_name, email, role, designation, phone, is_active, must_change, password_of)
JOIN users u ON u.email = v.password_of;

-- ---------------------------------------------------------------------------
-- Delivery routine for the last month and from now on, one person a day, and
-- two single days that differ from it. Friday has nobody, to show that state.
-- ---------------------------------------------------------------------------
INSERT INTO delivery_routine (weekday, staff_id, effective_from, created_by)
SELECT v.weekday, s.id, (now() AT TIME ZONE 'Asia/Dhaka')::date - 30, 1
FROM (VALUES
  (0, 'abdul.karim@juniv.edu'),
  (1, 'rahima.begum@juniv.edu'),
  (2, 'staff@juniv.edu'),
  (3, 'jasim.uddin@juniv.edu'),
  (4, 'abdul.karim@juniv.edu'),
  (6, 'rahima.begum@juniv.edu')
) AS v(weekday, email)
JOIN users s ON s.email = v.email;

INSERT INTO delivery_day_overrides (delivery_date, staff_id, note, created_by)
SELECT (now() AT TIME ZONE 'Asia/Dhaka')::date + v.days, s.id, v.note, 1
FROM (VALUES
  (2, 'jasim.uddin@juniv.edu', 'Swapped because of leave'),
  (9, NULL,                    'Department holiday, no delivery')
) AS v(days, email, note)
LEFT JOIN users s ON s.email = v.email;

-- ---------------------------------------------------------------------------
-- Orders at the new vendors: a recipe of lines, from which the orders, items,
-- ledger entries and events are all made. Prices come from the menu itself.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE demo_lines ON COMMIT DROP AS
WITH v AS (SELECT (now() AT TIME ZONE 'Asia/Dhaka')::date AS today),
recipe(no, email, days, location, status, alternative, dish, quantity, note) AS (VALUES
  -- Today. The first two teachers order from two places in one order; the
  -- second one's burgers have been collected, the rest has not.
  (1,  'shorif.uddin@juniv.edu',    0, 'Prantik',    'CONFIRMED', 'Pasta', 'Pizza',         1, 'Less spicy, please'),
  (1,  'shorif.uddin@juniv.edu',    0, 'Prantik',    'CONFIRMED', 'Pasta', 'Cold coffee',   2, 'One without sugar'),
  (1,  'shorif.uddin@juniv.edu',    0, 'Gerua',      'CONFIRMED', 'Pasta',   'সাদা ভাত',      1, NULL),
  (1,  'shorif.uddin@juniv.edu',    0, 'Gerua',      'CONFIRMED', 'Pasta',   'রুই মাছ',        1, NULL),
  (3,  'liton.rozario@juniv.edu',   0, 'Dairy Gate', 'CONFIRMED', NULL,    'Mixed chowmin', 1, 'No egg'),
  (3,  'liton.rozario@juniv.edu',   0, 'Dairy Gate', 'CONFIRMED', NULL,    'Thai soup',     1, NULL),
  (3,  'liton.rozario@juniv.edu',   0, 'Prantik',    'CONFIRMED', NULL,    'Mini burger',   2, NULL),
  (5,  'humayun.kabir@juniv.edu',   0, 'Dairy Gate', 'COLLECTED', NULL,    'Meat box',      1, NULL),
  (6,  'kalam.azad@juniv.edu',      0, 'Gerua',      'COLLECTED', NULL,    'সাদা ভাত',      2, NULL),
  (6,  'kalam.azad@juniv.edu',      0, 'Gerua',      'COLLECTED', NULL,    'গরুর মাংস',      1, 'Extra gravy'),
  (7,  'morium.akter@juniv.edu',    0, 'Gerua',      'DELIVERED', NULL,    'সাদা ভাত',      1, NULL),
  (7,  'morium.akter@juniv.edu',    0, 'Gerua',      'DELIVERED', NULL,    'মিক্সড সবজি',     1, NULL),
  (8,  'sanjit.saha@juniv.edu',     0, 'Prantik',    'DELIVERED', NULL,    'Sub sandwich',  1, NULL),
  (9,  'amina.khatun@juniv.edu',    0, 'Dairy Gate', 'CANCELLED', NULL,    'Nachos',        1, NULL),
  (10, 'nadia.ritu@juniv.edu',      0, 'Prantik',    'CONFIRMED', 'Corn soup', 'Thai soup', 1, NULL),
  (11, 'nishat.tasnim@juniv.edu',   0, 'Dairy Gate', 'CONFIRMED', NULL,    'Burger',        1, NULL),
  (11, 'nishat.tasnim@juniv.edu',   0, 'Dairy Gate', 'CONFIRMED', NULL,    'Cold coffee',   1, NULL),
  -- Yesterday: one that was never handed over, one cancelled, the rest done.
  (12, 'anup.majumder@juniv.edu',  -1, 'Prantik',    'COLLECTED', NULL,    'Pasta',         1, NULL),
  (13, 'rafsan.jani@juniv.edu',    -1, 'Gerua',      'DELIVERED', NULL,    'মুরগির মাংস',    1, NULL),
  (13, 'rafsan.jani@juniv.edu',    -1, 'Gerua',      'DELIVERED', NULL,    'ডাল',           1, NULL),
  (14, 'lubna.pinky@juniv.edu',    -1, 'Dairy Gate', 'DELIVERED', NULL,    'Sandwich',      2, NULL),
  (15, 'masum.bhuiyan@juniv.edu',  -1, 'Prantik',    'CANCELLED', NULL,    'Burger',        1, NULL)
),
-- A little history, so the new vendors show up in the reports too.
history AS (
  SELECT 100 + row_number() OVER (ORDER BY u.id, d) AS no, u.id AS teacher_id, -d AS days,
         l.id AS location_id, m.id AS menu_item_id
  FROM users u
  CROSS JOIN generate_series(2, 21) AS d
  JOIN food_locations l
    ON l.name = (ARRAY['Prantik', 'Dairy Gate', 'Gerua'])[1 + (u.id + d) % 3]
  JOIN LATERAL (
    SELECT id FROM menu_items WHERE food_location_id = l.id
     ORDER BY id OFFSET (u.id * 5 + d) % 12 LIMIT 1
  ) m ON true
  WHERE u.role = 'TEACHER' AND u.id BETWEEN 7 AND 29 AND u.id <> 17
    AND (u.id + d) % 6 = 0
)
SELECT r.no, u.id AS teacher_id, l.id AS location_id, v.today + r.days AS order_date, r.status,
       r.alternative, m.id AS menu_item_id, m.name, m.price_minor, r.quantity, r.note,
       NULL::bigint AS order_id
FROM recipe r
CROSS JOIN v
JOIN users u ON u.email = r.email
JOIN food_locations l ON l.name = r.location
JOIN menu_items m ON m.food_location_id = l.id AND m.name = r.dish
UNION ALL
SELECT h.no, h.teacher_id, h.location_id, v.today + h.days, 'DELIVERED',
       NULL, m.id, m.name, m.price_minor, 1, NULL, NULL
FROM history h
CROSS JOIN v
JOIN menu_items m ON m.id = h.menu_item_id;

-- A misspelt dish or address would silently drop its line in the joins above.
DO $$
BEGIN
  IF (SELECT count(*) FROM demo_lines WHERE no < 100) <> 22 THEN
    RAISE EXCEPTION '003_demo_activity.sql: a recipe line names an unknown dish, place or teacher';
  END IF;
END $$;

WITH numbered AS (
  SELECT no, nextval(pg_get_serial_sequence('orders', 'id')) AS id
  FROM (SELECT DISTINCT no FROM demo_lines ORDER BY no) AS n
)
UPDATE demo_lines d SET order_id = n.id FROM numbered n WHERE n.no = d.no;

INSERT INTO orders
  (id, teacher_id, order_date, status, total_minor,
   alternative_item_name, alternative_unit_price_minor,
   delivery_confirmed_at, delivery_confirmed_by, confirmed_at, created_at, cancelled_at)
SELECT d.order_id, d.teacher_id, d.order_date, d.status,
       SUM(d.price_minor * d.quantity),
       d.alternative,
       (SELECT min(price_minor) FROM menu_items
         WHERE food_location_id = ANY(array_agg(d.location_id)) AND name = d.alternative),
       CASE WHEN d.status = 'DELIVERED'
            THEN LEAST(timezone('UTC', d.order_date + time '07:10'), now()) END,
       CASE WHEN d.status = 'DELIVERED' THEN 2 END,
       LEAST(timezone('UTC', d.order_date + time '05:10'), now()),
       LEAST(timezone('UTC', d.order_date + time '05:10'), now()),
       CASE WHEN d.status = 'CANCELLED'
            THEN LEAST(timezone('UTC', d.order_date + time '06:20'), now()) END
FROM demo_lines d
GROUP BY d.order_id, d.teacher_id, d.order_date, d.status, d.alternative;

INSERT INTO order_items
  (order_id, menu_item_id, food_location_id, item_name_snapshot, unit_price_minor_snapshot, quantity,
   line_total_minor, notes, status)
SELECT order_id, menu_item_id, location_id, name, price_minor, quantity, price_minor * quantity, note,
       CASE WHEN status IN ('COLLECTED', 'DELIVERED') THEN status
            WHEN no = 3 AND name = 'Mini burger' THEN 'COLLECTED'
            ELSE 'PENDING' END
FROM demo_lines
ORDER BY order_id, menu_item_id;

INSERT INTO budget_ledger
  (teacher_id, year, month, entry_type, amount_minor, order_id, reason, created_by, created_at)
SELECT o.teacher_id, EXTRACT(YEAR FROM o.order_date)::int, EXTRACT(MONTH FROM o.order_date)::int,
       e.entry_type, e.sign * o.total_minor, o.id, e.reason, o.teacher_id,
       CASE e.entry_type WHEN 'refund' THEN o.cancelled_at ELSE o.created_at END
FROM orders o
JOIN (VALUES
  ('debit',  -1, 'Meal order'),
  ('refund',  1, 'Order cancelled by the teacher before the cutoff')
) AS e(entry_type, sign, reason) ON e.entry_type = 'debit' OR o.status = 'CANCELLED'
WHERE o.id IN (SELECT order_id FROM demo_lines);

INSERT INTO order_status_events (order_id, old_status, new_status, changed_by, note, created_at)
SELECT o.id, e.old_status, e.new_status,
       CASE WHEN e.new_status IN ('COLLECTED', 'DELIVERED') THEN 2 ELSE o.teacher_id END,
       e.note, LEAST(timezone('UTC', o.order_date + e.at_time), now())
FROM orders o
JOIN (VALUES
  (NULL,        'CONFIRMED', 'Order placed',                             time '05:10'),
  ('CONFIRMED', 'COLLECTED', 'Collected from vendor',                    time '06:45'),
  ('COLLECTED', 'DELIVERED', 'Handed to teacher',                        time '07:10'),
  ('CONFIRMED', 'CANCELLED', 'Cancelled by the teacher before the cutoff', time '06:20')
) AS e(old_status, new_status, note, at_time)
  ON e.new_status = 'CONFIRMED'
  OR e.new_status = o.status
  OR (e.new_status = 'COLLECTED' AND o.status = 'DELIVERED')
WHERE o.id IN (SELECT order_id FROM demo_lines);

-- ---------------------------------------------------------------------------
-- Budget: cash paid in, a correction, and requests waiting for a decision.
-- ---------------------------------------------------------------------------
INSERT INTO budget_ledger (teacher_id, year, month, entry_type, amount_minor, reason, created_by)
SELECT u.id, EXTRACT(YEAR FROM t.now)::int, EXTRACT(MONTH FROM t.now)::int,
       v.entry_type, v.amount, v.reason, 1
FROM (VALUES
  ('shorif.uddin@juniv.edu',  'topup',      50000, 'Cash received at the office'),
  ('kalam.azad@juniv.edu',    'topup',      30000, 'Cash received at the office'),
  ('nadia.ritu@juniv.edu',    'topup',      20000, 'Cash received at the office'),
  ('amina.khatun@juniv.edu',  'adjustment', -1500, 'Correction: guest meal booked to the wrong teacher'),
  ('sabrina.sharmin@juniv.edu', 'adjustment', 1500, 'Correction: guest meal booked to the wrong teacher')
) AS v(email, entry_type, amount, reason)
JOIN users u ON u.email = v.email
CROSS JOIN (SELECT now() AT TIME ZONE 'Asia/Dhaka' AS now) AS t;

INSERT INTO budget_requests (teacher_id, request_type, amount_minor, reason, status, decided_by, decided_at, created_at)
SELECT u.id, v.request_type, v.amount, v.reason, v.status,
       CASE WHEN v.status = 'rejected' THEN 1 END,
       CASE WHEN v.status = 'rejected' THEN now() - interval '1 day' END,
       now() - v.age
FROM (VALUES
  ('nishat.tasnim@juniv.edu', 'budget_increase', 25000, 'Workshop week, staying on campus for lunch', 'pending',  interval '3 hours'),
  ('anup.majumder@juniv.edu', 'budget_increase', 40000, 'Hosting two external examiners',              'pending',  interval '1 day'),
  ('masum.bhuiyan@juniv.edu', 'debt_allowance',  50000, 'Salary is delayed this month',                'rejected', interval '3 days')
) AS v(email, request_type, amount, reason, status, age)
JOIN users u ON u.email = v.email;
