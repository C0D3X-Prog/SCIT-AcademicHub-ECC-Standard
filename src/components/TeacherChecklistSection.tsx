import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Check,
  CheckSquare,
  ClipboardCheck,
  Edit3,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api, ClassDetailResponse } from '../lib/api';
import { FlaggedStudentTarget, StudentRiskRecord } from '../lib/analytics';
import { useIsMobile } from '../lib/useMediaQuery';
import {
  clampChecklistPoints,
  countPeriodPermitTotals,
  resolveIncPermits,
  summarizeChecklist,
} from '../lib/checklist';
import {
  ClassChecklist,
  ClassChecklistEntry,
  ClassEnrollment,
  GRADING_PERIODS,
  GradingPeriod,
  IncRecord,
  IncStatus,
  PeriodPermits,
  UserAccount,
} from '../types/academic';
import { FlaggedBadge } from './FlaggedBadge';
import {
  AppNotification,
  Button,
  Dialog,
  Input,
  Label,
  Select,
  StatusTag,
  Surface,
} from './ui/primitives';

interface DraftChecklistRow {
  checked: boolean;
  points: number;
  note: string;
}

export function TeacherChecklistSection({
  detail,
  sortedRoster,
  incMap,
  flaggedStudentMap,
  focusedFlaggedTarget,
  focusedBanner,
  focusedRowRef,
  getFlaggedRowClass,
  onUpdateInc,
  onBulkPeriodPermits,
  onReloadDetail,
  onNotify,
  onInspectFlagged,
}: {
  detail: ClassDetailResponse;
  sortedRoster: Array<{ enrollment: ClassEnrollment; student: UserAccount }>;
  incMap: Record<string, IncRecord>;
  flaggedStudentMap: Map<string, StudentRiskRecord>;
  focusedFlaggedTarget: FlaggedStudentTarget | null;
  focusedBanner: React.ReactNode;
  focusedRowRef: React.RefObject<HTMLTableRowElement | null>;
  getFlaggedRowClass: (studentId: string) => string;
  onUpdateInc: (
    studentId: string,
    patch: Partial<{
      permit: boolean;
      permits: PeriodPermits;
      incStatus: IncStatus;
      completionStatus: boolean;
      dateComplied: string;
      finalAdjustment: number;
    }>
  ) => Promise<void>;
  onBulkPeriodPermits: (period: GradingPeriod, checked: boolean) => Promise<void>;
  onReloadDetail: (classId: string) => Promise<void>;
  onNotify: (notification: AppNotification | null) => void;
  onInspectFlagged?: (studentId: string) => void;
}) {
  const isMobile = useIsMobile();
  const checklists = detail.checklists ?? [];
  const checklistEntries = detail.checklistEntries ?? [];

  const [activeChecklistId, setActiveChecklistId] = useState<'permits' | string>('permits');
  const [searchQuery, setSearchQuery] = useState('');

  // Custom checklist form modal (create or edit)
  const [modalOpen, setModalOpen] = useState(false);
  const [editingChecklist, setEditingChecklist] = useState<ClassChecklist | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formPeriod, setFormPeriod] = useState<GradingPeriod | 'All'>('All');
  const [formHasPoints, setFormHasPoints] = useState(false);
  const [formMaxPoints, setFormMaxPoints] = useState(10);
  const [submittingForm, setSubmittingForm] = useState(false);

  // Delete confirmation modal
  const [confirmDeleteChecklist, setConfirmDeleteChecklist] = useState<ClassChecklist | null>(null);
  const [deletingChecklist, setDeletingChecklist] = useState(false);

  // Draft entries buffer for active custom checklist
  const [draftEntries, setDraftEntries] = useState<Record<string, DraftChecklistRow>>({});
  const draftEntriesRef = useRef<Record<string, DraftChecklistRow>>({});
  draftEntriesRef.current = draftEntries;
  const hydratedKeyRef = useRef<string | null>(null);
  const [dirtyEntries, setDirtyEntries] = useState(false);
  const [savingEntries, setSavingEntries] = useState(false);

  // Select target checklist tab (custom checklist or Permits) whenever jumping from Analytics
  useEffect(() => {
    if (focusedFlaggedTarget?.destinationTab === 'checklist') {
      setActiveChecklistId(focusedFlaggedTarget.targetChecklistId || 'permits');
    }
  }, [focusedFlaggedTarget]);

  // Reset to Permits if active custom checklist was deleted or class changed
  useEffect(() => {
    if (
      activeChecklistId !== 'permits' &&
      !checklists.some((ch) => ch.id === activeChecklistId)
    ) {
      setActiveChecklistId('permits');
    }
  }, [checklists, activeChecklistId]);

  const activeCustomChecklist = useMemo(
    () =>
      activeChecklistId === 'permits'
        ? null
        : checklists.find((ch) => ch.id === activeChecklistId) ?? null,
    [checklists, activeChecklistId]
  );

  // Hydrate draftEntries when switching active checklist or class; preserve unsaved edits on background reloads
  useEffect(() => {
    if (!activeCustomChecklist) {
      hydratedKeyRef.current = null;
      setDraftEntries({});
      setDirtyEntries(false);
      return;
    }
    const nextKey = `${detail.classAssignment.id}:${activeCustomChecklist.id}`;
    const entryByStu = new Map<string, ClassChecklistEntry>();
    for (const ce of checklistEntries) {
      if (ce.checklistId === activeCustomChecklist.id) {
        entryByStu.set(ce.studentId, ce);
      }
    }

    if (hydratedKeyRef.current !== nextKey) {
      hydratedKeyRef.current = nextKey;
      const next: Record<string, DraftChecklistRow> = {};
      for (const { student } of sortedRoster) {
        const existing = entryByStu.get(student.id);
        next[student.id] = {
          checked: existing?.checked ?? false,
          points: existing?.points ?? 0,
          note: existing?.note ?? '',
        };
      }
      draftEntriesRef.current = next;
      setDraftEntries(next);
      setDirtyEntries(false);
      return;
    }

    setDraftEntries((prev) => {
      const merged: Record<string, DraftChecklistRow> = {};
      for (const { student } of sortedRoster) {
        const cur = prev[student.id];
        if (cur) {
          merged[student.id] = {
            ...cur,
            points: activeCustomChecklist.hasPoints
              ? clampChecklistPoints(cur.points, activeCustomChecklist.maxPoints)
              : 0,
          };
        } else {
          const existing = entryByStu.get(student.id);
          merged[student.id] = {
            checked: existing?.checked ?? false,
            points: existing?.points ?? 0,
            note: existing?.note ?? '',
          };
        }
      }
      draftEntriesRef.current = merged;
      return merged;
    });
  }, [
    detail.classAssignment.id,
    activeCustomChecklist,
    checklistEntries,
    sortedRoster,
  ]);

  const filteredRoster = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sortedRoster;
    return sortedRoster.filter(
      ({ enrollment, student }) =>
        student.fullName.toLowerCase().includes(q) ||
        student.identifier.toLowerCase().includes(q) ||
        String(enrollment.masterlistNo).includes(q)
    );
  }, [sortedRoster, searchQuery]);

  const studentIds = useMemo(
    () => sortedRoster.map(({ student }) => student.id),
    [sortedRoster]
  );

  const permitTotals = useMemo(
    () => countPeriodPermitTotals(studentIds, incMap),
    [studentIds, incMap]
  );

  const customSummaries = useMemo(() => {
    const map = new Map<string, ReturnType<typeof summarizeChecklist>>();
    for (const chk of checklists) {
      map.set(chk.id, summarizeChecklist(chk, checklistEntries, studentIds));
    }
    return map;
  }, [checklists, checklistEntries, studentIds]);

  const openCreateModal = () => {
    setEditingChecklist(null);
    setFormTitle('');
    setFormDescription('');
    setFormPeriod('All');
    setFormHasPoints(false);
    setFormMaxPoints(10);
    setModalOpen(true);
  };

  const openEditModal = (chk: ClassChecklist) => {
    setEditingChecklist(chk);
    setFormTitle(chk.title);
    setFormDescription(chk.description);
    setFormPeriod(chk.period);
    setFormHasPoints(chk.hasPoints);
    setFormMaxPoints(chk.maxPoints > 0 ? chk.maxPoints : 10);
    setModalOpen(true);
  };

  const handleSubmitChecklistForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim()) return;
    setSubmittingForm(true);
    onNotify(null);
    try {
      if (editingChecklist) {
        const res = await api.updateChecklist(detail.classAssignment.id, editingChecklist.id, {
          title: formTitle.trim(),
          description: formDescription.trim(),
          period: formPeriod,
          hasPoints: formHasPoints,
          maxPoints: formHasPoints ? Number(formMaxPoints) || 10 : 0,
        });
        await onReloadDetail(detail.classAssignment.id);
        setModalOpen(false);
        onNotify({
          tone: 'success',
          text: `Updated checklist "${res.checklist.title}".`,
        });
      } else {
        const res = await api.createChecklist(detail.classAssignment.id, {
          title: formTitle.trim(),
          description: formDescription.trim(),
          period: formPeriod,
          hasPoints: formHasPoints,
          maxPoints: formHasPoints ? Number(formMaxPoints) || 10 : 0,
        });
        await onReloadDetail(detail.classAssignment.id);
        setActiveChecklistId(res.checklist.id);
        setModalOpen(false);
        onNotify({
          tone: 'success',
          text: `Created checklist "${res.checklist.title}".`,
        });
      }
    } catch (err) {
      onNotify({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to save checklist configuration.',
      });
    } finally {
      setSubmittingForm(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteChecklist) return;
    setDeletingChecklist(true);
    onNotify(null);
    try {
      await api.deleteChecklist(detail.classAssignment.id, confirmDeleteChecklist.id);
      const deletedTitle = confirmDeleteChecklist.title;
      setConfirmDeleteChecklist(null);
      setActiveChecklistId('permits');
      await onReloadDetail(detail.classAssignment.id);
      onNotify({
        tone: 'success',
        text: `Deleted checklist "${deletedTitle}".`,
      });
    } catch (err) {
      onNotify({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to delete checklist.',
      });
    } finally {
      setDeletingChecklist(false);
    }
  };

  const persistChecklistBatch = async (
    checklist: ClassChecklist,
    rowsMap: Record<string, DraftChecklistRow>,
    successMessage?: string
  ) => {
    setSavingEntries(true);
    try {
      const payload = sortedRoster.map(({ student }) => {
        const row = rowsMap[student.id] ?? { checked: false, points: 0, note: '' };
        return {
          studentId: student.id,
          checked: row.checked,
          points: checklist.hasPoints
            ? clampChecklistPoints(row.points, checklist.maxPoints)
            : 0,
          note: row.note,
        };
      });
      await api.saveChecklistEntries(detail.classAssignment.id, checklist.id, payload);
      await onReloadDetail(detail.classAssignment.id);
      setDirtyEntries(false);
      if (successMessage) {
        onNotify({ tone: 'success', text: successMessage });
      }
    } catch (err) {
      onNotify({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to save checklist entries.',
      });
    } finally {
      setSavingEntries(false);
    }
  };

  const handleToggleCustomRowCheck = async (studentId: string, checked: boolean) => {
    if (!activeCustomChecklist) return;
    const current = draftEntriesRef.current[studentId] ?? {
      checked: false,
      points: 0,
      note: '',
    };
    const updatedRow: DraftChecklistRow = {
      ...current,
      checked,
    };
    setDraftEntries((prev) => {
      const nextMap: Record<string, DraftChecklistRow> = {
        ...prev,
        [studentId]: {
          ...(prev[studentId] ?? current),
          checked,
        },
      };
      draftEntriesRef.current = nextMap;
      return nextMap;
    });
    try {
      await api.saveChecklistEntries(detail.classAssignment.id, activeCustomChecklist.id, [
        {
          studentId,
          checked: updatedRow.checked,
          points: activeCustomChecklist.hasPoints
            ? clampChecklistPoints(updatedRow.points, activeCustomChecklist.maxPoints)
            : 0,
          note: updatedRow.note,
        },
      ]);
      await onReloadDetail(detail.classAssignment.id);
    } catch (err) {
      onNotify({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update checklist status.',
      });
    }
  };

  const handleBulkCustomCheck = async (checked: boolean) => {
    if (!activeCustomChecklist) return;
    const nextMap: Record<string, DraftChecklistRow> = {};
    for (const { student } of sortedRoster) {
      const cur = draftEntries[student.id] ?? { checked: false, points: 0, note: '' };
      nextMap[student.id] = { ...cur, checked };
    }
    setDraftEntries(nextMap);
    await persistChecklistBatch(
      activeCustomChecklist,
      nextMap,
      checked
        ? `Marked all students completed for "${activeCustomChecklist.title}".`
        : `Cleared completion checks for "${activeCustomChecklist.title}".`
    );
  };

  const handleAwardMaxToChecked = async () => {
    if (!activeCustomChecklist || !activeCustomChecklist.hasPoints) return;
    const nextMap: Record<string, DraftChecklistRow> = {};
    for (const { student } of sortedRoster) {
      const cur = draftEntries[student.id] ?? { checked: false, points: 0, note: '' };
      nextMap[student.id] = {
        ...cur,
        points: cur.checked ? activeCustomChecklist.maxPoints : cur.points,
      };
    }
    setDraftEntries(nextMap);
    await persistChecklistBatch(
      activeCustomChecklist,
      nextMap,
      `Awarded ${activeCustomChecklist.maxPoints} pts to all checked students.`
    );
  };

  const activeDraftSummary = useMemo(() => {
    if (!activeCustomChecklist) return null;
    const list: ClassChecklistEntry[] = sortedRoster.map(({ student }) => {
      const d = draftEntries[student.id];
      return {
        checklistId: activeCustomChecklist.id,
        studentId: student.id,
        checked: d?.checked ?? false,
        points: d?.points ?? 0,
        note: d?.note ?? '',
        updatedAt: '',
      };
    });
    return summarizeChecklist(activeCustomChecklist, list, studentIds);
  }, [activeCustomChecklist, draftEntries, sortedRoster, studentIds]);

  return (
    <div className="space-y-4">
      {focusedBanner}

      {/* Top Checklist Switcher & Add Requirement Button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveChecklistId('permits')}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeChecklistId === 'permits'
                ? 'border-blue-900 bg-blue-900 text-white dark:border-blue-700 dark:bg-blue-700'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            <span>Permits</span>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${
                activeChecklistId === 'permits'
                  ? 'bg-blue-800 text-blue-100'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              Prelim - Final
            </span>
          </button>

          {checklists.map((chk) => {
            const isActive = activeChecklistId === chk.id;
            const stats = customSummaries.get(chk.id);
            return (
              <button
                key={chk.id}
                type="button"
                onClick={() => setActiveChecklistId(chk.id)}
                className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'border-blue-900 bg-blue-900 text-white dark:border-blue-700 dark:bg-blue-700'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                <CheckSquare className="h-3.5 w-3.5" />
                <span>{chk.title}</span>
                {chk.period !== 'All' && (
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] ${
                      isActive ? 'bg-blue-800 text-blue-100' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {chk.period}
                  </span>
                )}
                {chk.hasPoints && (
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${
                      isActive ? 'bg-blue-800 text-blue-100' : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200'
                    }`}
                  >
                    {chk.maxPoints} pts
                  </span>
                )}
                <span
                  className={`text-[10px] font-mono tabular-nums ${
                    isActive ? 'text-blue-200' : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {stats ? `${stats.completedCount}/${stats.totalStudents}` : ''}
                </span>
              </button>
            );
          })}
        </div>

        <Button size="sm" onClick={openCreateModal}>
          <Plus className="h-3.5 w-3.5" />
          Add Checklist
        </Button>
      </div>

      {/* VIEW 1: PERMITS (Prelim to Final Exam Permits + Status) */}
      {activeChecklistId === 'permits' && (
        <Surface className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 py-3.5 sm:py-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Permits</h2>
                <StatusTag tone="info">Prelim - Final Exam Clearance</StatusTag>
                <StatusTag tone={permitTotals.incompleteCount > 0 ? 'warning' : 'success'}>
                  {permitTotals.incompleteCount} Incomplete - {permitTotals.passedCount} Passed
                  {permitTotals.failedCount > 0 ? ` - ${permitTotals.failedCount} Failed` : ''}
                  {permitTotals.droppedCount > 0 ? ` - ${permitTotals.droppedCount} Dropped` : ''}
                </StatusTag>
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Unchecked permits hide released period grades from students. Status defaults to INCOMPLETE and auto-updates from Gradebook remarks once Prelim-Final are all checked.
              </p>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400 pointer-events-none" />
              <Input
                placeholder="Search student name or ID..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 pr-7 py-1.5 text-xs"
                aria-label="Search students in checklist"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label="Clear checklist search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {isMobile ? (
            <div className="divide-y divide-slate-200">
              {/* Bulk permit quick-toggles on mobile */}
              <div className="bg-slate-50/70 px-4 py-3 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Bulk Permit Clearance
                </div>
                <div className="grid grid-cols-2 min-[380px]:grid-cols-3 gap-1.5">
                  {GRADING_PERIODS.map((period) => {
                    const count = permitTotals.perPeriod[period];
                    const total = permitTotals.totalStudents;
                    const allChecked = total > 0 && count === total;
                    return (
                      <button
                        key={period}
                        type="button"
                        onClick={() => onBulkPeriodPermits(period, !allChecked)}
                        className="flex items-center justify-between gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-[11px] font-medium text-slate-800 hover:bg-slate-100 cursor-pointer"
                      >
                        <span className="truncate">{period}</span>
                        <span className="font-mono tabular-nums text-[10px] text-blue-900">
                          {allChecked ? 'Clear' : `${count}/${total}`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {filteredRoster.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-slate-500">
                  No students match your search.
                </div>
              ) : (
                filteredRoster.map(({ enrollment, student }) => {
                  const inc = incMap[student.id];
                  const permits = resolveIncPermits(inc);
                  const flagInfo = flaggedStudentMap.get(student.id);
                  const isFocused = focusedFlaggedTarget?.studentId === student.id;
                  const currentStatus: IncStatus = inc?.incStatus ?? 'INCOMPLETE';
                  const selectTone =
                    currentStatus === 'PASSED'
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900 font-medium'
                      : currentStatus === 'INCOMPLETE'
                        ? 'border-amber-300 bg-amber-50 text-amber-900 font-medium'
                        : 'border-red-300 bg-red-50 text-red-900 font-medium';
                  return (
                    <div
                      key={student.id}
                      ref={(el) => {
                        if (isFocused) {
                          focusedRowRef.current = el as unknown as HTMLTableRowElement | null;
                        }
                      }}
                      data-flagged={flagInfo ? 'true' : 'false'}
                      data-focused-flagged={isFocused ? 'true' : 'false'}
                      className={`p-4 space-y-3 text-xs ${getFlaggedRowClass(student.id)}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 break-words">
                            <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500 mr-1.5">
                              #{enrollment.masterlistNo}
                            </span>
                            {flagInfo && onInspectFlagged ? (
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
                          {flagInfo && (
                            <div className="mt-1">
                              <FlaggedBadge
                                riskLevel={flagInfo.riskLevel}
                                reasons={flagInfo.reasons}
                                studentName={student.fullName}
                                onClick={
                                  onInspectFlagged
                                    ? () => onInspectFlagged(student.id)
                                    : undefined
                                }
                              />
                              {flagInfo.reasons.length > 0 && (
                                <div className="mt-1 text-[11px] font-normal text-slate-600 dark:text-slate-300 leading-snug">
                                  {flagInfo.reasons[0]}
                                  {flagInfo.reasons.length > 1
                                    ? ` (+${flagInfo.reasons.length - 1} more)`
                                    : ''}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                        <select
                          aria-label={`Status for ${student.fullName}`}
                          value={currentStatus}
                          onChange={(e) =>
                            onUpdateInc(student.id, {
                              incStatus: e.target.value as IncStatus,
                            })
                          }
                          className={`rounded border px-2 py-1.5 text-xs shrink-0 ${selectTone}`}
                        >
                          <option value="INCOMPLETE">INCOMPLETE</option>
                          <option value="PASSED">PASSED</option>
                          <option value="FAILED">FAILED</option>
                          <option value="DROPPED">DROPPED</option>
                        </select>
                      </div>

                      <div className="grid grid-cols-3 min-[360px]:grid-cols-5 gap-1.5">
                        {GRADING_PERIODS.map((period) => (
                          <label
                            key={period}
                            className={`flex flex-col items-center justify-center gap-1 rounded-lg border px-1.5 py-2 text-[10px] font-medium cursor-pointer transition-colors ${
                              permits[period]
                                ? 'border-blue-300 bg-blue-50/70 text-blue-950'
                                : 'border-slate-200 bg-white text-slate-600'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={permits[period]}
                              onChange={(e) =>
                                onUpdateInc(student.id, {
                                  permits: {
                                    ...permits,
                                    [period]: e.target.checked,
                                  },
                                })
                              }
                              aria-label={`${period} permit for ${student.fullName}`}
                              className="h-4 w-4 rounded border-slate-300 text-blue-900 cursor-pointer"
                            />
                            <span className="truncate">{period}</span>
                          </label>
                        ))}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 border-t border-slate-100 items-end">
                        <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={inc?.completionStatus ?? false}
                            onChange={(e) =>
                              onUpdateInc(student.id, {
                                completionStatus: e.target.checked,
                              })
                            }
                            aria-label={`Completion status for ${student.fullName}`}
                            className="h-4 w-4 rounded border-slate-300 text-blue-900 cursor-pointer"
                          />
                          <span className="text-[11px] font-medium text-slate-700">
                            Complied
                          </span>
                        </label>
                        <div>
                          <label className="block text-[10px] text-slate-500 mb-0.5">
                            Final Adj
                          </label>
                          <input
                            type="number"
                            step="0.5"
                            aria-label={`Final adjustment for ${student.fullName}`}
                            value={inc?.finalAdjustment ?? 0}
                            onChange={(e) =>
                              onUpdateInc(student.id, {
                                finalAdjustment: Number(e.target.value) || 0,
                              })
                            }
                            className="h-9 w-full rounded border border-slate-300 bg-white px-2 text-right font-mono tabular-nums text-xs"
                          />
                        </div>
                        <div className="col-span-2">
                          <label className="block text-[10px] text-slate-500 mb-0.5">
                            Date Complied
                          </label>
                          <input
                            type="date"
                            aria-label={`Date complied for ${student.fullName}`}
                            value={inc?.dateComplied ?? ''}
                            onChange={(e) =>
                              onUpdateInc(student.id, { dateComplied: e.target.value })
                            }
                            className="h-9 w-full rounded border border-slate-300 bg-white px-2 text-xs font-mono"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700 whitespace-nowrap">
                <tr>
                  <th className="px-3 py-2.5 font-medium">#</th>
                  <th className="px-3 py-2.5 font-medium min-w-[190px]">Student Name</th>
                  {GRADING_PERIODS.map((period) => {
                    const count = permitTotals.perPeriod[period];
                    const total = permitTotals.totalStudents;
                    const allChecked = total > 0 && count === total;
                    return (
                      <th key={period} className="px-2.5 py-2 font-medium text-center">
                        <div className="flex flex-col items-center gap-0.5">
                          <span>{period} Permit</span>
                          <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            <span>
                              {count}/{total}
                            </span>
                            <button
                              type="button"
                              onClick={() => onBulkPeriodPermits(period, !allChecked)}
                              title={
                                allChecked
                                  ? `Uncheck all ${period} permits`
                                  : `Check all ${period} permits`
                              }
                              className="rounded border border-slate-300 bg-white px-1.5 py-0.2 text-[10px] font-sans font-medium text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              {allChecked ? 'Clear' : 'All'}
                            </button>
                          </div>
                        </div>
                      </th>
                    );
                  })}
                  <th className="px-3 py-2.5 font-medium border-l border-slate-200 dark:border-slate-700">Status</th>
                  <th className="px-3 py-2.5 font-medium text-center">Complied</th>
                  <th className="px-3 py-2.5 font-medium">Date Complied</th>
                  <th className="px-3 py-2.5 font-medium text-right">Final Adj</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredRoster.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      No students match your search.
                    </td>
                  </tr>
                ) : (
                  filteredRoster.map(({ enrollment, student }) => {
                    const inc = incMap[student.id];
                    const permits = resolveIncPermits(inc);
                    const flagInfo = flaggedStudentMap.get(student.id);
                    const isFocused = focusedFlaggedTarget?.studentId === student.id;
                    return (
                      <tr
                        key={student.id}
                        ref={isFocused ? focusedRowRef : undefined}
                        data-flagged={flagInfo ? 'true' : 'false'}
                        data-focused-flagged={isFocused ? 'true' : 'false'}
                        className={getFlaggedRowClass(student.id)}
                      >
                        <td className="px-3 py-2.5 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {enrollment.masterlistNo}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                          <div className="flex items-center gap-1.5">
                            {flagInfo && onInspectFlagged ? (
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
                                onClick={
                                  onInspectFlagged
                                    ? () => onInspectFlagged(student.id)
                                    : undefined
                                }
                              />
                            )}
                          </div>
                          {flagInfo && flagInfo.reasons.length > 0 && (
                            <div className="mt-0.5 text-[10px] font-normal text-slate-600 dark:text-slate-300 truncate max-w-[260px]">
                              {flagInfo.reasons[0]}
                              {flagInfo.reasons.length > 1
                                ? ` (+${flagInfo.reasons.length - 1} more)`
                                : ''}
                            </div>
                          )}
                        </td>
                        {GRADING_PERIODS.map((period) => (
                          <td key={period} className="px-2.5 py-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={permits[period]}
                              onChange={(e) =>
                                onUpdateInc(student.id, {
                                  permits: {
                                    ...permits,
                                    [period]: e.target.checked,
                                  },
                                })
                              }
                              aria-label={`${period} permit for ${student.fullName}`}
                              className="h-4 w-4 rounded border-slate-300 text-blue-900 cursor-pointer"
                            />
                          </td>
                        ))}
                        <td className="px-3 py-2.5 border-l border-slate-200">
                          {(() => {
                            const currentStatus: IncStatus = inc?.incStatus ?? 'INCOMPLETE';
                            const selectTone =
                              currentStatus === 'PASSED'
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-900 font-medium'
                                : currentStatus === 'INCOMPLETE'
                                  ? 'border-amber-300 bg-amber-50 text-amber-900 font-medium'
                                  : 'border-red-300 bg-red-50 text-red-900 font-medium';
                            return (
                              <select
                                aria-label={`Status for ${student.fullName}`}
                                value={currentStatus}
                                onChange={(e) =>
                                  onUpdateInc(student.id, {
                                    incStatus: e.target.value as IncStatus,
                                  })
                                }
                                className={`rounded border px-2 py-1 text-xs ${selectTone}`}
                              >
                                <option value="INCOMPLETE">INCOMPLETE</option>
                                <option value="PASSED">PASSED</option>
                                <option value="FAILED">FAILED</option>
                                <option value="DROPPED">DROPPED</option>
                              </select>
                            );
                          })()}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={inc?.completionStatus ?? false}
                            onChange={(e) =>
                              onUpdateInc(student.id, {
                                completionStatus: e.target.checked,
                              })
                            }
                            aria-label={`Completion status for ${student.fullName}`}
                            className="h-4 w-4 rounded border-slate-300 text-blue-900 cursor-pointer"
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            type="date"
                            aria-label={`Date complied for ${student.fullName}`}
                            value={inc?.dateComplied ?? ''}
                            onChange={(e) =>
                              onUpdateInc(student.id, { dateComplied: e.target.value })
                            }
                            className="rounded border border-slate-300 px-2 py-1 text-xs font-mono"
                          />
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <input
                            type="number"
                            step="0.5"
                            aria-label={`Final adjustment for ${student.fullName}`}
                            value={inc?.finalAdjustment ?? 0}
                            onChange={(e) =>
                              onUpdateInc(student.id, {
                                finalAdjustment: Number(e.target.value) || 0,
                              })
                            }
                            className="w-16 rounded border border-slate-300 px-2 py-1 text-right font-mono tabular-nums"
                          />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          )}
        </Surface>
      )}

      {/* VIEW 2: CONFIGURABLE CUSTOM CHECKLIST (Books, Projects, Requirements + Optional Points) */}
      {activeCustomChecklist && (
        <Surface className="overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3.5 sm:gap-4 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 py-3.5 sm:py-4">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {activeCustomChecklist.title}
                </h2>
                <StatusTag tone="neutral">
                  {activeCustomChecklist.period === 'All'
                    ? 'All Periods'
                    : activeCustomChecklist.period}
                </StatusTag>
                <StatusTag tone={activeCustomChecklist.hasPoints ? 'success' : 'neutral'}>
                  {activeCustomChecklist.hasPoints
                    ? `Points Enabled - Max ${activeCustomChecklist.maxPoints}`
                    : 'Checkoff Only'}
                </StatusTag>
              </div>
              {activeCustomChecklist.description && (
                <p className="text-xs text-slate-500 dark:text-slate-400">{activeCustomChecklist.description}</p>
              )}
              {activeDraftSummary && (
                <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                  <span>
                    Completed:{' '}
                    <strong className="text-slate-900 dark:text-slate-100">
                      {activeDraftSummary.completedCount} / {activeDraftSummary.totalStudents}
                    </strong>{' '}
                    ({activeDraftSummary.completionRate}%)
                  </span>
                  {activeCustomChecklist.hasPoints && activeDraftSummary.averagePoints !== null && (
                    <span>
                      Class Avg Points:{' '}
                      <strong className="text-slate-900 dark:text-slate-100">
                        {activeDraftSummary.averagePoints} / {activeCustomChecklist.maxPoints}
                      </strong>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <Button
                size="sm"
                variant="outline"
                onClick={() => openEditModal(activeCustomChecklist)}
              >
                <Edit3 className="h-3.5 w-3.5" />
                Configure
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setConfirmDeleteChecklist(activeCustomChecklist)}
                className="text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/60"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  persistChecklistBatch(
                    activeCustomChecklist,
                    draftEntries,
                    `Saved entries for "${activeCustomChecklist.title}".`
                  )
                }
                disabled={!dirtyEntries || savingEntries}
              >
                <Save className="h-3.5 w-3.5" />
                {savingEntries ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          </div>

          {/* Search & Bulk Helpers */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-800/60 px-4 sm:px-5 py-2.5">
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400 pointer-events-none" />
              <Input
                placeholder="Search student name or ID..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 pr-7 py-1 text-xs"
                aria-label="Search students in custom checklist"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label="Clear custom checklist search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleBulkCustomCheck(true)}
                disabled={savingEntries}
              >
                <Check className="h-3.5 w-3.5" />
                Mark All Done
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleBulkCustomCheck(false)}
                disabled={savingEntries}
              >
                Clear All
              </Button>
              {activeCustomChecklist.hasPoints && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleAwardMaxToChecked}
                  disabled={savingEntries}
                >
                  <Award className="h-3.5 w-3.5" />
                  Award Max ({activeCustomChecklist.maxPoints}) to Checked
                </Button>
              )}
            </div>
          </div>

          {isMobile ? (
            <div className="divide-y divide-slate-100">
              {filteredRoster.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-slate-500">
                  No students match your search.
                </div>
              ) : (
                filteredRoster.map(({ enrollment, student }) => {
                  const row = draftEntries[student.id] ?? {
                    checked: false,
                    points: 0,
                    note: '',
                  };
                  const flagInfo = flaggedStudentMap.get(student.id);
                  const isFocused = focusedFlaggedTarget?.studentId === student.id;
                  return (
                    <div
                      key={student.id}
                      ref={isFocused ? focusedRowRef : undefined}
                      data-flagged={flagInfo ? 'true' : 'false'}
                      data-focused-flagged={isFocused ? 'true' : 'false'}
                      className={`p-4 space-y-2.5 text-xs ${getFlaggedRowClass(student.id)}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 break-words">
                            <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500 mr-1.5">
                              #{enrollment.masterlistNo}
                            </span>
                            {flagInfo && onInspectFlagged ? (
                              <button
                                type="button"
                                onClick={() => onInspectFlagged(student.id)}
                                className="text-left font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-900 dark:hover:text-sky-300 hover:underline decoration-red-400 underline-offset-2 cursor-pointer"
                              >
                                {student.fullName}
                              </button>
                            ) : (
                              student.fullName
                            )}
                          </div>
                          {flagInfo && (
                            <div className="mt-1">
                              <FlaggedBadge
                                riskLevel={flagInfo.riskLevel}
                                reasons={flagInfo.reasons}
                                studentName={student.fullName}
                                onClick={
                                  onInspectFlagged
                                    ? () => onInspectFlagged(student.id)
                                    : undefined
                                }
                              />
                              {flagInfo.reasons.length > 0 && (
                                <div className="mt-1 text-[11px] font-normal text-slate-600 dark:text-slate-300 leading-snug">
                                  {flagInfo.reasons[0]}
                                  {flagInfo.reasons.length > 1
                                    ? ` (+${flagInfo.reasons.length - 1} more)`
                                    : ''}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                        <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 cursor-pointer shrink-0">
                          <input
                            type="checkbox"
                            checked={row.checked}
                            onChange={(e) =>
                              handleToggleCustomRowCheck(student.id, e.target.checked)
                            }
                            aria-label={`${activeCustomChecklist.title} completed for ${student.fullName}`}
                            className="h-4 w-4 rounded border-slate-300 text-blue-900 cursor-pointer"
                          />
                          <StatusTag tone={row.checked ? 'success' : 'neutral'}>
                            {row.checked ? 'Completed' : 'Pending'}
                          </StatusTag>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 min-[380px]:grid-cols-[auto_1fr] gap-2 items-center">
                        {activeCustomChecklist.hasPoints && (
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-slate-500 whitespace-nowrap">
                              Points (/{activeCustomChecklist.maxPoints}):
                            </span>
                            <input
                              type="number"
                              min="0"
                              max={activeCustomChecklist.maxPoints}
                              step="0.5"
                              aria-label={`Points for ${student.fullName}`}
                              value={row.points}
                              onChange={(e) => {
                                const val = clampChecklistPoints(
                                  Number(e.target.value) || 0,
                                  activeCustomChecklist.maxPoints
                                );
                                setDraftEntries((prev) => ({
                                  ...prev,
                                  [student.id]: {
                                    ...(prev[student.id] ?? {
                                      checked: false,
                                      points: 0,
                                      note: '',
                                    }),
                                    points: val,
                                  },
                                }));
                                setDirtyEntries(true);
                              }}
                              className="h-9 w-24 rounded border border-slate-300 bg-white px-2 text-right font-mono tabular-nums"
                            />
                          </div>
                        )}
                        <input
                          type="text"
                          placeholder="Optional remarks..."
                          aria-label={`Remarks for ${student.fullName}`}
                          value={row.note}
                          onChange={(e) => {
                            const noteVal = e.target.value;
                            setDraftEntries((prev) => ({
                              ...prev,
                              [student.id]: {
                                ...(prev[student.id] ?? {
                                  checked: false,
                                  points: 0,
                                  note: '',
                                }),
                                note: noteVal,
                              },
                            }));
                            setDirtyEntries(true);
                          }}
                          className="h-9 w-full rounded border border-slate-300 bg-white px-2.5 text-xs"
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700 whitespace-nowrap">
                <tr>
                  <th className="px-4 py-2.5 font-medium">#</th>
                  <th className="px-4 py-2.5 font-medium min-w-[200px]">Student Name</th>
                  <th className="px-4 py-2.5 font-medium text-center">Completed</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  {activeCustomChecklist.hasPoints && (
                    <th className="px-4 py-2.5 font-medium text-right">
                      Points (/{activeCustomChecklist.maxPoints})
                    </th>
                  )}
                  <th className="px-4 py-2.5 font-medium min-w-[220px]">Remarks / Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredRoster.length === 0 ? (
                  <tr>
                    <td
                      colSpan={activeCustomChecklist.hasPoints ? 6 : 5}
                      className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400"
                    >
                      No students match your search.
                    </td>
                  </tr>
                ) : (
                  filteredRoster.map(({ enrollment, student }) => {
                    const row = draftEntries[student.id] ?? {
                      checked: false,
                      points: 0,
                      note: '',
                    };
                    const flagInfo = flaggedStudentMap.get(student.id);
                    const isFocused = focusedFlaggedTarget?.studentId === student.id;
                    return (
                      <tr
                        key={student.id}
                        ref={isFocused ? focusedRowRef : undefined}
                        data-flagged={flagInfo ? 'true' : 'false'}
                        data-focused-flagged={isFocused ? 'true' : 'false'}
                        className={getFlaggedRowClass(student.id)}
                      >
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {enrollment.masterlistNo}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                          <div className="flex items-center gap-1.5">
                            {flagInfo && onInspectFlagged ? (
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
                                onClick={
                                  onInspectFlagged
                                    ? () => onInspectFlagged(student.id)
                                    : undefined
                                }
                              />
                            )}
                          </div>
                          {flagInfo && flagInfo.reasons.length > 0 && (
                            <div className="mt-0.5 text-[10px] font-normal text-slate-600 dark:text-slate-300 truncate max-w-[260px]">
                              {flagInfo.reasons[0]}
                              {flagInfo.reasons.length > 1
                                ? ` (+${flagInfo.reasons.length - 1} more)`
                                : ''}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={row.checked}
                            onChange={(e) =>
                              handleToggleCustomRowCheck(student.id, e.target.checked)
                            }
                            aria-label={`${activeCustomChecklist.title} completed for ${student.fullName}`}
                            className="h-4 w-4 rounded border-slate-300 text-blue-900 cursor-pointer"
                          />
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusTag tone={row.checked ? 'success' : 'neutral'}>
                            {row.checked ? 'Completed' : 'Pending'}
                          </StatusTag>
                        </td>
                        {activeCustomChecklist.hasPoints && (
                          <td className="px-4 py-2.5 text-right">
                            <input
                              type="number"
                              min="0"
                              max={activeCustomChecklist.maxPoints}
                              step="0.5"
                              aria-label={`Points for ${student.fullName}`}
                              value={row.points}
                              onChange={(e) => {
                                const val = clampChecklistPoints(
                                  Number(e.target.value) || 0,
                                  activeCustomChecklist.maxPoints
                                );
                                setDraftEntries((prev) => ({
                                  ...prev,
                                  [student.id]: {
                                    ...(prev[student.id] ?? {
                                      checked: false,
                                      points: 0,
                                      note: '',
                                    }),
                                    points: val,
                                  },
                                }));
                                setDirtyEntries(true);
                              }}
                              className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-right font-mono tabular-nums"
                            />
                          </td>
                        )}
                        <td className="px-4 py-2.5">
                          <input
                            type="text"
                            placeholder="Optional remarks..."
                            aria-label={`Remarks for ${student.fullName}`}
                            value={row.note}
                            onChange={(e) => {
                              const noteVal = e.target.value;
                              setDraftEntries((prev) => ({
                                ...prev,
                                [student.id]: {
                                  ...(prev[student.id] ?? {
                                    checked: false,
                                    points: 0,
                                    note: '',
                                  }),
                                  note: noteVal,
                                },
                              }));
                              setDirtyEntries(true);
                            }}
                            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                          />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          )}
        </Surface>
      )}

      {/* Modal: Create or Configure Custom Checklist */}
      <Dialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingChecklist ? 'Configure Checklist' : 'Add Custom Checklist'}
        description="Track student requirements such as books, projects, or clearances with optional points."
      >
        <form onSubmit={handleSubmitChecklistForm} className="space-y-4">
          <div>
            <Label htmlFor="checklist-title-input">Checklist Name</Label>
            <Input
              id="checklist-title-input"
              required
              placeholder="e.g., Books, Capstone Project, Lab Manual"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
            />
          </div>

          <div>
            <Label htmlFor="checklist-desc-input">Description / Requirement Notes</Label>
            <Input
              id="checklist-desc-input"
              placeholder="Optional instructions or submission details"
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
            />
          </div>

          <div>
            <Label htmlFor="checklist-period-select">Grading Period Scope</Label>
            <Select
              id="checklist-period-select"
              value={formPeriod}
              onChange={(e) => setFormPeriod(e.target.value as GradingPeriod | 'All')}
            >
              <option value="All">All Periods (Whole Semester)</option>
              {GRADING_PERIODS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </Select>
          </div>

          <div className="rounded-lg border border-slate-200 p-3.5 space-y-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={formHasPoints}
                onChange={(e) => setFormHasPoints(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-900"
              />
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  Enable Points Scoring
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Include a numeric points column so you can grade or award points for this requirement.
                </div>
                <div className="mt-1 text-[11px] font-medium text-blue-800 dark:text-sky-300">
                  Awarded points automatically roll into the 30% Quizzes/Activities bucket in the Gradebook
                </div>
              </div>
            </label>

            {formHasPoints && (
              <div>
                <Label htmlFor="checklist-max-points-input">Maximum Points</Label>
                <Input
                  id="checklist-max-points-input"
                  type="number"
                  min="1"
                  max="1000"
                  required
                  value={formMaxPoints}
                  onChange={(e) => setFormMaxPoints(Math.max(1, Number(e.target.value) || 1))}
                />
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submittingForm || !formTitle.trim()}>
              {submittingForm
                ? 'Saving...'
                : editingChecklist
                  ? 'Save Configuration'
                  : 'Create Checklist'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Modal: Confirm Delete Custom Checklist */}
      <Dialog
        open={Boolean(confirmDeleteChecklist)}
        onClose={() => setConfirmDeleteChecklist(null)}
        title="Delete Custom Checklist"
        description={
          confirmDeleteChecklist
            ? `Delete "${confirmDeleteChecklist.title}" and all student checkoffs/points recorded in it?`
            : undefined
        }
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="outline"
            onClick={() => setConfirmDeleteChecklist(null)}
            disabled={deletingChecklist}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={handleConfirmDelete}
            disabled={deletingChecklist}
          >
            {deletingChecklist ? 'Deleting...' : 'Delete Checklist'}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
