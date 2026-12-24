/** `randomUUID` only exists on HTTPS and localhost, so plain-HTTP LAN use needs a fallback. */
function newKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `ju-meal-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export interface CheckoutKeys {
  /** The key for this order: the same one for as long as the order is unchanged. */
  keyFor(order: unknown): string;
  /** Forget the key once the order is confirmed, so the next one is a new order. */
  confirmed(): void;
}

/**
 * Idempotency keys for checkout.
 *
 * When a response is lost the teacher cannot tell whether the order went
 * through, and presses the button again. Repeating the key lets the server
 * return the original order instead of placing and charging for a second one.
 */
export function createCheckoutKeys(createKey: () => string = newKey): CheckoutKeys {
  let current: { order: string; key: string } | undefined;

  return {
    keyFor(order) {
      const serialised = JSON.stringify(order);
      if (current?.order !== serialised) current = { order: serialised, key: createKey() };
      return current.key;
    },
    confirmed() {
      current = undefined;
    },
  };
}
