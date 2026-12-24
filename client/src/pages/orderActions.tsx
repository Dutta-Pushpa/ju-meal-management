import { useState, type FormEvent } from 'react';
import { api, todayInDhaka } from '../api';
import { minorToTaka, money, takaToMinor } from '../format';
import { useAction } from '../hooks';
import { Icon } from '../icons';
import type { OrderStatus, StaffOrder } from '../types';
import { Alert, Button, Field, Input, Modal } from '../ui';

/** What staff do with an order, the same on every page that lists orders. */

/** Marks the rows that still need work, together with their status label. */
export function rowClass(status: OrderStatus): string | undefined {
  if (status === 'CONFIRMED') return 'row-open';
  if (status === 'COLLECTED') return 'row-carry';
  return status === 'CANCELLED' ? 'row-off' : undefined;
}

type Kind = 'deliver' | 'cost' | 'cancel';

/**
 * Buttons for the next step of an order, the dialogs behind them, and the
 * outcome. `reload` refreshes the page's own list after a change.
 */
export function useOrderActions(token: string, reload: () => Promise<void>) {
  const [open, setOpen] = useState<{ kind: Kind; order: StaffOrder }>();
  const action = useAction();

  async function change(work: () => Promise<string>) {
    const done = await action.run(async () => {
      const message = await work();
      await reload();
      return message;
    });
    if (done) setOpen(undefined);
  }

  const setStatus = (order: StaffOrder, body: object, message: string) =>
    change(async () => {
      await api(`/staff/orders/${order.id}/status`, { token, method: 'PATCH', body });
      return message;
    });

  function start(kind: Kind, order: StaffOrder) {
    action.setError('');
    action.setSuccess('');
    setOpen({ kind, order });
  }

  function buttons(order: StaffOrder) {
    // The meal of a later day cannot have been collected yet.
    const early = order.orderDate > todayInDhaka();
    switch (order.status) {
      case 'CONFIRMED':
        return (
          <>
            {!early && (
              <Button
                variant="secondary"
                disabled={action.busy}
                onClick={() =>
                  void setStatus(
                    order,
                    { status: 'COLLECTED' },
                    `Collected the meal for ${order.teacher.fullName}.`,
                  )
                }
              >
                <Icon name="bag" /> Mark collected
              </Button>
            )}
            <Button variant="ghost" disabled={action.busy} onClick={() => start('cancel', order)}>
              Cancel
            </Button>
          </>
        );
      case 'COLLECTED':
        return (
          <Button disabled={action.busy} onClick={() => start('deliver', order)}>
            <Icon name="check" /> Mark delivered
          </Button>
        );
      case 'DELIVERED':
        return (
          <Button variant="secondary" disabled={action.busy} onClick={() => start('cost', order)}>
            Adjust cost
          </Button>
        );
      default:
        return null;
    }
  }

  const close = () => setOpen(undefined);
  const dialog = open && (
    <Modal title={TITLES[open.kind]} onClose={close}>
      <p>
        Order #{open.order.id} · {open.order.teacher.fullName} · {open.order.foodLocation.name}
      </p>
      {open.kind === 'cancel' ? (
        <CancelForm
          busy={action.busy}
          error={action.error}
          onClose={close}
          onSave={(note) =>
            setStatus(
              open.order,
              { status: 'CANCELLED', note },
              `Order cancelled; ${money(open.order.total.amountMinor)} went back to ${open.order.teacher.fullName}.`,
            )
          }
        />
      ) : (
        <CostForm
          key={open.order.id}
          order={open.order}
          delivering={open.kind === 'deliver'}
          busy={action.busy}
          error={action.error}
          onClose={close}
          onSave={(actualCostMinor, text) =>
            open.kind === 'deliver'
              ? setStatus(
                  open.order,
                  {
                    status: 'DELIVERED',
                    actualCostMinor,
                    ...(text ? { alternativeItemName: text } : {}),
                  },
                  `Delivered to ${open.order.teacher.fullName} for ${money(actualCostMinor)}.`,
                )
              : change(async () => {
                  await api(`/staff/orders/${open.order.id}/cost`, {
                    token,
                    method: 'PATCH',
                    body: { actualCostMinor, reason: text },
                  });
                  return `The order now costs ${money(actualCostMinor)}; the balance of ${open.order.teacher.fullName} was corrected.`;
                })
          }
        />
      )}
    </Modal>
  );

  const messages = (
    <>
      {action.error && !open && <Alert onClose={() => action.setError('')}>{action.error}</Alert>}
      {action.success && (
        <Alert tone="success" onClose={() => action.setSuccess('')}>
          {action.success}
        </Alert>
      )}
    </>
  );

  return { busy: action.busy, buttons, dialog, messages, change };
}

const TITLES: Record<Kind, string> = {
  deliver: 'Mark as delivered',
  cost: 'Adjust the cost',
  cancel: 'Cancel this order?',
};

interface FormProps {
  busy: boolean;
  error: string;
  onClose: () => void;
}

/** The real cost of an order, with what it does to the teacher's balance. */
function CostForm({
  order,
  delivering,
  busy,
  error,
  onClose,
  onSave,
}: FormProps & {
  order: StaffOrder;
  delivering: boolean;
  onSave: (costMinor: number, text: string) => Promise<void>;
}) {
  const [taka, setTaka] = useState(minorToTaka(order.total.amountMinor));
  const [text, setText] = useState('');
  const cost = takaToMinor(taka);
  const difference = (cost ?? order.total.amountMinor) - order.total.amountMinor;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (cost !== undefined) void onSave(cost, text.trim());
  }

  return (
    <form className="form-stack" onSubmit={submit}>
      <Field
        label="What it really cost (৳)"
        hint={`Charged so far: ${money(order.total.amountMinor)}`}
      >
        <Input
          autoFocus
          required
          inputMode="decimal"
          value={taka}
          onChange={(e) => setTaka(e.target.value)}
        />
      </Field>
      {delivering ? (
        <Field
          label="Other dish served (only if it was changed)"
          hint={
            order.alternativeItemName
              ? `The teacher accepts ${order.alternativeItemName}${
                  order.alternativeUnitPrice
                    ? ` at ${money(order.alternativeUnitPrice.amountMinor)}`
                    : ''
                } instead.`
              : undefined
          }
        >
          <Input maxLength={200} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
      ) : (
        <Field label="Reason (the teacher sees it)">
          <Input
            required
            maxLength={300}
            placeholder="e.g. The price of chicken went up"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
      )}
      {cost === undefined ? (
        <Alert>Enter an amount in taka, for example 85 or 85.50.</Alert>
      ) : difference === 0 ? (
        <Alert tone="info">The teacher’s balance does not change.</Alert>
      ) : (
        <Alert tone="info">
          {difference > 0
            ? `${money(difference)} more is taken from the balance of ${order.teacher.fullName}.`
            : `${money(-difference)} goes back to the balance of ${order.teacher.fullName}.`}
        </Alert>
      )}
      {error && <Alert>{error}</Alert>}
      <div className="modal-actions">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={busy || cost === undefined || (!delivering && difference === 0)}>
          {busy ? 'Saving…' : delivering ? 'Mark delivered' : 'Save new cost'}
        </Button>
      </div>
    </form>
  );
}

function CancelForm({
  busy,
  error,
  onClose,
  onSave,
}: FormProps & { onSave: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  return (
    <form
      className="form-stack"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(reason.trim());
      }}
    >
      <Field label="Reason" hint="The full amount goes back to the teacher’s balance.">
        <Input
          autoFocus
          required
          maxLength={300}
          placeholder="e.g. Sold out"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      {error && <Alert>{error}</Alert>}
      <div className="modal-actions">
        <Button type="button" variant="secondary" onClick={onClose}>
          Keep the order
        </Button>
        <Button variant="danger" disabled={busy}>
          {busy ? 'Saving…' : 'Cancel the order'}
        </Button>
      </div>
    </form>
  );
}

/** The dishes of an order, with the teacher's notes. */
export function OrderItems({ order }: { order: StaffOrder }) {
  return (
    <>
      {order.items.map((item, index) => (
        <div key={index}>
          {item.name} <strong>× {item.quantity}</strong>
          {item.notes && <small className="order-note"> “{item.notes}”</small>}
        </div>
      ))}
      {order.alternativeItemName && order.status !== 'CANCELLED' && (
        <small className="table-subtitle">
          {order.status === 'DELIVERED' ? 'Served instead' : 'If unavailable'}:{' '}
          {order.alternativeItemName}
        </small>
      )}
    </>
  );
}
