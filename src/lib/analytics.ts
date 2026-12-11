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
  computeStudentSemestralStanding,
  round2,
} from './grading';
import {
  areAllPeriodPermitsChecked,
  buildClassChecklistBucketIndex,
  resolveIncPermits,
} from './checklist';

export interface AnalyticsThresholds {
  minSessionsForRate: number;
  minAbsencesForWarning: number;
  warningAbsences: number;
  criticalAbsences: number;
  warningAbsenceRate: number;
  criticalAbsenceRate: number;
  borderlineMargin: number;
  sharpDropPoints: number;
}

export const DEFAULT_ANALYTICS_THRESHOLDS: AnalyticsThresholds = {
  minSessionsForRate: 3,
  minAbsencesForWarning: 2,
  warningAbsences: 2,
  criticalAbsences: 3,
  warningAbsenceRate: 25,
  criticalAbsenceRate: 50,
  borderlineMargin: 3,
  sharpDropPoints: 10,
};

export type RiskLevel = 'critical' | 'warning' | 'info' | 'nominal';
export type AttendanceRiskLevel = 'critical' | 'warning' | 'nominal';
export type PerformanceRiskLevel = 'critical' | 'warning' | 'nominal';
export type FlagCategory = 'attendance' | 'grade' | 'permit_inc' | 'checklist';

export interface PendingChecklistRef {
  checklistId: string;
  title: string;
  period: GradingPeriod | 'All';
  hasPoints: boolean;
  maxPoints: number;
}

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
  belowPassingPeriods: GradingPeriod[];
  borderlinePeriods: GradingPeriod[];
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
  weakestComponent: 'Q/A & Activities' | 'Attendance & Attitude' | 'Examination' | null;
  incStatus: IncStatus;
  // Risk flags
  attendanceRisk: AttendanceRiskLevel;
  performanceRisk: PerformanceRiskLevel;
  hasExcessiveAbsences: boolean;
  hasLowPerformance: boolean;
  hasIncRisk: boolean;
  hasPendingChecklists: boolean;
  pendingChecklists: PendingChecklistRef[];
  categories: FlagCategory[];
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
  hasIncRisk: boolean;
  hasPendingChecklists: boolean;
  pendingChecklists: PendingChecklistRef[];
  categories: FlagCategory[];
  incStatus: IncStatus;
  weakestComponent: StudentRiskRecord['weakestComponent'];
  lowestPeriod: GradingPeriod | null;
  lowestPeriodGrade: number | null;
  evaluatedPeriods: GradingPeriod[];
  belowPassingPeriods: GradingPeriod[];
  borderlinePeriods: GradingPeriod[];
  destinationTab: FlaggedQuickActionType;
  targetPeriod: GradingPeriod | null;
  targetSessionId: string | null;
  targetChecklistId: string | null;
  absentSessionIds: string[];
  lateSessionIds: string[];
}

export function isStudentFlagged(
  student: Pick<
    StudentRiskRecord,
    'hasExcessiveAbsences' | 'hasLowPerformance' | 'performanceRisk'
  > & { hasIncRisk?: boolean; hasPendingChecklists?: boolean }
): boolean {
  return (
    student.hasExcessiveAbsences ||
    student.hasLowPerformance ||
    student.performanceRisk === 'warning' ||
    Boolean(student.hasIncRisk) ||
    Boolean(student.hasPendingChecklists)
  );
}

export function evaluateAttendanceRisk(params: {
  absentCount: number;
  totalSessions: number;
  thresholds?: Partial<AnalyticsThresholds>;
}): {
  attendanceRisk: AttendanceRiskLevel;
  absenceRate: number;
  hasExcessiveAbsences: boolean;
} {
  const { absentCount, totalSessions, thresholds: rawThresholds } = params;
  const thresholds = { ...DEFAULT_ANALYTICS_THRESHOLDS, ...rawThresholds };
  const absenceRate = totalSessions > 0 ? round2((absentCount / totalSessions) * 100) : 0;

  // Never trigger an absence flag for 0 or 1 absence regardless of session count
  const minAbsences = Math.max(
    2,
    thresholds.minAbsencesForWarning,
    thresholds.warningAbsences
  );

  let attendanceRisk: AttendanceRiskLevel = 'nominal';
  if (totalSessions > 0 && absentCount >= minAbsences) {
    if (absentCount >= thresholds.criticalAbsences) {
      attendanceRisk = 'critical';
    } else if (
      (totalSessions >= thresholds.minSessionsForRate &&
        absenceRate >= thresholds.warningAbsenceRate) ||
      (thresholds.warningAbsences >= 3 && absentCount >= thresholds.warningAbsences)
    ) {
      attendanceRisk = 'warning';
    }
  }

  return {
    attendanceRisk,
    absenceRate,
    hasExcessiveAbsences: attendanceRisk === 'critical' || attendanceRisk === 'warning',
  };
}

export interface FlaggedCountsSummary {
  flaggedCount: number;
  atRiskCount: number;
  watchCount: number;
  excessiveAbsenceCount: number;
  lowPerformanceCount: number;
  lowGradeCount: number;
  pendingChecklistCount: number;
}

export function summarizeClassFlaggedCounts(
  students: ReadonlyArray<
    Pick<
      StudentRiskRecord,
      'hasExcessiveAbsences' | 'hasLowPerformance' | 'performanceRisk'
    > & { hasIncRisk?: boolean; hasPendingChecklists?: boolean; riskLevel?: RiskLevel }
  >
): FlaggedCountsSummary {
  let flaggedCount = 0;
  let atRiskCount = 0;
  let watchCount = 0;
  let excessiveAbsenceCount = 0;
  let lowPerformanceCount = 0;
  let lowGradeCount = 0;
  let pendingChecklistCount = 0;

  for (const stu of students) {
    const isGradeFlagged =
      stu.hasLowPerformance ||
      stu.performanceRisk === 'critical' ||
      stu.performanceRisk === 'warning';
    if (stu.hasExcessiveAbsences) excessiveAbsenceCount += 1;
    if (isGradeFlagged) {
      lowPerformanceCount += 1;
      lowGradeCount += 1;
    }
    if (stu.hasPendingChecklists) pendingChecklistCount += 1;
    if (stu.hasExcessiveAbsences || isGradeFlagged || stu.hasIncRisk) {
      atRiskCount += 1;
    } else if (stu.hasPendingChecklists) {
      watchCount += 1;
    }
    if (isStudentFlagged(stu)) {
      flaggedCount += 1;
    }
  }

  return {
    flaggedCount,
    atRiskCount,
    watchCount,
    excessiveAbsenceCount,
    lowPerformanceCount,
    lowGradeCount,
    pendingChecklistCount,
  };
}

export function getClassFlaggedCounts(
  summary: Pick<
    ClassAnalyticsSummary,
    'excessiveAbsenceCount' | 'lowPerformanceCount' | 'watchCount' | 'atRiskTotalCount'
  > & {
    flaggedCount?: number;
    lowGradeCount?: number;
    pendingChecklistCount?: number;
    flaggedStudents?: ReadonlyArray<StudentRiskRecord>;
  }
): {
  flaggedCount: number;
  excessiveAbsenceCount: number;
  lowGradeCount: number;
  pendingChecklistCount: number;
} {
  if (Array.isArray(summary.flaggedStudents)) {
    const counts = summarizeClassFlaggedCounts(summary.flaggedStudents);
    return {
      flaggedCount: counts.flaggedCount,
      excessiveAbsenceCount: counts.excessiveAbsenceCount,
      lowGradeCount: counts.lowGradeCount,
      pendingChecklistCount: counts.pendingChecklistCount,
    };
  }
  const flaggedCount =
    summary.flaggedCount ?? summary.atRiskTotalCount + summary.watchCount;
  const lowGradeCount =
    summary.lowGradeCount ?? summary.lowPerformanceCount;
  return {
    flaggedCount,
    excessiveAbsenceCount: summary.excessiveAbsenceCount,
    lowGradeCount,
    pendingChecklistCount: summary.pendingChecklistCount ?? 0,
  };
}

export function resolveFlaggedStudentTarget(params: {
  student: StudentRiskRecord;
  action: FlaggedQuickActionType;
  sessions: readonly AttendanceSession[];
  attendanceRecords: readonly AttendanceRecord[];
  overridePeriod?: GradingPeriod;
  overrideSessionId?: string;
  overrideChecklistId?: string;
}): FlaggedStudentTarget {
  const {
    student,
    action,
    sessions,
    attendanceRecords,
    overridePeriod,
    overrideSessionId,
    overrideChecklistId,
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
  let targetChecklistId: string | null = null;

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
  } else if (action === 'checklist') {
    const hasPermitOrIncReason =
      student.hasIncRisk ||
      student.incStatus === 'DROPPED' ||
      student.incStatus === 'FAILED';
    targetChecklistId =
      overrideChecklistId ??
      (!hasPermitOrIncReason && student.pendingChecklists.length > 0
        ? student.pendingChecklists[0].checklistId
        : 'permits');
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
    hasIncRisk: student.hasIncRisk,
    hasPendingChecklists: student.hasPendingChecklists,
    pendingChecklists: [...student.pendingChecklists],
    categories: [...student.categories],
    incStatus: student.incStatus,
    weakestComponent: student.weakestComponent,
    lowestPeriod: student.lowestPeriod,
    lowestPeriodGrade: student.lowestPeriodGrade,
    evaluatedPeriods: [...student.evaluatedPeriods],
    belowPassingPeriods: [...student.belowPassingPeriods],
    borderlinePeriods: [...student.borderlinePeriods],
    destinationTab: action,
    targetPeriod,
    targetSessionId,
    targetChecklistId,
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
  targetChecklistId?: string;
}

export interface FlaggedStudentOverview {
  student: StudentRiskRecord;
  passingGrade: number;
  borderlineCutoff: number;
  periodBreakdown: Array<{
    period: GradingPeriod;
    grade: number;
    passed: boolean;
    borderline: boolean;
    status: 'below_passing' | 'borderline' | 'passing';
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
  checklistSummary: {
    totalCount: number;
    completedCount: number;
    pendingCount: number;
    pendingItems: PendingChecklistRef[];
  };
  shortcuts: FlaggedShortcutItem[];
}

export function buildFlaggedStudentOverview(params: {
  student: StudentRiskRecord;
  classAssignment: ClassAssignment;
  grades: readonly StudentPeriodGrade[];
  incRecord?: IncRecord | null;
  checklists?: readonly ClassChecklist[];
  checklistEntries?: readonly ClassChecklistEntry[];
  sessions: readonly AttendanceSession[];
  attendanceRecords: readonly AttendanceRecord[];
  passingGrade: number;
  borderlineMargin?: number;
}): FlaggedStudentOverview {
  const {
    student,
    classAssignment,
    grades,
    incRecord,
    checklists = [],
    checklistEntries = [],
    sessions,
    attendanceRecords,
    passingGrade,
    borderlineMargin = DEFAULT_ANALYTICS_THRESHOLDS.borderlineMargin,
  } = params;

  const borderlineCutoff = passingGrade + borderlineMargin;
  const checklistBucketIndex = buildClassChecklistBucketIndex(
    checklists.filter((c) => c.classId === classAssignment.id),
    checklistEntries
  );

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
      passingGrade,
      false,
      checklistBucketIndex.getBucket(period, student.studentId)
    );
    const passed = computed.exactFinal >= passingGrade;
    const borderline = passed && computed.exactFinal < borderlineCutoff;
    return {
      period,
      grade: computed.exactFinal,
      passed,
      borderline,
      status: (!passed ? 'below_passing' : borderline ? 'borderline' : 'passing') as
        | 'below_passing'
        | 'borderline'
        | 'passing',
      released: Boolean(classAssignment.releases[period]),
      isLowest:
        student.lowestPeriod === period &&
        student.lowestPeriodGrade !== null &&
        student.lowestPeriodGrade < borderlineCutoff,
    };
  });

  const sortedSessions = [...sessions]
    .filter((s) => s.classId === classAssignment.id && s.status !== 'open')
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

  const activePeriodSet = new Set<GradingPeriod>(student.evaluatedPeriods);
  for (const p of GRADING_PERIODS) {
    if (classAssignment.releases[p]) activePeriodSet.add(p);
  }
  const activeChecklists = checklists.filter(
    (c) =>
      c.classId === classAssignment.id &&
      (c.period === 'All' || activePeriodSet.has(c.period))
  );
  const entryCheckedByChecklist = new Map<string, boolean>();
  for (const ce of checklistEntries) {
    if (ce.studentId === student.studentId) {
      entryCheckedByChecklist.set(ce.checklistId, Boolean(ce.checked));
    }
  }
  const pendingItems: PendingChecklistRef[] = [];
  let completedChecklistCount = 0;
  for (const chk of activeChecklists) {
    if (entryCheckedByChecklist.get(chk.id)) {
      completedChecklistCount += 1;
    } else if (student.incStatus !== 'DROPPED') {
      pendingItems.push({
        checklistId: chk.id,
        title: chk.title,
        period: chk.period,
        hasPoints: chk.hasPoints,
        maxPoints: chk.maxPoints,
      });
    }
  }
  const checklistSummary = {
    totalCount: activeChecklists.length,
    completedCount: completedChecklistCount,
    pendingCount: pendingItems.length,
    pendingItems,
  };

  const shortcuts: FlaggedShortcutItem[] = [];

  if (student.hasExcessiveAbsences) {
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
        ? `${parts.join(', ')} - Latest: ${primarySession.date} (${primarySession.topic})`
        : `${student.absentCount}/${student.totalSessions} absences (${student.absenceRate}%)`,
      tone: student.attendanceRisk === 'critical' ? 'danger' : 'warning',
      targetSessionId: primarySession?.sessionId,
    });
  }

  const hasGradeIssue =
    student.hasLowPerformance ||
    student.belowPassingPeriods.length > 0 ||
    student.incStatus === 'FAILED';

  if (hasGradeIssue) {
    const targetPeriod = student.lowestPeriod ?? student.latestPeriod ?? 'Prelim';
    const gradeLabel =
      student.lowestPeriod && student.lowestPeriodGrade !== null
        ? `${student.lowestPeriod}: ${student.lowestPeriodGrade.toFixed(2)}`
        : student.runningStanding !== null
          ? `Standing: ${student.runningStanding.toFixed(2)}`
          : targetPeriod;
    const weakLabel = student.weakestComponent
      ? `Weakest: ${student.weakestComponent}`
      : `Threshold ${passingGrade}`;
    shortcuts.push({
      id: 'shortcut-gradebook',
      tab: 'gradebook',
      label: `Inspect ${targetPeriod} Gradebook`,
      detail: `${gradeLabel} - ${weakLabel}`,
      tone: student.performanceRisk === 'critical' ? 'danger' : 'warning',
      targetPeriod,
    });
  }

  const missingReleasedPeriods = missingPermitPeriods.filter((p) =>
    Boolean(classAssignment.releases[p])
  );
  const hasUrgentInc =
    student.hasIncRisk ||
    student.incStatus === 'DROPPED' ||
    student.incStatus === 'FAILED';
  if (hasUrgentInc) {
    const checkedCount = GRADING_PERIODS.length - missingPermitPeriods.length;
    const missingReleasedLabel =
      missingReleasedPeriods.length > 0
        ? ` - Missing released: ${missingReleasedPeriods.join(', ')}`
        : '';
    shortcuts.push({
      id: 'shortcut-checklist',
      tab: 'checklist',
      label: 'Open Permits & Status',
      detail: `Status: ${student.incStatus} - ${checkedCount}/${GRADING_PERIODS.length} permits checked${missingReleasedLabel}`,
      tone:
        student.incStatus === 'DROPPED' || student.incStatus === 'FAILED'
          ? 'danger'
          : 'warning',
      targetChecklistId: 'permits',
    });
  }

  if (pendingItems.length > 0) {
    shortcuts.push({
      id: 'shortcut-custom-checklist',
      tab: 'checklist',
      label:
        pendingItems.length === 1
          ? `Go to Checklist: ${pendingItems[0].title}`
          : `Go to Checklist (${pendingItems.length} pending)`,
      detail: `Pending: ${pendingItems.map((c) => c.title).join(', ')} (${completedChecklistCount}/${activeChecklists.length} done)`,
      tone:
        !student.hasExcessiveAbsences && !hasGradeIssue && !hasUrgentInc
          ? 'info'
          : 'warning',
      targetChecklistId: pendingItems[0].checklistId,
    });
  }

  return {
    student,
    passingGrade,
    borderlineCutoff,
    periodBreakdown,
    flaggedSessions,
    permits,
    missingPermitPeriods,
    checklistSummary,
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
  flaggedCount: number;
  lowGradeCount: number;
  pendingChecklistCount: number;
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
  flaggedCount: number;
  lowGradeCount: number;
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
  flaggedCount: number;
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
    flaggedTotalCount: number;
    lowGradeTotalCount: number;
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
  checklists?: readonly ClassChecklist[];
  checklistEntries?: readonly ClassChecklistEntry[];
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
    checklists = [],
    checklistEntries = [],
    sessions,
    attendanceRecords,
    passingGrade,
    thresholds = DEFAULT_ANALYTICS_THRESHOLDS,
  } = params;

  const studentById = new Map(students.map((s) => [s.id, s]));
  const incByStudent = new Map(
    incRecords.filter((r) => r.classId === cls.id).map((r) => [r.studentId, r])
  );
  const gradeByStudentPeriod = new Map<string, StudentPeriodGrade>();
  for (const g of grades) {
    if (g.classId === cls.id) {
      gradeByStudentPeriod.set(`${g.studentId}::${g.period}`, g);
    }
  }

  const classChecklists = checklists.filter((c) => c.classId === cls.id);
  const checklistBucketIndex = buildClassChecklistBucketIndex(
    classChecklists,
    checklistEntries
  );

  const classEnrollments = enrollments
    .filter((e) => e.classId === cls.id)
    .sort((a, b) => a.masterlistNo - b.masterlistNo);

  const classSessions = sessions.filter((s) => s.classId === cls.id);
  const closedClassSessions = classSessions.filter((s) => s.status !== 'open');
  const totalSessions = closedClassSessions.length;

  // Determine which periods are actually evaluated (released OR have non-zero scores)
  const evaluatedPeriods = GRADING_PERIODS.filter((period) => {
    if (cls.releases[period]) return true;
    return classEnrollments.some(
      (e) =>
        hasNonZeroGradeInput(gradeByStudentPeriod.get(`${e.studentId}::${period}`)) ||
        checklistBucketIndex.getBucket(period, e.studentId).points > 0
    );
  });

  const evaluatedPeriodSet = new Set<GradingPeriod>(evaluatedPeriods);
  const activeChecklists = classChecklists.filter(
    (chk) => chk.period === 'All' || evaluatedPeriodSet.has(chk.period)
  );
  const checklistCheckedMap = new Map<string, boolean>();
  for (const ce of checklistEntries) {
    checklistCheckedMap.set(`${ce.checklistId}::${ce.studentId}`, Boolean(ce.checked));
  }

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

  const borderlineCutoff = passingGrade + thresholds.borderlineMargin;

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
    const hasIncRisk =
      incStatus === 'DROPPED' ||
      (incStatus === 'INCOMPLETE' &&
        (hasMissingReleasedPermit || isFinalIncomplete || isManualIncomplete));

    // Attendance summary & centralized risk check (only closed sessions count toward rate)
    const att = computeAttendanceSummaryForStudent(
      closedClassSessions,
      attendanceRecords,
      stu.id
    );
    totalAbsences += att.absent;
    totalAttendanceRateSum += att.ratePercent;

    const { attendanceRisk, absenceRate, hasExcessiveAbsences } = evaluateAttendanceRisk({
      absentCount: att.absent,
      totalSessions,
      thresholds,
    });

    const studentGrades = evaluatedPeriods
      .map((p) => gradeByStudentPeriod.get(`${stu.id}::${p}`))
      .filter((g): g is StudentPeriodGrade => Boolean(g));

    const standingRes = computeStudentSemestralStanding({
      studentId: stu.id,
      grades: studentGrades,
      evaluatedPeriods,
      periodMaxScores: cls.periodMaxScores,
      componentWeights: cls.componentWeights,
      periodWeights: cls.periodWeights,
      passingGrade,
      finalAdjustment: inc?.finalAdjustment ?? 0,
      incStatus,
      checklistBuckets: checklistBucketIndex.getStudentBuckets(stu.id),
    });

    // Period-level diagnostics across evaluated periods
    let latestPeriod: GradingPeriod | null = null;
    let latestPeriodGrade: number | null = null;
    let lowestPeriod: GradingPeriod | null = null;
    let lowestPeriodGrade: number | null = null;
    let highestEarlierGrade: number | null = null;
    let sharpDropAmount = 0;
    const belowPassingPeriods: GradingPeriod[] = [];
    const borderlinePeriods: GradingPeriod[] = [];

    let stuQaSum = 0;
    let stuAttSum = 0;
    let stuExamSum = 0;

    for (const period of evaluatedPeriods) {
      const computed = standingRes.periodGrades[period];
      if (!computed) continue;

      if (computed.exactFinal < passingGrade) {
        belowPassingPeriods.push(period);
      } else if (computed.exactFinal < borderlineCutoff) {
        borderlinePeriods.push(period);
      }

      if (highestEarlierGrade !== null) {
        const drop = round2(highestEarlierGrade - computed.exactFinal);
        if (drop > sharpDropAmount) {
          sharpDropAmount = drop;
        }
      }
      if (highestEarlierGrade === null || computed.exactFinal > highestEarlierGrade) {
        highestEarlierGrade = computed.exactFinal;
      }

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
      if (incStatus !== 'DROPPED' && incStatus !== 'FAILED' && computed.exactFinal >= passingGrade) {
        periodSums[period].passed += 1;
      }
    }

    const runningStanding = standingRes.exactStanding;

    const hasFailingPeriod = belowPassingPeriods.length > 0;
    const hasBorderlinePeriod = borderlinePeriods.length > 0;
    const hasLowStanding = runningStanding !== null && runningStanding < passingGrade;
    const hasBorderlineStanding =
      runningStanding !== null &&
      runningStanding >= passingGrade &&
      runningStanding < borderlineCutoff;
    const hasSharpDrop =
      evaluatedPeriods.length >= 2 &&
      sharpDropAmount >= thresholds.sharpDropPoints &&
      latestPeriodGrade !== null &&
      latestPeriodGrade < borderlineCutoff;

    const hasGradeFlagOrBorderline =
      incStatus === 'FAILED' ||
      hasLowStanding ||
      hasBorderlineStanding ||
      hasFailingPeriod ||
      hasSharpDrop;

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

      if (hasGradeFlagOrBorderline) {
        const pairs: Array<['Q/A & Activities' | 'Attendance & Attitude' | 'Examination', number]> = [
          ['Q/A & Activities', qaEq],
          ['Attendance & Attitude', attEq],
          ['Examination', examEq],
        ];
        pairs.sort((a, b) => a[1] - b[1]);
        weakestComponent = pairs[0][0];
      }
    }

    let performanceRisk: PerformanceRiskLevel = 'nominal';
    if (incStatus === 'FAILED' || hasLowStanding) {
      performanceRisk = 'critical';
    } else if (hasBorderlineStanding || hasFailingPeriod || hasSharpDrop) {
      performanceRisk = 'warning';
    }

    // Pass rate counts passing/failing students strictly from academic standing + FAILED/DROPPED status,
    // NOT treating mid-semester INCOMPLETE permit status on an 80+ student as failing.
    if (runningStanding !== null) {
      if (standingRes.isPassing) passingCount++;
      else failingCount++;

      standingsForBands.push(runningStanding);
      standingSum += runningStanding;
      standingCount++;
    }
    if (hasIncRisk) {
      incompleteCount++;
    }

    const hasLowPerformance =
      performanceRisk === 'critical' || performanceRisk === 'warning';

    const pendingChecklists: PendingChecklistRef[] = [];
    if (incStatus !== 'DROPPED') {
      for (const chk of activeChecklists) {
        if (!checklistCheckedMap.get(`${chk.id}::${stu.id}`)) {
          pendingChecklists.push({
            checklistId: chk.id,
            title: chk.title,
            period: chk.period,
            hasPoints: chk.hasPoints,
            maxPoints: chk.maxPoints,
          });
        }
      }
    }
    const hasPendingChecklists = pendingChecklists.length > 0;

    const categories: FlagCategory[] = [];
    if (hasExcessiveAbsences) categories.push('attendance');
    if (hasLowPerformance) categories.push('grade');
    if (hasIncRisk || incStatus === 'FAILED') categories.push('permit_inc');
    if (hasPendingChecklists) categories.push('checklist');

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
    } else if (hasIncRisk) {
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
    if (hasLowStanding && runningStanding !== null) {
      reasons.push(`Semestral grade ${runningStanding.toFixed(2)} (below ${passingGrade})`);
    } else if (hasFailingPeriod && lowestPeriod !== null && lowestPeriodGrade !== null) {
      reasons.push(`${lowestPeriod} period below passing (${lowestPeriodGrade.toFixed(2)})`);
    } else if (hasSharpDrop && latestPeriod !== null && latestPeriodGrade !== null) {
      reasons.push(
        `Sharp drop in ${latestPeriod}: -${sharpDropAmount.toFixed(1)} pts (${latestPeriodGrade.toFixed(2)})`
      );
    } else if (hasBorderlineStanding && runningStanding !== null) {
      reasons.push(`Borderline semestral grade: ${runningStanding.toFixed(2)}`);
    }
    if (pendingChecklists.length === 1) {
      reasons.push(`Pending checklist: ${pendingChecklists[0].title}`);
    } else if (pendingChecklists.length > 1) {
      reasons.push(
        `Pending checklists (${pendingChecklists.length}): ${pendingChecklists
          .map((c) => c.title)
          .join(', ')}`
      );
    }

    let riskLevel: RiskLevel = 'nominal';
    if (
      attendanceRisk === 'critical' ||
      performanceRisk === 'critical' ||
      incStatus === 'DROPPED'
    ) {
      riskLevel = 'critical';
    } else if (
      attendanceRisk === 'warning' ||
      performanceRisk === 'warning' ||
      hasIncRisk
    ) {
      riskLevel = 'warning';
    } else if (hasPendingChecklists) {
      riskLevel = 'info';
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
      belowPassingPeriods,
      borderlinePeriods,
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
      hasIncRisk,
      hasPendingChecklists,
      pendingChecklists,
      categories,
      riskLevel,
      reasons,
    });
  }

  const flaggedCounts = summarizeClassFlaggedCounts(studentRecords);
  excessiveAbsenceCount = flaggedCounts.excessiveAbsenceCount;
  lowPerformanceCount = flaggedCounts.lowPerformanceCount;
  watchCount = flaggedCounts.watchCount;
  atRiskTotalCount = flaggedCounts.atRiskCount;

  const riskOrder: Record<RiskLevel, number> = {
    critical: 0,
    warning: 1,
    info: 2,
    nominal: 3,
  };
  studentRecords.sort((a, b) => {
    const rDiff = riskOrder[a.riskLevel] - riskOrder[b.riskLevel];
    if (rDiff !== 0) return rDiff;
    if (b.absentCount !== a.absentCount) return b.absentCount - a.absentCount;
    return (a.runningStanding ?? 100) - (b.runningStanding ?? 100);
  });

  const evaluatedCount = passingCount + failingCount;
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
    flaggedCount: flaggedCounts.flaggedCount,
    lowGradeCount: flaggedCounts.lowGradeCount,
    pendingChecklistCount: flaggedCounts.pendingChecklistCount,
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
  checklists?: ClassChecklist[];
  checklistEntries?: ClassChecklistEntry[];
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
    checklists = [],
    checklistEntries = [],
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
      checklists,
      checklistEntries,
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
  let flaggedTotalCount = 0;
  let lowGradeTotalCount = 0;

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
    totalEvaluated += c.passingCount + c.failingCount;
    releasedSheetsCount += c.releasedCount;
    const cCounts = getClassFlaggedCounts(c);
    excessiveAbsenceCount += cCounts.excessiveAbsenceCount;
    lowPerformanceCount += c.lowPerformanceCount;
    atRiskTotalCount += c.atRiskTotalCount;
    flaggedTotalCount += cCounts.flaggedCount;
    lowGradeTotalCount += cCounts.lowGradeCount;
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
    let dFlagged = 0;
    let dLowGrade = 0;
    let dSeats = 0;

    for (const c of deptClasses) {
      dSeats += c.enrolledCount;
      dPass += c.passingCount;
      dEval += c.passingCount + c.failingCount;
      dRel += c.releasedCount;
      const cCounts = getClassFlaggedCounts(c);
      dExcAbs += cCounts.excessiveAbsenceCount;
      dLowPerf += c.lowPerformanceCount;
      dRisk += c.atRiskTotalCount;
      dFlagged += cCounts.flaggedCount;
      dLowGrade += cCounts.lowGradeCount;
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
      flaggedCount: dFlagged,
      lowGradeCount: dLowGrade,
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
      let tFlagged = 0;
      let tSeats = 0;

      for (const c of tClasses) {
        tSeats += c.enrolledCount;
        tPass += c.passingCount;
        tEval += c.passingCount + c.failingCount;
        tRel += c.releasedCount;
        tRisk += c.atRiskTotalCount;
        tFlagged += getClassFlaggedCounts(c).flaggedCount;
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
        flaggedCount: tFlagged,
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
      flaggedTotalCount,
      lowGradeTotalCount,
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
