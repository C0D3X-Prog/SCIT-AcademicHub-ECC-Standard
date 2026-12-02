import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BookOpen,
  CalendarDays,
  ClipboardList,
  Download,
  Eye,
  Search,
  Users,
  X,
} from 'lucide-react';
import { api, ClassDetailResponse, isAbortError } from '../lib/api';
import { resolveIncPermits } from '../lib/checklist';
import { exportClassRecordToXlsx } from '../lib/excel';
import {
  computeAttendanceSummaryForStudent,
  computePeriodGrade,
  computeSemestralGrade,
} from '../lib/grading';
import {
  filterHistoricalClassRecords,
  HistoricalClassRecordSummary,
  HistoricalTermOption,
  HistoryScope,
} from '../lib/history';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { useIsMobile } from '../lib/useMediaQuery';
import {
  Department,
  GRADING_PERIODS,
  GradingPeriod,
  IncRecord,
  PeriodGradeInput,
  StudentPeriodGrade,
  SystemSettings,
} from '../types/academic';
import {
  Button,
  Dialog,
  Input,
  Select,
  StatusTag,
  Surface,
} from './ui/primitives';

type InspectorTab = 'grades' | 'attendance' | 'activities';

const EMPTY_GRADE_INPUT: PeriodGradeInput = {
  qaScore: 0,
  profScore: 0,
  attScore: 0,
  attitudeScore: 0,
  examScore: 0,
  adjustment: 0,
};

export function HistoryLogsSection({
  title,
  subtitle,
  records,
  terms,
  departments,
  settings,
  showDepartmentFilter = false,
  emptyMessage = 'No past academic records match your search or term filters.',
}: {
  title: string;
  subtitle?: string;
  records: HistoricalClassRecordSummary[];
  terms: HistoricalTermOption[];
  departments: Department[];
  settings: SystemSettings;
  showDepartmentFilter?: boolean;
  emptyMessage?: string;
}) {
  const isMobile = useIsMobile();
  const [scope, setScope] = useState<HistoryScope>('past');
  const [academicYear, setAcademicYear] = useState<string>('all');
  const [semester, setSemester] = useState<string>('all');
  const [departmentId, setDepartmentId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Read-only Historical Record Inspector Modal state
  const [inspectSummary, setInspectSummary] =
    useState<HistoricalClassRecordSummary | null>(null);
  const [inspectDetail, setInspectDetail] = useState<ClassDetailResponse | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [inspectTab, setInspectTab] = useState<InspectorTab>('grades');
  const [studentFilter, setStudentFilter] = useState('');
  const [selectedActivityId, setSelectedActivityId] = useState('');
  const inspectorAbortRef = useRef<AbortController | null>(null);

  const debouncedSearchQuery = useDebouncedValue(searchQuery, 200);
  const debouncedStudentFilter = useDebouncedValue(studentFilter, 200);

  useEffect(() => {
    return () => {
      inspectorAbortRef.current?.abort();
    };
  }, []);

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
    setInspectTab('grades');
    setStudentFilter('');
    setSelectedActivityId('');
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
    setInspectLoading(false);
  };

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
            inspectDetail.passingGrade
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
                placeholder="Search subject, section, teacher, student name or ID, room, or school year..."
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
                      {dept.code} — {dept.name}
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
        maxWidth="max-w-5xl"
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
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setInspectTab('grades')}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    inspectTab === 'grades'
                      ? 'border-blue-900 bg-blue-900 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  Final &amp; Period Grades
                </button>
                <button
                  type="button"
                  onClick={() => setInspectTab('attendance')}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    inspectTab === 'attendance'
                      ? 'border-blue-900 bg-blue-900 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <CalendarDays className="h-3.5 w-3.5" />
                  Attendance Log ({inspectDetail.sessions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setInspectTab('activities')}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    inspectTab === 'activities'
                      ? 'border-blue-900 bg-blue-900 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <ClipboardList className="h-3.5 w-3.5" />
                  Activities ({inspectDetail.activities.length})
                </button>
              </div>

              <Button size="sm" variant="outline" onClick={handleExportRecord}>
                <Download className="h-3.5 w-3.5" />
                Export Class Record (.xlsx)
              </Button>
            </div>

            {inspectTab !== 'activities' && (
              <div className="relative max-w-md">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <Input
                  aria-label="Filter students in record"
                  placeholder="Filter student name or ID inside record..."
                  value={studentFilter}
                  onChange={(e) => setStudentFilter(e.target.value)}
                  className="h-9 pl-8 text-xs"
                />
              </div>
            )}

            {inspectTab === 'grades' && (
              isMobile ? (
                <div className="space-y-2.5">
                  {inspectorRoster.map(
                    ({ enrollment, student, inc, allPermitsChecked, periodGrades, sem }) => (
                      <div
                        key={student.id}
                        className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">
                              #{enrollment.masterlistNo} {student.fullName}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500">
                              {student.identifier}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-mono text-sm font-bold text-slate-900">
                              {sem.finalGrade}
                            </div>
                            <StatusTag
                              tone={
                                !allPermitsChecked || inc?.incStatus === 'INCOMPLETE'
                                  ? 'warning'
                                  : sem.remarks === 'Passed'
                                    ? 'success'
                                    : 'danger'
                              }
                            >
                              {!allPermitsChecked || inc?.incStatus === 'INCOMPLETE'
                                ? 'INCOMPLETE'
                                : sem.remarks}
                            </StatusTag>
                          </div>
                        </div>
                        <div className="grid grid-cols-5 gap-1.5 text-center">
                          {GRADING_PERIODS.map((p) => (
                            <div key={p} className="rounded border border-slate-200 bg-white px-1 py-1">
                              <div className="text-[10px] text-slate-500">{p.slice(0, 3)}</div>
                              <div className="font-mono tabular-nums font-semibold text-slate-900">
                                {periodGrades[p].grade}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 whitespace-nowrap">
                      <tr>
                        <th className="px-3 py-2 font-medium">#</th>
                        <th className="px-3 py-2 font-medium">Student ID</th>
                        <th className="px-3 py-2 font-medium">Student Name</th>
                        {GRADING_PERIODS.map((p) => (
                          <th key={p} className="px-3 py-2 font-medium text-right">
                            {p}
                          </th>
                        ))}
                        <th className="px-3 py-2 font-medium text-right">Final Grade</th>
                        <th className="px-3 py-2 font-medium">Remarks</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {inspectorRoster.length === 0 ? (
                        <tr>
                          <td colSpan={11} className="px-4 py-8 text-center text-slate-500">
                            No students match your filter in this class record.
                          </td>
                        </tr>
                      ) : (
                        inspectorRoster.map(
                          ({ enrollment, student, inc, allPermitsChecked, periodGrades, sem }) => (
                            <tr key={student.id} className="hover:bg-slate-50/60">
                              <td className="px-3 py-2 font-mono tabular-nums text-slate-500">
                                {enrollment.masterlistNo}
                              </td>
                              <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">
                                {student.identifier}
                              </td>
                              <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">
                                {student.fullName}
                              </td>
                              {GRADING_PERIODS.map((p) => (
                                <td
                                  key={p}
                                  className="px-3 py-2 text-right font-mono tabular-nums text-slate-800"
                                >
                                  {periodGrades[p].grade}
                                </td>
                              ))}
                              <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-slate-900">
                                {sem.finalGrade}
                              </td>
                              <td className="px-3 py-2">
                                <StatusTag tone={sem.remarks === 'Passed' ? 'success' : 'danger'}>
                                  {sem.remarks}
                                </StatusTag>
                              </td>
                              <td className="px-3 py-2">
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
                            </tr>
                          )
                        )
                      )}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {inspectTab === 'attendance' && (
              <div className="space-y-4">
                {inspectDetail.sessions.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 px-4 py-8 text-center text-xs text-slate-500">
                    No attendance sessions were recorded for this class.
                  </div>
                ) : (
                  <>
                    <div className="overflow-x-auto rounded-lg border border-slate-200">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 whitespace-nowrap">
                          <tr>
                            <th className="px-3 py-2 font-medium">#</th>
                            <th className="px-3 py-2 font-medium">Student Name</th>
                            <th className="px-3 py-2 font-medium text-right">Present</th>
                            <th className="px-3 py-2 font-medium text-right">Late</th>
                            <th className="px-3 py-2 font-medium text-right">Absent</th>
                            <th className="px-3 py-2 font-medium text-right">Excused</th>
                            <th className="px-3 py-2 font-medium text-right">Rate</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {inspectorRoster.map(({ enrollment, student, att }) => (
                            <tr key={student.id}>
                              <td className="px-3 py-2 font-mono tabular-nums text-slate-500">
                                {enrollment.masterlistNo}
                              </td>
                              <td className="px-3 py-2 font-medium text-slate-900">
                                {student.fullName}
                                <span className="ml-1.5 font-mono text-[11px] text-slate-500">
                                  ({student.identifier})
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">
                                {att.present}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700">
                                {att.late}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-red-700">
                                {att.absent}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-blue-700">
                                {att.excused}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                                {att.ratePercent}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                        <Users className="h-3.5 w-3.5 text-slate-500" />
                        Recorded Class Sessions ({inspectDetail.sessions.length})
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {inspectDetail.sessions.map((ses) => (
                          <div
                            key={ses.id}
                            className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900">{ses.topic}</span>
                              <StatusTag tone="neutral">{ses.period}</StatusTag>
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                              {ses.date}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {inspectTab === 'activities' && (
              <div className="space-y-4">
                {inspectDetail.activities.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 px-4 py-8 text-center text-xs text-slate-500">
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
                                ? 'border-blue-900 bg-blue-50/60'
                                : 'border-slate-200 bg-white hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900">{act.title}</span>
                              <StatusTag tone="neutral">{act.type}</StatusTag>
                            </div>
                            <div className="mt-1 text-[11px] text-slate-500 font-mono">
                              {act.period} · {act.date} · Max {act.maxScore}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="lg:col-span-7 overflow-x-auto rounded-lg border border-slate-200">
                      {selectedActivity && (
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                            <tr>
                              <th className="px-3 py-2 font-medium">#</th>
                              <th className="px-3 py-2 font-medium">Student Name</th>
                              <th className="px-3 py-2 font-medium text-right">
                                Score (/{selectedActivity.maxScore})
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {inspectorRoster.map(({ enrollment, student }) => {
                              const sc = inspectDetail.activityScores.find(
                                (s) =>
                                  s.activityId === selectedActivity.id &&
                                  s.studentId === student.id
                              )?.score;
                              return (
                                <tr key={student.id}>
                                  <td className="px-3 py-2 font-mono tabular-nums text-slate-500">
                                    {enrollment.masterlistNo}
                                  </td>
                                  <td className="px-3 py-2 font-medium text-slate-900">
                                    {student.fullName}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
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
          </div>
        )}
      </Dialog>
    </div>
  );
}
