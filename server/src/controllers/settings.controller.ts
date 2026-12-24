import type { Request, Response } from 'express';
import type { Database } from '../db/pool.js';
import { currentUser } from '../middleware/auth.js';
import { isSettingKey, listSettings, updateSettings } from '../services/settings.service.js';
import { badRequest } from '../utils/errors.js';
import { requireObject } from '../utils/validation.js';
import { presentSetting } from '../views/settings.view.js';

export function getSettings(db: Database) {
  return async (_req: Request, res: Response): Promise<void> => {
    res.status(200).json({ data: (await listSettings(db)).map(presentSetting) });
  };
}

/** PATCH /api/staff/settings: `{ values: { key: value, ... } }`, saved together. */
export function patchSettings(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const body = requireObject(req.body ?? {}, 'body');
    const values = requireObject(body['values'], 'values');
    if (Object.keys(values).some((key) => !isSettingKey(key))) {
      throw badRequest('Unsupported setting key.');
    }
    const rows = await updateSettings(db, values, currentUser(req).id);
    res.status(200).json({ data: rows.map(presentSetting) });
  };
}

/** PATCH /api/staff/settings/:key: `{ value }`, for a single setting. */
export function patchSetting(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const key = req.params['key'];
    if (!isSettingKey(key)) throw badRequest('Unsupported setting key.');
    const body = requireObject(req.body ?? {}, 'body');
    if (!Object.hasOwn(body, 'value')) throw badRequest('value is required.');
    const rows = await updateSettings(db, { [key]: body['value'] }, currentUser(req).id);
    res.status(200).json({ data: presentSetting(rows.find((row) => row.key === key)!) });
  };
}
