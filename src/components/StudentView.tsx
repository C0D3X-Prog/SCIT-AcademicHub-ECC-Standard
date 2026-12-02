import React, { useEffect, useState } from 'react';
import { AlertTriangle, BookOpen, CalendarCheck, CheckCircle2, Lock } from 'lucide-react';
import { api, ClassDetailResponse, EnrichedClass, isAbortError } from '../lib/api';
import {
  areAllPeriodPermitsChecked,
  createEmptyPeriodPermits,
  isEnrollmentDropped,
} from '../lib/checklist';
import { useIsMobile } from '../lib/useMediaQuery';
import {
  computeAttendanceSummaryForStudent,
  computePeriodGrade,
  computeSemestralGrade,
} from '../lib/grading';
import {
  ComputedPeriodGrade,
  GRADING_PERIODS,
  GradingPeriod,
  UserAccount,
} from '../types/academic';
import { StatusTag, Surface } from './ui/primitives';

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
        if (res.classes.length > 0 && !selectedClassId) {
          setSelectedClassId(res.classes[0].id);
        }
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
        <div className="h-24 rounded-xl border border-slate-200 bg-white animate-pulse" />
        <div className="h-64 rounded-xl border border-slate-200 bg-white animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-red-200 border-l-4 border-l-red-600 bg-red-50 p-6 text-sm font-medium text-red-900 shadow-sm"
      >
        {error}
      </div>
    );
  }

  if (classes.length === 0) {
    return (
      <Surface className="p-10 text-center">
        <BookOpen className="mx-auto h-8 w-8 text-slate-400" />
        <h2 className="mt-3 text-base font-semibold text-slate-900">
          No Enrolled Subjects Yet
        </h2>
        <p className="mt-1 text-sm text-slate-600">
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

  const computedByPeriod: Partial<Record<GradingPeriod, ComputedPeriodGrade>> = {};
  if (detail && cls) {
    for (const period of visiblePeriods) {
      const gradeRow = detail.grades.find(
        (g) => g.studentId === user.id && g.period === period
      );
      if (gradeRow) {
        computedByPeriod[period] = computePeriodGrade(
          gradeRow,
          cls.periodMaxScores[period],
          cls.componentWeights,
          detail.passingGrade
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

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900">
            Student Academic Record
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-600 truncate">
            {user.fullName} · ID {user.identifier}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {classes.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedClassId(c.id)}
              className={`min-h-[38px] rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                c.id === selectedClassId
                  ? 'border-blue-900 bg-blue-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>{c.subject?.code} · {c.section?.name}</span>
              {c.myEnrollmentStatus === 'dropped' && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                    c.id === selectedClassId
                      ? 'bg-red-500/25 text-red-100 border border-red-300/40'
                      : 'bg-red-50 text-red-700 border border-red-200'
                  }`}
                >
                  Dropped
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {detail && cls && (
        <>
          <Surface className="p-4 sm:p-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
              <div>
                <div className="text-xs text-slate-500">Subject & Section</div>
                <div className="mt-1 text-sm font-semibold text-slate-900">
                  {detail.subject?.code} - {detail.subject?.title}
                </div>
                <div className="mt-0.5 text-xs text-slate-600">
                  {detail.section?.name} · {detail.department?.name}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Instructor & Schedule</div>
                <div className="mt-1 text-sm font-medium text-slate-900">
                  {detail.teacher?.fullName}
                </div>
                <div className="mt-0.5 text-xs text-slate-600">
                  {detail.room?.name} · {cls.scheduleSlot}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Released Periods</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                  {releasedPeriods.length} / 5
                </div>
                <div className="mt-0.5 text-xs text-slate-600">
                  {permitBlockedPeriods.length > 0
                    ? `${visiblePeriods.length} viewable · ${permitBlockedPeriods.length} permit required`
                    : 'Controlled by instructor'}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Semestral Standing</div>
                {isDroppedInSelectedClass ? (
                  <div className="mt-1 flex items-center gap-2">
                    <StatusTag tone="danger">Dropped</StatusTag>
                    <span className="text-xs text-slate-600">
                      {myDroppedAt ? new Date(myDroppedAt).toLocaleDateString() : 'Class dropped'}
                    </span>
                  </div>
                ) : semestral ? (
                  <div className="mt-1 flex items-center gap-2">
                    <span className="text-lg font-bold font-mono tabular-nums text-slate-900">
                      {semestral.finalGrade}
                    </span>
                    <StatusTag
                      tone={semestral.remarks === 'Passed' ? 'success' : 'danger'}
                    >
                      {semestral.remarks}
                    </StatusTag>
                  </div>
                ) : (
                  <div className="mt-1 flex items-center gap-1.5 text-xs font-medium text-slate-500">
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
              className="flex items-start gap-2.5 rounded-xl border border-red-200 border-l-4 border-l-red-600 bg-red-50 px-4 py-3 text-xs text-red-950"
            >
              <AlertTriangle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">Enrollment Status: Dropped.</span>{' '}
                You have been officially dropped from {detail.subject?.code} ({detail.section?.name}) and are no longer counted in active roll calls.
                {myDropReason && (
                  <span className="block mt-1 text-red-900">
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
                  className="flex items-start gap-2.5 rounded-xl border border-amber-200 border-l-4 border-l-amber-500 bg-amber-50 px-4 py-3 text-xs text-amber-950"
                >
                  <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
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
                        className="p-4 sm:p-5 bg-slate-50/70 border-dashed border-slate-300"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-slate-800">
                            {period}
                          </h3>
                          <StatusTag tone="neutral">
                            <Lock className="h-3 w-3 mr-1" />
                            Unreleased
                          </StatusTag>
                        </div>
                        <p className="mt-3 sm:mt-4 text-xs text-slate-500 leading-relaxed">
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
                        className="p-4 sm:p-5 bg-amber-50/50 border-amber-200 border-dashed"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-semibold text-slate-900">
                              {period}
                            </h3>
                            <div className="text-xs text-slate-500">
                              Weight: {cls.periodWeights[period]}%
                            </div>
                          </div>
                          <StatusTag tone="warning">
                            <Lock className="h-3 w-3 mr-1" />
                            Permit Required
                          </StatusTag>
                        </div>
                        <p className="mt-3 sm:mt-4 text-xs text-amber-900 leading-relaxed">
                          {period} grades have been released, but viewing is restricted because your {period} exam permit is unchecked in Checklist Permits.
                        </p>
                      </Surface>
                    );
                  }

                  return (
                    <Surface key={period} className="p-4 sm:p-5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900">
                            {period}
                          </h3>
                          <div className="text-xs text-slate-500">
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
                          <div className="mt-4 flex items-baseline justify-between border-b border-slate-100 pb-3">
                            <span className="text-xs text-slate-500">
                              Period Grade
                            </span>
                            <div className="flex items-baseline gap-2">
                              <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                                {comp.grade}
                              </span>
                              <span className="text-xs font-mono tabular-nums text-slate-500">
                                ({comp.exactFinal.toFixed(2)})
                              </span>
                            </div>
                          </div>

                          <dl className="mt-3 space-y-2 text-xs">
                            <div className="flex justify-between gap-2">
                              <dt className="text-slate-600">
                                Quiz / Assign / Prof ({cls.componentWeights.qa}%)
                              </dt>
                              <dd className="font-mono tabular-nums text-slate-900">
                                {comp.qaRaw}/{comp.qaMax} · {comp.qaWeighted.toFixed(2)}
                              </dd>
                            </div>
                            <div className="flex justify-between gap-2">
                              <dt className="text-slate-600">
                                Attendance & Attitude ({cls.componentWeights.attendance}%)
                              </dt>
                              <dd className="font-mono tabular-nums text-slate-900">
                                {comp.attRaw}/{comp.attMax} · {comp.attWeighted.toFixed(2)}
                              </dd>
                            </div>
                            <div className="flex justify-between gap-2">
                              <dt className="text-slate-600">
                                Examination ({cls.componentWeights.exam}%)
                              </dt>
                              <dd className="font-mono tabular-nums text-slate-900">
                                {comp.examRaw}/{comp.examMax} · {comp.examWeighted.toFixed(2)}
                              </dd>
                            </div>
                            {comp.adjustment !== 0 && (
                              <div className="flex justify-between gap-2 pt-1 border-t border-slate-100">
                                <dt className="text-slate-600">Adjustment</dt>
                                <dd className="font-mono tabular-nums text-blue-900">
                                  {comp.adjustment > 0 ? `+${comp.adjustment}` : comp.adjustment}
                                </dd>
                              </div>
                            )}
                          </dl>
                        </>
                      ) : (
                        <p className="mt-4 text-xs text-slate-500">
                          No score entries recorded for this period.
                        </p>
                      )}
                    </Surface>
                  );
                })}
              </div>

              {detail.activities.length > 0 && (
                <Surface className="overflow-hidden">
                  <div className="border-b border-slate-200 px-4 sm:px-5 py-3.5">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Released Activity Scores
                    </h3>
                  </div>
                  {isMobile ? (
                    <div className="divide-y divide-slate-100">
                      {detail.activities.map((act) => {
                        const sc =
                          detail.activityScores.find(
                            (s) => s.activityId === act.id && s.studentId === user.id
                          )?.score ?? 0;
                        return (
                          <div key={act.id} className="p-4 flex items-start justify-between gap-3 text-xs">
                            <div className="min-w-0 space-y-1">
                              <div className="font-medium text-slate-900 break-words">
                                {act.title}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                                <span className="font-mono tabular-nums">{act.date}</span>
                                <span>·</span>
                                <span>{act.period}</span>
                                <StatusTag tone="neutral">{act.type}</StatusTag>
                              </div>
                            </div>
                            <div className="shrink-0 font-mono tabular-nums font-semibold text-sm text-slate-900">
                              {sc} / {act.maxScore}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">Date</th>
                            <th className="px-4 py-2.5 font-medium">Period</th>
                            <th className="px-4 py-2.5 font-medium">Type</th>
                            <th className="px-4 py-2.5 font-medium">Activity</th>
                            <th className="px-4 py-2.5 font-medium text-right">Score</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {detail.activities.map((act) => {
                            const sc =
                              detail.activityScores.find(
                                (s) => s.activityId === act.id && s.studentId === user.id
                              )?.score ?? 0;
                            return (
                              <tr key={act.id} className="hover:bg-slate-50/70">
                                <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600">
                                  {act.date}
                                </td>
                                <td className="px-4 py-2.5 text-slate-800">{act.period}</td>
                                <td className="px-4 py-2.5">
                                  <StatusTag tone="neutral">{act.type}</StatusTag>
                                </td>
                                <td className="px-4 py-2.5 font-medium text-slate-900">
                                  {act.title}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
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
              <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 border-b border-slate-200 px-4 sm:px-5 py-3.5 sm:py-4">
                <div className="flex items-center gap-2">
                  <CalendarCheck className="h-4 w-4 text-blue-900 shrink-0" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Attendance Record
                  </h2>
                </div>
                {attSummary && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                    <span className="font-mono tabular-nums">
                      Rate: <strong className="text-slate-900">{attSummary.ratePercent}%</strong>
                    </span>
                    <span className="font-mono tabular-nums">
                      Present: {attSummary.present} · Late: {attSummary.late} · Excused: {attSummary.excused} · Absent: {attSummary.absent}
                    </span>
                  </div>
                )}
              </div>

              {detail.sessions.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No attendance sessions logged for this class yet.
                </div>
              ) : isMobile ? (
                <div className="divide-y divide-slate-100">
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
                          <div className="font-medium text-slate-900 break-words">
                            {ses.topic}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-slate-500">
                            <span className="font-mono tabular-nums">{ses.date}</span>
                            <span>·</span>
                            <span>{ses.period}</span>
                            {ses.status === 'open' && (
                              <>
                                <span>·</span>
                                <span className="text-emerald-700 font-medium">In progress</span>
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
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Date</th>
                        <th className="px-4 py-2.5 font-medium">Period</th>
                        <th className="px-4 py-2.5 font-medium">Session Topic</th>
                        <th className="px-4 py-2.5 font-medium text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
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
                          <tr key={ses.id} className="hover:bg-slate-50/70">
                            <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600">
                              {ses.date}
                            </td>
                            <td className="px-4 py-2.5 text-slate-800">{ses.period}</td>
                            <td className="px-4 py-2.5 font-medium text-slate-900">
                              {ses.topic}
                              {ses.status === 'open' && (
                                <span className="ml-2 text-[11px] font-normal text-emerald-700">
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
