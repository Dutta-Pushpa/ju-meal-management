import type { Money } from '@ju/shared';

/**
 * Money formatting.
 *
 * Money is always whole minor units. One taka is 100 minor units, so ৳150 is `15000`.
 * Floating point is never used for the stored or computed value; it appears
 * only in the display string, which is never meant to be parsed.
 *
 * The sign is placed before the currency symbol, so a negative amount reads
 * `-৳50.00` and not `৳-50.00`.
 */

/** The display string for an amount in minor units, for example `৳150.00`. */
export function formatMoney(amountMinor: number): string {
  const sign = amountMinor < 0 ? '-' : '';
  return `${sign}৳${(Math.abs(amountMinor) / 100).toFixed(2)}`;
}

/**
 * The wire shape of an amount: the authoritative integer, and the display
 * string. Clients use `amountMinor` for arithmetic and never parse
 * `amountFormatted`.
 */
export function presentMoney(amountMinor: number): Money {
  return { amountMinor, amountFormatted: formatMoney(amountMinor) };
}
