import type { Request, Response } from 'express';
import type { Database } from '../db/pool.js';
import type { AppConfig } from '../config/env.js';
import { currentUser } from '../middleware/auth.js';
import { badRequest, unprocessable } from '../utils/errors.js';
import {
  requireEnum,
  requireInt,
  requireIsoDate,
  requireObject,
  requireString,
  ValidationError,
} from '../utils/validation.js';
import { cancelOrder as cancelOrderService } from '../services/order.service.js';
import { MAX_ENTRY_MINOR } from '../services/budget-admin.service.js';
import type { ItemCost } from '../models/staff-order.model.js';
import { presentMoney } from '../utils/money.js';
import {
  readEnumQuery,
  readIntQuery,
  readOptionalIntQuery,
  readPathId,
  requireDateQuery,
} from '../utils/request.js';
import {
  adjustOrderCost,
  changeOrderItemStatus,
  changeOrderStatus,
  collectAll,
  getGroupedStaffOrders,
  getStaffOrders,
} from '../services/staff-order.service.js';
import { presentGroupedOrders, presentStaffOrder } from '../views/staff-order.view.js';
import { presentOrder } from '../views/order.view.js';

const ORDER_STATUSES = ['CONFIRMED', 'COLLECTED', 'DELIVERED', 'CANCELLED'] as const;
const ITEM_STATUSES = ['PENDING', 'COLLECTED', 'DELIVERED'] as const;

/** The longest range of dates one request may ask for. */
const MAX_RANGE_DAYS = 92;

/**
 * GET /staff/orders. Either `date` for one day, or `from` and `to` for a range.
 */
export function listStaffOrders(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const page = readIntQuery(req, 'page', 1, 1, 1_000_000);
    const pageSize = readIntQuery(req, 'pageSize', 50, 1, 100);
    const result = await getStaffOrders(
      db,
      {
        ...readDates(req),
        search: readSearch(req),
        locationId: readOptionalIntQuery(req, 'locationId', 1, Number.MAX_SAFE_INTEGER),
        itemStatus: readEnumQuery(req, 'itemStatus', ITEM_STATUSES),
        status: readEnumQuery(req, 'status', ORDER_STATUSES),
        teacherId: readOptionalIntQuery(req, 'teacherId', 1, Number.MAX_SAFE_INTEGER),
      },
      page,
      pageSize,
    );
    res.status(200).json({
      data: result.orders.map(({ row, items }) => presentStaffOrder(row, items)),
      meta: { total: result.total, page, pageSize, totalAmount: presentMoney(result.totalMinor) },
    });
  };
}

function readDates(req: Request): { from: string; to: string } {
  if (req.query['from'] === undefined && req.query['to'] === undefined) {
    const date = requireDateQuery(req, 'date');
    return { from: date, to: date };
  }
  const from = requireDateQuery(req, 'from');
  const to = requireDateQuery(req, 'to');
  if (from > to) throw badRequest('from must be on or before to.');
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 >= MAX_RANGE_DAYS) {
    throw badRequest(`Ask for at most ${MAX_RANGE_DAYS} days at a time.`);
  }
  return { from, to };
}

function readSearch(req: Request): string | undefined {
  const raw = req.query['search'];
  return raw === undefined || raw === ''
    ? undefined
    : requireString(raw, 'search', { maxLength: 100 });
}

export function groupedStaffOrders(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const result = await getGroupedStaffOrders(db, requireDateQuery(req, 'date'));
    res.status(200).json({ data: presentGroupedOrders(result) });
  };
}

/** POST /staff/orders/collect: everything still waiting at one location. */
export function collectLocation(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const body = requireObject(req.body ?? {}, 'body');
    const result = await collectAll(db, {
      date: requireIsoDate(body['date'], 'date'),
      locationId: requireInt(body['locationId'], 'locationId', { min: 1 }),
      actorId: currentUser(req).id,
    });
    res.status(200).json({ data: result });
  };
}

/** `[{ id, actualCostMinor }]`: what dishes of an order really cost. */
function readCosts(value: unknown): ItemCost[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) {
    throw badRequest('items must contain between 1 and 100 entries.');
  }
  return value.map((raw, index) => {
    const line = requireObject(raw, `items[${index}]`);
    return {
      itemId: requireInt(line['id'], `items[${index}].id`, { min: 1 }),
      costMinor: requireInt(line['actualCostMinor'], `items[${index}].actualCostMinor`, {
        min: 0,
        max: MAX_ENTRY_MINOR,
      }),
    };
  });
}

/** PATCH /staff/orders/:id/cost: what collected or delivered dishes really cost. */
export function patchStaffOrderCost(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const orderId = readPathId(req);
    const body = requireObject(req.body ?? {}, 'body');
    const result = await adjustOrderCost(db, {
      orderId,
      costs: readCosts(body['items']),
      reason: requireString(body['reason'], 'reason', { maxLength: 300 }),
      actorId: currentUser(req).id,
    });
    res.status(200).json({
      data: {
        id: orderId,
        previousTotal: presentMoney(result.previousMinor),
        total: presentMoney(result.costMinor),
      },
    });
  };
}

export function patchStaffOrderStatus(deps: { db: Database; config: AppConfig }) {
  return async (req: Request, res: Response): Promise<void> => {
    const actor = currentUser(req);
    const body = requireObject(req.body ?? {}, 'body');
    const status = requireEnum(body['status'], 'status', ORDER_STATUSES);
    const note = optionalNote(body['note']);
    const orderId = readPathId(req);

    if (status === 'CANCELLED') {
      if (!note) throw badRequest('note is required when cancelling an order.');
      const result = await cancelOrderService(deps.db, {
        orderId,
        actorId: actor.id,
        actorRole: actor.role,
        reason: note,
      });
      res.status(200).json({ data: presentOrder(result.order, result.items) });
      return;
    }

    if (status === 'CONFIRMED') {
      throw unprocessable('INVALID_STATUS_TRANSITION', 'Orders cannot be moved back to confirmed.');
    }
    // Delivery may settle the real cost of the dishes and name what was served
    // instead of one. Collecting may be limited to one location.
    let costs: ItemCost[] | undefined;
    let alternativeItemName: string | undefined;
    if (status === 'DELIVERED') {
      if (body['items'] !== undefined) costs = readCosts(body['items']);
      if (body['alternativeItemName'] !== undefined) {
        alternativeItemName = requireString(body['alternativeItemName'], 'alternativeItemName', {
          maxLength: 200,
        });
      }
    }
    const result = await changeOrderStatus(deps.db, {
      orderId,
      status,
      actorId: actor.id,
      note,
      locationId:
        status === 'COLLECTED' && body['locationId'] !== undefined
          ? requireInt(body['locationId'], 'locationId', { min: 1 })
          : undefined,
      costs,
      alternativeItemName,
    });
    res
      .status(200)
      .json({ data: { id: orderId, oldStatus: result.oldStatus, status: result.status } });
  };
}

export function patchStaffOrderItemStatus(db: Database) {
  return async (req: Request, res: Response): Promise<void> => {
    const actor = currentUser(req);
    const body = requireObject(req.body ?? {}, 'body');
    const status = requireEnum(body['status'], 'status', ['COLLECTED', 'DELIVERED'] as const);
    const itemId = readPathId(req);
    const result = await changeOrderItemStatus(db, {
      itemId,
      status,
      actorId: actor.id,
      note: optionalNote(body['note']),
    });
    res.status(200).json({
      data: { id: itemId, oldStatus: result.oldStatus, status: result.status },
    });
  };
}

function optionalNote(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new ValidationError([
      { field: 'note', issue: 'invalid_type', message: 'note must be a string' },
    ]);
  }
  const note = value.trim();
  if (note.length > 500) {
    throw new ValidationError([
      { field: 'note', issue: 'too_big', message: 'note must be at most 500 characters' },
    ]);
  }
  return note || null;
}
