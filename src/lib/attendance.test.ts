import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCloseSessionAbsentRecords,
  isAttendanceSessionOpen,
  resolveRfidOrStudentMatch,
  summarizeSessionRollCall,
} from './attendance';
import { AttendanceRecord, UserAccount } from '../types/academic';

const students: UserAccount[] = [
  {
    id: 's1',
    email: 's1@veritas.edu',
    fullName: 'Amorado, Yvan Kirvy',
    role: 'student',
    departmentId: 'dept-it',
    identifier: '2026-0105',
    rfid: 'RF-001122',
    active: true,
    createdAt: '',
  },
  {
    id: 's2',
    email: 's2@veritas.edu',
    fullName: 'Ampo, Meljan',
    role: 'student',
    departmentId: 'dept-it',
    identifier: '2026-0106',
    rfid: null,
    active: true,
    createdAt: '',
  },
  {
    id: 's-other',
    email: 'other@veritas.edu',
    fullName: 'Other, Student',
    role: 'student',
    departmentId: 'dept-crim',
    identifier: '2026-0999',
    rfid: 'RF-999999',
    active: true,
    createdAt: '',
  },
];

test('isAttendanceSessionOpen returns true only when status is open', () => {
  assert.equal(isAttendanceSessionOpen({ status: 'open' }), true);
  assert.equal(isAttendanceSessionOpen({ status: 'closed' }), false);
  assert.equal(isAttendanceSessionOpen({}), false);
});

test('resolveRfidOrStudentMatch matches RFID case-insensitively, falls back to Student ID, and blocks unenrolled students', () => {
  const enrolled = new Set(['s1', 's2']);

  const byRfid = resolveRfidOrStudentMatch({
    allStudents: students,
    enrolledStudentIds: enrolled,
    rawCode: '  rf-001122 ',
  });
  assert.equal(byRfid.matched, true);
  assert.equal(byRfid.matchedBy, 'rfid');
  assert.equal(byRfid.student?.id, 's1');

  const byIdentifier = resolveRfidOrStudentMatch({
    allStudents: students,
    enrolledStudentIds: enrolled,
    rawCode: '2026-0106',
  });
  assert.equal(byIdentifier.matched, true);
  assert.equal(byIdentifier.matchedBy, 'identifier');
  assert.equal(byIdentifier.student?.id, 's2');

  const unenrolled = resolveRfidOrStudentMatch({
    allStudents: students,
    enrolledStudentIds: enrolled,
    rawCode: 'RF-999999',
  });
  assert.equal(unenrolled.matched, false);
  assert.equal(unenrolled.inClassRoster, false);
  assert.ok(unenrolled.error?.includes('not enrolled'));

  const unknown = resolveRfidOrStudentMatch({
    allStudents: students,
    enrolledStudentIds: enrolled,
    rawCode: 'UNKNOWN-TAG',
  });
  assert.equal(unknown.matched, false);
  assert.ok(unknown.error?.includes('No student found'));
});

test('summarizeSessionRollCall and buildCloseSessionAbsentRecords mark all unmarked students as Absent on close', () => {
  const enrolledIds = ['s1', 's2', 's3', 's4'];
  const existing: AttendanceRecord[] = [
    { sessionId: 'ses-live', studentId: 's1', status: 'Present', recordedVia: 'rfid' },
    { sessionId: 'ses-live', studentId: 's3', status: 'Late', recordedVia: 'manual' },
  ];

  const beforeClose = summarizeSessionRollCall(enrolledIds, existing);
  assert.deepEqual(beforeClose, {
    totalEnrolled: 4,
    recorded: 2,
    unmarked: 2,
    present: 1,
    late: 1,
    excused: 0,
    absent: 0,
  });

  const { absentRecords, markedAbsentStudentIds } = buildCloseSessionAbsentRecords({
    enrolledStudentIds: enrolledIds,
    existingSessionRecords: existing,
    sessionId: 'ses-live',
    nowIso: '2026-11-29T09:30:00.000Z',
  });
  assert.deepEqual(markedAbsentStudentIds, ['s2', 's4']);
  assert.equal(absentRecords.length, 2);
  assert.equal(absentRecords[0].status, 'Absent');
  assert.equal(absentRecords[0].recordedVia, 'auto_absent');

  const afterClose = summarizeSessionRollCall(enrolledIds, [...existing, ...absentRecords]);
  assert.deepEqual(afterClose, {
    totalEnrolled: 4,
    recorded: 4,
    unmarked: 0,
    present: 1,
    late: 1,
    excused: 0,
    absent: 2,
  });
});
