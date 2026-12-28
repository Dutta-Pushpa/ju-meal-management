import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';
import bcrypt from 'bcrypt';
import { Client } from 'pg';
import { loadConfig } from '../server/src/config/env.js';
import { resolveConnectionString } from './migrate.js';

/**
 * Seed runner.
 *
 * Loads fictional demonstration data so a fresh checkout has something to show
 * without anyone having to type rows in by hand. The full seed resets demo
 * tables; menu and activity modes are additive. The staff/order fixture is
 * excluded from the full seed and can only run through its dedicated mode.
 *
 * Password hashes are generated here rather than committed. A hash in the
 * repository is a credential waiting to be lifted, and a bcrypt hash generated
 * on demand also lets the cost factor follow BCRYPT_COST.
 *
 * Usage:
 *   npm run db:seed     replace everything with demo data
 *   npm run db:menus    only add the vendor menu cards; nothing is deleted
 *   npm run db:activity add activity to existing demo accounts; nothing is deleted
 *   npm run db:staff-orders add five staff accounts and 30 fixture orders
 */

const SEEDS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'seeds');

/** The one file that only adds rows, so it may run on a database in use. */
const MENUS_FILE = '002_vendor_menus.sql';
const ACTIVITY_FILE = '004_demo_activity_additive.sql';
const STAFF_ORDERS_FILE = '005_staff_order_fixture_additive.sql';

/** The documented development credentials. Never reuse these in production. */
const DEMO_PASSWORDS = {
  admin: 'AdminPass123!',
  staff: 'StaffPass123!',
  teacher: 'TeacherPass123!',
} as const;

/**
 * Generated hashes, keyed by the placeholder names used in the seed SQL.
 *
 * A bcrypt hash cannot be passed as a bound parameter here, because this file
 * contains several statements and Postgres rejects a multi-statement string on
 * the extended query protocol. It is therefore substituted as an escaped SQL
 * literal. That is safe because the value comes from bcrypt's own output
 * alphabet, which contains no quotes or backslashes, and the escape below
 * neutralises quotes regardless.
 */
async function hashAll(): Promise<Record<string, string>> {
  const result = loadConfig();

  if (!result.ok) {
    throw new Error(
      `Cannot seed: invalid configuration\n${result.issues
        .map((issue) => `  - ${issue}`)
        .join('\n')}`,
    );
  }

  const cost = result.config.BCRYPT_COST;

  // bcrypt is deliberately slow, so the three hashes are produced together
  // rather than sequentially.
  const [admin, staff, teacher] = await Promise.all([
    bcrypt.hash(DEMO_PASSWORDS.admin, cost),
    bcrypt.hash(DEMO_PASSWORDS.staff, cost),
    bcrypt.hash(DEMO_PASSWORDS.teacher, cost),
  ]);

  return {
    admin_password_hash: admin,
    staff_password_hash: staff,
    teacher_password_hash: teacher,
  };
}

/** Hash five one-time staff passwords supplied only through the environment. */
async function hashFixtureStaffPasswords(cost: number): Promise<Record<string, string>> {
  const environmentNames = [
    'JU_MEAL_STAFF_ORDER_PASSWORD_1',
    'JU_MEAL_STAFF_ORDER_PASSWORD_2',
    'JU_MEAL_STAFF_ORDER_PASSWORD_3',
    'JU_MEAL_STAFF_ORDER_PASSWORD_4',
    'JU_MEAL_STAFF_ORDER_PASSWORD_5',
  ] as const;
  const passwords = environmentNames.map((name) => process.env[name]);

  if (passwords.some((password) => !password || password.length < 12)) {
    throw new Error(
      `Set ${environmentNames.join(', ')} to five distinct temporary passwords of at least 12 characters.`,
    );
  }
  if (new Set(passwords).size !== passwords.length) {
    throw new Error('The five staff temporary passwords must be distinct.');
  }

  const hashes = await Promise.all(passwords.map((password) => bcrypt.hash(password!, cost)));
  return Object.fromEntries(
    hashes.map((hash, index) => [`staff_password_hash_${index + 1}`, hash]),
  );
}

/** Wrap a value as a single-quoted SQL literal, doubling any quote it contains. */
function sqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * Substitute the `:name` placeholders with escaped literals.
 *
 * Only known placeholder names are replaced, so ordinary SQL text and comments
 * are never touched. Any remaining placeholder ending in `_hash` is reported as
 * an error: a silently dropped hash would create an account nobody can log
 * into, which is a confusing failure to debug later.
 */
function substitute(sql: string, values: Record<string, string>): string {
  const names = Object.keys(values);

  const result = sql.replace(/:([a-z_][a-z0-9_]*)\b/g, (match, token: string) =>
    names.includes(token) ? sqlLiteral(values[token] as string) : match,
  );

  const leftover = /:[a-z_][a-z0-9_]*_hash(?:_[a-z0-9_]+)?\b/.exec(result);

  if (leftover) {
    throw new Error(
      `Seed SQL references an unknown placeholder "${leftover[0]}". ` +
        `Known placeholders are: ${names.join(', ')}.`,
    );
  }

  return result;
}

type SeedMode = 'full' | 'menus' | 'activity' | 'staffOrders';

async function seed(mode: SeedMode): Promise<void> {
  const result = loadConfig();

  if (!result.ok) {
    console.error(
      `Cannot seed: invalid configuration\n${result.issues
        .map((issue) => `  - ${issue}`)
        .join('\n')}`,
    );
    process.exitCode = 1;
    return;
  }

  const config = result.config;

  // Seed through the direct connection, the same one migrations use. Seeding
  // runs multi-statement SQL inside a single transaction, so it must not go
  // through a transaction pooler such as Neon's pooled endpoint.
  const connectionString = resolveConnectionString(config);

  // Seeding writes data into whatever database the connection string points at.
  // The narrowly scoped staff/order fixture requires an explicit opt-in in every
  // environment, so an unset or mistaken NODE_ENV cannot enable it accidentally.
  const explicitProductionFixtureOptIn =
    mode === 'staffOrders' && process.env.JU_MEAL_ALLOW_LIVE_STAFF_ORDER_FIXTURE === '1';
  if (mode === 'staffOrders' && !explicitProductionFixtureOptIn) {
    console.error(
      'Refusing to add staff/order fixtures without JU_MEAL_ALLOW_LIVE_STAFF_ORDER_FIXTURE=1.',
    );
    process.exitCode = 1;
    return;
  }
  if (config.NODE_ENV === 'production' && mode !== 'menus' && mode !== 'staffOrders') {
    console.error(
      mode === 'activity'
        ? 'Refusing to add demo activity with NODE_ENV=production.'
        : 'Refusing to seed with NODE_ENV=production. The seed replaces every row in the demo tables.',
    );
    process.exitCode = 1;
    return;
  }

  const databaseName = (() => {
    try {
      return new URL(connectionString).pathname.replace(/^\//, '');
    } catch {
      return '';
    }
  })();

  const files =
    mode === 'menus'
      ? [MENUS_FILE]
      : mode === 'activity'
        ? [ACTIVITY_FILE]
        : mode === 'staffOrders'
          ? [STAFF_ORDERS_FILE]
          : (await readdir(SEEDS_DIR))
              .filter((f) => f.endsWith('.sql') && f !== STAFF_ORDERS_FILE)
              .sort();
  const hashes =
    mode === 'full'
      ? await hashAll()
      : mode === 'staffOrders'
        ? await hashFixtureStaffPasswords(config.BCRYPT_COST)
        : {};

  const client = new Client({
    connectionString,
    application_name: 'ju-meal-seed',
  });

  await client.connect();

  try {
    console.log(`Seeding database "${databaseName}":\n`);

    for (const filename of files) {
      const sql = await readFile(path.join(SEEDS_DIR, filename), 'utf8');
      const startedAt = process.hrtime.bigint();

      // One transaction per file. A failing seed leaves the database untouched
      // rather than half populated.
      await client.query('BEGIN');

      try {
        await client.query(substitute(sql, hashes));
        await client.query('COMMIT');

        const ms = Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6);
        console.log(`  applied  ${filename}  (${ms}ms)`);
      } catch (error) {
        await client.query('ROLLBACK');
        console.error(`  FAILED   ${filename}`);
        throw error;
      }
    }

    if (mode === 'menus') {
      console.log('\nMenu cards are in place. Nothing was deleted or repriced.');
      return;
    }

    if (mode === 'activity') {
      console.log(
        '\nDemo activity added to existing accounts. Nothing was deleted or overwritten.',
      );
      return;
    }

    if (mode === 'staffOrders') {
      console.log(
        '\nFive staff accounts and 30 fixture orders were added. Existing accounts, allocations, orders, and menus were not modified.',
      );
      return;
    }

    console.log('\nSeed complete. All data is fictional demonstration data.');
    console.log('\nDemo accounts:');
    console.log(`  ADMIN    admin@juniv.edu    ${DEMO_PASSWORDS.admin}`);
    console.log(`  STAFF    staff@juniv.edu    ${DEMO_PASSWORDS.staff}`);
    console.log(`  TEACHER  teacher@juniv.edu  ${DEMO_PASSWORDS.teacher}`);
    console.log('\nChange or delete these before any real deployment.');
  } catch (error) {
    console.error('\nSeed failed.\n');
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

const flags = process.argv.slice(2).filter((arg) => arg.startsWith('--'));
const modeFlags = flags.filter((flag) =>
  ['--menus-only', '--activity-only', '--staff-orders-only'].includes(flag),
);
if (
  flags.some(
    (flag) => !['--menus-only', '--activity-only', '--staff-orders-only'].includes(flag),
  ) ||
  modeFlags.length > 1
) {
  console.error('Usage: db:seed [--menus-only | --activity-only | --staff-orders-only]');
  process.exitCode = 1;
} else {
  const mode: SeedMode =
    modeFlags[0] === '--menus-only'
      ? 'menus'
      : modeFlags[0] === '--activity-only'
        ? 'activity'
        : modeFlags[0] === '--staff-orders-only'
          ? 'staffOrders'
          : 'full';
  await seed(mode);
}
