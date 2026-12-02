import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHistoricalClassSummary,
  filterHistoricalClassRecords,
  HistoricalClassRecordSummary,
  isInActiveTerm,
  sortHistoricalTerms,
} from './history';
import { ClassAssignment, Department, Room, Section, Subject, UserAccount } from '../types/academic';

const baseSettings = {
  academicYear: '2026-2027',
  semester: '1st Semester',
  passingGrade: 75,
};

function makeClass(id: string, academicYear: string, semester: string): ClassAssignment {
  const maxCfg = { qaMax: 45, profMax: 0, attMax: 3, attitudeMax: 12, examMax: 45 };
  return {
    id,
    departmentId: 'dept-it',
    subjectId: 'sub-ads',
    sectionId: 'sec-it3a',
    roomId: 'rm-lab2',
    scheduleSlot: 'Mon / Wed 1:00 PM - 2:30 PM',
    teacherId: 'usr-tch-1',
    academicYear,
    semester,
    componentWeights: { qa: 30, attendance: 20, exam: 50 },
    periodWeights: { Prelim: 20, Premid: 20, Midterm: 20, Prefinal: 20, Final: 20 },
    periodMaxScores: {
      Prelim: { ...maxCfg },
      Premid: { ...maxCfg },
      Midterm: { ...maxCfg },
      Prefinal: { ...maxCfg },
      Final: { ...maxCfg },
    },
    releases: { Prelim: true, Premid: true, Midterm: true, Prefinal: true, Final: true },
  };
}

test('isInActiveTerm matches academic year and semester case-insensitively with trimming', () => {
  assert.equal(isInActiveTerm({ academicYear: ' 2026-2027 ', semester: '1st semester' }, baseSettings), true);
  assert.equal(isInActiveTerm({ academicYear: '2025-2026', semester: '2nd Semester' }, baseSettings), false);
  assert.equal(isInActiveTerm({ academicYear: '2026-2027', semester: '2nd Semester' }, baseSettings), false);
});

test('sortHistoricalTerms orders terms newest first and marks active term', () => {
  const terms = sortHistoricalTerms(
    [
      { academicYear: '2025-2026', semester: '1st Semester', isActiveTerm: false },
      { academicYear: '2025-2026', semester: '2nd Semester', isActiveTerm: false },
      { academicYear: '2026-2027', semester: '1st Semester', isActiveTerm: true },
      { academicYear: '2025-2026', semester: '2nd Semester', isActiveTerm: false },
    ],
    baseSettings
  );

  assert.equal(terms.length, 3);
  assert.deepEqual(
    terms.map((t) => `${t.academicYear}|${t.semester}|${t.isActive}|${t.classCount}`),
    [
      '2026-2027|1st Semester|true|1',
      '2025-2026|2nd Semester|false|2',
      '2025-2026|1st Semester|false|1',
    ]
  );
});

test('buildHistoricalClassSummary computes pass/fail/inc counts and class average', () => {
  const dept: Department = { id: 'dept-it', code: 'BSIT', name: 'BS Information Technology' };
  const subject: Subject = { id: 'sub-ads', code: 'IT 305', title: 'App Dev', units: 3, departmentId: 'dept-it' };
  const section: Section = { id: 'sec-it3a', name: 'BSIT 3A', yearLevel: 3, departmentId: 'dept-it' };
  const room: Room = { id: 'rm-lab2', name: 'Computer Lab 2', capacity: 40, building: 'Tech Center' };
  const teacher: Pick<UserAccount, 'id' | 'fullName' | 'identifier'> = {
    id: 'usr-tch-1',
    fullName: 'Prof. Adrian Ramos',
    identifier: 'TCH-2026-01',
  };
  const students: UserAccount[] = [
    { id: 'stu-1', email: 's1@v.edu', fullName: 'Abadiez, Jhony Jon', role: 'student', departmentId: 'dept-it', identifier: '2026-0102', active: true, createdAt: '' },
    { id: 'stu-2', email: 's2@v.edu', fullName: 'Cabahug, Ryan', role: 'student', departmentId: 'dept-it', identifier: '2026-0107', active: true, createdAt: '' },
  ];

  const cls = makeClass('cls-h1', '2025-2026', '2nd Semester');
  const summary = buildHistoricalClassSummary({
    classAssignment: cls,
    department: dept,
    subject,
    section,
    room,
    teacher,
    enrollments: [
      { id: 'e1', classId: cls.id, studentId: 'stu-1', masterlistNo: 1, enrolledAt: '' },
      { id: 'e2', classId: cls.id, studentId: 'stu-2', masterlistNo: 2, enrolledAt: '' },
    ],
    students,
    grades: [
      { id: 'g1', classId: cls.id, studentId: 'stu-1', period: 'Prelim', qaScore: 40, profScore: 0, attScore: 3, attitudeScore: 10, examScore: 40, adjustment: 0, updatedAt: '' },
      { id: 'g2', classId: cls.id, studentId: 'stu-2', period: 'Prelim', qaScore: 20, profScore: 0, attScore: 0, attitudeScore: 2, examScore: 20, adjustment: 0, updatedAt: '' },
    ],
    incRecords: [
      {
        classId: cls.id,
        studentId: 'stu-1',
        permit: true,
        permits: { Prelim: true, Premid: true, Midterm: true, Prefinal: true, Final: true },
        incStatus: 'PASSED',
        completionStatus: true,
        dateComplied: '2026-03-20',
        finalAdjustment: 0,
      },
      {
        classId: cls.id,
        studentId: 'stu-2',
        permit: false,
        permits: { Prelim: true, Premid: true, Midterm: false, Prefinal: false, Final: false },
        incStatus: 'INCOMPLETE',
        completionStatus: false,
        dateComplied: '',
        finalAdjustment: 0,
      },
    ],
    activities: [],
    sessions: [],
    settings: baseSettings,
  });

  assert.equal(summary.isActiveTerm, false);
  assert.equal(summary.studentCount, 2);
  assert.equal(summary.incompleteCount, 1);
  assert.equal(summary.passedCount + summary.failedCount, 1);
  assert.equal(summary.releasedPeriods.length, 5);
  assert.ok(typeof summary.classAverage === 'number');
});

test('filterHistoricalClassRecords scopes past vs all terms and highlights searched students', () => {
  const sampleRecords: HistoricalClassRecordSummary[] = [
    {
      classId: 'cls-active',
      academicYear: '2026-2027',
      semester: '1st Semester',
      isActiveTerm: true,
      departmentId: 'dept-it',
      departmentCode: 'BSIT',
      departmentName: 'BS Information Technology',
      subjectId: 'sub-sam',
      subjectCode: 'IT 401',
      subjectTitle: 'Systems Administration',
      units: 3,
      sectionId: 'sec-it4a',
      sectionName: 'BSIT 4A',
      yearLevel: 4,
      roomId: 'rm-302',
      roomName: 'Room 302',
      building: 'Tech Center',
      teacherId: 'usr-tch-1',
      teacherName: 'Prof. Adrian Ramos',
      teacherIdentifier: 'TCH-2026-01',
      scheduleSlot: 'Mon / Wed 10:00 AM - 11:30 AM',
      studentCount: 1,
      passedCount: 1,
      failedCount: 0,
      incompleteCount: 0,
      droppedCount: 0,
      classAverage: 90,
      releasedPeriods: ['Prelim'],
      sessionCount: 3,
      activityCount: 3,
      students: [
        {
          studentId: 'usr-stu-01',
          identifier: '2026-0102',
          fullName: 'Abadiez, Jhony Jon',
          finalGrade: 90,
          remarks: 'Passed',
          incStatus: 'PASSED',
        },
      ],
    },
    {
      classId: 'cls-hist-1',
      academicYear: '2025-2026',
      semester: '2nd Semester',
      isActiveTerm: false,
      departmentId: 'dept-it',
      departmentCode: 'BSIT',
      departmentName: 'BS Information Technology',
      subjectId: 'sub-ads',
      subjectCode: 'IT 305',
      subjectTitle: 'Application Development',
      units: 3,
      sectionId: 'sec-it3a',
      sectionName: 'BSIT 3A',
      yearLevel: 3,
      roomId: 'rm-lab2',
      roomName: 'Computer Lab 2',
      building: 'Tech Center',
      teacherId: 'usr-tch-1',
      teacherName: 'Prof. Adrian Ramos',
      teacherIdentifier: 'TCH-2026-01',
      scheduleSlot: 'Mon / Wed 1:00 PM - 2:30 PM',
      studentCount: 2,
      passedCount: 1,
      failedCount: 0,
      incompleteCount: 1,
      droppedCount: 0,
      classAverage: 86.5,
      releasedPeriods: ['Prelim', 'Premid', 'Midterm', 'Prefinal', 'Final'],
      sessionCount: 5,
      activityCount: 4,
      students: [
        {
          studentId: 'usr-stu-01',
          identifier: '2026-0102',
          fullName: 'Abadiez, Jhony Jon',
          finalGrade: 91,
          remarks: 'Passed',
          incStatus: 'PASSED',
        },
        {
          studentId: 'usr-stu-06',
          identifier: '2026-0107',
          fullName: 'Cabahug, Ryan',
          finalGrade: 82,
          remarks: 'Passed',
          incStatus: 'INCOMPLETE',
        },
      ],
    },
    {
      classId: 'cls-hist-2',
      academicYear: '2025-2026',
      semester: '1st Semester',
      isActiveTerm: false,
      departmentId: 'dept-crim',
      departmentCode: 'BSCRIM',
      departmentName: 'BS Criminology',
      subjectId: 'sub-crimlaw',
      subjectCode: 'CRIM 102',
      subjectTitle: 'Introduction to Criminology',
      units: 3,
      sectionId: 'sec-crim1b',
      sectionName: 'BSCRIM 1B',
      yearLevel: 1,
      roomId: 'rm-5',
      roomName: 'Room 5',
      building: 'Main Academic Hall',
      teacherId: 'usr-tch-2',
      teacherName: 'Prof. Lorna Santos',
      teacherIdentifier: 'TCH-2026-02',
      scheduleSlot: 'Tue / Thu 8:00 AM - 9:30 AM',
      studentCount: 1,
      passedCount: 1,
      failedCount: 0,
      incompleteCount: 0,
      droppedCount: 0,
      classAverage: 88,
      releasedPeriods: ['Prelim', 'Premid', 'Midterm', 'Prefinal', 'Final'],
      sessionCount: 4,
      activityCount: 3,
      students: [
        {
          studentId: 'usr-stu-c1',
          identifier: '2026-0201',
          fullName: 'Bautista, Miguel R.',
          finalGrade: 88,
          remarks: 'Passed',
          incStatus: 'PASSED',
        },
      ],
    },
  ];

  const pastOnly = filterHistoricalClassRecords(sampleRecords, {
    scope: 'past',
    academicYear: 'all',
    semester: 'all',
    departmentId: 'all',
    searchQuery: '',
  });
  assert.deepEqual(pastOnly.map((x) => x.record.classId), ['cls-hist-1', 'cls-hist-2']);

  const studentMatch = filterHistoricalClassRecords(sampleRecords, {
    scope: 'past',
    academicYear: 'all',
    semester: 'all',
    departmentId: 'all',
    searchQuery: 'Abadiez',
  });
  assert.equal(studentMatch.length, 1);
  assert.equal(studentMatch[0].record.classId, 'cls-hist-1');
  assert.equal(studentMatch[0].matchedStudents.length, 1);
  assert.equal(studentMatch[0].matchedStudents[0].identifier, '2026-0102');

  const allTermsStudentMatch = filterHistoricalClassRecords(sampleRecords, {
    scope: 'all',
    academicYear: 'all',
    semester: 'all',
    departmentId: 'all',
    searchQuery: '2026-0102',
  });
  assert.deepEqual(allTermsStudentMatch.map((x) => x.record.classId), ['cls-active', 'cls-hist-1']);

  const deptAndSemFilter = filterHistoricalClassRecords(sampleRecords, {
    scope: 'past',
    academicYear: '2025-2026',
    semester: '1st Semester',
    departmentId: 'dept-crim',
    searchQuery: '',
  });
  assert.deepEqual(deptAndSemFilter.map((x) => x.record.classId), ['cls-hist-2']);
});
