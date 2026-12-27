import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, asMessage } from '../../api';
import { count, money } from '../../format';
import { Icon } from '../../icons';
import type { Location, MenuItem } from '../../types';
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
  Pill,
  RowMenu,
  SearchInput,
  Select,
  StatusPill,
  TableWrap,
  Textarea,
  useSort,
} from '../../ui';

/** Admin page — create and manage menu items for every vendor. */

export function AdminMenus({ token }: { token: string }) {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [editId, setEditId] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [removing, setRemoving] = useState<MenuItem>();
  const [locationFilter, setLocationFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState({
    foodLocationId: '',
    name: '',
    description: '',
    category: 'lunch',
    priceTaka: '',
    isAvailable: true,
    isActive: true,
  });
  async function load() {
    setLoading(true);
    setLoadError('');
    setItems([]);
    setLocations([]);
    try {
      const [menuData, locationData] = await Promise.all([
        api<MenuItem[]>('/staff/menu-items', { token }),
        api<Location[]>('/locations/manage/all', { token }),
      ]);
      setItems(menuData);
      setLocations(locationData);
      if (!form.foodLocationId && locationData[0])
        setForm((f) => ({ ...f, foodLocationId: String(locationData[0].id) }));
    } catch (e) {
      setLoadError(asMessage(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [token]);
  const shown = useMemo(
    () =>
      items.filter(
        (item) =>
          (locationFilter === 'ALL' || String(item.foodLocationId) === locationFilter) &&
          `${item.name} ${item.category ?? ''} ${item.description ?? ''}`
            .toLowerCase()
            .includes(search.trim().toLowerCase()),
      ),
    [items, locationFilter, search],
  );
  const locationName = (item: MenuItem) =>
    item.location?.name ??
    locations.find((location) => location.id === item.foodLocationId)?.name ??
    `Location ${item.foodLocationId}`;
  const { sorted, heading } = useSort(
    shown,
    {
      name: (item) => item.name,
      location: (item) => `${locationName(item)} ${item.name}`,
      category: (item) => `${item.category ?? ''} ${item.name}`,
      price: (item) => item.price.amountMinor,
    },
    { by: 'location' },
  );
  function beginEdit(item: MenuItem) {
    setEditId(item.id);
    setForm({
      foodLocationId: String(item.foodLocationId),
      name: item.name,
      description: item.description ?? '',
      category: item.category ?? '',
      priceTaka: (item.price.amountMinor / 100).toFixed(2),
      isAvailable: item.isAvailable,
      isActive: item.isActive ?? true,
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
    // A new dish most likely belongs to the location that is being looked at.
    const active = locations.filter((location) => location.isActive);
    const first = (active.find(({ id }) => String(id) === locationFilter) ?? active[0])?.id;
    setFormOpen(false);
    setEditId(null);
    setForm({
      foodLocationId: first ? String(first) : '',
      name: '',
      description: '',
      category: 'lunch',
      priceTaka: '',
      isAvailable: true,
      isActive: true,
    });
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    const taka = Number(form.priceTaka);
    if (!Number.isFinite(taka) || taka <= 0) {
      setError('Enter a price greater than ৳0.00.');
      return;
    }
    setBusy(true);
    try {
      const body = {
        foodLocationId: Number(form.foodLocationId),
        name: form.name.trim(),
        description: form.description.trim() || null,
        category: form.category.trim() || null,
        priceMinor: Math.round(taka * 100),
        isAvailable: form.isAvailable,
        ...(editId ? { isActive: form.isActive } : {}),
      };
      if (editId)
        await api<MenuItem>(`/staff/menu-items/${editId}`, { token, method: 'PATCH', body });
      else await api<MenuItem>('/staff/menu-items', { token, method: 'POST', body });
      setSuccess(editId ? 'Dish updated.' : 'Dish added.');
      resetForm();
      await load();
    } catch (e) {
      setError(asMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function toggleAvailability(item: MenuItem) {
    setError('');
    setSuccess('');
    try {
      await api(`/staff/menu-items/${item.id}`, {
        token,
        method: 'PATCH',
        body: item.isActive === false ? { isActive: true } : { isAvailable: !item.isAvailable },
      });
      setSuccess(`Updated ${item.name}.`);
      await load();
    } catch (e) {
      setError(asMessage(e));
    }
  }
  async function deactivate(item: MenuItem) {
    setError('');
    setBusy(true);
    try {
      await api(`/staff/menu-items/${item.id}`, { token, method: 'DELETE' });
      setRemoving(undefined);
      setSuccess(`${item.name} deactivated.`);
      await load();
    } catch (e) {
      setError(asMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeader
        title="Menus & prices"
        description="What teachers can order at each location. A new price only counts for new orders."
        action={
          <Button onClick={beginAdd} disabled={!locations.some((location) => location.isActive)}>
            <Icon name="plus" /> Add a dish
          </Button>
        }
      />
      {error && !formOpen && !removing && <Alert>{error}</Alert>}
      {loadError && <LoadError error={loadError} onRetry={() => void load()} />}
      {success && (
        <Alert tone="success" onClose={() => setSuccess('')}>
          {success}
        </Alert>
      )}
      <Card>
        <div className="toolbar">
          <h2>{loading || loadError ? 'Dishes' : count(shown.length, 'dish', 'dishes')}</h2>
          <div className="button-row">
            <Select
              aria-label="Food location"
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
            >
              <option value="ALL">All locations</option>
              {locations.map((l) => (
                <option value={l.id} key={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
            <SearchInput
              label="Search dishes"
              placeholder="Search dish"
              value={search}
              onChange={setSearch}
            />
          </div>
        </div>
        {loading ? (
          <Loading />
        ) : loadError ? null : shown.length ? (
          <TableWrap stack="wide">
            <thead>
              <tr>
                {heading('name', 'Dish')}
                {heading('location', 'Location')}
                {heading('category', 'Category')}
                {heading('price', 'Price', true)}
                <th>Status</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((item) => (
                <tr key={item.id} className={item.isActive === false ? 'row-off' : undefined}>
                  <td className="cell-text">
                    <strong>{item.name}</strong>
                    {item.description && (
                      <small className="table-subtitle">{item.description}</small>
                    )}
                  </td>
                  <td data-label="Location">{locationName(item)}</td>
                  <td data-label="Category">{item.category || '—'}</td>
                  <td className="align-right cell-strong" data-label="Price">
                    {money(item.price.amountMinor)}
                  </td>
                  <td>
                    {item.isActive === false ? (
                      <StatusPill status="INACTIVE" />
                    ) : item.isAvailable ? (
                      <Pill tone="good" icon="check">
                        Can be ordered
                      </Pill>
                    ) : (
                      <Pill tone="warning" icon="alert">
                        Not available
                      </Pill>
                    )}
                  </td>
                  <td>
                    <div className="button-row table-actions">
                      <Button variant="secondary" onClick={() => beginEdit(item)}>
                        Edit
                      </Button>
                      <RowMenu
                        label={`More for ${item.name}`}
                        items={
                          item.isActive === false
                            ? [
                                {
                                  label: 'Reactivate',
                                  onSelect: () => void toggleAvailability(item),
                                },
                              ]
                            : [
                                {
                                  label: item.isAvailable
                                    ? 'Mark as not available'
                                    : 'Mark as available',
                                  onSelect: () => void toggleAvailability(item),
                                },
                                {
                                  label: 'Deactivate',
                                  danger: true,
                                  onSelect: () => {
                                    setError('');
                                    setRemoving(item);
                                  },
                                },
                              ]
                        }
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ) : (
          <Empty icon="search" title="No dishes found" />
        )}
      </Card>
      {formOpen && (
        <Modal title={editId ? 'Edit dish' : 'Add a dish'} onClose={resetForm}>
          <form className="form-stack" onSubmit={(e) => void save(e)}>
            <Field label="Food location">
              <Select
                required
                value={form.foodLocationId}
                onChange={(e) => setForm({ ...form, foodLocationId: e.target.value })}
              >
                {locations
                  .filter((l) => l.isActive)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Name">
              <Input
                required
                maxLength={200}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Chicken meal"
              />
            </Field>
            <Field label="Description">
              <Textarea
                rows={2}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="What is included?"
              />
            </Field>
            <div className="form-row">
              <Field label="Category">
                <Input
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  placeholder="lunch"
                />
              </Field>
              <Field label="Price (৳)">
                <Input
                  required
                  min="0.01"
                  step="0.01"
                  type="number"
                  value={form.priceTaka}
                  onChange={(e) => setForm({ ...form, priceTaka: e.target.value })}
                  placeholder="150.00"
                />
              </Field>
            </div>
            <label className="check-line">
              <input
                type="checkbox"
                checked={form.isAvailable}
                onChange={(e) => setForm({ ...form, isAvailable: e.target.checked })}
              />{' '}
              Can be ordered now
            </label>
            {editId && (
              <label className="check-line">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                />{' '}
                On the menu
              </label>
            )}
            <DialogButtons
              error={error}
              busy={busy}
              blocked={!locations.some((l) => l.isActive && String(l.id) === form.foodLocationId)}
              label={editId ? 'Save changes' : 'Add dish'}
              onCancel={resetForm}
            />
          </form>
        </Modal>
      )}
      {removing && (
        <Modal title={`Deactivate ${removing.name}?`} onClose={() => setRemoving(undefined)}>
          <p>
            Teachers no longer see it on the menu. Orders already placed keep it, and you can
            reactivate it later.
          </p>
          <DialogButtons
            error={error}
            busy={busy}
            danger
            label="Deactivate"
            onCancel={() => setRemoving(undefined)}
            onConfirm={() => void deactivate(removing)}
          />
        </Modal>
      )}
    </>
  );
}
