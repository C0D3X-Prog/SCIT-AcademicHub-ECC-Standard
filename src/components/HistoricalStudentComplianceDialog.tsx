import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  Edit3,
  FileCheck2,
  ShieldAlert,
} from 'lucide-react';
import { api, ClassDetailResponse } from '../lib/api';
import {
  areAllPeriodPermitsChecked,
  buildClassChecklistBucketIndex,
  clampChecklistPoints,
  createEmptyPeriodPermits,
  resolveAutoStatusFromPermits,
  resolveIncPermits,
} from '../lib/checklist';
import {
  computeAttendanceSummaryForStudent,
  computePeriodGrade,
  computeSemestralGrade,
  round2,
} from '../lib/grading';
import {
  countCheckedPermits,
  HistoricalClassRecordSummary,
  resolveComplianceDateInput,
} from '../lib/history';
import {
  GRADING_PERIODS,
  GradingPeriod,
  IncStatus,
  PeriodGradeInput,
  PeriodPermits,
} from '../types/academic';
import {
  Button,
  Dialog,
  Input,
  Label,
  Select,
  StatusTag,
} from './ui/primitives';

interface ChecklistEntryDraft {
  checked: boolean;
  points: number;
  note: string;
}

const EMPTY_GRADE_INPUT: PeriodGradeInput = {
  qaScore: 0,
  profScore: 0,
  attScore: 0,
  attitudeScore: 0,
  examScore: 0,
  adjustment: 0,
};

function buildInitialGradeDrafts(
  detail: ClassDetailResponse | null,
  studentId: string | null
): Record<GradingPeriod, PeriodGradeInput> {
  const result = {} as Record<GradingPeriod, PeriodGradeInput>;
  for (const period of GRADING_PERIODS) {
    const matched =
      detail && studentId
        ? detail.grades.find((g) => g.studentId === studentId && g.period === period)
        : null;
    result[period] = matched
      ? {
          qaScore: matched.qaScore,
          profScore: matched.profScore,
          attScore: matched.attScore,
          attitudeScore: matched.attitudeScore,
          examScore: matched.examScore,
          adjustment: matched.adjustment,
        }
      : { ...EMPTY_GRADE_INPUT };
  }
  return result;
}

function buildInitialChecklistDrafts(
  detail: ClassDetailResponse | null,
  studentId: string | null
): Record<string, ChecklistEntryDraft> {
  const result: Record<string, ChecklistEntryDraft> = {};
  if (!detail || !studentId) return result;
  const entryMap = new Map(
    (detail.checklistEntries ?? [])
      .filter((entry) => entry.studentId === studentId)
      .map((entry) => [entry.checklistId, entry])
  );
  for (const chk of detail.checklists ?? []) {
    const existing = entryMap.get(chk.id);
    result[chk.id] = {
      checked: Boolean(existing?.checked),
      points: chk.hasPoints
        ? clampChecklistPoints(existing?.points ?? 0, chk.maxPoints)
        : 0,
      note: existing?.note ?? '',
    };
  }
  return result;
}

function clampNumericInput(value: string, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return min;
  return round2(Math.min(max, Math.max(min, parsed)));
}

function arePermitsEqual(a: PeriodPermits, b: PeriodPermits): boolean {
  return GRADING_PERIODS.every((p) => Boolean(a[p]) === Boolean(b[p]));
}

export function HistoricalStudentComplianceDialog({
  open,
  onClose,
  summary,
  detail,
  studentId,
  canEdit,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  summary: HistoricalClassRecordSummary | null;
  detail: ClassDetailResponse | null;
  studentId: string | null;
  canEdit: boolean;
  onSaved: (updatedDetail: ClassDetailResponse, message: string) => Promise<void> | void;
}) {
  const student = useMemo(
    () =>
      detail && studentId
        ? detail.students.find((s) => s.id === studentId) ?? null
        : null,
    [detail, studentId]
  );
  const enrollment = useMemo(
    () =>
      detail && studentId
        ? detail.enrollments.find((e) => e.studentId === studentId) ?? null
        : null,
    [detail, studentId]
  );
  const existingInc = useMemo(
    () =>
      detail && studentId
        ? detail.incRecords.find((r) => r.studentId === studentId) ?? null
        : null,
    [detail, studentId]
  );

  const [permits, setPermits] = useState<PeriodPermits>(() => createEmptyPeriodPermits(false));
  const [incStatus, setIncStatus] = useState<IncStatus>('INCOMPLETE');
  const [completionStatus, setCompletionStatus] = useState(false);
  const [dateComplied, setDateComplied] = useState('');
  const [finalAdjustment, setFinalAdjustment] = useState(0);
  const [gradeDrafts, setGradeDrafts] = useState<Record<GradingPeriod, PeriodGradeInput>>(() =>
    buildInitialGradeDrafts(null, null)
  );
  const [checklistDrafts, setChecklistDrafts] = useState<Record<string, ChecklistEntryDraft>>({});
  const [editingGrades, setEditingGrades] = useState(false);
  const [complianceNote, setComplianceNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !detail || !studentId) return;
    const inc = detail.incRecords.find((r) => r.studentId === studentId) ?? null;
    setPermits(resolveIncPermits(inc));
    setIncStatus(inc?.incStatus ?? 'INCOMPLETE');
    setCompletionStatus(Boolean(inc?.completionStatus));
    setDateComplied(inc?.dateComplied ?? '');
    setFinalAdjustment(inc?.finalAdjustment ?? 0);
    setGradeDrafts(buildInitialGradeDrafts(detail, studentId));
    setChecklistDrafts(buildInitialChecklistDrafts(detail, studentId));
    setEditingGrades(false);
    setComplianceNote('');
    setError(null);
    setSaving(false);
  }, [open, detail, studentId]);

  const liveGradesPreview = useMemo(() => {
    if (!detail || !studentId) return null;
    const checklists = detail.checklists ?? [];
    const checklistIds = new Set(checklists.map((chk) => chk.id));
    const mergedEntries = [
      ...(detail.checklistEntries ?? []).filter(
        (entry) => !(entry.studentId === studentId && checklistIds.has(entry.checklistId))
      ),
      ...checklists.map((chk) => {
        const draft = checklistDrafts[chk.id];
        return {
          checklistId: chk.id,
          studentId,
          checked: Boolean(draft?.checked),
          points: chk.hasPoints
            ? clampChecklistPoints(draft?.points ?? 0, chk.maxPoints)
            : 0,
          note: draft?.note ?? '',
          updatedAt: '',
        };
      }),
    ];

    const bucketIndex = buildClassChecklistBucketIndex(checklists, mergedEntries);
    const periodGrades = {} as Record<
      GradingPeriod,
      ReturnType<typeof computePeriodGrade>
    >;
    for (const period of GRADING_PERIODS) {
      periodGrades[period] = computePeriodGrade(
        gradeDrafts[period] ?? EMPTY_GRADE_INPUT,
        detail.classAssignment.periodMaxScores[period],
        detail.classAssignment.componentWeights,
        detail.passingGrade,
        false,
        bucketIndex.getBucket(period, studentId)
      );
    }
    const sem = computeSemestralGrade(
      periodGrades,
      finalAdjustment,
      detail.classAssignment.periodWeights,
      detail.passingGrade,
      incStatus
    );
    return { periodGrades, sem };
  }, [detail, studentId, checklistDrafts, gradeDrafts, finalAdjustment, incStatus]);

  const attendanceSummary = useMemo(() => {
    if (!detail || !studentId) return null;
    return computeAttendanceSummaryForStudent(
      detail.sessions,
      detail.attendanceRecords,
      studentId
    );
  }, [detail, studentId]);

  const allPermitsChecked = useMemo(
    () => areAllPeriodPermitsChecked(permits),
    [permits]
  );
  const checkedPermitsCount = useMemo(() => countCheckedPermits(permits), [permits]);
  const isPastTerm = Boolean(summary && !summary.isActiveTerm);

  const handleTogglePermit = (period: GradingPeriod, checked: boolean) => {
    const nextPermits: PeriodPermits = {
      ...permits,
      [period]: checked,
    };
    setPermits(nextPermits);
    if (incStatus !== 'DROPPED' && liveGradesPreview) {
      const nextStatus = resolveAutoStatusFromPermits({
        permits: nextPermits,
        semestralRemarks: liveGradesPreview.sem.remarks,
        currentStatus: incStatus,
      });
      setIncStatus(nextStatus);
    }
  };

  const handleCheckAllPermits = () => {
    const nextPermits = createEmptyPeriodPermits(true);
    setPermits(nextPermits);
    if (incStatus !== 'DROPPED' && liveGradesPreview) {
      setIncStatus(
        resolveAutoStatusFromPermits({
          permits: nextPermits,
          semestralRemarks: liveGradesPreview.sem.remarks,
          currentStatus: incStatus,
        })
      );
    }
  };

  const handleToggleComplied = (checked: boolean) => {
    setCompletionStatus(checked);
    setDateComplied((prev) => resolveComplianceDateInput(checked, prev));
  };

  const handleFinalAdjustmentChange = (raw: string) => {
    const nextAdj = clampNumericInput(raw, -50, 50);
    setFinalAdjustment(nextAdj);
    if (detail && studentId && incStatus !== 'DROPPED' && liveGradesPreview) {
      const nextSem = computeSemestralGrade(
        liveGradesPreview.periodGrades,
        nextAdj,
        detail.classAssignment.periodWeights,
        detail.passingGrade,
        incStatus
      );
      setIncStatus(
        resolveAutoStatusFromPermits({
          permits,
          semestralRemarks: nextSem.remarks,
          currentStatus: incStatus,
        })
      );
    }
  };

  const handleGradeFieldChange = (
    period: GradingPeriod,
    field: keyof PeriodGradeInput,
    raw: string,
    min: number,
    max: number
  ) => {
    const nextValue = clampNumericInput(raw, min, max);
    setGradeDrafts((prev) => ({
      ...prev,
      [period]: {
        ...prev[period],
        [field]: nextValue,
      },
    }));
  };

  const handleSave = async () => {
    if (!detail || !studentId || !student || !summary || !canEdit) return;
    const trimmedNote = complianceNote.trim();
    if (isPastTerm && trimmedNote.length < 3) {
      setError(
        'Please enter a Compliance Reason / Note (at least 3 characters) before saving past-term changes.'
      );
      return;
    }

    const initialGrades = buildInitialGradeDrafts(detail, studentId);
    const modifiedPeriods = GRADING_PERIODS.filter((period) => {
      const a = initialGrades[period];
      const b = gradeDrafts[period];
      return (
        a.qaScore !== b.qaScore ||
        a.profScore !== b.profScore ||
        a.attScore !== b.attScore ||
        a.attitudeScore !== b.attitudeScore ||
        a.examScore !== b.examScore ||
        a.adjustment !== b.adjustment
      );
    });

    const initialChecklists = buildInitialChecklistDrafts(detail, studentId);
    const modifiedChecklists = (detail.checklists ?? []).filter((chk) => {
      const a = initialChecklists[chk.id];
      const b = checklistDrafts[chk.id];
      if (!a || !b) return false;
      return (
        a.checked !== b.checked ||
        a.points !== b.points ||
        a.note.trim() !== b.note.trim()
      );
    });

    const initialPermits = resolveIncPermits(existingInc);
    const initialStatus = existingInc?.incStatus ?? 'INCOMPLETE';
    const initialCompletion = Boolean(existingInc?.completionStatus);
    const initialDateComplied = (existingInc?.dateComplied ?? '').trim();
    const initialAdjustment = existingInc?.finalAdjustment ?? 0;

    const incChanged =
      !arePermitsEqual(initialPermits, permits) ||
      initialStatus !== incStatus ||
      initialCompletion !== completionStatus ||
      initialDateComplied !== dateComplied.trim() ||
      initialAdjustment !== finalAdjustment;

    if (!incChanged && modifiedPeriods.length === 0 && modifiedChecklists.length === 0) {
      setError('No changes detected. Update a permit, compliance status, checklist item, or grade before saving.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      for (const period of modifiedPeriods) {
        const draft = gradeDrafts[period];
        await api.saveGrades(
          detail.classAssignment.id,
          period,
          [
            {
              studentId,
              qaScore: draft.qaScore,
              profScore: draft.profScore,
              attScore: draft.attScore,
              attitudeScore: draft.attitudeScore,
              examScore: draft.examScore,
              adjustment: draft.adjustment,
            },
          ],
          trimmedNote || undefined
        );
      }

      for (const chk of modifiedChecklists) {
        const draft = checklistDrafts[chk.id];
        await api.saveChecklistEntries(
          detail.classAssignment.id,
          chk.id,
          [
            {
              studentId,
              checked: draft.checked,
              points: chk.hasPoints
                ? clampChecklistPoints(draft.points, chk.maxPoints)
                : 0,
              note: draft.note.trim(),
            },
          ],
          trimmedNote || undefined
        );
      }

      if (incChanged || (modifiedPeriods.length === 0 && modifiedChecklists.length === 0)) {
        await api.updateInc(detail.classAssignment.id, {
          studentId,
          permits,
          incStatus,
          completionStatus,
          dateComplied: dateComplied.trim(),
          finalAdjustment,
          complianceNote: trimmedNote || undefined,
        });
      }

      const refreshedDetail = await api.getClassDetail(detail.classAssignment.id);
      const label = `${student.fullName} (${student.identifier})`;
      await onSaved(
        refreshedDetail,
        `Saved compliance & record updates for ${label} in ${summary.subjectCode} - ${summary.sectionName}.`
      );
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to save student compliance record.'
      );
    } finally {
      setSaving(false);
    }
  };

  if (!detail || !student || !summary || !liveGradesPreview) {
    return null;
  }

  const checklists = detail.checklists ?? [];

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title={`Student Record & Compliance - ${student.fullName}`}
      description={`${summary.subjectCode} - ${summary.sectionName} (${summary.academicYear} ${summary.semester}) - Instructor: ${summary.teacherName}`}
      maxWidth="max-w-4xl"
    >
      <div className="space-y-4 text-xs" data-testid="historical-student-compliance-modal">
        {/* Student & Term Banner */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-700 dark:bg-slate-800/70">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {student.fullName}
                </span>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  {student.identifier}
                </span>
                {enrollment && (
                  <StatusTag tone="neutral">Masterlist #{enrollment.masterlistNo}</StatusTag>
                )}
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-300">
                {summary.departmentCode} - {summary.subjectTitle} ({summary.units} units) - {summary.scheduleSlot}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <StatusTag tone={isPastTerm ? 'warning' : 'info'}>
                {isPastTerm ? 'Past Term Record' : 'Current Term Record'}
              </StatusTag>
              <StatusTag
                tone={
                  !allPermitsChecked || incStatus === 'INCOMPLETE'
                    ? 'warning'
                    : incStatus === 'DROPPED' || liveGradesPreview.sem.remarks === 'Failed'
                      ? 'danger'
                      : 'success'
                }
              >
                {incStatus}
              </StatusTag>
            </div>
          </div>

          {attendanceSummary && (
            <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                Attendance Summary:
              </span>
              <span className="font-mono">
                {attendanceSummary.present} Present / {attendanceSummary.late} Late /{' '}
                {attendanceSummary.absent} Absent / {attendanceSummary.excused} Excused
              </span>
              <StatusTag
                tone={
                  attendanceSummary.ratePercent >= 85
                    ? 'success'
                    : attendanceSummary.ratePercent >= 75
                      ? 'warning'
                      : 'danger'
                }
              >
                {attendanceSummary.ratePercent}% (
                {attendanceSummary.present +
                  attendanceSummary.late +
                  attendanceSummary.absent +
                  attendanceSummary.excused}{' '}
                closed sessions)
              </StatusTag>
            </div>
          )}
        </div>

        {!canEdit && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200 flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              Read-only view. Only the assigned Instructor, Department Program Head, or Super Admin can modify permits, compliance status, or grades.
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200"
          >
            {error}
          </div>
        )}

        {/* Section 1: Exam Permits & INC Compliance */}
        <div className="rounded-lg border border-slate-200 p-4 space-y-4 dark:border-slate-700 dark:bg-slate-900/60">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <FileCheck2 className="h-3.5 w-3.5 text-blue-900 dark:text-sky-400" />
                Exam Permits &amp; INC Compliance
              </h4>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Checking all 5 permits ({checkedPermitsCount}/5 verified) automatically resolves INCOMPLETE status based on the computed semestral grade.
              </p>
            </div>
            {canEdit && (
              <Button
                size="sm"
                variant="outline"
                onClick={handleCheckAllPermits}
                disabled={saving || allPermitsChecked}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {allPermitsChecked ? 'All 5 Permits Checked' : 'Check All Permits'}
              </Button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {GRADING_PERIODS.map((period) => {
              const checked = Boolean(permits[period]);
              return (
                <label
                  key={period}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                    checked
                      ? 'border-emerald-300 bg-emerald-50/70 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  } ${canEdit ? 'cursor-pointer hover:border-blue-400 dark:hover:border-sky-500' : 'opacity-80'}`}
                >
                  <span>{period}</span>
                  <input
                    type="checkbox"
                    aria-label={`${period} Permit`}
                    checked={checked}
                    disabled={!canEdit || saving}
                    onChange={(e) => handleTogglePermit(period, e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-900 focus:ring-blue-800 dark:border-slate-600 dark:bg-slate-900"
                  />
                </label>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-1">
            <div>
              <Label htmlFor="hist-inc-status">INC / Completion Status</Label>
              <Select
                id="hist-inc-status"
                value={incStatus}
                disabled={!canEdit || saving}
                onChange={(e) => setIncStatus(e.target.value as IncStatus)}
                className="h-9 text-xs"
              >
                <option value="INCOMPLETE">INCOMPLETE</option>
                <option value="PASSED">PASSED</option>
                <option value="FAILED">FAILED</option>
                <option value="DROPPED">DROPPED</option>
              </Select>
            </div>

            <div>
              <Label htmlFor="hist-complied-toggle">Compliance Flag</Label>
              <label
                htmlFor="hist-complied-toggle"
                className={`flex h-9 items-center justify-between rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 ${
                  canEdit ? 'cursor-pointer' : 'opacity-75'
                }`}
              >
                <span>{completionStatus ? 'Complied' : 'Pending'}</span>
                <input
                  id="hist-complied-toggle"
                  type="checkbox"
                  checked={completionStatus}
                  disabled={!canEdit || saving}
                  onChange={(e) => handleToggleComplied(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-900 focus:ring-blue-800 dark:border-slate-600 dark:bg-slate-900"
                />
              </label>
            </div>

            <div>
              <Label htmlFor="hist-date-complied">Date Complied</Label>
              <Input
                id="hist-date-complied"
                type="date"
                value={dateComplied}
                disabled={!canEdit || saving}
                onChange={(e) => setDateComplied(e.target.value)}
                className="h-9 text-xs font-mono"
              />
            </div>

            <div>
              <Label htmlFor="hist-final-adjustment">Final Adjustment</Label>
              <Input
                id="hist-final-adjustment"
                type="number"
                step="0.5"
                min={-50}
                max={50}
                value={finalAdjustment}
                disabled={!canEdit || saving}
                onChange={(e) => handleFinalAdjustmentChange(e.target.value)}
                className="h-9 text-xs font-mono tabular-nums"
              />
            </div>
          </div>
        </div>

        {/* Section 2: Period Grades & Optional Retroactive Score Override */}
        <div className="rounded-lg border border-slate-200 p-3.5 space-y-3 dark:border-slate-700 dark:bg-slate-900/60">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                Period &amp; Semestral Grades
              </h4>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Live preview updates automatically as permits, adjustments, checklist points, or period scores change.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-800 flex items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Final Grade:
                </span>
                <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                  {liveGradesPreview.sem.finalGrade}
                  {liveGradesPreview.sem.finalExact !== liveGradesPreview.sem.finalGrade && (
                    <span className="ml-1 text-[11px] font-normal text-slate-500 dark:text-slate-400">
                      ({liveGradesPreview.sem.finalExact})
                    </span>
                  )}
                </span>
                <StatusTag
                  tone={liveGradesPreview.sem.remarks === 'Passed' ? 'success' : 'danger'}
                >
                  {liveGradesPreview.sem.remarks}
                </StatusTag>
              </div>
              {canEdit && (
                <Button
                  size="sm"
                  variant={editingGrades ? 'secondary' : 'outline'}
                  onClick={() => setEditingGrades((prev) => !prev)}
                  disabled={saving}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  {editingGrades ? 'Hide Score Inputs' : 'Edit Period Scores'}
                </Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {GRADING_PERIODS.map((period) => {
              const pg = liveGradesPreview.periodGrades[period];
              return (
                <div
                  key={period}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-center dark:border-slate-700 dark:bg-slate-800/70"
                >
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {period}
                  </div>
                  <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {pg.grade}
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                    {pg.remarks}
                  </div>
                </div>
              );
            })}
          </div>

          {canEdit && editingGrades && (
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700 mt-2">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 whitespace-nowrap">
                  <tr>
                    <th className="px-2.5 py-2 font-medium">Period</th>
                    <th className="px-2.5 py-2 font-medium text-right">Q/A</th>
                    <th className="px-2.5 py-2 font-medium text-right">ATT</th>
                    <th className="px-2.5 py-2 font-medium text-right">Attitude</th>
                    <th className="px-2.5 py-2 font-medium text-right">Exam</th>
                    <th className="px-2.5 py-2 font-medium text-right">Adj</th>
                    <th className="px-2.5 py-2 font-medium text-right">Grade</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {GRADING_PERIODS.map((period) => {
                    const maxCfg = detail.classAssignment.periodMaxScores[period];
                    const draft = gradeDrafts[period];
                    const computed = liveGradesPreview.periodGrades[period];
                    return (
                      <tr key={period}>
                        <td className="px-2.5 py-2 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {period}
                        </td>
                        <td className="px-2 py-1.5 text-right">
                          <input
                            type="number"
                            aria-label={`${period} Q/A Score`}
                            min={0}
                            max={maxCfg.qaMax}
                            step="0.5"
                            disabled={saving}
                            value={draft.qaScore}
                            onChange={(e) =>
                              handleGradeFieldChange(period, 'qaScore', e.target.value, 0, maxCfg.qaMax)
                            }
                            className="h-8 w-16 rounded border border-slate-300 bg-white px-2 text-right font-mono text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </td>
                        <td className="px-2 py-1.5 text-right">
                          <input
                            type="number"
                            aria-label={`${period} ATT Score`}
                            min={0}
                            max={maxCfg.attMax}
                            step="0.5"
                            disabled={saving}
                            value={draft.attScore}
                            onChange={(e) =>
                              handleGradeFieldChange(period, 'attScore', e.target.value, 0, maxCfg.attMax)
                            }
                            className="h-8 w-14 rounded border border-slate-300 bg-white px-2 text-right font-mono text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </td>
                        <td className="px-2 py-1.5 text-right">
                          <input
                            type="number"
                            aria-label={`${period} Attitude Score`}
                            min={0}
                            max={maxCfg.attitudeMax}
                            step="0.5"
                            disabled={saving}
                            value={draft.attitudeScore}
                            onChange={(e) =>
                              handleGradeFieldChange(
                                period,
                                'attitudeScore',
                                e.target.value,
                                0,
                                maxCfg.attitudeMax
                              )
                            }
                            className="h-8 w-14 rounded border border-slate-300 bg-white px-2 text-right font-mono text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </td>
                        <td className="px-2 py-1.5 text-right">
                          <input
                            type="number"
                            aria-label={`${period} Exam Score`}
                            min={0}
                            max={maxCfg.examMax}
                            step="0.5"
                            disabled={saving}
                            value={draft.examScore}
                            onChange={(e) =>
                              handleGradeFieldChange(
                                period,
                                'examScore',
                                e.target.value,
                                0,
                                maxCfg.examMax
                              )
                            }
                            className="h-8 w-16 rounded border border-slate-300 bg-white px-2 text-right font-mono text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </td>
                        <td className="px-2 py-1.5 text-right">
                          <input
                            type="number"
                            aria-label={`${period} Adjustment`}
                            min={-50}
                            max={50}
                            step="0.5"
                            disabled={saving}
                            value={draft.adjustment}
                            onChange={(e) =>
                              handleGradeFieldChange(period, 'adjustment', e.target.value, -50, 50)
                            }
                            className="h-8 w-14 rounded border border-slate-300 bg-white px-2 text-right font-mono text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {computed.grade}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Section 3: Custom Class Checklist Requirements */}
        <div className="rounded-lg border border-slate-200 p-4 space-y-3 dark:border-slate-700 dark:bg-slate-900/60">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <CheckSquare className="h-3.5 w-3.5 text-blue-900 dark:text-sky-400" />
              Course Checklist Requirements ({checklists.length})
            </h4>
          </div>
          {checklists.length === 0 ? (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              No custom checklist requirements were defined for this class.
            </p>
          ) : (
            <div className="space-y-2">
              {checklists.map((chk) => {
                const draft = checklistDrafts[chk.id] ?? {
                  checked: false,
                  points: 0,
                  note: '',
                };
                return (
                  <div
                    key={chk.id}
                    className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-700 dark:bg-slate-800/60 space-y-2"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {chk.title}
                          </span>
                          <StatusTag tone="neutral">{chk.period}</StatusTag>
                          {chk.hasPoints && (
                            <StatusTag tone="info">Max {chk.maxPoints} pts</StatusTag>
                          )}
                        </div>
                        {chk.description && (
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {chk.description}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        {chk.hasPoints && (
                          <div className="flex items-center gap-1">
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              Pts:
                            </span>
                            <input
                              type="number"
                              aria-label={`${chk.title} points`}
                              min={0}
                              max={chk.maxPoints}
                              step="0.5"
                              disabled={!canEdit || saving}
                              value={draft.points}
                              onChange={(e) => {
                                const pts = clampChecklistPoints(
                                  Number(e.target.value),
                                  chk.maxPoints
                                );
                                setChecklistDrafts((prev) => ({
                                  ...prev,
                                  [chk.id]: { ...draft, points: pts },
                                }));
                              }}
                              className="h-8 w-16 rounded border border-slate-300 bg-white px-2 text-right font-mono text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                            />
                          </div>
                        )}
                        <label
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                            draft.checked
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200'
                              : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200'
                          } ${canEdit ? 'cursor-pointer' : 'opacity-80'}`}
                        >
                          <input
                            type="checkbox"
                            aria-label={`${chk.title} completed`}
                            checked={draft.checked}
                            disabled={!canEdit || saving}
                            onChange={(e) =>
                              setChecklistDrafts((prev) => ({
                                ...prev,
                                [chk.id]: { ...draft, checked: e.target.checked },
                              }))
                            }
                            className="h-3.5 w-3.5 rounded border-slate-300 text-blue-900 dark:border-slate-600"
                          />
                          {draft.checked ? 'Completed' : 'Pending'}
                        </label>
                      </div>
                    </div>

                    <Input
                      aria-label={`${chk.title} compliance note`}
                      placeholder="Requirement note (optional)..."
                      value={draft.note}
                      disabled={!canEdit || saving}
                      onChange={(e) =>
                        setChecklistDrafts((prev) => ({
                          ...prev,
                          [chk.id]: { ...draft, note: e.target.value },
                        }))
                      }
                      className="h-8 text-xs"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Section 4: Reason / Compliance Note & Actions */}
        {canEdit && (
          <div className="rounded-lg border border-slate-200 p-4 space-y-2 dark:border-slate-700 dark:bg-slate-900/60">
            <Label htmlFor="hist-compliance-reason">
              Reason / Compliance Note{' '}
              {isPastTerm ? (
                <span className="text-red-600 dark:text-red-400">* (Required for past-term updates)</span>
              ) : (
                <span className="text-slate-400">(Optional)</span>
              )}
            </Label>
            <Input
              id="hist-compliance-reason"
              placeholder="e.g., Presented late cashier receipt for Final exam permit; completed laboratory project"
              value={complianceNote}
              disabled={saving}
              maxLength={300}
              onChange={(e) => setComplianceNote(e.target.value)}
              className="h-9 text-xs"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
          <Button variant="outline" size="sm" onClick={onClose} disabled={saving}>
            {canEdit ? 'Cancel' : 'Close'}
          </Button>
          {canEdit && (
            <Button
              size="sm"
              onClick={handleSave}
              disabled={saving}
              data-testid="save-historical-compliance-btn"
            >
              {saving ? 'Saving Updates...' : 'Save Compliance & Record'}
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
