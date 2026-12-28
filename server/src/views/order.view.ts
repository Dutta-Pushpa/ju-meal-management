import type { CancellationRow, CreatedOrder, OrderItemRow } from '../models/order.model.js';
import { presentMoney } from '../utils/money.js';

/** Every location the dishes come from, once, in the order they were chosen. */
export function presentLocations(items: OrderItemRow[]): Array<{ id: number; name: string }> {
  return [...new Map(items.map((item) => [item.food_location_id, item.location_name]))].map(
    ([id, name]) => ({ id, name }),
  );
}

export function presentCancellation(order: CancellationRow) {
  if (!order.cancelled_at) return null;
  return {
    at: order.cancelled_at.toISOString(),
    reason: order.cancel_reason,
    /** Not delivered on its day, so nobody cancelled it by hand. */
    automatic: order.cancelled_automatically,
  };
}

export function presentOrder(order: CreatedOrder, items: OrderItemRow[]) {
  return {
    id: order.id,
    orderDate: order.order_date,
    foodLocations: presentLocations(items),
    status: order.status,
    /** What the teacher is charged: the sum of the costs of the dishes. */
    total: presentMoney(order.total_minor),
    items: items.map((item) => ({
      id: item.id,
      menuItemId: item.menu_item_id,
      name: item.item_name_snapshot,
      quantity: item.quantity,
      unitPrice: presentMoney(item.unit_price_minor_snapshot),
      lineTotal: presentMoney(item.line_total_minor),
      cost: presentMoney(item.cost_minor),
      status: item.status,
      foodLocation: { id: item.food_location_id, name: item.location_name },
    })),
    confirmedAt: order.confirmed_at.toISOString(),
    cancellation: presentCancellation(order),
  };
}
