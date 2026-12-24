/** The arithmetic behind the circular charts, kept apart from drawing so it can be tested. */

export interface Part {
  name: string;
  value: number;
}

/** How much of `whole` is `part`, from 0 to 1. Money spent with nothing to spend counts as all of it. */
export function shareOf(part: number, whole: number): number {
  if (part <= 0) return 0;
  if (whole <= 0) return 1;
  return Math.min(1, part / whole);
}

/** Never rounds to a claim that is untrue: 99.7% is not "100%", and 0.2% is not "0%". */
export function percent(share: number): string {
  if (share > 0 && share < 0.01) return '<1%';
  if (share < 1 && share > 0.99) return '99%';
  return `${Math.round(share * 100)}%`;
}

/** Where each part starts on the circle and how far it runs, both from 0 to 1. */
export function arcs(values: readonly number[]): Array<{ start: number; length: number }> {
  const total = values.reduce((sum, value) => sum + Math.max(0, value), 0);
  let start = 0;
  return values.map((value) => {
    const length = total ? Math.max(0, value) / total : 0;
    const arc = { start, length };
    start += length;
    return arc;
  });
}

/** The biggest parts by name and the rest as one, so a circle never has too many slices. */
export function biggest(parts: readonly Part[], keep: number, restName: string): Part[] {
  const sorted = parts.filter((part) => part.value > 0).sort((a, b) => b.value - a.value);
  if (sorted.length <= keep + 1) return sorted;
  const rest = sorted.slice(keep).reduce((sum, part) => sum + part.value, 0);
  return [...sorted.slice(0, keep), { name: restName, value: rest }];
}
