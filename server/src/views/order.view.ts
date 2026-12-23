import type { CreatedOrder, OrderItemRow, OrderStatusEventRow } from '../models/order.model.js';

function money(amountPaisa: number) {
  const sign = amountPaisa < 0 ? '-' : '';
  return { amountPaisa, amountFormatted: `${sign}৳${(Math.abs(amountPaisa) / 100).toFixed(2)}` };
}

export interface OrderDetailExtras {
  refundPaisa?: number | undefined;
  timeline?: OrderStatusEventRow[] | undefined;
}

/**
 * Present an order for the teacher-facing API.
 *
 * `total` stays the estimate (what was debited at placement) so existing
 * clients keep working. `estimatedTotal` names that same figure explicitly,
 * and `actualTotal` / `costDifference` appear once staff record the real
 * charge at delivery. When the two differ, both amounts plus the recorded
 * reason (`actualCost.note`) are shown; the item lines are the original
 * snapshots and are never rewritten.
 */
export function presentOrder(
  order: CreatedOrder,
  items: OrderItemRow[],
  extras: OrderDetailExtras = {},
) {
  const estimatedPaisa = order.estimated_total_paisa ?? order.total_paisa;
  const actualPaisa = order.actual_total_paisa;
  const differs = actualPaisa !== null && actualPaisa !== estimatedPaisa;

  return {
    id: order.id,
    orderDate: order.order_date,
    foodLocation: { id: order.food_location_id, name: order.location_name },
    status: order.status,
    total: money(order.total_paisa),
    estimatedTotal: money(estimatedPaisa),
    actualTotal: actualPaisa === null ? null : money(actualPaisa),
    costDifference:
      actualPaisa === null
        ? null
        : {
            differs,
            difference: money(actualPaisa - estimatedPaisa),
            note: order.actual_cost_note,
          },
    actualCost: {
      amount: actualPaisa === null ? null : money(actualPaisa),
      note: order.actual_cost_note,
      recordedAt: order.actual_cost_recorded_at?.toISOString() ?? null,
    },
    cancellation:
      order.status === 'CANCELLED'
        ? {
            reason: order.cancelled_reason,
            cancelledBy:
              order.cancelled_by === null
                ? null
                : { id: order.cancelled_by, fullName: order.cancelled_by_name },
            cancelledAt: order.cancelled_at?.toISOString() ?? null,
            refund: extras.refundPaisa === undefined ? null : money(extras.refundPaisa),
          }
        : null,
    timeline: (extras.timeline ?? []).map((event) => ({
      id: event.id,
      oldStatus: event.old_status,
      newStatus: event.new_status,
      changedBy: { id: event.changed_by, fullName: event.changed_by_name },
      note: event.note,
      createdAt: event.created_at.toISOString(),
    })),
    items: items.map((item) => ({
      id: item.id,
      menuItemId: item.menu_item_id,
      name: item.item_name_snapshot,
      quantity: item.quantity,
      unitPrice: money(item.unit_price_paisa_snapshot),
      lineTotal: money(item.line_total_paisa),
      notes: item.notes ?? null,
      customizations: item.customizations ?? {},
    })),
    confirmedAt: order.confirmed_at.toISOString(),
    cancelledAt: order.cancelled_at?.toISOString() ?? null,
  };
}
