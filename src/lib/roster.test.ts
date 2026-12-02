import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeClassCourseScope,
  filterAndRankStudents,
  filterEligibleStudentsForClass,
  filterRosterStudents,
  findExactStudentMatch,
  formatStudentLabel,
  getStudentInlineCompletion,
  isStudentEligibleForClass,
  StudentSuggestionInput,
} from './roster';

const SAMPLE_STUDENTS: StudentSuggestionInput[] = [
  {
    id: 'stu-2',
    identifier: '2026-0102',
    fullName: 'Santos, Maria',
    email: 'maria.santos@veritas.edu',
    departmentId: 'dept-it',
    courseCode: 'BSIT',
    yearLevel: 3,
  },
  {
    id: 'stu-1',
    identifier: '2026-0101',
    fullName: 'Abadiez, Jhony Jon',
    email: 'jhony.abadiez@veritas.edu',
    departmentId: 'dept-it',
    courseCode: 'BSIT',
    yearLevel: 4,
  },
  {
    id: 'stu-3',
    identifier: '2026-0205',
    fullName: 'Reyes, Marco',
    email: 'marco.reyes@veritas.edu',
    departmentId: 'dept-crim',
    courseCode: 'BSCRIM',
    yearLevel: 1,
  },
  {
    id: 'stu-4',
    identifier: '2026-0301',
    fullName: 'Dela Cruz, Santino',
    email: 'santino.delacruz@veritas.edu',
    departmentId: 'dept-rt',
    courseCode: 'BSRT',
    yearLevel: 2,
  },
];

const DEPARTMENTS = [
  { id: 'dept-it', code: 'BSIT', name: 'Information Technology' },
  { id: 'dept-crim', code: 'BSCRIM', name: 'Criminology' },
  { id: 'dept-rt', code: 'BSRT', name: 'Radiologic Technology' },
];

test('formatStudentLabel renders ID - FullName canonically', () => {
  assert.equal(
    formatStudentLabel(SAMPLE_STUDENTS[1]),
    '2026-0101 - Abadiez, Jhony Jon'
  );
});

test('filterAndRankStudents sorts by identifier when query is empty and prioritizes prefix matches', () => {
  const emptyRanked = filterAndRankStudents(SAMPLE_STUDENTS, '');
  assert.deepEqual(
    emptyRanked.map((s) => s.id),
    ['stu-1', 'stu-2', 'stu-3', 'stu-4']
  );

  const namePrefixRanked = filterAndRankStudents(SAMPLE_STUDENTS, 'Sant');
  assert.deepEqual(
    namePrefixRanked.map((s) => s.id),
    ['stu-2', 'stu-4']
  );

  const idRanked = filterAndRankStudents(SAMPLE_STUDENTS, '2026-01');
  assert.deepEqual(
    idRanked.map((s) => s.id),
    ['stu-1', 'stu-2']
  );

  const emailRanked = filterAndRankStudents(SAMPLE_STUDENTS, 'marco.reyes');
  assert.deepEqual(
    emailRanked.map((s) => s.id),
    ['stu-3']
  );
});

test('findExactStudentMatch resolves full label, reversed label, identifier, and unique fullName', () => {
  assert.equal(
    findExactStudentMatch(SAMPLE_STUDENTS, '2026-0102 - Santos, Maria')?.id,
    'stu-2'
  );
  assert.equal(
    findExactStudentMatch(SAMPLE_STUDENTS, 'Santos, Maria - 2026-0102')?.id,
    'stu-2'
  );
  assert.equal(
    findExactStudentMatch(SAMPLE_STUDENTS, '2026-0205')?.id,
    'stu-3'
  );
  assert.equal(
    findExactStudentMatch(SAMPLE_STUDENTS, 'abadiez, jhony jon')?.id,
    'stu-1'
  );
  assert.equal(
    findExactStudentMatch(SAMPLE_STUDENTS, 'Sant'),
    null
  );

  const duplicateNames: StudentSuggestionInput[] = [
    ...SAMPLE_STUDENTS,
    { id: 'stu-5', identifier: '2026-0999', fullName: 'Santos, Maria' },
  ];
  assert.equal(
    findExactStudentMatch(duplicateNames, 'Santos, Maria'),
    null
  );
  assert.equal(
    findExactStudentMatch(duplicateNames, '2026-0999 - Santos, Maria')?.id,
    'stu-5'
  );
});

test('getStudentInlineCompletion provides Java-caret inline completion and selection bounds', () => {
  const idCompletion = getStudentInlineCompletion(SAMPLE_STUDENTS, '2026-010');
  assert.ok(idCompletion);
  assert.equal(idCompletion.student.id, 'stu-1');
  assert.equal(idCompletion.completedText, '2026-0101 - Abadiez, Jhony Jon');
  assert.equal(idCompletion.selectionStart, 8);
  assert.equal(
    idCompletion.completedText.slice(
      idCompletion.selectionStart,
      idCompletion.selectionEnd
    ),
    '1 - Abadiez, Jhony Jon'
  );

  const nameCompletion = getStudentInlineCompletion(SAMPLE_STUDENTS, 'sant');
  assert.ok(nameCompletion);
  assert.equal(nameCompletion.student.id, 'stu-2');
  assert.equal(nameCompletion.completedText, 'santos, Maria - 2026-0102');
  assert.equal(nameCompletion.selectionStart, 4);
  assert.equal(
    nameCompletion.completedText.slice(
      nameCompletion.selectionStart,
      nameCompletion.selectionEnd
    ),
    'os, Maria - 2026-0102'
  );

  assert.equal(getStudentInlineCompletion(SAMPLE_STUDENTS, '   '), null);
  assert.equal(getStudentInlineCompletion(SAMPLE_STUDENTS, 'Jhony'), null);
});

test('course-restricted subject blocks students from other courses while cross-course specific subject allows selected courses only', () => {
  const restrictedCtx = {
    classDepartmentId: 'dept-it',
    sectionDepartmentId: 'dept-it',
    subject: {
      code: 'IT 305',
      departmentId: 'dept-it',
      allowCrossCourse: false,
      allowedDepartmentIds: [],
    },
  };

  assert.deepEqual(
    filterEligibleStudentsForClass(SAMPLE_STUDENTS, restrictedCtx).map((s) => s.id),
    ['stu-2', 'stu-1']
  );
  assert.equal(isStudentEligibleForClass(SAMPLE_STUDENTS[2], restrictedCtx), false);
  assert.equal(
    describeClassCourseScope(restrictedCtx, DEPARTMENTS).label,
    'BSIT Only'
  );

  const crossCourseCtx = {
    classDepartmentId: 'dept-it',
    sectionDepartmentId: 'dept-it',
    subject: {
      code: 'GE 104',
      departmentId: 'dept-it',
      allowCrossCourse: true,
      allowedDepartmentIds: ['dept-crim'],
    },
  };

  assert.deepEqual(
    filterEligibleStudentsForClass(SAMPLE_STUDENTS, crossCourseCtx).map((s) => s.id),
    ['stu-2', 'stu-1', 'stu-3']
  );
  assert.equal(isStudentEligibleForClass(SAMPLE_STUDENTS[2], crossCourseCtx), true);
  assert.equal(isStudentEligibleForClass(SAMPLE_STUDENTS[3], crossCourseCtx), false);
  const scope = describeClassCourseScope(crossCourseCtx, DEPARTMENTS);
  assert.equal(scope.allowsOtherCourses, true);
  assert.equal(scope.label, 'Open to BSIT, BSCRIM');
});

test('filterRosterStudents filters enrolled students by name, ID, RFID, email, course, and masterlist #', () => {
  const roster = [
    {
      enrollment: { masterlistNo: 1 },
      student: {
        id: 's1',
        identifier: '2026-0101',
        fullName: 'Abadiez, Jhony Jon',
        email: 'abadiez.jhony@student.veritas.edu',
        rfid: 'RFID-2026-0101',
        departmentId: 'dept-it',
        yearLevel: 3,
      },
    },
    {
      enrollment: { masterlistNo: 2 },
      student: {
        id: 's2',
        identifier: '2026-0102',
        fullName: 'Santos, Maria',
        email: 'santos.maria@student.veritas.edu',
        rfid: null,
        departmentId: 'dept-it',
        yearLevel: 4,
      },
    },
    {
      enrollment: { masterlistNo: 3 },
      student: {
        id: 's3',
        identifier: '2026-0301',
        fullName: 'Alocillo, Fretchie A.',
        email: 'fretchie.alocillo@student.veritas.edu',
        rfid: 'RFID-2026-0301',
        departmentId: 'dept-crim',
        yearLevel: 1,
      },
    },
  ];

  const deptMap = new Map([
    ['dept-it', 'BSIT'],
    ['dept-crim', 'BSCRIM'],
  ]);

  // Empty query returns all
  assert.equal(filterRosterStudents(roster, '').length, 3);
  assert.equal(filterRosterStudents(roster, '   ').length, 3);

  // Search by name
  assert.deepEqual(
    filterRosterStudents(roster, 'Abadiez', { deptCodeById: deptMap }).map((r) => r.student.identifier),
    ['2026-0101']
  );

  // Search by student ID
  assert.deepEqual(
    filterRosterStudents(roster, '0102', { deptCodeById: deptMap }).map((r) => r.student.identifier),
    ['2026-0102']
  );

  // Search by RFID
  assert.deepEqual(
    filterRosterStudents(roster, 'RFID-2026-0301', { deptCodeById: deptMap }).map((r) => r.student.identifier),
    ['2026-0301']
  );

  // Search by course code
  assert.deepEqual(
    filterRosterStudents(roster, 'BSCRIM', { deptCodeById: deptMap }).map((r) => r.student.identifier),
    ['2026-0301']
  );

  // Search by email prefix
  assert.deepEqual(
    filterRosterStudents(roster, 'fretchie', { deptCodeById: deptMap }).map((r) => r.student.identifier),
    ['2026-0301']
  );

  // Search by masterlist number with # prefix
  assert.deepEqual(
    filterRosterStudents(roster, '#3', { deptCodeById: deptMap }).map((r) => r.student.identifier),
    ['2026-0301']
  );

  // Search by year level
  assert.deepEqual(
    filterRosterStudents(roster, 'Year 4', { deptCodeById: deptMap }).map((r) => r.student.identifier),
    ['2026-0102']
  );

  // Non-matching query
  assert.equal(filterRosterStudents(roster, 'nonexistent query').length, 0);
});

