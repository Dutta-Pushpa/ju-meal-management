-- =============================================================================
-- 0004_user_phone.sql
--
-- A contact number for an account. The delivery routine shows it next to the
-- staff member's name, so a teacher knows whom to call about a meal.
-- =============================================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS phone text;

ALTER TABLE users ADD CONSTRAINT users_phone_format_check
  CHECK (phone IS NULL OR phone ~ '^[+]?[0-9][0-9 -]{5,18}[0-9]$');

COMMENT ON COLUMN users.phone IS
  'Contact number. For staff it is shown to everybody signed in, on the delivery routine.';
