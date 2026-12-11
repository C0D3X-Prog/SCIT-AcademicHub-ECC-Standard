import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarX2,
  CheckCircle2,
  TrendingDown,
  Users,
} from 'lucide-react';
import {
  analyzeClass,
  DEFAULT_ANALYTICS_THRESHOLDS,
  getClassFlaggedCounts,
  isStudentFlagged,
  StudentRiskRecord,
  WorkspaceAnalyticsPayload,
} from '../lib/analytics';
import { ClassDetailResponse } from '../lib/api';
import { useIsMobile } from '../lib/useMediaQuery';
import { GradeDistributionBars, MetricBar, PeriodPerformanceChart } from './AnalyticsVisuals';
import { Button, Select, StatusTag, Surface } from './ui/primitives';

type RiskFilter = 'flagged' | 'absences' | 'low_grades' | 'all';

export function TeacherAnalyticsSection({
  detail,
  workspaceAnalytics,
  onJumpToAttendance,
  onJumpToGradebook,
  onJumpToInc,
  onSelectClass,
}: {
  detail: ClassDetailResponse;
  workspaceAnalytics: WorkspaceAnalyticsPayload | null;
  onJumpToAttendance: (student: StudentRiskRecord) => void;
  onJumpToGradebook: (student: StudentRiskRecord) => void;
  onJumpToInc: (student: StudentRiskRecord) => void;
  onSelectClass: (classId: string) => void;
}) {
  const isMobile = useIsMobile();
  const [riskFilter, setRiskFilter] = useState<RiskFilter>('flagged');
  const [absenceThreshold, setAbsenceThreshold] = useState<number>(
    DEFAULT_ANALYTICS_THRESHOLDS.warningAbsences
  );

  const classAnalytics = useMemo(
    () =>
      analyzeClass({
        classAssignment: detail.classAssignment,
        department: detail.department,
        subject: detail.subject,
        section: detail.section,
        room: detail.room,
        teacher: detail.teacher,
        enrollments: detail.enrollments,
        students: detail.students,
        grades: detail.grades,
        incRecords: detail.incRecords,
        sessions: detail.sessions,
        attendanceRecords: detail.attendanceRecords,
        checklists: detail.checklists,
        checklistEntries: detail.checklistEntries,
        passingGrade: detail.passingGrade,
        thresholds:
          absenceThreshold === DEFAULT_ANALYTICS_THRESHOLDS.warningAbsences
            ? DEFAULT_ANALYTICS_THRESHOLDS
            : {
                ...DEFAULT_ANALYTICS_THRESHOLDS,
                warningAbsences: absenceThreshold,
                criticalAbsences: absenceThreshold + 1,
              },
      }),
    [detail, absenceThreshold]
  );

  const classCounts = useMemo(
    () => getClassFlaggedCounts(classAnalytics),
    [classAnalytics]
  );

  const filteredStudents: StudentRiskRecord[] = useMemo(() => {
    const list = classAnalytics.students;
    if (riskFilter === 'absences') {
      return list.filter((s) => s.hasExcessiveAbsences);
    }
    if (riskFilter === 'low_grades') {
      return list.filter((s) => s.hasLowPerformance);
    }
    if (riskFilter === 'flagged') {
      return list.filter(isStudentFlagged);
    }
    return list;
  }, [classAnalytics.students, riskFilter]);

  const otherClasses = (workspaceAnalytics?.classes ?? []).filter(
    (c) => c.classId !== detail.classAssignment.id
  );

  const riskTagForStudent = (stu: StudentRiskRecord) => {
    if (stu.riskLevel === 'critical') {
      return <StatusTag tone="danger">Critical Risk</StatusTag>;
    }
    if (stu.riskLevel === 'warning') {
      return <StatusTag tone="warning">At Risk</StatusTag>;
    }
    if (stu.riskLevel === 'info') {
      return <StatusTag tone="info">Checklist Pending</StatusTag>;
    }
    return <StatusTag tone="success">On Track</StatusTag>;
  };

  return (
    <div className="space-y-5 sm:space-y-6" data-testid="teacher-analytics-dashboard">
      {/* 1. 4-Card KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Surface className="p-4 sm:p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Class Mean Standing</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {classAnalytics.averageStanding !== null
              ? classAnalytics.averageStanding.toFixed(2)
              : '-'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {classAnalytics.evaluatedPeriods.length > 0
              ? `Across ${classAnalytics.evaluatedPeriods.join(', ')}`
              : 'No graded periods yet'}
          </div>
        </Surface>

        <Surface className="p-4 sm:p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Passing Rate</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {classAnalytics.passRate !== null
              ? `${classAnalytics.passRate.toFixed(1)}%`
              : '-'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {classAnalytics.passingCount} passed - {classAnalytics.failingCount} failing
            {classAnalytics.incompleteCount > 0 ? ` - ${classAnalytics.incompleteCount} INC` : ''}
          </div>
        </Surface>

        <Surface className="p-4 sm:p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Class Attendance Rate</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {classAnalytics.averageAttendanceRate !== null
              ? `${classAnalytics.averageAttendanceRate.toFixed(1)}%`
              : '-'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {classAnalytics.sessionCount} sessions - {classAnalytics.totalAbsences} total absences
          </div>
        </Surface>

        <Surface className="p-4 sm:p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Students Needing Attention</div>
          <div
            className={`mt-2 text-2xl font-bold font-mono tabular-nums ${
              classCounts.flaggedCount > 0
                ? 'text-red-700 dark:text-red-300'
                : 'text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {classCounts.flaggedCount} / {classAnalytics.enrolledCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {classCounts.excessiveAbsenceCount} excessive absences -{' '}
            {classCounts.lowGradeCount} low/borderline grades
            {classCounts.pendingChecklistCount > 0
              ? ` - ${classCounts.pendingChecklistCount} pending checklists`
              : ''}
          </div>
        </Surface>
      </div>

      {/* 2. Early Warning & Intervention Table */}
      <Surface className="overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 py-3.5 sm:py-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Student Attendance & Performance Risk Watchlist
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Identifies students with frequent absences, pending checklist requirements, or standing below the passing mark ({detail.passingGrade}).
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 sm:gap-3 w-full lg:w-auto">
            <div className="flex items-center justify-between sm:justify-start gap-2">
              <label
                htmlFor="absence-threshold-select"
                className="text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap"
              >
                Absence Alert:
              </label>
              <Select
                id="absence-threshold-select"
                value={absenceThreshold}
                onChange={(e) => setAbsenceThreshold(Number(e.target.value))}
                className="h-9 w-48 sm:w-44 text-xs"
              >
                <option value={2}>2+ absences (Default)</option>
                <option value={3}>3+ absences</option>
                <option value={4}>4+ absences</option>
              </Select>
            </div>

            <div className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-full sm:w-auto">
              {(
                [
                  ['flagged', `All Flagged (${classCounts.flaggedCount})`],
                  ['absences', `Absences (${classCounts.excessiveAbsenceCount})`],
                  ['low_grades', `Low Grades (${classCounts.lowGradeCount})`],
                  ['all', `Full Roster (${classAnalytics.enrolledCount})`],
                ] as Array<[RiskFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setRiskFilter(key)}
                  className={`min-h-[36px] sm:min-h-0 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors text-center truncate cursor-pointer ${
                    riskFilter === key
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {classAnalytics.enrolledCount === 0 ? (
          <div className="px-4 sm:px-6 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            No students enrolled in this class yet. Enroll students in the Roster tab to view analytics.
          </div>
        ) : filteredStudents.length === 0 ? (
          <div className="px-4 sm:px-6 py-10 text-center">
            <CheckCircle2 className="h-6 w-6 text-emerald-600 dark:text-emerald-400 mx-auto mb-2" />
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              No students flagged in this category
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              All enrolled students currently meet the attendance threshold and passing standing ({detail.passingGrade}).
            </p>
          </div>
        ) : isMobile ? (
          <div className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="teacher-risk-cards">
            {filteredStudents.map((stu) => {
              const flagged = isStudentFlagged(stu);
              const cardHighlight =
                stu.riskLevel === 'critical'
                  ? 'border-l-4 border-l-red-500 bg-red-50/35 dark:bg-red-950/35'
                  : stu.riskLevel === 'warning'
                    ? 'border-l-4 border-l-amber-400 bg-amber-50/30 dark:bg-amber-950/30'
                    : stu.riskLevel === 'info'
                      ? 'border-l-4 border-l-sky-400 bg-sky-50/25 dark:bg-sky-950/30'
                      : '';
              const showChecklistBtn =
                stu.hasPendingChecklists ||
                stu.hasIncRisk ||
                stu.incStatus === 'DROPPED' ||
                stu.incStatus === 'FAILED';
              const showGradebookBtn =
                stu.hasLowPerformance ||
                stu.belowPassingPeriods.length > 0 ||
                stu.incStatus === 'FAILED' ||
                (!stu.hasExcessiveAbsences && !showChecklistBtn);
              return (
                <div
                  key={stu.studentId}
                  data-flagged={flagged ? 'true' : 'false'}
                  className={`p-4 space-y-3 text-xs ${cardHighlight}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                        <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500 mr-1.5">
                          #{stu.masterlistNo}
                        </span>
                        {stu.studentName}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {stu.identifier}
                      </div>
                    </div>
                    {riskTagForStudent(stu)}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-slate-200/80 bg-white/80 dark:border-slate-700 dark:bg-slate-800/70 p-2.5">
                    <div>
                      <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Running Standing
                      </div>
                      <div
                        className={`mt-0.5 font-mono tabular-nums text-sm font-bold ${
                          stu.runningStanding !== null && stu.runningStanding < detail.passingGrade
                            ? 'text-red-700 dark:text-red-300'
                            : stu.performanceRisk === 'warning'
                              ? 'text-amber-700 dark:text-amber-300'
                              : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {stu.runningStanding !== null ? stu.runningStanding.toFixed(2) : '-'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Absences
                      </div>
                      <div className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {stu.totalSessions > 0 ? (
                          <span className={stu.hasExcessiveAbsences ? 'text-red-700 dark:text-red-300' : ''}>
                            {stu.absentCount} / {stu.totalSessions}
                            {stu.lateCount > 0 ? ` (${stu.lateCount}L)` : ''}
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">No sessions</span>
                        )}
                      </div>
                    </div>
                    <div className="col-span-2 flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-700">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">Attendance</span>
                      {stu.totalSessions > 0 ? (
                        <MetricBar
                          value={stu.attendanceRate}
                          tone={
                            stu.attendanceRisk === 'critical'
                              ? 'danger'
                              : stu.attendanceRisk === 'warning'
                                ? 'warning'
                                : 'success'
                          }
                        />
                      ) : (
                        <span className="font-mono text-slate-400 dark:text-slate-500">-</span>
                      )}
                    </div>
                  </div>

                  <div className="text-slate-700 dark:text-slate-300 space-y-0.5">
                    {stu.reasons.length > 0 ? (
                      <>
                        <div>{stu.reasons.join(' - ')}</div>
                        {stu.weakestComponent && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Weakest area:{' '}
                            <span className="font-medium text-slate-700 dark:text-slate-200">
                              {stu.weakestComponent}
                            </span>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="text-slate-400 dark:text-slate-500">Meeting expectations</div>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2 pt-0.5">
                    {stu.hasExcessiveAbsences && (
                      <button
                        type="button"
                        onClick={() => onJumpToAttendance(stu)}
                        aria-label={`Inspect attendance for ${stu.studentName}`}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-800 hover:bg-red-50 cursor-pointer dark:border-red-800 dark:bg-slate-900 dark:text-red-300 dark:hover:bg-red-950/60"
                      >
                        Attendance
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}
                    {showChecklistBtn && (
                      <button
                        type="button"
                        onClick={() => onJumpToInc(stu)}
                        aria-label={`Inspect Checklist for ${stu.studentName}`}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-50 cursor-pointer dark:border-amber-800 dark:bg-slate-900 dark:text-amber-300 dark:hover:bg-amber-950/60"
                      >
                        {stu.hasPendingChecklists &&
                        !stu.hasIncRisk &&
                        stu.incStatus !== 'DROPPED' &&
                        stu.incStatus !== 'FAILED'
                          ? 'Checklist'
                          : 'Permits & Status'}
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}
                    {showGradebookBtn && (
                      <button
                        type="button"
                        onClick={() => onJumpToGradebook(stu)}
                        aria-label={`Inspect gradebook for ${stu.studentName}`}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-medium text-blue-900 hover:bg-blue-50 cursor-pointer dark:border-blue-800 dark:bg-slate-900 dark:text-sky-300 dark:hover:bg-blue-950/60"
                      >
                        {stu.hasLowPerformance
                          ? `Gradebook (${stu.lowestPeriod ?? stu.latestPeriod ?? 'Prelim'})`
                          : 'Gradebook'}
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs" data-testid="teacher-risk-table">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700 whitespace-nowrap">
                <tr>
                  <th className="px-4 py-2.5 font-medium">#</th>
                  <th className="px-4 py-2.5 font-medium">Student</th>
                  <th className="px-4 py-2.5 font-medium">Risk Status</th>
                  <th className="px-4 py-2.5 font-medium text-right">Absences</th>
                  <th className="px-4 py-2.5 font-medium text-right">Attendance</th>
                  <th className="px-4 py-2.5 font-medium text-right">Running Standing</th>
                  <th className="px-4 py-2.5 font-medium">Weakest Area</th>
                  <th className="px-4 py-2.5 font-medium">Alert Details</th>
                  <th className="px-4 py-2.5 font-medium text-right">Quick Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredStudents.map((stu) => {
                  const flagged = isStudentFlagged(stu);
                  const rowHighlight =
                    stu.riskLevel === 'critical'
                      ? 'border-l-4 border-l-red-500 bg-red-50/40 hover:bg-red-50/70 dark:bg-red-950/35 dark:hover:bg-red-950/50'
                      : stu.riskLevel === 'warning'
                        ? 'border-l-4 border-l-amber-400 bg-amber-50/35 hover:bg-amber-50/65 dark:bg-amber-950/30 dark:hover:bg-amber-950/45'
                        : stu.riskLevel === 'info'
                          ? 'border-l-4 border-l-sky-400 bg-sky-50/30 hover:bg-sky-50/60 dark:bg-sky-950/30 dark:hover:bg-sky-950/45'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/60';
                  const showChecklistBtn =
                    stu.hasPendingChecklists ||
                    stu.hasIncRisk ||
                    stu.incStatus === 'DROPPED' ||
                    stu.incStatus === 'FAILED';
                  const showGradebookBtn =
                    stu.hasLowPerformance ||
                    stu.belowPassingPeriods.length > 0 ||
                    stu.incStatus === 'FAILED' ||
                    (!stu.hasExcessiveAbsences && !showChecklistBtn);
                  return (
                  <tr
                    key={stu.studentId}
                    data-flagged={flagged ? 'true' : 'false'}
                    className={rowHighlight}
                  >
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {stu.masterlistNo}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{stu.studentName}</div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">{stu.identifier}</div>
                    </td>
                    <td className="px-4 py-2.5">{riskTagForStudent(stu)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {stu.totalSessions > 0 ? (
                        <span
                          className={
                            stu.hasExcessiveAbsences
                              ? 'font-bold text-red-700 dark:text-red-300'
                              : 'text-slate-700 dark:text-slate-300'
                          }
                        >
                          {stu.absentCount} / {stu.totalSessions}
                          {stu.lateCount > 0 ? ` (${stu.lateCount}L)` : ''}
                        </span>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500">No sessions</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {stu.totalSessions > 0 ? (
                        <MetricBar
                          value={stu.attendanceRate}
                          tone={
                            stu.attendanceRisk === 'critical'
                              ? 'danger'
                              : stu.attendanceRisk === 'warning'
                                ? 'warning'
                                : 'success'
                          }
                        />
                      ) : (
                        <span className="font-mono text-slate-400 dark:text-slate-500">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                      {stu.runningStanding !== null ? (
                        <span
                          className={
                            stu.runningStanding < detail.passingGrade
                              ? 'text-red-700 dark:text-red-300'
                              : stu.performanceRisk === 'warning'
                                ? 'text-amber-700 dark:text-amber-300'
                                : 'text-slate-900 dark:text-slate-100'
                          }
                        >
                          {stu.runningStanding.toFixed(2)}
                        </span>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                      {stu.weakestComponent ?? '-'}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                      {stu.reasons.length > 0 ? (
                        <div className="space-y-0.5">
                          <div>{stu.reasons.join(' - ')}</div>
                          {stu.lowestPeriod &&
                            stu.lowestPeriodGrade !== null &&
                            stu.hasLowPerformance &&
                            stu.lowestPeriodGrade <
                              detail.passingGrade + DEFAULT_ANALYTICS_THRESHOLDS.borderlineMargin && (
                              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                {stu.lowestPeriodGrade < detail.passingGrade
                                  ? 'Below passing'
                                  : 'Borderline'}
                                : {stu.lowestPeriod} ({stu.lowestPeriodGrade.toFixed(2)})
                              </div>
                            )}
                        </div>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500">Meeting expectations</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2">
                      {stu.hasExcessiveAbsences && (
                        <button
                          type="button"
                          onClick={() => onJumpToAttendance(stu)}
                          title={`Go to absent session for ${stu.studentName}`}
                          aria-label={`Inspect attendance for ${stu.studentName}`}
                          className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-xs font-medium text-red-800 hover:bg-red-50 cursor-pointer dark:border-red-800 dark:bg-slate-900 dark:text-red-300 dark:hover:bg-red-950/60"
                        >
                          Attendance
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      )}
                      {showChecklistBtn && (
                        <button
                          type="button"
                          onClick={() => onJumpToInc(stu)}
                          title={
                            stu.hasPendingChecklists && !stu.hasIncRisk
                              ? `Go to pending checklist for ${stu.studentName}`
                              : `Go to Permits checklist for ${stu.studentName}`
                          }
                          aria-label={`Inspect Checklist for ${stu.studentName}`}
                          className="inline-flex items-center gap-1 rounded border border-amber-200 bg-white px-2 py-1 text-xs font-medium text-amber-800 hover:bg-amber-50 cursor-pointer dark:border-amber-800 dark:bg-slate-900 dark:text-amber-300 dark:hover:bg-amber-950/60"
                        >
                          {stu.hasPendingChecklists &&
                          !stu.hasIncRisk &&
                          stu.incStatus !== 'DROPPED' &&
                          stu.incStatus !== 'FAILED'
                            ? 'Checklist'
                            : 'Permits & Status'}
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      )}
                      {showGradebookBtn && (
                        <button
                          type="button"
                          onClick={() => onJumpToGradebook(stu)}
                          title={`Go to ${stu.lowestPeriod ?? stu.latestPeriod ?? 'Prelim'} gradebook for ${stu.studentName}`}
                          aria-label={`Inspect gradebook for ${stu.studentName}`}
                          className="inline-flex items-center gap-1 rounded border border-blue-200 bg-white px-2 py-1 text-xs font-medium text-blue-900 hover:bg-blue-50 cursor-pointer dark:border-blue-800 dark:bg-slate-900 dark:text-sky-300 dark:hover:bg-blue-950/60"
                        >
                          {stu.hasLowPerformance
                            ? `Gradebook (${stu.lowestPeriod ?? stu.latestPeriod ?? 'Prelim'})`
                            : 'Gradebook'}
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Surface>

      {/* 3. Visual Charts & Component Mastery */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch">
        <Surface className="lg:col-span-7 p-4 sm:p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Period Performance Trend
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Class average grade across evaluated grading periods vs. passing threshold ({detail.passingGrade}).
            </p>
          </div>
          <div className="mt-4">
            <PeriodPerformanceChart
              trends={classAnalytics.periodTrends}
              passingGrade={detail.passingGrade}
            />
          </div>
        </Surface>

        <Surface className="lg:col-span-5 p-4 sm:p-5 space-y-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Grade Distribution & Component Mastery
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Standing spread across {classAnalytics.enrolledCount} enrolled students.
            </p>
          </div>

          <GradeDistributionBars bands={classAnalytics.gradeBands} />

          {classAnalytics.componentAverages && (
            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2.5">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Class Component Equivalent Averages (60/40 Scale)
              </div>
              <div className="grid grid-cols-1 min-[360px]:grid-cols-3 gap-2 text-xs">
                <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-slate-800/70 dark:border-slate-700 p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Q/A & Activities</div>
                  <div className="mt-1 font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                    {classAnalytics.componentAverages.qaEquivalent.toFixed(1)}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-slate-800/70 dark:border-slate-700 p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Att & Attitude</div>
                  <div className="mt-1 font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                    {classAnalytics.componentAverages.attEquivalent.toFixed(1)}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-slate-800/70 dark:border-slate-700 p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Examination</div>
                  <div className="mt-1 font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                    {classAnalytics.componentAverages.examEquivalent.toFixed(1)}
                  </div>
                </div>
              </div>
            </div>
          )}
        </Surface>
      </div>

      {/* 4. Multi-Class Summary (if teacher handles multiple classes) */}
      {otherClasses.length > 0 && (
        <Surface className="overflow-hidden">
          <div className="border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 py-3.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Other Assigned Classes Overview
            </h3>
          </div>
          {isMobile ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {otherClasses.map((c) => (
                <div key={c.classId} className="p-4 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0 space-y-1">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {c.subjectCode} - {c.sectionName}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                      <span>{c.enrolledCount} std</span>
                      <span>Mean: {c.averageStanding !== null ? c.averageStanding.toFixed(2) : '-'}</span>
                      <span>Att: {c.averageAttendanceRate !== null ? `${c.averageAttendanceRate.toFixed(1)}%` : '-'}</span>
                    </div>
                    <div>
                      {(() => {
                        const cCounts = getClassFlaggedCounts(c);
                        return cCounts.flaggedCount > 0 ? (
                          <StatusTag tone="warning">{cCounts.flaggedCount} flagged</StatusTag>
                        ) : (
                          <StatusTag tone="success">0 flagged</StatusTag>
                        );
                      })()}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onSelectClass(c.classId)}
                  >
                    Analyze <ArrowRight className="h-3 w-3" />
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Class</th>
                    <th className="px-4 py-2.5 font-medium text-right">Students</th>
                    <th className="px-4 py-2.5 font-medium text-right">Mean Grade</th>
                    <th className="px-4 py-2.5 font-medium text-right">Attendance</th>
                    <th className="px-4 py-2.5 font-medium text-right">Flagged</th>
                    <th className="px-4 py-2.5 font-medium text-right">Switch</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {otherClasses.map((c) => (
                    <tr key={c.classId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                      <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                        {c.subjectCode} - {c.sectionName}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {c.enrolledCount}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {c.averageStanding !== null ? c.averageStanding.toFixed(2) : '-'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {c.averageAttendanceRate !== null
                          ? `${c.averageAttendanceRate.toFixed(1)}%`
                          : '-'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {(() => {
                          const cCounts = getClassFlaggedCounts(c);
                          return cCounts.flaggedCount > 0 ? (
                            <StatusTag tone="warning">{cCounts.flaggedCount} flagged</StatusTag>
                          ) : (
                            <StatusTag tone="success">0 flagged</StatusTag>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => onSelectClass(c.classId)}
                          className="inline-flex items-center gap-1 text-blue-900 dark:text-sky-300 hover:underline font-medium cursor-pointer"
                        >
                          Analyze <ArrowRight className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Surface>
      )}
    </div>
  );
}

/**
 * Compact early-warning banner shown inside Gradebook or Attendance when students are flagged.
 */
export function TeacherRiskAlertStrip({
  detail,
  onReviewAnalytics,
}: {
  detail: ClassDetailResponse;
  onReviewAnalytics: () => void;
}) {
  const summary = useMemo(
    () =>
      analyzeClass({
        classAssignment: detail.classAssignment,
        department: detail.department,
        subject: detail.subject,
        section: detail.section,
        room: detail.room,
        teacher: detail.teacher,
        enrollments: detail.enrollments,
        students: detail.students,
        grades: detail.grades,
        incRecords: detail.incRecords,
        sessions: detail.sessions,
        attendanceRecords: detail.attendanceRecords,
        checklists: detail.checklists,
        checklistEntries: detail.checklistEntries,
        passingGrade: detail.passingGrade,
      }),
    [detail]
  );

  const counts = getClassFlaggedCounts(summary);

  if (counts.flaggedCount === 0) return null;

  return (
    <div
      data-testid="teacher-risk-alert-strip"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-100"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-300 shrink-0" />
          Early Warning: {counts.flaggedCount}{' '}
          {counts.flaggedCount === 1 ? 'student needs' : 'students need'} attention
        </span>
        <span className="inline-flex items-center gap-1 font-mono tabular-nums text-amber-900 dark:text-amber-200">
          <CalendarX2 className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" />
          {counts.excessiveAbsenceCount} excessive absences
        </span>
        <span className="inline-flex items-center gap-1 font-mono tabular-nums text-amber-900 dark:text-amber-200">
          <TrendingDown className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" />
          {counts.lowGradeCount} low academic standing
        </span>
        {counts.pendingChecklistCount > 0 && (
          <span className="inline-flex items-center gap-1 font-mono tabular-nums text-amber-900 dark:text-amber-200">
            {counts.pendingChecklistCount} pending checklists
          </span>
        )}
        <span className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-600 dark:text-slate-300">
          <Users className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
          {summary.enrolledCount} enrolled
        </span>
      </div>
      <Button size="sm" variant="outline" onClick={onReviewAnalytics}>
        View Class Analytics
        <ArrowRight className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}
