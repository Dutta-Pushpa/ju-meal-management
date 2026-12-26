import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAction } from '../hooks';
import { setThemeChoice, useTheme } from '../theme';
import type { LoginResponse, User } from '../types';
import { Alert, Button, Card, Field, Input, PageHeader, Tabs } from '../ui';

const ROLE_NAMES = { ADMIN: 'Administrator', STAFF: 'Meal staff', TEACHER: 'Teacher' } as const;

export function AccountPage({
  token,
  user,
  onNewSession,
}: {
  token: string;
  user: User;
  onNewSession: (login: LoginResponse) => void;
}) {
  const { choice } = useTheme();
  return (
    <>
      <PageHeader title={user.fullName} description={user.email} />
      <div className="content-grid">
        <Card>
          <div className="card-heading">
            <div>
              <h2>Change password</h2>
              <p>Every other device you are signed in on will be signed out.</p>
            </div>
          </div>
          <ChangePassword token={token} onNewSession={onNewSession} />
        </Card>
        <Card>
          <div className="card-heading">
            <div>
              <h2>Details</h2>
              <p>Ask an administrator if something needs correcting.</p>
            </div>
          </div>
          <dl className="detail-list">
            <dt>Role</dt>
            <dd>{ROLE_NAMES[user.role]}</dd>
            <dt>Designation</dt>
            <dd>{user.designation || '—'}</dd>
            <dt>Phone</dt>
            <dd>{user.phone || '—'}</dd>
            <dt>Member since</dt>
            <dd>{new Date(user.createdAt).toLocaleDateString('en-GB')}</dd>
          </dl>
        </Card>
        <Card>
          <div className="card-heading">
            <div>
              <h2>Appearance</h2>
              <p>Kept on this device only.</p>
            </div>
          </div>
          <Tabs
            label="Appearance"
            value={choice}
            onChange={setThemeChoice}
            options={[
              { value: 'system', label: 'Same as device' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
          />
        </Card>
      </div>
    </>
  );
}

export function ChangePassword({
  token,
  onNewSession,
}: {
  token: string;
  onNewSession: (login: LoginResponse) => void;
}) {
  const empty = { currentPassword: '', newPassword: '', repeat: '' };
  const [form, setForm] = useState(empty);
  const action = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    await action.run(async () => {
      if (form.newPassword !== form.repeat) throw new Error('The two new passwords differ.');
      const login = await api<LoginResponse>('/auth/password', {
        token,
        method: 'POST',
        body: { currentPassword: form.currentPassword, newPassword: form.newPassword },
      });
      setForm(empty);
      onNewSession(login);
      return 'Your password has been changed.';
    });
  }

  return (
    <form className="form-stack" onSubmit={(e) => void submit(e)}>
      {action.error && <Alert>{action.error}</Alert>}
      {action.success && <Alert tone="success">{action.success}</Alert>}
      <Field label="Current password">
        <Input
          type="password"
          autoComplete="current-password"
          required
          value={form.currentPassword}
          onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
        />
      </Field>
      <Field label="New password" hint="At least 12 characters.">
        <Input
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={72}
          value={form.newPassword}
          onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
        />
      </Field>
      <Field label="Repeat the new password">
        <Input
          type="password"
          autoComplete="new-password"
          required
          value={form.repeat}
          onChange={(e) => setForm({ ...form, repeat: e.target.value })}
        />
      </Field>
      <Button disabled={action.busy}>{action.busy ? 'Saving…' : 'Change password'}</Button>
    </form>
  );
}
