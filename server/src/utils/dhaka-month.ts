/** Every business date and deadline is read in this time zone. */
export const TIMEZONE = 'Asia/Dhaka';

/** Today's business date in Dhaka, as `YYYY-MM-DD`. */
export function todayInDhaka(): string {
  // The Swedish locale formats dates as ISO does.
  return new Intl.DateTimeFormat('sv-SE', { timeZone: TIMEZONE }).format(new Date());
}

/** Current Dhaka business month as {year, month}. */
export function currentDhakaMonth(): { year: number; month: number } {
  return monthOf(todayInDhaka());
}

/** The month a `YYYY-MM-DD` date falls in. */
export function monthOf(date: string): { year: number; month: number } {
  return { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) };
}

/** Months counted from year 0, so that months can be compared and subtracted. */
export function monthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

/** For example `December 2026`. */
export function monthLabel(year: number, month: number): string {
  return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  );
}

/** The `count` months ending with the given one, oldest first. */
export function monthsEndingAt(year: number, month: number, count: number) {
  return Array.from({ length: count }, (_, position) => {
    const index = monthIndex(year, month) - (count - 1 - position);
    const at = { year: Math.floor(index / 12), month: (index % 12) + 1 };
    return { ...at, label: monthLabel(at.year, at.month) };
  });
}
