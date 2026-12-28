export type Role = 'TEACHER' | 'STAFF' | 'ADMIN';
export type OrderStatus = 'CONFIRMED' | 'COLLECTED' | 'DELIVERED' | 'CANCELLED';

export interface User {
  id: number;
  fullName: string;
  email: string;
  role: Role;
  designation?: string | null;
  phone: string | null;
  isActive: boolean;
  createdAt: string;
  /** Set by an administrator who chose the password; the user must pick their own. */
  mustChangePassword?: boolean;
}
export interface LoginResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresAt: string;
  user: User;
}
export interface Money {
  amountMinor: number;
  amountFormatted: string;
}
export interface Location {
  id: number;
  name: string;
  nameBn: string | null;
  description: string | null;
  isActive: boolean;
}
export interface MenuItem {
  id: number;
  foodLocationId: number;
  name: string;
  description: string | null;
  category: string | null;
  price: Money;
  isAvailable: boolean;
  isActive?: boolean;
  location?: { id: number; name: string };
}
export interface OrderItem {
  id: number;
  menuItemId?: number | null;
  name: string;
  quantity: number;
  unitPrice: Money;
  /** At the menu price. */
  lineTotal: Money;
  /** What is charged: the real cost, once staff have recorded another one. */
  cost: Money;
  status: 'PENDING' | 'COLLECTED' | 'DELIVERED';
  foodLocation: { id: number; name: string };
}
export interface Order {
  id: number;
  orderDate: string;
  foodLocations: Array<{ id: number; name: string }>;
  status: OrderStatus;
  total: Money;
  items: OrderItem[];
  confirmedAt: string;
  cancellation: Cancellation | null;
}
/** When and why an order was cancelled. */
export interface Cancellation {
  at: string;
  reason: string | null;
  /** It was not delivered on its day, so nobody cancelled it by hand. */
  automatic: boolean;
}
export interface BudgetSummary {
  year: number;
  month: number;
  period: { id: string; name: string; startsOn: string; endsOn: string };
  hasAllocation: boolean;
  allocated: Money;
  cashAdded: Money;
  adjusted: Money;
  carryForward: Money;
  spent: Money;
  refunded: Money;
  available: Money;
  debtAllowance: Money;
  /** The most the next order may cost; null when there is no limit. */
  orderLimit: Money | null;
}
export interface LedgerEntry {
  id: number;
  teacherId: number;
  budgetPeriodId: number | null;
  year: number | null;
  month: number | null;
  entryType: string;
  amount: Money;
  orderId: number | null;
  reason: string | null;
  createdBy: number | null;
  createdAt: string;
}
export interface StaffOrder {
  id: number;
  teacher: { id: number; fullName: string };
  foodLocations: Array<{ id: number; name: string }>;
  orderDate: string;
  status: OrderStatus;
  /** What the teacher is charged; the actual cost once it is known. */
  total: Money;
  /** What the dishes cost when they were ordered. */
  orderedTotal: Money;
  /** The fallback dish the teacher declared when ordering, if any. */
  alternativeItemName: string | null;
  alternativeUnitPrice: Money | null;
  items: Array<OrderItem & { notes: string | null }>;
  confirmedAt: string;
  deliveredAt: string | null;
  deliveredBy: string | null;
  cancellation: Cancellation | null;
}
interface Progress {
  toCollect: number;
  toDeliver: number;
  delivered: number;
}
/** An order at one of its locations. */
export interface OrderAtLocation extends StaffOrder {
  /** How far the dishes from this location are; the order itself may be behind. */
  stage: Exclude<OrderStatus, 'CANCELLED'>;
  costHere: Money;
}
export interface LocationOrders {
  location: { id: number; name: string };
  teacherCount: number;
  total: Money;
  progress: Progress;
  itemSummary: Array<{ name: string; quantity: number; toCollect: number }>;
  orders: OrderAtLocation[];
}
export interface GroupedOrders {
  date: string;
  orderCount: number;
  /** Every order once, however many locations it is from. */
  progress: Progress;
  locations: LocationOrders[];
  dailyTotal: Money;
}

export interface RoutineStaff {
  id: number;
  fullName: string;
  /** Shown to everybody, so a teacher can call about a meal. */
  phone: string | null;
  isActive: boolean;
}
export interface RoutineDay {
  /** 0 is Sunday. */
  weekday: number;
  staff: RoutineStaff | null;
}
export interface DeliveryDay extends RoutineDay {
  date: string;
  isOverride: boolean;
  note: string | null;
}
export interface Routine {
  week: RoutineDay[];
  days: DeliveryDay[];
}

export interface DailyReport {
  date: string;
  onDuty: DeliveryDay;
  statusSummary: {
    total: number;
    pending: number;
    processing: number;
    delivered: number;
    cancelled: number;
    spendingOnDelivered: Money;
  };
  locations: Array<{ location: { id: number; name: string }; orderCount: number; total: Money }>;
  dailyTotal: Money;
}
export interface BudgetRequest {
  id: number;
  teacher: { id: number; fullName: string };
  requestType: 'budget_increase' | 'debt_allowance';
  amount: Money;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  decidedBy: { id: number; fullName: string | null } | null;
  decidedAt: string | null;
  createdAt: string;
}
/** One teacher's month. The parts add up: carried forward + allocated + cash + corrections - spent. */
export interface MonthlyBudgetRow {
  teacher: { id: number; fullName: string; email: string; isActive: boolean };
  hasAllocation: boolean;
  allocated: Money;
  cashAdded: Money;
  adjusted: Money;
  /** What was left from last month, or the debt it ended with. */
  carryForward: Money;
  netSpent: Money;
  remaining: Money;
  orderCount: number;
  debtAllowance: Money;
}
export type BudgetTotals = Record<
  'carryForward' | 'allocated' | 'cashAdded' | 'adjusted' | 'netSpent' | 'remaining',
  Money
>;
export interface MonthlyBudgetMeta {
  month: { year: number; month: number; label: string; isCurrent: boolean };
  totals: BudgetTotals;
  /** Active teachers who have no allocation this month. */
  withoutAllocation: number;
  inDebt: number;
}
export interface MonthlyReportMonth {
  year: number;
  month: number;
  label: string;
  totals: BudgetTotals & { orders: number; cancelled: number };
  teachers: Array<
    MonthlyBudgetRow & {
      orders: {
        total: number;
        pending: number;
        processing: number;
        delivered: number;
        cancelled: number;
      };
    }
  >;
}
export interface AppSetting {
  key: string;
  value: unknown;
  description: string | null;
  updatedBy: number | null;
  updatedAt: string | null;
}
