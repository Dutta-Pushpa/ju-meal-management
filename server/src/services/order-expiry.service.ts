import { withTransaction, type Database } from '../db/pool.js';
import { writeAudit } from '../models/audit.model.js';
import * as orders from '../models/order.model.js';
import { lockOrderStatus } from '../models/staff-order.model.js';
import { TIMEZONE, todayInDhaka } from '../utils/dhaka-month.js';
import type { Logger } from '../utils/logger.js';

/** The teacher reads this in the ledger and beside the order. */
export const NOT_DELIVERED = 'Not delivered on its day, so cancelled automatically';

/**
 * Cancel one order whose day is over and give the teacher everything back that
 * was charged for it. Returns false if it was delivered or cancelled meanwhile.
 */
async function cancelUndelivered(db: Database, orderId: number): Promise<boolean> {
  return withTransaction(
    db,
    async (tx) => {
      // Staff may be marking this very order; whoever locks it first decides.
      const order = await lockOrderStatus(tx, orderId);
      if (!order || (order.status !== 'CONFIRMED' && order.status !== 'COLLECTED')) return false;

      await orders.cancelOrder(tx, order.id);
      // Like any refund, it goes to the month the order was charged to. What is
      // left of a past month is carried forward by itself. Orders that cost
      // nothing, or were never charged, have nothing to return.
      const debit = await orders.findOrderDebitRecord(tx, order.id);
      if (debit && order.total_minor > 0) {
        await orders.insertRefund(tx, {
          teacherId: order.teacher_id,
          periodId: debit.budget_period_id ?? undefined,
          year: debit.year ?? undefined,
          month: debit.month ?? undefined,
          orderId: order.id,
          amountMinor: order.total_minor,
          reason: NOT_DELIVERED,
          actorId: null,
        });
      }
      await orders.insertCancelledEvent(tx, order.id, order.status, null, NOT_DELIVERED);
      await writeAudit(tx, {
        actorUserId: undefined,
        action: 'order.cancelled_automatically',
        entityType: 'order',
        entityId: order.id,
        metadata: {
          teacherId: order.teacher_id,
          orderDate: order.order_date,
          previousStatus: order.status,
          refundedMinor: debit ? order.total_minor : 0,
        },
      });
      return true;
    },
    'SERIALIZABLE',
  );
}

/**
 * Cancel and refund every order that was not delivered on its day. Safe to run
 * at any time and as often as wanted: an order is only ever refunded once.
 * Each has its own transaction, so one that fails does not hold up the others.
 */
export async function cancelUndeliveredOrders(
  db: Database,
  logger: Logger,
  today: string = todayInDhaka(),
): Promise<number> {
  let cancelled = 0;
  for (const orderId of await orders.listUndeliveredOrderIds(db, today)) {
    try {
      if (await cancelUndelivered(db, orderId)) cancelled += 1;
    } catch (error) {
      logger.error({ err: error, orderId }, 'could not cancel an undelivered order');
    }
  }
  if (cancelled > 0) logger.info({ cancelled }, 'cancelled and refunded undelivered orders');
  return cancelled;
}

const CHECK_EVERY_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Until the next check: just after midnight in Dhaka, or ten minutes at most. */
export function untilNextCheck(now: Date): number {
  const [hours = 0, minutes = 0, seconds = 0] = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIMEZONE,
    timeStyle: 'medium',
  })
    .format(now)
    .split(':')
    .map(Number);
  const midnight = DAY_MS - ((hours * 60 + minutes) * 60 + seconds) * 1000;
  return Math.min(CHECK_EVERY_MS, midnight + 1000);
}

/**
 * Keep cancelling undelivered orders while the server runs. It also checks at
 * once, so a server that was down at midnight catches up when it starts.
 * Returns a function that stops it.
 */
export function startOrderExpiry(db: Database, logger: Logger): () => void {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const check = async () => {
    try {
      await cancelUndeliveredOrders(db, logger);
    } catch (error) {
      logger.error({ err: error }, 'could not look for undelivered orders');
    }
    if (!stopped) timer = setTimeout(() => void check(), untilNextCheck(new Date()));
  };
  void check();

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
