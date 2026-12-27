import { takaToMinor } from './format';
import type { MenuItem, Order } from './types';

/**
 * The teacher's cart.
 *
 * It holds dishes from any number of food locations and becomes one order. The
 * dishes are kept by location, because that is how they are shown and collected.
 */

export interface CartLine {
  menuItemId: number;
  name: string;
  priceMinor: number;
  quantity: number;
  note: string;
}

export interface CartPart {
  locationId: number;
  locationName: string;
  lines: CartLine[];
}

export interface Cart {
  /**
   * Identifies the order to the server. It stays the same until the cart is
   * changed, so pressing the button again after a lost answer returns the first
   * order instead of placing and charging for a second one.
   */
  key: string;
  parts: CartPart[];
  /** A dish to bring if one is sold out, and its price in taka, as typed. */
  alternativeName: string;
  alternativePrice: string;
}

export const MAX_QUANTITY = 100;

/** `randomUUID` only exists on HTTPS and localhost, so plain-HTTP LAN use needs a fallback. */
export function newKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `ju-meal-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function emptyCart(): Cart {
  return { key: newKey(), parts: [], alternativeName: '', alternativePrice: '' };
}

/** Change the dishes from one location. A location without dishes is dropped. */
function changePart(cart: Cart, locationId: number, change: (part: CartPart) => CartPart): Cart {
  const parts = cart.parts
    .map((part) => (part.locationId === locationId ? change(part) : part))
    .filter((part) => part.lines.length > 0);
  return parts.length ? { ...cart, key: newKey(), parts } : emptyCart();
}

/** Set how many of a dish are wanted; zero takes it out. */
export function setQuantity(
  cart: Cart,
  location: { id: number; name: string },
  dish: Pick<CartLine, 'menuItemId' | 'name' | 'priceMinor'>,
  wanted: number,
): Cart {
  const quantity = Math.min(MAX_QUANTITY, Math.max(0, wanted));
  const withPart = cart.parts.some((part) => part.locationId === location.id)
    ? cart
    : {
        ...cart,
        parts: [...cart.parts, { locationId: location.id, locationName: location.name, lines: [] }],
      };
  return changePart(withPart, location.id, (part) => {
    const known = part.lines.some((line) => line.menuItemId === dish.menuItemId);
    const lines = known
      ? part.lines.map((line) =>
          line.menuItemId === dish.menuItemId ? { ...line, quantity } : line,
        )
      : [...part.lines, { ...dish, quantity, note: '' }];
    return { ...part, lines: lines.filter((line) => line.quantity > 0) };
  });
}

export function setNote(cart: Cart, locationId: number, menuItemId: number, note: string): Cart {
  return changePart(cart, locationId, (part) => ({
    ...part,
    lines: part.lines.map((line) => (line.menuItemId === menuItemId ? { ...line, note } : line)),
  }));
}

export function setAlternative(
  cart: Cart,
  alternative: Partial<Pick<Cart, 'alternativeName' | 'alternativePrice'>>,
): Cart {
  return { ...cart, ...alternative, key: newKey() };
}

export function quantityOf(cart: Cart, locationId: number, menuItemId: number): number {
  const part = cart.parts.find((entry) => entry.locationId === locationId);
  return part?.lines.find((line) => line.menuItemId === menuItemId)?.quantity ?? 0;
}

export function partTotal(part: CartPart): number {
  return part.lines.reduce((sum, line) => sum + line.priceMinor * line.quantity, 0);
}

export function cartTotal(cart: Cart): number {
  return cart.parts.reduce((sum, part) => sum + partTotal(part), 0);
}

/** Build a new cart from menu-backed items in a previous order. */
export function cartFromOrder(order: Order): { cart: Cart; skippedItems: number } {
  let cart = emptyCart();
  let skippedItems = 0;
  for (const item of order.items) {
    if (item.menuItemId === null || item.menuItemId === undefined) {
      skippedItems += 1;
      continue;
    }
    cart = setQuantity(
      cart,
      item.foodLocation,
      { menuItemId: item.menuItemId, name: item.name, priceMinor: item.unitPrice.amountMinor },
      item.quantity,
    );
  }
  return { cart, skippedItems };
}

/** Add another cart's quantities without overwriting the teacher's current cart. */
export function addCart(current: Cart, addition: Cart): Cart {
  let result = current.parts.length ? current : emptyCart();
  for (const part of addition.parts) {
    for (const line of part.lines) {
      const quantity = quantityOf(result, part.locationId, line.menuItemId);
      result = setQuantity(
        result,
        { id: part.locationId, name: part.locationName },
        line,
        quantity + line.quantity,
      );
    }
  }
  return result;
}

export function dishCount(parts: CartPart[]): number {
  return parts.reduce((sum, part) => sum + part.lines.reduce((n, line) => n + line.quantity, 0), 0);
}

/**
 * Compare the dishes from one location with its menu as it is now. The cart may have been filled a
 * while ago: a dish that is gone is taken out and a new price is taken over, and
 * the teacher is told about both.
 */
export function refreshPart(
  cart: Cart,
  locationId: number,
  menu: MenuItem[],
): { cart: Cart; changes: string[] } {
  const part = cart.parts.find((entry) => entry.locationId === locationId);
  if (!part) return { cart, changes: [] };
  const changes: string[] = [];
  const lines = part.lines.flatMap((line) => {
    const dish = menu.find((item) => item.id === line.menuItemId);
    if (!dish || !dish.isAvailable || dish.isActive === false) {
      changes.push(`${line.name} is no longer available at ${part.locationName}.`);
      return [];
    }
    if (dish.price.amountMinor !== line.priceMinor) {
      changes.push(`The price of ${dish.name} at ${part.locationName} has changed.`);
    }
    return [{ ...line, name: dish.name, priceMinor: dish.price.amountMinor }];
  });
  if (changes.length === 0) return { cart, changes };
  return { cart: changePart(cart, locationId, (entry) => ({ ...entry, lines })), changes };
}

/** What is wrong with the cart, if it cannot be ordered as it is. */
export function cartProblem(cart: Cart): string | undefined {
  return cart.alternativeName.trim() && !takaToMinor(cart.alternativePrice)
    ? 'Enter a price for the other dish, or leave its name blank.'
    : undefined;
}

/**
 * How the order fits the balance. `limitMinor` is the most the server accepts
 * for one order now, or null for any amount.
 */
export function checkBalance(
  totalMinor: number,
  balanceMinor: number,
  limitMinor: number | null,
): { afterMinor: number; allowed: boolean; overdraft: boolean } {
  const afterMinor = balanceMinor - totalMinor;
  const allowed = limitMinor === null || totalMinor <= limitMinor;
  return { afterMinor, allowed, overdraft: allowed && afterMinor < 0 };
}

/** The request that turns the cart into one order for a day. */
export function orderRequest(cart: Cart, orderDate: string) {
  const alternativeUnitPriceMinor = takaToMinor(cart.alternativePrice);
  return {
    orderDate,
    items: cart.parts.flatMap((part) =>
      part.lines.map((line) => ({
        menuItemId: line.menuItemId,
        quantity: line.quantity,
        notes: line.note.trim() || undefined,
      })),
    ),
    ...(cart.alternativeName.trim() && alternativeUnitPriceMinor
      ? { alternativeItemName: cart.alternativeName.trim(), alternativeUnitPriceMinor }
      : {}),
    // With the day, so a cart kept overnight can never match yesterday's order.
    idempotencyKey: `${cart.key}:${orderDate}`,
  };
}

// ---------------------------------------------------------------------
// Kept in the browser, per account, so changing page or reloading loses nothing.
// ---------------------------------------------------------------------

const storageKey = (userId: number) => `ju_meal_cart_${userId}`;

function isPart(value: unknown): value is CartPart {
  const part = value as CartPart | null;
  return (
    typeof part?.locationId === 'number' &&
    typeof part.locationName === 'string' &&
    Array.isArray(part.lines) &&
    part.lines.every(
      (line) =>
        typeof line?.menuItemId === 'number' &&
        typeof line.name === 'string' &&
        typeof line.note === 'string' &&
        Number.isSafeInteger(line.priceMinor) &&
        Number.isInteger(line.quantity) &&
        line.quantity > 0,
    )
  );
}

/** Read a stored cart. Anything that is not one counts as empty. */
export function parseCart(stored: string | null): Cart {
  try {
    const cart = JSON.parse(stored ?? 'null') as Cart | null;
    return typeof cart?.key === 'string' &&
      typeof cart.alternativeName === 'string' &&
      typeof cart.alternativePrice === 'string' &&
      Array.isArray(cart.parts) &&
      cart.parts.length > 0 &&
      cart.parts.every(isPart)
      ? cart
      : emptyCart();
  } catch {
    return emptyCart();
  }
}

export function readCart(userId: number): Cart {
  try {
    return parseCart(localStorage.getItem(storageKey(userId)));
  } catch {
    return emptyCart();
  }
}

export function storeCart(userId: number, cart: Cart): void {
  try {
    if (cart.parts.length) localStorage.setItem(storageKey(userId), JSON.stringify(cart));
    else localStorage.removeItem(storageKey(userId));
  } catch {
    // Storage is full or switched off: the cart still works until the page closes.
  }
}
