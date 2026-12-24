import type { Queryable } from '../db/pool.js';

export interface SettingRow {
  key: string;
  value: unknown;
  description: string | null;
  updated_by: number | null;
  updated_at: Date | null;
}

/** Held until the transaction ends, so two policy changes cannot interleave. */
export async function lockSettings(db: Queryable): Promise<void> {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('app_settings'))`);
}

export async function listSettings(db: Queryable): Promise<SettingRow[]> {
  const { rows } = await db.query<SettingRow>(
    `SELECT key, value, description, updated_by, updated_at
       FROM app_settings ORDER BY key`,
  );
  return rows;
}

/** Store a value, creating the row when the setting has never been saved. */
export async function saveSetting(
  db: Queryable,
  key: string,
  value: unknown,
  actorId: number,
): Promise<void> {
  await db.query(
    `INSERT INTO app_settings (key, value, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, now())
     ON CONFLICT (key) DO UPDATE
        SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [key, JSON.stringify(value), actorId],
  );
}
