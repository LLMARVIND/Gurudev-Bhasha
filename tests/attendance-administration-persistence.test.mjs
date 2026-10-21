import test from 'node:test';
import assert from 'node:assert/strict';
import { createGroupLeaderAssignment, updateSevakDepartment } from '../src/utils/attendanceAdministration.mjs';

function mockSupabase({ data, error } = {}) {
  const calls = [];
  const builder = {
    update(value) { calls.push(['update', value]); return this; },
    insert(value) { calls.push(['insert', value]); return this; },
    eq(...values) { calls.push(['eq', ...values]); return this; },
    select(value) { calls.push(['select', value]); return this; },
    maybeSingle() { calls.push(['maybeSingle']); return Promise.resolve({ data, error }); },
    single() { calls.push(['single']); return Promise.resolve({ data, error }); },
  };
  return {
    calls,
    client: { from(table) { calls.push(['from', table]); return builder; } },
  };
}

test('department assignment saves and returns the persisted profile fields', async () => {
  const saved = { id: 'profile-1', department_id: 'department-2' };
  const db = mockSupabase({ data: saved });
  const result = await updateSevakDepartment(db.client, saved.id, saved.department_id);
  assert.deepEqual(result, { data: saved, error: null });
  assert.deepEqual(db.calls, [
    ['from', 'sevak_profiles'],
    ['update', { department_id: saved.department_id }],
    ['eq', 'id', saved.id],
    ['select', 'id, department_id'],
    ['maybeSingle'],
  ]);
});

test('department assignment reports RLS or database errors without success data', async () => {
  const dbError = { code: '42501', message: 'row-level security denied the update' };
  const db = mockSupabase({ data: null, error: dbError });
  const result = await updateSevakDepartment(db.client, 'profile-1', 'department-2');
  assert.deepEqual(result, { data: null, error: dbError });
});

test('group leader assignment inserts the existing role row and returns the persisted assignment', async () => {
  const saved = { id: 'assignment-1', user_id: 'user-1', department_id: 'department-2', created_at: 'now' };
  const db = mockSupabase({ data: saved });
  const result = await createGroupLeaderAssignment(db.client, saved.user_id, saved.department_id);
  assert.deepEqual(result, { data: saved, error: null });
  assert.deepEqual(db.calls, [
    ['from', 'sevak_role_assignments'],
    ['insert', { user_id: saved.user_id, role: 'group_leader', department_id: saved.department_id }],
    ['select', 'id, user_id, department_id, created_at'],
    ['single'],
  ]);
});

test('group leader assignment returns insert errors and validates required fields before database access', async () => {
  const dbError = { code: '23505', message: 'duplicate assignment' };
  const db = mockSupabase({ data: null, error: dbError });
  const failed = await createGroupLeaderAssignment(db.client, 'user-1', 'department-2');
  assert.deepEqual(failed, { data: null, error: dbError });
  const before = db.calls.length;
  const invalid = await createGroupLeaderAssignment(db.client, '', '');
  assert.equal(invalid.data, null);
  assert.match(invalid.error.message, /Choose a linked user/);
  assert.equal(db.calls.length, before);
});

test('network exceptions are reported as failed operations, never successful saves', async () => {
  const client = { from() { throw new Error('network unavailable'); } };
  const department = await updateSevakDepartment(client, 'profile-1', 'department-2');
  const assignment = await createGroupLeaderAssignment(client, 'user-1', 'department-2');
  assert.equal(department.data, null);
  assert.equal(assignment.data, null);
  assert.match(department.error.message, /network unavailable/);
  assert.match(assignment.error.message, /network unavailable/);
});
