import { takaToMinor } from './format';
import type { MenuItem } from './types';

/**
 * The teacher's cart.
 *
 * It holds dishes from any number of food locations. An order belongs to exactly
 * one location, because each vendor is collected from separately, so the cart is
 * kept as one part per location and every part becomes its own order.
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
  /**
   * Identifies this order to the server. It stays the same until the part is
   * changed, so pressing the button again after a lost answer returns the first
   * order instead of placing and charging for a second one.
   */
  key: string;
  lines: CartLine[];
  /** A dish to bring if one is sold out, and its price in taka, as typed. */
  alternativeName: string;
  alternativePrice: string;
}

export type Cart = CartPart[];

export const MAX_QUANTITY = 100;

/** `randomUUID` only exists on HTTPS and localhost, so plain-HTTP LAN use needs a fallback. */
export function newKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `ju-meal-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** Change one part. A part without dishes is dropped. */
function changePart(cart: Cart, locationId: number, change: (part: CartPart) => CartPart): Cart {
  return cart
    .map((part) => (part.locationId === locationId ? { ...change(part), key: newKey() } : part))
    .filter((part) => part.lines.length > 0);
}

/** Set how many of a dish are wanted; zero takes it out. */
export function setQuantity(
  cart: Cart,
  location: { id: number; name: string },
  dish: Pick<CartLine, 'menuItemId' | 'name' | 'priceMinor'>,
  wanted: number,
): Cart {
  const quantity = Math.min(MAX_QUANTITY, Math.max(0, wanted));
  const withPart = cart.some((part) => part.locationId === location.id)
    ? cart
    : [
        ...cart,
        {
          locationId: location.id,
          locationName: location.name,
          key: newKey(),
          lines: [],
          alternativeName: '',
          alternativePrice: '',
        },
      ];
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
  locationId: number,
  alternative: Partial<Pick<CartPart, 'alternativeName' | 'alternativePrice'>>,
): Cart {
  return changePart(cart, locationId, (part) => ({ ...part, ...alternative }));
}

export function removePart(cart: Cart, locationId: number): Cart {
  return cart.filter((part) => part.locationId !== locationId);
}

export function quantityOf(cart: Cart, locationId: number, menuItemId: number): number {
  const part = cart.find((entry) => entry.locationId === locationId);
  return part?.lines.find((line) => line.menuItemId === menuItemId)?.quantity ?? 0;
}

export function partTotal(part: CartPart): number {
  return part.lines.reduce((sum, line) => sum + line.priceMinor * line.quantity, 0);
}

export function cartTotal(cart: Cart): number {
  return cart.reduce((sum, part) => sum + partTotal(part), 0);
}

export function dishCount(cart: Cart): number {
  return cart.reduce((sum, part) => sum + part.lines.reduce((n, line) => n + line.quantity, 0), 0);
}

/**
 * Compare a part with the menu as it is now. The cart may have been filled a
 * while ago: a dish that is gone is taken out and a new price is taken over, and
 * the teacher is told about both.
 */
export function refreshPart(
  cart: Cart,
  locationId: number,
  menu: MenuItem[],
): { cart: Cart; changes: string[] } {
  const part = cart.find((entry) => entry.locationId === locationId);
  if (!part) return { cart, changes: [] };
  const changes: string[] = [];
  const lines = part.lines.flatMap((line) => {
    const dish = menu.find((item) => item.id === line.menuItemId);
    if (!dish) {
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

/** What is wrong with a part, if it cannot be ordered as it is. */
export function partProblem(part: CartPart): string | undefined {
  return part.alternativeName.trim() && !takaToMinor(part.alternativePrice)
    ? `Enter a price for the other dish at ${part.locationName}, or leave its name blank.`
    : undefined;
}

/** The request that turns one part into an order for a day. */
export function orderRequest(part: CartPart, orderDate: string) {
  const alternativeUnitPriceMinor = takaToMinor(part.alternativePrice);
  return {
    orderDate,
    foodLocationId: part.locationId,
    items: part.lines.map((line) => ({
      menuItemId: line.menuItemId,
      quantity: line.quantity,
      notes: line.note.trim() || undefined,
    })),
    ...(part.alternativeName.trim() && alternativeUnitPriceMinor
      ? { alternativeItemName: part.alternativeName.trim(), alternativeUnitPriceMinor }
      : {}),
    // With the day, so a cart kept overnight can never match yesterday's order.
    idempotencyKey: `${part.key}:${orderDate}`,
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
    typeof part.key === 'string' &&
    typeof part.alternativeName === 'string' &&
    typeof part.alternativePrice === 'string' &&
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
    const cart = JSON.parse(stored ?? '[]') as unknown;
    return Array.isArray(cart) && cart.every(isPart) ? cart : [];
  } catch {
    return [];
  }
}

export function readCart(userId: number): Cart {
  try {
    return parseCart(localStorage.getItem(storageKey(userId)));
  } catch {
    return [];
  }
}

export function storeCart(userId: number, cart: Cart): void {
  try {
    if (cart.length) localStorage.setItem(storageKey(userId), JSON.stringify(cart));
    else localStorage.removeItem(storageKey(userId));
  } catch {
    // Storage is full or switched off: the cart still works until the page closes.
  }
}
