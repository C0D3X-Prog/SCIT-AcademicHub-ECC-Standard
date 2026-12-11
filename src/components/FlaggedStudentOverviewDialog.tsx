import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarX2,
  CheckCircle2,
  ClipboardCheck,
  TrendingDown,
  XCircle,
} from 'lucide-react';
import {
  FlaggedQuickActionType,
  FlaggedStudentOverview,
} from '../lib/analytics';
import { GRADING_PERIODS, GradingPeriod } from '../types/academic';
import { Button, Dialog, StatusTag } from './ui/primitives';

export function FlaggedStudentOverviewDialog({
  overview,
  open,
  onClose,
  onNavigate,
}: {
  overview: FlaggedStudentOverview | null;
  open: boolean;
  onClose: () => void;
  onNavigate: (
    tab: FlaggedQuickActionType,
    options?: {
      targetPeriod?: GradingPeriod;
      targetSessionId?: string;
      targetChecklistId?: string;
    }
  ) => void;
}) {
  if (!overview) {
    return (
      <Dialog open={false} onClose={onClose} title="Flagged Student Overview">
        <div />
      </Dialog>
    );
  }

  const {
    student,
    passingGrade,
    periodBreakdown,
    flaggedSessions,
    permits,
    missingPermitPeriods,
    checklistSummary,
    shortcuts,
  } = overview;

  const isCritical = student.riskLevel === 'critical';
  const isWarning = student.riskLevel === 'warning';
  const isInfo = student.riskLevel === 'info';
  const riskTone = isCritical
    ? 'danger'
    : isWarning
      ? 'warning'
      : isInfo
        ? 'info'
        : 'success';
  const riskLabel = isCritical
    ? 'Critical Risk'
    : isWarning
      ? 'At Risk'
      : isInfo
        ? 'Checklist Pending'
        : 'On Track';

  const checkedPermitsCount = GRADING_PERIODS.filter((p) => permits[p]).length;
  const defaultChecklistJumpId =
    checklistSummary.pendingItems.length > 0 && missingPermitPeriods.length === 0
      ? checklistSummary.pendingItems[0].checklistId
      : 'permits';

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Flagged Overview - ${student.studentName}`}
      description={`Masterlist #${student.masterlistNo} - Student ID: ${student.identifier}`}
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4" data-testid="flagged-overview-dialog">
        {/* Top risk status + key metrics */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusTag tone={riskTone}>
              <AlertTriangle className="h-3 w-3 mr-1" />
              {riskLabel}
            </StatusTag>
            {student.weakestComponent &&
              (student.hasLowPerformance ||
                student.belowPassingPeriods.length > 0 ||
                student.borderlinePeriods.length > 0) && (
                <StatusTag tone="neutral">
                  Weakest: {student.weakestComponent}
                </StatusTag>
              )}
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Passing Grade ≥ {passingGrade}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/70 p-2.5">
            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Standing
            </div>
            <div
              className={`mt-0.5 font-mono tabular-nums text-base font-bold ${
                student.runningStanding !== null && student.runningStanding < passingGrade
                  ? 'text-red-700 dark:text-red-300'
                  : student.performanceRisk === 'warning'
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {student.runningStanding !== null ? student.runningStanding.toFixed(2) : '-'}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              {student.evaluatedPeriods.length} period(s) evaluated
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/70 p-2.5">
            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Absences
            </div>
            <div
              className={`mt-0.5 font-mono tabular-nums text-base font-bold ${
                student.hasExcessiveAbsences
                  ? 'text-red-700 dark:text-red-300'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {student.totalSessions > 0
                ? `${student.absentCount} / ${student.totalSessions}`
                : '0 / 0'}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {student.totalSessions > 0
                ? `${student.attendanceRate}% attendance${student.lateCount > 0 ? ` (${student.lateCount}L)` : ''}`
                : 'No sessions yet'}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/70 p-2.5">
            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Lowest Period
            </div>
            <div
              className={`mt-0.5 font-mono tabular-nums text-base font-bold ${
                student.lowestPeriodGrade !== null && student.lowestPeriodGrade < passingGrade
                  ? 'text-red-700 dark:text-red-300'
                  : student.lowestPeriodGrade !== null &&
                      student.lowestPeriodGrade < overview.borderlineCutoff
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {student.lowestPeriod ?? '-'}
            </div>
            <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {student.lowestPeriodGrade !== null
                ? `Score: ${student.lowestPeriodGrade.toFixed(2)}`
                : 'No graded periods'}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/70 p-2.5">
            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Checklist Status
            </div>
            <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              {student.incStatus}
            </div>
            <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {checkedPermitsCount}/{GRADING_PERIODS.length} permits checked
            </div>
            {checklistSummary.totalCount > 0 && (
              <div
                className={`text-[10px] font-mono tabular-nums mt-0.5 ${
                  checklistSummary.pendingCount > 0
                    ? 'font-semibold text-amber-700 dark:text-amber-300'
                    : 'text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {checklistSummary.completedCount}/{checklistSummary.totalCount} checklists done
                {checklistSummary.pendingCount > 0
                  ? ` (${checklistSummary.pendingCount} pending)`
                  : ''}
              </div>
            )}
          </div>
        </div>

        {/* Why Flagged */}
        <div
          className={`rounded-xl border p-3.5 space-y-2 ${
            isCritical
              ? 'border-red-200 bg-red-50/80 text-red-950 dark:border-red-800 dark:bg-red-950/60 dark:text-red-100'
              : isWarning
                ? 'border-amber-200 bg-amber-50/80 text-amber-950 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-100'
                : 'border-sky-200 bg-sky-50/80 text-sky-950 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-100'
          }`}
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>Why {student.studentName} is Flagged</span>
          </div>
          {student.reasons.length > 0 ? (
            <ul className="space-y-1 text-xs">
              {student.reasons.map((reason) => (
                <li key={reason} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 rounded-sm bg-current shrink-0 opacity-70" />
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs opacity-90">
              Monitor borderline standing and attendance consistency.
            </p>
          )}
        </div>

        {/* Primary Shortcuts */}
        {shortcuts.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Shortcuts to Where Flagged
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {shortcuts.map((sc) => {
                const Icon =
                  sc.tab === 'attendance'
                    ? CalendarX2
                    : sc.tab === 'checklist'
                      ? ClipboardCheck
                      : BookOpen;
                const styleClass =
                  sc.tone === 'danger'
                    ? 'border-red-200 bg-red-50/60 hover:bg-red-100/70 text-red-950 dark:border-red-800 dark:bg-red-950/50 dark:hover:bg-red-900/60 dark:text-red-100'
                    : sc.tone === 'warning'
                      ? 'border-amber-200 bg-amber-50/60 hover:bg-amber-100/70 text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:hover:bg-amber-900/60 dark:text-amber-100'
                      : 'border-blue-200 bg-blue-50/50 hover:bg-blue-100/70 text-blue-950 dark:border-blue-800 dark:bg-blue-950/50 dark:hover:bg-blue-900/60 dark:text-blue-100';
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() =>
                      onNavigate(sc.tab, {
                        targetPeriod: sc.targetPeriod,
                        targetSessionId: sc.targetSessionId,
                        targetChecklistId: sc.targetChecklistId,
                      })
                    }
                    aria-label={`${sc.label} for ${student.studentName}`}
                    className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700 dark:focus-visible:outline-sky-400 ${styleClass}`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <Icon className="h-4 w-4 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold leading-snug">{sc.label}</div>
                        <div className="text-[11px] opacity-85 leading-snug break-words mt-0.5">
                          {sc.detail}
                        </div>
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Period Grade Breakdown Shortcuts */}
        {periodBreakdown.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <TrendingDown className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                Period Grade Breakdown (Click to Open Period)
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {periodBreakdown.map((item) => {
                const isBelowPassing = item.status === 'below_passing' || !item.passed;
                const isBorderline =
                  !isBelowPassing && (item.status === 'borderline' || item.borderline);
                return (
                  <button
                    key={item.period}
                    type="button"
                    onClick={() =>
                      onNavigate('gradebook', { targetPeriod: item.period })
                    }
                    aria-label={`Open ${item.period} gradebook for ${student.studentName}`}
                    className={`rounded-lg border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                      isBelowPassing
                        ? 'border-red-300 bg-red-50/70 hover:bg-red-100/70 text-red-950 dark:border-red-800 dark:bg-red-950/55 dark:hover:bg-red-900/60 dark:text-red-100'
                        : isBorderline
                          ? 'border-amber-300 bg-amber-50/70 hover:bg-amber-100/70 text-amber-950 dark:border-amber-800 dark:bg-amber-950/55 dark:hover:bg-amber-900/60 dark:text-amber-100'
                          : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-900 dark:border-slate-700 dark:bg-slate-800/70 dark:hover:bg-slate-800 dark:text-slate-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px] font-medium">
                      <span>{item.period}</span>
                      {isBelowPassing ? (
                        <span className="font-semibold text-red-700 dark:text-red-300">
                          Below Passing
                        </span>
                      ) : isBorderline ? (
                        <span className="font-semibold text-amber-700 dark:text-amber-300">
                          Borderline
                        </span>
                      ) : null}
                    </div>
                    <div
                      className={`mt-0.5 font-mono tabular-nums text-sm font-bold ${
                        isBelowPassing
                          ? 'text-red-700 dark:text-red-300'
                          : isBorderline
                            ? 'text-amber-800 dark:text-amber-300'
                            : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {item.grade.toFixed(2)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Specific Attendance Sessions */}
        {flaggedSessions.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Absent / Late Sessions (Click to Jump to Session)
            </div>
            <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100 dark:border-slate-700 dark:divide-slate-800">
              {flaggedSessions.map((ses) => (
                <button
                  key={ses.sessionId}
                  type="button"
                  onClick={() =>
                    onNavigate('attendance', { targetSessionId: ses.sessionId })
                  }
                  aria-label={`Open ${ses.date} ${ses.topic} attendance session for ${student.studentName}`}
                  className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {ses.topic}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {ses.date} - {ses.period}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <StatusTag tone={ses.status === 'Absent' ? 'danger' : 'warning'}>
                      {ses.status}
                    </StatusTag>
                    <ArrowRight className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Permits Summary + Checklist Jump */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/70 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Exam Permits (Prelim - Final)
            </span>
            <button
              type="button"
              onClick={() =>
                onNavigate('checklist', { targetChecklistId: defaultChecklistJumpId })
              }
              aria-label={`Jump to Permits checklist for ${student.studentName}`}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-900 dark:text-sky-300 hover:underline cursor-pointer"
            >
              Manage in Checklist
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {GRADING_PERIODS.map((p) => {
              const checked = permits[p];
              return (
                <div
                  key={p}
                  className={`flex items-center justify-center gap-1 rounded border px-1.5 py-1 text-[10px] font-medium ${
                    checked
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200'
                      : 'border-slate-200 bg-white text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                  }`}
                >
                  {checked ? (
                    <CheckCircle2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <XCircle className="h-3 w-3 text-slate-400 dark:text-slate-500 shrink-0" />
                  )}
                  <span className="truncate">{p}</span>
                </div>
              );
            })}
          </div>
          {checklistSummary.pendingItems.length > 0 && (
            <div className="border-t border-slate-200/80 dark:border-slate-700 pt-2 space-y-1.5">
              <div className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                Pending Custom Checklists ({checklistSummary.pendingCount})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {checklistSummary.pendingItems.map((item) => (
                  <button
                    key={item.checklistId}
                    type="button"
                    onClick={() =>
                      onNavigate('checklist', { targetChecklistId: item.checklistId })
                    }
                    className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 cursor-pointer dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200 dark:hover:bg-amber-900/60"
                  >
                    <span>{item.title}</span>
                    <span className="text-[10px] opacity-75">({item.period})</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end pt-1">
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
