import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHistoricalAttendanceReport,
  buildHistoricalChecklistReport,
  buildHistoricalClassSummary,
  filterHistoricalClassRecords,
  HistoricalClassRecordSummary,
  isInActiveTerm,
  sortHistoricalTerms,
} from './history';
import { buildClassRecordWorkbook } from './excel';
import {
  AttendanceRecord,
  AttendanceSession,
  ClassAssignment,
  ClassChecklist,
  ClassChecklistEntry,
  ClassEnrollment,
  Department,
  GRADING_PERIODS,
  GradingPeriod,
  PeriodGradeInput,
  Room,
  Section,
  Subject,
  UserAccount,
} from '../types/academic';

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

test('buildHistoricalAttendanceReport computes per-period breakdown, ignores open sessions, and filters totals by period', () => {
  const students: UserAccount[] = [
    { id: 'stu-1', email: 's1@v.edu', fullName: 'Abadiez, Jhony Jon', role: 'student', departmentId: 'dept-it', identifier: '2026-0102', active: true, createdAt: '' },
    { id: 'stu-2', email: 's2@v.edu', fullName: 'Cabahug, Ryan', role: 'student', departmentId: 'dept-it', identifier: '2026-0107', active: true, createdAt: '' },
  ];
  const enrollments: ClassEnrollment[] = [
    { id: 'e2', classId: 'cls-1', studentId: 'stu-2', masterlistNo: 2, enrolledAt: '' },
    { id: 'e1', classId: 'cls-1', studentId: 'stu-1', masterlistNo: 1, enrolledAt: '' },
  ];
  const sessions: AttendanceSession[] = [
    { id: 'ses-pre-1', classId: 'cls-1', date: '2025-08-18', period: 'Prelim', topic: 'Course Orientation', status: 'closed', createdAt: '2025-08-18T08:00:00Z' },
    { id: 'ses-pre-2', classId: 'cls-1', date: '2025-08-20', period: 'Prelim', topic: 'SDLC Basics', status: 'closed', createdAt: '2025-08-20T08:00:00Z' },
    { id: 'ses-mid-1', classId: 'cls-1', date: '2025-09-22', period: 'Midterm', topic: 'API Design', status: 'closed', createdAt: '2025-09-22T08:00:00Z' },
    { id: 'ses-open', classId: 'cls-1', date: '2025-10-05', period: 'Prefinal', topic: 'Unfinalized Draft', status: 'open', createdAt: '2025-10-05T08:00:00Z' },
  ];
  const attendanceRecords: AttendanceRecord[] = [
    { sessionId: 'ses-pre-1', studentId: 'stu-1', status: 'Present', recordedVia: 'manual' },
    { sessionId: 'ses-pre-2', studentId: 'stu-1', status: 'Late', recordedVia: 'rfid' },
    // stu-1 has no explicit record on ses-mid-1 -> defaults to Present
    { sessionId: 'ses-pre-1', studentId: 'stu-2', status: 'Absent', recordedVia: 'manual' },
    { sessionId: 'ses-pre-2', studentId: 'stu-2', status: 'Excused', recordedVia: 'manual' },
    { sessionId: 'ses-mid-1', studentId: 'stu-2', status: 'Absent', recordedVia: 'manual' },
    { sessionId: 'ses-open', studentId: 'stu-2', status: 'Absent', recordedVia: 'manual' },
  ];

  const allReport = buildHistoricalAttendanceReport({
    sessions,
    attendanceRecords,
    enrollments,
    students,
    periodFilter: 'all',
  });

  assert.equal(allReport.totalSessionCount, 3);
  assert.equal(allReport.filteredSessions.length, 3);
  assert.equal(allReport.sessionsByPeriod.Prefinal.length, 0);
  // Ordered by masterlistNo (stu-1 first, stu-2 second)
  assert.deepEqual(allReport.rows.map((r) => r.studentId), ['stu-1', 'stu-2']);

  const stu1All = allReport.rows[0];
  assert.equal(stu1All.periodBreakdown.Prelim.sessionCount, 2);
  assert.equal(stu1All.periodBreakdown.Prelim.present, 1);
  assert.equal(stu1All.periodBreakdown.Prelim.late, 1);
  assert.equal(stu1All.periodBreakdown.Prelim.ratePercent, 87.5);
  assert.equal(stu1All.periodBreakdown.Midterm.present, 1);
  assert.equal(stu1All.totals.sessionCount, 3);
  assert.equal(stu1All.totals.present, 2);
  assert.equal(stu1All.totals.late, 1);
  assert.equal(stu1All.totals.ratePercent, 91.67);

  const stu2All = allReport.rows[1];
  assert.equal(stu2All.totals.sessionCount, 3);
  assert.equal(stu2All.totals.absent, 2);
  assert.equal(stu2All.totals.excused, 1);
  assert.equal(stu2All.totals.ratePercent, 33.33);

  const prelimOnly = buildHistoricalAttendanceReport({
    sessions,
    attendanceRecords,
    enrollments,
    students,
    periodFilter: 'Prelim',
  });

  assert.equal(prelimOnly.totalSessionCount, 3);
  assert.equal(prelimOnly.filteredSessions.length, 2);
  assert.equal(prelimOnly.rows[0].totals.sessionCount, 2);
  assert.equal(prelimOnly.rows[0].totals.ratePercent, 87.5);
  assert.equal(prelimOnly.rows[1].totals.absent, 1);
  assert.equal(prelimOnly.rows[1].totals.excused, 1);
  assert.equal(prelimOnly.rows[1].totals.ratePercent, 50);

  const premidEmpty = buildHistoricalAttendanceReport({
    sessions,
    attendanceRecords,
    enrollments,
    students,
    periodFilter: 'Premid',
  });
  assert.equal(premidEmpty.filteredSessions.length, 0);
  assert.equal(premidEmpty.rows[0].totals.sessionCount, 0);
  assert.equal(premidEmpty.rows[0].totals.ratePercent, 100);
});

test('buildHistoricalChecklistReport summarizes completion rates, clamped points, notes, and period filtering', () => {
  const students: UserAccount[] = [
    { id: 'stu-1', email: 's1@v.edu', fullName: 'Abadiez, Jhony Jon', role: 'student', departmentId: 'dept-it', identifier: '2026-0102', active: true, createdAt: '' },
    { id: 'stu-2', email: 's2@v.edu', fullName: 'Cabahug, Ryan', role: 'student', departmentId: 'dept-it', identifier: '2026-0107', active: true, createdAt: '' },
  ];
  const enrollments: ClassEnrollment[] = [
    { id: 'e1', classId: 'cls-1', studentId: 'stu-1', masterlistNo: 1, enrolledAt: '' },
    { id: 'e2', classId: 'cls-1', studentId: 'stu-2', masterlistNo: 2, enrolledAt: '' },
  ];
  const checklists: ClassChecklist[] = [
    {
      id: 'chk-mid',
      classId: 'cls-1',
      title: 'Midterm Defense Rubric',
      description: 'Group architecture walkthrough',
      period: 'Midterm',
      hasPoints: true,
      maxPoints: 20,
      createdAt: '2025-09-20T09:00:00Z',
      updatedAt: '2025-09-20T09:00:00Z',
    },
    {
      id: 'chk-all',
      classId: 'cls-1',
      title: 'Lab Safety Clearance',
      description: 'Signed waiver form',
      period: 'All',
      hasPoints: false,
      maxPoints: 0,
      createdAt: '2025-08-15T09:00:00Z',
      updatedAt: '2025-08-15T09:00:00Z',
    },
    {
      id: 'chk-pre',
      classId: 'cls-1',
      title: 'Prelim Git Setup',
      description: 'Verified repository access',
      period: 'Prelim',
      hasPoints: true,
      maxPoints: 10,
      createdAt: '2025-08-22T09:00:00Z',
      updatedAt: '2025-08-22T09:00:00Z',
    },
  ];
  const checklistEntries: ClassChecklistEntry[] = [
    { checklistId: 'chk-all', studentId: 'stu-1', checked: true, points: 0, note: ' Submitted on day 1 ', updatedAt: '' },
    { checklistId: 'chk-pre', studentId: 'stu-1', checked: true, points: 15, note: 'Clamped to 10', updatedAt: '' },
    { checklistId: 'chk-mid', studentId: 'stu-1', checked: true, points: 18, note: '', updatedAt: '' },
    { checklistId: 'chk-all', studentId: 'stu-2', checked: false, points: 0, note: 'Pending signature', updatedAt: '' },
    { checklistId: 'chk-pre', studentId: 'stu-2', checked: true, points: 8, note: '', updatedAt: '' },
  ];

  const allChecklistReport = buildHistoricalChecklistReport({
    checklists,
    checklistEntries,
    enrollments,
    students,
    periodFilter: 'All',
  });

  assert.equal(allChecklistReport.allCount, 3);
  assert.deepEqual(
    allChecklistReport.filteredItems.map((i) => i.checklist.id),
    ['chk-all', 'chk-pre', 'chk-mid']
  );
  assert.equal(allChecklistReport.overallCompletionRate, 66.67);

  const prelimItem = allChecklistReport.filteredItems[1];
  assert.equal(prelimItem.completedCount, 2);
  assert.equal(prelimItem.completionRate, 100);
  // chk-pre points: 10 (clamped from 15) + 8 = 18 / 2 = 9
  assert.equal(prelimItem.totalPointsAwarded, 18);
  assert.equal(prelimItem.averagePoints, 9);

  const stu1Row = allChecklistReport.rows[0];
  assert.equal(stu1Row.completedCount, 3);
  assert.equal(stu1Row.completionRate, 100);
  assert.equal(stu1Row.earnedPoints, 28);
  assert.equal(stu1Row.totalMaxPoints, 30);
  assert.equal(stu1Row.hasAnyPointsChecklist, true);
  assert.equal(stu1Row.cellsByChecklistId['chk-all'].note, 'Submitted on day 1');
  assert.equal(stu1Row.cellsByChecklistId['chk-pre'].points, 10);

  const stu2Row = allChecklistReport.rows[1];
  assert.equal(stu2Row.completedCount, 1);
  assert.equal(stu2Row.completionRate, 33.33);
  assert.equal(stu2Row.earnedPoints, 8);

  const prelimFiltered = buildHistoricalChecklistReport({
    checklists,
    checklistEntries,
    enrollments,
    students,
    periodFilter: 'Prelim',
  });
  assert.equal(prelimFiltered.allCount, 3);
  assert.deepEqual(prelimFiltered.filteredItems.map((i) => i.checklist.id), ['chk-pre']);
  assert.equal(prelimFiltered.overallCompletionRate, 100);
  assert.equal(prelimFiltered.rows[0].totalMaxPoints, 10);

  const emptyReport = buildHistoricalChecklistReport({
    checklists: [],
    checklistEntries: [],
    enrollments,
    students,
    periodFilter: 'All',
  });
  assert.equal(emptyReport.allCount, 0);
  assert.equal(emptyReport.overallCompletionRate, 0);
  assert.equal(emptyReport.rows[0].completionRate, 0);
});

test('buildClassRecordWorkbook includes Checklists sheet only when checklists are present', () => {
  const cls = makeClass('cls-exp', '2025-2026', '2nd Semester');
  const subject: Subject = { id: 'sub-ads', code: 'IT 305', title: 'App Dev', units: 3, departmentId: 'dept-it' };
  const section: Section = { id: 'sec-it3a', name: 'BSIT 3A', yearLevel: 3, departmentId: 'dept-it' };
  const room: Room = { id: 'rm-lab2', name: 'Computer Lab 2', capacity: 40, building: 'Tech Center' };
  const teacher: UserAccount = { id: 'usr-tch-1', email: 't@v.edu', fullName: 'Prof. Adrian Ramos', role: 'teacher', departmentId: 'dept-it', identifier: 'TCH-01', active: true, createdAt: '' };
  const student: UserAccount = { id: 'stu-1', email: 's1@v.edu', fullName: 'Abadiez, Jhony Jon', role: 'student', departmentId: 'dept-it', identifier: '2026-0102', active: true, createdAt: '' };
  const enrollment: ClassEnrollment = { id: 'e1', classId: cls.id, studentId: student.id, masterlistNo: 1, enrolledAt: '' };

  const blankPeriod: PeriodGradeInput = {
    qaScore: 40,
    profScore: 0,
    attScore: 3,
    attitudeScore: 10,
    examScore: 40,
    adjustment: 0,
  };
  const gradesByPeriod = {} as Record<GradingPeriod, PeriodGradeInput>;
  for (const period of GRADING_PERIODS) {
    gradesByPeriod[period] = { ...blankPeriod };
  }

  const wbWithoutChecklists = buildClassRecordWorkbook({
    assignment: cls,
    subject,
    section,
    room,
    teacher,
    roster: [{ enrollment, student }],
    grades: { [student.id]: gradesByPeriod },
    incRecords: {},
    checklists: [],
    checklistEntries: [],
    activities: [],
    activityScores: [],
    sessions: [],
    attendanceRecords: [],
    passingGrade: 75,
  });
  assert.equal(wbWithoutChecklists.SheetNames.includes('Checklists'), false);

  const wbWithChecklists = buildClassRecordWorkbook({
    assignment: cls,
    subject,
    section,
    room,
    teacher,
    roster: [{ enrollment, student }],
    grades: { [student.id]: gradesByPeriod },
    incRecords: {},
    checklists: [
      {
        id: 'chk-1',
        classId: cls.id,
        title: 'Capstone Proposal',
        description: 'Approved abstract',
        period: 'Prelim',
        hasPoints: true,
        maxPoints: 25,
        createdAt: '2025-08-25T10:00:00Z',
        updatedAt: '2025-08-25T10:00:00Z',
      },
    ],
    checklistEntries: [
      {
        checklistId: 'chk-1',
        studentId: student.id,
        checked: true,
        points: 23,
        note: 'Verified',
        updatedAt: '',
      },
    ],
    activities: [],
    activityScores: [],
    sessions: [],
    attendanceRecords: [],
    passingGrade: 75,
  });
  assert.equal(wbWithChecklists.SheetNames.includes('Checklists'), true);
});

import {
  buildHistoricalComplianceAuditDetails,
  canManageHistoricalClass,
  countCheckedPermits,
  resolveComplianceDateInput,
} from './history';

test('canManageHistoricalClass enforces strict super_admin, owning program_head, and assigned teacher rules', () => {
  const cls = makeClass('cls-auth', '2025-2026', '2nd Semester');

  assert.equal(
    canManageHistoricalClass({ id: 'sa-1', role: 'super_admin', departmentId: null }, cls),
    true
  );
  assert.equal(
    canManageHistoricalClass({ id: 'ph-it', role: 'program_head', departmentId: 'dept-it' }, cls),
    true
  );
  assert.equal(
    canManageHistoricalClass({ id: 'ph-crim', role: 'program_head', departmentId: 'dept-crim' }, cls),
    false
  );
  assert.equal(
    canManageHistoricalClass({ id: 'usr-tch-1', role: 'teacher', departmentId: 'dept-it' }, cls),
    true
  );
  assert.equal(
    canManageHistoricalClass({ id: 'usr-tch-2', role: 'teacher', departmentId: 'dept-it' }, cls),
    false
  );
  assert.equal(
    canManageHistoricalClass({ id: 'stu-1', role: 'student', departmentId: 'dept-it' }, cls),
    false
  );
  assert.equal(canManageHistoricalClass(null, cls), false);
});

test('resolveComplianceDateInput auto-populates today when complied is checked on a blank date', () => {
  assert.equal(resolveComplianceDateInput(true, '', '2026-06-15'), '2026-06-15');
  assert.equal(resolveComplianceDateInput(true, '   ', '2026-06-15'), '2026-06-15');
  assert.equal(resolveComplianceDateInput(true, '2026-05-01', '2026-06-15'), '2026-05-01');
  assert.equal(resolveComplianceDateInput(false, '', '2026-06-15'), '');
});

test('buildHistoricalComplianceAuditDetails tags past-term updates and includes reason cleanly', () => {
  assert.equal(countCheckedPermits({ Prelim: true, Premid: true, Midterm: false, Prefinal: true, Final: false }), 3);

  const pastMsg = buildHistoricalComplianceAuditDetails({
    isPastTerm: true,
    classLabel: 'IT 305 - BSIT 3A (2025-2026 2nd Semester)',
    studentName: 'Cabahug, Ryan',
    studentIdentifier: '2026-0107',
    actionSummary: '5/5 permits checked, Status PASSED, Complied (2026-06-15)',
    complianceNote: 'Presented late cashier receipt for Final exam',
  });
  assert.ok(pastMsg.startsWith('[Past-Term Compliance / Late Permit] '));
  assert.ok(pastMsg.includes('Cabahug, Ryan (2026-0107)'));
  assert.ok(pastMsg.includes('Reason: Presented late cashier receipt for Final exam'));

  const activeMsg = buildHistoricalComplianceAuditDetails({
    isPastTerm: false,
    classLabel: 'IT 401 - BSIT 4A (2026-2027 1st Semester)',
    studentName: 'Abadiez, Jhony Jon',
    studentIdentifier: '2026-0102',
    actionSummary: '4/5 permits checked, Status INCOMPLETE',
  });
  assert.equal(activeMsg.includes('[Past-Term Compliance / Late Permit]'), false);
});

