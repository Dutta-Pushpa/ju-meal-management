-- =============================================================================
-- 002_vendor_menus.sql
--
-- The menu cards of Prantik, Dairy Gate, Gerua and Bottola.
--
-- This file only ever ADDS. It deletes nothing and overwrites no price, so it is
-- safe on a database that is already in use: `npm run db:menus` runs it alone.
-- Running it again changes nothing. A dish an administrator has removed or
-- repriced stays the way they left it.
--
-- Prices are budget-friendly examples in minor units (100 = 1 taka), not
-- confirmed vendor prices. Correct them on the Menus page.
-- =============================================================================

-- Dairy Gate was first recorded as "Dairy Farm". Keep the same row, so its orders
-- stay attached to it.
UPDATE food_locations
   SET name = 'Dairy Gate', name_bn = 'ডেইরি গেট'
 WHERE name = 'Dairy Farm'
   AND NOT EXISTS (SELECT 1 FROM food_locations WHERE lower(name) = 'dairy gate');

INSERT INTO food_locations (name, name_bn, is_active)
SELECT v.name, v.name_bn, true
FROM (VALUES
  ('Prantik',    'প্রান্তিক'),
  ('Dairy Gate', 'ডেইরি গেট'),
  ('Gerua',      'গেরুয়া')
) AS v(name, name_bn)
WHERE NOT EXISTS (SELECT 1 FROM food_locations l WHERE lower(l.name) = lower(v.name));

-- Prantik and Dairy Gate: the same fast-food card.
INSERT INTO menu_items (food_location_id, name, description, category, price_minor)
SELECT l.id, d.name, d.description, d.category, d.price_minor
FROM food_locations l
CROSS JOIN (VALUES
  ('Pizza',         'Personal size, chicken and cheese',     'Pizza & pasta',        18000),
  ('Pasta',         'Creamy chicken pasta',                  'Pizza & pasta',         9000),
  ('Burger',        'Chicken burger',                        'Burgers & sandwiches',  8000),
  ('Mini burger',   'Small chicken burger',                  'Burgers & sandwiches',  4000),
  ('Sub sandwich',  'Long roll with chicken and salad',      'Burgers & sandwiches',  8000),
  ('Sandwich',      'Chicken and cucumber',                  'Burgers & sandwiches',  4000),
  ('Corn soup',     'Chicken corn soup, one bowl',           'Soup',                  5000),
  ('Thai soup',     'Hot and sour, one bowl',                'Soup',                  7000),
  ('Mixed chowmin', 'Noodles with chicken, egg, vegetables', 'Meals & snacks',        9000),
  ('Meat box',      'Fried chicken pieces with sauce',       'Meals & snacks',       12000),
  ('Nachos',        'With cheese sauce and chicken',         'Meals & snacks',        9000),
  ('Cold coffee',   'One glass',                             'Drinks',                5000)
) AS d(name, description, category, price_minor)
WHERE lower(l.name) IN ('prantik', 'dairy gate')
  AND NOT EXISTS (
    SELECT 1 FROM menu_items m
     WHERE m.food_location_id = l.id AND lower(m.name) = lower(d.name)
  );

-- Gerua: a rice-and-curry kitchen.
INSERT INTO menu_items (food_location_id, name, description, category, price_minor)
SELECT l.id, d.name, d.description, d.category, d.price_minor
FROM food_locations l
CROSS JOIN (VALUES
  ('সাদা ভাত',       'Plain rice, one plate',  'ভাত ও ডাল', 1000),
  ('হাফ প্লেট ভাত',   'Plain rice, half plate', 'ভাত ও ডাল',  500),
  ('ডাল',            'Lentils, one bowl',      'ভাত ও ডাল', 1000),
  ('মুরগির মাংস',     'Chicken curry',          'মাংস',      6000),
  ('মুরগির রোস্ট',    'Chicken roast',          'মাংস',      7000),
  ('গরুর মাংস',       'Beef curry',             'মাংস',     11000),
  ('ডিম ভুনা',        'Egg curry',              'মাংস',      2500),
  ('রুই মাছ',         'Rui fish curry',         'মাছ',       6000),
  ('পাঙ্গাশ মাছ',      'Pangash fish curry',     'মাছ',       5000),
  ('তেলাপিয়া মাছ',    'Tilapia fish curry',     'মাছ',       4500),
  ('ছোট মাছ',        'Small fish',             'মাছ',       4000),
  ('মিক্সড সবজি',      'Mixed vegetables',       'সবজি',      2000),
  ('আলু ভর্তা',       'Mashed potato',          'সবজি',      1000),
  ('বেগুন ভাজি',      'Fried aubergine',        'সবজি',      1500),
  ('লাল শাক',         'Red spinach',            'সবজি',      1500)
) AS d(name, description, category, price_minor)
WHERE lower(l.name) = 'gerua'
  AND NOT EXISTS (
    SELECT 1 FROM menu_items m
     WHERE m.food_location_id = l.id AND lower(m.name) = lower(d.name)
  );

-- Bottola: the same dishes and prices the demo data gives it.
INSERT INTO menu_items (food_location_id, name, description, category, price_minor)
SELECT l.id, d.name, d.description, d.category, d.price_minor
FROM food_locations l
CROSS JOIN (VALUES
  ('১ প্লেট ভাত', 'One plate rice', 'ভাত ও ডাল', 1200),
  ('হাফ প্লেট ভাত', 'Half plate rice', 'ভাত ও ডাল', 700),
  ('পাতলা ডাল', 'Dal', 'ভাত ও ডাল', 1200),
  ('ঘন ডাল', 'Ghono dal', 'ভাত ও ডাল', 1700),
  ('ডাল বড়া', 'Dal bora', 'ভাত ও ডাল', 1200),
  ('ডিম', 'Egg', 'ডিম ও মাংস', 2200),
  ('মুরগির মাংস (ডাল)', 'Chicken (dal)', 'ডিম ও মাংস', 5200),
  ('মুরগির মাংস (ঝাল ফ্রাই)', 'Chicken (jhal fry)', 'ডিম ও মাংস', 5200),
  ('আলু ভর্তা', 'Alu bhorta', 'ভর্তা ও শাক', 1200),
  ('মাছ ভর্তা', 'Mach bhorta', 'ভর্তা ও শাক', 2200),
  ('পুঁই শাক', 'Pui shak', 'ভর্তা ও শাক', 2200),
  ('পালং শাক', 'Palong shak', 'ভর্তা ও শাক', 2200),
  ('কলমি শাক', 'Kolmi shak', 'ভর্তা ও শাক', 2200),
  ('লাল শাক', 'Laal shak', 'ভর্তা ও শাক', 2200),
  ('রুই মাছ', 'Rui mach', 'মাছ', 5200),
  ('পাঙ্গাশ মাছ', 'Pangash mach', 'মাছ', 5200),
  ('টেংরা মাছ', 'Tengra mach', 'মাছ', 4200),
  ('ছোট মাছ / গুঁড়া মাছ', 'Choto mach', 'মাছ', 3200)
) AS d(name, description, category, price_minor)
WHERE lower(l.name) = 'bottola'
  AND NOT EXISTS (
    SELECT 1 FROM menu_items m
     WHERE m.food_location_id = l.id AND lower(m.name) = lower(d.name)
  );
