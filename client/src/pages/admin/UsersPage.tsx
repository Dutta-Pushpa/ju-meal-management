import { useMemo, useState, type FormEvent } from 'react';
import { api } from '../../api';
import { useAction, useLoad } from '../../hooks';
import { Icon } from '../../icons';
import type { Role, User } from '../../types';
import {
  Alert,
  Button,
  Card,
  DialogButtons,
  Empty,
  Field,
  Input,
  LoadError,
  Loading,
  Modal,
  PageHeader,
  Person,
  RowMenu,
  SearchInput,
  Select,
  StatusPill,
  TableWrap,
  Tabs,
  useSort,
} from '../../ui';

/** Admin page: who has an account, in which role, and whether it is active. */

const ROLE_NAMES: Record<Role, string> = {
  TEACHER: 'Teacher',
  STAFF: 'Staff',
  ADMIN: 'Administrator',
};

const ROLE_GROUPS: Record<Role, string> = {
  TEACHER: 'Teachers',
  STAFF: 'Staff',
  ADMIN: 'Administrators',
};

type Dialog =
  { kind: 'create' } | { kind: 'edit' | 'password' | 'delete' | 'deactivate'; user: User };

/** Names are compared the way a person reads them. */
function sameName(a: string, b: string): boolean {
  const plain = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
  return plain(a) === plain(b);
}

export function AdminUsers({ token, sessionUser }: { token: string; sessionUser: User }) {
  const {
    data: users,
    error,
    loading,
    reload,
  } = useLoad(() => api<User[]>('/staff/users', { token }), [token]);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [dialog, setDialog] = useState<Dialog>();
  const action = useAction();

  const shown = useMemo(
    () =>
      (users ?? []).filter(
        (user) =>
          (!role || user.role === role) &&
          `${user.fullName} ${user.email} ${user.designation ?? ''} ${user.phone ?? ''}`
            .toLowerCase()
            .includes(search.trim().toLowerCase()),
      ),
    [users, search, role],
  );

  const { sorted, heading } = useSort(
    shown,
    {
      name: (user) => user.fullName,
      role: (user) => user.role,
      status: (user) => (user.isActive ? 'active' : 'inactive'),
      created: (user) => user.createdAt,
    },
    { by: 'name' },
  );

  function open(next: Dialog) {
    action.setError('');
    action.setSuccess('');
    setDialog(next);
  }

  /** Make a change, show it in the list, and close the dialog if it worked. */
  async function change(work: () => Promise<string>) {
    const done = await action.run(async () => {
      const message = await work();
      await reload();
      return message;
    });
    if (done) setDialog(undefined);
  }

  const patch = (user: User, body: object, message: string) =>
    change(async () => {
      await api(`/staff/users/${user.id}`, { token, method: 'PATCH', body });
      return message;
    });

  return (
    <>
      <PageHeader
        title="Users & access"
        description="An email address belongs to one account, and an account has one role."
        action={
          <Button onClick={() => open({ kind: 'create' })}>
            <Icon name="plus" /> Create account
          </Button>
        }
      />
      {error && <LoadError error={error} onRetry={() => void reload()} />}
      {action.error && !dialog && <Alert>{action.error}</Alert>}
      {action.success && (
        <Alert tone="success" onClose={() => action.setSuccess('')}>
          {action.success}
        </Alert>
      )}
      <Card className="admin-users-card">
        <div className="toolbar">
          <Tabs
            label="Role"
            value={role}
            onChange={setRole}
            options={[
              { value: '', label: 'Everybody', count: users?.length },
              ...(Object.keys(ROLE_NAMES) as Role[]).map((value) => ({
                value,
                label: ROLE_GROUPS[value],
                count: users?.filter((user) => user.role === value).length,
              })),
            ]}
          />
          <SearchInput
            label="Search accounts"
            placeholder="Name, email or phone"
            value={search}
            onChange={setSearch}
          />
        </div>
        {!users ? (
          loading && <Loading />
        ) : shown.length === 0 ? (
          <Empty icon="search" title="No accounts match" />
        ) : (
          <TableWrap stack>
            <thead>
              <tr>
                {heading('name', 'Name')}
                {heading('role', 'Role')}
                {heading('status', 'Status')}
                {heading('created', 'Created', true)}
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((user) => (
                <tr key={user.id} className={user.isActive ? undefined : 'row-off'}>
                  <td>
                    <Person
                      name={user.fullName}
                      note={user.id === sessionUser.id && '(you)'}
                      detail={
                        <>
                          {user.designation && (
                            <>
                              {user.designation}
                              <br />
                            </>
                          )}
                          {user.email}
                          {user.phone && (
                            <>
                              <br />
                              {user.phone}
                            </>
                          )}
                        </>
                      }
                    />
                  </td>
                  <td data-label="Role">{ROLE_NAMES[user.role]}</td>
                  <td>
                    <StatusPill status={user.isActive ? 'ACTIVE' : 'INACTIVE'} />
                    {user.mustChangePassword && (
                      <small className="table-subtitle">Has not chosen a password yet</small>
                    )}
                  </td>
                  <td className="align-right" data-label="Created">
                    {new Date(user.createdAt).toLocaleDateString('en-GB')}
                  </td>
                  <td>
                    <div className="button-row table-actions">
                      <Button variant="secondary" onClick={() => open({ kind: 'edit', user })}>
                        Edit
                      </Button>
                      {user.id !== sessionUser.id && (
                        <RowMenu
                          label={`More for ${user.fullName}`}
                          items={[
                            {
                              label: 'Reset password',
                              onSelect: () => open({ kind: 'password', user }),
                            },
                            {
                              label: user.isActive ? 'Deactivate' : 'Activate',
                              onSelect: () =>
                                user.isActive
                                  ? open({ kind: 'deactivate', user })
                                  : void patch(
                                      user,
                                      { isActive: true },
                                      `${user.fullName} can sign in again.`,
                                    ),
                            },
                            {
                              label: 'Delete',
                              danger: true,
                              onSelect: () => open({ kind: 'delete', user }),
                            },
                          ]}
                        />
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>

      {dialog?.kind === 'create' && (
        <Modal title="Create an account" onClose={() => setDialog(undefined)}>
          <CreateForm
            users={users ?? []}
            busy={action.busy}
            error={action.error}
            onCancel={() => setDialog(undefined)}
            onSave={(form) =>
              change(async () => {
                await api('/auth/register', { token, method: 'POST', body: form });
                return `Account created for ${form.fullName}. Give them the password; they will be asked to choose their own when they first sign in.`;
              })
            }
          />
        </Modal>
      )}
      {dialog?.kind === 'edit' && (
        <Modal
          title={`Edit ${ROLE_NAMES[dialog.user.role].toLowerCase()} account`}
          onClose={() => setDialog(undefined)}
        >
          <EditForm
            user={dialog.user}
            busy={action.busy}
            error={action.error}
            onCancel={() => setDialog(undefined)}
            onSave={(form) => patch(dialog.user, form, `Saved changes to ${form.fullName}.`)}
          />
        </Modal>
      )}
      {dialog?.kind === 'password' && (
        <Modal title="Reset password" onClose={() => setDialog(undefined)}>
          <PasswordForm
            user={dialog.user}
            busy={action.busy}
            error={action.error}
            onCancel={() => setDialog(undefined)}
            onSave={(password) =>
              change(async () => {
                await api(`/staff/users/${dialog.user.id}/password`, {
                  token,
                  method: 'POST',
                  body: { password },
                });
                return `${dialog.user.fullName} has a new temporary password and must replace it at the next sign-in.`;
              })
            }
          />
        </Modal>
      )}
      {dialog?.kind === 'deactivate' && (
        <Modal title={`Deactivate ${dialog.user.fullName}?`} onClose={() => setDialog(undefined)}>
          <p>
            They are signed out at once and cannot sign in until you activate the account again.
            Their orders, balance and history are kept.
            {dialog.user.role === 'STAFF' &&
              ' If they are on the delivery routine, give their days to somebody else.'}
          </p>
          <DialogButtons
            error={action.error}
            busy={action.busy}
            danger
            label="Deactivate"
            onCancel={() => setDialog(undefined)}
            onConfirm={() =>
              void patch(
                dialog.user,
                { isActive: false },
                `${dialog.user.fullName} can no longer sign in.`,
              )
            }
          />
        </Modal>
      )}
      {dialog?.kind === 'delete' && (
        <Modal title={`Delete ${dialog.user.fullName}?`} onClose={() => setDialog(undefined)}>
          <p>
            {dialog.user.email} is removed for good. This only works for an account that has never
            been used; one with orders, budget or other records can be deactivated instead.
          </p>
          <DialogButtons
            error={action.error}
            busy={action.busy}
            danger
            label="Delete account"
            onCancel={() => setDialog(undefined)}
            onConfirm={() =>
              void change(async () => {
                await api(`/staff/users/${dialog.user.id}`, { token, method: 'DELETE' });
                return `The account of ${dialog.user.fullName} was deleted.`;
              })
            }
          />
        </Modal>
      )}
    </>
  );
}

interface FormProps<T> {
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSave: (value: T) => Promise<void>;
}

function CreateForm({
  users,
  busy,
  error,
  onCancel,
  onSave,
}: FormProps<{
  fullName: string;
  email: string;
  phone: string | null;
  password: string;
  role: Role;
}> & {
  users: User[];
}) {
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    password: '',
    role: 'TEACHER' as Role,
  });
  const namesakes = users.filter((user) => sameName(user.fullName, form.fullName));
  const taken = users.find((user) => user.email === form.email.trim().toLowerCase());

  function submit(e: FormEvent) {
    e.preventDefault();
    void onSave({
      ...form,
      fullName: form.fullName.trim(),
      email: form.email.trim(),
      phone: form.phone.trim() || null,
    });
  }

  return (
    <form className="form-stack" onSubmit={submit}>
      <Field label="Role">
        <Select
          value={form.role}
          onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
        >
          {(Object.keys(ROLE_NAMES) as Role[]).map((role) => (
            <option key={role} value={role}>
              {ROLE_NAMES[role]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Full name">
        <Input
          required
          maxLength={200}
          value={form.fullName}
          onChange={(e) => setForm({ ...form, fullName: e.target.value })}
        />
      </Field>
      {namesakes.length > 0 && !taken && (
        <Alert tone="info">
          There is already an account with this name:{' '}
          {namesakes
            .map((user) => `${user.email} (${ROLE_NAMES[user.role].toLowerCase()})`)
            .join(', ')}
          . Continue only if this is a different person.
        </Alert>
      )}
      <Field label="Email">
        <Input
          required
          type="email"
          maxLength={254}
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
      </Field>
      {taken && (
        <Alert>
          This address belongs to {taken.fullName} ({ROLE_NAMES[taken.role].toLowerCase()}
          {taken.isActive ? '' : ', inactive'}). One address cannot have two accounts.
        </Alert>
      )}
      <PhoneField
        role={form.role}
        value={form.phone}
        onChange={(phone) => setForm({ ...form, phone })}
      />
      <Field
        label="Temporary password"
        hint="At least 12 characters. They must choose their own when they first sign in."
      >
        <Input
          required
          minLength={12}
          maxLength={72}
          autoComplete="off"
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
        />
      </Field>
      <DialogButtons
        error={error}
        busy={busy}
        blocked={Boolean(taken)}
        label="Create account"
        onCancel={onCancel}
      />
    </form>
  );
}

function EditForm({
  user,
  busy,
  error,
  onCancel,
  onSave,
}: FormProps<{
  fullName: string;
  email: string;
  designation: string | null;
  phone: string | null;
}> & { user: User }) {
  const [form, setForm] = useState({
    fullName: user.fullName,
    email: user.email,
    designation: user.designation ?? '',
    phone: user.phone ?? '',
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    void onSave({
      fullName: form.fullName.trim(),
      email: form.email.trim(),
      designation: form.designation.trim() || null,
      phone: form.phone.trim() || null,
    });
  }

  return (
    <form className="form-stack" onSubmit={submit}>
      <Field label="Full name">
        <Input
          required
          maxLength={200}
          value={form.fullName}
          onChange={(e) => setForm({ ...form, fullName: e.target.value })}
        />
      </Field>
      <Field label="Designation (optional)">
        <Input
          maxLength={200}
          placeholder="e.g. Associate Professor"
          value={form.designation}
          onChange={(e) => setForm({ ...form, designation: e.target.value })}
        />
      </Field>
      <Field label="Email" hint="They sign in with this address from now on.">
        <Input
          required
          type="email"
          maxLength={254}
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
      </Field>
      <PhoneField
        role={user.role}
        value={form.phone}
        onChange={(phone) => setForm({ ...form, phone })}
      />
      <p className="field-hint">
        The role cannot be changed. For another role, create a second account with its own address.
      </p>
      <DialogButtons error={error} busy={busy} label="Save changes" onCancel={onCancel} />
    </form>
  );
}

function PhoneField({
  role,
  value,
  onChange,
}: {
  role: Role;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field
      label="Phone number (optional)"
      hint={role === 'STAFF' ? 'Everybody signed in sees it on the delivery routine.' : undefined}
    >
      <Input
        type="tel"
        maxLength={20}
        pattern="\+?[0-9][0-9 \-]{5,18}[0-9]"
        title="A phone number, for example 01712-345678"
        placeholder="e.g. 01712-345678"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

function PasswordForm({ user, busy, error, onCancel, onSave }: FormProps<string> & { user: User }) {
  const [password, setPassword] = useState('');
  return (
    <form
      className="form-stack"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(password);
      }}
    >
      <p>
        {user.fullName} is signed out everywhere and must replace this password when they next sign
        in.
      </p>
      <Field label="Temporary password" hint="At least 12 characters.">
        <Input
          required
          minLength={12}
          maxLength={72}
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      <DialogButtons error={error} busy={busy} label="Set password" onCancel={onCancel} />
    </form>
  );
}
