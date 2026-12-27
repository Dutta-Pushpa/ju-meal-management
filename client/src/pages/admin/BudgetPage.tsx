import { useCallback, useState, type FormEvent } from 'react';
import { api, apiAll, ApiError, apiWithMeta, queryString } from '../../api';
import { count, dhakaTime, minorToTaka, money, takaToMinor } from '../../format';
import { useAction, useLoad } from '../../hooks';
import { Icon } from '../../icons';
import { BudgetRing } from '../../BudgetRing';
import { BalanceDonut } from '../../BalanceDonut';
import type {
  BudgetRequest,
  LedgerEntry,
  MonthlyBudgetMeta,
  MonthlyBudgetRow,
  User,
} from '../../types';
import {
  Alert,
  Amount,
  Button,
  Card,
  Empty,
  Field,
  Figures,
  Input,
  LoadError,
  Loading,
  Modal,
  Nothing,
  PageHeader,
  Person,
  RowMenu,
  SearchInput,
  TableWrap,
  Tabs,
  useSort,
} from '../../ui';

/**
 * The current month's budget: what every teacher started with, was given, spent
 * and has left. Administrators work on it; staff can only read it.
 *
 * What is left over, or owed, moves into the next month by itself: the server
 * adds up the ledger, so there is nothing to close at the end of a month.
 */

type Kind = 'allocate' | 'cash' | 'reduce';
type Dialog = { kind: Kind | 'details'; row: MonthlyBudgetRow };
type Filter = 'all' | 'unallocated' | 'debt';

const GRID = '/staff/budgets/monthly';

export function AdminBudget({ token, user }: { token: string; user: User }) {
  const canEdit = user.role === 'ADMIN';
  const { data, error, loading, reload } = useLoad(
    () => apiWithMeta<MonthlyBudgetRow[], MonthlyBudgetMeta>(GRID, { token }),
    [token],
  );
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [dialog, setDialog] = useState<Dialog>();
  const [success, setSuccess] = useState('');
  const close = useCallback(() => setDialog(undefined), []);

  async function saved(message: string) {
    setDialog(undefined);
    setSuccess(message);
    await reload();
  }

  const rows = data?.data ?? [];
  const shown = rows.filter(
    (row) =>
      (filter === 'all' ||
        (filter === 'debt'
          ? row.remaining.amountMinor < 0
          : row.teacher.isActive && !row.hasAllocation)) &&
      `${row.teacher.fullName} ${row.teacher.email}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const { sorted, heading } = useSort(
    shown,
    {
      name: (row) => row.teacher.fullName,
      spent: (row) => row.netSpent.amountMinor,
      balance: (row) => row.remaining.amountMinor,
    },
    { by: 'name' },
  );

  if (!data) {
    return (
      <>
        <PageHeader title="Monthly budget" />
        {error && <LoadError error={error} onRetry={() => void reload()} />}
        {loading && <Loading />}
      </>
    );
  }

  const { meta } = data;
  const { totals, month } = meta;
  const hasCorrections = rows.some((row) => row.adjusted.amountMinor !== 0);
  const added =
    totals.allocated.amountMinor + totals.cashAdded.amountMinor + totals.adjusted.amountMinor;

  return (
    <>
      <PageHeader
        title={`Budget for ${month.label}`}
        description={
          canEdit
            ? 'Teachers pay in advance. Money left at the end of a month is credited to the next one, and overspending is taken off it, automatically.'
            : 'What every teacher was given, has spent and has left this month. Only an administrator can change it.'
        }
        action={
          <Button variant="secondary" onClick={() => void reload()}>
            <Icon name="refresh" /> Refresh
          </Button>
        }
      />
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {success && (
        <Alert tone="success" onClose={() => setSuccess('')}>
          {success}
        </Alert>
      )}
      <div className="content-grid grid-wide-left">
        <Card>
          <div className="card-heading">
            <h2>Department total</h2>
          </div>
          <div className="summary">
            <BudgetRing
              size={148}
              fundsMinor={totals.carryForward.amountMinor + added}
              spentMinor={totals.netSpent.amountMinor}
            />
            <Figures
              items={[
                {
                  label: 'Balance now',
                  value: money(totals.remaining.amountMinor),
                  detail: meta.inDebt
                    ? `${count(meta.inDebt, 'teacher')} below zero`
                    : 'Nobody is below zero',
                  tone: totals.remaining.amountMinor < 0 ? 'danger' : undefined,
                },
                {
                  label: 'Spent on meals',
                  value: money(totals.netSpent.amountMinor),
                  detail: count(
                    rows.reduce((sum, row) => sum + row.orderCount, 0),
                    'order',
                  ),
                },
                {
                  label: 'Added this month',
                  value: money(added),
                  detail: (
                    <>
                      <span>{money(totals.allocated.amountMinor)} allocated</span>
                      <span>{money(totals.cashAdded.amountMinor)} cash</span>
                      {totals.adjusted.amountMinor !== 0 && (
                        <span>{money(totals.adjusted.amountMinor)} corrections</span>
                      )}
                    </>
                  ),
                },
                {
                  label: 'From last month',
                  value: money(totals.carryForward.amountMinor),
                  detail: 'Left over, less what was owed',
                },
              ]}
            />
          </div>
        </Card>
        <Card>
          <div className="card-heading">
            <h2>How teachers stand</h2>
          </div>
          <BalanceDonut rows={rows} />
        </Card>
      </div>
      {canEdit && meta.withoutAllocation > 0 && (
        <AllocateRemaining token={token} meta={meta} onSaved={saved} />
      )}
      {canEdit && <PendingRequests token={token} onSaved={saved} />}
      <Card>
        <div className="toolbar">
          <div>
            <h2>Teachers</h2>
            <p>Balance = from last month + added − spent</p>
          </div>
          <div className="button-row">
            <Tabs
              label="Show"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'All', count: rows.length },
                { value: 'unallocated', label: 'No budget yet', count: meta.withoutAllocation },
                { value: 'debt', label: 'Below zero', count: meta.inDebt },
              ]}
            />
            <SearchInput
              label="Search teachers"
              placeholder="Search teacher"
              value={search}
              onChange={setSearch}
            />
          </div>
        </div>
        {shown.length === 0 ? (
          <Empty title="No teachers to show" />
        ) : (
          <TableWrap stack="wide">
            <thead>
              <tr>
                {heading('name', 'Teacher')}
                <th className="align-right">From last month</th>
                <th className="align-right">Allocated</th>
                <th className="align-right">Cash added</th>
                {hasCorrections && <th className="align-right">Corrections</th>}
                {heading('spent', 'Spent', true)}
                {heading('balance', 'Balance', true)}
                {canEdit && (
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {sorted.map((row) => (
                <tr
                  key={row.teacher.id}
                  className={
                    !row.teacher.isActive ? 'row-off' : row.hasAllocation ? undefined : 'row-open'
                  }
                >
                  <td>
                    <Person
                      name={row.teacher.fullName}
                      note={!row.teacher.isActive && '(inactive)'}
                      detail={
                        row.debtAllowance.amountMinor > 0 &&
                        `May owe ${money(row.debtAllowance.amountMinor)}`
                      }
                    />
                  </td>
                  <td className="align-right" data-label="From last month">
                    <Amount value={row.carryForward} />
                  </td>
                  <td className="align-right" data-label="Allocated">
                    {row.hasAllocation ? (
                      <Amount value={row.allocated} />
                    ) : (
                      <span className="muted">Not yet</span>
                    )}
                  </td>
                  <td className="align-right" data-label="Cash added">
                    {row.cashAdded.amountMinor ? <Amount value={row.cashAdded} /> : <Nothing />}
                  </td>
                  {hasCorrections && (
                    <td className="align-right" data-label="Corrections">
                      {row.adjusted.amountMinor ? <Amount value={row.adjusted} /> : <Nothing />}
                    </td>
                  )}
                  <td className="align-right" data-label="Spent">
                    <div className="with-ring">
                      <span>
                        <Amount value={row.netSpent} />
                        <small className="table-subtitle">{count(row.orderCount, 'order')}</small>
                      </span>
                      <BudgetRing
                        fundsMinor={row.remaining.amountMinor + row.netSpent.amountMinor}
                        spentMinor={row.netSpent.amountMinor}
                      />
                    </div>
                  </td>
                  <td className="align-right cell-strong" data-label="Balance">
                    <Amount value={row.remaining} />
                  </td>
                  {canEdit && (
                    <td>
                      <div className="button-row table-actions">
                        {row.teacher.isActive && (
                          <Button
                            variant={row.hasAllocation ? 'secondary' : 'primary'}
                            onClick={() =>
                              setDialog({ kind: row.hasAllocation ? 'cash' : 'allocate', row })
                            }
                          >
                            {row.hasAllocation ? 'Add cash' : 'Allocate'}
                          </Button>
                        )}
                        <RowMenu
                          label={`More for ${row.teacher.fullName}`}
                          items={[
                            ...(row.teacher.isActive && !row.hasAllocation
                              ? [
                                  {
                                    label: 'Add cash',
                                    onSelect: () => setDialog({ kind: 'cash' as const, row }),
                                  },
                                ]
                              : []),
                            {
                              label: 'All entries and debt limit',
                              onSelect: () => setDialog({ kind: 'details', row }),
                            },
                            {
                              label: 'Take money off',
                              danger: true,
                              onSelect: () => setDialog({ kind: 'reduce', row }),
                            },
                          ]}
                        />
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>
      {dialog && dialog.kind !== 'details' && (
        <MoneyDialog
          key={dialog.kind}
          token={token}
          kind={dialog.kind}
          row={dialog.row}
          monthLabel={month.label}
          onClose={close}
          onSaved={saved}
        />
      )}
      {dialog?.kind === 'details' && (
        <DetailsDialog
          token={token}
          row={dialog.row}
          month={month}
          onReduce={() => setDialog({ kind: 'reduce', row: dialog.row })}
          onClose={close}
          onSaved={saved}
        />
      )}
    </>
  );
}

const WORDING: Record<Kind, { title: string; button: string; path: string; reason: string }> = {
  allocate: {
    title: 'Allocate the month’s budget',
    button: 'Allocate',
    path: '/staff/budgets/allocations',
    reason: 'Monthly allocation',
  },
  cash: {
    title: 'Add cash',
    button: 'Add cash',
    path: '/staff/budgets/cash',
    reason: 'Cash received',
  },
  reduce: {
    title: 'Take money off',
    button: 'Reduce balance',
    path: '/staff/budgets/adjustments',
    reason: '',
  },
};

/** Put money in, or take it off, with the balance that results shown first. */
function MoneyDialog({
  token,
  kind,
  row,
  monthLabel,
  onClose,
  onSaved,
}: {
  token: string;
  kind: Kind;
  row: MonthlyBudgetRow;
  monthLabel: string;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const wording = WORDING[kind];
  const [taka, setTaka] = useState('');
  const [reason, setReason] = useState(wording.reason);
  /** Set once the server has asked whether going below zero is meant. */
  const [allowNegative, setAllowNegative] = useState(false);
  const action = useAction();
  const amount = takaToMinor(taka);
  const signed = kind === 'reduce' ? -(amount ?? 0) : (amount ?? 0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    let message = '';
    const done = await action.run(async () => {
      if (!amount) throw new Error('Enter an amount in taka, up to 100,000.');
      try {
        await api(wording.path, {
          token,
          method: 'POST',
          body: {
            teacherId: row.teacher.id,
            amountMinor: signed,
            reason: reason.trim(),
            ...(allowNegative ? { allowNegative } : {}),
          },
        });
      } catch (error) {
        if (error instanceof ApiError && error.code === 'BALANCE_WOULD_BE_NEGATIVE') {
          setAllowNegative(true);
        }
        throw error;
      }
      message = `${row.teacher.fullName}: ${money(amount)} ${kind === 'reduce' ? 'taken off' : 'added'}.`;
      return message;
    });
    if (done) await onSaved(message);
  }

  return (
    <Modal title={wording.title} onClose={onClose}>
      <p>
        {row.teacher.fullName} · {monthLabel}
      </p>
      <form className="form-stack" onSubmit={(e) => void submit(e)}>
        <Field label="Amount (৳)">
          <Input
            autoFocus
            required
            inputMode="decimal"
            placeholder="e.g. 2000"
            value={taka}
            onChange={(e) => {
              setTaka(e.target.value);
              setAllowNegative(false);
            }}
          />
        </Field>
        <Field label={kind === 'reduce' ? 'Reason (the teacher sees it)' : 'Note'}>
          <Input
            required
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <dl className="sum-list">
          {kind === 'allocate' && row.carryForward.amountMinor < 0 && (
            <>
              <dt>Owed from last month, taken off automatically</dt>
              <dd>
                <Amount value={row.carryForward} />
              </dd>
            </>
          )}
          <dt>Balance now</dt>
          <dd>
            <Amount value={row.remaining} />
          </dd>
          <dt>Balance after this</dt>
          <dd>
            <strong>
              <Amount
                value={{ amountMinor: row.remaining.amountMinor + signed, amountFormatted: '' }}
              />
            </strong>
          </dd>
        </dl>
        {action.error && <Alert>{action.error}</Alert>}
        <div className="modal-actions">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={allowNegative ? 'danger' : 'primary'} disabled={action.busy}>
            {action.busy
              ? 'Saving…'
              : allowNegative
                ? 'Yes, let the balance go below zero'
                : wording.button}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Give everyone who has nothing yet the same amount. */
function AllocateRemaining({
  token,
  meta,
  onSaved,
}: {
  token: string;
  meta: MonthlyBudgetMeta;
  onSaved: (message: string) => Promise<void>;
}) {
  const [taka, setTaka] = useState('');
  const [confirming, setConfirming] = useState(false);
  const action = useAction();
  const amount = takaToMinor(taka);

  async function allocate() {
    let message = '';
    const done = await action.run(async () => {
      const { allocatedCount } = await api<{ allocatedCount: number }>(
        '/staff/budgets/allocations/remaining',
        { token, method: 'POST', body: { amountMinor: amount } },
      );
      message = `${money(amount!)} allocated to ${count(allocatedCount, 'teacher')}.`;
      return message;
    });
    setConfirming(false);
    if (done) await onSaved(message);
  }

  return (
    <Card className="card-due">
      <div>
        <h2>
          No budget for {meta.month.label} yet: {count(meta.withoutAllocation, 'teacher')}
        </h2>
        <p>Give them all the same amount here, or allocate one by one below.</p>
        {action.error && <Alert>{action.error}</Alert>}
      </div>
      <form
        className="button-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (amount) setConfirming(true);
          else action.setError('Enter an amount in taka, up to 100,000.');
        }}
      >
        <Input
          aria-label="Amount per teacher in taka"
          inputMode="decimal"
          placeholder="৳ per teacher"
          value={taka}
          onChange={(e) => setTaka(e.target.value)}
        />
        <Button>Allocate to all</Button>
      </form>
      {confirming && (
        <Modal title="Allocate to everyone remaining?" onClose={() => setConfirming(false)}>
          <p>
            {money(amount!)} each for {count(meta.withoutAllocation, 'teacher')},{' '}
            {money(amount! * meta.withoutAllocation)} in total. Debt from last month is taken off
            automatically.
          </p>
          <div className="modal-actions">
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button disabled={action.busy} onClick={() => void allocate()}>
              {action.busy ? 'Saving…' : 'Allocate'}
            </Button>
          </div>
        </Modal>
      )}
    </Card>
  );
}

function PendingRequests({
  token,
  onSaved,
}: {
  token: string;
  onSaved: (message: string) => Promise<void>;
}) {
  const requests = useLoad(
    () => apiAll<BudgetRequest>('/staff/budget-requests?status=pending', 'perPage', { token }),
    [token],
  );
  const action = useAction();

  async function decide(request: BudgetRequest, decision: 'approved' | 'rejected') {
    const message = `Request from ${request.teacher.fullName} ${decision}.`;
    const done = await action.run(async () => {
      await api(`/staff/budget-requests/${request.id}/decision`, {
        token,
        method: 'POST',
        body: { decision },
      });
      return message;
    });
    await requests.reload();
    if (done) await onSaved(message);
  }

  if (requests.error)
    return <LoadError error={requests.error} onRetry={() => void requests.reload()} />;
  if (requests.loading) return <Loading />;
  if (!requests.data?.length) return null;
  return (
    <Card className="card-requests">
      <div className="card-heading">
        <div>
          <h2>Requests from teachers</h2>
          <p>{count(requests.data.length, 'request')} waiting for your decision</p>
        </div>
      </div>
      {action.error && <Alert>{action.error}</Alert>}
      <TableWrap stack="wide">
        <tbody>
          {requests.data.map((request) => (
            <tr key={request.id} className="row-open">
              <td>
                <Person name={request.teacher.fullName} detail={dhakaTime(request.createdAt)} />
              </td>
              <td className="cell-strong">
                {request.requestType === 'budget_increase'
                  ? `Add ${money(request.amount.amountMinor)} this month`
                  : `Allow ${money(request.amount.amountMinor)} more debt`}
              </td>
              <td className="cell-text">{request.reason}</td>
              <td>
                <div className="button-row table-actions">
                  <Button disabled={action.busy} onClick={() => void decide(request, 'approved')}>
                    <Icon name="check" /> Approve
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={action.busy}
                    onClick={() => void decide(request, 'rejected')}
                  >
                    Reject
                  </Button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </Card>
  );
}

export const ENTRY_NAMES: Record<string, string> = {
  allocation: 'Allocation',
  topup: 'Cash added',
  adjustment: 'Correction',
  debit: 'Meal',
  refund: 'Refund',
};

/** Everything booked for one teacher this month, and their personal debt limit. */
function DetailsDialog({
  token,
  row,
  month,
  onReduce,
  onClose,
  onSaved,
}: {
  token: string;
  row: MonthlyBudgetRow;
  month: MonthlyBudgetMeta['month'];
  onReduce: () => void;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const teacher = row.teacher;
  const ledger = useLoad(
    () =>
      apiAll<LedgerEntry>(
        `/staff/budgets/ledger${queryString({ teacherId: teacher.id, year: month.year, month: month.month })}`,
        'perPage',
        { token },
      ),
    [token, teacher.id, month.year, month.month],
  );
  const [allowance, setAllowance] = useState(minorToTaka(row.debtAllowance.amountMinor));
  const action = useAction();

  async function saveAllowance(e: FormEvent) {
    e.preventDefault();
    const amountMinor = takaToMinor(allowance);
    const message = `${teacher.fullName} may now owe up to ${money(amountMinor ?? 0)} by personal agreement.`;
    const done = await action.run(async () => {
      if (amountMinor === undefined) throw new Error('Enter an amount in taka, 0 for none.');
      await api('/staff/budgets/debt-allowance', {
        token,
        method: 'PUT',
        body: { teacherId: teacher.id, amountMinor },
      });
      return message;
    });
    if (done) await onSaved(message);
  }

  return (
    <Modal wide title={teacher.fullName} onClose={onClose}>
      <p>
        {month.label} · balance <Amount value={row.remaining} />
      </p>
      {ledger.error && <LoadError error={ledger.error} onRetry={() => void ledger.reload()} />}
      {ledger.data?.length === 0 && <Empty title={`Nothing booked in ${month.label} yet`} />}
      {!ledger.data && ledger.loading && <Loading />}
      {ledger.data && ledger.data.length > 0 && (
        <TableWrap>
          <tbody>
            {ledger.data.map((entry) => (
              <tr key={entry.id}>
                <td>{dhakaTime(entry.createdAt)}</td>
                <td>
                  <strong>{ENTRY_NAMES[entry.entryType] ?? entry.entryType}</strong>
                </td>
                <td className="cell-text">{entry.reason ?? `Order #${entry.orderId}`}</td>
                <td
                  className={`align-right${entry.amount.amountMinor > 0 ? ' amount-positive' : ''}`}
                >
                  {entry.amount.amountMinor > 0 && '+'}
                  {money(entry.amount.amountMinor)}
                </td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
      {action.error && <Alert>{action.error}</Alert>}
      <form className="details-footer" onSubmit={(e) => void saveAllowance(e)}>
        <Field
          label="Personal debt limit (৳)"
          hint="On top of the policy settings, for this teacher only. 0 for none."
        >
          <Input
            inputMode="decimal"
            value={allowance}
            onChange={(e) => setAllowance(e.target.value)}
          />
        </Field>
        <Button variant="secondary" disabled={action.busy}>
          Save limit
        </Button>
        <Button type="button" variant="danger" onClick={onReduce}>
          Take money off
        </Button>
      </form>
    </Modal>
  );
}
