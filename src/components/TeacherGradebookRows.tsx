import React, { useMemo } from 'react';
import { FlaggedStudentTarget, StudentRiskRecord } from '../lib/analytics';
import { computePeriodGrade } from '../lib/grading';
import {
  ComponentLabels,
  ComponentWeights,
  ComputedPeriodGrade,
  ComputedSemestralGrade,
  GRADING_PERIODS,
  GradingPeriod,
  PeriodGradeInput,
  PeriodMaxConfig,
  PeriodWeights,
  UserAccount,
} from '../types/academic';
import { FlaggedBadge } from './FlaggedBadge';
import { StatusTag } from './ui/primitives';

interface PeriodRowBaseProps {
  index: number;
  masterlistNo: number;
  student: UserAccount;
  input: PeriodGradeInput;
  maxConfig: PeriodMaxConfig;
  checklistPoints?: number;
  checklistMax?: number;
  componentWeights: ComponentWeights;
  passingGrade: number;
  isDropped: boolean;
  flagInfo?: StudentRiskRecord;
  isFocused: boolean;
  weakestComp: FlaggedStudentTarget['weakestComponent'] | null;
  rowClassName: string;
  onGradeCellChange: (
    studentId: string,
    field: keyof PeriodGradeInput,
    rawVal: string
  ) => void;
  onInspectFlagged: (studentId: string) => void;
  onFocusRow?: (el: HTMLElement | null) => void;
}

export const GradebookMobileCard = React.memo(function GradebookMobileCard({
  index,
  masterlistNo,
  student,
  input,
  maxConfig,
  checklistPoints = 0,
  checklistMax = 0,
  componentWeights,
  componentLabels,
  passingGrade,
  isDropped,
  flagInfo,
  isFocused,
  weakestComp,
  rowClassName,
  onGradeCellChange,
  onInspectFlagged,
  onFocusRow,
}: PeriodRowBaseProps & { componentLabels: ComponentLabels }) {
  const comp = useMemo(
    () =>
      computePeriodGrade(
        input,
        maxConfig,
        componentWeights,
        passingGrade,
        false,
        { points: checklistPoints, maxPoints: checklistMax }
      ),
    [input, maxConfig, componentWeights, passingGrade, checklistPoints, checklistMax]
  );

  const highlightQa = isFocused && weakestComp === 'Q/A & Activities';
  const highlightAtt = isFocused && weakestComp === 'Attendance & Attitude';
  const highlightExam = isFocused && weakestComp === 'Examination';
  const isFailingPeriod = comp.grade < passingGrade;

  return (
    <div
      ref={isFocused ? onFocusRow : undefined}
      data-flagged={flagInfo ? 'true' : 'false'}
      data-focused-flagged={isFocused ? 'true' : 'false'}
      className={`p-4 space-y-3 text-xs ${rowClassName}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 break-words">
            <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500 mr-1.5">
              {index + 1}. #{masterlistNo}
            </span>
            {flagInfo ? (
              <button
                type="button"
                onClick={() => onInspectFlagged(student.id)}
                className="text-left hover:underline decoration-red-400 underline-offset-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700 dark:focus-visible:outline-sky-400 rounded"
              >
                {student.fullName}
              </button>
            ) : (
              student.fullName
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {flagInfo && (
              <FlaggedBadge
                riskLevel={flagInfo.riskLevel}
                reasons={flagInfo.reasons}
                studentName={student.fullName}
                onClick={() => onInspectFlagged(student.id)}
              />
            )}
            {isDropped && <StatusTag tone="danger">Dropped</StatusTag>}
          </div>
          {flagInfo && flagInfo.reasons.length > 0 && (
            <div className="mt-1 text-[11px] font-normal text-slate-600 dark:text-slate-300 leading-snug">
              {flagInfo.reasons[0]}
              {flagInfo.reasons.length > 1 ? ` (+${flagInfo.reasons.length - 1} more)` : ''}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`font-mono tabular-nums text-lg font-bold ${
              isFailingPeriod
                ? 'text-red-700 dark:text-red-300'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {comp.grade}
          </span>
          <StatusTag tone={comp.remarks === 'Passed' ? 'success' : 'danger'}>
            {comp.remarks}
          </StatusTag>
        </div>
      </div>

      <div
        className={`rounded-lg border p-2.5 space-y-2 ${
          highlightQa
            ? 'border-red-300 bg-red-50/70 dark:border-red-700 dark:bg-red-950/45'
            : 'border-slate-200 bg-blue-50/25 dark:border-slate-700 dark:bg-blue-950/25'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-blue-950 dark:text-sky-200">
          <span className="truncate">
            {componentLabels.qa} ({componentWeights.qa}%)
          </span>
          <span className="font-mono tabular-nums shrink-0 text-slate-600 dark:text-slate-300">
            {comp.qaRaw}/{comp.qaMax} → {comp.qaWeighted.toFixed(2)}
          </span>
        </div>
        <div className={checklistMax > 0 ? 'grid grid-cols-2 gap-2' : ''}>
          <div>
            <span className="block text-[10px] text-slate-500 mb-0.5">
              Q/A (/{maxConfig.qaMax})
            </span>
            <input
              type="number"
              step="0.25"
              min="0"
              aria-label={`${student.fullName} qaScore`}
              value={input.qaScore}
              onChange={(e) =>
                onGradeCellChange(student.id, 'qaScore', e.target.value)
              }
              className="h-9 w-full rounded border border-slate-300 bg-white px-2 text-right font-mono tabular-nums text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          {checklistMax > 0 && (
            <div>
              <span className="block text-[10px] text-slate-500 mb-0.5">
                Checklist (/{checklistMax})
              </span>
              <div
                aria-label={`${student.fullName} checklistPoints`}
                title="Synced from scored Checklist items for this period"
                className="flex h-9 w-full items-center justify-end rounded border border-slate-200 bg-slate-50 px-2 font-mono tabular-nums text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
              >
                {checklistPoints}
              </div>
            </div>
          )}
        </div>
      </div>

      <div
        className={`rounded-lg border p-2.5 space-y-2 ${
          highlightAtt
            ? 'border-red-300 bg-red-50/70 dark:border-red-700 dark:bg-red-950/45'
            : 'border-slate-200 bg-emerald-50/25 dark:border-slate-700 dark:bg-emerald-950/25'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-emerald-950 dark:text-emerald-200">
          <span className="truncate">
            {componentLabels.attendance} ({componentWeights.attendance}%)
          </span>
          <span className="font-mono tabular-nums shrink-0 text-slate-600 dark:text-slate-300">
            {comp.attRaw}/{maxConfig.attMax + maxConfig.attitudeMax} → {comp.attWeighted.toFixed(2)}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <span className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
              ATT (/{maxConfig.attMax})
            </span>
            <input
              type="number"
              step="0.25"
              min="0"
              aria-label={`${student.fullName} attScore`}
              value={input.attScore}
              onChange={(e) =>
                onGradeCellChange(student.id, 'attScore', e.target.value)
              }
              className="h-9 w-full rounded border border-slate-300 bg-white px-2 text-right font-mono tabular-nums text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <span className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
              Attitude (/{maxConfig.attitudeMax})
            </span>
            <input
              type="number"
              step="0.25"
              min="0"
              aria-label={`${student.fullName} attitudeScore`}
              value={input.attitudeScore}
              onChange={(e) =>
                onGradeCellChange(student.id, 'attitudeScore', e.target.value)
              }
              className="h-9 w-full rounded border border-slate-300 bg-white px-2 text-right font-mono tabular-nums text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      </div>

      <div
        className={`rounded-lg border p-2.5 space-y-2 ${
          highlightExam
            ? 'border-red-300 bg-red-50/70 dark:border-red-700 dark:bg-red-950/45'
            : 'border-slate-200 bg-amber-50/25 dark:border-slate-700 dark:bg-amber-950/25'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-amber-950 dark:text-amber-200">
          <span className="truncate">
            {componentLabels.exam} ({componentWeights.exam}%) &amp; Adj
          </span>
          <span className="font-mono tabular-nums shrink-0 text-slate-600 dark:text-slate-300">
            Dec {comp.withDecimal.toFixed(2)} · Rnd {comp.roundOff}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <span className="block text-[10px] text-slate-500 mb-0.5">
              Exam (/{maxConfig.examMax})
            </span>
            <input
              type="number"
              step="0.25"
              min="0"
              aria-label={`${student.fullName} examScore`}
              value={input.examScore}
              onChange={(e) =>
                onGradeCellChange(student.id, 'examScore', e.target.value)
              }
              className="h-9 w-full rounded border border-slate-300 bg-white px-2 text-right font-mono tabular-nums text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <span className="block text-[10px] text-slate-500 mb-0.5">
              Adjustment
            </span>
            <input
              type="number"
              step="0.5"
              aria-label={`${student.fullName} adjustment`}
              value={input.adjustment}
              onChange={(e) =>
                onGradeCellChange(student.id, 'adjustment', e.target.value)
              }
              className="h-9 w-full rounded border border-slate-300 bg-white px-2 text-right font-mono tabular-nums text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      </div>
    </div>
  );
});

export const GradebookDesktopRow = React.memo(function GradebookDesktopRow({
  index,
  masterlistNo,
  student,
  input,
  maxConfig,
  checklistPoints = 0,
  checklistMax = 0,
  componentWeights,
  passingGrade,
  isDropped,
  flagInfo,
  isFocused,
  weakestComp,
  rowClassName,
  onGradeCellChange,
  onInspectFlagged,
  onFocusRow,
}: PeriodRowBaseProps) {
  const comp = useMemo(
    () =>
      computePeriodGrade(
        input,
        maxConfig,
        componentWeights,
        passingGrade,
        false,
        { points: checklistPoints, maxPoints: checklistMax }
      ),
    [input, maxConfig, componentWeights, passingGrade, checklistPoints, checklistMax]
  );

  const highlightQa = isFocused && weakestComp === 'Q/A & Activities';
  const highlightAtt = isFocused && weakestComp === 'Attendance & Attitude';
  const highlightExam = isFocused && weakestComp === 'Examination';
  const isFailingPeriod = comp.grade < passingGrade;

  return (
    <tr
      ref={isFocused ? onFocusRow : undefined}
      data-flagged={flagInfo ? 'true' : 'false'}
      data-focused-flagged={isFocused ? 'true' : 'false'}
      className={rowClassName}
    >
      <td className="px-2.5 py-1.5 font-mono tabular-nums text-slate-500 dark:text-slate-400">
        {index + 1}
      </td>
      <td className="px-2.5 py-1.5 font-mono tabular-nums text-slate-600 dark:text-slate-300">
        {masterlistNo}
      </td>
      <td className="px-3 py-1.5 font-medium text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-slate-700 whitespace-nowrap">
        <div className="flex items-center gap-1.5">
          {flagInfo ? (
            <button
              type="button"
              onClick={() => onInspectFlagged(student.id)}
              className="text-left font-medium text-slate-900 dark:text-slate-100 hover:text-blue-900 dark:hover:text-sky-300 hover:underline decoration-red-400 underline-offset-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700 dark:focus-visible:outline-sky-400 rounded"
            >
              {student.fullName}
            </button>
          ) : (
            <span>{student.fullName}</span>
          )}
          {flagInfo && (
            <FlaggedBadge
              riskLevel={flagInfo.riskLevel}
              reasons={flagInfo.reasons}
              studentName={student.fullName}
              onClick={() => onInspectFlagged(student.id)}
            />
          )}
          {isDropped && <StatusTag tone="danger">Dropped</StatusTag>}
        </div>
        {flagInfo && flagInfo.reasons.length > 0 && (
          <div className="mt-0.5 text-[10px] font-normal text-slate-600 dark:text-slate-300 truncate max-w-[260px]">
            {flagInfo.reasons[0]}
            {flagInfo.reasons.length > 1 ? ` (+${flagInfo.reasons.length - 1} more)` : ''}
          </div>
        )}
      </td>
      <td className={`px-1 py-1 text-right ${highlightQa ? 'bg-red-100/70 dark:bg-red-950/40' : ''}`}>
        <input
          type="number"
          step="0.25"
          min="0"
          aria-label={`${student.fullName} qaScore`}
          value={input.qaScore}
          onChange={(e) => onGradeCellChange(student.id, 'qaScore', e.target.value)}
          className={`w-14 rounded border bg-white px-1.5 py-1 text-right font-mono tabular-nums text-xs text-slate-900 focus:border-blue-800 focus:outline-none dark:bg-slate-900 dark:text-slate-100 dark:focus:border-sky-400 ${
            highlightQa ? 'border-red-400 ring-1 ring-red-300 dark:border-red-500 dark:ring-red-500/40' : 'border-slate-200 dark:border-slate-700'
          }`}
        />
      </td>
      {checklistMax > 0 && (
        <td
          title="Scored checklists for this period"
          className={`px-2 py-1.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200 ${
            highlightQa ? 'bg-red-100/60 dark:bg-red-950/35 font-semibold' : ''
          }`}
        >
          {checklistPoints}
        </td>
      )}
      <td
        className={`px-2 py-1.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 ${
          highlightQa ? 'bg-red-100/60 dark:bg-red-950/35 font-semibold' : ''
        }`}
      >
        {comp.qaRaw}
      </td>
      <td
        className={`px-2 py-1.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 ${
          highlightQa ? 'bg-red-100/60 dark:bg-red-950/35 font-semibold text-red-800 dark:text-red-300' : ''
        }`}
      >
        {comp.qaEquivalent.toFixed(2)}
      </td>
      <td
        className={`px-2 py-1.5 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-slate-700 ${
          highlightQa ? 'bg-red-100/70 dark:bg-red-950/40 text-red-900 dark:text-red-200 font-bold' : ''
        }`}
      >
        {comp.qaWeighted.toFixed(2)}
      </td>

      <td className={`px-1 py-1 text-right ${highlightAtt ? 'bg-red-100/70 dark:bg-red-950/40' : ''}`}>
        <input
          type="number"
          step="0.25"
          min="0"
          aria-label={`${student.fullName} attScore`}
          value={input.attScore}
          onChange={(e) => onGradeCellChange(student.id, 'attScore', e.target.value)}
          className={`w-14 rounded border bg-white px-1.5 py-1 text-right font-mono tabular-nums text-xs text-slate-900 focus:border-blue-800 focus:outline-none dark:bg-slate-900 dark:text-slate-100 dark:focus:border-sky-400 ${
            highlightAtt ? 'border-red-400 ring-1 ring-red-300 dark:border-red-500 dark:ring-red-500/40' : 'border-slate-200 dark:border-slate-700'
          }`}
        />
      </td>
      <td className={`px-1 py-1 text-right ${highlightAtt ? 'bg-red-100/70 dark:bg-red-950/40' : ''}`}>
        <input
          type="number"
          step="0.25"
          min="0"
          aria-label={`${student.fullName} attitudeScore`}
          value={input.attitudeScore}
          onChange={(e) =>
            onGradeCellChange(student.id, 'attitudeScore', e.target.value)
          }
          className={`w-14 rounded border bg-white px-1.5 py-1 text-right font-mono tabular-nums text-xs text-slate-900 focus:border-blue-800 focus:outline-none dark:bg-slate-900 dark:text-slate-100 dark:focus:border-sky-400 ${
            highlightAtt ? 'border-red-400 ring-1 ring-red-300 dark:border-red-500 dark:ring-red-500/40' : 'border-slate-200 dark:border-slate-700'
          }`}
        />
      </td>
      <td
        className={`px-2 py-1.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 ${
          highlightAtt ? 'bg-red-100/60 dark:bg-red-950/35 font-semibold' : ''
        }`}
      >
        {comp.attRaw}
      </td>
      <td
        className={`px-2 py-1.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 ${
          highlightAtt ? 'bg-red-100/60 dark:bg-red-950/35 font-semibold text-red-800 dark:text-red-300' : ''
        }`}
      >
        {comp.attEquivalent.toFixed(2)}
      </td>
      <td
        className={`px-2 py-1.5 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-slate-700 ${
          highlightAtt ? 'bg-red-100/70 dark:bg-red-950/40 text-red-900 dark:text-red-200 font-bold' : ''
        }`}
      >
        {comp.attWeighted.toFixed(2)}
      </td>

      <td className={`px-1 py-1 text-right ${highlightExam ? 'bg-red-100/70 dark:bg-red-950/40' : ''}`}>
        <input
          type="number"
          step="0.25"
          min="0"
          aria-label={`${student.fullName} examScore`}
          value={input.examScore}
          onChange={(e) => onGradeCellChange(student.id, 'examScore', e.target.value)}
          className={`w-14 rounded border bg-white px-1.5 py-1 text-right font-mono tabular-nums text-xs text-slate-900 focus:border-blue-800 focus:outline-none dark:bg-slate-900 dark:text-slate-100 dark:focus:border-sky-400 ${
            highlightExam ? 'border-red-400 ring-1 ring-red-300 dark:border-red-500 dark:ring-red-500/40' : 'border-slate-200 dark:border-slate-700'
          }`}
        />
      </td>
      <td
        className={`px-2 py-1.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 ${
          highlightExam ? 'bg-red-100/60 dark:bg-red-950/35 font-semibold' : ''
        }`}
      >
        {comp.examRaw}
      </td>
      <td
        className={`px-2 py-1.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 ${
          highlightExam ? 'bg-red-100/60 dark:bg-red-950/35 font-semibold text-red-800 dark:text-red-300' : ''
        }`}
      >
        {comp.examEquivalent.toFixed(2)}
      </td>
      <td
        className={`px-2 py-1.5 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-slate-700 ${
          highlightExam ? 'bg-red-100/70 dark:bg-red-950/40 text-red-900 dark:text-red-200 font-bold' : ''
        }`}
      >
        {comp.examWeighted.toFixed(2)}
      </td>

      <td className="px-2 py-1.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
        {comp.withDecimal.toFixed(2)}
      </td>
      <td className="px-2 py-1.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
        {comp.roundOff}
      </td>
      <td className="px-1 py-1 text-right">
        <input
          type="number"
          step="0.5"
          aria-label={`${student.fullName} adjustment`}
          value={input.adjustment}
          onChange={(e) => onGradeCellChange(student.id, 'adjustment', e.target.value)}
          className="w-14 rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-mono tabular-nums text-xs text-slate-900 focus:border-blue-800 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-sky-400"
        />
      </td>
      <td
        className={`px-2 py-1.5 text-right font-mono tabular-nums font-bold ${
          isFailingPeriod
            ? 'text-red-700 dark:text-red-300'
            : 'text-slate-900 dark:text-slate-100'
        }`}
      >
        {comp.grade}
      </td>
      <td className="px-3 py-1.5 text-center">
        <StatusTag tone={comp.remarks === 'Passed' ? 'success' : 'danger'}>
          {comp.remarks}
        </StatusTag>
      </td>
    </tr>
  );
});

interface SemestralRowProps {
  index: number;
  masterlistNo: number;
  student: UserAccount;
  periodRes: Record<GradingPeriod, ComputedPeriodGrade>;
  periodWeights: PeriodWeights;
  sem: ComputedSemestralGrade;
  isDropped: boolean;
  flagInfo?: StudentRiskRecord;
  isFocused: boolean;
  rowClassName: string;
  onInspectFlagged: (studentId: string) => void;
  onFocusRow?: (el: HTMLElement | null) => void;
}

export const SemestralAverageMobileCard = React.memo(function SemestralAverageMobileCard({
  index,
  masterlistNo,
  student,
  periodRes,
  periodWeights,
  sem,
  isDropped,
  flagInfo,
  isFocused,
  rowClassName,
  onInspectFlagged,
  onFocusRow,
}: SemestralRowProps) {
  return (
    <div
      ref={isFocused ? onFocusRow : undefined}
      data-flagged={flagInfo ? 'true' : 'false'}
      data-focused-flagged={isFocused ? 'true' : 'false'}
      className={`p-4 space-y-3 text-xs ${rowClassName}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 break-words">
            <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500 mr-1.5">
              {index + 1}. #{masterlistNo}
            </span>
            {flagInfo ? (
              <button
                type="button"
                onClick={() => onInspectFlagged(student.id)}
                className="text-left hover:underline decoration-red-400 underline-offset-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700 dark:focus-visible:outline-sky-400 rounded"
              >
                {student.fullName}
              </button>
            ) : (
              student.fullName
            )}
            {isDropped && (
              <StatusTag tone="danger" className="ml-1.5">
                Dropped
              </StatusTag>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <StatusTag tone={sem.remarks === 'Passed' ? 'success' : 'danger'}>
              {sem.remarks}
            </StatusTag>
            <StatusTag
              tone={
                sem.incStatus === 'PASSED'
                  ? 'success'
                  : sem.incStatus === 'INCOMPLETE'
                    ? 'warning'
                    : 'danger'
              }
            >
              {sem.incStatus}
            </StatusTag>
            {flagInfo && (
              <FlaggedBadge
                riskLevel={flagInfo.riskLevel}
                reasons={flagInfo.reasons}
                studentName={student.fullName}
                onClick={() => onInspectFlagged(student.id)}
              />
            )}
          </div>
          {flagInfo && flagInfo.reasons.length > 0 && (
            <div className="mt-1 text-[11px] font-normal text-slate-600 dark:text-slate-300 leading-snug">
              {flagInfo.reasons[0]}
              {flagInfo.reasons.length > 1 ? ` (+${flagInfo.reasons.length - 1} more)` : ''}
            </div>
          )}
        </div>
        <div className="text-right shrink-0">
          <div className="text-[10px] text-slate-500 dark:text-slate-400">Sem Grade</div>
          <div className="font-mono tabular-nums text-lg font-bold text-slate-900 dark:text-slate-100">
            {sem.finalGrade}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 min-[420px]:grid-cols-5 gap-1.5 rounded-lg border border-slate-200/80 bg-white/80 dark:border-slate-700 dark:bg-slate-800/70 p-2 text-center">
        {GRADING_PERIODS.map((p) => (
          <div key={p}>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
              {p} ({periodWeights[p]}%)
            </div>
            <div className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100">
              {periodRes[p].exactFinal.toFixed(1)}
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
        <span>Dec: {sem.semestralWithDecimal.toFixed(2)}</span>
        <span>Rnd: {sem.roundOff}</span>
        <span>Adj: {sem.finalAdjustment}</span>
      </div>
    </div>
  );
});

export const SemestralAverageDesktopRow = React.memo(function SemestralAverageDesktopRow({
  index,
  masterlistNo,
  student,
  periodRes,
  sem,
  isDropped,
  flagInfo,
  isFocused,
  rowClassName,
  onInspectFlagged,
  onFocusRow,
}: Omit<SemestralRowProps, 'periodWeights'>) {
  return (
    <tr
      ref={isFocused ? onFocusRow : undefined}
      data-flagged={flagInfo ? 'true' : 'false'}
      data-focused-flagged={isFocused ? 'true' : 'false'}
      className={rowClassName}
    >
      <td className="px-2 py-2 font-mono tabular-nums text-slate-500 dark:text-slate-400">{index + 1}</td>
      <td className="px-1.5 py-2 font-mono tabular-nums text-slate-600 dark:text-slate-300">{masterlistNo}</td>
      <td className="px-2 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
        <div className="flex items-center gap-1.5">
          {flagInfo ? (
            <button
              type="button"
              onClick={() => onInspectFlagged(student.id)}
              className="text-left font-medium text-slate-900 dark:text-slate-100 hover:text-blue-900 dark:hover:text-sky-300 hover:underline decoration-red-400 underline-offset-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700 dark:focus-visible:outline-sky-400 rounded"
            >
              {student.fullName}
            </button>
          ) : (
            <span>{student.fullName}</span>
          )}
          {isDropped && <StatusTag tone="danger">Dropped</StatusTag>}
          {flagInfo && (
            <FlaggedBadge
              riskLevel={flagInfo.riskLevel}
              reasons={flagInfo.reasons}
              studentName={student.fullName}
              onClick={() => onInspectFlagged(student.id)}
            />
          )}
        </div>
        {flagInfo && flagInfo.reasons.length > 0 && (
          <div className="mt-0.5 text-[10px] font-normal text-slate-600 dark:text-slate-300 truncate max-w-[260px]">
            {flagInfo.reasons[0]}
            {flagInfo.reasons.length > 1 ? ` (+${flagInfo.reasons.length - 1} more)` : ''}
          </div>
        )}
      </td>
      {GRADING_PERIODS.map((p) => (
        <td
          key={p}
          className="px-1.5 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300"
        >
          {periodRes[p].exactFinal.toFixed(2)}
        </td>
      ))}
      <td className="px-1.5 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
        {sem.semestralWithDecimal.toFixed(2)}
      </td>
      <td className="px-1.5 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
        {sem.roundOff}
      </td>
      <td className="px-1.5 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
        {sem.finalAdjustment}
      </td>
      <td className="px-1.5 py-2 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
        {sem.finalGrade}
      </td>
      <td className="px-2 py-2 text-center">
        <StatusTag tone={sem.remarks === 'Passed' ? 'success' : 'danger'}>
          {sem.remarks}
        </StatusTag>
      </td>
      <td className="px-2 py-2 text-center">
        <StatusTag
          tone={
            sem.incStatus === 'PASSED'
              ? 'success'
              : sem.incStatus === 'INCOMPLETE'
                ? 'warning'
                : 'danger'
          }
        >
          {sem.incStatus}
        </StatusTag>
      </td>
    </tr>
  );
});
