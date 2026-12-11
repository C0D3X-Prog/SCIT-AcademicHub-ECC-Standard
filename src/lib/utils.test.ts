import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRoleLabel } from './utils';

test('formatRoleLabel maps internal teacher role key to Instructor and formats all roles', () => {
  assert.equal(formatRoleLabel('teacher'), 'Instructor');
  assert.equal(formatRoleLabel('program_head'), 'Program Head');
  assert.equal(formatRoleLabel('super_admin'), 'Super Admin');
  assert.equal(formatRoleLabel('student'), 'Student');
  assert.equal(formatRoleLabel(null), 'User');
});
