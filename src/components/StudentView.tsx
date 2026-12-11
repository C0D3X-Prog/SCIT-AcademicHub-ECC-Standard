import React, { useEffect, useState } from 'react';
import { AlertTriangle, BookOpen, CalendarCheck, CheckCircle2, Lock } from 'lucide-react';
import { api, ClassDetailResponse, EnrichedClass, isAbortError } from '../lib/api';
import {
  areAllPeriodPermitsChecked,
  buildClassChecklistBucketIndex,
  createEmptyPeriodPermits,
  isEnrollmentDropped,
} from '../lib/checklist';
import { useIsMobile } from '../lib/useMediaQuery';
import {
  computeAttendanceSummaryForStudent,
  computePeriodGrade,
  computeSemestralGrade,
  resolveDepartmentWeights,
} from '../lib/grading';
import {
  formatStudentSubjectOption,
  resolveSelectedStudentClassId,
} from '../lib/studentSubjects';
import {
  ComputedPeriodGrade,
  GRADING_PERIODS,
  GradingPeriod,
  UserAccount,
} from '../types/academic';
import { Label, Select, StatusTag, Surface } from './ui/primitives';

export function StudentView({
  user,
  activeSection,
}: {
  user: UserAccount;
  activeSection: 'grades' | 'attendance';
}) {
  const isMobile = useIsMobile();
  const [classes, setClasses] = useState<EnrichedClass[]>([]);
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [detail, setDetail] = useState<ClassDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    api
      .getClasses({ signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setClasses(res.classes);
        setSelectedClassId((prev) => resolveSelectedStudentClassId(res.classes, prev));
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        setError(err instanceof Error ? err.message : 'Failed to load classes');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (!selectedClassId) {
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    api
      .getClassDetail(selectedClassId, { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setDetail(res);
        setError(null);
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        setError(err instanceof Error ? err.message : 'Failed to load class record');
      });

    return () => {
      controller.abort();
    };
  }, [selectedClassId]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 animate-pulse" />
        <div className="h-64 rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-red-200 border-l-4 border-l-red-600 bg-red-50 p-6 text-sm font-medium text-red-900 dark:border-red-800 dark:border-l-red-500 dark:bg-red-950/75 dark:text-red-100 shadow-sm"
      >
        {error}
      </div>
    );
  }

  if (classes.length === 0) {
    return (
      <Surface className="p-10 text-center">
        <BookOpen className="mx-auto h-8 w-8 text-slate-400 dark:text-slate-500" />
        <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
          No enrolled subjects
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Once an instructor adds you to a class roster, your released grades and attendance will appear here.
        </p>
      </Surface>
    );
  }

  const cls = detail?.classAssignment;
  const myPermits = detail?.myPermits ?? createEmptyPeriodPermits(false);
  const releasedPeriods = cls
    ? GRADING_PERIODS.filter((p) => cls.releases[p])
    : [];
  const visiblePeriods = releasedPeriods.filter((p) => myPermits[p]);
  const permitBlockedPeriods = releasedPeriods.filter((p) => !myPermits[p]);
  const allFiveReleased = cls
    ? GRADING_PERIODS.every((p) => cls.releases[p])
    : false;
  const allFivePermitted = areAllPeriodPermitsChecked(myPermits);

  const checklistBucketIndex = buildClassChecklistBucketIndex(
    detail?.checklists ?? [],
    detail?.checklistEntries ?? []
  );
  const deptWeights = resolveDepartmentWeights(detail?.department ?? null);
  const computedByPeriod: Partial<Record<GradingPeriod, ComputedPeriodGrade>> = {};
  if (detail && cls) {
    for (const period of visiblePeriods) {
      const gradeRow = detail.grades.find(
        (g) => g.studentId === user.id && g.period === period
      );
      const bucket = checklistBucketIndex.getBucket(period, user.id);
      if (gradeRow || bucket.maxPoints > 0) {
        computedByPeriod[period] = computePeriodGrade(
          gradeRow ?? {
            qaScore: 0,
            profScore: 0,
            attScore: 0,
            attitudeScore: 0,
            examScore: 0,
            adjustment: 0,
          },
          cls.periodMaxScores[period],
          cls.componentWeights,
          detail.passingGrade,
          false,
          bucket
        );
      }
    }
  }

  const selectedEnrichedClass = classes.find((c) => c.id === selectedClassId);
  const myEnrollment = detail?.enrollments.find((e) => e.studentId === user.id);
  const myInc = detail?.incRecords.find((r) => r.studentId === user.id);
  const isDroppedInSelectedClass = Boolean(
    (myEnrollment && isEnrollmentDropped(myEnrollment, myInc)) ||
      selectedEnrichedClass?.myEnrollmentStatus === 'dropped'
  );
  const myDropReason =
    myEnrollment?.dropReason || selectedEnrichedClass?.myDropReason || '';
  const myDroppedAt =
    myEnrollment?.droppedAt || selectedEnrichedClass?.myDroppedAt || '';

  const semestral =
    detail && cls && allFiveReleased && allFivePermitted
      ? computeSemestralGrade(
          computedByPeriod as Record<GradingPeriod, ComputedPeriodGrade>,
          myInc?.finalAdjustment ?? 0,
          cls.periodWeights,
          detail.passingGrade,
          myInc?.incStatus ?? 'INCOMPLETE'
        )
      : null;

  const attSummary = detail
    ? computeAttendanceSummaryForStudent(
        detail.sessions,
        detail.attendanceRecords,
        user.id
      )
    : null;

  const selectedClassIndex = classes.findIndex((c) => c.id === selectedClassId);
  const subjectSelectorLabel =
    selectedClassIndex >= 0
      ? `Enrolled Subject (${selectedClassIndex + 1} of ${classes.length})`
      : `Enrolled Subjects (${classes.length})`;

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Student Academic Record
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 truncate">
            {user.fullName} - ID {user.identifier}
          </p>
        </div>

        <div className="w-full sm:w-[460px] lg:w-[500px] max-w-full shrink-0">
          <Label htmlFor="student-subject-select" className="mb-1">
            {subjectSelectorLabel}
          </Label>
          <Select
            id="student-subject-select"
            aria-label="Select enrolled subject"
            value={selectedClassId}
            onChange={(e) => setSelectedClassId(e.target.value)}
            className="text-xs sm:text-sm"
          >
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {formatStudentSubjectOption(c)}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {detail && cls && (
        <>
          <Surface className="p-4 sm:p-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Subject & Section</div>
                <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {detail.subject?.code} - {detail.subject?.title}
                </div>
                <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                  {detail.section?.name} - {detail.department?.name}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Instructor & Schedule</div>
                <div className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
                  {detail.teacher?.fullName}
                </div>
                <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                  {detail.room?.name} - {cls.scheduleSlot}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Released Periods</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {releasedPeriods.length} / 5
                </div>
                <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                  {permitBlockedPeriods.length > 0
                    ? `${visiblePeriods.length} viewable - ${permitBlockedPeriods.length} permit required`
                    : 'Controlled by instructor'}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Semestral Standing</div>
                {isDroppedInSelectedClass ? (
                  <div className="mt-1 flex items-center gap-2">
                    <StatusTag tone="danger">Dropped</StatusTag>
                    <span className="text-xs text-slate-600 dark:text-slate-300">
                      {myDroppedAt ? new Date(myDroppedAt).toLocaleDateString() : 'Class dropped'}
                    </span>
                  </div>
                ) : semestral ? (
                  <div className="mt-1 flex items-center gap-2">
                    <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {semestral.finalGrade}
                    </span>
                    <StatusTag
                      tone={semestral.remarks === 'Passed' ? 'success' : 'danger'}
                    >
                      {semestral.remarks}
                    </StatusTag>
                  </div>
                ) : (
                  <div className="mt-1 flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {allFiveReleased && !allFivePermitted
                        ? 'Permit clearance required to view semestral grade'
                        : 'Available once Final is released & permits are cleared'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </Surface>

          {isDroppedInSelectedClass && (
            <div
              role="status"
              data-testid="student-dropped-banner"
              className="flex items-start gap-2.5 rounded-xl border border-red-200 border-l-4 border-l-red-600 bg-red-50 px-4 py-3 text-xs text-red-950 dark:border-red-800 dark:border-l-red-500 dark:bg-red-950/70 dark:text-red-100"
            >
              <AlertTriangle className="h-4 w-4 text-red-700 dark:text-red-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">Enrollment Status: Dropped.</span>{' '}
                You have been officially dropped from {detail.subject?.code} ({detail.section?.name}) and are no longer counted in active roll calls.
                {myDropReason && (
                  <span className="block mt-1 text-red-900 dark:text-red-200">
                    Reason: {myDropReason}
                  </span>
                )}
              </div>
            </div>
          )}

          {activeSection === 'grades' ? (
            <div className="space-y-4">
              {permitBlockedPeriods.length > 0 && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-xl border border-amber-200 border-l-4 border-l-amber-500 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-800 dark:border-l-amber-400 dark:bg-amber-950/70 dark:text-amber-100"
                >
                  <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold">Exam Permit Clearance Required:</span>{' '}
                    Grades for <span className="font-semibold">{permitBlockedPeriods.join(', ')}</span>{' '}
                    have been released, but remain hidden because your exam permit is unchecked in the class Checklist.
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {GRADING_PERIODS.map((period) => {
                  const isReleased = cls.releases[period];
                  const isPermitted = myPermits[period];
                  const comp = computedByPeriod[period];

                  if (!isReleased) {
                    return (
                      <Surface
                        key={period}
                        className="p-4 sm:p-5 bg-slate-50/70 border-dashed border-slate-300 dark:bg-slate-900/50 dark:border-slate-700"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                            {period}
                          </h3>
                          <StatusTag tone="neutral">
                            <Lock className="h-3 w-3 mr-1" />
                            Unreleased
                          </StatusTag>
                        </div>
                        <p className="mt-3 sm:mt-4 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                          Grades for {period} have not been released by your instructor yet. Scores remain masked until published.
                        </p>
                      </Surface>
                    );
                  }

                  if (!isPermitted) {
                    return (
                      <Surface
                        key={period}
                        data-testid={`permit-locked-${period}`}
                        className="p-4 sm:p-5 bg-amber-50/50 border-amber-200 border-dashed dark:bg-amber-950/40 dark:border-amber-800"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {period}
                            </h3>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              Weight: {cls.periodWeights[period]}%
                            </div>
                          </div>
                          <StatusTag tone="warning">
                            <Lock className="h-3 w-3 mr-1" />
                            Permit Required
                          </StatusTag>
                        </div>
                        <p className="mt-3 sm:mt-4 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                          {period} grades have been released, but viewing is restricted because your {period} exam permit is unchecked in Checklist Permits.
                        </p>
                      </Surface>
                    );
                  }

                  return (
                    <Surface key={period} className="p-4 sm:p-5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {period}
                          </h3>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            Weight: {cls.periodWeights[period]}%
                          </div>
                        </div>
                        <StatusTag
                          tone={comp?.remarks === 'Passed' ? 'success' : 'danger'}
                        >
                          <CheckCircle2 className="h-3 w-3 mr-1" />
                          {comp?.remarks ?? 'Released'}
                        </StatusTag>
                      </div>

                      {comp ? (
                        <>
                          <div className="mt-4 flex items-baseline justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              Period Grade
                            </span>
                            <div className="flex items-baseline gap-2">
                              <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                                {comp.grade}
                              </span>
                              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                ({comp.exactFinal.toFixed(2)})
                              </span>
                            </div>
                          </div>

                          <dl className="mt-3 space-y-2 text-xs">
                            <div className="flex justify-between gap-2">
                              <dt className="text-slate-600 dark:text-slate-300">
                                {deptWeights.componentLabels.qa} ({cls.componentWeights.qa}%)
                              </dt>
                              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                                {comp.qaRaw}/{comp.qaMax} - {comp.qaWeighted.toFixed(2)}
                              </dd>
                            </div>
                            <div className="flex justify-between gap-2">
                              <dt className="text-slate-600 dark:text-slate-300">
                                Attendance & Attitude ({cls.componentWeights.attendance}%)
                              </dt>
                              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                                {comp.attRaw}/{comp.attMax} - {comp.attWeighted.toFixed(2)}
                              </dd>
                            </div>
                            <div className="flex justify-between gap-2">
                              <dt className="text-slate-600 dark:text-slate-300">
                                Examination ({cls.componentWeights.exam}%)
                              </dt>
                              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                                {comp.examRaw}/{comp.examMax} - {comp.examWeighted.toFixed(2)}
                              </dd>
                            </div>
                          </dl>
                        </>
                      ) : (
                        <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                          No score entries recorded for this period.
                        </p>
                      )}
                    </Surface>
                  );
                })}
              </div>

              {detail.activities.length > 0 && (
                <Surface className="overflow-hidden">
                  <div className="border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 py-3.5">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Released Activity Scores
                    </h3>
                  </div>
                  {isMobile ? (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {detail.activities.map((act) => {
                        const sc =
                          detail.activityScores.find(
                            (s) => s.activityId === act.id && s.studentId === user.id
                          )?.score ?? 0;
                        return (
                          <div key={act.id} className="p-4 flex items-start justify-between gap-3 text-xs">
                            <div className="min-w-0 space-y-1">
                              <div className="font-medium text-slate-900 dark:text-slate-100 break-words">
                                {act.title}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="font-mono tabular-nums">{act.date}</span>
                                <span>-</span>
                                <span>{act.period}</span>
                                <StatusTag tone="neutral">{act.type}</StatusTag>
                              </div>
                            </div>
                            <div className="shrink-0 font-mono tabular-nums font-semibold text-sm text-slate-900 dark:text-slate-100">
                              {sc} / {act.maxScore}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">Date</th>
                            <th className="px-4 py-2.5 font-medium">Period</th>
                            <th className="px-4 py-2.5 font-medium">Type</th>
                            <th className="px-4 py-2.5 font-medium">Activity</th>
                            <th className="px-4 py-2.5 font-medium text-right">Score</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {detail.activities.map((act) => {
                            const sc =
                              detail.activityScores.find(
                                (s) => s.activityId === act.id && s.studentId === user.id
                              )?.score ?? 0;
                            return (
                              <tr key={act.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                                <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                  {act.date}
                                </td>
                                <td className="px-4 py-2.5 text-slate-800 dark:text-slate-200">{act.period}</td>
                                <td className="px-4 py-2.5">
                                  <StatusTag tone="neutral">{act.type}</StatusTag>
                                </td>
                                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                                  {act.title}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                                  {sc} / {act.maxScore}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Surface>
              )}
            </div>
          ) : (
            <Surface className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 py-3.5 sm:py-4">
                <div className="flex items-center gap-2">
                  <CalendarCheck className="h-4 w-4 text-blue-900 dark:text-sky-400 shrink-0" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Attendance Record
                  </h2>
                </div>
                {attSummary && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                    <span className="font-mono tabular-nums">
                      Rate: <strong className="text-slate-900 dark:text-slate-100">{attSummary.ratePercent}%</strong>
                    </span>
                    <span className="font-mono tabular-nums">
                      Present: {attSummary.present} - Late: {attSummary.late} - Excused: {attSummary.excused} - Absent: {attSummary.absent}
                    </span>
                  </div>
                )}
              </div>

              {detail.sessions.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  No attendance sessions logged for this class yet.
                </div>
              ) : isMobile ? (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {detail.sessions.map((ses) => {
                    const rec = detail.attendanceRecords.find(
                      (r) => r.sessionId === ses.id && r.studentId === user.id
                    );
                    const status = rec?.status ?? (ses.status === 'open' ? 'Pending' : 'Present');
                    const tone =
                      status === 'Pending'
                        ? 'neutral'
                        : status === 'Present' || status === 'Excused'
                          ? 'success'
                          : status === 'Late'
                            ? 'warning'
                            : 'danger';
                    return (
                      <div key={ses.id} className="p-4 flex items-start justify-between gap-3 text-xs">
                        <div className="min-w-0 space-y-1">
                          <div className="font-medium text-slate-900 dark:text-slate-100 break-words">
                            {ses.topic}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="font-mono tabular-nums">{ses.date}</span>
                            <span>-</span>
                            <span>{ses.period}</span>
                            {ses.status === 'open' && (
                              <>
                                <span>-</span>
                                <span className="text-emerald-700 dark:text-emerald-400 font-medium">In progress</span>
                              </>
                            )}
                          </div>
                        </div>
                        <StatusTag tone={tone}>{status}</StatusTag>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Date</th>
                        <th className="px-4 py-2.5 font-medium">Period</th>
                        <th className="px-4 py-2.5 font-medium">Session Topic</th>
                        <th className="px-4 py-2.5 font-medium text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {detail.sessions.map((ses) => {
                        const rec = detail.attendanceRecords.find(
                          (r) => r.sessionId === ses.id && r.studentId === user.id
                        );
                        const status = rec?.status ?? (ses.status === 'open' ? 'Pending' : 'Present');
                        const tone =
                          status === 'Pending'
                            ? 'neutral'
                            : status === 'Present' || status === 'Excused'
                              ? 'success'
                              : status === 'Late'
                                ? 'warning'
                                : 'danger';
                        return (
                          <tr key={ses.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                            <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {ses.date}
                            </td>
                            <td className="px-4 py-2.5 text-slate-800 dark:text-slate-200">{ses.period}</td>
                            <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                              {ses.topic}
                              {ses.status === 'open' && (
                                <span className="ml-2 text-[11px] font-normal text-emerald-700 dark:text-emerald-400">
                                  (Live session)
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <StatusTag tone={tone}>{status}</StatusTag>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Surface>
          )}
        </>
      )}
    </div>
  );
}
