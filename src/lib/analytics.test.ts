import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeClass,
  buildFlaggedStudentOverview,
  buildWorkspaceAnalytics,
  DEFAULT_ANALYTICS_THRESHOLDS,
  evaluateAttendanceRisk,
  getClassFlaggedCounts,
  isStudentFlagged,
  resolveFlaggedStudentTarget,
} from './analytics';
import { DEFAULT_COMPONENT_WEIGHTS, DEFAULT_PERIOD_MAX, DEFAULT_PERIOD_WEIGHTS } from './grading';
import {
  AttendanceRecord,
  AttendanceSession,
  ClassAssignment,
  ClassChecklist,
  ClassChecklistEntry,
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
  assert.ok(gradeTarget.reasons.some((r) => r.includes('Semestral grade') && r.includes('below 75')));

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
  // Smart shortcuts only highlight categories where student is actually flagged (Midterm gradebook; not 1 absence or unreleased permits)
  assert.equal(overview.shortcuts.some((s) => s.tab === 'attendance'), false);
  assert.equal(overview.shortcuts.some((s) => s.tab === 'gradebook' && s.targetPeriod === 'Midterm'), true);
  assert.equal(overview.shortcuts.some((s) => s.tab === 'checklist'), false);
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
  assert.ok(lowStu.reasons.some((r) => r.includes('Premid period below passing')));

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
  assert.equal(
    getClassFlaggedCounts(summary).flaggedCount,
    summary.students.filter(isStudentFlagged).length
  );
  assert.equal(workspace.summary.flaggedTotalCount, flaggedIds.length);
});

test('evaluateAttendanceRisk and analyzeClass never flag 1 absence regardless of session count, and require 2+ absences meeting threshold', () => {
  for (const totalSessions of [1, 2, 3, 4]) {
    const singleAbsence = evaluateAttendanceRisk({ absentCount: 1, totalSessions });
    assert.equal(singleAbsence.attendanceRisk, 'nominal');
    assert.equal(singleAbsence.hasExcessiveAbsences, false);
  }

  // 2 absences out of 5 sessions (40% >= 25%, >= 3 sessions) -> warning
  const twoOfFive = evaluateAttendanceRisk({ absentCount: 2, totalSessions: 5 });
  assert.equal(twoOfFive.attendanceRisk, 'warning');
  assert.equal(twoOfFive.hasExcessiveAbsences, true);

  // 2 absences out of 10 sessions (20% < 25% and < 3 total absences) -> nominal
  const twoOfTen = evaluateAttendanceRisk({ absentCount: 2, totalSessions: 10 });
  assert.equal(twoOfTen.attendanceRisk, 'nominal');
  assert.equal(twoOfTen.hasExcessiveAbsences, false);

  // 3 absences out of 15 sessions (hard threshold >= 3 absences) -> critical
  const threeOfFifteen = evaluateAttendanceRisk({ absentCount: 3, totalSessions: 15 });
  assert.equal(threeOfFifteen.attendanceRisk, 'critical');
  assert.equal(threeOfFifteen.hasExcessiveAbsences, true);

  // Class-level verification: 1/3 absences (33.33%) with passing grades (>= 80) is NOT flagged
  const sessions: AttendanceSession[] = [
    { id: 's1', classId: 'cls-1', period: 'Prelim', date: '2026-08-17', topic: 'L1', createdAt: '' },
    { id: 's2', classId: 'cls-1', period: 'Prelim', date: '2026-08-19', topic: 'L2', createdAt: '' },
    { id: 's3', classId: 'cls-1', period: 'Prelim', date: '2026-08-24', topic: 'L3', createdAt: '' },
  ];
  const grades: StudentPeriodGrade[] = [];
  const attendanceRecords: AttendanceRecord[] = [];
  const incRecords: IncRecord[] = students.map((s) => ({
    classId: 'cls-1',
    studentId: s.id,
    permit: true,
    permits: { Prelim: true, Premid: true, Midterm: false, Prefinal: false, Final: false },
    incStatus: 'INCOMPLETE',
    completionStatus: false,
    dateComplied: '',
    finalAdjustment: 0,
  }));

  const multiPeriodCls: ClassAssignment = {
    ...cls,
    releases: { Prelim: true, Premid: true, Midterm: false, Prefinal: false, Final: false },
  };

  for (const s of students) {
    // All students get comfortable passing grades (~86-90) across Prelim and Premid
    grades.push(
      {
        id: `g-${s.id}-p1`,
        classId: 'cls-1',
        studentId: s.id,
        period: 'Prelim',
        qaScore: 42,
        profScore: 0,
        attScore: 3,
        attitudeScore: 14,
        examScore: 43,
        adjustment: 0,
        updatedAt: '',
      },
      {
        id: `g-${s.id}-p2`,
        classId: 'cls-1',
        studentId: s.id,
        period: 'Premid',
        qaScore: 40,
        profScore: 0,
        attScore: 3,
        attitudeScore: 14,
        examScore: 38,
        adjustment: 0,
        updatedAt: '',
      }
    );
  }

  // stu-high: 1 absence out of 3 sessions (33.33%)
  attendanceRecords.push(
    { sessionId: 's1', studentId: 'stu-high', status: 'Absent' },
    { sessionId: 's2', studentId: 'stu-high', status: 'Present' },
    { sessionId: 's3', studentId: 'stu-high', status: 'Present' }
  );
  // stu-absent: 2 absences out of 3 sessions (66.67%) -> flagged
  attendanceRecords.push(
    { sessionId: 's1', studentId: 'stu-absent', status: 'Absent' },
    { sessionId: 's2', studentId: 'stu-absent', status: 'Absent' },
    { sessionId: 's3', studentId: 'stu-absent', status: 'Present' }
  );
  // stu-low: 0 absences
  attendanceRecords.push(
    { sessionId: 's1', studentId: 'stu-low', status: 'Present' },
    { sessionId: 's2', studentId: 'stu-low', status: 'Present' },
    { sessionId: 's3', studentId: 'stu-low', status: 'Present' }
  );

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
    sessions,
    attendanceRecords,
    passingGrade: 75,
  });

  const singleAbsStu = summary.students.find((s) => s.studentId === 'stu-high')!;
  assert.equal(singleAbsStu.absentCount, 1);
  assert.equal(singleAbsStu.hasExcessiveAbsences, false);
  assert.equal(singleAbsStu.attendanceRisk, 'nominal');
  assert.equal(singleAbsStu.riskLevel, 'nominal');
  assert.equal(isStudentFlagged(singleAbsStu), false);
  assert.equal(singleAbsStu.weakestComponent, null);
  assert.deepEqual(singleAbsStu.belowPassingPeriods, []);
  assert.deepEqual(singleAbsStu.borderlinePeriods, []);
  assert.equal(
    singleAbsStu.reasons.some((r) => r.toLowerCase().includes('absence')),
    false
  );

  // Overview breakdown marks all passing periods as 'passing' (never red/amber, never isLowest >= 78) and avoids unrelated shortcuts
  const singleAbsOverview = buildFlaggedStudentOverview({
    student: singleAbsStu,
    classAssignment: multiPeriodCls,
    grades,
    incRecord: incRecords[0],
    sessions,
    attendanceRecords,
    passingGrade: 75,
  });
  assert.equal(
    singleAbsOverview.periodBreakdown.every((p) => p.status === 'passing' && !p.borderline && !p.isLowest),
    true
  );
  assert.equal(singleAbsOverview.shortcuts.length, 0);

  const twoAbsStu = summary.students.find((s) => s.studentId === 'stu-absent')!;
  assert.equal(twoAbsStu.hasExcessiveAbsences, true);
  assert.equal(isStudentFlagged(twoAbsStu), true);
  assert.equal(getClassFlaggedCounts(summary).flaggedCount, 1);
});

test('analyzeClass flags failing or borderline-drop students and avoids false-flagging drops that stay >= 78', () => {
  const multiPeriodCls: ClassAssignment = {
    ...cls,
    releases: { Prelim: true, Premid: true, Midterm: false, Prefinal: false, Final: false },
  };
  const incRecords: IncRecord[] = students.map((s) => ({
    classId: 'cls-1',
    studentId: s.id,
    permit: true,
    permits: { Prelim: true, Premid: true, Midterm: false, Prefinal: false, Final: false },
    incStatus: 'INCOMPLETE',
    completionStatus: false,
    dateComplied: '',
    finalAdjustment: 0,
  }));

  const grades: StudentPeriodGrade[] = [
    // stu-high: Prelim ~93, Premid ~81 (>= 78 despite >= 10pt drop) -> NOT flagged
    {
      id: 'g1',
      classId: 'cls-1',
      studentId: 'stu-high',
      period: 'Prelim',
      qaScore: 46,
      profScore: 0,
      attScore: 3,
      attitudeScore: 14,
      examScore: 46,
      adjustment: 0,
      updatedAt: '',
    },
    {
      id: 'g2',
      classId: 'cls-1',
      studentId: 'stu-high',
      period: 'Premid',
      qaScore: 35,
      profScore: 0,
      attScore: 3,
      attitudeScore: 12,
      examScore: 32,
      adjustment: 0,
      updatedAt: '',
    },
    // stu-absent: Prelim ~90, Premid ~76.5 (borderline < 78 after >= 10pt drop) -> watch
    {
      id: 'g3',
      classId: 'cls-1',
      studentId: 'stu-absent',
      period: 'Prelim',
      qaScore: 44,
      profScore: 0,
      attScore: 3,
      attitudeScore: 14,
      examScore: 44,
      adjustment: 0,
      updatedAt: '',
    },
    {
      id: 'g4',
      classId: 'cls-1',
      studentId: 'stu-absent',
      period: 'Premid',
      qaScore: 30,
      profScore: 0,
      attScore: 2,
      attitudeScore: 10,
      examScore: 30,
      adjustment: 0,
      updatedAt: '',
    },
    // stu-low: Prelim ~86, Premid < 75 (failing period with 0 absences) -> flagged
    {
      id: 'g5',
      classId: 'cls-1',
      studentId: 'stu-low',
      period: 'Prelim',
      qaScore: 40,
      profScore: 0,
      attScore: 3,
      attitudeScore: 13,
      examScore: 40,
      adjustment: 0,
      updatedAt: '',
    },
    {
      id: 'g6',
      classId: 'cls-1',
      studentId: 'stu-low',
      period: 'Premid',
      qaScore: 20,
      profScore: 0,
      attScore: 2,
      attitudeScore: 8,
      examScore: 15,
      adjustment: 0,
      updatedAt: '',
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

  const healthyDropStu = summary.students.find((s) => s.studentId === 'stu-high')!;
  assert.equal(isStudentFlagged(healthyDropStu), false);
  assert.equal(healthyDropStu.riskLevel, 'nominal');
  assert.equal(healthyDropStu.weakestComponent, null);

  const borderlineDropStu = summary.students.find((s) => s.studentId === 'stu-absent')!;
  assert.equal(isStudentFlagged(borderlineDropStu), true);
  assert.equal(borderlineDropStu.performanceRisk, 'warning');
  assert.deepEqual(borderlineDropStu.borderlinePeriods, ['Premid']);
  assert.ok(borderlineDropStu.weakestComponent !== null);

  const failingStu = summary.students.find((s) => s.studentId === 'stu-low')!;
  assert.equal(isStudentFlagged(failingStu), true);
  assert.equal(failingStu.performanceRisk, 'warning');
  assert.equal(failingStu.reasons.some((r) => r.includes('Premid period below passing')), true);
  assert.deepEqual(failingStu.belowPassingPeriods, ['Premid']);
  assert.ok(failingStu.weakestComponent !== null);

  const failingOverview = buildFlaggedStudentOverview({
    student: failingStu,
    classAssignment: multiPeriodCls,
    grades,
    incRecord: incRecords[2],
    sessions: [],
    attendanceRecords: [],
    passingGrade: 75,
  });
  const prelimItem = failingOverview.periodBreakdown.find((p) => p.period === 'Prelim')!;
  const premidItem = failingOverview.periodBreakdown.find((p) => p.period === 'Premid')!;
  assert.equal(prelimItem.status, 'passing');
  assert.equal(prelimItem.passed, true);
  assert.equal(premidItem.status, 'below_passing');
  assert.equal(premidItem.passed, false);

  // Class summary counts match isStudentFlagged 1:1
  const counts = getClassFlaggedCounts(summary);
  assert.equal(counts.flaggedCount, 2);
  assert.equal(counts.flaggedCount, summary.students.filter(isStudentFlagged).length);
  assert.equal(counts.lowGradeCount, 2);
});

test('flags students with pending custom checklists in active/All periods without inflating lowGradeCount', () => {
  const prelimOnlyCls: ClassAssignment = {
    ...cls,
    releases: { Prelim: true, Premid: false, Midterm: false, Prefinal: false, Final: false },
  };

  const healthyGrades: StudentPeriodGrade[] = students.map((stu, idx) => ({
    id: `chk-g-${idx}`,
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
  }));

  const checklists: ClassChecklist[] = [
    {
      id: 'chk-book',
      classId: 'cls-1',
      title: 'Course Book & Lab Manual',
      description: 'Required textbook check',
      period: 'All',
      hasPoints: false,
      maxPoints: 0,
      createdAt: '2026-08-05T00:00:00Z',
      updatedAt: '2026-08-05T00:00:00Z',
    },
    {
      id: 'chk-kit',
      classId: 'cls-1',
      title: 'Lab Kit',
      description: 'Prelim lab kit inspection',
      period: 'Prelim',
      hasPoints: true,
      maxPoints: 10,
      createdAt: '2026-08-06T00:00:00Z',
      updatedAt: '2026-08-06T00:00:00Z',
    },
    {
      id: 'chk-future',
      classId: 'cls-1',
      title: 'Final Capstone',
      description: 'Future unreleased period requirement',
      period: 'Final',
      hasPoints: false,
      maxPoints: 0,
      createdAt: '2026-08-07T00:00:00Z',
      updatedAt: '2026-08-07T00:00:00Z',
    },
  ];

  // stu-high completed both active checklists; stu-absent has 1 pending (explicit false);
  // stu-low has 2 pending (no entry rows yet). Future 'Final' checklist must NOT trigger flags.
  const entries: ClassChecklistEntry[] = [
    {
      checklistId: 'chk-book',
      studentId: 'stu-high',
      checked: true,
      points: 0,
      note: '',
      updatedAt: '2026-08-10T00:00:00Z',
    },
    {
      checklistId: 'chk-kit',
      studentId: 'stu-high',
      checked: true,
      points: 10,
      note: '',
      updatedAt: '2026-08-10T00:00:00Z',
    },
    {
      checklistId: 'chk-book',
      studentId: 'stu-absent',
      checked: true,
      points: 0,
      note: '',
      updatedAt: '2026-08-10T00:00:00Z',
    },
    {
      checklistId: 'chk-kit',
      studentId: 'stu-absent',
      checked: false,
      points: 0,
      note: '',
      updatedAt: '2026-08-10T00:00:00Z',
    },
  ];

  const allClearPermits = {
    Prelim: true,
    Premid: true,
    Midterm: true,
    Prefinal: true,
    Final: true,
  };
  const passedIncs: IncRecord[] = students.map((stu) => ({
    classId: 'cls-1',
    studentId: stu.id,
    permit: true,
    permits: allClearPermits,
    incStatus: 'PASSED',
    completionStatus: true,
    dateComplied: '2026-08-12',
    finalAdjustment: 0,
  }));

  const summary = analyzeClass({
    classAssignment: prelimOnlyCls,
    department: dept,
    subject,
    section,
    room,
    teacher,
    enrollments,
    students,
    grades: healthyGrades,
    incRecords: passedIncs,
    checklists,
    checklistEntries: entries,
    sessions: [],
    attendanceRecords: [],
    passingGrade: 75,
  });

  const stuHigh = summary.students.find((s) => s.studentId === 'stu-high')!;
  assert.equal(isStudentFlagged(stuHigh), false);
  assert.equal(stuHigh.hasPendingChecklists, false);
  assert.equal(stuHigh.riskLevel, 'nominal');
  assert.equal(stuHigh.pendingChecklists.length, 0);

  const stuSinglePending = summary.students.find((s) => s.studentId === 'stu-absent')!;
  assert.equal(isStudentFlagged(stuSinglePending), true);
  assert.equal(stuSinglePending.hasPendingChecklists, true);
  assert.equal(stuSinglePending.performanceRisk, 'nominal');
  assert.equal(stuSinglePending.riskLevel, 'info');
  assert.deepEqual(stuSinglePending.categories, ['checklist']);
  assert.deepEqual(stuSinglePending.reasons, ['Pending checklist: Lab Kit']);

  const stuMultiPending = summary.students.find((s) => s.studentId === 'stu-low')!;
  assert.equal(isStudentFlagged(stuMultiPending), true);
  assert.equal(stuMultiPending.hasPendingChecklists, true);
  assert.equal(stuMultiPending.riskLevel, 'info');
  assert.deepEqual(stuMultiPending.categories, ['checklist']);
  assert.deepEqual(stuMultiPending.reasons, [
    'Pending checklists (2): Course Book & Lab Manual, Lab Kit',
  ]);

  // Verify academic lowGradeCount stays 0 while pendingChecklistCount & flaggedCount reflect 2
  const counts = getClassFlaggedCounts(summary);
  assert.equal(counts.flaggedCount, 2);
  assert.equal(counts.pendingChecklistCount, 2);
  assert.equal(counts.lowGradeCount, 0);
  assert.equal(counts.excessiveAbsenceCount, 0);

  // Verify buildFlaggedStudentOverview & resolveFlaggedStudentTarget route straight to pending custom checklist
  const overview = buildFlaggedStudentOverview({
    student: stuSinglePending,
    classAssignment: prelimOnlyCls,
    grades: healthyGrades,
    incRecord: passedIncs[1],
    checklists,
    checklistEntries: entries,
    sessions: [],
    attendanceRecords: [],
    passingGrade: 75,
  });
  assert.equal(overview.checklistSummary.totalCount, 2);
  assert.equal(overview.checklistSummary.completedCount, 1);
  assert.equal(overview.checklistSummary.pendingCount, 1);
  const customShortcut = overview.shortcuts.find((s) => s.id === 'shortcut-custom-checklist');
  assert.ok(customShortcut);
  assert.equal(customShortcut.tab, 'checklist');
  assert.equal(customShortcut.targetChecklistId, 'chk-kit');

  const jumpTarget = resolveFlaggedStudentTarget({
    student: stuSinglePending,
    action: 'checklist',
    sessions: [],
    attendanceRecords: [],
  });
  assert.equal(jumpTarget.targetChecklistId, 'chk-kit');

  // Checking off the remaining requirement clears the flag immediately
  const resolvedEntries: ClassChecklistEntry[] = [
    ...entries.filter((e) => !(e.checklistId === 'chk-kit' && e.studentId === 'stu-absent')),
    {
      checklistId: 'chk-kit',
      studentId: 'stu-absent',
      checked: true,
      points: 10,
      note: 'Submitted',
      updatedAt: '2026-08-15T00:00:00Z',
    },
  ];
  const resolvedSummary = analyzeClass({
    classAssignment: prelimOnlyCls,
    department: dept,
    subject,
    section,
    room,
    teacher,
    enrollments,
    students,
    grades: healthyGrades,
    incRecords: passedIncs,
    checklists,
    checklistEntries: resolvedEntries,
    sessions: [],
    attendanceRecords: [],
    passingGrade: 75,
  });
  const stuResolved = resolvedSummary.students.find((s) => s.studentId === 'stu-absent')!;
  assert.equal(isStudentFlagged(stuResolved), false);
  assert.equal(stuResolved.hasPendingChecklists, false);
  assert.equal(stuResolved.riskLevel, 'nominal');
  assert.equal(getClassFlaggedCounts(resolvedSummary).flaggedCount, 1);
});

test('analyzeClass keeps Pass Rate accurate with mid-term INCOMPLETE permits, separates permit_inc from lowGradeCount, and enforces 2/4 warning vs 3/5 critical', () => {
  // Attendance severity calibration: 2/4 = warning, 3/5 = critical, open sessions ignored
  const twoOfFour = evaluateAttendanceRisk({ absentCount: 2, totalSessions: 4 });
  assert.equal(twoOfFour.attendanceRisk, 'warning');
  assert.equal(twoOfFour.hasExcessiveAbsences, true);

  const threeOfFive = evaluateAttendanceRisk({ absentCount: 3, totalSessions: 5 });
  assert.equal(threeOfFive.attendanceRisk, 'critical');
  assert.equal(threeOfFive.hasExcessiveAbsences, true);

  const manyStudents: UserAccount[] = Array.from({ length: 14 }, (_, idx) => ({
    id: `m-stu-${idx + 1}`,
    email: `m${idx + 1}@student.veritas.edu`,
    fullName: `Student ${idx + 1}`,
    role: 'student',
    departmentId: 'dept-it',
    identifier: `2026-10${String(idx + 1).padStart(2, '0')}`,
    active: true,
    createdAt: '2026-08-01T00:00:00Z',
  }));
  const manyEnrollments: ClassEnrollment[] = manyStudents.map((s, idx) => ({
    id: `m-enr-${idx + 1}`,
    classId: 'cls-1',
    studentId: s.id,
    masterlistNo: idx + 1,
    enrolledAt: '2026-08-01T00:00:00Z',
  }));
  const twoPeriodCls: ClassAssignment = {
    ...cls,
    releases: { Prelim: true, Premid: true, Midterm: false, Prefinal: false, Final: false },
  };
  const grades: StudentPeriodGrade[] = [];
  for (let i = 0; i < manyStudents.length; i++) {
    const stu = manyStudents[i];
    const isFailingStudent = i === 13; // 13 passing (~86), 1 failing (< 75) -> 13/14 = 92.86%
    grades.push(
      {
        id: `mg-${stu.id}-p1`,
        classId: 'cls-1',
        studentId: stu.id,
        period: 'Prelim',
        qaScore: isFailingStudent ? 15 : 42,
        profScore: 0,
        attScore: isFailingStudent ? 2 : 3,
        attitudeScore: isFailingStudent ? 8 : 14,
        examScore: isFailingStudent ? 12 : 42,
        adjustment: 0,
        updatedAt: '',
      },
      {
        id: `mg-${stu.id}-p2`,
        classId: 'cls-1',
        studentId: stu.id,
        period: 'Premid',
        qaScore: isFailingStudent ? 15 : 42,
        profScore: 0,
        attScore: isFailingStudent ? 2 : 3,
        attitudeScore: isFailingStudent ? 8 : 14,
        examScore: isFailingStudent ? 12 : 42,
        adjustment: 0,
        updatedAt: '',
      }
    );
  }

  // First 5 students are INCOMPLETE missing Premid permit despite ~86 standing
  const incRecords: IncRecord[] = manyStudents.map((stu, idx) => ({
    classId: 'cls-1',
    studentId: stu.id,
    permit: idx >= 5,
    permits: { Prelim: true, Premid: idx >= 5, Midterm: false, Prefinal: false, Final: false },
    incStatus: idx >= 5 ? 'PASSED' : 'INCOMPLETE',
    completionStatus: idx >= 5,
    dateComplied: '',
    finalAdjustment: 0,
  }));

  // Include 4 closed sessions and 1 open session; student #6 has 2 absences (warning)
  const sessions: AttendanceSession[] = [
    { id: 'ms1', classId: 'cls-1', period: 'Prelim', date: '2026-08-10', topic: 'L1', status: 'closed', createdAt: '' },
    { id: 'ms2', classId: 'cls-1', period: 'Prelim', date: '2026-08-12', topic: 'L2', status: 'closed', createdAt: '' },
    { id: 'ms3', classId: 'cls-1', period: 'Premid', date: '2026-09-01', topic: 'L3', status: 'closed', createdAt: '' },
    { id: 'ms4', classId: 'cls-1', period: 'Premid', date: '2026-09-03', topic: 'L4', status: 'closed', createdAt: '' },
    { id: 'ms5-open', classId: 'cls-1', period: 'Premid', date: '2026-09-05', topic: 'Live', status: 'open', createdAt: '' },
  ];
  const attendanceRecords: AttendanceRecord[] = [
    { sessionId: 'ms1', studentId: manyStudents[5].id, status: 'Absent' },
    { sessionId: 'ms2', studentId: manyStudents[5].id, status: 'Absent' },
    { sessionId: 'ms3', studentId: manyStudents[5].id, status: 'Present' },
    { sessionId: 'ms4', studentId: manyStudents[5].id, status: 'Present' },
  ];

  const summary = analyzeClass({
    classAssignment: twoPeriodCls,
    department: dept,
    subject,
    section,
    room,
    teacher,
    enrollments: manyEnrollments,
    students: manyStudents,
    grades,
    incRecords,
    sessions,
    attendanceRecords,
    passingGrade: 75,
  });

  // Live 'open' session excluded from sessionCount
  assert.equal(summary.sessionCount, 4);
  // Pass rate counts 13/14 passing regardless of mid-semester INCOMPLETE permits
  assert.equal(summary.passingCount, 13);
  assert.equal(summary.failingCount, 1);
  assert.equal(summary.passRate, 92.86);

  // Only the 1 failing student counts toward lowGradeCount; 80+ missing-permit students stay in permit_inc only
  const counts = getClassFlaggedCounts(summary);
  assert.equal(counts.lowGradeCount, 1);
  assert.equal(counts.excessiveAbsenceCount, 1);
  assert.equal(counts.flaggedCount, 7); // 5 INC + 1 attendance + 1 failing grade

  const incHighStu = summary.students.find((s) => s.studentId === manyStudents[0].id)!;
  assert.equal(incHighStu.hasIncRisk, true);
  assert.equal(incHighStu.hasLowPerformance, false);
  assert.deepEqual(incHighStu.categories, ['permit_inc']);

  // Smart overview shortcuts for absent-only student: only Go to Attendance (no Gradebook/Permits clutter)
  const attOnlyStu = summary.students.find((s) => s.studentId === manyStudents[5].id)!;
  assert.equal(attOnlyStu.riskLevel, 'warning');
  const attOverview = buildFlaggedStudentOverview({
    student: attOnlyStu,
    classAssignment: twoPeriodCls,
    grades,
    incRecord: incRecords[5],
    sessions,
    attendanceRecords,
    passingGrade: 75,
  });
  assert.deepEqual(
    attOverview.shortcuts.map((s) => s.tab),
    ['attendance']
  );
  assert.equal(attOverview.periodBreakdown.some((p) => p.isLowest), false);
});

test('buildWorkspaceAnalytics isolates incRecords per classId when a student is enrolled in multiple classes', () => {
  const stuA = students[0];
  const stuB = students[1];

  const cls1: ClassAssignment = {
    ...cls,
    id: 'cls-1',
    releases: { Prelim: true, Premid: false, Midterm: false, Prefinal: false, Final: false },
  };
  const cls2: ClassAssignment = {
    ...cls,
    id: 'cls-2',
    releases: { Prelim: true, Premid: false, Midterm: false, Prefinal: false, Final: false },
  };

  const multiEnrollments: ClassEnrollment[] = [
    { id: 'e1', classId: 'cls-1', studentId: stuA.id, masterlistNo: 1, enrolledAt: '2026-08-01T00:00:00Z' },
    { id: 'e2', classId: 'cls-1', studentId: stuB.id, masterlistNo: 2, enrolledAt: '2026-08-01T00:00:00Z' },
    { id: 'e3', classId: 'cls-2', studentId: stuA.id, masterlistNo: 1, enrolledAt: '2026-08-01T00:00:00Z' },
    { id: 'e4', classId: 'cls-2', studentId: stuB.id, masterlistNo: 2, enrolledAt: '2026-08-01T00:00:00Z' },
  ];

  const mkGrade = (classId: string, studentId: string): StudentPeriodGrade => ({
    id: `g-${classId}-${studentId}`,
    classId,
    studentId,
    period: 'Prelim',
    qaScore: 45,
    profScore: 0,
    attScore: 3,
    attitudeScore: 14,
    examScore: 45,
    adjustment: 0,
    updatedAt: '',
  });
  const multiGrades: StudentPeriodGrade[] = [
    mkGrade('cls-1', stuA.id),
    mkGrade('cls-1', stuB.id),
    mkGrade('cls-2', stuA.id),
    mkGrade('cls-2', stuB.id),
  ];

  // In cls-1, stuA has Prelim permit checked (nominal) and stuB is missing Prelim permit (flagged).
  // In cls-2, BOTH are missing Prelim permit (flagged).
  const multiInc: IncRecord[] = [
    {
      classId: 'cls-1',
      studentId: stuA.id,
      permit: true,
      permits: { Prelim: true, Premid: false, Midterm: false, Prefinal: false, Final: false },
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
    {
      classId: 'cls-1',
      studentId: stuB.id,
      permit: false,
      permits: { Prelim: false, Premid: false, Midterm: false, Prefinal: false, Final: false },
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
    {
      classId: 'cls-2',
      studentId: stuA.id,
      permit: false,
      permits: { Prelim: false, Premid: false, Midterm: false, Prefinal: false, Final: false },
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
    {
      classId: 'cls-2',
      studentId: stuB.id,
      permit: false,
      permits: { Prelim: false, Premid: false, Midterm: false, Prefinal: false, Final: false },
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
  ];

  const workspace = buildWorkspaceAnalytics({
    scope: 'program_head',
    departments: [dept],
    users: [teacher, stuA, stuB],
    subjects: [subject],
    sections: [section],
    rooms: [room],
    classes: [cls1, cls2],
    enrollments: multiEnrollments,
    grades: multiGrades,
    incRecords: multiInc,
    sessions: [],
    attendanceRecords: [],
    passingGrade: 75,
  });

  const c1 = workspace.classes.find((c) => c.classId === 'cls-1')!;
  const c2 = workspace.classes.find((c) => c.classId === 'cls-2')!;
  assert.equal(getClassFlaggedCounts(c1).flaggedCount, 1);
  assert.deepEqual(
    c1.flaggedStudents.map((s) => s.studentId),
    [stuB.id]
  );
  assert.equal(getClassFlaggedCounts(c2).flaggedCount, 2);
  assert.equal(workspace.summary.flaggedTotalCount, 3);
});




