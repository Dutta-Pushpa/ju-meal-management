/** Dates and amounts as people here write them. Free of browser globals, so it can be tested. */

export const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const MAX_MINOR = 10_000_000;

/** "12.5" typed by a user, as hundredths of a taka. Undefined unless it is a plain amount. */
export function takaToMinor(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return undefined;
  const minor = Math.round(Number(trimmed) * 100);
  return minor <= MAX_MINOR ? minor : undefined;
}

/** An amount in the form an input field shows it. */
export function minorToTaka(minor: number): string {
  return (minor / 100).toFixed(2).replace(/\.00$/, '');
}

/** The minus sign goes before the currency sign: -৳50.00. */
export function money(minor: number): string {
  const amount = (Math.abs(minor) / 100).toLocaleString('en-BD', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${minor < 0 ? '-' : ''}৳${amount}`;
}

/** "1 order", "3 orders"; "2 dishes" needs its plural spelled out. */
export function count(amount: number, noun: string, plural = `${noun}s`): string {
  return `${amount} ${amount === 1 ? noun : plural}`;
}

export function addDays(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

/** `2026-12-25` as "Fri, 25 Dec 2026". */
export function longDate(date: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

/** `2026-12-25` as "December". */
export function monthName(date: string): string {
  return new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );
}

/** A moment in time, on the clock in Dhaka. */
export function dhakaTime(moment: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Dhaka',
  }).format(new Date(moment));
}
