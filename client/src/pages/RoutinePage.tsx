import { useEffect, useState, type FormEvent } from 'react';
import { api, todayInDhaka } from '../api';
import { longDate, monthName, WEEKDAYS } from '../format';
import { useAction, useLoad } from '../hooks';
import type { DeliveryDay, Routine, User } from '../types';
import {
  Alert,
  Button,
  Card,
  Field,
  Input,
  LoadError,
  Loading,
  Modal,
  PageHeader,
  Select,
  StaffName,
  TableWrap,
} from '../ui';

const staffLabel = (person: { fullName: string; phone: string | null }) =>
  `${person.fullName}, ${person.phone ?? 'no phone number'}`;

/** Which staff member delivers on which day. Everybody sees it; admins set it. */
export function RoutinePage({ token, user }: { token: string; user: User }) {
  const canEdit = user.role === 'ADMIN';
  const { data, error, loading, reload } = useLoad(async () => {
    const [routine, users] = await Promise.all([
      api<Routine>('/delivery/routine', { token }),
      canEdit ? api<User[]>('/staff/users', { token }) : [],
    ]);
    return { routine, staff: users.filter((u) => u.role === 'STAFF' && u.isActive) };
  }, [token, canEdit]);
  const [week, setWeek] = useState<string[]>([]);
  const [editing, setEditing] = useState<DeliveryDay>();
  const action = useAction();
  const today = todayInDhaka();

  useEffect(() => {
    if (data) setWeek(data.routine.week.map((day) => String(day.staff?.id ?? '')));
  }, [data]);

  async function change(work: () => Promise<string>) {
    const done = await action.run(async () => {
      const message = await work();
      await reload();
      return message;
    });
    if (done) setEditing(undefined);
  }

  function saveWeek(e: FormEvent) {
    e.preventDefault();
    void change(async () => {
      await api('/delivery/routine', {
        token,
        method: 'PUT',
        body: {
          week: week.map((id, weekday) => ({ weekday, staffId: id ? Number(id) : null })),
        },
      });
      return 'Routine saved. It applies from today on.';
    });
  }

  /** Somebody who has left stays in the list of their own day, so it can be kept. */
  function options(current: DeliveryDay['staff']) {
    const staff = data?.staff ?? [];
    return (
      <>
        <option value="">Nobody</option>
        {current && !staff.some((person) => person.id === current.id) && (
          <option value={current.id}>{staffLabel(current)} (inactive)</option>
        )}
        {staff.map((person) => (
          <option key={person.id} value={person.id}>
            {staffLabel(person)}
          </option>
        ))}
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Delivery routine"
        description={
          canEdit
            ? 'Set who delivers on each day of the week. For leave or a swap, change a single day. Phone numbers are set under Users & access.'
            : 'Who delivers the meals on which day, and the number to call.'
        }
      />
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {action.error && !editing && <Alert>{action.error}</Alert>}
      {action.success && (
        <Alert tone="success" onClose={() => action.setSuccess('')}>
          {action.success}
        </Alert>
      )}
      {!data ? (
        loading && <Loading />
      ) : (
        <div className="content-grid">
          <Card>
            <div className="card-heading">
              <div>
                <h2>Every week</h2>
                {canEdit && data.staff.length === 0 && (
                  <p>There is no active staff account yet. Create one under Users & access.</p>
                )}
              </div>
            </div>
            <form onSubmit={saveWeek}>
              <TableWrap>
                <tbody>
                  {data.routine.week.map((day) => (
                    <tr key={day.weekday}>
                      <th scope="row">{WEEKDAYS[day.weekday]}</th>
                      <td>
                        {canEdit ? (
                          <Select
                            aria-label={WEEKDAYS[day.weekday]}
                            value={week[day.weekday] ?? ''}
                            onChange={(e) =>
                              setWeek(
                                week.map((id, i) => (i === day.weekday ? e.target.value : id)),
                              )
                            }
                          >
                            {options(day.staff)}
                          </Select>
                        ) : (
                          <StaffName staff={day.staff} markGap={canEdit} />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
              {canEdit && (
                <div className="form-footer">
                  <span className="muted">Days that have passed are not changed.</span>
                  <Button disabled={action.busy}>{action.busy ? 'Saving…' : 'Save routine'}</Button>
                </div>
              )}
            </form>
          </Card>
          <Card>
            <div className="card-heading">
              <div>
                <h2>Next two weeks</h2>
                <p>A single day can differ from the weekly routine.</p>
              </div>
            </div>
            <TableWrap>
              <tbody>
                {data.routine.days.map((day) => (
                  <tr
                    key={day.date}
                    className={day.staff?.id === user.id ? 'row-highlight' : undefined}
                  >
                    <th scope="row">
                      <div className="person">
                        <span
                          className={
                            day.date === today ? 'day-circle day-circle-today' : 'day-circle'
                          }
                        >
                          {Number(day.date.slice(8))}
                        </span>
                        <div>
                          {WEEKDAYS[day.weekday]}
                          <small className="table-subtitle">
                            {day.date === today ? 'Today' : monthName(day.date)}
                          </small>
                        </div>
                      </div>
                    </th>
                    <td>
                      <StaffName staff={day.staff} markGap={canEdit} />
                      {day.staff?.id === user.id && ' (you)'}
                      {day.isOverride && (
                        <small className="table-subtitle">
                          Changed for this day{day.note && `: ${day.note}`}
                        </small>
                      )}
                    </td>
                    {canEdit && (
                      <td className="align-right">
                        <Button
                          variant="ghost"
                          onClick={() => {
                            action.setError('');
                            setEditing(day);
                          }}
                        >
                          Change
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          </Card>
        </div>
      )}
      {editing && (
        <DayDialog
          day={editing}
          options={options(editing.staff)}
          busy={action.busy}
          error={action.error}
          onClose={() => setEditing(undefined)}
          onSave={(body) =>
            void change(async () => {
              await api(`/delivery/days/${editing.date}`, { token, method: 'PUT', body });
              return `${longDate(editing.date)} was changed.`;
            })
          }
          onClear={() =>
            void change(async () => {
              await api(`/delivery/days/${editing.date}`, { token, method: 'DELETE' });
              return `${longDate(editing.date)} follows the weekly routine again.`;
            })
          }
        />
      )}
    </>
  );
}

function DayDialog({
  day,
  options,
  busy,
  error,
  onClose,
  onSave,
  onClear,
}: {
  day: DeliveryDay;
  options: React.ReactNode;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (body: { staffId: number | null; note: string }) => void;
  onClear: () => void;
}) {
  const [staffId, setStaffId] = useState(String(day.staff?.id ?? ''));
  const [note, setNote] = useState(day.note ?? '');
  return (
    <Modal title={longDate(day.date)} onClose={onClose}>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ staffId: staffId ? Number(staffId) : null, note: note.trim() });
        }}
      >
        <Field label="Who delivers on this day">
          <Select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
            {options}
          </Select>
        </Field>
        <Field label="Note (optional, everybody sees it)">
          <Input
            maxLength={200}
            placeholder="e.g. Swapped because of leave"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        {error && <Alert>{error}</Alert>}
        <div className="modal-actions">
          {day.isOverride && (
            <Button type="button" variant="ghost" disabled={busy} onClick={onClear}>
              Use the weekly routine
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy}>{busy ? 'Saving…' : 'Save this day'}</Button>
        </div>
      </form>
    </Modal>
  );
}
