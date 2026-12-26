import type { DeliveryDayRow, RoutineDayRow } from '../models/delivery.model.js';

/** Name and phone number, to call about a meal. Teachers see this too, so no email address. */
function presentStaff(row: RoutineDayRow | DeliveryDayRow) {
  return row.staff_id === null
    ? null
    : {
        id: row.staff_id,
        fullName: row.staff_name!,
        phone: row.staff_phone,
        isActive: row.staff_active!,
      };
}

export function presentRoutineDay(row: RoutineDayRow) {
  return { weekday: row.weekday, staff: presentStaff(row) };
}

export function presentDeliveryDay(row: DeliveryDayRow) {
  return {
    date: row.delivery_date,
    weekday: row.weekday,
    staff: presentStaff(row),
    /** True when this date was set by itself instead of following the routine. */
    isOverride: row.is_override,
    note: row.note,
  };
}
