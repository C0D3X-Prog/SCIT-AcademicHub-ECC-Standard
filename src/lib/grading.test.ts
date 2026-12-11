import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  aggregateActivitiesForStudent,
  computeAttendanceSummaryForStudent,
  computeEquivalent,
  computePeriodGrade,
  computeSemestralGrade,
  computeStudentRecordSummary,
  DEFAULT_COMPONENT_LABELS,
  DEFAULT_COMPONENT_WEIGHTS,
  DEFAULT_PERIOD_WEIGHTS,
  deriveComponentPolicyFromRubric,
  resolveDepartmentWeights,
  weightsMatch,
} from './grading';
import { buildClassRecordWorkbook, parseUserBulkExcelBuffer } from './excel';
import {
  Activity,
  ActivityScore,
  AttendanceRecord,
  AttendanceSession,
  ClassAssignment,
  ComputedPeriodGrade,
  GRADING_PERIODS,
  GradingPeriod,
} from '../types/academic';

test('computeEquivalent matches institutional 60/40 transmutation scale', () => {
  assert.equal(computeEquivalent(0, 50), 40);
  assert.equal(computeEquivalent(50, 50), 100);
  assert.equal(computeEquivalent(36, 50), 83.2);
  assert.equal(computeEquivalent(9, 15), 76);
  assert.equal(computeEquivalent(6.75, 12), 73.75);
});

test('computePeriodGrade matches Prelim sheet row 11 (Abadiez, Jhony Jon)', () => {
  const result = computePeriodGrade(
    {
      qaScore: 36,
      profScore: 0,
      attScore: 1,
      attitudeScore: 4,
      examScore: 40,
      adjustment: 1,
    },
    { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
    DEFAULT_COMPONENT_WEIGHTS,
    75
  );

  assert.equal(result.qaEquivalent, 83.2);
  assert.equal(result.qaWeighted, 24.96);
  assert.equal(result.attEquivalent, 56.67);
  assert.equal(result.attWeighted, 11.33);
  assert.equal(result.examEquivalent, 88);
  assert.equal(result.examWeighted, 44);
  assert.equal(result.withDecimal, 80.29);
  assert.equal(result.roundOff, 80);
  assert.equal(result.grade, 81);
  assert.equal(result.remarks, 'Passed');
});

test('computePeriodGrade marks Failed when unrounded exactFinal < 75 even if roundOff+adj == 75 (Premid Libre, Clyde)', () => {
  const result = computePeriodGrade(
    {
      qaScore: 30,
      profScore: 0,
      attScore: 0,
      attitudeScore: 0,
      examScore: 35,
      adjustment: 3,
    },
    { qaMax: 50, profMax: 0, attMax: 1, attitudeMax: 5, examMax: 50 },
    DEFAULT_COMPONENT_WEIGHTS,
    75
  );

  assert.equal(result.withDecimal, 71.8);
  assert.equal(result.roundOff, 72);
  assert.equal(result.grade, 75);
  assert.equal(result.exactFinal, 74.8);
  assert.equal(result.remarks, 'Failed');
});

test('computeSemestralGrade matches Graduating Student Grade sheet (Awag, Justine Jeff L.)', () => {
  const periodInputs: Array<[GradingPeriod, number]> = [
    ['Prelim', 86.7],
    ['Premid', 92.8],
    ['Midterm', 85.0],
    ['Prefinal', 73.6],
    ['Final', 86.2],
  ];
  const results = {} as Record<GradingPeriod, ComputedPeriodGrade>;
  for (const [period, withDecimal] of periodInputs) {
    results[period] = {
      qaRaw: 0,
      qaMax: 50,
      qaEquivalent: 80,
      qaWeighted: 24,
      attRaw: 0,
      attMax: 10,
      attEquivalent: 80,
      attWeighted: 16,
      examRaw: 0,
      examMax: 50,
      examEquivalent: 80,
      examWeighted: 40,
      withDecimal,
      roundOff: Math.round(withDecimal),
      adjustment: 0,
      exactFinal: withDecimal,
      grade: Math.round(withDecimal),
      remarks: withDecimal >= 75 ? 'Passed' : 'Failed',
    };
  }

  const sem = computeSemestralGrade(results, 0, DEFAULT_PERIOD_WEIGHTS, 75, 'PASSED');
  assert.equal(sem.semestralWithDecimal, 84.86);
  assert.equal(sem.roundOff, 85);
  assert.equal(sem.finalGrade, 85);
  assert.equal(sem.remarks, 'Passed');

  const semIncompleteStatus = computeSemestralGrade(
    results,
    0,
    DEFAULT_PERIOD_WEIGHTS,
    75,
    'INCOMPLETE'
  );
  assert.equal(semIncompleteStatus.remarks, 'Passed');
  assert.equal(semIncompleteStatus.incStatus, 'INCOMPLETE');

  const periodEvenIfFlagged = computePeriodGrade(
    { qaScore: 40, profScore: 0, attScore: 3, attitudeScore: 14, examScore: 42, adjustment: 0 },
    { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
    DEFAULT_COMPONENT_WEIGHTS,
    75,
    true
  );
  assert.equal(periodEvenIfFlagged.remarks, 'Passed');
});

test('attendance calculation awards Present=1, Excused=1, Late=0.75, Absent=0', () => {
  const sessions: AttendanceSession[] = [
    { id: 's1', classId: 'c1', period: 'Prelim', date: '2026-08-10', topic: 'Intro', createdAt: '' },
    { id: 's2', classId: 'c1', period: 'Prelim', date: '2026-08-17', topic: 'Lab 1', createdAt: '' },
    { id: 's3', classId: 'c1', period: 'Prelim', date: '2026-08-24', topic: 'Lab 2', createdAt: '' },
    { id: 's4', classId: 'c1', period: 'Prelim', date: '2026-08-31', topic: 'Lab 3', createdAt: '' },
  ];
  const records: AttendanceRecord[] = [
    { sessionId: 's1', studentId: 'st1', status: 'Present' },
    { sessionId: 's2', studentId: 'st1', status: 'Late' },
    { sessionId: 's3', studentId: 'st1', status: 'Excused' },
    { sessionId: 's4', studentId: 'st1', status: 'Absent' },
  ];

  const summary = computeAttendanceSummaryForStudent(sessions, records, 'st1');
  assert.equal(summary.points, 2.75);
  assert.equal(summary.maxPoints, 4);
  assert.equal(summary.ratePercent, 68.75);
});

test('computeAttendanceSummaryForStudent excludes open sessions until closed', () => {
  const sessions: AttendanceSession[] = [
    { id: 's1', classId: 'c1', period: 'Prelim', date: '2026-08-10', topic: 'Closed Meeting', status: 'closed', createdAt: '' },
    { id: 's2', classId: 'c1', period: 'Prelim', date: '2026-08-17', topic: 'Live Roll Call', status: 'open', createdAt: '' },
  ];
  const records: AttendanceRecord[] = [
    { sessionId: 's1', studentId: 'st1', status: 'Present' },
  ];

  const summary = computeAttendanceSummaryForStudent(sessions, records, 'st1');
  assert.equal(summary.maxPoints, 1);
  assert.equal(summary.points, 1);
  assert.equal(summary.ratePercent, 100);
});

test('aggregateActivitiesForStudent groups quizzes, professionalism, participation, and exams', () => {
  const activities: Activity[] = [
    { id: 'a1', classId: 'c1', period: 'Prelim', date: '2026-11-25', title: 'Quiz 1', type: 'Quiz', maxScore: 20, createdAt: '' },
    { id: 'a2', classId: 'c1', period: 'Prelim', date: '2026-11-26', title: 'Lab HW', type: 'Assignment', maxScore: 30, createdAt: '' },
    { id: 'a3', classId: 'c1', period: 'Prelim', date: '2026-11-28', title: 'Prelim Exam', type: 'Examination', maxScore: 50, createdAt: '' },
  ];
  const scores: ActivityScore[] = [
    { activityId: 'a1', studentId: 'st1', score: 15 },
    { activityId: 'a2', studentId: 'st1', score: 25 },
    { activityId: 'a3', studentId: 'st1', score: 44 },
  ];

  const agg = aggregateActivitiesForStudent(activities, scores, 'st1');
  assert.equal(agg.qaScore, 40);
  assert.equal(agg.qaMax, 50);
  assert.equal(agg.examScore, 44);
  assert.equal(agg.examMax, 50);
});

test('Excel workbook export produces all 8 institutional sheets and bulk import validates rows', () => {
  const assignment: ClassAssignment = {
    id: 'c1',
    departmentId: 'd1',
    subjectId: 'sub1',
    sectionId: 'sec1',
    roomId: 'r1',
    scheduleSlot: 'Mon 8:00 AM - 11:00 AM',
    teacherId: 't1',
    academicYear: '2026-2027',
    semester: '1st Semester',
    componentWeights: DEFAULT_COMPONENT_WEIGHTS,
    periodWeights: DEFAULT_PERIOD_WEIGHTS,
    periodMaxScores: {
      Prelim: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
      Premid: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
      Midterm: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
      Prefinal: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
      Final: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
    },
    releases: { Prelim: true, Premid: false, Midterm: false, Prefinal: false, Final: false },
  };

  const grades: Record<string, Record<GradingPeriod, {
    qaScore: number; profScore: number; attScore: number; attitudeScore: number; examScore: number; adjustment: number;
  }>> = {
    st1: {} as Record<GradingPeriod, {
      qaScore: number; profScore: number; attScore: number; attitudeScore: number; examScore: number; adjustment: number;
    }>,
  };
  for (const p of GRADING_PERIODS) {
    grades.st1[p] = { qaScore: 40, profScore: 0, attScore: 3, attitudeScore: 12, examScore: 42, adjustment: 0 };
  }

  const wb = buildClassRecordWorkbook({
    assignment,
    subject: { id: 'sub1', code: 'GE 104', title: 'Living in the IT Era', units: 3, departmentId: 'd1' },
    section: { id: 'sec1', name: 'BSCRIM 1B', yearLevel: 1, departmentId: 'd1' },
    room: { id: 'r1', name: 'Room 5', capacity: 45, building: 'Main Hall' },
    teacher: {
      id: 't1',
      email: 'teacher@veritas.edu',
      fullName: 'Prof. Elena Ramos',
      role: 'teacher',
      departmentId: 'd1',
      identifier: 'TCH-001',
      active: true,
      createdAt: '',
    },
    roster: [
      {
        enrollment: { id: 'e1', classId: 'c1', studentId: 'st1', masterlistNo: 1, enrolledAt: '' },
        student: {
          id: 'st1',
          email: 'st1@veritas.edu',
          fullName: 'Abadiez, Jhony Jon',
          role: 'student',
          departmentId: 'd1',
          identifier: '2026-0001',
          active: true,
          createdAt: '',
        },
      },
    ],
    grades,
    incRecords: {},
    activities: [],
    activityScores: [],
    sessions: [],
    attendanceRecords: [],
    passingGrade: 75,
  });

  assert.deepEqual(wb.SheetNames, [
    'Prelim',
    'Premid',
    'Midterm',
    'Prefinal',
    'Final',
    'Average',
    'Class Record',
    'INC Sheet',
  ]);

  // Verify bulk Excel import parsing & error detection
  const importWb = XLSX.utils.book_new();
  const importSheet = XLSX.utils.aoa_to_sheet([
    ['Student ID', 'Full Name', 'Email', 'Course', 'Year'],
    ['2026-0901', 'Santos, Maria', 'maria@veritas.edu', 'BSIT', 3],
    ['2026-0901', 'Duplicate Id', 'dup@veritas.edu', 'BSIT', 2],
    ['', 'Missing Id', 'bad-email', 'BSCRIM', 1],
  ]);
  XLSX.utils.book_append_sheet(importWb, importSheet, 'Students');
  const buf = XLSX.write(importWb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const parsed = parseUserBulkExcelBuffer(buf, 'student');
  assert.equal(parsed.valid.length, 1);
  assert.equal(parsed.errors.length, 2);
});

test('resolveDepartmentWeights prefers department policy and falls back to settings/defaults', () => {
  const fallback = resolveDepartmentWeights(null, {
    defaultComponentWeights: { qa: 35, attendance: 15, exam: 50 },
    defaultPeriodWeights: { Prelim: 15, Premid: 15, Midterm: 20, Prefinal: 20, Final: 30 },
  });
  assert.deepEqual(fallback.componentWeights, { qa: 35, attendance: 15, exam: 50 });
  assert.deepEqual(fallback.periodWeights, {
    Prelim: 15,
    Premid: 15,
    Midterm: 20,
    Prefinal: 20,
    Final: 30,
  });
  assert.deepEqual(fallback.componentLabels, DEFAULT_COMPONENT_LABELS);

  const custom = resolveDepartmentWeights(
    {
      componentWeights: { qa: 40, attendance: 10, exam: 50 },
      periodWeights: { Prelim: 10, Premid: 20, Midterm: 20, Prefinal: 20, Final: 30 },
      componentLabels: { qa: 'Lab & Quizzes', attendance: 'Attendance & Conduct', exam: 'Practicum Exam' },
    },
    null
  );
  assert.deepEqual(custom.componentWeights, { qa: 40, attendance: 10, exam: 50 });
  assert.deepEqual(custom.componentLabels, {
    qa: 'Lab & Quizzes',
    attendance: 'Attendance & Conduct',
    exam: 'Practicum Exam',
  });
});

test('weightsMatch compares component and grading period weights accurately', () => {
  const base = {
    componentWeights: { qa: 30, attendance: 20, exam: 50 },
    periodWeights: { Prelim: 20, Premid: 20, Midterm: 20, Prefinal: 20, Final: 20 },
  };
  assert.equal(
    weightsMatch(base, {
      componentWeights: { qa: 30, attendance: 20, exam: 50 },
      periodWeights: { Prelim: 20, Premid: 20, Midterm: 20, Prefinal: 20, Final: 20 },
    }),
    true
  );
  assert.equal(
    weightsMatch(base, {
      componentWeights: { qa: 40, attendance: 10, exam: 50 },
      periodWeights: { Prelim: 20, Premid: 20, Midterm: 20, Prefinal: 20, Final: 20 },
    }),
    false
  );
  assert.equal(
    weightsMatch(base, {
      componentWeights: { qa: 30, attendance: 20, exam: 50 },
      periodWeights: { Prelim: 15, Premid: 15, Midterm: 20, Prefinal: 20, Final: 30 },
    }),
    false
  );
});

test('deriveComponentPolicyFromRubric aggregates multi-item department grading rubrics', () => {
  const derived = deriveComponentPolicyFromRubric([
    { id: 'r1', name: 'Quizzes', category: 'qa', weight: 20 },
    { id: 'r2', name: 'Lab Practicum', category: 'qa', weight: 25 },
    { id: 'r3', name: 'Attendance', category: 'attendance', weight: 10 },
    { id: 'r4', name: 'Final Project & Exam', category: 'exam', weight: 45 },
  ]);
  assert.deepEqual(derived.componentWeights, { qa: 45, attendance: 10, exam: 45 });
  assert.deepEqual(derived.componentLabels, {
    qa: 'Quizzes + Lab Practicum',
    attendance: 'Attendance',
    exam: 'Final Project & Exam',
  });

  const deptResolved = resolveDepartmentWeights(
    {
      gradingRubric: [
        { id: 'r1', name: 'Capstone Output', category: 'qa', weight: 60 },
        { id: 'r2', name: 'Oral Defense', category: 'exam', weight: 40 },
      ],
    },
    null
  );
  assert.deepEqual(deptResolved.componentWeights, { qa: 60, attendance: 0, exam: 40 });
  assert.equal(deptResolved.gradingRubric.length, 2);
});

test('computeStudentRecordSummary computes full 5-period semestral grade and partial-period weighted average', () => {
  const periodMaxScores = {
    Prelim: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
    Premid: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
    Midterm: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
    Prefinal: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
    Final: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
  };

  // Full 5 periods
  const fullGrades = GRADING_PERIODS.map((period) => ({
    studentId: 'stu-1',
    period,
    qaScore: 40,
    profScore: 0,
    attScore: 3,
    attitudeScore: 12,
    examScore: 42,
    adjustment: 0,
  }));
  const fullSummary = computeStudentRecordSummary({
    studentId: 'stu-1',
    grades: fullGrades,
    periodMaxScores,
    componentWeights: DEFAULT_COMPONENT_WEIGHTS,
    periodWeights: DEFAULT_PERIOD_WEIGHTS,
    passingGrade: 75,
    finalAdjustment: 1,
    incStatus: 'PASSED',
  });
  assert.equal(fullSummary.isCompleteSemestral, true);
  assert.equal(fullSummary.recordedPeriodsCount, 5);
  assert.equal(fullSummary.roundedAverage, (fullSummary.periodGrades.Prelim?.grade ?? 0) + 1);
  assert.equal(fullSummary.remarks, 'Passed');

  // Partial 2 periods with unequal weights (Prelim 15%, Premid 25%)
  const partialSummary = computeStudentRecordSummary({
    studentId: 'stu-2',
    grades: [
      {
        studentId: 'stu-2',
        period: 'Prelim',
        qaScore: 50,
        profScore: 0,
        attScore: 3,
        attitudeScore: 15,
        examScore: 50,
        adjustment: 0,
      },
      {
        studentId: 'stu-2',
        period: 'Premid',
        qaScore: 0,
        profScore: 0,
        attScore: 0,
        attitudeScore: 0,
        examScore: 0,
        adjustment: 0,
      },
    ],
    periodMaxScores,
    componentWeights: DEFAULT_COMPONENT_WEIGHTS,
    periodWeights: { Prelim: 15, Premid: 25, Midterm: 20, Prefinal: 20, Final: 20 },
    passingGrade: 75,
  });
  // (100 * 15 + 40 * 25) / (15 + 25) = 2500 / 40 = 62.5
  assert.equal(partialSummary.isCompleteSemestral, false);
  assert.equal(partialSummary.recordedPeriodsCount, 2);
  assert.equal(partialSummary.exactAverage, 62.5);
  assert.equal(partialSummary.roundedAverage, 63);
  assert.equal(partialSummary.remarks, 'Failed');

  // Empty student
  const emptySummary = computeStudentRecordSummary({
    studentId: 'stu-3',
    grades: [],
    periodMaxScores,
    componentWeights: DEFAULT_COMPONENT_WEIGHTS,
    periodWeights: DEFAULT_PERIOD_WEIGHTS,
    passingGrade: 75,
  });
  assert.equal(emptySummary.exactAverage, null);
  assert.equal(emptySummary.roundedAverage, null);
  assert.equal(emptySummary.remarks, null);
});

test('DEFAULT_COMPONENT_LABELS uses Q/A & Activities and resolveDepartmentWeights migrates legacy Q/A & Prof', () => {
  assert.equal(DEFAULT_COMPONENT_LABELS.qa, 'Q/A & Activities');

  const migratedFromLabels = resolveDepartmentWeights(
    {
      componentWeights: DEFAULT_COMPONENT_WEIGHTS,
      periodWeights: DEFAULT_PERIOD_WEIGHTS,
      componentLabels: {
        qa: 'Q/A & Prof',
        attendance: 'Attendance & Attitude',
        exam: 'Examination',
      },
    },
    null
  );
  assert.equal(migratedFromLabels.componentLabels.qa, 'Q/A & Activities');

  const migratedFromRubric = resolveDepartmentWeights(
    {
      gradingRubric: [
        {
          id: 'r-qa',
          name: 'Q/A & Prof',
          category: 'qa',
          weight: 30,
          description: 'Quizzes, assignments, activities, and professionalism',
        },
        { id: 'r-att', name: 'Attendance', category: 'attendance', weight: 20 },
        { id: 'r-exam', name: 'Exam', category: 'exam', weight: 50 },
      ],
    },
    null
  );
  assert.equal(migratedFromRubric.componentLabels.qa, 'Q/A & Activities');
  assert.equal(migratedFromRubric.gradingRubric[0].name, 'Q/A & Activities');
  assert.equal(
    migratedFromRubric.gradingRubric[0].description,
    'Quizzes, assignments, activities, and scored checklists'
  );
});

test('computePeriodGrade excludes legacy profScore/profMax and integrates scored checklist buckets', () => {
  const baseline = computePeriodGrade(
    {
      qaScore: 30,
      profScore: 0,
      attScore: 3,
      attitudeScore: 15,
      examScore: 40,
      adjustment: 0,
    },
    { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
    DEFAULT_COMPONENT_WEIGHTS,
    75
  );

  // Legacy non-zero profScore/profMax must be ignored so old backup records do not skew totals
  const withLegacyProf = computePeriodGrade(
    {
      qaScore: 30,
      profScore: 18,
      attScore: 3,
      attitudeScore: 15,
      examScore: 40,
      adjustment: 0,
    },
    { qaMax: 50, profMax: 20, attMax: 3, attitudeMax: 15, examMax: 50 },
    DEFAULT_COMPONENT_WEIGHTS,
    75
  );
  assert.deepEqual(withLegacyProf, baseline);

  // Scored checklist (+20 / 20) rolls into qaRaw=50 and qaMax=70 -> equiv=82.86
  const withChecklist = computePeriodGrade(
    {
      qaScore: 30,
      profScore: 0,
      attScore: 3,
      attitudeScore: 15,
      examScore: 40,
      adjustment: 0,
    },
    { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
    DEFAULT_COMPONENT_WEIGHTS,
    75,
    false,
    { points: 20, maxPoints: 20 }
  );
  assert.equal(withChecklist.qaRaw, 50);
  assert.equal(withChecklist.qaMax, 70);
  assert.equal(withChecklist.qaEquivalent, 82.86);
  assert.equal(withChecklist.qaWeighted, 24.86);
  assert.ok(withChecklist.exactFinal > baseline.exactFinal);

  const periodMaxScores = {
    Prelim: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
    Premid: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
    Midterm: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
    Prefinal: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
    Final: { qaMax: 50, profMax: 0, attMax: 3, attitudeMax: 15, examMax: 50 },
  };
  const summaryWithChecklistOnlyPeriod = computeStudentRecordSummary({
    studentId: 'stu-chk',
    grades: [],
    periodMaxScores,
    componentWeights: DEFAULT_COMPONENT_WEIGHTS,
    periodWeights: DEFAULT_PERIOD_WEIGHTS,
    passingGrade: 75,
    checklistBuckets: {
      Prelim: { points: 20, maxPoints: 20 },
    },
  });
  assert.equal(summaryWithChecklistOnlyPeriod.recordedPeriodsCount, 1);
  assert.equal(summaryWithChecklistOnlyPeriod.periodGrades.Prelim?.qaRaw, 20);
  assert.equal(summaryWithChecklistOnlyPeriod.periodGrades.Prelim?.qaMax, 70);
});




