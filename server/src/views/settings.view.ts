import type { SettingRow } from '../models/settings.model.js';

export function presentSetting(row: SettingRow) {
  return {
    key: row.key,
    value: row.value,
    description: row.description,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at?.toISOString() ?? null,
  };
}
