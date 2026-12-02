import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeClass,
  buildFlaggedStudentOverview,
  buildWorkspaceAnalytics,
  DEFAULT_ANALYTICS_THRESHOLDS,
  isStudentFlagged,
  resolveFlaggedStudentTarget,
} from './analytics';
import { DEFAULT_COMPONENT_WEIGHTS, DEFAULT_PERIOD_MAX, DEFAULT_PERIOD_WEIGHTS } from './grading';
import {
  AttendanceRecord,
  AttendanceSession,
  ClassAssignment,
  ClassEnrollment,
  Department,
  GradingPeriod,
  IncRecord,
  PeriodMaxConfig,
  Room,
  Section,
  StudentPeriodGrade,
  Subject,
  UserAccount,
} from '../types/academic';

function makePeriodMax(): Record<GradingPeriod, PeriodMaxConfig> {
  return {
    Prelim: { ...DEFAULT_PERIOD_MAX },
    Premid: { ...DEFAULT_PERIOD_MAX },
    Midterm: { ...DEFAULT_PERIOD_MAX },
    Prefinal: { ...DEFAULT_PERIOD_MAX },
    Final: { ...DEFAULT_PERIOD_MAX },
  };
}

const dept: Department = {
  id: 'dept-it',
  code: 'BSIT',
  name: 'Information Technology',
  description: '',
};

const subject: Subject = {
  id: 'sub-1',
  code: 'IT 401',
  title: 'Systems Administration',
  units: 3,
  departmentId: 'dept-it',
};

const section: Section = {
  id: 'sec-1',
  name: 'BSIT 4A',
  yearLevel: 4,
  departmentId: 'dept-it',
};

const room: Room = {
  id: 'rm-1',
  name: 'Room 302',
  capacity: 40,
  building: 'Tech Center',
};

const teacher: UserAccount = {
  id: 'tch-1',
  email: 'teacher@veritas.edu',
  fullName: 'Prof. Adrian Ramos',
  role: 'teacher',
  departmentId: 'dept-it',
  identifier: 'TCH-01',
  active: true,
  createdAt: '2026-08-01T00:00:00Z',
};

const students: UserAccount[] = [
  {
    id: 'stu-high',
    email: 'high@student.veritas.edu',
    fullName: 'Albores, Kenneth',
    role: 'student',
    departmentId: 'dept-it',
    identifier: '2026-0001',
    active: true,
    createdAt: '2026-08-01T00:00:00Z',
  },
  {
    id: 'stu-absent',
    email: 'absent@student.veritas.edu',
    fullName: 'Bagiuo, Edjay',
    role: 'student',
    departmentId: 'dept-it',
    identifier: '2026-0002',
    active: true,
    createdAt: '2026-08-01T00:00:00Z',
  },
  {
    id: 'stu-low',
    email: 'low@student.veritas.edu',
    fullName: 'Libre, Clyde',
    role: 'student',
    departmentId: 'dept-it',
    identifier: '2026-0003',
    active: true,
    createdAt: '2026-08-01T00:00:00Z',
  },
];

const cls: ClassAssignment = {
  id: 'cls-1',
  departmentId: 'dept-it',
  subjectId: 'sub-1',
  sectionId: 'sec-1',
  roomId: 'rm-1',
  scheduleSlot: 'Mon / Wed 10:00 AM - 11:30 AM',
  teacherId: 'tch-1',
  academicYear: '2026-2027',
  semester: '1st Semester',
  componentWeights: DEFAULT_COMPONENT_WEIGHTS,
  periodWeights: DEFAULT_PERIOD_WEIGHTS,
  periodMaxScores: makePeriodMax(),
  releases: { Prelim: true, Premid: false, Midterm: false, Prefinal: false, Final: false },
};

const enrollments: ClassEnrollment[] = students.map((s, idx) => ({
  id: `enr-${idx}`,
  classId: 'cls-1',
  studentId: s.id,
  masterlistNo: idx + 1,
  enrolledAt: '2026-08-01T00:00:00Z',
}));

test('analyzeClass flags excessive absences and low academic standing accurately across evaluated periods', () => {
  const grades: StudentPeriodGrade[] = [
    // Prelim has real grades; Premid..Final are unentered (all 0s)
    {
      id: 'g1',
      classId: 'cls-1',
      studentId: 'stu-high',
      period: 'Prelim',
      qaScore: 46,
      profScore: 0,
      attScore: 3,
      attitudeScore: 14,
      examScore: 45,
      adjustment: 0,
      updatedAt: '2026-09-01T00:00:00Z',
    },
    {
      id: 'g2',
      classId: 'cls-1',
      studentId: 'stu-absent',
      period: 'Prelim',
      qaScore: 40,
      profScore: 0,
      attScore: 0,
      attitudeScore: 12,
      examScore: 40,
      adjustment: 0,
      updatedAt: '2026-09-01T00:00:00Z',
    },
    {
      id: 'g3',
      classId: 'cls-1',
      studentId: 'stu-low',
      period: 'Prelim',
      qaScore: 10,
      profScore: 0,
      attScore: 2,
      attitudeScore: 8,
      examScore: 12,
      adjustment: 0,
      updatedAt: '2026-09-01T00:00:00Z',
    },
  ];

  const sessions: AttendanceSession[] = [
    { id: 's1', classId: 'cls-1', period: 'Prelim', date: '2026-08-17', topic: 'L1', createdAt: '' },
    { id: 's2', classId: 'cls-1', period: 'Prelim', date: '2026-08-19', topic: 'L2', createdAt: '' },
    { id: 's3', classId: 'cls-1', period: 'Prelim', date: '2026-08-24', topic: 'L3', createdAt: '' },
    { id: 's4', classId: 'cls-1', period: 'Prelim', date: '2026-08-26', topic: 'L4', createdAt: '' },
  ];

  const attendanceRecords: AttendanceRecord[] = [
    // stu-high: all present
    ...sessions.map((s) => ({ sessionId: s.id, studentId: 'stu-high', status: 'Present' as const })),
    // stu-absent: 3 absences out of 4 sessions (critical absences)
    { sessionId: 's1', studentId: 'stu-absent', status: 'Absent' },
    { sessionId: 's2', studentId: 'stu-absent', status: 'Absent' },
    { sessionId: 's3', studentId: 'stu-absent', status: 'Absent' },
    { sessionId: 's4', studentId: 'stu-absent', status: 'Present' },
    // stu-low: all present, low scores
    ...sessions.map((s) => ({ sessionId: s.id, studentId: 'stu-low', status: 'Present' as const })),
  ];

  const res = analyzeClass({
    classAssignment: cls,
    department: dept,
    subject,
    section,
    room,
    teacher,
    enrollments,
    students,
    grades,
    incRecords: students.map((s) => ({
      classId: 'cls-1',
      studentId: s.id,
      permit: true,
      permits: { Prelim: true, Premid: false, Midterm: false, Prefinal: false, Final: false },
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    })),
    sessions,
    attendanceRecords,
    passingGrade: 75,
    thresholds: DEFAULT_ANALYTICS_THRESHOLDS,
  });

  // Only Prelim should be evaluated (not Premid..Final empty rows)
  assert.deepEqual(res.evaluatedPeriods, ['Prelim']);
  assert.equal(res.enrolledCount, 3);
  assert.equal(res.excessiveAbsenceCount, 1);
  assert.equal(res.lowPerformanceCount, 1);
  assert.equal(res.atRiskTotalCount, 2);

  const highStu = res.students.find((s) => s.studentId === 'stu-high')!;
  assert.ok((highStu.runningStanding ?? 0) >= 90);
  assert.equal(highStu.riskLevel, 'nominal');
  assert.equal(highStu.hasExcessiveAbsences, false);
  assert.equal(highStu.hasLowPerformance, false);

  const absentStu = res.students.find((s) => s.studentId === 'stu-absent')!;
  assert.equal(absentStu.absentCount, 3);
  assert.equal(absentStu.attendanceRisk, 'critical');
  assert.equal(absentStu.hasExcessiveAbsences, true);

  const lowStu = res.students.find((s) => s.studentId === 'stu-low')!;
  assert.ok((lowStu.runningStanding ?? 100) < 75);
  assert.equal(lowStu.performanceRisk, 'critical');
  assert.equal(lowStu.hasLowPerformance, true);
});

test('analyzeClass handles empty class with zero grades and zero sessions gracefully', () => {
  const emptyCls: ClassAssignment = {
    ...cls,
    id: 'cls-empty',
    releases: { Prelim: false, Premid: false, Midterm: false, Prefinal: false, Final: false },
  };
  const res = analyzeClass({
    classAssignment: emptyCls,
    department: dept,
    subject,
    section,
    room,
    teacher,
    enrollments: [{ id: 'e1', classId: 'cls-empty', studentId: 'stu-high', masterlistNo: 1, enrolledAt: '' }],
    students,
    grades: [],
    incRecords: [],
    sessions: [],
    attendanceRecords: [],
    passingGrade: 75,
  });

  assert.deepEqual(res.evaluatedPeriods, []);
  assert.equal(res.averageStanding, null);
  assert.equal(res.passRate, null);
  assert.equal(res.averageAttendanceRate, null);
  assert.equal(res.atRiskTotalCount, 0);
});

test('buildWorkspaceAnalytics aggregates across departments and marks INCOMPLETE students as low performance', () => {
  const incRecords: IncRecord[] = [
    {
      classId: 'cls-1',
      studentId: 'stu-absent',
      permit: false,
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
  ];
  const grades: StudentPeriodGrade[] = [
    {
      id: 'g1',
      classId: 'cls-1',
      studentId: 'stu-high',
      period: 'Prelim',
      qaScore: 45,
      profScore: 0,
      attScore: 3,
      attitudeScore: 14,
      examScore: 44,
      adjustment: 0,
      updatedAt: '',
    },
  ];

  const payload = buildWorkspaceAnalytics({
    scope: 'super_admin',
    departments: [dept],
    users: [teacher, ...students],
    subjects: [subject],
    sections: [section],
    rooms: [room],
    classes: [cls],
    enrollments,
    grades,
    incRecords,
    sessions: [],
    attendanceRecords: [],
    passingGrade: 75,
  });

  assert.equal(payload.summary.totalClasses, 1);
  assert.equal(payload.summary.totalUniqueStudents, 3);
  assert.equal(payload.departments.length, 1);
  assert.equal(payload.departments[0].code, 'BSIT');
  assert.ok(payload.summary.lowPerformanceCount >= 1);
});

test('resolveFlaggedStudentTarget routes quick actions to exact session, period, and reasons', () => {
  const grades: StudentPeriodGrade[] = [
    {
      id: 'g1',
      classId: 'cls-1',
      studentId: 'stu-low',
      period: 'Prelim',
      qaScore: 30,
      profScore: 0,
      attScore: 3,
      attitudeScore: 14,
      examScore: 28,
      adjustment: 0,
      updatedAt: '2026-09-01T00:00:00Z',
    },
    {
      id: 'g2',
      classId: 'cls-1',
      studentId: 'stu-low',
      period: 'Midterm',
      qaScore: 10,
      profScore: 0,
      attScore: 3,
      attitudeScore: 14,
      examScore: 5,
      adjustment: 0,
      updatedAt: '2026-09-15T00:00:00Z',
    },
  ];
  const sessions: AttendanceSession[] = [
    { id: 's1', classId: 'cls-1', period: 'Prelim', date: '2026-08-17', topic: 'L1', createdAt: '' },
    { id: 's2', classId: 'cls-1', period: 'Prelim', date: '2026-08-19', topic: 'L2', createdAt: '' },
    { id: 's3', classId: 'cls-1', period: 'Midterm', date: '2026-09-10', topic: 'L3', createdAt: '' },
  ];
  const attendanceRecords: AttendanceRecord[] = [
    { sessionId: 's1', studentId: 'stu-absent', status: 'Absent' },
    { sessionId: 's2', studentId: 'stu-absent', status: 'Late' },
    { sessionId: 's3', studentId: 'stu-absent', status: 'Absent' },
  ];

  const summary = analyzeClass({
    classAssignment: cls,
    department: dept,
    subject,
    section,
    room,
    teacher,
    enrollments,
    students,
    grades,
    incRecords: [
      {
        classId: 'cls-1',
        studentId: 'stu-absent',
        permit: false,
        incStatus: 'INCOMPLETE',
        completionStatus: false,
        dateComplied: '',
        finalAdjustment: 0,
      },
    ],
    sessions,
    attendanceRecords,
    passingGrade: 75,
  });

  const highStu = summary.students.find((s) => s.studentId === 'stu-high')!;
  const absentStu = summary.students.find((s) => s.studentId === 'stu-absent')!;
  const lowStu = summary.students.find((s) => s.studentId === 'stu-low')!;

  assert.equal(isStudentFlagged(highStu), true); // highStu has 0 in Midterm since only stu-low has grades, wait: highStu has 0 in Prelim & Midterm so low performance
  assert.equal(isStudentFlagged(absentStu), true);
  assert.equal(isStudentFlagged(lowStu), true);

  // Attendance quick action resolves to most recent absent session (s3 on 2026-09-10)
  const attTarget = resolveFlaggedStudentTarget({
    student: absentStu,
    action: 'attendance',
    sessions,
    attendanceRecords,
  });
  assert.equal(attTarget.destinationTab, 'attendance');
  assert.equal(attTarget.targetSessionId, 's3');
  assert.equal(attTarget.targetPeriod, 'Midterm');
  assert.deepEqual(attTarget.absentSessionIds, ['s3', 's1']);
  assert.deepEqual(attTarget.lateSessionIds, ['s2']);
  assert.ok(attTarget.reasons.some((r) => r.includes('absences')));

  // Gradebook quick action resolves to lowestPeriod ('Midterm') and weakestComponent ('Examination')
  const gradeTarget = resolveFlaggedStudentTarget({
    student: lowStu,
    action: 'gradebook',
    sessions,
    attendanceRecords,
  });
  assert.equal(gradeTarget.destinationTab, 'gradebook');
  assert.equal(gradeTarget.targetPeriod, 'Midterm');
  assert.equal(gradeTarget.lowestPeriod, 'Midterm');
  assert.equal(gradeTarget.weakestComponent, 'Examination');
  assert.ok(gradeTarget.reasons.some((r) => r.includes('Low standing')));

  // Permits / INC quick action routes to 'checklist'
  const incTarget = resolveFlaggedStudentTarget({
    student: absentStu,
    action: 'checklist',
    sessions,
    attendanceRecords,
  });
  assert.equal(incTarget.destinationTab, 'checklist');
  assert.equal(incTarget.incStatus, 'INCOMPLETE');

  // Direct session & period overrides work
  const customAttTarget = resolveFlaggedStudentTarget({
    student: absentStu,
    action: 'attendance',
    sessions,
    attendanceRecords,
    overrideSessionId: 's1',
  });
  assert.equal(customAttTarget.targetSessionId, 's1');
  assert.equal(customAttTarget.targetPeriod, 'Prelim');

  const customGradeTarget = resolveFlaggedStudentTarget({
    student: lowStu,
    action: 'gradebook',
    sessions,
    attendanceRecords,
    overridePeriod: 'Prelim',
  });
  assert.equal(customGradeTarget.targetPeriod, 'Prelim');
});

test('buildFlaggedStudentOverview builds period breakdown, absent/late sessions, and direct shortcuts', () => {
  const grades: StudentPeriodGrade[] = [
    {
      id: 'g1',
      classId: 'cls-1',
      studentId: 'stu-low',
      period: 'Prelim',
      qaScore: 30,
      profScore: 0,
      attScore: 3,
      attitudeScore: 14,
      examScore: 28,
      adjustment: 0,
      updatedAt: '',
    },
    {
      id: 'g2',
      classId: 'cls-1',
      studentId: 'stu-low',
      period: 'Midterm',
      qaScore: 12,
      profScore: 0,
      attScore: 1,
      attitudeScore: 10,
      examScore: 10,
      adjustment: 0,
      updatedAt: '',
    },
  ];
  const sessions: AttendanceSession[] = [
    { id: 's1', classId: 'cls-1', period: 'Prelim', date: '2026-08-17', topic: 'Orientation', createdAt: '' },
    { id: 's2', classId: 'cls-1', period: 'Midterm', date: '2026-09-12', topic: 'Midterm Lab', createdAt: '' },
  ];
  const attendanceRecords: AttendanceRecord[] = [
    { sessionId: 's1', studentId: 'stu-low', status: 'Late' },
    { sessionId: 's2', studentId: 'stu-low', status: 'Absent' },
  ];
  const incRecord: IncRecord = {
    classId: 'cls-1',
    studentId: 'stu-low',
    permit: true,
    permits: { Prelim: true, Premid: false, Midterm: false, Prefinal: false, Final: false },
    incStatus: 'INCOMPLETE',
    completionStatus: false,
    dateComplied: '',
    finalAdjustment: 0,
  };

  const summary = analyzeClass({
    classAssignment: cls,
    department: dept,
    subject,
    section,
    room,
    teacher,
    enrollments,
    students,
    grades,
    incRecords: [incRecord],
    sessions,
    attendanceRecords,
    passingGrade: 75,
  });

  const stu = summary.students.find((s) => s.studentId === 'stu-low')!;
  const overview = buildFlaggedStudentOverview({
    student: stu,
    classAssignment: cls,
    grades,
    incRecord,
    sessions,
    attendanceRecords,
    passingGrade: 75,
  });

  assert.equal(overview.periodBreakdown.length, 2);
  assert.equal(overview.periodBreakdown[1].period, 'Midterm');
  assert.equal(overview.periodBreakdown[1].isLowest, true);
  assert.equal(overview.periodBreakdown[1].passed, false);

  assert.equal(overview.flaggedSessions.length, 2);
  assert.equal(overview.flaggedSessions[0].sessionId, 's2');
  assert.equal(overview.flaggedSessions[0].status, 'Absent');
  assert.equal(overview.flaggedSessions[1].status, 'Late');

  assert.deepEqual(overview.missingPermitPeriods, ['Premid', 'Midterm', 'Prefinal', 'Final']);
  assert.equal(overview.shortcuts.some((s) => s.tab === 'attendance' && s.targetSessionId === 's2'), true);
  assert.equal(overview.shortcuts.some((s) => s.tab === 'gradebook' && s.targetPeriod === 'Midterm'), true);
  assert.equal(overview.shortcuts.some((s) => s.tab === 'checklist'), true);
});

test('analyzeClass flags ALL INCOMPLETE students missing released permits whether IncRecord row exists or is missing, without false-flagging compliant mid-term students', () => {
  const multiPeriodCls: ClassAssignment = {
    ...cls,
    releases: { Prelim: true, Premid: true, Midterm: false, Prefinal: false, Final: false },
  };
  const grades: StudentPeriodGrade[] = [];
  for (const stu of students) {
    // stu-high and stu-absent pass both periods; stu-low passes Prelim (88) and fails Premid (74) while overall standing >= 75
    grades.push({
      id: `gp-${stu.id}-prelim`,
      classId: 'cls-1',
      studentId: stu.id,
      period: 'Prelim',
      qaScore: 44,
      profScore: 0,
      attScore: 3,
      attitudeScore: 14,
      examScore: 44,
      adjustment: 0,
      updatedAt: '',
    });
    grades.push({
      id: `gp-${stu.id}-premid`,
      classId: 'cls-1',
      studentId: stu.id,
      period: 'Premid',
      qaScore: stu.id === 'stu-low' ? 28 : 44,
      profScore: 0,
      attScore: stu.id === 'stu-low' ? 1 : 3,
      attitudeScore: stu.id === 'stu-low' ? 8 : 14,
      examScore: stu.id === 'stu-low' ? 28 : 44,
      adjustment: 0,
      updatedAt: '',
    });
  }

  // Only stu-high has Prelim+Premid permits checked (mid-semester compliant);
  // stu-absent has an explicit all-false IncRecord;
  // stu-low has NO IncRecord row at all in db.incRecords (tests missing-row parity).
  const incRecords: IncRecord[] = [
    {
      classId: 'cls-1',
      studentId: 'stu-high',
      permit: true,
      permits: { Prelim: true, Premid: true, Midterm: false, Prefinal: false, Final: false },
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
    {
      classId: 'cls-1',
      studentId: 'stu-absent',
      permit: false,
      permits: { Prelim: false, Premid: false, Midterm: false, Prefinal: false, Final: false },
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
  ];

  const summary = analyzeClass({
    classAssignment: multiPeriodCls,
    department: dept,
    subject,
    section,
    room,
    teacher,
    enrollments,
    students,
    grades,
    incRecords,
    sessions: [],
    attendanceRecords: [],
    passingGrade: 75,
  });

  const highStu = summary.students.find((s) => s.studentId === 'stu-high')!;
  const absentStu = summary.students.find((s) => s.studentId === 'stu-absent')!;
  const lowStu = summary.students.find((s) => s.studentId === 'stu-low')!;

  // Mid-term compliant student (all released permits checked) must NOT be falsely flagged
  assert.equal(isStudentFlagged(highStu), false);
  assert.equal(highStu.riskLevel, 'nominal');

  // Explicit INCOMPLETE row missing released permits is flagged with exact period names
  assert.equal(isStudentFlagged(absentStu), true);
  assert.ok(absentStu.reasons.some((r) => r.includes('Missing Prelim, Premid permits')));

  // Missing IncRecord row behaves identically AND does not suppress failing Premid period reason
  assert.equal(isStudentFlagged(lowStu), true);
  assert.ok(lowStu.reasons.some((r) => r.includes('Missing Prelim, Premid permits')));
  assert.ok(lowStu.reasons.some((r) => r.includes('Failing Premid')));

  // Workspace flaggedStudents uses isStudentFlagged and includes both missing-permit students
  const workspace = buildWorkspaceAnalytics({
    scope: 'teacher',
    departments: [dept],
    users: [teacher, ...students],
    subjects: [subject],
    sections: [section],
    rooms: [room],
    classes: [multiPeriodCls],
    enrollments,
    grades,
    incRecords,
    sessions: [],
    attendanceRecords: [],
    passingGrade: 75,
  });
  const flaggedIds = workspace.classes[0].flaggedStudents.map((s) => s.studentId).sort();
  assert.deepEqual(flaggedIds, ['stu-absent', 'stu-low']);
});

