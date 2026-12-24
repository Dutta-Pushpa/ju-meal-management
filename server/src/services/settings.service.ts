import type { Database, Queryable } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { writeAudit } from '../models/audit.model.js';
import * as settings from '../models/settings.model.js';
import type { SettingRow } from '../models/settings.model.js';
import { badRequest } from '../utils/errors.js';
import { requireBoolean, requireInt, requireString } from '../utils/validation.js';

export const SETTING_KEYS = [
  'order_placement_deadline',
  'order_cancellation_deadline',
  'negative_balance_allowed',
  'max_debt_minor',
  'max_additional_orders',
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];
export type SettingValues = Partial<Record<SettingKey, unknown>>;

/** Default values for policy settings, used when a setting has no stored row. */
export const POLICY_DEFAULTS: Record<SettingKey, unknown> = {
  order_placement_deadline: '12:30',
  order_cancellation_deadline: '13:00',
  negative_balance_allowed: false,
  max_debt_minor: 0,
  max_additional_orders: 0,
};

/** Upper bounds that catch a slip of the keyboard: 100,000 taka and 100 orders. */
const MAX_DEBT_MINOR = 10_000_000;
const MAX_ADDITIONAL_ORDERS = 100;

export function isSettingKey(key: unknown): key is SettingKey {
  return SETTING_KEYS.includes(key as SettingKey);
}

/** Every policy setting in a fixed order. Unknown leftover rows are not shown. */
export async function listSettings(db: Queryable): Promise<SettingRow[]> {
  const stored = new Map((await settings.listSettings(db)).map((row) => [row.key, row]));
  return SETTING_KEYS.map(
    (key) =>
      stored.get(key) ?? {
        key,
        value: POLICY_DEFAULTS[key],
        description: null,
        updated_by: null,
        updated_at: null,
      },
  );
}

/**
 * Save one or more settings together.
 *
 * They are checked as a whole, so both deadlines can move in one step without
 * passing through an order that is not allowed, and either all are saved or none.
 */
export async function updateSettings(
  db: Database,
  changes: SettingValues,
  actorId: number,
): Promise<SettingRow[]> {
  const entries = Object.entries(changes) as Array<[SettingKey, unknown]>;
  if (entries.length === 0) throw badRequest('Supply at least one setting to change.');
  for (const [key, value] of entries) validateSetting(key, value);

  return withTransaction(db, async (tx) => {
    await settings.lockSettings(tx);
    const before = new Map((await listSettings(tx)).map((row) => [row.key, row.value]));
    const after = new Map([...before, ...entries]);

    if (
      String(after.get('order_cancellation_deadline')) <
      String(after.get('order_placement_deadline'))
    ) {
      throw badRequest('The cancellation deadline cannot be earlier than the order deadline.');
    }

    for (const [key, value] of entries) {
      if (before.get(key) === value) continue;
      await settings.saveSetting(tx, key, value, actorId);
      await writeAudit(tx, {
        actorUserId: actorId,
        action: 'setting.updated',
        entityType: 'app_setting',
        entityId: undefined,
        metadata: { key, value, previousValue: before.get(key) ?? null },
      });
    }
    return listSettings(tx);
  });
}

function validateSetting(key: SettingKey, value: unknown): void {
  switch (key) {
    case 'order_placement_deadline':
    case 'order_cancellation_deadline':
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(requireString(value, key))) {
        throw badRequest(`${key} must be a valid HH:mm time in 24-hour format.`);
      }
      return;
    case 'negative_balance_allowed':
      requireBoolean(value, key);
      return;
    case 'max_debt_minor':
      requireInt(value, key, { min: 0, max: MAX_DEBT_MINOR });
      return;
    case 'max_additional_orders':
      requireInt(value, key, { min: 0, max: MAX_ADDITIONAL_ORDERS });
  }
}
