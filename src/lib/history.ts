import {
  Activity,
  AttendanceRecord,
  AttendanceSession,
  AttendanceStatus,
  ClassAssignment,
  ClassChecklist,
  ClassChecklistEntry,
  ClassEnrollment,
  Department,
  GRADING_PERIODS,
  GradingPeriod,
  IncRecord,
  Room,
  Section,
  StudentPeriodGrade,
  Subject,
  SystemSettings,
  UserAccount,
} from '../types/academic';
import {
  buildClassChecklistBucketIndex,
  clampChecklistPoints,
  DEFAULT_INC_STATUS,
  resolveIncPermits,
  summarizeChecklist,
} from './checklist';
import {
  attendancePointsForStatus,
  computePeriodGrade,
  computeSemestralGrade,
  round2,
} from './grading';

export type HistoryScope = 'past' | 'all';

export interface HistoricalMatchedStudent {
  studentId: string;
  identifier: string;
  fullName: string;
  finalGrade: number | null;
  remarks: string;
  incStatus: string;
}

export interface HistoricalClassRecordSummary {
  classId: string;
  academicYear: string;
  semester: string;
  isActiveTerm: boolean;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  subjectId: string;
  subjectCode: string;
  subjectTitle: string;
  units: number;
  sectionId: string;
  sectionName: string;
  yearLevel: number | null;
  roomId: string;
  roomName: string;
  building: string;
  teacherId: string;
  teacherName: string;
  teacherIdentifier: string;
  scheduleSlot: string;
  studentCount: number;
  passedCount: number;
  failedCount: number;
  incompleteCount: number;
  droppedCount: number;
  classAverage: number | null;
  releasedPeriods: GradingPeriod[];
  sessionCount: number;
  activityCount: number;
  students: HistoricalMatchedStudent[];
}

export interface HistoricalTermOption {
  academicYear: string;
  semester: string;
  isActive: boolean;
  classCount: number;
}

export interface HistoryRecordsPayload {
  settings: SystemSettings;
  departments: Department[];
  terms: HistoricalTermOption[];
  records: HistoricalClassRecordSummary[];
}

export interface HistoryFilterCriteria {
  scope: HistoryScope;
  academicYear: string;
  semester: string;
  departmentId: string;
  searchQuery: string;
}

export interface FilteredHistoricalRecordItem {
  record: HistoricalClassRecordSummary;
  matchedStudents: HistoricalMatchedStudent[];
}

function normalizeTermToken(value: string | undefined | null): string {
  return (value ?? '').trim().toLowerCase();
}

export function isInActiveTerm(
  cls: Pick<ClassAssignment, 'academicYear' | 'semester'>,
  settings: Pick<SystemSettings, 'academicYear' | 'semester'>
): boolean {
  return (
    normalizeTermToken(cls.academicYear) === normalizeTermToken(settings.academicYear) &&
    normalizeTermToken(cls.semester) === normalizeTermToken(settings.semester)
  );
}

function parseStartYear(academicYear: string): number {
  const match = academicYear.match(/(\d{4})/);
  return match ? Number(match[1]) : 0;
}

function semesterOrder(semester: string): number {
  const token = normalizeTermToken(semester);
  if (token.includes('summer') || token.includes('midyear') || token.includes('3rd')) return 3;
  if (token.includes('2nd') || token.includes('second')) return 2;
  if (token.includes('1st') || token.includes('first')) return 1;
  return 0;
}

export function compareTermsDesc(
  a: Pick<HistoricalTermOption, 'academicYear' | 'semester'>,
  b: Pick<HistoricalTermOption, 'academicYear' | 'semester'>
): number {
  const yearDiff = parseStartYear(b.academicYear) - parseStartYear(a.academicYear);
  if (yearDiff !== 0) return yearDiff;
  const ayCmp = b.academicYear.localeCompare(a.academicYear);
  if (ayCmp !== 0) return ayCmp;
  const semDiff = semesterOrder(b.semester) - semesterOrder(a.semester);
  if (semDiff !== 0) return semDiff;
  return b.semester.localeCompare(a.semester);
}

export function sortHistoricalTerms(
  records: Pick<HistoricalClassRecordSummary, 'academicYear' | 'semester' | 'isActiveTerm'>[],
  settings: Pick<SystemSettings, 'academicYear' | 'semester'>
): HistoricalTermOption[] {
  const termMap = new Map<string, HistoricalTermOption>();

  for (const rec of records) {
    const key = `${normalizeTermToken(rec.academicYear)}::${normalizeTermToken(rec.semester)}`;
    const existing = termMap.get(key);
    if (existing) {
      existing.classCount += 1;
    } else {
      termMap.set(key, {
        academicYear: rec.academicYear,
        semester: rec.semester,
        isActive: isInActiveTerm(rec, settings),
        classCount: 1,
      });
    }
  }

  return Array.from(termMap.values()).sort(compareTermsDesc);
}

export function buildHistoricalClassSummary(params: {
  classAssignment: ClassAssignment;
  department: Department | null;
  subject: Subject | null;
  section: Section | null;
  room: Room | null;
  teacher: Pick<UserAccount, 'id' | 'fullName' | 'identifier'> | null;
  enrollments: ClassEnrollment[];
  students: UserAccount[];
  grades: StudentPeriodGrade[];
  incRecords: IncRecord[];
  checklists?: ClassChecklist[];
  checklistEntries?: ClassChecklistEntry[];
  activities: Activity[];
  sessions: AttendanceSession[];
  settings: Pick<SystemSettings, 'academicYear' | 'semester' | 'passingGrade'>;
}): HistoricalClassRecordSummary {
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
    activities,
    sessions,
    settings,
  } = params;

  const studentById = new Map(students.map((s) => [s.id, s]));
  const incByStudent = new Map(incRecords.map((r) => [r.studentId, r]));
  const gradeByStudentPeriod = new Map<string, StudentPeriodGrade>();
  for (const g of grades) {
    gradeByStudentPeriod.set(`${g.studentId}::${g.period}`, g);
  }
  const checklistBucketIndex = buildClassChecklistBucketIndex(
    checklists,
    checklistEntries
  );

  const orderedEnrollments = [...enrollments].sort((a, b) => a.masterlistNo - b.masterlistNo);

  let passedCount = 0;
  let failedCount = 0;
  let incompleteCount = 0;
  let droppedCount = 0;
  let totalFinal = 0;
  let gradedStudentCount = 0;

  const studentSummaries: HistoricalMatchedStudent[] = [];

  for (const enr of orderedEnrollments) {
    const stu = studentById.get(enr.studentId);
    if (!stu) continue;

    const inc = incByStudent.get(stu.id) ?? null;
    const permits = resolveIncPermits(inc);
    const hasAllPermits = GRADING_PERIODS.every((p) => permits[p] === true);
    const effectiveStatus = inc?.incStatus ?? DEFAULT_INC_STATUS;

    const periodComputed = {} as Record<GradingPeriod, ReturnType<typeof computePeriodGrade>>;
    for (const period of GRADING_PERIODS) {
      const row = gradeByStudentPeriod.get(`${stu.id}::${period}`) ?? {
        qaScore: 0,
        profScore: 0,
        attScore: 0,
        attitudeScore: 0,
        examScore: 0,
        adjustment: 0,
      };
      periodComputed[period] = computePeriodGrade(
        row,
        cls.periodMaxScores[period],
        cls.componentWeights,
        settings.passingGrade,
        false,
        checklistBucketIndex.getBucket(period, stu.id)
      );
    }

    const sem = computeSemestralGrade(
      periodComputed,
      inc?.finalAdjustment ?? 0,
      cls.periodWeights,
      settings.passingGrade,
      effectiveStatus
    );

    if (effectiveStatus === 'DROPPED') {
      droppedCount += 1;
    } else if (!hasAllPermits || effectiveStatus === 'INCOMPLETE') {
      incompleteCount += 1;
    } else if (sem.remarks === 'Passed') {
      passedCount += 1;
    } else {
      failedCount += 1;
    }

    totalFinal += sem.finalGrade;
    gradedStudentCount += 1;

    studentSummaries.push({
      studentId: stu.id,
      identifier: stu.identifier,
      fullName: stu.fullName,
      finalGrade: sem.finalGrade,
      remarks: sem.remarks,
      incStatus: effectiveStatus,
    });
  }

  const releasedPeriods = GRADING_PERIODS.filter((p) => cls.releases[p] === true);

  return {
    classId: cls.id,
    academicYear: cls.academicYear,
    semester: cls.semester,
    isActiveTerm: isInActiveTerm(cls, settings),
    departmentId: cls.departmentId,
    departmentCode: department?.code ?? '',
    departmentName: department?.name ?? '',
    subjectId: cls.subjectId,
    subjectCode: subject?.code ?? cls.subjectId,
    subjectTitle: subject?.title ?? '',
    units: subject?.units ?? 0,
    sectionId: cls.sectionId,
    sectionName: section?.name ?? cls.sectionId,
    yearLevel: section?.yearLevel ?? null,
    roomId: cls.roomId,
    roomName: room?.name ?? cls.roomId,
    building: room?.building ?? '',
    teacherId: cls.teacherId,
    teacherName: teacher?.fullName ?? 'Unassigned',
    teacherIdentifier: teacher?.identifier ?? '',
    scheduleSlot: cls.scheduleSlot,
    studentCount: studentSummaries.length,
    passedCount,
    failedCount,
    incompleteCount,
    droppedCount,
    classAverage: gradedStudentCount > 0 ? round2(totalFinal / gradedStudentCount) : null,
    releasedPeriods,
    sessionCount: sessions.length,
    activityCount: activities.length,
    students: studentSummaries,
  };
}

export function filterHistoricalClassRecords(
  records: HistoricalClassRecordSummary[],
  criteria: HistoryFilterCriteria
): FilteredHistoricalRecordItem[] {
  const query = criteria.searchQuery.trim().toLowerCase();
  const tokens = query ? query.split(/\s+/).filter(Boolean) : [];

  const filtered: FilteredHistoricalRecordItem[] = [];

  for (const record of records) {
    if (criteria.scope === 'past' && record.isActiveTerm) continue;
    if (criteria.academicYear !== 'all' && record.academicYear !== criteria.academicYear) continue;
    if (criteria.semester !== 'all' && record.semester !== criteria.semester) continue;
    if (criteria.departmentId !== 'all' && record.departmentId !== criteria.departmentId) continue;

    if (tokens.length === 0) {
      filtered.push({ record, matchedStudents: [] });
      continue;
    }

    const classHaystack = [
      record.academicYear,
      record.semester,
      record.departmentCode,
      record.departmentName,
      record.subjectCode,
      record.subjectTitle,
      record.sectionName,
      record.roomName,
      record.building,
      record.teacherName,
      record.teacherIdentifier,
      record.scheduleSlot,
    ]
      .join(' ')
      .toLowerCase();

    const matchedStudents = record.students.filter((stu) => {
      const stuText = `${stu.fullName} ${stu.identifier}`.toLowerCase();
      const combined = `${classHaystack} ${stuText}`;
      return (
        tokens.every((tok) => combined.includes(tok)) &&
        tokens.some((tok) => stuText.includes(tok))
      );
    });

    const classMatchesAll = tokens.every((tok) => classHaystack.includes(tok));

    if (classMatchesAll || matchedStudents.length > 0) {
      filtered.push({ record, matchedStudents });
    }
  }

  return filtered.sort((a, b) => {
    const termCmp = compareTermsDesc(a.record, b.record);
    if (termCmp !== 0) return termCmp;
    const deptCmp = a.record.departmentCode.localeCompare(b.record.departmentCode);
    if (deptCmp !== 0) return deptCmp;
    const subCmp = a.record.subjectCode.localeCompare(b.record.subjectCode);
    if (subCmp !== 0) return subCmp;
    return a.record.sectionName.localeCompare(b.record.sectionName);
  });
}

export interface HistoricalAttendanceSessionRecord {
  sessionId: string;
  date: string;
  topic: string;
  period: GradingPeriod;
  status: AttendanceStatus;
}

export interface HistoricalPeriodAttendance {
  period: GradingPeriod;
  sessionCount: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  ratePercent: number;
  sessions: HistoricalAttendanceSessionRecord[];
}

export interface HistoricalStudentAttendanceRow {
  studentId: string;
  masterlistNo: number;
  identifier: string;
  fullName: string;
  periodBreakdown: Record<GradingPeriod, HistoricalPeriodAttendance>;
  totals: {
    sessionCount: number;
    present: number;
    late: number;
    absent: number;
    excused: number;
    ratePercent: number;
  };
  filteredSessions: HistoricalAttendanceSessionRecord[];
}

export interface HistoricalAttendanceReport {
  periodFilter: GradingPeriod | 'all';
  totalSessionCount: number;
  sessionsByPeriod: Record<GradingPeriod, AttendanceSession[]>;
  filteredSessions: AttendanceSession[];
  rows: HistoricalStudentAttendanceRow[];
}

export function buildHistoricalAttendanceReport(params: {
  sessions: readonly AttendanceSession[];
  attendanceRecords: readonly AttendanceRecord[];
  enrollments: readonly ClassEnrollment[];
  students: readonly UserAccount[];
  periodFilter?: GradingPeriod | 'all';
}): HistoricalAttendanceReport {
  const {
    sessions,
    attendanceRecords,
    enrollments,
    students,
    periodFilter = 'all',
  } = params;

  const finalizedSessions = sessions.filter((s) => s.status !== 'open');
  const sessionsByPeriod: Record<GradingPeriod, AttendanceSession[]> = {
    Prelim: [],
    Premid: [],
    Midterm: [],
    Prefinal: [],
    Final: [],
  };

  for (const ses of finalizedSessions) {
    if (sessionsByPeriod[ses.period]) {
      sessionsByPeriod[ses.period].push(ses);
    }
  }

  for (const period of GRADING_PERIODS) {
    sessionsByPeriod[period] = [...sessionsByPeriod[period]].sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id)
    );
  }

  const filteredSessions =
    periodFilter === 'all'
      ? GRADING_PERIODS.flatMap((p) => sessionsByPeriod[p])
      : sessionsByPeriod[periodFilter];

  const statusBySessionStudent = new Map<string, AttendanceStatus>();
  for (const rec of attendanceRecords) {
    statusBySessionStudent.set(`${rec.sessionId}::${rec.studentId}`, rec.status);
  }

  const studentById = new Map(students.map((s) => [s.id, s]));
  const orderedEnrollments = [...enrollments].sort(
    (a, b) => a.masterlistNo - b.masterlistNo
  );

  const rows: HistoricalStudentAttendanceRow[] = [];

  for (const enr of orderedEnrollments) {
    const stu = studentById.get(enr.studentId);
    if (!stu) continue;

    const periodBreakdown = {} as Record<GradingPeriod, HistoricalPeriodAttendance>;

    let totalPresent = 0;
    let totalLate = 0;
    let totalAbsent = 0;
    let totalExcused = 0;
    let totalPoints = 0;
    let totalCount = 0;

    for (const period of GRADING_PERIODS) {
      const periodSessions = sessionsByPeriod[period];
      let present = 0;
      let late = 0;
      let absent = 0;
      let excused = 0;
      let points = 0;
      const sessionRecords: HistoricalAttendanceSessionRecord[] = [];

      for (const ses of periodSessions) {
        const status =
          statusBySessionStudent.get(`${ses.id}::${stu.id}`) ?? 'Present';
        if (status === 'Present') present += 1;
        else if (status === 'Late') late += 1;
        else if (status === 'Excused') excused += 1;
        else absent += 1;

        points += attendancePointsForStatus(status);
        sessionRecords.push({
          sessionId: ses.id,
          date: ses.date,
          topic: ses.topic,
          period: ses.period,
          status,
        });
      }

      const count = periodSessions.length;
      const ratePercent = count > 0 ? round2((points / count) * 100) : 100;

      periodBreakdown[period] = {
        period,
        sessionCount: count,
        present,
        late,
        absent,
        excused,
        ratePercent,
        sessions: sessionRecords,
      };

      if (periodFilter === 'all' || periodFilter === period) {
        totalPresent += present;
        totalLate += late;
        totalAbsent += absent;
        totalExcused += excused;
        totalPoints += points;
        totalCount += count;
      }
    }

    const totalRatePercent =
      totalCount > 0 ? round2((totalPoints / totalCount) * 100) : 100;

    const studentFilteredSessions =
      periodFilter === 'all'
        ? GRADING_PERIODS.flatMap((p) => periodBreakdown[p].sessions)
        : periodBreakdown[periodFilter].sessions;

    rows.push({
      studentId: stu.id,
      masterlistNo: enr.masterlistNo,
      identifier: stu.identifier,
      fullName: stu.fullName,
      periodBreakdown,
      totals: {
        sessionCount: totalCount,
        present: totalPresent,
        late: totalLate,
        absent: totalAbsent,
        excused: totalExcused,
        ratePercent: totalRatePercent,
      },
      filteredSessions: studentFilteredSessions,
    });
  }

  return {
    periodFilter,
    totalSessionCount: finalizedSessions.length,
    sessionsByPeriod,
    filteredSessions,
    rows,
  };
}

export interface HistoricalChecklistItemSummary {
  checklist: ClassChecklist;
  completedCount: number;
  totalStudents: number;
  completionRate: number;
  averagePoints: number | null;
  totalPointsAwarded: number;
}

export interface HistoricalStudentChecklistCell {
  checklistId: string;
  checked: boolean;
  points: number;
  maxPoints: number;
  hasPoints: boolean;
  note: string;
}

export interface HistoricalStudentChecklistRow {
  studentId: string;
  masterlistNo: number;
  identifier: string;
  fullName: string;
  completedCount: number;
  totalChecklists: number;
  completionRate: number;
  earnedPoints: number;
  totalMaxPoints: number;
  hasAnyPointsChecklist: boolean;
  cellsByChecklistId: Record<string, HistoricalStudentChecklistCell>;
}

export interface HistoricalChecklistReport {
  periodFilter: GradingPeriod | 'All';
  allCount: number;
  filteredItems: HistoricalChecklistItemSummary[];
  rows: HistoricalStudentChecklistRow[];
  overallCompletionRate: number;
}

function checklistPeriodSortOrder(period: GradingPeriod | 'All'): number {
  if (period === 'All') return 0;
  const idx = GRADING_PERIODS.indexOf(period);
  return idx >= 0 ? idx + 1 : 99;
}

export function buildHistoricalChecklistReport(params: {
  checklists: readonly ClassChecklist[];
  checklistEntries: readonly ClassChecklistEntry[];
  enrollments: readonly ClassEnrollment[];
  students: readonly UserAccount[];
  periodFilter?: GradingPeriod | 'All';
}): HistoricalChecklistReport {
  const {
    checklists,
    checklistEntries,
    enrollments,
    students,
    periodFilter = 'All',
  } = params;

  const studentById = new Map(students.map((s) => [s.id, s]));
  const orderedEnrollments = [...enrollments]
    .filter((enr) => studentById.has(enr.studentId))
    .sort((a, b) => a.masterlistNo - b.masterlistNo);
  const studentIds = orderedEnrollments.map((enr) => enr.studentId);

  const sortedChecklists = [...checklists]
    .filter((chk) => periodFilter === 'All' || chk.period === periodFilter)
    .sort(
      (a, b) =>
        checklistPeriodSortOrder(a.period) - checklistPeriodSortOrder(b.period) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.title.localeCompare(b.title)
    );

  const filteredItems: HistoricalChecklistItemSummary[] = sortedChecklists.map(
    (checklist) => {
      const summary = summarizeChecklist(checklist, checklistEntries, studentIds);
      return {
        checklist,
        ...summary,
      };
    }
  );

  const entryMap = new Map<string, ClassChecklistEntry>();
  for (const entry of checklistEntries) {
    entryMap.set(`${entry.checklistId}::${entry.studentId}`, entry);
  }

  const totalMaxPoints = round2(
    sortedChecklists.reduce(
      (sum, chk) => sum + (chk.hasPoints ? Math.max(0, chk.maxPoints) : 0),
      0
    )
  );
  const hasAnyPointsChecklist = sortedChecklists.some((chk) => chk.hasPoints);

  let totalCellsChecked = 0;
  const rows: HistoricalStudentChecklistRow[] = [];

  for (const enr of orderedEnrollments) {
    const stu = studentById.get(enr.studentId);
    if (!stu) continue;

    let completedCount = 0;
    let earnedPoints = 0;
    const cellsByChecklistId: Record<string, HistoricalStudentChecklistCell> = {};

    for (const chk of sortedChecklists) {
      const entry = entryMap.get(`${chk.id}::${stu.id}`);
      const checked = Boolean(entry?.checked);
      const points = chk.hasPoints
        ? clampChecklistPoints(entry?.points ?? 0, chk.maxPoints)
        : 0;
      const note = (entry?.note ?? '').trim();

      if (checked) {
        completedCount += 1;
        totalCellsChecked += 1;
      }
      if (chk.hasPoints) {
        earnedPoints += points;
      }

      cellsByChecklistId[chk.id] = {
        checklistId: chk.id,
        checked,
        points,
        maxPoints: chk.maxPoints,
        hasPoints: chk.hasPoints,
        note,
      };
    }

    const totalChecklists = sortedChecklists.length;
    const completionRate =
      totalChecklists > 0 ? round2((completedCount / totalChecklists) * 100) : 0;

    rows.push({
      studentId: stu.id,
      masterlistNo: enr.masterlistNo,
      identifier: stu.identifier,
      fullName: stu.fullName,
      completedCount,
      totalChecklists,
      completionRate,
      earnedPoints: round2(earnedPoints),
      totalMaxPoints,
      hasAnyPointsChecklist,
      cellsByChecklistId,
    });
  }

  const totalPossibleCells = rows.length * sortedChecklists.length;
  const overallCompletionRate =
    totalPossibleCells > 0 ? round2((totalCellsChecked / totalPossibleCells) * 100) : 0;

  return {
    periodFilter,
    allCount: checklists.length,
    filteredItems,
    rows,
    overallCompletionRate,
  };
}

export function canManageHistoricalClass(
  actor: Pick<UserAccount, 'id' | 'role' | 'departmentId'> | null | undefined,
  cls: Pick<ClassAssignment, 'teacherId' | 'departmentId'> | null | undefined
): boolean {
  if (!actor || !cls) return false;
  if (actor.role === 'super_admin') return true;
  if (actor.role === 'program_head') {
    return Boolean(actor.departmentId && actor.departmentId === cls.departmentId);
  }
  if (actor.role === 'teacher') {
    return actor.id === cls.teacherId;
  }
  return false;
}

export function resolveComplianceDateInput(
  completionStatus: boolean,
  currentDate: string,
  todayIso?: string
): string {
  const trimmed = currentDate.trim();
  if (completionStatus && !trimmed) {
    return todayIso ?? new Date().toISOString().slice(0, 10);
  }
  return trimmed;
}

export function countCheckedPermits(permits: Record<GradingPeriod, boolean>): number {
  return GRADING_PERIODS.filter((p) => Boolean(permits[p])).length;
}

export function buildHistoricalComplianceAuditDetails(params: {
  isPastTerm: boolean;
  classLabel: string;
  studentName?: string;
  studentIdentifier?: string;
  actionSummary: string;
  complianceNote?: string;
}): string {
  const {
    isPastTerm,
    classLabel,
    studentName,
    studentIdentifier,
    actionSummary,
    complianceNote,
  } = params;

  const prefix = isPastTerm ? '[Past-Term Compliance / Late Permit] ' : '';
  const studentLabel = studentName
    ? ` - ${studentName}${studentIdentifier ? ` (${studentIdentifier})` : ''}`
    : '';
  const cleanedNote = (complianceNote ?? '').trim();
  const noteSuffix = cleanedNote
    ? ` | ${isPastTerm ? 'Reason' : 'Note'}: ${cleanedNote}`
    : '';

  return `${prefix}${classLabel}${studentLabel}: ${actionSummary}${noteSuffix}`;
}


