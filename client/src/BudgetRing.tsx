import { percent, shareOf } from './chartMath';
import { Ring, type Tone } from './charts';
import { money } from './format';

/** How much of a budget is used. Red below zero, amber once four fifths are gone. */
export function BudgetRing({
  fundsMinor,
  spentMinor,
  size = 44,
}: {
  /** Everything there was to spend: carried over, allocated, cash and corrections. */
  fundsMinor: number;
  spentMinor: number;
  size?: number;
}) {
  const share = shareOf(spentMinor, fundsMinor);
  const over = spentMinor > fundsMinor;
  const tone: Tone = over ? 'danger' : share >= 0.8 ? 'warning' : 'primary';
  const label = `${over ? 'Overspent' : `${percent(share)} used`}: ${money(spentMinor)} of ${money(fundsMinor)}`;
  return (
    <Ring share={share} tone={tone} size={size} label={label}>
      <b>{over ? 'Over' : percent(share)}</b>
      {size >= 100 && <small>{over ? 'budget' : 'used'}</small>}
    </Ring>
  );
}
