import { useState } from 'react';
import { api, currentDhakaMonth, todayInDhaka } from '../api';
import { count, longDate, money } from '../format';
import { useLoad } from '../hooks';
import { Icon } from '../icons';
import { BalanceDonut } from '../BalanceDonut';
import { BudgetRing } from '../BudgetRing';
import { biggest } from '../chartMath';
import { Donut } from '../charts';
import type { DailyReport, MonthlyReportMonth, User } from '../types';
import {
  Amount,
  Button,
  Card,
  Empty,
  Field,
  Figures,
  Input,
  LoadError,
  Loading,
  PageHeader,
  Person,
  StaffName,
  TableWrap,
  Tabs,
  useSort,
} from '../ui';

/**
 * Staff see the report of a day. The monthly reports show every teacher's money
 * and are for administrators.
 */
export function ReportsPage({ token, user }: { token: string; user: User }) {
  const [tab, setTab] = useState<'daily' | 'month' | 'half-year'>('daily');
  const [month, setMonth] = useState(currentDhakaMonth());
  return (
    <>
      <PageHeader
        title="Reports"
        description={
          user.role === 'ADMIN'
            ? 'What was ordered and delivered, and what it did to the budgets.'
            : 'What was ordered and delivered on a day.'
        }
        action={
          <Button variant="secondary" onClick={() => window.print()}>
            <Icon name="print" /> Print
          </Button>
        }
      />
      {user.role === 'ADMIN' && (
        <div className="filter-line">
          <Tabs
            label="Period"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'daily', label: 'One day' },
              { value: 'month', label: 'One month' },
              { value: 'half-year', label: 'Six months' },
            ]}
          />
        </div>
      )}
      {tab === 'daily' ? (
        <Daily token={token} />
      ) : (
        <Monthly
          token={token}
          month={month}
          single={tab === 'month'}
          onMonth={(next) => {
            setMonth(next);
            setTab('month');
          }}
        />
      )}
    </>
  );
}

function Daily({ token }: { token: string }) {
  const [date, setDate] = useState(todayInDhaka());
  const { data, error, loading, reload } = useLoad(
    async () =>
      date ? api<DailyReport>(`/staff/reports/daily?date=${date}`, { token }) : undefined,
    [token, date],
  );
  const counts = data?.statusSummary;

  return (
    <>
      <div className="filter-line">
        <Field label="Day">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {!date && <Empty title="Choose a day" />}
      {!data || !counts ? (
        loading && <Loading />
      ) : (
        <>
          <Card>
            <div className="card-heading">
              <div>
                <h2>{longDate(data.date)}</h2>
                <p>
                  {data.onDuty.staff ? (
                    <>
                      Delivered by <StaffName staff={data.onDuty.staff} />
                    </>
                  ) : (
                    'Nobody was assigned to deliver'
                  )}
                </p>
              </div>
            </div>
            <Figures
              items={[
                {
                  label: 'Orders',
                  value: String(counts.total - counts.cancelled),
                  detail: counts.cancelled ? `and ${counts.cancelled} cancelled` : 'none cancelled',
                },
                {
                  label: 'Total cost',
                  value: money(data.dailyTotal.amountMinor),
                  detail: 'without cancelled orders',
                },
                {
                  label: 'Cost of delivered orders',
                  value: money(counts.spendingOnDelivered.amountMinor),
                },
              ]}
            />
          </Card>
          {counts.total - counts.cancelled > 0 && (
            <div className="content-grid">
              <Card>
                <div className="card-heading">
                  <h2>Deliveries</h2>
                </div>
                <Donut
                  total={`${counts.delivered} of ${counts.total - counts.cancelled}`}
                  caption="delivered"
                  parts={[
                    {
                      name: 'To collect',
                      value: counts.pending,
                      text: String(counts.pending),
                      color: 'var(--warning-mark)',
                    },
                    {
                      name: 'To deliver',
                      value: counts.processing,
                      text: String(counts.processing),
                      color: 'var(--info-mark)',
                    },
                    {
                      name: 'Delivered',
                      value: counts.delivered,
                      text: String(counts.delivered),
                      color: 'var(--good-mark)',
                    },
                  ]}
                />
              </Card>
              <Card>
                <div className="card-heading">
                  <h2>Cost by location</h2>
                </div>
                <Donut
                  total={money(data.dailyTotal.amountMinor)}
                  caption="in total"
                  restName={OTHER_PLACES}
                  parts={biggest(
                    data.locations.map((row) => ({
                      name: row.location.name,
                      value: row.total.amountMinor,
                    })),
                    4,
                    OTHER_PLACES,
                  ).map((part) => ({ ...part, text: money(part.value) }))}
                />
              </Card>
            </div>
          )}
          <Card>
            <div className="card-heading">
              <h2>Food locations</h2>
            </div>
            {data.locations.length === 0 ? (
              <Empty icon="calendar" title="No orders on this day" />
            ) : (
              <TableWrap>
                <thead>
                  <tr>
                    <th>Food location</th>
                    <th className="align-right">Orders</th>
                    <th className="align-right">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {data.locations.map((row) => (
                    <tr key={row.location.id}>
                      <td>
                        <strong>{row.location.name}</strong>
                      </td>
                      <td className="align-right">{row.orderCount}</td>
                      <td className="align-right">{money(row.total.amountMinor)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th>Total</th>
                    <th className="align-right">
                      {/* Not the sum: an order from two locations is one order. */}
                      {data.statusSummary.total - data.statusSummary.cancelled}
                    </th>
                    <th className="align-right">{money(data.dailyTotal.amountMinor)}</th>
                  </tr>
                </tfoot>
              </TableWrap>
            )}
          </Card>
        </>
      )}
    </>
  );
}

/** Everything put into the budgets of a month: allocations, cash and corrections. */
function added(row: Pick<MonthlyReportMonth['totals'], 'allocated' | 'cashAdded' | 'adjusted'>) {
  const amountMinor =
    row.allocated.amountMinor + row.cashAdded.amountMinor + row.adjusted.amountMinor;
  return { amountMinor, amountFormatted: money(amountMinor) };
}

const OTHER_PLACES = 'Other locations';
const FIGURES = ['carryForward', 'added', 'netSpent', 'remaining'] as const;
const FIGURE_NAMES = {
  carryForward: 'From month before',
  added: 'Added',
  netSpent: 'Spent',
  remaining: 'Left',
};

function Monthly({
  token,
  month,
  single,
  onMonth,
}: {
  token: string;
  month: string;
  single: boolean;
  onMonth: (month: string) => void;
}) {
  const [chosen, setChosen] = useState(month);
  const { data, error, loading, reload } = useLoad(async () => {
    const [year, monthNumber] = chosen.split('-').map(Number);
    return year && monthNumber
      ? api<{ months: MonthlyReportMonth[] }>(
          `/staff/reports/monthly?year=${year}&month=${monthNumber}`,
          { token },
        )
      : undefined;
  }, [token, chosen]);
  const last = data?.months.at(-1);
  const isCurrent = chosen === currentDhakaMonth();
  const figure = (row: MonthlyReportMonth['totals'], key: (typeof FIGURES)[number]) => (
    <Amount value={key === 'added' ? added(row) : row[key]} />
  );
  // Teachers with nothing at all in the month only make the list longer.
  const teachers = last?.teachers.filter(
    (teacher) =>
      teacher.orders.total > 0 ||
      [teacher.carryForward, added(teacher), teacher.remaining].some((m) => m.amountMinor !== 0),
  );

  const { sorted, heading } = useSort(
    teachers ?? [],
    {
      name: (row) => row.teacher.fullName,
      orders: (row) => row.orders.total - row.orders.cancelled,
      spent: (row) => row.netSpent.amountMinor,
      left: (row) => row.remaining.amountMinor,
    },
    { by: 'name' },
  );

  return (
    <>
      <div className="filter-line">
        <Field label={single ? 'Month' : 'Six months ending in'}>
          <Input
            type="month"
            max={currentDhakaMonth()}
            value={chosen}
            onChange={(e) => setChosen(e.target.value)}
          />
        </Field>
      </div>
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {!chosen && <Empty title="Choose a month" />}
      {!data || !last || !teachers ? (
        loading && <Loading />
      ) : single ? (
        <>
          <div className="content-grid grid-wide-left">
            <Card>
              <div className="card-heading">
                <h2>{last.label}</h2>
              </div>
              <div className="summary">
                <BudgetRing
                  size={148}
                  fundsMinor={last.totals.remaining.amountMinor + last.totals.netSpent.amountMinor}
                  spentMinor={last.totals.netSpent.amountMinor}
                />
                <Figures
                  items={[
                    {
                      label: 'Spent on meals',
                      value: money(last.totals.netSpent.amountMinor),
                      detail: count(last.totals.orders - last.totals.cancelled, 'order'),
                    },
                    {
                      label: 'Added',
                      value: money(added(last.totals).amountMinor),
                      detail: 'Allocations, cash and corrections',
                    },
                    {
                      label: 'From the month before',
                      value: money(last.totals.carryForward.amountMinor),
                    },
                    {
                      label: isCurrent ? 'Left now' : 'Left at the end',
                      value: money(last.totals.remaining.amountMinor),
                      tone: last.totals.remaining.amountMinor < 0 ? 'danger' : undefined,
                    },
                  ]}
                />
              </div>
            </Card>
            <Card>
              <div className="card-heading">
                <h2>{isCurrent ? 'How teachers stand' : 'How teachers ended the month'}</h2>
              </div>
              <BalanceDonut rows={teachers} />
            </Card>
          </div>
          <Card>
            <div className="card-heading">
              <h2>{count(teachers.length, 'teacher')}</h2>
            </div>
            {teachers.length === 0 ? (
              <Empty icon="calendar" title="Nothing happened in this month" />
            ) : (
              <TableWrap stack="wide">
                <thead>
                  <tr>
                    {heading('name', 'Teacher')}
                    {heading('orders', 'Orders', true)}
                    <th className="align-right">Delivered</th>
                    <th className="align-right">Cancelled</th>
                    <th className="align-right">{FIGURE_NAMES.carryForward}</th>
                    <th className="align-right">{FIGURE_NAMES.added}</th>
                    {heading('spent', FIGURE_NAMES.netSpent, true)}
                    {heading('left', FIGURE_NAMES.remaining, true)}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((row) => (
                    <tr
                      key={row.teacher.id}
                      className={row.teacher.isActive ? undefined : 'row-off'}
                    >
                      <td>
                        <Person
                          name={row.teacher.fullName}
                          note={!row.teacher.isActive && '(inactive)'}
                        />
                      </td>
                      <td className="align-right" data-label="Orders">
                        {row.orders.total - row.orders.cancelled}
                      </td>
                      <td className="align-right" data-label="Delivered">
                        {row.orders.delivered}
                      </td>
                      <td className="align-right" data-label="Cancelled">
                        {row.orders.cancelled}
                      </td>
                      <td className="align-right" data-label={FIGURE_NAMES.carryForward}>
                        <Amount value={row.carryForward} />
                      </td>
                      <td className="align-right" data-label={FIGURE_NAMES.added}>
                        <Amount value={added(row)} />
                      </td>
                      <td className="align-right" data-label={FIGURE_NAMES.netSpent}>
                        <div className="with-ring">
                          <Amount value={row.netSpent} />
                          <BudgetRing
                            fundsMinor={row.remaining.amountMinor + row.netSpent.amountMinor}
                            spentMinor={row.netSpent.amountMinor}
                          />
                        </div>
                      </td>
                      <td className="align-right cell-strong" data-label={FIGURE_NAMES.remaining}>
                        <Amount value={row.remaining} />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th>Total</th>
                    <th className="align-right">{last.totals.orders - last.totals.cancelled}</th>
                    <th className="align-right">
                      {teachers.reduce((sum, teacher) => sum + teacher.orders.delivered, 0)}
                    </th>
                    <th className="align-right">{last.totals.cancelled}</th>
                    <th className="align-right">{figure(last.totals, 'carryForward')}</th>
                    <th className="align-right">{figure(last.totals, 'added')}</th>
                    <th className="align-right">{figure(last.totals, 'netSpent')}</th>
                    <th className="align-right">{figure(last.totals, 'remaining')}</th>
                  </tr>
                </tfoot>
              </TableWrap>
            )}
          </Card>
        </>
      ) : (
        <Card>
          <div className="card-heading">
            <div>
              <h2>
                {data.months[0].label} – {last.label}
              </h2>
              <p>All teachers together. What is left at the end of a month starts the next one.</p>
            </div>
          </div>
          <TableWrap stack="wide">
            <thead>
              <tr>
                <th>Month</th>
                <th className="align-right">Orders</th>
                {FIGURES.map((key) => (
                  <th key={key} className="align-right">
                    {FIGURE_NAMES[key]}
                  </th>
                ))}
                <th className="align-right">Used</th>
                <th>
                  <span className="sr-only">Details</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {[...data.months].reverse().map((row) => (
                <tr key={row.label}>
                  <td>
                    <strong>{row.label}</strong>
                  </td>
                  <td className="align-right" data-label="Orders">
                    {row.totals.orders - row.totals.cancelled}
                  </td>
                  {FIGURES.map((key) => (
                    <td key={key} className="align-right" data-label={FIGURE_NAMES[key]}>
                      {figure(row.totals, key)}
                    </td>
                  ))}
                  <td className="align-right" data-label="Used">
                    <BudgetRing
                      fundsMinor={
                        row.totals.remaining.amountMinor + row.totals.netSpent.amountMinor
                      }
                      spentMinor={row.totals.netSpent.amountMinor}
                    />
                  </td>
                  <td className="align-right">
                    <Button
                      variant="ghost"
                      onClick={() => {
                        const value = `${row.year}-${String(row.month).padStart(2, '0')}`;
                        setChosen(value);
                        onMonth(value);
                      }}
                    >
                      Teachers <Icon name="arrowRight" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </Card>
      )}
    </>
  );
}
