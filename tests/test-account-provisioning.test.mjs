import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BATCH_MARKER, makeTestAccountPlan, provisionTestAccounts, verifyProvisionedAccounts } from '../server/test-account-provisioning.mjs';

const sampleCsv = await readFile(new URL('../roopantaran-50-sevak-sample.csv', import.meta.url), 'utf8');
const sampleSevaks = sampleCsv.replace(/^\uFEFF/, '').split(/\r?\n/).slice(1).filter(Boolean).map((row) => {
  const [id, , , departmentName] = row.split(',').map((cell) => cell.replace(/^"|"$/g, ''));
  return { id, departmentName };
});
const sampleDepartments = [...new Set(sampleSevaks.map((sample) => sample.departmentName))];

test('test account plan defines 3 admins, 5 department leaders, and 50 sevaks from live departments', () => {
  const departments = sampleDepartments.map((name, index) => ({ id: `department-${index + 1}`, name, is_active: true }));
  const plan = makeTestAccountPlan(departments, sampleSevaks);
  assert.equal(plan.length, 58);
  assert.equal(plan.filter((account) => account.kind === 'admin').length, 3);
  assert.equal(plan.filter((account) => account.kind === 'leader').length, 5);
  assert.equal(plan.filter((account) => account.kind === 'sevak').length, 50);
  assert.equal(new Set(plan.map((account) => account.email)).size, 58);
  assert.equal(new Set(plan.filter((account) => account.mobile).map((account) => account.mobile)).size, 55);
  assert.ok(plan.every((account) => /^roopantaran\.hrms\.(admin|leader|sevak)\d+@example\.com$/.test(account.email)));
  assert.ok(plan.filter((account) => account.mobile).every((account) => /^\+[1-9]\d{6,14}$/.test(account.mobile)));
  assert.equal(new Set(plan.filter((account) => account.profileId).map((account) => account.profileId)).size, 55);
  assert.deepEqual(plan.slice(3, 8).map((account) => account.department.id), departments.slice(0, 5).map((department) => department.id));
  assert.deepEqual(plan.slice(8).map((account) => account.department.name), sampleSevaks.map((sample) => sample.departmentName));
  assert.ok(plan.slice(8).every((account) => departments.some((department) => department.id === account.department.id)));
});

test('test account setup requires five active departments and never chooses inactive departments', () => {
  assert.throws(() => makeTestAccountPlan([{ id: 'one', name: 'One', is_active: true }], sampleSevaks), /At least five active departments/);
  const departments = [...sampleDepartments.map((name, index) => ({ id: String(index), name, is_active: true })), { id: 'inactive', name: 'Inactive', is_active: false }];
  assert.ok(makeTestAccountPlan(departments, sampleSevaks).every((account) => !account.department || account.department.is_active));
  assert.throws(() => makeTestAccountPlan(departments, sampleSevaks.map((sample, index) => index === 49 ? { ...sample, departmentName: 'Inactive' } : sample)), /requires an active department named Inactive/);
});

test('final verification requires all Auth users, linked profiles, approved states, and scoped roles', async () => {
  const departments = sampleDepartments.map((name, index) => ({ id: `department-${index + 1}`, name, is_active: true }));
  const accounts = makeTestAccountPlan(departments, sampleSevaks);
  const users = accounts.map((account, index) => ({
    id: `user-${index + 1}`,
    email: account.email,
    app_metadata: { test_account_batch: BATCH_MARKER, test_account_key: account.key },
  }));
  const profiles = accounts.filter((account) => account.profileId).map((account) => {
    const user = users.find((item) => item.email === account.email);
    return { sevak_id: account.profileId, auth_user_id: user.id, department_id: account.department.id, status: 'active', approval_status: 'approved' };
  });
  const roleRows = accounts.flatMap((account) => {
    const user = users.find((item) => item.email === account.email);
    if (account.kind === 'admin') return [{ user_id: user.id, role: 'admin', department_id: null }];
    if (account.kind === 'leader') return [{ user_id: user.id, role: 'group_leader', department_id: account.department.id }];
    return [];
  });
  const userClient = {
    from(table) {
      return { select: () => table === 'sevak_profiles'
        ? { or: async () => ({ data: profiles, error: null }) }
        : Promise.resolve({ data: roleRows, error: null }) };
    },
  };
  const adminClient = { auth: { admin: { listUsers: async () => ({ data: { users }, error: null }) } } };
  assert.deepEqual(await verifyProvisionedAccounts({ userClient, adminClient, accounts }), {
    authUsers: 58, profiles: 55, linkedProfiles: 55, admins: 3, leaders: 5, sevaks: 50,
  });

  profiles[0].department_id = 'wrong-department';
  await assert.rejects(verifyProvisionedAccounts({ userClient, adminClient, accounts }), /wrong department link/);
});

test('retry reconciles existing test accounts without duplicating users, profiles, or roles', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'hrms-test-accounts-'));
  const csvPath = path.join(directory, 'credentials.csv');
  const departments = sampleDepartments.map((name, index) => ({ id: `department-${index + 1}`, name, is_active: true }));
  const state = { sevak_departments: departments, sevak_profiles: [], sevak_role_assignments: [], users: [] };
  let userSequence = 0;
  let createUserCount = 0;
  const adminClient = {
    auth: {
      admin: {
        async listUsers({ page, perPage }) {
          return { data: { users: state.users.slice((page - 1) * perPage, page * perPage) }, error: null };
        },
        async createUser(input) {
          createUserCount += 1;
          const user = { id: `user-${++userSequence}`, email: input.email, app_metadata: input.app_metadata };
          state.users.push(user);
          return { data: { user }, error: null };
        },
      },
    },
    from: (table) => makeQuery(table),
  };
  const userClient = { from: (table) => makeQuery(table) };
  function makeQuery(table) {
    const result = () => ({ data: state[table], error: null });
    const query = {
      select() { return query; },
      order: async () => result(),
      or: async () => result(),
      then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject),
      insert(payload) {
        const row = { id: `${table}-${state[table].length + 1}`, ...payload };
        state[table].push(row);
        return {
          select: () => ({ single: async () => ({ data: row, error: null }) }),
          then: (resolve, reject) => Promise.resolve({ error: null }).then(resolve, reject),
        };
      },
    };
    return query;
  }

  try {
    const args = { userClient, adminClient, csvPath, sampleCsvPath: fileURLToPath(new URL('../roopantaran-50-sevak-sample.csv', import.meta.url)) };
    const first = await provisionTestAccounts(args);
    const second = await provisionTestAccounts(args);
    assert.equal(first.completed, 58);
    assert.equal(second.completed, 58);
    assert.equal(createUserCount, 58);
    assert.equal(state.users.length, 58);
    assert.equal(state.sevak_profiles.length, 55);
    assert.equal(state.sevak_role_assignments.length, 8);
    assert.deepEqual(second.verification, { authUsers: 58, profiles: 55, linkedProfiles: 55, admins: 3, leaders: 5, sevaks: 50 });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
