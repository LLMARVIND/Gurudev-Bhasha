import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../src/components/SevakManualAttendancePage.tsx', import.meta.url), 'utf8');
const migration = await readFile(new URL('../supabase/migrations/20261019000100_add_sevaks_meeting_and_mixed_seva_attendance_types.sql', import.meta.url), 'utf8');

test('manual attendance keeps the existing workflow and exposes all five readable session names', () => {
  for (const [type, label] of [
    ['MORNING_SADHANA', 'Morning Sadhana'],
    ['SEVA', 'Seva'],
    ['SATSANG', 'Night Satsang'],
    ['SEVAKS_MEETING', 'Sevaks Meeting'],
    ['MIXED_SEVA', 'Mixed Seva'],
  ]) {
    assert.match(page, new RegExp(`type: '${type}', label: '${label}'`));
  }
  for (const workflowText of [
    'Attendance date', 'Present', 'Absent', 'Identity check', 'Verify profile',
    'Attendance status', 'Record attendance & next Sevak',
  ]) assert.ok(page.includes(workflowText), `expected existing workflow step: ${workflowText}`);
  assert.match(page, /attendance_type: attendanceType/);
  assert.match(page, /\.eq\('attendance_type', attendanceType\)/);
});

test('attendance type migration only expands the existing check constraint', () => {
  assert.match(migration, /DROP CONSTRAINT IF EXISTS sevak_attendance_type_check/);
  for (const type of ['MORNING_SADHANA', 'SEVA', 'SATSANG', 'SEVAKS_MEETING', 'MIXED_SEVA']) {
    assert.ok(migration.includes(`'${type}'`), `migration must continue allowing ${type}`);
  }
  assert.doesNotMatch(migration, /DROP TABLE|DELETE FROM|TRUNCATE|DROP POLICY|CREATE POLICY/i);
});
