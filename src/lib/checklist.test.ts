import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areAllPeriodPermitsChecked,
  buildClassChecklistBucketIndex,
  clampChecklistPoints,
  computeClassStudentSemestralRemarks,
  computeLegacyPermitFlag,
  countPeriodPermitTotals,
  createEmptyPeriodPermits,
  reconcileIncAndGradeIntegrity,
  resolveAutoStatusFromPermits,
  resolveIncPermits,
  summarizeChecklist,
} from './checklist';
import {
  ClassAssignment,
  ClassChecklist,
  ClassChecklistEntry,
  ClassEnrollment,
  GRADING_PERIODS,
  IncRecord,
  PeriodMaxConfig,
  StudentPeriodGrade,
} from '../types/academic';
import { DEFAULT_COMPONENT_WEIGHTS, DEFAULT_PERIOD_MAX, DEFAULT_PERIOD_WEIGHTS } from './grading';

test('resolveIncPermits handles missing records, legacy boolean permit, and period-specific permits', () => {
  assert.deepEqual(resolveIncPermits(undefined), createEmptyPeriodPermits(false));

  assert.deepEqual(resolveIncPermits({ permit: true }), {
    Prelim: true,
    Premid: true,
    Midterm: true,
    Prefinal: true,
    Final: true,
  });

  assert.deepEqual(
    resolveIncPermits({
      permit: true,
      permits: {
        Prelim: true,
        Premid: true,
        Midterm: false,
        Prefinal: false,
        Final: false,
      },
    }),
    {
      Prelim: true,
      Premid: true,
      Midterm: false,
      Prefinal: false,
      Final: false,
    }
  );
});

test('computeLegacyPermitFlag returns true when at least one grading period permit is checked', () => {
  assert.equal(computeLegacyPermitFlag(createEmptyPeriodPermits(false)), false);
  assert.equal(
    computeLegacyPermitFlag({
      Prelim: false,
      Premid: false,
      Midterm: true,
      Prefinal: false,
      Final: false,
    }),
    true
  );
});

test('areAllPeriodPermitsChecked and resolveAutoStatusFromPermits default to INCOMPLETE and auto-update from gradebook remarks', () => {
  const partialPermits = {
    Prelim: true,
    Premid: true,
    Midterm: true,
    Prefinal: true,
    Final: false,
  };
  const allPermits = createEmptyPeriodPermits(true);

  assert.equal(areAllPeriodPermitsChecked(partialPermits), false);
  assert.equal(areAllPeriodPermitsChecked(allPermits), true);

  assert.equal(
    resolveAutoStatusFromPermits({
      permits: partialPermits,
      semestralRemarks: 'Passed',
      currentStatus: 'PASSED',
    }),
    'INCOMPLETE'
  );

  assert.equal(
    resolveAutoStatusFromPermits({
      permits: allPermits,
      semestralRemarks: 'Passed',
      currentStatus: 'INCOMPLETE',
    }),
    'PASSED'
  );

  assert.equal(
    resolveAutoStatusFromPermits({
      permits: allPermits,
      semestralRemarks: 'Failed',
      currentStatus: 'INCOMPLETE',
    }),
    'FAILED'
  );

  // DROPPED stays preserved even when permits change
  assert.equal(
    resolveAutoStatusFromPermits({
      permits: allPermits,
      semestralRemarks: 'Passed',
      currentStatus: 'DROPPED',
    }),
    'DROPPED'
  );
});

test('computeClassStudentSemestralRemarks derives Passed or Failed accurately from class grades', () => {
  const periodMaxScores = {
    Prelim: { ...DEFAULT_PERIOD_MAX },
    Premid: { ...DEFAULT_PERIOD_MAX },
    Midterm: { ...DEFAULT_PERIOD_MAX },
    Prefinal: { ...DEFAULT_PERIOD_MAX },
    Final: { ...DEFAULT_PERIOD_MAX },
  } as Record<(typeof GRADING_PERIODS)[number], PeriodMaxConfig>;

  const cls = {
    componentWeights: DEFAULT_COMPONENT_WEIGHTS,
    periodWeights: DEFAULT_PERIOD_WEIGHTS,
    periodMaxScores,
  };

  const passingGrades: StudentPeriodGrade[] = GRADING_PERIODS.map((period) => ({
    id: `g-${period}`,
    classId: 'c1',
    studentId: 's1',
    period,
    qaScore: 42,
    profScore: 0,
    attScore: 3,
    attitudeScore: 14,
    examScore: 42,
    adjustment: 0,
    updatedAt: '',
  }));
  assert.equal(
    computeClassStudentSemestralRemarks({
      classAssignment: cls,
      studentId: 's1',
      grades: passingGrades,
      passingGrade: 75,
    }),
    'Passed'
  );
  assert.equal(
    computeClassStudentSemestralRemarks({
      classAssignment: cls,
      studentId: 's-missing',
      grades: passingGrades,
      passingGrade: 75,
    }),
    'Failed'
  );
});

test('countPeriodPermitTotals counts per-period permits and defaults unrecorded students to INCOMPLETE', () => {
  const incByStudent: Record<string, IncRecord> = {
    s1: {
      classId: 'c1',
      studentId: 's1',
      permit: true,
      permits: { Prelim: true, Premid: true, Midterm: true, Prefinal: true, Final: true },
      incStatus: 'PASSED',
      completionStatus: true,
      dateComplied: '2026-10-18',
      finalAdjustment: 0,
    },
    s2: {
      classId: 'c1',
      studentId: 's2',
      permit: false,
      permits: { Prelim: true, Premid: false, Midterm: false, Prefinal: false, Final: false },
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
    s3: {
      classId: 'c1',
      studentId: 's3',
      permit: false,
      incStatus: 'DROPPED',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
  };

  const totals = countPeriodPermitTotals(['s1', 's2', 's3', 's4'], incByStudent);
  assert.equal(totals.totalStudents, 4);
  assert.equal(totals.perPeriod.Prelim, 2);
  assert.equal(totals.perPeriod.Premid, 1);
  assert.equal(totals.perPeriod.Midterm, 1);
  assert.equal(totals.perPeriod.Prefinal, 1);
  assert.equal(totals.perPeriod.Final, 1);
  assert.equal(totals.incompleteCount, 2); // s2 + unrecorded s4
  assert.equal(totals.passedCount, 1);
  assert.equal(totals.failedCount, 0);
  assert.equal(totals.droppedCount, 1);
});

test('clampChecklistPoints bounds points between 0 and maxPoints', () => {
  assert.equal(clampChecklistPoints(-5, 20), 0);
  assert.equal(clampChecklistPoints(14.5, 20), 14.5);
  assert.equal(clampChecklistPoints(25, 20), 20);
  assert.equal(clampChecklistPoints(Number.NaN, 20), 0);
});

test('summarizeChecklist calculates completion rate and point averages', () => {
  const checklist: ClassChecklist = {
    id: 'chk-1',
    classId: 'c1',
    title: 'Books & Lab Manual',
    description: 'Course textbook requirement',
    period: 'All',
    hasPoints: true,
    maxPoints: 20,
    createdAt: '',
    updatedAt: '',
  };
  const entries: ClassChecklistEntry[] = [
    { checklistId: 'chk-1', studentId: 's1', checked: true, points: 20, note: '', updatedAt: '' },
    { checklistId: 'chk-1', studentId: 's2', checked: true, points: 16, note: 'Late', updatedAt: '' },
    { checklistId: 'chk-other', studentId: 's3', checked: true, points: 10, note: '', updatedAt: '' },
  ];

  const summary = summarizeChecklist(checklist, entries, ['s1', 's2', 's3', 's4']);
  assert.equal(summary.completedCount, 2);
  assert.equal(summary.totalStudents, 4);
  assert.equal(summary.completionRate, 50);
  assert.equal(summary.totalPointsAwarded, 36);
  assert.equal(summary.averagePoints, 9);

  const noPointsSummary = summarizeChecklist(
    { ...checklist, hasPoints: false },
    entries,
    ['s1', 's2', 's3', 's4']
  );
  assert.equal(noPointsSummary.averagePoints, null);
  assert.equal(noPointsSummary.totalPointsAwarded, 0);
});

test('reconcileIncAndGradeIntegrity backfills missing IncRecords, removes orphans/duplicates, and normalizes permit status', () => {
  const periodMaxScores = {
    Prelim: { ...DEFAULT_PERIOD_MAX },
    Premid: { ...DEFAULT_PERIOD_MAX },
    Midterm: { ...DEFAULT_PERIOD_MAX },
    Prefinal: { ...DEFAULT_PERIOD_MAX },
    Final: { ...DEFAULT_PERIOD_MAX },
  } as Record<(typeof GRADING_PERIODS)[number], PeriodMaxConfig>;

  const classes: ClassAssignment[] = [
    {
      id: 'c1',
      departmentId: 'd1',
      subjectId: 'sub1',
      sectionId: 'sec1',
      roomId: 'r1',
      scheduleSlot: 'Mon 8-10',
      teacherId: 't1',
      academicYear: '2026-2027',
      semester: '1st Semester',
      componentWeights: DEFAULT_COMPONENT_WEIGHTS,
      periodWeights: DEFAULT_PERIOD_WEIGHTS,
      periodMaxScores,
      releases: { Prelim: true, Premid: false, Midterm: false, Prefinal: false, Final: false },
    },
  ];

  const enrollments: ClassEnrollment[] = [
    { id: 'e1', classId: 'c1', studentId: 's1', masterlistNo: 1, enrolledAt: '' },
    { id: 'e1-dup', classId: 'c1', studentId: 's1', masterlistNo: 1, enrolledAt: '' },
    { id: 'e2', classId: 'c1', studentId: 's2', masterlistNo: 2, enrolledAt: '' },
    { id: 'e-orphan', classId: 'c-missing', studentId: 's1', masterlistNo: 1, enrolledAt: '' },
  ];

  const grades: StudentPeriodGrade[] = [
    ...GRADING_PERIODS.map((period) => ({
      id: `g-${period}`,
      classId: 'c1',
      studentId: 's1',
      period,
      qaScore: 45,
      profScore: 0,
      attScore: 3,
      attitudeScore: 14,
      examScore: 44,
      adjustment: 0,
      updatedAt: '',
    })),
    // Orphaned grade row for student not enrolled in c1
    {
      id: 'g-orphan',
      classId: 'c1',
      studentId: 's-removed',
      period: 'Prelim',
      qaScore: 20,
      profScore: 0,
      attScore: 1,
      attitudeScore: 5,
      examScore: 20,
      adjustment: 0,
      updatedAt: '',
    },
  ];

  const incRecords: IncRecord[] = [
    // s1 has all permits checked but stale INCOMPLETE status -> should normalize to PASSED
    {
      classId: 'c1',
      studentId: 's1',
      permit: false,
      permits: createEmptyPeriodPermits(true),
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
    // Orphaned incRecord for s-removed -> should be dropped
    {
      classId: 'c1',
      studentId: 's-removed',
      permit: false,
      permits: createEmptyPeriodPermits(false),
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
    // s2 has NO incRecord -> should be materialized
  ];

  const result = reconcileIncAndGradeIntegrity({
    classes,
    enrollments,
    grades,
    incRecords,
    passingGrade: 75,
  });

  assert.equal(result.changed, true);
  assert.equal(result.enrollments.length, 2);
  assert.equal(result.grades.length, 5);
  assert.equal(result.incRecords.length, 2);

  const s1Inc = result.incRecords.find((r) => r.studentId === 's1')!;
  assert.equal(s1Inc.permit, true);
  assert.equal(s1Inc.incStatus, 'PASSED');

  const s2Inc = result.incRecords.find((r) => r.studentId === 's2')!;
  assert.equal(s2Inc.permit, false);
  assert.equal(s2Inc.incStatus, 'INCOMPLETE');
  assert.deepEqual(s2Inc.permits, createEmptyPeriodPermits(false));

  // Idempotent on second run
  const second = reconcileIncAndGradeIntegrity({
    classes,
    enrollments: result.enrollments,
    grades: result.grades,
    incRecords: result.incRecords,
    passingGrade: 75,
  });
  assert.equal(second.changed, false);
});

test('buildClassChecklistBucketIndex aggregates scored checklists by period and ignores checkoff-only items', () => {
  const checklists: ClassChecklist[] = [
    {
      id: 'chk-all',
      classId: 'c1',
      title: 'Course Manual',
      description: '',
      period: 'All',
      hasPoints: true,
      maxPoints: 10,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'chk-prelim',
      classId: 'c1',
      title: 'Prelim Portfolio',
      description: '',
      period: 'Prelim',
      hasPoints: true,
      maxPoints: 20,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'chk-checkoff',
      classId: 'c1',
      title: 'Syllabus Signed',
      description: '',
      period: 'Prelim',
      hasPoints: false,
      maxPoints: 15,
      createdAt: '',
      updatedAt: '',
    },
  ];
  const entries: ClassChecklistEntry[] = [
    { checklistId: 'chk-all', studentId: 's1', checked: true, points: 10, note: '', updatedAt: '' },
    { checklistId: 'chk-prelim', studentId: 's1', checked: true, points: 25, note: 'Clamped', updatedAt: '' },
    { checklistId: 'chk-checkoff', studentId: 's1', checked: true, points: 15, note: '', updatedAt: '' },
  ];

  const index = buildClassChecklistBucketIndex(checklists, entries);
  assert.equal(index.maxPointsByPeriod.Prelim, 30);
  assert.equal(index.maxPointsByPeriod.Midterm, 10);
  assert.equal(index.checklistCountByPeriod.Prelim, 2);
  assert.equal(index.checklistCountByPeriod.Midterm, 1);

  const prelimS1 = index.getBucket('Prelim', 's1');
  assert.deepEqual(prelimS1, { points: 30, maxPoints: 30, checklistCount: 2 });

  const midtermS1 = index.getBucket('Midterm', 's1');
  assert.deepEqual(midtermS1, { points: 10, maxPoints: 10, checklistCount: 1 });

  const prelimS2 = index.getBucket('Prelim', 's2');
  assert.deepEqual(prelimS2, { points: 0, maxPoints: 30, checklistCount: 2 });
});

test('computeClassStudentSemestralRemarks factors scored checklists into the 30% bucket', () => {
  const periodMaxScores = {
    Prelim: { ...DEFAULT_PERIOD_MAX },
    Premid: { ...DEFAULT_PERIOD_MAX },
    Midterm: { ...DEFAULT_PERIOD_MAX },
    Prefinal: { ...DEFAULT_PERIOD_MAX },
    Final: { ...DEFAULT_PERIOD_MAX },
  } as Record<(typeof GRADING_PERIODS)[number], PeriodMaxConfig>;

  const cls = {
    componentWeights: DEFAULT_COMPONENT_WEIGHTS,
    periodWeights: DEFAULT_PERIOD_WEIGHTS,
    periodMaxScores,
  };

  // Without scored checklist points: qa 20/50 (64), att 15/18 (90), exam 32/50 (78.4) => exactFinal ~76.4? Let's use borderline failing scores:
  // qa 0/50 (40 -> 12), att 18/18 (100 -> 20), exam 35/50 (82 -> 41) => total 73.0 (Failed)
  const borderlineGrades: StudentPeriodGrade[] = GRADING_PERIODS.map((period) => ({
    id: `g-${period}`,
    classId: 'c1',
    studentId: 's1',
    period,
    qaScore: 0,
    profScore: 0,
    attScore: 3,
    attitudeScore: 15,
    examScore: 35,
    adjustment: 0,
    updatedAt: '',
  }));

  assert.equal(
    computeClassStudentSemestralRemarks({
      classAssignment: cls,
      studentId: 's1',
      grades: borderlineGrades,
      passingGrade: 75,
    }),
    'Failed'
  );

  // Checkoff-only checklist must not affect grade remarks
  const checkoffOnly: ClassChecklist[] = [
    {
      id: 'chk-off',
      classId: 'c1',
      title: 'Checkoff Only',
      description: '',
      period: 'All',
      hasPoints: false,
      maxPoints: 0,
      createdAt: '',
      updatedAt: '',
    },
  ];
  assert.equal(
    computeClassStudentSemestralRemarks({
      classAssignment: cls,
      studentId: 's1',
      grades: borderlineGrades,
      checklists: checkoffOnly,
      checklistEntries: [
        { checklistId: 'chk-off', studentId: 's1', checked: true, points: 50, note: '', updatedAt: '' },
      ],
      passingGrade: 75,
    }),
    'Failed'
  );

  // Scored checklist (All periods, max 50, awarded 50) raises qa from 0/50 to 50/100 (70 -> 21) => total 82 (Passed)
  const scoredChecklist: ClassChecklist[] = [
    {
      id: 'chk-scored',
      classId: 'c1',
      title: 'Term Project',
      description: '',
      period: 'All',
      hasPoints: true,
      maxPoints: 50,
      createdAt: '',
      updatedAt: '',
    },
  ];
  assert.equal(
    computeClassStudentSemestralRemarks({
      classAssignment: cls,
      studentId: 's1',
      grades: borderlineGrades,
      checklists: scoredChecklist,
      checklistEntries: [
        { checklistId: 'chk-scored', studentId: 's1', checked: true, points: 50, note: '', updatedAt: '' },
      ],
      passingGrade: 75,
    }),
    'Passed'
  );
});


