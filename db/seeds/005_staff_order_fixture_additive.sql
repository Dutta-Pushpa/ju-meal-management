-- =============================================================================
-- 005_staff_order_fixture_additive.sql
--
-- Add five fictional staff accounts and exactly 30 order records to an existing
-- JU Meals database. This seed never inserts, updates, or deletes menu rows,
-- existing user rows, budget allocations, or existing orders. All order menu
-- references are validated against the currently active/available catalogue.
--
-- Staff passwords are generated and substituted by db/seed.ts at run time; no
-- plaintext password or hash is committed here. Re-running the file is safe:
-- users are reused without credential changes and orders use stable idempotency
-- keys. Every transaction is atomic in the seed runner.
-- =============================================================================

CREATE TEMP TABLE fixture_staff_plan ON COMMIT DROP AS
SELECT * FROM (VALUES
  ('Nabila Hossain', 'nabila.hossain.staff@example.com', :staff_password_hash_1, '01700-000006'),
  ('Farhan Kabir', 'farhan.kabir.staff@example.com', :staff_password_hash_2, '01700-000007'),
  ('Sadia Rahman', 'sadia.rahman.staff@example.com', :staff_password_hash_3, '01700-000008'),
  ('Imran Chowdhury', 'imran.chowdhury.staff@example.com', :staff_password_hash_4, '01700-000009'),
  ('Rifat Sultana', 'rifat.sultana.staff@example.com', :staff_password_hash_5, '01700-000010')
) AS s(full_name, email, password_hash, phone);

CREATE TEMP TABLE fixture_teacher_plan ON COMMIT DROP AS
SELECT * FROM (VALUES
  (0, 'golam.moazzam@juniv.edu'),
  (1, 'israt.jahan@juniv.edu'),
  (2, 'humayun.kabir@juniv.edu'),
  (3, 'kalam.azad@juniv.edu'),
  (4, 'mostafizur.rahaman@juniv.edu'),
  (5, 'ezharul.islam@juniv.edu'),
  (6, 'morium.akter@juniv.edu'),
  (7, 'sanjit.saha@juniv.edu'),
  (8, 'musfique.anwar@juniv.edu'),
  (9, 'sarnali.basak@juniv.edu')
) AS t(teacher_slot, email);

-- Resolve menu IDs by stable location/name/price attributes. Vendor seed IDs
-- are sequence-generated and may differ between databases.
CREATE TEMP TABLE fixture_menu_plan ON COMMIT DROP AS
SELECT * FROM (VALUES
  (0, 1, 'Bottola', '১ প্লেট ভাত', 1200),
  (0, 2, 'Bottola', 'মুরগির মাংস (ডাল)', 5200),
  (0, 3, 'Bottola', 'আলু ভর্তা', 1200),
  (1, 1, 'Cafeteria', '১ প্লেট ভাত', 1000),
  (1, 2, 'Cafeteria', 'মুরগির মাংস (ঝাল ফ্রাই)', 5000),
  (1, 3, 'Cafeteria', 'লাল শাক', 2000),
  (2, 1, 'Chattor', '১ প্লেট ভাত', 1000),
  (2, 2, 'Chattor', 'রুই মাছ', 5000),
  (2, 3, 'Chattor', 'ঘন ডাল', 1500),
  (3, 1, 'Gerua', 'সাদা ভাত', 1000),
  (3, 2, 'Gerua', 'মুরগির মাংস', 6000),
  (3, 3, 'Gerua', 'মিক্সড সবজি', 2000),
  (4, 1, 'Dairy Gate', 'Mini burger', 4000),
  (4, 2, 'Dairy Gate', 'Cold coffee', 5000),
  (5, 1, 'Prantik', 'Sandwich', 4000),
  (5, 2, 'Prantik', 'Cold coffee', 5000),
  (6, 1, 'Bottola', '১ প্লেট ভাত', 1200),
  (6, 2, 'Bottola', 'পাঙ্গাশ মাছ', 5200),
  (6, 3, 'Bottola', 'পালং শাক', 2200),
  (7, 1, 'Cafeteria', 'হাফ প্লেট ভাত', 500),
  (7, 2, 'Cafeteria', 'রুই মাছ', 5000),
  (7, 3, 'Cafeteria', 'ডাল বড়া', 1000),
  (8, 1, 'Chattor', '১ প্লেট ভাত', 1000),
  (8, 2, 'Chattor', 'মুরগির মাংস (ডাল)', 5000),
  (8, 3, 'Chattor', 'আলু ভর্তা', 1000),
  (9, 1, 'Gerua', 'সাদা ভাত', 1000),
  (9, 2, 'Gerua', 'রুই মাছ', 6000),
  (9, 3, 'Gerua', 'আলু ভর্তা', 1000)
) AS m(combo_no, line_no, location_name, item_name, expected_price_minor);

DO $$
DECLARE
  missing_teachers integer;
  conflicting_staff integer;
  unavailable_menu_items integer;
BEGIN
  SELECT count(*) INTO missing_teachers
  FROM fixture_teacher_plan p
  LEFT JOIN users u ON lower(u.email) = lower(p.email)
                    AND u.role = 'TEACHER' AND u.is_active
  WHERE u.id IS NULL;
  IF missing_teachers <> 0 THEN
    RAISE EXCEPTION 'Fixture requires all ten named active teacher accounts; % are missing', missing_teachers;
  END IF;

  SELECT count(*) INTO conflicting_staff
  FROM fixture_staff_plan p
  JOIN users u ON lower(u.email) = lower(p.email)
  WHERE u.full_name <> p.full_name OR u.role <> 'STAFF' OR NOT u.is_active
     OR NOT EXISTS (
       SELECT 1 FROM audit_logs a
       WHERE a.action = 'user.created' AND a.entity_type = 'user'
         AND a.entity_id = u.id
         AND a.metadata->>'fixture' = 'staff-order-fixture-v1'
     );
  IF conflicting_staff <> 0 THEN
    RAISE EXCEPTION 'A proposed staff email already belongs to a different account; no rows were changed';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM users WHERE role = 'ADMIN' AND is_active) THEN
    RAISE EXCEPTION 'Fixture requires an active administrator for audit attribution';
  END IF;

  SELECT count(*) INTO unavailable_menu_items
  FROM fixture_menu_plan p
  WHERE (
    SELECT count(*)
    FROM menu_items mi
    JOIN food_locations l ON l.id = mi.food_location_id
    WHERE l.name = p.location_name AND l.is_active
      AND mi.name = p.item_name AND mi.price_minor = p.expected_price_minor
      AND mi.is_active AND mi.is_available
  ) <> 1;
  IF unavailable_menu_items <> 0 THEN
    RAISE EXCEPTION 'One or more reviewed menu items changed or are unavailable; no rows were changed';
  END IF;
END $$;

-- Create missing staff only. Existing matching accounts are not reactivated,
-- renamed, or assigned a new password on a repeat run. Their fixture phone
-- number is kept in sync so the staff directory remains useful after a repeat.
-- Record only the accounts created by this transaction, without passwords or
-- hashes in audit metadata. Matching fixture accounts are reused on reruns.
WITH inserted_staff AS (
  INSERT INTO users
    (full_name, email, password_hash, role, designation, permissions, is_active,
     must_change_password, debt_allowance_minor, phone)
  SELECT p.full_name, p.email, p.password_hash, 'STAFF', NULL, '[]'::jsonb, true,
         true, 0, p.phone
  FROM fixture_staff_plan p
  WHERE NOT EXISTS (
    SELECT 1 FROM users u WHERE lower(u.email) = lower(p.email)
  )
  RETURNING id, full_name, email, role, created_at
)
INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata, created_at)
SELECT admin.id, 'user.created', 'user', u.id,
       jsonb_build_object('email', u.email, 'role', u.role,
                          'viaSelfRegistration', false,
                          'fixture', 'staff-order-fixture-v1'),
       u.created_at
FROM inserted_staff u
CROSS JOIN LATERAL (
  SELECT id FROM users WHERE role = 'ADMIN' AND is_active ORDER BY id LIMIT 1
) admin;

UPDATE users u
   SET phone = p.phone
  FROM fixture_staff_plan p
 WHERE lower(u.email) = lower(p.email)
   AND u.role = 'STAFF'
   AND u.phone IS DISTINCT FROM p.phone;

CREATE TEMP TABLE fixture_staff_actors ON COMMIT DROP AS
SELECT p.email, p.full_name, u.id AS staff_id,
       row_number() OVER (ORDER BY p.email) - 1 AS staff_slot
FROM fixture_staff_plan p
JOIN users u ON lower(u.email) = lower(p.email);

CREATE TEMP TABLE fixture_order_plan ON COMMIT DROP AS
WITH teachers AS (
  SELECT p.teacher_slot, p.email, u.id AS teacher_id
  FROM fixture_teacher_plan p
  JOIN users u ON lower(u.email) = lower(p.email)
  WHERE u.role = 'TEACHER' AND u.is_active
), slots AS (
  SELECT * FROM (VALUES (1), (2), (3)) AS s(order_slot)
)
SELECT t.teacher_slot, t.teacher_id, t.email AS teacher_email, s.order_slot,
       'ju-meal-staff-order-fixture-v1:' || t.teacher_slot::text || ':' || s.order_slot::text AS idempotency_key,
       CASE s.order_slot
         WHEN 1 THEN DATE '2026-10-14'
         WHEN 2 THEN DATE '2026-10-21'
         ELSE DATE '2026-12-27'
       END AS order_date,
       CASE WHEN s.order_slot = 3 THEN 'CANCELLED' ELSE 'DELIVERED' END AS status,
       CASE s.order_slot
         WHEN 1 THEN t.teacher_slot
         WHEN 2 THEN (t.teacher_slot + 3) % 10
         ELSE (t.teacher_slot + 7) % 10
       END AS combo_no,
       timezone(
         'Asia/Dhaka',
         CASE s.order_slot
           WHEN 1 THEN DATE '2026-10-14'
           WHEN 2 THEN DATE '2026-10-21'
           ELSE DATE '2026-12-27'
         END + TIME '09:15' + make_interval(mins => t.teacher_slot * 4)
       ) AS placed_at,
       CASE WHEN s.order_slot = 3 THEN
         timezone('Asia/Dhaka', DATE '2026-12-27' + TIME '10:25' + make_interval(mins => t.teacher_slot * 4))
       END AS cancelled_at,
       CASE WHEN s.order_slot <> 3 THEN
         timezone(
           'Asia/Dhaka',
           CASE s.order_slot WHEN 1 THEN DATE '2026-10-14' ELSE DATE '2026-10-21' END
             + TIME '11:10' + make_interval(mins => t.teacher_slot * 4)
         )
       END AS delivered_at,
       CASE WHEN s.order_slot <> 3 THEN
         timezone(
           'Asia/Dhaka',
           CASE s.order_slot WHEN 1 THEN DATE '2026-10-14' ELSE DATE '2026-10-21' END
             + TIME '10:40' + make_interval(mins => t.teacher_slot * 4)
         )
       END AS collected_at
FROM teachers t CROSS JOIN slots s;

CREATE TEMP TABLE fixture_order_lines ON COMMIT DROP AS
SELECT p.teacher_id, p.teacher_slot, p.order_slot, p.idempotency_key,
       p.order_date, p.status, p.placed_at, p.cancelled_at, p.delivered_at,
       p.collected_at, p.combo_no, m.line_no,
       mi.id AS menu_item_id, mi.food_location_id,
       mi.name AS item_name, mi.price_minor AS unit_price_minor,
       mi.price_minor AS line_total_minor,
       CASE WHEN (p.teacher_slot + p.order_slot + m.line_no) % 7 = 0
            THEN 'Less spicy; keep the sauce separate' END AS notes,
       CASE WHEN p.status = 'DELIVERED' THEN 'DELIVERED' ELSE 'PENDING' END AS item_status
FROM fixture_order_plan p
JOIN fixture_menu_plan m ON m.combo_no = p.combo_no
JOIN food_locations l ON l.name = m.location_name AND l.is_active
JOIN menu_items mi ON mi.food_location_id = l.id AND mi.name = m.item_name
                  AND mi.price_minor = m.expected_price_minor
                  AND mi.is_active AND mi.is_available;

CREATE TEMP TABLE fixture_order_totals ON COMMIT DROP AS
SELECT idempotency_key, sum(line_total_minor)::bigint AS total_minor,
       count(DISTINCT food_location_id)::integer AS location_count
FROM fixture_order_lines
GROUP BY idempotency_key;

DO $$
BEGIN
  IF (SELECT count(*) FROM fixture_order_plan) <> 30 THEN
    RAISE EXCEPTION 'Expected exactly 30 planned orders';
  END IF;
  IF (SELECT count(*) FROM fixture_order_lines) <> 84 THEN
    RAISE EXCEPTION 'Expected exactly 84 menu lines for the 30 planned orders';
  END IF;
  IF EXISTS (SELECT 1 FROM fixture_order_totals WHERE location_count <> 1) THEN
    RAISE EXCEPTION 'Every fixture order must use items from one food location';
  END IF;
END $$;

CREATE TEMP TABLE fixture_order_staff ON COMMIT DROP AS
SELECT p.teacher_id, p.order_slot, a.staff_id
FROM fixture_order_plan p
JOIN fixture_staff_actors a
  ON a.staff_slot = (p.teacher_slot + p.order_slot - 1) % 5
WHERE p.status = 'DELIVERED';

INSERT INTO orders
  (teacher_id, order_date, status, total_minor, idempotency_key,
   delivery_confirmed_at, delivery_confirmed_by, confirmed_at, created_at,
   cancelled_at, updated_at)
SELECT p.teacher_id, p.order_date, p.status, totals.total_minor,
       p.idempotency_key, p.delivered_at, actors.staff_id, p.placed_at,
       p.placed_at, p.cancelled_at,
       COALESCE(p.delivered_at, p.cancelled_at, p.placed_at)
FROM fixture_order_plan p
JOIN fixture_order_totals totals USING (idempotency_key)
LEFT JOIN fixture_order_staff actors
  ON actors.teacher_id = p.teacher_id AND actors.order_slot = p.order_slot
WHERE NOT EXISTS (
  SELECT 1 FROM orders existing
  WHERE existing.teacher_id = p.teacher_id
    AND existing.idempotency_key = p.idempotency_key
)
ON CONFLICT (teacher_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;

CREATE TEMP TABLE fixture_order_ids ON COMMIT DROP AS
SELECT p.*, o.id AS order_id,
       totals.total_minor,
       actors.staff_id
FROM fixture_order_plan p
JOIN orders o ON o.teacher_id = p.teacher_id AND o.idempotency_key = p.idempotency_key
JOIN fixture_order_totals totals ON totals.idempotency_key = p.idempotency_key
LEFT JOIN fixture_order_staff actors
  ON actors.teacher_id = p.teacher_id AND actors.order_slot = p.order_slot;

DO $$
BEGIN
  IF (SELECT count(*) FROM fixture_order_ids) <> 30 THEN
    RAISE EXCEPTION 'An existing fixture idempotency key conflicts with the planned orders';
  END IF;
  IF EXISTS (
    SELECT 1 FROM fixture_order_ids p
    JOIN orders o ON o.id = p.order_id
    WHERE o.order_date <> p.order_date OR o.status <> p.status
       OR o.total_minor <> p.total_minor
  ) THEN
    RAISE EXCEPTION 'An existing fixture order differs from the reviewed plan; no rows were changed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM fixture_order_ids p
    WHERE EXISTS (
      SELECT 1 FROM order_items i
      WHERE i.order_id = p.order_id
        AND NOT EXISTS (
          SELECT 1
          FROM fixture_order_lines l
          WHERE l.teacher_id = p.teacher_id AND l.order_slot = p.order_slot
            AND l.idempotency_key = p.idempotency_key
            AND i.menu_item_id = l.menu_item_id
            AND i.food_location_id = l.food_location_id
            AND i.item_name_snapshot = l.item_name
            AND i.unit_price_minor_snapshot = l.unit_price_minor
            AND i.quantity = 1 AND i.line_total_minor = l.line_total_minor
            AND i.status = l.item_status
            AND i.notes IS NOT DISTINCT FROM l.notes
        )
    ) OR (
      SELECT count(*) FROM order_items i WHERE i.order_id = p.order_id
    ) > (
      SELECT count(*) FROM fixture_order_lines l
      WHERE l.teacher_id = p.teacher_id AND l.order_slot = p.order_slot
    )
  ) THEN
    RAISE EXCEPTION 'An existing fixture order has unexpected or duplicate menu lines';
  END IF;
END $$;

INSERT INTO order_items
  (order_id, menu_item_id, food_location_id, item_name_snapshot,
   unit_price_minor_snapshot, quantity, line_total_minor, status, notes, created_at)
SELECT p.order_id, l.menu_item_id, l.food_location_id, l.item_name,
       l.unit_price_minor, 1, l.line_total_minor, l.item_status, l.notes, l.placed_at
FROM fixture_order_lines l
JOIN fixture_order_ids p USING (teacher_id, order_slot, idempotency_key)
WHERE NOT EXISTS (
  SELECT 1 FROM order_items existing
  WHERE existing.order_id = p.order_id
    AND existing.menu_item_id = l.menu_item_id
    AND existing.item_name_snapshot = l.item_name
);

-- The order placement debit and cancellation refund mirror application ledger
-- semantics. The ten cancelled orders net to zero; the twenty delivered orders
-- remain charged to each teacher's existing budget, with no new allocations.
INSERT INTO budget_ledger
  (teacher_id, budget_period_id, year, month, entry_type, amount_minor,
   order_id, reason, created_by, created_at)
SELECT p.teacher_id, bp.id, EXTRACT(YEAR FROM p.order_date)::int,
       EXTRACT(MONTH FROM p.order_date)::int, 'debit', -p.total_minor,
       p.order_id, 'Meal order', p.teacher_id, p.placed_at
FROM fixture_order_ids p
LEFT JOIN budget_periods bp ON bp.is_active AND p.order_date BETWEEN bp.starts_on AND bp.ends_on
WHERE NOT EXISTS (
  SELECT 1 FROM budget_ledger l
  WHERE l.order_id = p.order_id AND l.entry_type = 'debit'
);

INSERT INTO budget_ledger
  (teacher_id, budget_period_id, year, month, entry_type, amount_minor,
   order_id, reason, created_by, created_at)
SELECT p.teacher_id, debit.budget_period_id, debit.year, debit.month, 'refund',
       p.total_minor, p.order_id, 'Cancelled by teacher before cutoff',
       p.teacher_id, p.cancelled_at
FROM fixture_order_ids p
JOIN budget_ledger debit ON debit.order_id = p.order_id AND debit.entry_type = 'debit'
WHERE p.status = 'CANCELLED'
  AND NOT EXISTS (
    SELECT 1 FROM budget_ledger refund
    WHERE refund.order_id = p.order_id AND refund.entry_type = 'refund'
  );

-- Order-level confirmation and completion/cancellation history.
INSERT INTO order_status_events
  (order_id, order_item_id, old_status, new_status, changed_by, note, created_at)
SELECT p.order_id, NULL, NULL, 'CONFIRMED', p.teacher_id,
       'staff-order-fixture-v1: order placed', p.placed_at
FROM fixture_order_ids p
WHERE NOT EXISTS (
  SELECT 1 FROM order_status_events e
  WHERE e.order_id = p.order_id AND e.order_item_id IS NULL
    AND e.note = 'staff-order-fixture-v1: order placed'
);

INSERT INTO order_status_events
  (order_id, order_item_id, old_status, new_status, changed_by, note, created_at)
SELECT p.order_id, NULL, 'CONFIRMED', 'COLLECTED', p.staff_id,
       'staff-order-fixture-v1: order collected', p.collected_at
FROM fixture_order_ids p
WHERE p.status = 'DELIVERED'
  AND NOT EXISTS (
    SELECT 1 FROM order_status_events e
    WHERE e.order_id = p.order_id AND e.order_item_id IS NULL
      AND e.note = 'staff-order-fixture-v1: order collected'
  );

INSERT INTO order_status_events
  (order_id, order_item_id, old_status, new_status, changed_by, note, created_at)
SELECT p.order_id, NULL, 'COLLECTED', 'DELIVERED', p.staff_id,
       'staff-order-fixture-v1: order delivered', p.delivered_at
FROM fixture_order_ids p
WHERE p.status = 'DELIVERED'
  AND NOT EXISTS (
    SELECT 1 FROM order_status_events e
    WHERE e.order_id = p.order_id AND e.order_item_id IS NULL
      AND e.note = 'staff-order-fixture-v1: order delivered'
  );

INSERT INTO order_status_events
  (order_id, order_item_id, old_status, new_status, changed_by, note, created_at)
SELECT p.order_id, NULL, 'CONFIRMED', 'CANCELLED', p.teacher_id,
       'staff-order-fixture-v1: cancelled before cutoff', p.cancelled_at
FROM fixture_order_ids p
WHERE p.status = 'CANCELLED'
  AND NOT EXISTS (
    SELECT 1 FROM order_status_events e
    WHERE e.order_id = p.order_id AND e.order_item_id IS NULL
      AND e.note = 'staff-order-fixture-v1: cancelled before cutoff'
  );

-- Item-level collection/delivery events for the twenty delivered orders.
INSERT INTO order_status_events
  (order_id, order_item_id, old_status, new_status, changed_by, note, created_at)
SELECT p.order_id, i.id, 'PENDING', 'COLLECTED', p.staff_id,
       'staff-order-fixture-v1: item collected', p.collected_at
FROM fixture_order_ids p
JOIN order_items i ON i.order_id = p.order_id
WHERE p.status = 'DELIVERED'
  AND NOT EXISTS (
    SELECT 1 FROM order_status_events e
    WHERE e.order_item_id = i.id
      AND e.note = 'staff-order-fixture-v1: item collected'
  );

INSERT INTO order_status_events
  (order_id, order_item_id, old_status, new_status, changed_by, note, created_at)
SELECT p.order_id, i.id, 'COLLECTED', 'DELIVERED', p.staff_id,
       'staff-order-fixture-v1: item delivered', p.delivered_at
FROM fixture_order_ids p
JOIN order_items i ON i.order_id = p.order_id
WHERE p.status = 'DELIVERED'
  AND NOT EXISTS (
    SELECT 1 FROM order_status_events e
    WHERE e.order_item_id = i.id
      AND e.note = 'staff-order-fixture-v1: item delivered'
  );

INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata, created_at)
SELECT admin.id, 'fixture.order.seeded', 'order', p.order_id,
       jsonb_build_object('fixture', 'staff-order-fixture-v1',
                          'teacherId', p.teacher_id,
                          'orderDate', p.order_date,
                          'status', p.status),
       p.placed_at
FROM fixture_order_ids p
CROSS JOIN LATERAL (
  SELECT id FROM users WHERE role = 'ADMIN' AND is_active ORDER BY id LIMIT 1
) admin
WHERE NOT EXISTS (
  SELECT 1 FROM audit_logs a
  WHERE a.action = 'fixture.order.seeded' AND a.entity_type = 'order'
    AND a.entity_id = p.order_id
    AND a.metadata->>'fixture' = 'staff-order-fixture-v1'
);
