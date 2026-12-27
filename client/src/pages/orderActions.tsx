import { useState, type FormEvent } from 'react';
import { api, todayInDhaka } from '../api';
import { minorToTaka, money, takaToMinor } from '../format';
import { useAction } from '../hooks';
import { Icon } from '../icons';
import type { Location, OrderStatus, StaffOrder } from '../types';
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

  const adjust = (order: StaffOrder) => (
    <Button variant="secondary" disabled={action.busy} onClick={() => start('cost', order)}>
      Adjust price
    </Button>
  );

  /**
   * The next step of an order. Shown under one location, collecting is only about
   * the dishes from there; the order is delivered once it has been collected from
   * everywhere.
   */
  function buttons(
    order: StaffOrder,
    here?: { place: Pick<Location, 'id' | 'name'>; stage: OrderStatus },
  ) {
    const started = order.items.some((item) => item.status !== 'PENDING');
    if (here && here.stage === 'COLLECTED' && order.status === 'CONFIRMED') {
      const missing = order.items
        .filter((item) => item.status === 'PENDING')
        .map((item) => item.foodLocation.name);
      return (
        <>
          <small className="muted">Waiting for {[...new Set(missing)].join(' and ')}</small>
          {adjust(order)}
        </>
      );
    }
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
                    { status: 'COLLECTED', locationId: here?.place.id },
                    `Collected the meal for ${order.teacher.fullName}${here ? ` at ${here.place.name}` : ''}.`,
                  )
                }
              >
                <Icon name="bag" /> Mark collected
              </Button>
            )}
            {started ? (
              adjust(order)
            ) : (
              <Button variant="ghost" disabled={action.busy} onClick={() => start('cancel', order)}>
                Cancel
              </Button>
            )}
          </>
        );
      case 'COLLECTED':
        return (
          <>
            <Button disabled={action.busy} onClick={() => start('deliver', order)}>
              <Icon name="check" /> Mark delivered
            </Button>
            {adjust(order)}
          </>
        );
      case 'DELIVERED':
        return adjust(order);
      default:
        return null;
    }
  }

  const close = () => setOpen(undefined);
  const dialog = open && (
    <Modal title={TITLES[open.kind]} onClose={close}>
      <p>
        Order #{open.order.id} · {open.order.teacher.fullName} ·{' '}
        {open.order.foodLocations.map((place) => place.name).join(', ')}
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
          onSave={(costs, totalMinor, text) =>
            open.kind === 'deliver'
              ? setStatus(
                  open.order,
                  {
                    status: 'DELIVERED',
                    ...(costs.length ? { items: costs } : {}),
                    ...(text ? { alternativeItemName: text } : {}),
                  },
                  `Delivered to ${open.order.teacher.fullName} for ${money(totalMinor)}.`,
                )
              : change(async () => {
                  await api(`/staff/orders/${open.order.id}/cost`, {
                    token,
                    method: 'PATCH',
                    body: { items: costs, reason: text },
                  });
                  return `The order now costs ${money(totalMinor)}; the balance of ${open.order.teacher.fullName} was corrected.`;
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

  function collectItem(order: StaffOrder, itemId: number) {
    const item = order.items.find((entry) => entry.id === itemId);
    if (!item) return;
    void change(async () => {
      await api(`/staff/order-items/${item.id}/status`, {
        token,
        method: 'PATCH',
        body: { status: 'COLLECTED', note: 'Collected from vendor' },
      });
      return `Collected ${item.name} for ${order.teacher.fullName}.`;
    });
  }

  return { busy: action.busy, buttons, dialog, messages, change, collectItem };
}

const TITLES: Record<Kind, string> = {
  deliver: 'Mark as delivered',
  cost: 'Adjust the price',
  cancel: 'Cancel this order?',
};

interface FormProps {
  busy: boolean;
  error: string;
  onClose: () => void;
}

/** What each dish really cost, with what it does to the teacher's balance. */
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
  onSave: (
    costs: Array<{ id: number; actualCostMinor: number }>,
    totalMinor: number,
    text: string,
  ) => Promise<void>;
}) {
  // A dish has no real cost before it has been bought.
  const items = order.items.filter((item) => item.status !== 'PENDING');
  const [taka, setTaka] = useState<Record<number, string>>(() =>
    Object.fromEntries(items.map((item) => [item.id, minorToTaka(item.cost.amountMinor)])),
  );
  const [text, setText] = useState('');
  const entered = items.map((item) => ({ item, cost: takaToMinor(taka[item.id] ?? '') }));
  const invalid = entered.some(({ cost }) => cost === undefined);
  const costs = entered.flatMap(({ item, cost }) =>
    cost === undefined || cost === item.cost.amountMinor
      ? []
      : [{ id: item.id, actualCostMinor: cost }],
  );
  const difference = entered.reduce(
    (sum, { item, cost }) => sum + (cost ?? item.cost.amountMinor) - item.cost.amountMinor,
    0,
  );
  const total = order.total.amountMinor + difference;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!invalid) void onSave(costs, total, text.trim());
  }

  return (
    <form className="form-stack" onSubmit={submit}>
      <p className="field-hint">
        Enter what each dish really cost. Enter 0 for a dish that was not available.
      </p>
      {items.map((item, index) => (
        <Field
          key={item.id}
          label={`${item.name} × ${item.quantity} (৳)`}
          hint={`${item.foodLocation.name}, ${money(item.lineTotal.amountMinor)} on the menu`}
        >
          <Input
            autoFocus={index === 0}
            required
            inputMode="decimal"
            value={taka[item.id]}
            onChange={(e) => setTaka({ ...taka, [item.id]: e.target.value })}
          />
        </Field>
      ))}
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
      {invalid ? (
        <Alert>Enter every amount in taka, for example 85 or 85.50.</Alert>
      ) : difference === 0 ? (
        <Alert tone="info">The teacher’s balance does not change.</Alert>
      ) : (
        <Alert tone="info">
          The order costs {money(total)} instead of {money(order.total.amountMinor)}.{' '}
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
        <Button disabled={busy || invalid || (!delivering && costs.length === 0)}>
          {busy ? 'Saving…' : delivering ? 'Mark delivered' : 'Save new price'}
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

/** The dishes of an order with the teacher's notes; all of them, or those from one location. */
export function OrderItems({
  order,
  locationId,
  canCollect,
  collecting,
  onCollectItem,
}: {
  order: StaffOrder;
  locationId?: number;
  canCollect?: boolean;
  collecting?: boolean;
  onCollectItem?: (itemId: number) => void;
}) {
  const items = order.items.filter(
    (item) => locationId === undefined || item.foodLocation.id === locationId,
  );
  const elsewhere = order.foodLocations.filter((place) => place.id !== locationId);
  return (
    <>
      {items.map((item) => (
        <div key={item.id}>
          {item.name} <strong>× {item.quantity}</strong>
          {locationId === undefined && order.foodLocations.length > 1 && (
            <small className="muted"> {item.foodLocation.name}</small>
          )}
          {item.cost.amountMinor !== item.lineTotal.amountMinor && (
            <small className="muted">
              {' '}
              {money(item.cost.amountMinor)}, was {money(item.lineTotal.amountMinor)}
            </small>
          )}
          {item.notes && <small className="order-note"> “{item.notes}”</small>}
          {canCollect &&
            order.status === 'CONFIRMED' &&
            item.status === 'PENDING' &&
            onCollectItem && (
              <div className="item-collection-action">
                <Button
                  variant="ghost"
                  disabled={collecting}
                  onClick={() => onCollectItem(item.id)}
                >
                  <Icon name="bag" /> Collect item
                </Button>
              </div>
            )}
        </div>
      ))}
      {locationId !== undefined && elsewhere.length > 0 && (
        <small className="table-subtitle">
          Also from {elsewhere.map((place) => place.name).join(' and ')}
        </small>
      )}
      {order.alternativeItemName && order.status !== 'CANCELLED' && (
        <small className="table-subtitle">
          {order.status === 'DELIVERED' ? 'Served instead' : 'If unavailable'}:{' '}
          {order.alternativeItemName}
        </small>
      )}
    </>
  );
}
