import {
  ClassAssignment,
  ClassChecklist,
  ClassChecklistEntry,
  ClassEnrollment,
  ComputedPeriodGrade,
  GradeRemarks,
  GRADING_PERIODS,
  GradingPeriod,
  IncRecord,
  IncStatus,
  PeriodPermits,
  StudentPeriodGrade,
} from '../types/academic';
import {
  ChecklistBucketContribution,
  computePeriodGrade,
  computeSemestralGrade,
  round2,
} from './grading';

export const DEFAULT_INC_STATUS: IncStatus = 'INCOMPLETE';

export function isEnrollmentDropped(
  enrollment?: Pick<ClassEnrollment, 'status'> | null,
  incRecord?: Pick<IncRecord, 'incStatus'> | null
): boolean {
  return enrollment?.status === 'dropped' || incRecord?.incStatus === 'DROPPED';
}

export function createEmptyPeriodPermits(initial = false): PeriodPermits {
  return {
    Prelim: initial,
    Premid: initial,
    Midterm: initial,
    Prefinal: initial,
    Final: initial,
  };
}

export function resolveIncPermits(
  inc?: Pick<IncRecord, 'permit' | 'permits'> | null
): PeriodPermits {
  if (!inc) {
    return createEmptyPeriodPermits(false);
  }
  if (inc.permits) {
    return {
      Prelim: Boolean(inc.permits.Prelim),
      Premid: Boolean(inc.permits.Premid),
      Midterm: Boolean(inc.permits.Midterm),
      Prefinal: Boolean(inc.permits.Prefinal),
      Final: Boolean(inc.permits.Final),
    };
  }
  return createEmptyPeriodPermits(Boolean(inc.permit));
}

export function computeLegacyPermitFlag(permits: PeriodPermits): boolean {
  return GRADING_PERIODS.some((p) => Boolean(permits[p]));
}

export function areAllPeriodPermitsChecked(permits: PeriodPermits): boolean {
  return GRADING_PERIODS.every((p) => Boolean(permits[p]));
}

export function resolveAutoStatusFromPermits(params: {
  permits: PeriodPermits;
  semestralRemarks: GradeRemarks;
  currentStatus?: IncStatus | null;
}): IncStatus {
  const { permits, semestralRemarks, currentStatus } = params;
  if (currentStatus === 'DROPPED') {
    return 'DROPPED';
  }
  if (!areAllPeriodPermitsChecked(permits)) {
    return 'INCOMPLETE';
  }
  return semestralRemarks === 'Passed' ? 'PASSED' : 'FAILED';
}

export interface PeriodChecklistBucket extends ChecklistBucketContribution {
  checklistCount: number;
}

export interface ClassChecklistBucketIndex {
  maxPointsByPeriod: Record<GradingPeriod, number>;
  checklistCountByPeriod: Record<GradingPeriod, number>;
  getBucket: (period: GradingPeriod, studentId: string) => PeriodChecklistBucket;
  getStudentBuckets: (studentId: string) => Record<GradingPeriod, PeriodChecklistBucket>;
}

export function buildClassChecklistBucketIndex(
  checklists: readonly ClassChecklist[] = [],
  checklistEntries: readonly ClassChecklistEntry[] = []
): ClassChecklistBucketIndex {
  const scoredChecklists = checklists.filter(
    (chk) => chk.hasPoints && Number(chk.maxPoints) > 0
  );

  const entryMap = new Map<string, number>();
  for (const entry of checklistEntries) {
    entryMap.set(`${entry.checklistId}::${entry.studentId}`, entry.points);
  }

  const checklistsByPeriod: Record<GradingPeriod, ClassChecklist[]> = {
    Prelim: [],
    Premid: [],
    Midterm: [],
    Prefinal: [],
    Final: [],
  };
  const maxPointsByPeriod: Record<GradingPeriod, number> = {
    Prelim: 0,
    Premid: 0,
    Midterm: 0,
    Prefinal: 0,
    Final: 0,
  };
  const checklistCountByPeriod: Record<GradingPeriod, number> = {
    Prelim: 0,
    Premid: 0,
    Midterm: 0,
    Prefinal: 0,
    Final: 0,
  };

  for (const period of GRADING_PERIODS) {
    const matching = scoredChecklists.filter(
      (chk) => chk.period === 'All' || chk.period === period
    );
    checklistsByPeriod[period] = matching;
    checklistCountByPeriod[period] = matching.length;
    maxPointsByPeriod[period] = round2(
      matching.reduce((sum, chk) => sum + Math.max(0, Number(chk.maxPoints) || 0), 0)
    );
  }

  const getBucket = (
    period: GradingPeriod,
    studentId: string
  ): PeriodChecklistBucket => {
    const matching = checklistsByPeriod[period];
    if (matching.length === 0) {
      return { points: 0, maxPoints: 0, checklistCount: 0 };
    }
    let points = 0;
    for (const chk of matching) {
      const rawPts = entryMap.get(`${chk.id}::${studentId}`) ?? 0;
      points += clampChecklistPoints(rawPts, chk.maxPoints);
    }
    return {
      points: round2(points),
      maxPoints: maxPointsByPeriod[period],
      checklistCount: matching.length,
    };
  };

  const getStudentBuckets = (
    studentId: string
  ): Record<GradingPeriod, PeriodChecklistBucket> => {
    const out = {} as Record<GradingPeriod, PeriodChecklistBucket>;
    for (const period of GRADING_PERIODS) {
      out[period] = getBucket(period, studentId);
    }
    return out;
  };

  return {
    maxPointsByPeriod,
    checklistCountByPeriod,
    getBucket,
    getStudentBuckets,
  };
}

export function computeClassStudentSemestralRemarks(params: {
  classAssignment: Pick<
    ClassAssignment,
    'periodMaxScores' | 'componentWeights' | 'periodWeights'
  >;
  studentId: string;
  grades: readonly StudentPeriodGrade[];
  checklists?: readonly ClassChecklist[];
  checklistEntries?: readonly ClassChecklistEntry[];
  finalAdjustment?: number;
  passingGrade?: number;
}): GradeRemarks {
  const {
    classAssignment,
    studentId,
    grades,
    checklists = [],
    checklistEntries = [],
    finalAdjustment = 0,
    passingGrade = 75,
  } = params;

  const bucketIndex = buildClassChecklistBucketIndex(checklists, checklistEntries);
  const periodResults = {} as Record<GradingPeriod, ComputedPeriodGrade>;
  for (const period of GRADING_PERIODS) {
    const row = grades.find((g) => g.studentId === studentId && g.period === period);
    const input = row ?? {
      qaScore: 0,
      profScore: 0,
      attScore: 0,
      attitudeScore: 0,
      examScore: 0,
      adjustment: 0,
    };
    periodResults[period] = computePeriodGrade(
      input,
      classAssignment.periodMaxScores[period],
      classAssignment.componentWeights,
      passingGrade,
      false,
      bucketIndex.getBucket(period, studentId)
    );
  }

  const sem = computeSemestralGrade(
    periodResults,
    finalAdjustment,
    classAssignment.periodWeights,
    passingGrade,
    'INCOMPLETE'
  );
  return sem.remarks;
}

export function countPeriodPermitTotals(
  studentIds: readonly string[],
  incByStudent: Record<string, IncRecord | undefined>
): {
  perPeriod: Record<GradingPeriod, number>;
  totalStudents: number;
  incompleteCount: number;
  passedCount: number;
  failedCount: number;
  droppedCount: number;
} {
  const perPeriod = {
    Prelim: 0,
    Premid: 0,
    Midterm: 0,
    Prefinal: 0,
    Final: 0,
  };
  let incompleteCount = 0;
  let passedCount = 0;
  let failedCount = 0;
  let droppedCount = 0;

  for (const studentId of studentIds) {
    const rec = incByStudent[studentId];
    const permits = resolveIncPermits(rec);
    for (const period of GRADING_PERIODS) {
      if (permits[period]) {
        perPeriod[period] += 1;
      }
    }
    const status: IncStatus = rec?.incStatus ?? DEFAULT_INC_STATUS;
    if (status === 'INCOMPLETE') incompleteCount += 1;
    else if (status === 'PASSED') passedCount += 1;
    else if (status === 'FAILED') failedCount += 1;
    else if (status === 'DROPPED') droppedCount += 1;
  }

  return {
    perPeriod,
    totalStudents: studentIds.length,
    incompleteCount,
    passedCount,
    failedCount,
    droppedCount,
  };
}

export function clampChecklistPoints(rawPoints: number, maxPoints: number): number {
  if (!Number.isFinite(rawPoints) || rawPoints <= 0) return 0;
  const max = Number.isFinite(maxPoints) && maxPoints > 0 ? maxPoints : 0;
  const clamped = Math.min(rawPoints, max);
  return Math.round(clamped * 100) / 100;
}

export interface ChecklistSummary {
  completedCount: number;
  totalStudents: number;
  completionRate: number;
  averagePoints: number | null;
  totalPointsAwarded: number;
}

export function summarizeChecklist(
  checklist: Pick<ClassChecklist, 'id' | 'hasPoints' | 'maxPoints'>,
  entries: readonly ClassChecklistEntry[],
  studentIds: readonly string[]
): ChecklistSummary {
  const entryByStudent = new Map<string, ClassChecklistEntry>();
  for (const entry of entries) {
    if (entry.checklistId === checklist.id) {
      entryByStudent.set(entry.studentId, entry);
    }
  }

  const totalStudents = studentIds.length;
  let completedCount = 0;
  let totalPointsAwarded = 0;

  for (const studentId of studentIds) {
    const entry = entryByStudent.get(studentId);
    if (!entry) continue;
    if (entry.checked) completedCount += 1;
    if (checklist.hasPoints) {
      totalPointsAwarded += clampChecklistPoints(entry.points, checklist.maxPoints);
    }
  }

  const completionRate =
    totalStudents > 0 ? Math.round((completedCount / totalStudents) * 10000) / 100 : 0;
  const averagePoints =
    checklist.hasPoints && totalStudents > 0
      ? Math.round((totalPointsAwarded / totalStudents) * 100) / 100
      : null;

  return {
    completedCount,
    totalStudents,
    completionRate,
    averagePoints,
    totalPointsAwarded: Math.round(totalPointsAwarded * 100) / 100,
  };
}

export function reconcileIncAndGradeIntegrity(params: {
  classes: readonly ClassAssignment[];
  enrollments: ClassEnrollment[];
  grades: StudentPeriodGrade[];
  incRecords: IncRecord[];
  passingGrade: number;
}): {
  changed: boolean;
  enrollments: ClassEnrollment[];
  grades: StudentPeriodGrade[];
  incRecords: IncRecord[];
} {
  const { classes, enrollments, grades, incRecords, passingGrade } = params;
  let changed = false;

  const classById = new Map(classes.map((c) => [c.id, c]));

  // 1. Deduplicate enrollments and remove orphaned enrollments for missing classes
  const enrollmentKeys = new Set<string>();
  const cleanEnrollments: ClassEnrollment[] = [];
  for (const enr of enrollments) {
    if (!classById.has(enr.classId)) {
      changed = true;
      continue;
    }
    const key = `${enr.classId}::${enr.studentId}`;
    if (enrollmentKeys.has(key)) {
      changed = true;
      continue;
    }
    enrollmentKeys.add(key);
    cleanEnrollments.push(enr);
  }

  // 2. Deduplicate grades and remove orphaned grades for un-enrolled students/classes
  const gradeKeys = new Set<string>();
  const cleanGrades: StudentPeriodGrade[] = [];
  for (const g of grades) {
    const enrKey = `${g.classId}::${g.studentId}`;
    if (!enrollmentKeys.has(enrKey)) {
      changed = true;
      continue;
    }
    const gKey = `${g.classId}::${g.studentId}::${g.period}`;
    if (gradeKeys.has(gKey)) {
      changed = true;
      continue;
    }
    gradeKeys.add(gKey);
    cleanGrades.push(g);
  }

  // 3. Deduplicate incRecords, remove orphans, normalize permits/flags, and backfill missing enrolled students
  const incByKey = new Map<string, IncRecord>();
  for (const rec of incRecords) {
    const key = `${rec.classId}::${rec.studentId}`;
    if (!enrollmentKeys.has(key)) {
      changed = true;
      continue;
    }
    if (incByKey.has(key)) {
      changed = true;
    }
    incByKey.set(key, rec);
  }

  const gradesByClass = new Map<string, StudentPeriodGrade[]>();
  for (const g of cleanGrades) {
    const arr = gradesByClass.get(g.classId) ?? [];
    arr.push(g);
    gradesByClass.set(g.classId, arr);
  }

  const cleanIncRecords: IncRecord[] = [];
  for (let i = 0; i < cleanEnrollments.length; i++) {
    const enr = cleanEnrollments[i];
    const key = `${enr.classId}::${enr.studentId}`;
    const existing = incByKey.get(key);
    const cls = classById.get(enr.classId);

    if (!existing) {
      changed = true;
      cleanIncRecords.push({
        classId: enr.classId,
        studentId: enr.studentId,
        permit: false,
        permits: createEmptyPeriodPermits(false),
        incStatus: enr.status === 'dropped' ? 'DROPPED' : DEFAULT_INC_STATUS,
        completionStatus: false,
        dateComplied: '',
        finalAdjustment: 0,
      });
      continue;
    }

    const normalizedPermits = resolveIncPermits(existing);
    const normalizedPermit = computeLegacyPermitFlag(normalizedPermits);
    let nextStatus: IncStatus =
      enr.status === 'dropped' ? 'DROPPED' : (existing.incStatus ?? DEFAULT_INC_STATUS);
    if (nextStatus === 'DROPPED' && enr.status !== 'dropped') {
      cleanEnrollments[i] = { ...enr, status: 'dropped' };
      changed = true;
    }
    if (cls && nextStatus !== 'DROPPED') {
      const semRemarks = computeClassStudentSemestralRemarks({
        classAssignment: cls,
        studentId: enr.studentId,
        grades: gradesByClass.get(cls.id) ?? [],
        finalAdjustment: existing.finalAdjustment ?? 0,
        passingGrade,
      });
      nextStatus = resolveAutoStatusFromPermits({
        permits: normalizedPermits,
        semestralRemarks: semRemarks,
        currentStatus: nextStatus,
      });
    }

    const permitsDiffer =
      !existing.permits ||
      GRADING_PERIODS.some(
        (p) => Boolean(existing.permits?.[p]) !== normalizedPermits[p]
      );
    if (
      permitsDiffer ||
      existing.permit !== normalizedPermit ||
      existing.incStatus !== nextStatus
    ) {
      changed = true;
    }

    cleanIncRecords.push({
      ...existing,
      permit: normalizedPermit,
      permits: normalizedPermits,
      incStatus: nextStatus,
    });
  }

  return {
    changed,
    enrollments: cleanEnrollments,
    grades: cleanGrades,
    incRecords: cleanIncRecords,
  };
}

