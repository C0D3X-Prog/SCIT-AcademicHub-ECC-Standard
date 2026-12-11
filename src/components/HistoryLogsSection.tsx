import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BookOpen,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Download,
  Edit3,
  Eye,
  Search,
  X,
} from 'lucide-react';
import { api, ClassDetailResponse, isAbortError } from '../lib/api';
import { buildClassChecklistBucketIndex, resolveIncPermits } from '../lib/checklist';
import { exportClassRecordToXlsx } from '../lib/excel';
import {
  computeAttendanceSummaryForStudent,
  computePeriodGrade,
  computeSemestralGrade,
} from '../lib/grading';
import {
  buildHistoricalAttendanceReport,
  buildHistoricalChecklistReport,
  canManageHistoricalClass,
  filterHistoricalClassRecords,
  HistoricalClassRecordSummary,
  HistoricalTermOption,
  HistoryScope,
} from '../lib/history';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { useIsMobile } from '../lib/useMediaQuery';
import {
  AttendanceStatus,
  Department,
  GRADING_PERIODS,
  GradingPeriod,
  IncRecord,
  PeriodGradeInput,
  StudentPeriodGrade,
  SystemSettings,
  UserAccount,
} from '../types/academic';
import { HistoricalStudentComplianceDialog } from './HistoricalStudentComplianceDialog';
import {
  Button,
  Dialog,
  Input,
  Select,
  StatusTag,
  Surface,
} from './ui/primitives';

type InspectorTab = 'grades' | 'attendance' | 'activities' | 'checklist';

const EMPTY_GRADE_INPUT: PeriodGradeInput = {
  qaScore: 0,
  profScore: 0,
  attScore: 0,
  attitudeScore: 0,
  examScore: 0,
  adjustment: 0,
};

function attendanceStatusTone(
  status: AttendanceStatus
): 'success' | 'warning' | 'danger' | 'info' {
  if (status === 'Present') return 'success';
  if (status === 'Late') return 'warning';
  if (status === 'Excused') return 'info';
  return 'danger';
}

export function HistoryLogsSection({
  title,
  subtitle,
  records,
  terms,
  departments,
  settings,
  currentUser = null,
  onRecordUpdated,
  showDepartmentFilter = false,
  emptyMessage = 'No past academic records match your search or term filters.',
}: {
  title: string;
  subtitle?: string;
  records: HistoricalClassRecordSummary[];
  terms: HistoricalTermOption[];
  departments: Department[];
  settings: SystemSettings;
  currentUser?: Pick<UserAccount, 'id' | 'role' | 'departmentId'> | null;
  onRecordUpdated?: () => Promise<void> | void;
  showDepartmentFilter?: boolean;
  emptyMessage?: string;
}) {
  const isMobile = useIsMobile();
  const [scope, setScope] = useState<HistoryScope>('past');
  const [academicYear, setAcademicYear] = useState<string>('all');
  const [semester, setSemester] = useState<string>('all');
  const [departmentId, setDepartmentId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Historical Record Inspector & Student Compliance Modal state
  const [inspectSummary, setInspectSummary] =
    useState<HistoricalClassRecordSummary | null>(null);
  const [inspectDetail, setInspectDetail] = useState<ClassDetailResponse | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [inspectFeedback, setInspectFeedback] = useState<string | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [inspectTab, setInspectTab] = useState<InspectorTab>('grades');
  const [studentFilter, setStudentFilter] = useState('');
  const [selectedActivityId, setSelectedActivityId] = useState('');
  const [attendancePeriodFilter, setAttendancePeriodFilter] = useState<
    GradingPeriod | 'all'
  >('all');
  const [expandedAttendanceStudentIds, setExpandedAttendanceStudentIds] = useState<
    Record<string, boolean>
  >({});
  const [checklistPeriodFilter, setChecklistPeriodFilter] = useState<
    GradingPeriod | 'All'
  >('All');
  const inspectorAbortRef = useRef<AbortController | null>(null);

  const debouncedSearchQuery = useDebouncedValue(searchQuery, 200);
  const debouncedStudentFilter = useDebouncedValue(studentFilter, 200);

  useEffect(() => {
    return () => {
      inspectorAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!inspectSummary) return;
    const updated = records.find((r) => r.classId === inspectSummary.classId);
    if (updated) {
      setInspectSummary(updated);
    }
  }, [records, inspectSummary?.classId]);

  const academicYears = useMemo(() => {
    const sourceTerms =
      scope === 'past' ? terms.filter((t) => !t.isActive) : terms;
    return Array.from(new Set(sourceTerms.map((t) => t.academicYear)));
  }, [scope, terms]);

  const semesters = useMemo(() => {
    const sourceTerms =
      scope === 'past' ? terms.filter((t) => !t.isActive) : terms;
    return Array.from(new Set(sourceTerms.map((t) => t.semester))).sort((a, b) =>
      a.localeCompare(b)
    );
  }, [scope, terms]);

  const scopeRecordCount = useMemo(
    () =>
      scope === 'past'
        ? records.filter((r) => !r.isActiveTerm).length
        : records.length,
    [records, scope]
  );

  const filteredItems = useMemo(
    () =>
      filterHistoricalClassRecords(records, {
        scope,
        academicYear,
        semester,
        departmentId: showDepartmentFilter ? departmentId : 'all',
        searchQuery: debouncedSearchQuery,
      }),
    [records, scope, academicYear, semester, departmentId, showDepartmentFilter, debouncedSearchQuery]
  );

  const handleScopeChange = (nextScope: HistoryScope) => {
    setScope(nextScope);
    setAcademicYear('all');
    setSemester('all');
  };

  const openInspector = async (summary: HistoricalClassRecordSummary) => {
    inspectorAbortRef.current?.abort();
    const controller = new AbortController();
    inspectorAbortRef.current = controller;

    setInspectSummary(summary);
    setInspectDetail(null);
    setInspectError(null);
    setInspectFeedback(null);
    setSelectedStudentId(null);
    setInspectTab('grades');
    setStudentFilter('');
    setSelectedActivityId('');
    setAttendancePeriodFilter('all');
    setExpandedAttendanceStudentIds({});
    setChecklistPeriodFilter('All');
    setInspectLoading(true);
    try {
      const detail = await api.getClassDetail(summary.classId, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setInspectDetail(detail);
      if (detail.activities.length > 0) {
        setSelectedActivityId(detail.activities[0].id);
      }
    } catch (err) {
      if (isAbortError(err)) return;
      setInspectError(
        err instanceof Error ? err.message : 'Unable to retrieve archived class record.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setInspectLoading(false);
      }
    }
  };

  const closeInspector = () => {
    inspectorAbortRef.current?.abort();
    inspectorAbortRef.current = null;
    setInspectSummary(null);
    setInspectDetail(null);
    setInspectError(null);
    setInspectFeedback(null);
    setSelectedStudentId(null);
    setInspectLoading(false);
    setAttendancePeriodFilter('all');
    setExpandedAttendanceStudentIds({});
    setChecklistPeriodFilter('All');
  };

  const canEditInspectedClass = useMemo(() => {
    if (!inspectDetail) return false;
    return canManageHistoricalClass(currentUser, inspectDetail.classAssignment);
  }, [currentUser, inspectDetail]);

  const handleExportRecord = () => {
    if (
      !inspectDetail ||
      !inspectDetail.subject ||
      !inspectDetail.section ||
      !inspectDetail.room ||
      !inspectDetail.teacher
    ) {
      return;
    }

    const stuMap = new Map(inspectDetail.students.map((s) => [s.id, s]));
    const roster = [...inspectDetail.enrollments]
      .sort((a, b) => a.masterlistNo - b.masterlistNo)
      .map((enrollment) => ({
        enrollment,
        student: stuMap.get(enrollment.studentId)!,
      }))
      .filter((item) => Boolean(item.student));

    const gradesLookup: Record<string, Record<GradingPeriod, PeriodGradeInput>> = {};
    for (const { student } of roster) {
      gradesLookup[student.id] = {} as Record<GradingPeriod, PeriodGradeInput>;
      for (const period of GRADING_PERIODS) {
        const g = inspectDetail.grades.find(
          (row) => row.studentId === student.id && row.period === period
        );
        gradesLookup[student.id][period] = g ?? { ...EMPTY_GRADE_INPUT };
      }
    }

    const incMap: Record<string, IncRecord> = {};
    for (const rec of inspectDetail.incRecords) {
      incMap[rec.studentId] = rec;
    }

    exportClassRecordToXlsx({
      assignment: inspectDetail.classAssignment,
      subject: inspectDetail.subject,
      section: inspectDetail.section,
      room: inspectDetail.room,
      teacher: inspectDetail.teacher,
      roster,
      grades: gradesLookup,
      incRecords: incMap,
      checklists: inspectDetail.checklists,
      checklistEntries: inspectDetail.checklistEntries,
      activities: inspectDetail.activities,
      activityScores: inspectDetail.activityScores,
      sessions: inspectDetail.sessions,
      attendanceRecords: inspectDetail.attendanceRecords,
      passingGrade: inspectDetail.passingGrade,
    });
  };

  const inspectorRosterAll = useMemo(() => {
    if (!inspectDetail) return [];
    const stuMap = new Map(inspectDetail.students.map((s) => [s.id, s]));
    const incMap = new Map(inspectDetail.incRecords.map((r) => [r.studentId, r]));
    const gradesMap = new Map<string, StudentPeriodGrade>();
    for (const row of inspectDetail.grades) {
      gradesMap.set(`${row.studentId}::${row.period}`, row);
    }
    const checklistBucketIndex = buildClassChecklistBucketIndex(
      inspectDetail.checklists ?? [],
      inspectDetail.checklistEntries ?? []
    );

    return [...inspectDetail.enrollments]
      .sort((a, b) => a.masterlistNo - b.masterlistNo)
      .map((enr) => {
        const stu = stuMap.get(enr.studentId);
        if (!stu) return null;
        const inc = incMap.get(stu.id) ?? null;
        const periodGrades = {} as Record<
          GradingPeriod,
          ReturnType<typeof computePeriodGrade>
        >;
        for (const p of GRADING_PERIODS) {
          const g = gradesMap.get(`${stu.id}::${p}`) ?? EMPTY_GRADE_INPUT;
          periodGrades[p] = computePeriodGrade(
            g,
            inspectDetail.classAssignment.periodMaxScores[p],
            inspectDetail.classAssignment.componentWeights,
            inspectDetail.passingGrade,
            false,
            checklistBucketIndex.getBucket(p, stu.id)
          );
        }
        const sem = computeSemestralGrade(
          periodGrades,
          inc?.finalAdjustment ?? 0,
          inspectDetail.classAssignment.periodWeights,
          inspectDetail.passingGrade,
          inc?.incStatus ?? 'INCOMPLETE'
        );
        const att = computeAttendanceSummaryForStudent(
          inspectDetail.sessions,
          inspectDetail.attendanceRecords,
          stu.id
        );
        const permits = resolveIncPermits(inc);
        const allPermitsChecked = GRADING_PERIODS.every((p) => permits[p] === true);
        return {
          enrollment: enr,
          student: stu,
          inc,
          allPermitsChecked,
          periodGrades,
          sem,
          att,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [inspectDetail]);

  const inspectorRoster = useMemo(() => {
    const q = debouncedStudentFilter.trim().toLowerCase();
    if (!q) return inspectorRosterAll;
    return inspectorRosterAll.filter(
      ({ student }) =>
        student.fullName.toLowerCase().includes(q) ||
        student.identifier.toLowerCase().includes(q)
    );
  }, [inspectorRosterAll, debouncedStudentFilter]);

  const attendanceReport = useMemo(() => {
    if (!inspectDetail) return null;
    return buildHistoricalAttendanceReport({
      sessions: inspectDetail.sessions,
      attendanceRecords: inspectDetail.attendanceRecords,
      enrollments: inspectDetail.enrollments,
      students: inspectDetail.students,
      periodFilter: attendancePeriodFilter,
    });
  }, [inspectDetail, attendancePeriodFilter]);

  const filteredAttendanceRows = useMemo(() => {
    if (!attendanceReport) return [];
    const q = debouncedStudentFilter.trim().toLowerCase();
    if (!q) return attendanceReport.rows;
    return attendanceReport.rows.filter(
      (row) =>
        row.fullName.toLowerCase().includes(q) ||
        row.identifier.toLowerCase().includes(q) ||
        String(row.masterlistNo).includes(q)
    );
  }, [attendanceReport, debouncedStudentFilter]);

  const checklistReport = useMemo(() => {
    if (!inspectDetail) return null;
    return buildHistoricalChecklistReport({
      checklists: inspectDetail.checklists ?? [],
      checklistEntries: inspectDetail.checklistEntries ?? [],
      enrollments: inspectDetail.enrollments,
      students: inspectDetail.students,
      periodFilter: checklistPeriodFilter,
    });
  }, [inspectDetail, checklistPeriodFilter]);

  const filteredChecklistRows = useMemo(() => {
    if (!checklistReport) return [];
    const q = debouncedStudentFilter.trim().toLowerCase();
    if (!q) return checklistReport.rows;
    return checklistReport.rows.filter(
      (row) =>
        row.fullName.toLowerCase().includes(q) ||
        row.identifier.toLowerCase().includes(q) ||
        String(row.masterlistNo).includes(q)
    );
  }, [checklistReport, debouncedStudentFilter]);

  const activityScoreMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!inspectDetail) return map;
    for (const s of inspectDetail.activityScores) {
      map.set(`${s.activityId}::${s.studentId}`, s.score);
    }
    return map;
  }, [inspectDetail]);

  const toggleAttendanceStudentExpanded = (studentId: string) => {
    setExpandedAttendanceStudentIds((prev) => ({
      ...prev,
      [studentId]: !prev[studentId],
    }));
  };

  const selectedActivity = useMemo(
    () =>
      inspectDetail?.activities.find((a) => a.id === selectedActivityId) ??
      inspectDetail?.activities[0] ??
      null,
    [inspectDetail, selectedActivityId]
  );

  return (
    <div className="space-y-4">
      <Surface className="overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 px-4 sm:px-5 py-3.5 sm:py-4">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <Archive className="h-4 w-4 text-blue-900 shrink-0 mt-0.5 sm:mt-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {subtitle ??
                  `${filteredItems.length} of ${scopeRecordCount} ${
                    scope === 'past' ? 'past-term' : 'total'
                  } class records · Current term: ${settings.academicYear} (${settings.semester})`}
              </p>
            </div>
          </div>

          <div
            className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 self-start lg:self-auto"
            role="group"
            aria-label="Term history scope"
          >
            <button
              type="button"
              onClick={() => handleScopeChange('past')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                scope === 'past'
                  ? 'bg-blue-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Past Terms
            </button>
            <button
              type="button"
              onClick={() => handleScopeChange('all')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                scope === 'all'
                  ? 'bg-blue-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Terms
            </button>
          </div>
        </div>

        {/* Search & Term Filters */}
        <div className="border-b border-slate-200 bg-slate-50/70 px-4 sm:px-5 py-3">
          <div
            className={`grid grid-cols-1 gap-2.5 ${
              showDepartmentFilter
                ? 'sm:grid-cols-2 lg:grid-cols-12'
                : 'sm:grid-cols-2 lg:grid-cols-10'
            }`}
          >
            <div
              className={`relative ${
                showDepartmentFilter ? 'sm:col-span-2 lg:col-span-6' : 'sm:col-span-2 lg:col-span-6'
              }`}
            >
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                aria-label="Search historical records"
                placeholder="Search subject, section, instructor, student name or ID, room, or school year..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 pr-9 bg-white"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="lg:col-span-2">
              <Select
                aria-label="Filter history by school year"
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                className="bg-white"
              >
                <option value="all">All School Years</option>
                {academicYears.map((ay) => (
                  <option key={ay} value={ay}>
                    {ay}
                  </option>
                ))}
              </Select>
            </div>

            <div className="lg:col-span-2">
              <Select
                aria-label="Filter history by semester"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
                className="bg-white"
              >
                <option value="all">All Semesters</option>
                {semesters.map((sem) => (
                  <option key={sem} value={sem}>
                    {sem}
                  </option>
                ))}
              </Select>
            </div>

            {showDepartmentFilter && (
              <div className="lg:col-span-2">
                <Select
                  aria-label="Filter history by department"
                  value={departmentId}
                  onChange={(e) => setDepartmentId(e.target.value)}
                  className="bg-white"
                >
                  <option value="all">All Departments</option>
                  {departments.map((dept) => (
                    <option key={dept.id} value={dept.id}>
                      {dept.code} - {dept.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>
        </div>

        {/* Records List */}
        {filteredItems.length === 0 ? (
          <div className="px-4 py-12 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700">{emptyMessage}</p>
            {(searchQuery || academicYear !== 'all' || semester !== 'all' || departmentId !== 'all') && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setSearchQuery('');
                  setAcademicYear('all');
                  setSemester('all');
                  setDepartmentId('all');
                }}
              >
                Reset Filters
              </Button>
            )}
          </div>
        ) : isMobile ? (
          <div className="divide-y divide-slate-200">
            {filteredItems.map(({ record, matchedStudents }) => (
              <div key={record.classId} className="p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusTag tone={record.isActiveTerm ? 'info' : 'neutral'}>
                        {record.academicYear} · {record.semester}
                      </StatusTag>
                      {record.departmentCode && (
                        <StatusTag tone="neutral">{record.departmentCode}</StatusTag>
                      )}
                    </div>
                    <div className="font-semibold text-sm text-slate-900">
                      {record.subjectCode} · {record.sectionName}
                    </div>
                    <div className="text-[11px] text-slate-600">{record.subjectTitle}</div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openInspector(record)}
                    aria-label={`View record for ${record.subjectCode} ${record.sectionName}`}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    View Record
                  </Button>
                </div>

                <div className="text-[11px] text-slate-600 space-y-0.5">
                  <div>Instructor: {record.teacherName}</div>
                  <div>
                    {record.roomName} · {record.scheduleSlot}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="font-mono tabular-nums text-slate-700">
                    {record.studentCount} students
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    Avg: {record.classAverage !== null ? record.classAverage.toFixed(1) : '-'}
                  </span>
                  <StatusTag tone="success">{record.passedCount} Passed</StatusTag>
                  {record.failedCount > 0 && (
                    <StatusTag tone="danger">{record.failedCount} Failed</StatusTag>
                  )}
                  {record.incompleteCount > 0 && (
                    <StatusTag tone="warning">{record.incompleteCount} INC</StatusTag>
                  )}
                </div>

                {matchedStudents.length > 0 && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-2.5 space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-blue-900">
                      Matched Student{matchedStudents.length > 1 ? 's' : ''}
                    </div>
                    {matchedStudents.map((stu) => (
                      <div
                        key={stu.studentId}
                        className="flex items-center justify-between gap-2 text-[11px] text-slate-800"
                      >
                        <span className="truncate font-medium">
                          {stu.fullName} ({stu.identifier})
                        </span>
                        <span className="font-mono tabular-nums shrink-0 font-semibold">
                          {stu.finalGrade !== null ? stu.finalGrade : '-'} · {stu.remarks}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 whitespace-nowrap">
                <tr>
                  <th className="px-4 py-2.5 font-medium">School Year &amp; Semester</th>
                  <th className="px-4 py-2.5 font-medium">Class &amp; Schedule</th>
                  <th className="px-4 py-2.5 font-medium">Instructor</th>
                  <th className="px-4 py-2.5 font-medium">Outcome Summary</th>
                  <th className="px-4 py-2.5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredItems.map(({ record, matchedStudents }) => (
                  <tr key={record.classId} className="hover:bg-slate-50/70 align-top">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-semibold text-slate-900">{record.academicYear}</div>
                      <div className="text-[11px] text-slate-600 mt-0.5">{record.semester}</div>
                      <div className="mt-1.5">
                        <StatusTag tone={record.isActiveTerm ? 'info' : 'neutral'}>
                          {record.isActiveTerm ? 'Current Term' : 'Archived'}
                        </StatusTag>
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-900">
                          {record.subjectCode} · {record.sectionName}
                        </span>
                        {record.departmentCode && (
                          <StatusTag tone="neutral">{record.departmentCode}</StatusTag>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-700 mt-0.5">
                        {record.subjectTitle}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {record.roomName} · {record.scheduleSlot}
                      </div>

                      {matchedStudents.length > 0 && (
                        <div className="mt-2 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 space-y-1">
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-blue-900">
                            Matched Student{matchedStudents.length > 1 ? 's' : ''}
                          </div>
                          {matchedStudents.map((stu) => (
                            <div
                              key={stu.studentId}
                              className="flex items-center justify-between gap-3 text-[11px] text-slate-800"
                            >
                              <span>
                                {stu.fullName}{' '}
                                <span className="font-mono text-slate-500">({stu.identifier})</span>
                              </span>
                              <span className="font-mono tabular-nums font-semibold">
                                Final: {stu.finalGrade !== null ? stu.finalGrade : '-'} · {stu.remarks}
                                {stu.incStatus === 'INCOMPLETE' ? ' (INC)' : ''}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-medium text-slate-900">{record.teacherName}</div>
                      {record.teacherIdentifier && (
                        <div className="font-mono text-[11px] text-slate-500">
                          {record.teacherIdentifier}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono tabular-nums text-slate-800 font-medium">
                          {record.studentCount} students
                        </span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span className="font-mono tabular-nums font-semibold text-slate-900">
                          Avg {record.classAverage !== null ? record.classAverage.toFixed(1) : '-'}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        <StatusTag tone="success">{record.passedCount} Passed</StatusTag>
                        {record.failedCount > 0 && (
                          <StatusTag tone="danger">{record.failedCount} Failed</StatusTag>
                        )}
                        {record.incompleteCount > 0 && (
                          <StatusTag tone="warning">{record.incompleteCount} INC</StatusTag>
                        )}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                        {record.sessionCount} sessions · {record.activityCount} activities ·{' '}
                        {record.releasedPeriods.length}/5 periods released
                      </div>
                    </td>

                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openInspector(record)}
                        aria-label={`View record for ${record.subjectCode} ${record.sectionName}`}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        View Record
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Surface>

      {/* Read-only Historical Class Record Inspector */}
      <Dialog
        open={Boolean(inspectSummary)}
        onClose={closeInspector}
        title={
          inspectSummary
            ? `${inspectSummary.subjectCode} · ${inspectSummary.sectionName}`
            : 'Historical Class Record'
        }
        description={
          inspectSummary
            ? `${inspectSummary.academicYear} (${inspectSummary.semester}) · Instructor: ${inspectSummary.teacherName} · ${inspectSummary.roomName} · ${inspectSummary.scheduleSlot}`
            : undefined
        }
        maxWidth="max-w-6xl"
      >
        {inspectLoading && (
          <div className="space-y-3 py-4">
            <div className="h-10 rounded-lg bg-slate-100 animate-pulse" />
            <div className="h-56 rounded-lg bg-slate-100 animate-pulse" />
          </div>
        )}

        {!inspectLoading && inspectError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
            {inspectError}
          </div>
        )}

        {!inspectLoading && !inspectError && inspectDetail && inspectSummary && (
          <div className="space-y-4">
            {inspectFeedback && (
              <div
                role="status"
                className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
              >
                <span>{inspectFeedback}</span>
                <button
                  type="button"
                  onClick={() => setInspectFeedback(null)}
                  aria-label="Dismiss save confirmation"
                  className="rounded p-0.5 text-emerald-700 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-900/60 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setInspectTab('grades')}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    inspectTab === 'grades'
                      ? 'border-blue-900 bg-blue-900 text-white dark:border-blue-600 dark:bg-blue-700 dark:text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  Final &amp; Period Grades
                </button>
                <button
                  type="button"
                  onClick={() => setInspectTab('attendance')}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    inspectTab === 'attendance'
                      ? 'border-blue-900 bg-blue-900 text-white dark:border-blue-600 dark:bg-blue-700 dark:text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <CalendarDays className="h-3.5 w-3.5" />
                  Attendance Log ({attendanceReport?.totalSessionCount ?? inspectDetail.sessions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setInspectTab('activities')}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    inspectTab === 'activities'
                      ? 'border-blue-900 bg-blue-900 text-white dark:border-blue-600 dark:bg-blue-700 dark:text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <ClipboardList className="h-3.5 w-3.5" />
                  Activities ({inspectDetail.activities.length})
                </button>
                <button
                  type="button"
                  onClick={() => setInspectTab('checklist')}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    inspectTab === 'checklist'
                      ? 'border-blue-900 bg-blue-900 text-white dark:border-blue-600 dark:bg-blue-700 dark:text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  Checklist ({inspectDetail.checklists?.length ?? 0})
                </button>
              </div>

              <Button size="sm" variant="outline" onClick={handleExportRecord}>
                <Download className="h-3.5 w-3.5" />
                Export Class Record (.xlsx)
              </Button>
            </div>

            {inspectTab !== 'activities' && (
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                <div className="relative w-full lg:max-w-sm">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <Input
                    aria-label="Filter students in record"
                    placeholder="Filter student name or ID inside record..."
                    value={studentFilter}
                    onChange={(e) => setStudentFilter(e.target.value)}
                    className="h-9 pl-8 pr-8 text-xs"
                  />
                  {studentFilter && (
                    <button
                      type="button"
                      onClick={() => setStudentFilter('')}
                      aria-label="Clear student filter"
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {inspectTab === 'attendance' && (
                  <div
                    className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-800/70"
                    role="group"
                    aria-label="Filter attendance by grading period"
                  >
                    {(
                      [
                        ['all', 'All Periods'],
                        ...GRADING_PERIODS.map((p) => [p, p] as const),
                      ] as Array<[GradingPeriod | 'all', string]>
                    ).map(([key, label]) => {
                      const sessionCount =
                        key === 'all'
                          ? attendanceReport?.totalSessionCount ?? 0
                          : attendanceReport?.sessionsByPeriod[key]?.length ?? 0;
                      const isActive = attendancePeriodFilter === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setAttendancePeriodFilter(key)}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-blue-900 text-white shadow-xs dark:bg-blue-700 dark:text-white'
                              : 'text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white'
                          }`}
                        >
                          {label}
                          <span
                            className={`ml-1 font-mono text-[10px] ${
                              isActive
                                ? 'text-blue-100'
                                : 'text-slate-400 dark:text-slate-400'
                            }`}
                          >
                            ({sessionCount})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {inspectTab === 'checklist' && (
                  <div
                    className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-800/70"
                    role="group"
                    aria-label="Filter checklist by grading period"
                  >
                    {(
                      ['All', ...GRADING_PERIODS] as Array<GradingPeriod | 'All'>
                    ).map((period) => {
                      const isActive = checklistPeriodFilter === period;
                      return (
                        <button
                          key={period}
                          type="button"
                          onClick={() => setChecklistPeriodFilter(period)}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-blue-900 text-white shadow-xs dark:bg-blue-700 dark:text-white'
                              : 'text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white'
                          }`}
                        >
                          {period}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {inspectTab === 'grades' && (
              isMobile ? (
                <div className="space-y-2.5">
                  {inspectorRoster.map(
                    ({ enrollment, student, inc, allPermitsChecked, periodGrades, sem }) => (
                      <div
                        key={student.id}
                        className="rounded-lg border border-slate-200 bg-slate-50/50 dark:border-slate-700 dark:bg-slate-800/60 p-3 space-y-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => setSelectedStudentId(student.id)}
                              title="Click to inspect or update permits, INC compliance, and period grades"
                              className="text-left font-semibold text-blue-900 hover:text-blue-700 hover:underline dark:text-sky-300 dark:hover:text-sky-200 truncate max-w-full cursor-pointer"
                            >
                              #{enrollment.masterlistNo} {student.fullName}
                            </button>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {student.identifier}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                              {sem.finalGrade}
                            </div>
                            <StatusTag
                              tone={
                                !allPermitsChecked || inc?.incStatus === 'INCOMPLETE'
                                  ? 'warning'
                                  : inc?.incStatus === 'DROPPED' || sem.remarks === 'Failed'
                                    ? 'danger'
                                    : 'success'
                              }
                            >
                              {inc?.incStatus ?? (allPermitsChecked ? sem.remarks.toUpperCase() : 'INCOMPLETE')}
                            </StatusTag>
                          </div>
                        </div>
                        <div className="grid grid-cols-5 gap-1.5 text-center">
                          {GRADING_PERIODS.map((p) => (
                            <div
                              key={p}
                              className="rounded border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 px-1 py-1"
                            >
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                {p.slice(0, 3)}
                              </div>
                              <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                                {periodGrades[p].grade}
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="flex justify-end pt-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedStudentId(student.id)}
                            aria-label={`Inspect or edit compliance for ${student.fullName}`}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            {canEditInspectedClass ? 'View / Edit Compliance' : 'View Details'}
                          </Button>
                        </div>
                      </div>
                    )
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Click any student name or{' '}
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {canEditInspectedClass ? 'View / Edit' : 'View'}
                    </span>{' '}
                    to inspect or update late exam permits, INC compliance, checklists, and period grades.
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                    <table
                      className="w-full text-left text-xs"
                      data-testid="history-grades-table"
                    >
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700 whitespace-nowrap">
                        <tr>
                          <th className="px-2 py-2 font-medium">#</th>
                          <th className="px-2.5 py-2 font-medium">Student ID</th>
                          <th className="px-2.5 py-2 font-medium">Student Name</th>
                          {GRADING_PERIODS.map((p) => (
                            <th key={p} className="px-2 py-2 font-medium text-right">
                              {p}
                            </th>
                          ))}
                          <th className="px-2.5 py-2 font-medium text-right">Final Grade</th>
                          <th className="px-2.5 py-2 font-medium">Remarks</th>
                          <th className="px-2.5 py-2 font-medium">Status</th>
                          <th className="px-2.5 py-2 font-medium text-right">Record</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {inspectorRoster.length === 0 ? (
                          <tr>
                            <td colSpan={12} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                              No students match your filter in this class record.
                            </td>
                          </tr>
                        ) : (
                          inspectorRoster.map(
                            ({ enrollment, student, inc, allPermitsChecked, periodGrades, sem }) => (
                              <tr
                                key={student.id}
                                className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60"
                              >
                                <td className="px-2 py-2 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                  {enrollment.masterlistNo}
                                </td>
                                <td className="px-2.5 py-2 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                  {student.identifier}
                                </td>
                                <td className="px-2.5 py-2 whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedStudentId(student.id)}
                                    title="Click to inspect or update permits, INC compliance, and period grades"
                                    className="text-left font-medium text-blue-900 hover:text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 dark:text-sky-300 dark:hover:text-sky-200 dark:focus-visible:outline-sky-400 rounded cursor-pointer"
                                  >
                                    {student.fullName}
                                  </button>
                                </td>
                                {GRADING_PERIODS.map((p) => (
                                  <td
                                    key={p}
                                    className="px-2 py-2 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200"
                                  >
                                    {periodGrades[p].grade}
                                  </td>
                                ))}
                                <td className="px-2.5 py-2 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                                  {sem.finalGrade}
                                </td>
                                <td className="px-2.5 py-2">
                                  <StatusTag tone={sem.remarks === 'Passed' ? 'success' : 'danger'}>
                                    {sem.remarks}
                                  </StatusTag>
                                </td>
                                <td className="px-2.5 py-2">
                                  <StatusTag
                                    tone={
                                      !allPermitsChecked || inc?.incStatus === 'INCOMPLETE'
                                        ? 'warning'
                                        : inc?.incStatus === 'DROPPED' || sem.remarks === 'Failed'
                                          ? 'danger'
                                          : 'success'
                                    }
                                  >
                                    {inc?.incStatus ?? (allPermitsChecked ? sem.remarks.toUpperCase() : 'INCOMPLETE')}
                                  </StatusTag>
                                </td>
                                <td className="px-2.5 py-2 text-right whitespace-nowrap">
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 px-2"
                                    onClick={() => setSelectedStudentId(student.id)}
                                    title="Click to inspect or update permits, INC compliance, and period grades"
                                    aria-label={`Inspect or edit compliance for ${student.fullName}`}
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                    {canEditInspectedClass ? 'View / Edit' : 'View'}
                                  </Button>
                                </td>
                              </tr>
                            )
                          )
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )
            )}

            {inspectTab === 'attendance' && attendanceReport && (
              <div className="space-y-3" data-testid="history-attendance-panel">
                {attendanceReport.totalSessionCount === 0 ? (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No attendance sessions were recorded for this class.
                  </div>
                ) : attendanceReport.filteredSessions.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No attendance sessions were recorded for {attendancePeriodFilter}.
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                      <span>
                        Showing{' '}
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {attendancePeriodFilter === 'all'
                            ? 'All Periods'
                            : attendancePeriodFilter}
                        </span>{' '}
                        - {attendanceReport.filteredSessions.length} recorded session
                        {attendanceReport.filteredSessions.length === 1 ? '' : 's'}. Click any student row to inspect session dates and topics.
                      </span>
                    </div>

                    {isMobile ? (
                      <div className="space-y-2.5">
                        {filteredAttendanceRows.length === 0 ? (
                          <div className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                            No students match your filter in this class record.
                          </div>
                        ) : (
                          filteredAttendanceRows.map((row) => {
                            const isExpanded = Boolean(
                              expandedAttendanceStudentIds[row.studentId]
                            );
                            return (
                              <div
                                key={row.studentId}
                                className="rounded-lg border border-slate-200 bg-slate-50/50 dark:border-slate-700 dark:bg-slate-800/60 p-3 space-y-2.5 text-xs"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                      #{row.masterlistNo} {row.fullName}
                                    </div>
                                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                      {row.identifier}
                                    </div>
                                  </div>
                                  <StatusTag
                                    tone={
                                      row.totals.ratePercent >= 85
                                        ? 'success'
                                        : row.totals.ratePercent >= 75
                                          ? 'warning'
                                          : 'danger'
                                    }
                                  >
                                    {row.totals.ratePercent}%
                                  </StatusTag>
                                </div>

                                <div className="grid grid-cols-4 gap-1.5 text-center font-mono tabular-nums">
                                  <div className="rounded border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 px-1.5 py-1">
                                    <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">
                                      Present
                                    </div>
                                    <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                                      {row.totals.present}
                                    </div>
                                  </div>
                                  <div className="rounded border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 px-1.5 py-1">
                                    <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">
                                      Late
                                    </div>
                                    <div className="font-semibold text-amber-700 dark:text-amber-300">
                                      {row.totals.late}
                                    </div>
                                  </div>
                                  <div className="rounded border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 px-1.5 py-1">
                                    <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">
                                      Absent
                                    </div>
                                    <div className="font-semibold text-red-700 dark:text-red-300">
                                      {row.totals.absent}
                                    </div>
                                  </div>
                                  <div className="rounded border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 px-1.5 py-1">
                                    <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">
                                      Excused
                                    </div>
                                    <div className="font-semibold text-blue-700 dark:text-blue-300">
                                      {row.totals.excused}
                                    </div>
                                  </div>
                                </div>

                                {attendancePeriodFilter === 'all' && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {GRADING_PERIODS.map((p) => {
                                      const pb = row.periodBreakdown[p];
                                      if (pb.sessionCount === 0) return null;
                                      const single =
                                        pb.sessionCount === 1 ? pb.sessions[0] : null;
                                      const tone = single
                                        ? attendanceStatusTone(single.status)
                                        : pb.absent > 0
                                          ? 'danger'
                                          : pb.late > 0
                                            ? 'warning'
                                            : pb.excused > 0 && pb.present === 0
                                              ? 'info'
                                              : 'success';
                                      return (
                                        <StatusTag key={p} tone={tone}>
                                          {p}:{' '}
                                          {single
                                            ? single.status
                                            : [
                                                pb.present > 0 ? `${pb.present}P` : '',
                                                pb.late > 0 ? `${pb.late}L` : '',
                                                pb.absent > 0 ? `${pb.absent}A` : '',
                                                pb.excused > 0 ? `${pb.excused}E` : '',
                                              ]
                                                .filter(Boolean)
                                                .join('/')}
                                        </StatusTag>
                                      );
                                    })}
                                  </div>
                                )}

                                <button
                                  type="button"
                                  onClick={() => toggleAttendanceStudentExpanded(row.studentId)}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-900 dark:text-sky-300 hover:underline cursor-pointer"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5" />
                                  )}
                                  {isExpanded
                                    ? 'Hide session details'
                                    : `Show session details (${row.filteredSessions.length})`}
                                </button>

                                {isExpanded && (
                                  <div className="space-y-1.5 border-t border-slate-200 dark:border-slate-700 pt-2">
                                    {row.filteredSessions.map((ses) => (
                                      <div
                                        key={ses.sessionId}
                                        className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 px-2.5 py-1.5"
                                      >
                                        <div className="min-w-0">
                                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                            {ses.topic}
                                          </div>
                                          <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                            {ses.date} - {ses.period}
                                          </div>
                                        </div>
                                        <StatusTag tone={attendanceStatusTone(ses.status)}>
                                          {ses.status}
                                        </StatusTag>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                        <table
                          className="w-full text-left text-xs"
                          data-testid="history-attendance-table"
                        >
                          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700 whitespace-nowrap">
                            <tr>
                              <th className="w-8 px-2.5 py-2 font-medium" aria-label="Expand details" />
                              <th className="px-3 py-2 font-medium">#</th>
                              <th className="px-3 py-2 font-medium">Student Name</th>
                              {attendancePeriodFilter === 'all' ? (
                                GRADING_PERIODS.map((period) => {
                                  const periodSessions =
                                    attendanceReport.sessionsByPeriod[period];
                                  const headerTooltip =
                                    periodSessions.length > 0
                                      ? `${period} (${periodSessions.length} session${
                                          periodSessions.length === 1 ? '' : 's'
                                        }): ${periodSessions
                                          .map((s) => `${s.date} - ${s.topic}`)
                                          .join('; ')}`
                                      : `${period}: No recorded sessions`;
                                  return (
                                    <th
                                      key={period}
                                      title={headerTooltip}
                                      className="px-3 py-2 font-medium text-center"
                                    >
                                      <span>{period}</span>
                                      {periodSessions.length > 0 && (
                                        <span className="ml-1 font-mono text-[10px] text-slate-400 dark:text-slate-400">
                                          ({periodSessions.length})
                                        </span>
                                      )}
                                    </th>
                                  );
                                })
                              ) : (
                                <th className="px-3 py-2 font-medium">
                                  {attendancePeriodFilter} Sessions (
                                  {attendanceReport.filteredSessions.length})
                                </th>
                              )}
                              <th className="px-3 py-2 font-medium text-right">Present</th>
                              <th className="px-3 py-2 font-medium text-right">Late</th>
                              <th className="px-3 py-2 font-medium text-right">Absent</th>
                              <th className="px-3 py-2 font-medium text-right">Excused</th>
                              <th className="px-3 py-2 font-medium text-right">Rate</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {filteredAttendanceRows.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={attendancePeriodFilter === 'all' ? 13 : 9}
                                  className="px-4 py-8 text-center text-slate-500 dark:text-slate-400"
                                >
                                  No students match your filter in this class record.
                                </td>
                              </tr>
                            ) : (
                              filteredAttendanceRows.map((row) => {
                                const isExpanded = Boolean(
                                  expandedAttendanceStudentIds[row.studentId]
                                );
                                const colSpanCount =
                                  attendancePeriodFilter === 'all' ? 13 : 9;
                                return (
                                  <React.Fragment key={row.studentId}>
                                    <tr
                                      onClick={() =>
                                        toggleAttendanceStudentExpanded(row.studentId)
                                      }
                                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60 cursor-pointer"
                                    >
                                      <td className="px-2.5 py-2 text-slate-400 dark:text-slate-400">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            toggleAttendanceStudentExpanded(row.studentId);
                                          }}
                                          aria-label={`${
                                            isExpanded ? 'Collapse' : 'Expand'
                                          } session details for ${row.fullName}`}
                                          aria-expanded={isExpanded}
                                          className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer"
                                        >
                                          {isExpanded ? (
                                            <ChevronDown className="h-3.5 w-3.5" />
                                          ) : (
                                            <ChevronRight className="h-3.5 w-3.5" />
                                          )}
                                        </button>
                                      </td>
                                      <td className="px-3 py-2 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                        {row.masterlistNo}
                                      </td>
                                      <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                        {row.fullName}
                                        <span className="ml-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                          ({row.identifier})
                                        </span>
                                      </td>

                                      {attendancePeriodFilter === 'all' ? (
                                        GRADING_PERIODS.map((period) => {
                                          const pb = row.periodBreakdown[period];
                                          if (pb.sessionCount === 0) {
                                            return (
                                              <td
                                                key={period}
                                                className="px-3 py-2 text-center font-mono text-slate-400 dark:text-slate-500"
                                              >
                                                -
                                              </td>
                                            );
                                          }
                                          const cellTooltip = pb.sessions
                                            .map(
                                              (s) => `${s.date} - ${s.topic}: ${s.status}`
                                            )
                                            .join('\n');
                                          if (pb.sessionCount === 1) {
                                            const only = pb.sessions[0];
                                            return (
                                              <td
                                                key={period}
                                                title={cellTooltip}
                                                className="px-3 py-2 text-center"
                                              >
                                                <StatusTag
                                                  tone={attendanceStatusTone(only.status)}
                                                >
                                                  {only.status}
                                                </StatusTag>
                                              </td>
                                            );
                                          }
                                          return (
                                            <td
                                              key={period}
                                              title={cellTooltip}
                                              className="px-3 py-2 text-center"
                                            >
                                              <div className="inline-flex flex-wrap items-center justify-center gap-1">
                                                {pb.present > 0 && (
                                                  <StatusTag tone="success">
                                                    {pb.present}P
                                                  </StatusTag>
                                                )}
                                                {pb.late > 0 && (
                                                  <StatusTag tone="warning">
                                                    {pb.late}L
                                                  </StatusTag>
                                                )}
                                                {pb.absent > 0 && (
                                                  <StatusTag tone="danger">
                                                    {pb.absent}A
                                                  </StatusTag>
                                                )}
                                                {pb.excused > 0 && (
                                                  <StatusTag tone="info">
                                                    {pb.excused}E
                                                  </StatusTag>
                                                )}
                                              </div>
                                            </td>
                                          );
                                        })
                                      ) : (
                                        <td className="px-3 py-2">
                                          <div className="flex flex-wrap items-center gap-1">
                                            {row.filteredSessions.map((ses) => (
                                              <span
                                                key={ses.sessionId}
                                                title={`${ses.date} - ${ses.topic}: ${ses.status}`}
                                                className="inline-flex items-center gap-1"
                                              >
                                                <StatusTag
                                                  tone={attendanceStatusTone(ses.status)}
                                                >
                                                  <span className="font-mono text-[10px] opacity-80">
                                                    {ses.date.slice(5)}:
                                                  </span>{' '}
                                                  {ses.status}
                                                </StatusTag>
                                              </span>
                                            ))}
                                          </div>
                                        </td>
                                      )}

                                      <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                                        {row.totals.present}
                                      </td>
                                      <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700 dark:text-amber-300">
                                        {row.totals.late}
                                      </td>
                                      <td className="px-3 py-2 text-right font-mono tabular-nums text-red-700 dark:text-red-300">
                                        {row.totals.absent}
                                      </td>
                                      <td className="px-3 py-2 text-right font-mono tabular-nums text-blue-700 dark:text-blue-300">
                                        {row.totals.excused}
                                      </td>
                                      <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                                        {row.totals.ratePercent}%
                                      </td>
                                    </tr>

                                    {isExpanded && (
                                      <tr className="bg-slate-50/80 dark:bg-slate-900/70">
                                        <td colSpan={colSpanCount} className="px-4 py-3">
                                          <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-2">
                                            Session Attendance Breakdown - {row.fullName} (
                                            {row.filteredSessions.length} session
                                            {row.filteredSessions.length === 1 ? '' : 's'})
                                          </div>
                                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                            {row.filteredSessions.map((ses) => (
                                              <div
                                                key={ses.sessionId}
                                                className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800/80 px-2.5 py-1.5 text-[11px]"
                                              >
                                                <div className="min-w-0">
                                                  <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                                    {ses.topic}
                                                  </div>
                                                  <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                                    {ses.date} - {ses.period}
                                                  </div>
                                                </div>
                                                <StatusTag
                                                  tone={attendanceStatusTone(ses.status)}
                                                >
                                                  {ses.status}
                                                </StatusTag>
                                              </div>
                                            ))}
                                          </div>
                                        </td>
                                      </tr>
                                    )}
                                  </React.Fragment>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {inspectTab === 'activities' && (
              <div className="space-y-4">
                {inspectDetail.activities.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No dated activities were logged for this class.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <div className="lg:col-span-5 space-y-2">
                      {inspectDetail.activities.map((act) => {
                        const isSelected = selectedActivity?.id === act.id;
                        return (
                          <button
                            key={act.id}
                            type="button"
                            onClick={() => setSelectedActivityId(act.id)}
                            className={`w-full text-left rounded-lg border p-3 text-xs transition-colors cursor-pointer ${
                              isSelected
                                ? 'border-blue-900 bg-blue-50/60 dark:border-sky-500 dark:bg-blue-950/60'
                                : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60 dark:hover:bg-slate-800'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {act.title}
                              </span>
                              <StatusTag tone="neutral">{act.type}</StatusTag>
                            </div>
                            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                              {act.period} · {act.date} · Max {act.maxScore}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="lg:col-span-7 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                      {selectedActivity && (
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700">
                            <tr>
                              <th className="px-3 py-2 font-medium">#</th>
                              <th className="px-3 py-2 font-medium">Student Name</th>
                              <th className="px-3 py-2 font-medium text-right">
                                Score (/{selectedActivity.maxScore})
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {inspectorRoster.map(({ enrollment, student }) => {
                              const sc = activityScoreMap.get(
                                `${selectedActivity.id}::${student.id}`
                              );
                              return (
                                <tr key={student.id}>
                                  <td className="px-3 py-2 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                    {enrollment.masterlistNo}
                                  </td>
                                  <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                                    {student.fullName}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                                    {sc !== undefined ? sc : 0}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {inspectTab === 'checklist' && checklistReport && (
              <div className="space-y-4" data-testid="history-checklist-panel">
                {checklistReport.allCount === 0 ? (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No checklists were created for this archived class.
                  </div>
                ) : checklistReport.filteredItems.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No checklist items match the {checklistPeriodFilter} period filter.
                  </div>
                ) : (
                  <>
                    {/* Summary KPI & Checklist Item Cards */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                      <span>
                        Showing {checklistReport.filteredItems.length} of{' '}
                        {checklistReport.allCount} checklist item
                        {checklistReport.allCount === 1 ? '' : 's'} (
                        {checklistPeriodFilter} scope)
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        Overall Completion: {checklistReport.overallCompletionRate}%
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {checklistReport.filteredItems.map((item) => (
                        <div
                          key={item.checklist.id}
                          className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/70 p-3 space-y-1.5 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                              {item.checklist.title}
                            </div>
                            <StatusTag tone="info">{item.checklist.period}</StatusTag>
                          </div>
                          {item.checklist.description && (
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2">
                              {item.checklist.description}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/80 dark:border-slate-700 text-[11px]">
                            <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                              {item.completedCount} / {item.totalStudents} completed (
                              {item.completionRate}%)
                            </span>
                            {item.checklist.hasPoints ? (
                              <StatusTag tone="neutral">
                                Max {item.checklist.maxPoints} pts
                                {item.averagePoints !== null
                                  ? ` - Avg ${item.averagePoints}`
                                  : ''}
                              </StatusTag>
                            ) : (
                              <StatusTag tone="neutral">Completion Only</StatusTag>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Student Completion Matrix */}
                    {isMobile ? (
                      <div className="space-y-2.5">
                        {filteredChecklistRows.length === 0 ? (
                          <div className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                            No students match your filter in this class record.
                          </div>
                        ) : (
                          filteredChecklistRows.map((row) => (
                            <div
                              key={row.studentId}
                              className="rounded-lg border border-slate-200 bg-slate-50/50 dark:border-slate-700 dark:bg-slate-800/60 p-3 space-y-2 text-xs"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                    #{row.masterlistNo} {row.fullName}
                                  </div>
                                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                    {row.identifier}
                                  </div>
                                </div>
                                <div className="text-right shrink-0 space-y-1">
                                  <StatusTag
                                    tone={
                                      row.completionRate === 100
                                        ? 'success'
                                        : row.completionRate > 0
                                          ? 'warning'
                                          : 'neutral'
                                    }
                                  >
                                    {row.completedCount}/{row.totalChecklists} (
                                    {row.completionRate}%)
                                  </StatusTag>
                                  {row.hasAnyPointsChecklist && (
                                    <div className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                                      {row.earnedPoints} / {row.totalMaxPoints} pts
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="space-y-1.5 border-t border-slate-200 dark:border-slate-700 pt-2">
                                {checklistReport.filteredItems.map(({ checklist }) => {
                                  const cell = row.cellsByChecklistId[checklist.id];
                                  return (
                                    <div
                                      key={checklist.id}
                                      className="rounded border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 px-2.5 py-2 space-y-1"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                          {checklist.title}
                                        </span>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <StatusTag
                                            tone={cell?.checked ? 'success' : 'neutral'}
                                          >
                                            {cell?.checked ? 'Checked' : 'Unchecked'}
                                          </StatusTag>
                                          {checklist.hasPoints && (
                                            <span className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                                              {cell?.points ?? 0}/{checklist.maxPoints}
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                      {cell?.note && (
                                        <div className="text-[11px] text-slate-600 dark:text-slate-300">
                                          Note: {cell.note}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                        <table
                          className="w-full text-left text-xs"
                          data-testid="history-checklist-table"
                        >
                          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700 whitespace-nowrap">
                            <tr>
                              <th className="px-3 py-2 font-medium">#</th>
                              <th className="px-3 py-2 font-medium">Student</th>
                              {checklistReport.filteredItems.map(({ checklist }) => (
                                <th key={checklist.id} className="px-3 py-2 font-medium">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-slate-900 dark:text-slate-100">
                                      {checklist.title}
                                    </span>
                                    <StatusTag tone="neutral">
                                      {checklist.period}
                                    </StatusTag>
                                  </div>
                                  {checklist.hasPoints && (
                                    <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                                      Max {checklist.maxPoints} pts
                                    </div>
                                  )}
                                </th>
                              ))}
                              <th className="px-3 py-2 font-medium text-right">
                                Completion
                              </th>
                              {checklistReport.rows[0]?.hasAnyPointsChecklist && (
                                <th className="px-3 py-2 font-medium text-right">
                                  Total Points
                                </th>
                              )}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {filteredChecklistRows.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={
                                    3 +
                                    checklistReport.filteredItems.length +
                                    (checklistReport.rows[0]?.hasAnyPointsChecklist
                                      ? 1
                                      : 0)
                                  }
                                  className="px-4 py-8 text-center text-slate-500 dark:text-slate-400"
                                >
                                  No students match your filter in this class record.
                                </td>
                              </tr>
                            ) : (
                              filteredChecklistRows.map((row) => (
                                <tr
                                  key={row.studentId}
                                  className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60 align-top"
                                >
                                  <td className="px-3 py-2 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                    {row.masterlistNo}
                                  </td>
                                  <td className="px-3 py-2 whitespace-nowrap">
                                    <div className="font-medium text-slate-900 dark:text-slate-100">
                                      {row.fullName}
                                    </div>
                                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                      {row.identifier}
                                    </div>
                                  </td>
                                  {checklistReport.filteredItems.map(({ checklist }) => {
                                    const cell = row.cellsByChecklistId[checklist.id];
                                    return (
                                      <td key={checklist.id} className="px-3 py-2">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <StatusTag
                                            tone={cell?.checked ? 'success' : 'neutral'}
                                          >
                                            {cell?.checked ? 'Checked' : 'Unchecked'}
                                          </StatusTag>
                                          {checklist.hasPoints && (
                                            <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                                              {cell?.points ?? 0}/{checklist.maxPoints}
                                            </span>
                                          )}
                                        </div>
                                        {cell?.note && (
                                          <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-300 max-w-[220px] break-words">
                                            {cell.note}
                                          </div>
                                        )}
                                      </td>
                                    );
                                  })}
                                  <td className="px-3 py-2 text-right whitespace-nowrap">
                                    <StatusTag
                                      tone={
                                        row.completionRate === 100
                                          ? 'success'
                                          : row.completionRate > 0
                                            ? 'warning'
                                            : 'neutral'
                                      }
                                    >
                                      {row.completedCount}/{row.totalChecklists} (
                                      {row.completionRate}%)
                                    </StatusTag>
                                  </td>
                                  {row.hasAnyPointsChecklist && (
                                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                      {row.earnedPoints} / {row.totalMaxPoints}
                                    </td>
                                  )}
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </Dialog>

      <HistoricalStudentComplianceDialog
        open={Boolean(selectedStudentId)}
        onClose={() => setSelectedStudentId(null)}
        summary={inspectSummary}
        detail={inspectDetail}
        studentId={selectedStudentId}
        canEdit={canEditInspectedClass}
        onSaved={async (updatedDetail, message) => {
          setInspectDetail(updatedDetail);
          setInspectFeedback(message);
          if (onRecordUpdated) {
            await onRecordUpdated();
          }
        }}
      />
    </div>
  );
}
