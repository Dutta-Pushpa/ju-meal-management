import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../../api';
import { dhakaTime, minorToTaka, money, takaToMinor } from '../../format';
import { useAction, useLoad } from '../../hooks';
import type { AppSetting } from '../../types';
import { Alert, Button, Card, Field, Input, LoadError, Loading, PageHeader } from '../../ui';

/** Admin page: when teachers may order, and how far below zero they may go. */

interface Policy {
  orderBy: string;
  cancelBy: string;
  debtAllowed: boolean;
  maxDebt: string;
}

function toPolicy(settings: AppSetting[]): Policy {
  const value = (key: string) => settings.find((setting) => setting.key === key)?.value;
  return {
    orderBy: String(value('order_placement_deadline')),
    cancelBy: String(value('order_cancellation_deadline')),
    debtAllowed: value('negative_balance_allowed') === true,
    maxDebt: minorToTaka(Number(value('max_debt_minor'))),
  };
}

/** What the two debt settings mean together. */
function describeDebt(policy: Policy): string {
  if (!policy.debtAllowed) {
    return 'Teachers can order only while they have enough balance.';
  }
  const debt = takaToMinor(policy.maxDebt) ?? 0;
  return `A teacher can place one order that costs more than their balance${
    debt ? `, down to ${money(-debt)}` : ', of any amount'
  }. After it they cannot order again until enough money has been added to clear the debt.`;
}

export function AdminSettings({ token }: { token: string }) {
  const settings = useLoad(() => api<AppSetting[]>('/staff/settings', { token }), [token]);
  const [form, setForm] = useState<Policy>();
  const action = useAction();

  useEffect(() => {
    if (settings.data) setForm(toPolicy(settings.data));
  }, [settings.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    await action.run(async () => {
      const maxDebt = takaToMinor(form.maxDebt);
      if (maxDebt === undefined) throw new Error('Enter the maximum debt in taka, up to 100,000.');
      if (form.cancelBy < form.orderBy) {
        throw new Error('The cancellation deadline cannot be earlier than the order deadline.');
      }
      await api('/staff/settings', {
        token,
        method: 'PATCH',
        body: {
          values: {
            order_placement_deadline: form.orderBy,
            order_cancellation_deadline: form.cancelBy,
            negative_balance_allowed: form.debtAllowed,
            max_debt_minor: maxDebt,
          },
        },
      });
      await settings.reload();
      return 'Settings saved. They apply to new orders from now on.';
    });
  }

  const changed = settings.data
    ?.map((setting) => setting.updatedAt)
    .filter((moment) => moment !== null)
    .sort()
    .at(-1);

  return (
    <>
      <PageHeader
        title="Policy settings"
        description="When teachers may order, and how far below zero their balance may go."
      />
      {action.error && <Alert>{action.error}</Alert>}
      {settings.error && (
        <LoadError error={settings.error} onRetry={() => void settings.reload()} />
      )}
      {action.success && (
        <Alert tone="success" onClose={() => action.setSuccess('')}>
          {action.success}
        </Alert>
      )}
      {!form ? (
        settings.loading && <Loading />
      ) : (
        <form onSubmit={(e) => void save(e)}>
          <div className="content-grid">
            <Card>
              <div className="card-heading">
                <div>
                  <h2>Deadlines</h2>
                  <p>Dhaka time, on the day of the meal.</p>
                </div>
              </div>
              <div className="form-stack">
                <Field label="Order before">
                  <Input
                    type="time"
                    required
                    value={form.orderBy}
                    onChange={(e) => setForm({ ...form, orderBy: e.target.value })}
                  />
                </Field>
                <Field label="Cancel before" hint="Not earlier than the order deadline.">
                  <Input
                    type="time"
                    required
                    value={form.cancelBy}
                    onChange={(e) => setForm({ ...form, cancelBy: e.target.value })}
                  />
                </Field>
              </div>
            </Card>
            <Card>
              <div className="card-heading">
                <div>
                  <h2>Ordering without enough balance</h2>
                  <p>What a teacher owes is taken off the next money added to their account.</p>
                </div>
              </div>
              <div className="form-stack">
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={form.debtAllowed}
                    onChange={(e) => setForm({ ...form, debtAllowed: e.target.checked })}
                  />
                  Let one order exceed the balance
                </label>
                <Field label="How far below zero it may go (৳)" hint="0 means no limit.">
                  <Input
                    inputMode="decimal"
                    required
                    disabled={!form.debtAllowed}
                    value={form.maxDebt}
                    onChange={(e) => setForm({ ...form, maxDebt: e.target.value })}
                  />
                </Field>
                <Alert tone="info">{describeDebt(form)}</Alert>
                <p className="field-hint">
                  One teacher can be allowed more on the Monthly budget page: open the menu at the
                  end of their row and choose “All entries and debt limit”.
                </p>
              </div>
            </Card>
          </div>
          <div className="form-footer">
            <span className="muted">{changed && `Last changed ${dhakaTime(changed)}`}</span>
            <Button disabled={action.busy}>{action.busy ? 'Saving…' : 'Save settings'}</Button>
          </div>
        </form>
      )}
    </>
  );
}
