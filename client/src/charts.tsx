import { useState, type ReactNode } from 'react';
import { arcs, percent } from './chartMath';

/**
 * Circular charts: `Ring` for one share of a whole, `Donut` for up to five parts.
 * The numbers always stand beside them as text; colour alone never says anything.
 */

export type Tone = 'primary' | 'good' | 'warning' | 'danger';

const RADIUS = 42;
const LENGTH = 2 * Math.PI * RADIUS;

/** The colours for parts that are only names (places, people), in a fixed order. */
const PART_COLORS = [1, 2, 3, 4].map((n) => `var(--part-${n})`);
const REST_COLOR = 'var(--part-rest)';

export function Ring({
  share,
  label,
  tone = 'primary',
  size = 132,
  children,
}: {
  /** From 0 to 1. */
  share: number;
  /** The whole message in words, for screen readers and as a tooltip. */
  label: string;
  tone?: Tone;
  size?: number;
  children?: ReactNode;
}) {
  const small = size < 60;
  return (
    <span
      className={`ring ring-${tone}${small ? ' ring-small' : ''}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={label}
      title={label}
    >
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className="ring-track" cx="50" cy="50" r={RADIUS} />
        {share > 0 && (
          <circle
            className="ring-fill"
            cx="50"
            cy="50"
            r={RADIUS}
            strokeDasharray={`${share * LENGTH} ${LENGTH}`}
          />
        )}
      </svg>
      <span className="ring-center">{children ?? <b>{percent(share)}</b>}</span>
    </span>
  );
}

export interface DonutPart {
  name: string;
  value: number;
  /** The value as people read it, such as ৳250.00. */
  text: string;
  /** For parts with a meaning of their own, such as "delivered". */
  color?: string;
}

/** Pointing at a part, on the circle or in the list, shows it in the middle. */
export function Donut({
  parts,
  total,
  caption,
  restName,
}: {
  parts: DonutPart[];
  total: string;
  caption: string;
  /** The part with this name collects the small ones and is drawn in grey. */
  restName?: string;
}) {
  const [active, setActive] = useState<number>();
  const shapes = arcs(parts.map((part) => part.value));
  const drawn = shapes.filter((shape) => shape.length > 0).length;
  const gap = drawn > 1 ? 1.6 : 0;
  const color = (index: number) =>
    parts[index].color ??
    (parts[index].name === restName ? REST_COLOR : (PART_COLORS[index] ?? REST_COLOR));
  const shown = active === undefined ? undefined : parts[active];

  return (
    <div className="donut" onMouseLeave={() => setActive(undefined)}>
      <div className="donut-figure">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle className="ring-track donut-track" cx="50" cy="50" r={RADIUS} />
          {parts.map((part, index) =>
            shapes[index].length > 0 ? (
              <circle
                key={part.name}
                className={active !== undefined && active !== index ? 'donut-dim' : undefined}
                cx="50"
                cy="50"
                r={RADIUS}
                stroke={color(index)}
                strokeDasharray={`${Math.max(0.8, shapes[index].length * LENGTH - gap)} ${LENGTH}`}
                strokeDashoffset={-(shapes[index].start * LENGTH + gap / 2)}
                onMouseEnter={() => setActive(index)}
              />
            ) : null,
          )}
        </svg>
        <span className="ring-center">
          <b>{shown ? shown.text : total}</b>
          <small>{shown ? shown.name : caption}</small>
        </span>
      </div>
      <ul className="donut-legend">
        {parts.map((part, index) => (
          <li
            key={part.name}
            className={active === index ? 'active' : undefined}
            onMouseEnter={() => setActive(index)}
          >
            <i style={{ background: color(index) }} />
            <span>{part.name}</span>
            <strong>{part.text}</strong>
            <em>{percent(shapes[index].length)}</em>
          </li>
        ))}
      </ul>
    </div>
  );
}
