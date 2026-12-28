import type { StaffOrderItemRow, StaffOrderRow } from '../models/staff-order.model.js';
import type { getGroupedStaffOrders } from '../services/staff-order.service.js';
import { presentCancellation, presentLocations } from './order.view.js';
import { presentMoney } from '../utils/money.js';

export function presentStaffOrder(row: StaffOrderRow, items: StaffOrderItemRow[]) {
  return {
    id: row.id,
    teacher: { id: row.teacher_id, fullName: row.teacher_name },
    foodLocations: presentLocations(items),
    orderDate: row.order_date,
    status: row.status,
    /** What the teacher is charged: the actual cost once it is known. */
    total: presentMoney(row.total_minor),
    /** What the dishes cost when they were ordered. */
    orderedTotal: presentMoney(row.ordered_minor),
    alternativeItemName: row.alternative_item_name,
    alternativeUnitPrice:
      row.alternative_unit_price_minor === null
        ? null
        : presentMoney(row.alternative_unit_price_minor),
    items: items.map((item) => ({
      id: item.id,
      name: item.item_name_snapshot,
      quantity: item.quantity,
      unitPrice: presentMoney(item.unit_price_minor_snapshot),
      lineTotal: presentMoney(item.line_total_minor),
      cost: presentMoney(item.cost_minor),
      status: item.status,
      foodLocation: { id: item.food_location_id, name: item.location_name },
      notes: item.notes,
    })),
    confirmedAt: row.confirmed_at.toISOString(),
    deliveredAt: row.delivered_at?.toISOString() ?? null,
    deliveredBy: row.delivered_by_name,
    cancellation: presentCancellation(row),
  };
}

export function presentGroupedOrders(result: Awaited<ReturnType<typeof getGroupedStaffOrders>>) {
  return {
    date: result.date,
    orderCount: result.orderCount,
    /** Every order once, however many locations it is from. */
    progress: result.progress,
    locations: result.locations.map((group) => ({
      location: group.location,
      teacherCount: group.teacherCount,
      total: presentMoney(group.totalMinor),
      progress: group.progress,
      itemSummary: group.itemSummary,
      orders: group.orders.map((order) => ({
        ...presentStaffOrder(order.row, order.items),
        teacherName: order.row.teacher_name,
        /** Stage and cost of the dishes from this location only. */
        stage: order.stage,
        costHere: presentMoney(order.costMinor),
      })),
    })),
    dailyTotal: presentMoney(result.dailyTotalMinor),
  };
}
