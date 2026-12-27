import { useEffect, useState, type FormEvent } from 'react';
import { api, asMessage } from '../../api';
import { count } from '../../format';
import { Icon } from '../../icons';
import type { Location, User } from '../../types';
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
  StatusPill,
  TableWrap,
  Textarea,
} from '../../ui';

/** The food locations. Staff see the list; administrators can change it. */

/** Location names are English; Bangla belongs in the optional nameBn field. */
const ENGLISH_NAME = /^[A-Za-z][A-Za-z0-9 .&'()-]*$/;

export function AdminLocations({ token, user }: { token: string; user: User }) {
  const canEdit = user.role === 'ADMIN';
  const [locations, setLocations] = useState<Location[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [editId, setEditId] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({ name: '', nameBn: '', description: '' });
  const [busy, setBusy] = useState(false);
  async function load() {
    setLoading(true);
    setLoadError('');
    setLocations([]);
    try {
      setLocations(await api<Location[]>('/locations/manage/all', { token }));
    } catch (e) {
      setLoadError(asMessage(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [token]);
  function beginEdit(location: Location) {
    setEditId(location.id);
    setForm({
      name: location.name,
      nameBn: location.nameBn ?? '',
      description: location.description ?? '',
    });
    setError('');
    setSuccess('');
    setFormOpen(true);
  }
  function beginAdd() {
    resetForm();
    setError('');
    setSuccess('');
    setFormOpen(true);
  }
  function resetForm() {
    setFormOpen(false);
    setEditId(null);
    setForm({ name: '', nameBn: '', description: '' });
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setSuccess('');
    const name = form.name.trim();
    if (!ENGLISH_NAME.test(name)) {
      setError(
        'Location name must use English letters — put the Bangla name in the optional Bangla field.',
      );
      setBusy(false);
      return;
    }
    // Enforce allowed location names (English only). Optional Bangla name can be provided separately.
    const ALLOWED_LOCATIONS = ['Bottola', 'Chattor', 'Cafeteria', 'Dairy Gate', 'Gerua', 'Prantik'];
    const matchesAllowed = ALLOWED_LOCATIONS.some(
      (allowed) => allowed.toLowerCase() === name.toLowerCase(),
    );
    // A location that already has another name can still have its details edited.
    const unchanged = locations.find((l) => l.id === editId)?.name === name;
    if (!matchesAllowed && !unchanged) {
      setError(`Allowed location names are: ${ALLOWED_LOCATIONS.join(', ')}. Please select one.`);
      setBusy(false);
      return;
    }
    try {
      const body = {
        name,
        nameBn: form.nameBn.trim() || null,
        description: form.description.trim() || null,
      };
      if (editId) await api<Location>(`/locations/${editId}`, { token, method: 'PATCH', body });
      else await api<Location>('/locations', { token, method: 'POST', body });
      setSuccess(editId ? 'Location updated.' : 'Location created.');
      resetForm();
      await load();
    } catch (e) {
      setError(asMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function toggleActive(location: Location) {
    setError('');
    setSuccess('');
    try {
      const updated = await api<Location>(`/locations/${location.id}`, {
        token,
        method: 'PATCH',
        body: { isActive: !location.isActive },
      });
      setSuccess(`${updated.name} ${updated.isActive ? 'reactivated' : 'deactivated'}.`);
      await load();
    } catch (e) {
      setError(asMessage(e));
    }
  }
  return (
    <>
      <PageHeader
        title="Food locations"
        description={
          canEdit
            ? 'The campus food locations teachers can order from.'
            : 'The campus food locations teachers can order from. Only an administrator can change them.'
        }
        action={
          canEdit && (
            <Button onClick={beginAdd}>
              <Icon name="plus" /> Add a location
            </Button>
          )
        }
      />
      {error && !formOpen && <Alert>{error}</Alert>}
      {loadError && <LoadError error={loadError} onRetry={() => void load()} />}
      {success && (
        <Alert tone="success" onClose={() => setSuccess('')}>
          {success}
        </Alert>
      )}
      <Card>
        <div className="toolbar">
          <h2>{loading || loadError ? 'Locations' : count(locations.length, 'location')}</h2>
        </div>
        {loading ? (
          <Loading />
        ) : loadError ? null : locations.length ? (
          <TableWrap stack>
            <thead>
              <tr>
                <th>Name</th>
                <th>Description</th>
                <th>Status</th>
                {canEdit && (
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {locations.map((location) => (
                <tr key={location.id} className={location.isActive ? undefined : 'row-off'}>
                  <td>
                    <strong>{location.name}</strong>
                    {location.nameBn && (
                      <small className="table-subtitle" lang="bn">
                        {location.nameBn}
                      </small>
                    )}
                  </td>
                  <td className="cell-text">{location.description}</td>
                  <td>
                    <StatusPill status={location.isActive ? 'ACTIVE' : 'INACTIVE'} />
                  </td>
                  {canEdit && (
                    <td>
                      <div className="button-row table-actions">
                        <Button variant="secondary" onClick={() => beginEdit(location)}>
                          Edit
                        </Button>
                        <Button variant="ghost" onClick={() => void toggleActive(location)}>
                          {location.isActive ? 'Deactivate' : 'Reactivate'}
                        </Button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ) : (
          <Empty icon="pin" title="No locations yet" />
        )}
      </Card>
      {formOpen && (
        <Modal title={editId ? 'Edit location' : 'Add a location'} onClose={resetForm}>
          <form className="form-stack" onSubmit={(e) => void save(e)}>
            <Field label="Name in English">
              <Input
                required
                maxLength={200}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Bottola"
              />
            </Field>
            <Field label="Name in Bangla (optional)">
              <Input
                lang="bn"
                value={form.nameBn}
                onChange={(e) => setForm({ ...form, nameBn: e.target.value })}
                placeholder="বাংলা নাম"
              />
            </Field>
            <Field label="Description (optional)">
              <Textarea
                rows={3}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="What they serve, or where to find them"
              />
            </Field>
            <DialogButtons
              error={error}
              busy={busy}
              label={editId ? 'Save changes' : 'Add location'}
              onCancel={resetForm}
            />
          </form>
        </Modal>
      )}
    </>
  );
}
