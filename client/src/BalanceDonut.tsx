import { Donut } from './charts';
import { money } from './format';
import { LOW_BALANCE_MINOR } from './notices';
import type { MonthlyBudgetRow } from './types';

/** How the teachers stand with their budget; every active teacher is counted once. */
export function BalanceDonut({ rows }: { rows: readonly MonthlyBudgetRow[] }) {
  const active = rows.filter((row) => row.teacher.isActive);
  const count = (belongs: (balance: number, row: MonthlyBudgetRow) => boolean) =>
    active.filter((row) => belongs(row.remaining.amountMinor, row)).length;
  const parts = [
    {
      name: 'Below zero',
      value: count((balance) => balance < 0),
      color: 'var(--danger-mark)',
    },
    {
      name: 'No budget yet',
      value: count((balance, row) => balance >= 0 && !row.hasAllocation),
      color: 'var(--part-rest)',
    },
    {
      name: `Less than ${money(LOW_BALANCE_MINOR)}`,
      value: count(
        (balance, row) => balance >= 0 && balance < LOW_BALANCE_MINOR && row.hasAllocation,
      ),
      color: 'var(--warning-mark)',
    },
    {
      name: 'Enough left',
      value: count((balance, row) => balance >= LOW_BALANCE_MINOR && row.hasAllocation),
      color: 'var(--good-mark)',
    },
  ];
  return (
    <Donut
      total={String(active.length)}
      caption={active.length === 1 ? 'teacher' : 'teachers'}
      parts={parts.map((part) => ({ ...part, text: String(part.value) }))}
    />
  );
}
