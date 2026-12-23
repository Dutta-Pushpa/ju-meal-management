import type { Request, Response } from 'express';
import type { Database } from '../db/pool.js';
import { currentUser } from '../middleware/auth.js';
import { badRequest } from '../utils/errors.js';
import { requireInt, requireObject, requireString } from '../utils/validation.js';
import { editOrder, placeMultiRestaurantOrder } from '../services/order.service.js';
import type { OrderItemInput } from '../models/order.model.js';
import { presentOrder } from '../views/order.view.js';

const MAX_LINES = 100;

export function createCheckout(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const actor = currentUser(req);
    const body = requireObject(req.body ?? {}, 'body');
    const result = await placeMultiRestaurantOrder(db, {
      teacherId: actor.id,
      orderDate: requireBusinessDate(body['orderDate'], 'orderDate'),
      idempotencyKey: requireString(body['idempotencyKey'], 'idempotencyKey', { maxLength: 200 }),
      items: parseItems(body['items']),
    });
    res.status(result.replayed ? 200 : 201).json({
      data: {
        checkoutId: result.batchId,
        replayed: result.replayed,
        orders: result.orders.map((entry) =>
          presentOrder(entry.order, entry.items, {
            refundPaisa: entry.refundPaisa,
            timeline: entry.timeline,
          }),
        ),
      },
    });
  };
}

export function editTeacherOrder(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const actor = currentUser(req);
    const body = requireObject(req.body ?? {}, 'body');
    const result = await editOrder(db, {
      orderId: requireInt(Number(req.params['id']), 'id', { min: 1 }),
      teacherId: actor.id,
      items: parseItems(body['items']),
      reason:
        body['reason'] === undefined
          ? null
          : requireString(body['reason'], 'reason', { maxLength: 500 }),
    });
    res.status(200).json({
      data: presentOrder(result.order, result.items, {
        refundPaisa: result.refundPaisa,
        timeline: result.timeline,
      }),
    });
  };
}

function parseItems(raw: unknown): OrderItemInput[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_LINES) {
    throw badRequest(`items must contain between 1 and ${MAX_LINES} entries.`);
  }
  return raw.map((value, index) => {
    const line = requireObject(value, `items[${index}]`);
    const customizations = line['customizations'];
    if (
      customizations !== undefined &&
      (!customizations || typeof customizations !== 'object' || Array.isArray(customizations))
    ) {
      throw badRequest(`items[${index}].customizations must be an object.`);
    }
    return {
      menuItemId: requireInt(line['menuItemId'], `items[${index}].menuItemId`, { min: 1 }),
      quantity: requireInt(line['quantity'], `items[${index}].quantity`, { min: 1, max: 100 }),
      notes:
        line['notes'] === undefined || line['notes'] === null
          ? null
          : requireString(line['notes'], `items[${index}].notes`, { maxLength: 500 }),
      ...(customizations === undefined
        ? {}
        : { customizations: customizations as Record<string, string> }),
    };
  });
}

function requireBusinessDate(value: unknown, field: string): string {
  const date = requireString(value, field);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw badRequest(`${field} must be a valid date in YYYY-MM-DD format.`);
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date)
    throw badRequest(`${field} must be a valid date in YYYY-MM-DD format.`);
  return date;
}
