import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_KEY, PASSWORD, TestApi, type Account } from '../helpers/api.js';
import { closePool, query, truncateAll } from '../helpers/database.js';

const NEW_PASSWORD = 'AnotherPass456!';

const api = new TestApi();
let admin: Account;
let staff: Account;
let teacher: Account;

beforeAll(async () => {
  await truncateAll();
  admin = await api.createAccount('admin@acc.test', 'ADMIN', 'Rahima Khatun');
  staff = await api.createAccount('staff@acc.test', 'STAFF', 'Karim Mia');
  teacher = await api.createAccount('teacher@acc.test', 'TEACHER', 'Nusrat Jahan');
});

afterAll(async () => {
  await truncateAll();
  await api.db.end();
  await closePool();
});

function register(as: Account | null, body: object) {
  return api.call(as, 'post', '/auth/register', {
    fullName: 'New Person',
    password: PASSWORD,
    ...body,
  });
}

describe('one email, one account', () => {
  it('tells an administrator which account already uses the address, whatever its role', async () => {
    const created = await register(admin, { email: ' STAFF@acc.test ', role: 'TEACHER' });
    expect(created.status).toBe(409);
    expect(created.body.error.message).toContain('a staff account: Karim Mia');

    const edited = await api.call(admin, 'patch', `/staff/users/${teacher.id}`, {
      email: 'Staff@ACC.test',
    });
    expect(edited.status).toBe(409);
    expect(edited.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
    expect(edited.body.error.message).toContain('Karim Mia');
  });

  it('does not reveal the holder to somebody who is not signed in', async () => {
    const response = await register(null, {
      email: 'staff@acc.test',
      role: 'ADMIN',
      adminKey: ADMIN_KEY,
    });
    expect(response.status).toBe(409);
    expect(response.body.error.message).not.toMatch(/Karim|staff account/);
  });

  it('lets only one of two simultaneous edits take an address', async () => {
    const people = [
      await api.createAccount('race1@acc.test', 'TEACHER'),
      await api.createAccount('race2@acc.test', 'STAFF'),
    ];
    const responses = await Promise.all(
      people.map((person) =>
        api.call(admin, 'patch', `/staff/users/${person.id}`, { email: 'Wanted@acc.test' }),
      ),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await query(`SELECT id FROM users WHERE email = 'wanted@acc.test'`)).toHaveLength(1);
  });

  it('allows two people to share a name', async () => {
    const response = await register(admin, {
      fullName: 'Karim Mia',
      email: 'other-karim@acc.test',
      role: 'TEACHER',
    });
    expect(response.status).toBe(201);
  });
});

describe('who may create accounts', () => {
  it('refuses teacher and staff sign-up, even with the admin key', async () => {
    for (const role of ['TEACHER', 'STAFF', undefined]) {
      const response = await register(null, {
        email: 'sneaky@acc.test',
        role,
        adminKey: ADMIN_KEY,
      });
      expect(response.status).toBe(403);
    }
    expect(await query(`SELECT id FROM users WHERE email = 'sneaky@acc.test'`)).toHaveLength(0);
  });

  it('lets an administrator create teacher and staff accounts', async () => {
    for (const role of ['TEACHER', 'STAFF']) {
      const response = await register(admin, { email: `made-${role}@acc.test`, role });
      expect(response.status).toBe(201);
      expect(response.body.data).toMatchObject({ role, mustChangePassword: true });
    }
  });

  it('refuses staff and teachers', async () => {
    for (const person of [staff, teacher]) {
      const response = await register(person, { email: 'by-staff@acc.test' });
      expect(response.status).toBe(403);
    }
  });
});

describe('editing an account', () => {
  it('keeps the person signed in when only their details change', async () => {
    const response = await api.call(admin, 'patch', `/staff/users/${teacher.id}`, {
      fullName: 'Nusrat Jahan Mim',
      designation: 'Lecturer',
    });
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      fullName: 'Nusrat Jahan Mim',
      designation: 'Lecturer',
    });
    const me = await api.call(teacher, 'get', '/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.fullName).toBe('Nusrat Jahan Mim');
    expect(me.body.data.createdAt).toBe(response.body.data.createdAt);
  });

  it('stores, shows, clears and checks a phone number', async () => {
    const change = (phone: unknown) =>
      api.call(admin, 'patch', `/staff/users/${staff.id}`, { phone });

    const saved = await change(' 01712-345678 ');
    expect(saved.status).toBe(200);
    expect(saved.body.data.phone).toBe('01712-345678');
    expect((await api.call(staff, 'get', '/auth/me')).body.data.phone).toBe('01712-345678');

    // Another change leaves the number alone.
    const renamed = await api.call(admin, 'patch', `/staff/users/${staff.id}`, {
      designation: 'Meal assistant',
    });
    expect(renamed.body.data.phone).toBe('01712-345678');

    for (const wrong of ['call me', '12', 1712345678, '+', '01712-345678-01712-345678']) {
      expect((await change(wrong)).status).toBe(400);
    }
    expect((await change('')).body.data.phone).toBeNull();
  });

  it('takes a phone number when the account is created', async () => {
    const created = await register(admin, {
      email: 'phone@acc.test',
      role: 'STAFF',
      phone: '+8801712345678',
    });
    expect(created.status).toBe(201);
    expect(created.body.data.phone).toBe('+8801712345678');
    const refused = await register(admin, { email: 'phone2@acc.test', phone: 'none' });
    expect(refused.status).toBe(400);
  });

  it('ends every session at once on deactivation, and they stay ended afterwards', async () => {
    const person = await api.createAccount('leaver@acc.test', 'STAFF');
    await api.call(admin, 'patch', `/staff/users/${person.id}`, { isActive: false });
    expect((await api.call(person, 'get', '/auth/me')).status).toBe(401);
    await api.call(admin, 'patch', `/staff/users/${person.id}`, { isActive: true });
    expect((await api.call(person, 'get', '/auth/me')).status).toBe(401);
    expect(await api.signIn(person.email)).toBeTruthy();
  });

  it('refuses to delete an account that has records and removes an unused one', async () => {
    const used = await api.createAccount('used@acc.test', 'TEACHER');
    await query(
      `INSERT INTO budget_ledger (teacher_id, year, month, entry_type, amount_minor, reason, created_by)
       VALUES ($1, 2090, 1, 'topup', 100, 'x', $1)`,
      [used.id],
    );
    const refused = await api.call(admin, 'delete', `/staff/users/${used.id}`);
    expect(refused.status).toBe(422);
    expect(refused.body.error.message).toContain('Deactivate');
    // The refusal must not have signed them out either.
    expect((await api.call(used, 'get', '/auth/me')).status).toBe(200);

    const unused = await api.createAccount('unused@acc.test', 'TEACHER');
    expect((await api.call(admin, 'delete', `/staff/users/${unused.id}`)).status).toBe(200);
  });

  it('always leaves an administrator when two remove each other at once', async () => {
    for (let round = 0; round < 3; round += 1) {
      const second = await api.createAccount(`admin${round}@acc.test`, 'ADMIN');
      const responses = await Promise.all([
        api.call(admin, 'patch', `/staff/users/${second.id}`, { isActive: false }),
        api.call(second, 'patch', `/staff/users/${admin.id}`, { isActive: false }),
      ]);
      expect(responses.filter((r) => r.status === 200)).toHaveLength(1);
      expect(await query(`SELECT id FROM users WHERE role = 'ADMIN' AND is_active`)).toHaveLength(
        1,
      );
      if (responses[1].status === 200) {
        await api.call(second, 'patch', `/staff/users/${admin.id}`, { isActive: true });
        admin = { ...admin, token: await api.signIn(admin.email) };
        await api.call(admin, 'patch', `/staff/users/${second.id}`, { isActive: false });
      }
    }
  });
});

describe('passwords', () => {
  it('changes the password, ends other sessions and keeps this one going', async () => {
    const person = await api.createAccount('changer@acc.test', 'TEACHER');
    const otherDevice = await api.signIn(person.email);

    const wrong = await api.call(person, 'post', '/auth/password', {
      currentPassword: 'NotMyPassword1!',
      newPassword: NEW_PASSWORD,
    });
    expect(wrong.status).toBe(400);

    const changed = await api.call(person, 'post', '/auth/password', {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(changed.status).toBe(200);
    expect((await api.call(otherDevice, 'get', '/auth/me')).status).toBe(401);
    expect((await api.call(person, 'get', '/auth/me')).status).toBe(401);
    const fresh = changed.body.data.accessToken as string;
    expect((await api.call(fresh, 'get', '/auth/me')).status).toBe(200);
    await api.signIn(person.email, NEW_PASSWORD);
  });

  it('makes the user replace a password an administrator set before anything else', async () => {
    const person = await api.createAccount('forgot@acc.test', 'TEACHER');
    const reset = await api.call(admin, 'post', `/staff/users/${person.id}/password`, {
      password: 'TemporaryPass1!',
    });
    expect(reset.status).toBe(200);
    expect((await api.call(person, 'get', '/auth/me')).status).toBe(401);

    const token = await api.signIn(person.email, 'TemporaryPass1!');
    const blocked = await api.call(token, 'get', '/teacher/budget');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await api.call(token, 'get', '/auth/me')).body.data.mustChangePassword).toBe(true);

    const changed = await api.call(token, 'post', '/auth/password', {
      currentPassword: 'TemporaryPass1!',
      newPassword: NEW_PASSWORD,
    });
    const fresh = changed.body.data.accessToken as string;
    expect((await api.call(fresh, 'get', '/teacher/budget')).status).toBe(200);
  });

  it('is reset only by an administrator, and not on their own account', async () => {
    const body = { password: 'TemporaryPass1!' };
    const path = (id: number) => `/staff/users/${id}/password`;
    expect((await api.call(staff, 'post', path(teacher.id), body)).status).toBe(403);
    expect((await api.call(admin, 'post', path(admin.id), body)).status).toBe(422);
  });

  it('stops guessing the current password', async () => {
    const person = await api.createAccount('guessed@acc.test', 'TEACHER');
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const response = await api.call(person, 'post', '/auth/password', {
        currentPassword: `Guess${i}Password!`,
        newPassword: NEW_PASSWORD,
      });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([400, 400, 400, 400, 400, 429]);
  });
});
