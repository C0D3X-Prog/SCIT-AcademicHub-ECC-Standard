import {
  Activity,
  AttendanceSession,
  ClassAssignment,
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
import { DEFAULT_INC_STATUS, resolveIncPermits } from './checklist';
import { computePeriodGrade, computeSemestralGrade, round2 } from './grading';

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
        settings.passingGrade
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
