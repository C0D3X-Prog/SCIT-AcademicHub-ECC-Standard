import {
  AttendanceRecord,
  AttendanceSession,
  ClassAssignment,
  ClassEnrollment,
  Department,
  GRADING_PERIODS,
  GradingPeriod,
  IncRecord,
  IncStatus,
  PeriodPermits,
  StudentPeriodGrade,
  Subject,
  Section,
  Room,
  UserAccount,
  AuditLog,
} from '../types/academic';
import {
  computeAttendanceSummaryForStudent,
  computePeriodGrade,
  round2,
} from './grading';
import { areAllPeriodPermitsChecked, resolveIncPermits } from './checklist';

export interface AnalyticsThresholds {
  warningAbsences: number;
  criticalAbsences: number;
  warningAbsenceRate: number;
  criticalAbsenceRate: number;
  borderlineMargin: number;
}

export const DEFAULT_ANALYTICS_THRESHOLDS: AnalyticsThresholds = {
  warningAbsences: 2,
  criticalAbsences: 3,
  warningAbsenceRate: 15,
  criticalAbsenceRate: 25,
  borderlineMargin: 3,
};

export type RiskLevel = 'critical' | 'warning' | 'watch' | 'nominal';
export type AttendanceRiskLevel = 'critical' | 'warning' | 'nominal';
export type PerformanceRiskLevel = 'critical' | 'warning' | 'watch' | 'nominal';

export interface StudentRiskRecord {
  studentId: string;
  studentName: string;
  identifier: string;
  masterlistNo: number;
  // Attendance metrics
  totalSessions: number;
  presentCount: number;
  lateCount: number;
  excusedCount: number;
  absentCount: number;
  attendanceRate: number; // 0-100
  absenceRate: number; // 0-100
  // Grade metrics
  evaluatedPeriods: GradingPeriod[];
  runningStanding: number | null;
  latestPeriod: GradingPeriod | null;
  latestPeriodGrade: number | null;
  lowestPeriod: GradingPeriod | null;
  lowestPeriodGrade: number | null;
  componentAverages: {
    qaEquivalent: number;
    attEquivalent: number;
    examEquivalent: number;
  } | null;
  weakestComponent: 'Q/A & Prof' | 'Attendance & Attitude' | 'Examination' | null;
  incStatus: IncStatus;
  // Risk flags
  attendanceRisk: AttendanceRiskLevel;
  performanceRisk: PerformanceRiskLevel;
  hasExcessiveAbsences: boolean;
  hasLowPerformance: boolean;
  riskLevel: RiskLevel;
  reasons: string[];
}

export type FlaggedQuickActionType = 'attendance' | 'gradebook' | 'checklist';

export interface FlaggedStudentTarget {
  studentId: string;
  studentName: string;
  identifier: string;
  masterlistNo: number;
  riskLevel: RiskLevel;
  reasons: string[];
  hasExcessiveAbsences: boolean;
  hasLowPerformance: boolean;
  incStatus: IncStatus;
  weakestComponent: StudentRiskRecord['weakestComponent'];
  lowestPeriod: GradingPeriod | null;
  lowestPeriodGrade: number | null;
  evaluatedPeriods: GradingPeriod[];
  destinationTab: FlaggedQuickActionType;
  targetPeriod: GradingPeriod | null;
  targetSessionId: string | null;
  absentSessionIds: string[];
  lateSessionIds: string[];
}

export function isStudentFlagged(student: Pick<StudentRiskRecord, 'hasExcessiveAbsences' | 'hasLowPerformance' | 'performanceRisk'>): boolean {
  return (
    student.hasExcessiveAbsences ||
    student.hasLowPerformance ||
    student.performanceRisk === 'watch'
  );
}

export function resolveFlaggedStudentTarget(params: {
  student: StudentRiskRecord;
  action: FlaggedQuickActionType;
  sessions: readonly AttendanceSession[];
  attendanceRecords: readonly AttendanceRecord[];
  overridePeriod?: GradingPeriod;
  overrideSessionId?: string;
}): FlaggedStudentTarget {
  const {
    student,
    action,
    sessions,
    attendanceRecords,
    overridePeriod,
    overrideSessionId,
  } = params;

  const sortedSessions = [...sessions].sort(
    (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)
  );
  const statusBySession = new Map<string, AttendanceRecord['status']>();
  for (const rec of attendanceRecords) {
    if (rec.studentId === student.studentId) {
      statusBySession.set(rec.sessionId, rec.status);
    }
  }

  const absentSessionIds: string[] = [];
  const lateSessionIds: string[] = [];
  for (const ses of sortedSessions) {
    const status = statusBySession.get(ses.id);
    if (status === 'Absent') {
      absentSessionIds.push(ses.id);
    } else if (status === 'Late') {
      lateSessionIds.push(ses.id);
    }
  }

  let targetSessionId: string | null = null;
  let targetPeriod: GradingPeriod | null = null;

  if (action === 'attendance') {
    targetSessionId =
      overrideSessionId ??
      absentSessionIds[0] ??
      lateSessionIds[0] ??
      sortedSessions[0]?.id ??
      null;
    const matchedSession = sortedSessions.find((s) => s.id === targetSessionId);
    targetPeriod = matchedSession?.period ?? null;
  } else if (action === 'gradebook') {
    targetPeriod =
      overridePeriod ?? student.lowestPeriod ?? student.latestPeriod ?? 'Prelim';
  }

  return {
    studentId: student.studentId,
    studentName: student.studentName,
    identifier: student.identifier,
    masterlistNo: student.masterlistNo,
    riskLevel: student.riskLevel,
    reasons: [...student.reasons],
    hasExcessiveAbsences: student.hasExcessiveAbsences,
    hasLowPerformance: student.hasLowPerformance,
    incStatus: student.incStatus,
    weakestComponent: student.weakestComponent,
    lowestPeriod: student.lowestPeriod,
    lowestPeriodGrade: student.lowestPeriodGrade,
    evaluatedPeriods: [...student.evaluatedPeriods],
    destinationTab: action,
    targetPeriod,
    targetSessionId,
    absentSessionIds,
    lateSessionIds,
  };
}

export interface FlaggedShortcutItem {
  id: string;
  tab: FlaggedQuickActionType;
  label: string;
  detail: string;
  tone: 'danger' | 'warning' | 'info';
  targetPeriod?: GradingPeriod;
  targetSessionId?: string;
}

export interface FlaggedStudentOverview {
  student: StudentRiskRecord;
  passingGrade: number;
  periodBreakdown: Array<{
    period: GradingPeriod;
    grade: number;
    passed: boolean;
    released: boolean;
    isLowest: boolean;
  }>;
  flaggedSessions: Array<{
    sessionId: string;
    date: string;
    topic: string;
    period: GradingPeriod;
    status: 'Absent' | 'Late';
  }>;
  permits: PeriodPermits;
  missingPermitPeriods: GradingPeriod[];
  shortcuts: FlaggedShortcutItem[];
}

export function buildFlaggedStudentOverview(params: {
  student: StudentRiskRecord;
  classAssignment: ClassAssignment;
  grades: readonly StudentPeriodGrade[];
  incRecord?: IncRecord | null;
  sessions: readonly AttendanceSession[];
  attendanceRecords: readonly AttendanceRecord[];
  passingGrade: number;
}): FlaggedStudentOverview {
  const {
    student,
    classAssignment,
    grades,
    incRecord,
    sessions,
    attendanceRecords,
    passingGrade,
  } = params;

  const periodBreakdown = student.evaluatedPeriods.map((period) => {
    const g = grades.find(
      (row) =>
        row.classId === classAssignment.id &&
        row.studentId === student.studentId &&
        row.period === period
    ) ?? {
      qaScore: 0,
      profScore: 0,
      attScore: 0,
      attitudeScore: 0,
      examScore: 0,
      adjustment: 0,
    };
    const computed = computePeriodGrade(
      g,
      classAssignment.periodMaxScores[period],
      classAssignment.componentWeights,
      passingGrade
    );
    return {
      period,
      grade: computed.exactFinal,
      passed: computed.exactFinal >= passingGrade,
      released: Boolean(classAssignment.releases[period]),
      isLowest: student.lowestPeriod === period,
    };
  });

  const sortedSessions = [...sessions]
    .filter((s) => s.classId === classAssignment.id)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

  const statusBySession = new Map<string, AttendanceRecord['status']>();
  for (const rec of attendanceRecords) {
    if (rec.studentId === student.studentId) {
      statusBySession.set(rec.sessionId, rec.status);
    }
  }

  const flaggedSessions: FlaggedStudentOverview['flaggedSessions'] = [];
  for (const ses of sortedSessions) {
    const status = statusBySession.get(ses.id);
    if (status === 'Absent' || status === 'Late') {
      flaggedSessions.push({
        sessionId: ses.id,
        date: ses.date,
        topic: ses.topic,
        period: ses.period,
        status,
      });
    }
  }

  const permits = resolveIncPermits(incRecord);
  const missingPermitPeriods = GRADING_PERIODS.filter((p) => !permits[p]);

  const shortcuts: FlaggedShortcutItem[] = [];

  if (student.hasExcessiveAbsences || flaggedSessions.length > 0) {
    const firstAbsent = flaggedSessions.find((s) => s.status === 'Absent');
    const primarySession = firstAbsent ?? flaggedSessions[0];
    const parts: string[] = [];
    if (student.absentCount > 0) parts.push(`${student.absentCount} absent`);
    if (student.lateCount > 0) parts.push(`${student.lateCount} late`);
    shortcuts.push({
      id: 'shortcut-attendance',
      tab: 'attendance',
      label: 'Go to Attendance',
      detail: primarySession
        ? `${parts.join(', ')} · Latest: ${primarySession.date} (${primarySession.topic})`
        : `${student.absentCount}/${student.totalSessions} absences (${student.absenceRate}%)`,
      tone:
        student.attendanceRisk === 'critical'
          ? 'danger'
          : student.attendanceRisk === 'warning'
            ? 'warning'
            : 'info',
      targetSessionId: primarySession?.sessionId,
    });
  }

  if (
    student.hasLowPerformance ||
    student.performanceRisk === 'watch' ||
    student.evaluatedPeriods.length > 0
  ) {
    const targetPeriod = student.lowestPeriod ?? student.latestPeriod ?? 'Prelim';
    const gradeLabel =
      student.lowestPeriod && student.lowestPeriodGrade !== null
        ? `${student.lowestPeriod}: ${student.lowestPeriodGrade.toFixed(2)}`
        : targetPeriod;
    const weakLabel = student.weakestComponent
      ? `Weakest: ${student.weakestComponent}`
      : 'Review period grades';
    shortcuts.push({
      id: 'shortcut-gradebook',
      tab: 'gradebook',
      label: `Inspect ${targetPeriod} Gradebook`,
      detail: `${gradeLabel} · ${weakLabel}`,
      tone:
        student.performanceRisk === 'critical'
          ? 'danger'
          : student.hasLowPerformance
            ? 'warning'
            : 'info',
      targetPeriod,
    });
  }

  const missingReleasedPeriods = missingPermitPeriods.filter((p) =>
    Boolean(classAssignment.releases[p])
  );
  const hasUrgentInc =
    student.incStatus === 'DROPPED' ||
    student.incStatus === 'FAILED' ||
    student.reasons.some((r) => r.includes('INCOMPLETE'));
  if (
    hasUrgentInc ||
    student.incStatus === 'INCOMPLETE' ||
    missingPermitPeriods.length > 0
  ) {
    const checkedCount = GRADING_PERIODS.length - missingPermitPeriods.length;
    const missingReleasedLabel =
      missingReleasedPeriods.length > 0
        ? ` · Missing released: ${missingReleasedPeriods.join(', ')}`
        : '';
    shortcuts.push({
      id: 'shortcut-checklist',
      tab: 'checklist',
      label: 'Open Permits & Status',
      detail: `Status: ${student.incStatus} · ${checkedCount}/${GRADING_PERIODS.length} permits checked${missingReleasedLabel}`,
      tone:
        student.incStatus === 'DROPPED' || student.incStatus === 'FAILED'
          ? 'danger'
          : hasUrgentInc
            ? 'warning'
            : 'info',
    });
  }

  return {
    student,
    passingGrade,
    periodBreakdown,
    flaggedSessions,
    permits,
    missingPermitPeriods,
    shortcuts,
  };
}

export interface GradeBandBucket {
  id: 'excellent' | 'very_good' | 'good' | 'satisfactory' | 'failing';
  label: string;
  count: number;
  percent: number;
  tone: 'success' | 'info' | 'warning' | 'danger';
}

export interface PeriodTrendPoint {
  period: GradingPeriod;
  evaluated: boolean;
  released: boolean;
  averageGrade: number | null;
  passRate: number | null;
  studentCount: number;
}

export interface ClassAnalyticsSummary {
  classId: string;
  departmentId: string;
  departmentCode: string;
  subjectCode: string;
  subjectTitle: string;
  sectionName: string;
  roomName: string;
  scheduleSlot: string;
  teacherId: string;
  teacherName: string;
  enrolledCount: number;
  sessionCount: number;
  evaluatedPeriods: GradingPeriod[];
  releasedCount: number;
  averageStanding: number | null;
  passingCount: number;
  failingCount: number;
  incompleteCount: number;
  passRate: number | null;
  averageAttendanceRate: number | null;
  totalAbsences: number;
  excessiveAbsenceCount: number;
  lowPerformanceCount: number;
  watchCount: number;
  atRiskTotalCount: number;
  componentAverages: {
    qaEquivalent: number;
    attEquivalent: number;
    examEquivalent: number;
  } | null;
  periodTrends: PeriodTrendPoint[];
  gradeBands: GradeBandBucket[];
  students: StudentRiskRecord[];
}

export interface DepartmentAnalyticsSummary {
  departmentId: string;
  code: string;
  name: string;
  teacherCount: number;
  studentCount: number;
  classCount: number;
  enrolledSeats: number;
  averageGrade: number | null;
  passRate: number | null;
  averageAttendanceRate: number | null;
  releaseCompletionRate: number;
  excessiveAbsenceCount: number;
  lowPerformanceCount: number;
  atRiskCount: number;
}

export interface TeacherAnalyticsSummary {
  teacherId: string;
  teacherName: string;
  departmentId: string | null;
  departmentCode: string;
  classCount: number;
  totalStudents: number;
  averageGrade: number | null;
  passRate: number | null;
  averageAttendanceRate: number | null;
  releaseCompletionRate: number;
  atRiskCount: number;
}

export interface AuditCategorySummary {
  category: string;
  count: number;
}

export interface WorkspaceAnalyticsPayload {
  scope: 'super_admin' | 'program_head' | 'teacher';
  passingGrade: number;
  summary: {
    totalClasses: number;
    totalUniqueStudents: number;
    totalEnrollments: number;
    averageGrade: number | null;
    passRate: number | null;
    averageAttendanceRate: number | null;
    releasedSheetsCount: number;
    totalPeriodSheets: number;
    releaseCompletionRate: number;
    excessiveAbsenceCount: number;
    lowPerformanceCount: number;
    atRiskTotalCount: number;
  };
  gradeBands: GradeBandBucket[];
  periodTrends: PeriodTrendPoint[];
  departments: DepartmentAnalyticsSummary[];
  classes: Array<Omit<ClassAnalyticsSummary, 'students'> & { flaggedStudents: StudentRiskRecord[] }>;
  teacherLoad: TeacherAnalyticsSummary[];
  auditBreakdown: AuditCategorySummary[];
}

function hasNonZeroGradeInput(g: StudentPeriodGrade | undefined): boolean {
  if (!g) return false;
  return (
    g.qaScore > 0 ||
    g.profScore > 0 ||
    g.attScore > 0 ||
    g.attitudeScore > 0 ||
    g.examScore > 0 ||
    g.adjustment !== 0
  );
}

export function buildGradeBands(standings: number[], passingGrade: number): GradeBandBucket[] {
  const counts = {
    excellent: 0,
    very_good: 0,
    good: 0,
    satisfactory: 0,
    failing: 0,
  };

  for (const val of standings) {
    if (val < passingGrade) {
      counts.failing++;
    } else if (val >= 90) {
      counts.excellent++;
    } else if (val >= 85) {
      counts.very_good++;
    } else if (val >= 80) {
      counts.good++;
    } else {
      counts.satisfactory++;
    }
  }

  const total = standings.length;
  const pct = (c: number) => (total > 0 ? round2((c / total) * 100) : 0);

  return [
    { id: 'excellent', label: '90 – 100', count: counts.excellent, percent: pct(counts.excellent), tone: 'success' },
    { id: 'very_good', label: '85 – 89', count: counts.very_good, percent: pct(counts.very_good), tone: 'success' },
    { id: 'good', label: '80 – 84', count: counts.good, percent: pct(counts.good), tone: 'info' },
    {
      id: 'satisfactory',
      label: `${passingGrade} – 79`,
      count: counts.satisfactory,
      percent: pct(counts.satisfactory),
      tone: 'warning',
    },
    {
      id: 'failing',
      label: `< ${passingGrade} (At Risk)`,
      count: counts.failing,
      percent: pct(counts.failing),
      tone: 'danger',
    },
  ];
}

export function analyzeClass(params: {
  classAssignment: ClassAssignment;
  department?: Department | null;
  subject?: Subject | null;
  section?: Section | null;
  room?: Room | null;
  teacher?: UserAccount | null;
  enrollments: ClassEnrollment[];
  students: UserAccount[];
  grades: StudentPeriodGrade[];
  incRecords: IncRecord[];
  sessions: AttendanceSession[];
  attendanceRecords: AttendanceRecord[];
  passingGrade: number;
  thresholds?: AnalyticsThresholds;
}): ClassAnalyticsSummary {
  const {
    classAssignment: cls,
    department,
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
    passingGrade,
    thresholds = DEFAULT_ANALYTICS_THRESHOLDS,
  } = params;

  const studentById = new Map(students.map((s) => [s.id, s]));
  const incByStudent = new Map(incRecords.map((r) => [r.studentId, r]));
  const gradeByStudentPeriod = new Map<string, StudentPeriodGrade>();
  for (const g of grades) {
    if (g.classId === cls.id) {
      gradeByStudentPeriod.set(`${g.studentId}::${g.period}`, g);
    }
  }

  const classEnrollments = enrollments
    .filter((e) => e.classId === cls.id)
    .sort((a, b) => a.masterlistNo - b.masterlistNo);

  const classSessions = sessions.filter((s) => s.classId === cls.id);
  const totalSessions = classSessions.length;

  // Determine which periods are actually evaluated (released OR have non-zero scores)
  const evaluatedPeriods = GRADING_PERIODS.filter((period) => {
    if (cls.releases[period]) return true;
    return classEnrollments.some((e) =>
      hasNonZeroGradeInput(gradeByStudentPeriod.get(`${e.studentId}::${period}`))
    );
  });

  const periodWeightTotal = evaluatedPeriods.reduce(
    (sum, p) => sum + (cls.periodWeights[p] ?? 20),
    0
  );

  const studentRecords: StudentRiskRecord[] = [];
  const standingsForBands: number[] = [];

  let totalAbsences = 0;
  let totalAttendanceRateSum = 0;
  let passingCount = 0;
  let failingCount = 0;
  let incompleteCount = 0;
  let excessiveAbsenceCount = 0;
  let lowPerformanceCount = 0;
  let watchCount = 0;
  let atRiskTotalCount = 0;
  let standingSum = 0;
  let standingCount = 0;

  let qaEqSum = 0;
  let attEqSum = 0;
  let examEqSum = 0;
  let compEqSamples = 0;

  const periodSums: Record<GradingPeriod, { sum: number; count: number; passed: number }> = {
    Prelim: { sum: 0, count: 0, passed: 0 },
    Premid: { sum: 0, count: 0, passed: 0 },
    Midterm: { sum: 0, count: 0, passed: 0 },
    Prefinal: { sum: 0, count: 0, passed: 0 },
    Final: { sum: 0, count: 0, passed: 0 },
  };

  for (const enr of classEnrollments) {
    const stu = studentById.get(enr.studentId);
    if (!stu) continue;

    const inc = incByStudent.get(stu.id);
    const incStatus: IncStatus = inc?.incStatus ?? 'INCOMPLETE';
    const permits = resolveIncPermits(inc);
    const releasedPeriods = GRADING_PERIODS.filter((p) => cls.releases[p]);
    const missingReleasedPermits = releasedPeriods.filter((p) => !permits[p]);
    const hasMissingReleasedPermit = missingReleasedPermits.length > 0;
    const allPermitsChecked = areAllPeriodPermitsChecked(permits);
    const isFinalIncomplete = Boolean(cls.releases.Final) && incStatus === 'INCOMPLETE';
    const isManualIncomplete = incStatus === 'INCOMPLETE' && allPermitsChecked;
    const isIncRisk =
      incStatus === 'DROPPED' ||
      incStatus === 'FAILED' ||
      (incStatus === 'INCOMPLETE' &&
        (hasMissingReleasedPermit || isFinalIncomplete || isManualIncomplete));

    // Attendance summary
    const att = computeAttendanceSummaryForStudent(classSessions, attendanceRecords, stu.id);
    const absenceRate = totalSessions > 0 ? round2((att.absent / totalSessions) * 100) : 0;
    totalAbsences += att.absent;
    totalAttendanceRateSum += att.ratePercent;

    let attendanceRisk: AttendanceRiskLevel = 'nominal';
    if (totalSessions > 0) {
      if (
        att.absent >= thresholds.criticalAbsences ||
        (totalSessions >= 4 && absenceRate >= thresholds.criticalAbsenceRate)
      ) {
        attendanceRisk = 'critical';
      } else if (
        att.absent >= thresholds.warningAbsences ||
        (totalSessions >= 3 && absenceRate >= thresholds.warningAbsenceRate)
      ) {
        attendanceRisk = 'warning';
      }
    }

    // Grades across evaluated periods
    let weightedStanding = 0;
    let latestPeriod: GradingPeriod | null = null;
    let latestPeriodGrade: number | null = null;
    let lowestPeriod: GradingPeriod | null = null;
    let lowestPeriodGrade: number | null = null;

    let stuQaSum = 0;
    let stuAttSum = 0;
    let stuExamSum = 0;

    for (const period of evaluatedPeriods) {
      const g = gradeByStudentPeriod.get(`${stu.id}::${period}`) ?? {
        qaScore: 0,
        profScore: 0,
        attScore: 0,
        attitudeScore: 0,
        examScore: 0,
        adjustment: 0,
      };
      const computed = computePeriodGrade(
        g,
        cls.periodMaxScores[period],
        cls.componentWeights,
        passingGrade
      );
      const w = cls.periodWeights[period] ?? 20;
      weightedStanding += computed.exactFinal * w;

      latestPeriod = period;
      latestPeriodGrade = computed.exactFinal;
      if (lowestPeriodGrade === null || computed.exactFinal < lowestPeriodGrade) {
        lowestPeriodGrade = computed.exactFinal;
        lowestPeriod = period;
      }

      stuQaSum += computed.qaEquivalent;
      stuAttSum += computed.attEquivalent;
      stuExamSum += computed.examEquivalent;

      periodSums[period].sum += computed.exactFinal;
      periodSums[period].count += 1;
      if (incStatus !== 'DROPPED' && computed.exactFinal >= passingGrade) {
        periodSums[period].passed += 1;
      }
    }

    const runningStanding =
      evaluatedPeriods.length > 0 && periodWeightTotal > 0
        ? round2(weightedStanding / periodWeightTotal + (inc?.finalAdjustment ?? 0))
        : null;

    let componentAverages: StudentRiskRecord['componentAverages'] = null;
    let weakestComponent: StudentRiskRecord['weakestComponent'] = null;
    if (evaluatedPeriods.length > 0) {
      const n = evaluatedPeriods.length;
      const qaEq = round2(stuQaSum / n);
      const attEq = round2(stuAttSum / n);
      const examEq = round2(stuExamSum / n);
      componentAverages = { qaEquivalent: qaEq, attEquivalent: attEq, examEquivalent: examEq };
      qaEqSum += qaEq;
      attEqSum += attEq;
      examEqSum += examEq;
      compEqSamples += 1;

      const pairs: Array<['Q/A & Prof' | 'Attendance & Attitude' | 'Examination', number]> = [
        ['Q/A & Prof', qaEq],
        ['Attendance & Attitude', attEq],
        ['Examination', examEq],
      ];
      pairs.sort((a, b) => a[1] - b[1]);
      weakestComponent = pairs[0][0];
    }

    const hasFailingPeriod = lowestPeriodGrade !== null && lowestPeriodGrade < passingGrade;

    let performanceRisk: PerformanceRiskLevel = 'nominal';
    if (incStatus === 'DROPPED' || incStatus === 'FAILED') {
      performanceRisk = 'critical';
    } else if (runningStanding !== null && runningStanding < passingGrade - 5) {
      performanceRisk = 'critical';
    } else if (isIncRisk || (runningStanding !== null && runningStanding < passingGrade)) {
      performanceRisk = 'warning';
    } else if (
      (runningStanding !== null && runningStanding < passingGrade + thresholds.borderlineMargin) ||
      hasFailingPeriod
    ) {
      performanceRisk = 'watch';
    }

    if (isIncRisk) {
      incompleteCount++;
    } else if (runningStanding !== null) {
      if (runningStanding >= passingGrade) passingCount++;
      else failingCount++;
    }

    if (runningStanding !== null) {
      standingsForBands.push(runningStanding);
      standingSum += runningStanding;
      standingCount++;
    }

    const hasExcessiveAbsences =
      attendanceRisk === 'critical' || attendanceRisk === 'warning';
    const hasLowPerformance =
      performanceRisk === 'critical' || performanceRisk === 'warning';

    if (hasExcessiveAbsences) excessiveAbsenceCount++;
    if (hasLowPerformance) lowPerformanceCount++;
    if (performanceRisk === 'watch' && !hasExcessiveAbsences) watchCount++;
    if (hasExcessiveAbsences || hasLowPerformance) atRiskTotalCount++;

    const reasons: string[] = [];
    if (attendanceRisk === 'critical') {
      reasons.push(`Critical absences: ${att.absent}/${totalSessions} (${absenceRate}%)`);
    } else if (attendanceRisk === 'warning') {
      reasons.push(`Frequent absences: ${att.absent}/${totalSessions} (${absenceRate}%)`);
    }
    if (incStatus === 'DROPPED') {
      reasons.push('Marked DROPPED');
    } else if (incStatus === 'FAILED') {
      reasons.push('Marked FAILED');
    } else if (isIncRisk) {
      if (hasMissingReleasedPermit) {
        reasons.push(
          `Marked INCOMPLETE (Missing ${missingReleasedPermits.join(', ')} ${
            missingReleasedPermits.length === 1 ? 'permit' : 'permits'
          })`
        );
      } else {
        reasons.push('Marked INCOMPLETE');
      }
    }
    if (runningStanding !== null && runningStanding < passingGrade) {
      reasons.push(`Low standing: ${runningStanding.toFixed(2)} (< ${passingGrade})`);
    } else if (hasFailingPeriod && lowestPeriod !== null && lowestPeriodGrade !== null) {
      reasons.push(`Failing ${lowestPeriod}: ${lowestPeriodGrade.toFixed(2)} (< ${passingGrade})`);
    } else if (
      runningStanding !== null &&
      runningStanding < passingGrade + thresholds.borderlineMargin
    ) {
      reasons.push(`Borderline standing: ${runningStanding.toFixed(2)}`);
    }

    let riskLevel: RiskLevel = 'nominal';
    if (attendanceRisk === 'critical' || performanceRisk === 'critical') {
      riskLevel = 'critical';
    } else if (attendanceRisk === 'warning' || performanceRisk === 'warning') {
      riskLevel = 'warning';
    } else if (performanceRisk === 'watch') {
      riskLevel = 'watch';
    }

    studentRecords.push({
      studentId: stu.id,
      studentName: stu.fullName,
      identifier: stu.identifier,
      masterlistNo: enr.masterlistNo,
      totalSessions,
      presentCount: att.present,
      lateCount: att.late,
      excusedCount: att.excused,
      absentCount: att.absent,
      attendanceRate: att.ratePercent,
      absenceRate,
      evaluatedPeriods,
      runningStanding,
      latestPeriod,
      latestPeriodGrade,
      lowestPeriod,
      lowestPeriodGrade,
      componentAverages,
      weakestComponent,
      incStatus,
      attendanceRisk,
      performanceRisk,
      hasExcessiveAbsences,
      hasLowPerformance,
      riskLevel,
      reasons,
    });
  }

  const riskOrder: Record<RiskLevel, number> = {
    critical: 0,
    warning: 1,
    watch: 2,
    nominal: 3,
  };
  studentRecords.sort((a, b) => {
    const rDiff = riskOrder[a.riskLevel] - riskOrder[b.riskLevel];
    if (rDiff !== 0) return rDiff;
    if (b.absentCount !== a.absentCount) return b.absentCount - a.absentCount;
    return (a.runningStanding ?? 100) - (b.runningStanding ?? 100);
  });

  const evaluatedCount = passingCount + failingCount + incompleteCount;
  const periodTrends: PeriodTrendPoint[] = GRADING_PERIODS.map((period) => {
    const entry = periodSums[period];
    const evaluated = evaluatedPeriods.includes(period) && entry.count > 0;
    return {
      period,
      evaluated,
      released: Boolean(cls.releases[period]),
      averageGrade: evaluated ? round2(entry.sum / entry.count) : null,
      passRate: evaluated ? round2((entry.passed / entry.count) * 100) : null,
      studentCount: entry.count,
    };
  });

  return {
    classId: cls.id,
    departmentId: cls.departmentId,
    departmentCode: department?.code ?? 'DEPT',
    subjectCode: subject?.code ?? 'SUBJ',
    subjectTitle: subject?.title ?? 'Untitled Subject',
    sectionName: section?.name ?? 'Section',
    roomName: room?.name ?? 'Room',
    scheduleSlot: cls.scheduleSlot,
    teacherId: cls.teacherId,
    teacherName: teacher?.fullName ?? 'Unassigned',
    enrolledCount: studentRecords.length,
    sessionCount: totalSessions,
    evaluatedPeriods,
    releasedCount: GRADING_PERIODS.filter((p) => cls.releases[p]).length,
    averageStanding: standingCount > 0 ? round2(standingSum / standingCount) : null,
    passingCount,
    failingCount,
    incompleteCount,
    passRate: evaluatedCount > 0 ? round2((passingCount / evaluatedCount) * 100) : null,
    averageAttendanceRate:
      totalSessions > 0 && studentRecords.length > 0
        ? round2(totalAttendanceRateSum / studentRecords.length)
        : null,
    totalAbsences,
    excessiveAbsenceCount,
    lowPerformanceCount,
    watchCount,
    atRiskTotalCount,
    componentAverages:
      compEqSamples > 0
        ? {
            qaEquivalent: round2(qaEqSum / compEqSamples),
            attEquivalent: round2(attEqSum / compEqSamples),
            examEquivalent: round2(examEqSum / compEqSamples),
          }
        : null,
    periodTrends,
    gradeBands: buildGradeBands(standingsForBands, passingGrade),
    students: studentRecords,
  };
}

function categorizeAuditAction(action: string): string {
  const a = action.toUpperCase();
  if (a.includes('GRADE') || a.includes('RELEASE') || a.includes('INC') || a.includes('ACTIVITY')) {
    return 'Grades & Assessments';
  }
  if (a.includes('CLASS') || a.includes('SUBJECT') || a.includes('SECTION') || a.includes('ROOM')) {
    return 'Schedules & Catalog';
  }
  if (a.includes('USER') || a.includes('ENROLL') || a.includes('ROSTER') || a.includes('DEPARTMENT')) {
    return 'Accounts & Departments';
  }
  return 'System & Settings';
}

export function buildWorkspaceAnalytics(params: {
  scope: 'super_admin' | 'program_head' | 'teacher';
  departments: Department[];
  users: UserAccount[];
  subjects: Subject[];
  sections: Section[];
  rooms: Room[];
  classes: ClassAssignment[];
  enrollments: ClassEnrollment[];
  grades: StudentPeriodGrade[];
  incRecords: IncRecord[];
  sessions: AttendanceSession[];
  attendanceRecords: AttendanceRecord[];
  auditLogs?: AuditLog[];
  passingGrade: number;
  thresholds?: AnalyticsThresholds;
}): WorkspaceAnalyticsPayload {
  const {
    scope,
    departments,
    users,
    subjects,
    sections,
    rooms,
    classes,
    enrollments,
    grades,
    incRecords,
    sessions,
    attendanceRecords,
    auditLogs = [],
    passingGrade,
    thresholds = DEFAULT_ANALYTICS_THRESHOLDS,
  } = params;

  const deptById = new Map(departments.map((d) => [d.id, d]));
  const subById = new Map(subjects.map((s) => [s.id, s]));
  const secById = new Map(sections.map((s) => [s.id, s]));
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const userById = new Map(users.map((u) => [u.id, u]));

  const analyzedClasses = classes.map((cls) =>
    analyzeClass({
      classAssignment: cls,
      department: deptById.get(cls.departmentId),
      subject: subById.get(cls.subjectId),
      section: secById.get(cls.sectionId),
      room: roomById.get(cls.roomId),
      teacher: userById.get(cls.teacherId),
      enrollments,
      students: users,
      grades,
      incRecords,
      sessions,
      attendanceRecords,
      passingGrade,
      thresholds,
    })
  );

  const uniqueStudentIds = new Set<string>();
  const allStandings: number[] = [];
  let totalEnrollments = 0;
  let totalPassing = 0;
  let totalEvaluated = 0;
  let attendanceRateSum = 0;
  let attendanceClassCount = 0;
  let releasedSheetsCount = 0;
  let excessiveAbsenceCount = 0;
  let lowPerformanceCount = 0;
  let atRiskTotalCount = 0;

  const globalPeriodSums: Record<GradingPeriod, { sum: number; count: number; passed: number; releasedCount: number }> = {
    Prelim: { sum: 0, count: 0, passed: 0, releasedCount: 0 },
    Premid: { sum: 0, count: 0, passed: 0, releasedCount: 0 },
    Midterm: { sum: 0, count: 0, passed: 0, releasedCount: 0 },
    Prefinal: { sum: 0, count: 0, passed: 0, releasedCount: 0 },
    Final: { sum: 0, count: 0, passed: 0, releasedCount: 0 },
  };

  for (const c of analyzedClasses) {
    totalEnrollments += c.enrolledCount;
    totalPassing += c.passingCount;
    totalEvaluated += c.passingCount + c.failingCount + c.incompleteCount;
    releasedSheetsCount += c.releasedCount;
    excessiveAbsenceCount += c.excessiveAbsenceCount;
    lowPerformanceCount += c.lowPerformanceCount;
    atRiskTotalCount += c.atRiskTotalCount;
    if (c.averageAttendanceRate !== null) {
      attendanceRateSum += c.averageAttendanceRate;
      attendanceClassCount++;
    }
    for (const s of c.students) {
      uniqueStudentIds.add(s.studentId);
      if (s.runningStanding !== null) {
        allStandings.push(s.runningStanding);
      }
    }
    for (const pt of c.periodTrends) {
      if (pt.released) globalPeriodSums[pt.period].releasedCount++;
      if (pt.evaluated && pt.averageGrade !== null && pt.studentCount > 0 && pt.passRate !== null) {
        globalPeriodSums[pt.period].sum += pt.averageGrade * pt.studentCount;
        globalPeriodSums[pt.period].count += pt.studentCount;
        globalPeriodSums[pt.period].passed += Math.round((pt.passRate / 100) * pt.studentCount);
      }
    }
  }

  const totalPeriodSheets = analyzedClasses.length * GRADING_PERIODS.length;
  const averageGrade =
    allStandings.length > 0
      ? round2(allStandings.reduce((a, b) => a + b, 0) / allStandings.length)
      : null;

  const periodTrends: PeriodTrendPoint[] = GRADING_PERIODS.map((period) => {
    const entry = globalPeriodSums[period];
    const evaluated = entry.count > 0;
    return {
      period,
      evaluated,
      released: analyzedClasses.length > 0 && entry.releasedCount === analyzedClasses.length,
      averageGrade: evaluated ? round2(entry.sum / entry.count) : null,
      passRate: evaluated ? round2((entry.passed / entry.count) * 100) : null,
      studentCount: entry.count,
    };
  });

  // Department analytics (primarily for super_admin)
  const deptSummaries: DepartmentAnalyticsSummary[] = departments.map((dept) => {
    const deptClasses = analyzedClasses.filter((c) => c.departmentId === dept.id);
    const deptStandings: number[] = [];
    let dPass = 0;
    let dEval = 0;
    let dAttSum = 0;
    let dAttCount = 0;
    let dRel = 0;
    let dExcAbs = 0;
    let dLowPerf = 0;
    let dRisk = 0;
    let dSeats = 0;

    for (const c of deptClasses) {
      dSeats += c.enrolledCount;
      dPass += c.passingCount;
      dEval += c.passingCount + c.failingCount + c.incompleteCount;
      dRel += c.releasedCount;
      dExcAbs += c.excessiveAbsenceCount;
      dLowPerf += c.lowPerformanceCount;
      dRisk += c.atRiskTotalCount;
      if (c.averageAttendanceRate !== null) {
        dAttSum += c.averageAttendanceRate;
        dAttCount++;
      }
      for (const s of c.students) {
        if (s.runningStanding !== null) deptStandings.push(s.runningStanding);
      }
    }

    const dTotalSheets = deptClasses.length * GRADING_PERIODS.length;
    return {
      departmentId: dept.id,
      code: dept.code,
      name: dept.name,
      teacherCount: users.filter((u) => u.departmentId === dept.id && u.role === 'teacher' && u.active).length,
      studentCount: users.filter((u) => u.departmentId === dept.id && u.role === 'student' && u.active).length,
      classCount: deptClasses.length,
      enrolledSeats: dSeats,
      averageGrade:
        deptStandings.length > 0
          ? round2(deptStandings.reduce((a, b) => a + b, 0) / deptStandings.length)
          : null,
      passRate: dEval > 0 ? round2((dPass / dEval) * 100) : null,
      averageAttendanceRate: dAttCount > 0 ? round2(dAttSum / dAttCount) : null,
      releaseCompletionRate: dTotalSheets > 0 ? round2((dRel / dTotalSheets) * 100) : 0,
      excessiveAbsenceCount: dExcAbs,
      lowPerformanceCount: dLowPerf,
      atRiskCount: dRisk,
    };
  });

  // Teacher load & performance breakdown
  const teachersInScope = users.filter((u) => u.role === 'teacher' && u.active);
  const teacherLoad: TeacherAnalyticsSummary[] = teachersInScope
    .map((t) => {
      const tClasses = analyzedClasses.filter((c) => c.teacherId === t.id);
      const tStandings: number[] = [];
      let tPass = 0;
      let tEval = 0;
      let tAttSum = 0;
      let tAttCount = 0;
      let tRel = 0;
      let tRisk = 0;
      let tSeats = 0;

      for (const c of tClasses) {
        tSeats += c.enrolledCount;
        tPass += c.passingCount;
        tEval += c.passingCount + c.failingCount + c.incompleteCount;
        tRel += c.releasedCount;
        tRisk += c.atRiskTotalCount;
        if (c.averageAttendanceRate !== null) {
          tAttSum += c.averageAttendanceRate;
          tAttCount++;
        }
        for (const s of c.students) {
          if (s.runningStanding !== null) tStandings.push(s.runningStanding);
        }
      }

      const tSheets = tClasses.length * GRADING_PERIODS.length;
      return {
        teacherId: t.id,
        teacherName: t.fullName,
        departmentId: t.departmentId,
        departmentCode: t.departmentId ? deptById.get(t.departmentId)?.code ?? 'DEPT' : 'ALL',
        classCount: tClasses.length,
        totalStudents: tSeats,
        averageGrade:
          tStandings.length > 0
            ? round2(tStandings.reduce((a, b) => a + b, 0) / tStandings.length)
            : null,
        passRate: tEval > 0 ? round2((tPass / tEval) * 100) : null,
        averageAttendanceRate: tAttCount > 0 ? round2(tAttSum / tAttCount) : null,
        releaseCompletionRate: tSheets > 0 ? round2((tRel / tSheets) * 100) : 0,
        atRiskCount: tRisk,
      };
    })
    .filter((t) => t.classCount > 0 || scope !== 'super_admin')
    .sort((a, b) => b.classCount - a.classCount || a.teacherName.localeCompare(b.teacherName));

  // Audit breakdown (super_admin)
  const auditMap = new Map<string, number>();
  for (const log of auditLogs) {
    const cat = categorizeAuditAction(log.action);
    auditMap.set(cat, (auditMap.get(cat) ?? 0) + 1);
  }
  const auditBreakdown: AuditCategorySummary[] = Array.from(auditMap.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);

  return {
    scope,
    passingGrade,
    summary: {
      totalClasses: analyzedClasses.length,
      totalUniqueStudents: uniqueStudentIds.size,
      totalEnrollments,
      averageGrade,
      passRate: totalEvaluated > 0 ? round2((totalPassing / totalEvaluated) * 100) : null,
      averageAttendanceRate:
        attendanceClassCount > 0 ? round2(attendanceRateSum / attendanceClassCount) : null,
      releasedSheetsCount,
      totalPeriodSheets,
      releaseCompletionRate:
        totalPeriodSheets > 0 ? round2((releasedSheetsCount / totalPeriodSheets) * 100) : 0,
      excessiveAbsenceCount,
      lowPerformanceCount,
      atRiskTotalCount,
    },
    gradeBands: buildGradeBands(allStandings, passingGrade),
    periodTrends,
    departments: deptSummaries,
    classes: analyzedClasses.map(({ students: stuList, ...rest }) => ({
      ...rest,
      flaggedStudents: stuList.filter((s) => isStudentFlagged(s)),
    })),
    teacherLoad,
    auditBreakdown,
  };
}
