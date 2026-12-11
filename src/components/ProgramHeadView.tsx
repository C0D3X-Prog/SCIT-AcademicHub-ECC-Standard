import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  Eye,
  Plus,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import {
  api,
  ClassDetailResponse,
  EnrichedClass,
  EnrichedRoomScheduleRequest,
  isAbortError,
} from '../lib/api';
import {
  analyzeClass,
  getClassFlaggedCounts,
  isStudentFlagged,
  WorkspaceAnalyticsPayload,
} from '../lib/analytics';
import { buildClassChecklistBucketIndex, isEnrollmentDropped } from '../lib/checklist';
import { ParsedBulkRow } from '../lib/excel';
import {
  computeStudentRecordSummary,
  deriveComponentPolicyFromRubric,
  resolveDepartmentWeights,
  validateWeightsSum,
} from '../lib/grading';
import { HistoryRecordsPayload } from '../lib/history';
import { StudentLocationRecord } from '../lib/studentLookup';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { useIsMobile } from '../lib/useMediaQuery';
import { formatRoleLabel } from '../lib/utils';
import {
  AuditLog,
  Department,
  GRADING_PERIODS,
  GradingRubricCategory,
  GradingRubricItem,
  PeriodWeights,
  Room,
  Section,
  Subject,
  SystemSettings,
  UserAccount,
} from '../types/academic';
import { GradeDistributionBars, MetricBar, PeriodPerformanceChart } from './AnalyticsVisuals';
import { BulkImportModal } from './BulkImportModal';
import { FlaggedBadge } from './FlaggedBadge';
import { ProgramHeadScheduleSection } from './ProgramHeadScheduleSection';
import { AuditLogsSection } from './AuditLogsSection';
import { HistoryLogsSection } from './HistoryLogsSection';
import { StudentLocationDialog } from './StudentLocationDialog';
import {
  AppNotification,
  Button,
  Dialog,
  Input,
  Label,
  NotificationBanner,
  Select,
  StatusTag,
  Surface,
} from './ui/primitives';

export type ProgramHeadTab = 'overview' | 'teachers' | 'students' | 'assignments' | 'weights' | 'records' | 'history' | 'audit';

export function ProgramHeadView({
  user,
  departments,
  settings,
  activeTab,
  onTabChange,
  onDepartmentsUpdated,
}: {
  user: UserAccount;
  departments: Department[];
  settings: SystemSettings;
  activeTab: ProgramHeadTab;
  onTabChange: (tab: ProgramHeadTab) => void;
  onDepartmentsUpdated?: (departments: Department[]) => void;
}) {
  const isMobile = useIsMobile();
  const myDept = departments.find((d) => d.id === user.departmentId);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [scheduleSections, setScheduleSections] = useState<Section[]>([]);
  const [scheduleTeachers, setScheduleTeachers] = useState<UserAccount[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [campusRooms, setCampusRooms] = useState<Room[]>([]);
  const [classes, setClasses] = useState<EnrichedClass[]>([]);
  const [campusClasses, setCampusClasses] = useState<EnrichedClass[]>([]);
  const [incomingRoomRequests, setIncomingRoomRequests] = useState<EnrichedRoomScheduleRequest[]>([]);
  const [outgoingRoomRequests, setOutgoingRoomRequests] = useState<EnrichedRoomScheduleRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<AppNotification | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Create/Edit User modal
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [userModalRole, setUserModalRole] = useState<'teacher' | 'student'>('teacher');
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [formFullName, setFormFullName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formIdentifier, setFormIdentifier] = useState('');
  const [formYearLevel, setFormYearLevel] = useState(1);
  const [formRfid, setFormRfid] = useState('');

  // Bulk import modal
  const [bulkMode, setBulkMode] = useState<'teacher' | 'student' | null>(null);

  // Selected teacher or campus-room matrix view
  const [scheduleViewFilter, setScheduleViewFilter] = useState('teacher:all');

  // Read-only class detail modal & student locator modal
  const [inspectDetail, setInspectDetail] = useState<ClassDetailResponse | null>(null);
  const [inspectFilter, setInspectFilter] = useState<'all' | 'flagged'>('all');
  const [analytics, setAnalytics] = useState<WorkspaceAnalyticsPayload | null>(null);
  const [historyData, setHistoryData] = useState<HistoryRecordsPayload | null>(null);
  const [studentLocationMap, setStudentLocationMap] = useState<Record<string, StudentLocationRecord>>({});
  const [locatorOpen, setLocatorOpen] = useState(false);
  const [locatorStudentId, setLocatorStudentId] = useState<string | null>(null);

  // Department-wide grading rubric & period weights
  const initialDeptWeights = resolveDepartmentWeights(myDept, settings);
  const [deptRubric, setDeptRubric] = useState<GradingRubricItem[]>(
    initialDeptWeights.gradingRubric
  );
  const [deptPeriodWeights, setDeptPeriodWeights] = useState<PeriodWeights>(
    initialDeptWeights.periodWeights
  );
  const [savingDeptWeights, setSavingDeptWeights] = useState(false);

  useEffect(() => {
    const resolved = resolveDepartmentWeights(myDept, settings);
    setDeptRubric(resolved.gradingRubric);
    setDeptPeriodWeights(resolved.periodWeights);
  }, [myDept, settings]);

  const loadAll = async (signal?: AbortSignal) => {
    const [uRes, catRes, clsRes, roomSchedRes, roomReqRes, logRes, anRes, histRes, locRes] = await Promise.all([
      api.getUsers(undefined, { signal }),
      api.getCatalog({ signal }),
      api.getClasses({ signal }),
      api.getRoomSchedules({ signal }),
      api.getRoomRequests({ signal }),
      api.getAuditLogs({ signal }),
      api.getAnalytics({ signal }).catch((err) => {
        if (isAbortError(err)) throw err;
        return null;
      }),
      api.getHistoryRecords({ signal }).catch((err) => {
        if (isAbortError(err)) throw err;
        return null;
      }),
      api.getStudentLocations(undefined, { signal }).catch((err) => {
        if (isAbortError(err)) throw err;
        return null;
      }),
    ]);
    if (signal?.aborted) return;
    setUsers(uRes.users);
    setSubjects(catRes.subjects);
    setSections(catRes.sections);
    setScheduleSections(catRes.scheduleSections);
    setScheduleTeachers(catRes.scheduleTeachers);
    setRooms(catRes.rooms);
    setCampusRooms(catRes.campusRooms ?? catRes.rooms);
    setClasses(clsRes.classes);
    setCampusClasses(roomSchedRes.classes);
    setIncomingRoomRequests(roomReqRes.incoming);
    setOutgoingRoomRequests(roomReqRes.outgoing);
    setAuditLogs(logRes.auditLogs);
    if (anRes) setAnalytics(anRes);
    if (histRes) setHistoryData(histRes);
    if (locRes) {
      const nextMap: Record<string, StudentLocationRecord> = {};
      for (const item of locRes.locations) {
        nextMap[item.studentId] = item;
      }
      setStudentLocationMap(nextMap);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    loadAll(controller.signal)
      .catch((err) => {
        if (isAbortError(err)) return;
        setBanner({
          tone: 'danger',
          text: err instanceof Error ? err.message : 'Failed to load department workspace.',
        });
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

  const teachers = useMemo(() => users.filter((u) => u.role === 'teacher'), [users]);
  const students = useMemo(() => users.filter((u) => u.role === 'student'), [users]);
  const debouncedSearchQuery = useDebouncedValue(searchQuery, 200);

  const visibleUsers = useMemo(() => {
    const source = activeTab === 'teachers' ? teachers : students;
    const q = debouncedSearchQuery.trim().toLowerCase();
    if (!q) return source;
    return source.filter(
      (u) =>
        u.fullName.toLowerCase().includes(q) ||
        u.identifier.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.rfid ?? '').toLowerCase().includes(q)
    );
  }, [activeTab, teachers, students, debouncedSearchQuery]);

  const activeTeacherCount = useMemo(
    () => teachers.filter((t) => t.active).length,
    [teachers]
  );
  const activeStudentCount = useMemo(
    () => students.filter((s) => s.active).length,
    [students]
  );
  const releasedSheetsCount = useMemo(
    () =>
      classes.reduce(
        (sum, c) => sum + GRADING_PERIODS.filter((p) => c.releases[p]).length,
        0
      ),
    [classes]
  );

  const openCreateUser = (role: 'teacher' | 'student') => {
    setEditingUser(null);
    setUserModalRole(role);
    setFormFullName('');
    setFormEmail('');
    setFormIdentifier('');
    setFormYearLevel(1);
    setFormRfid('');
    setUserModalOpen(true);
  };

  const openEditUser = (u: UserAccount) => {
    setEditingUser(u);
    setUserModalRole(u.role === 'teacher' ? 'teacher' : 'student');
    setFormFullName(u.fullName);
    setFormEmail(u.email);
    setFormIdentifier(u.identifier);
    setFormYearLevel(u.yearLevel ?? 1);
    setFormRfid(u.rfid ?? '');
    setUserModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const normalizedRfid = formRfid.trim() ? formRfid.trim() : null;
      if (editingUser) {
        await api.updateUser(editingUser.id, {
          fullName: formFullName,
          email: formEmail,
          identifier: formIdentifier,
          ...(userModalRole === 'student'
            ? { yearLevel: formYearLevel, rfid: normalizedRfid }
            : {}),
        });
        setBanner({ tone: 'success', text: `Updated ${formFullName}.` });
      } else {
        await api.createUser({
          fullName: formFullName,
          email: formEmail,
          identifier: formIdentifier,
          role: userModalRole,
          departmentId: user.departmentId,
          ...(userModalRole === 'student'
            ? { yearLevel: formYearLevel, rfid: normalizedRfid }
            : {}),
        });
        setBanner({
          tone: 'success',
          text: `Created ${formatRoleLabel(userModalRole)} account for ${formFullName}.`,
        });
      }
      setUserModalOpen(false);
      await loadAll();
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to save account.',
      });
    }
  };

  const handleToggleActive = async (target: UserAccount) => {
    try {
      await api.updateUser(target.id, { active: !target.active });
      await loadAll();
      setBanner({
        tone: 'success',
        text: `${target.fullName} is now ${!target.active ? 'Active' : 'Deactivated'}.`,
      });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update status.',
      });
    }
  };

  const handleBulkImport = async (rows: ParsedBulkRow[]) => {
    if (!bulkMode) return { importedCount: 0, skipped: [] };
    const res = await api.bulkImportUsers({
      role: bulkMode,
      departmentId: user.departmentId ?? undefined,
      rows: rows.map((r) => ({
        identifier: r.identifier,
        fullName: r.fullName,
        email: r.email,
        ...(bulkMode === 'student'
          ? { course: r.course, yearLevel: r.yearLevel, rfid: r.rfid ?? null }
          : {}),
      })),
    });
    await loadAll();
    return {
      importedCount: res.created.length,
      skipped: res.skipped.map((s) => ({ identifier: s.identifier, reason: s.reason })),
    };
  };

  const handleInspectClass = async (
    classId: string,
    initialFilter: 'all' | 'flagged' = 'all'
  ) => {
    try {
      const detail = await api.getClassDetail(classId);
      setInspectFilter(initialFilter);
      setInspectDetail(detail);
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Unable to load class record.',
      });
    }
  };

  const handleAddRubricItem = () => {
    setDeptRubric((prev) => [
      ...prev,
      {
        id: `rub-${Date.now().toString(36)}-${prev.length + 1}`,
        name: '',
        category: 'qa',
        weight: 0,
        description: '',
      },
    ]);
  };

  const handleUpdateRubricItem = (
    id: string,
    patch: Partial<GradingRubricItem>
  ) => {
    setDeptRubric((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const handleDeleteRubricItem = (id: string) => {
    setDeptRubric((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((item) => item.id !== id);
    });
  };

  const handleSaveDepartmentWeights = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!myDept) return;

    if (deptRubric.length === 0) {
      setBanner({
        tone: 'danger',
        text: 'Add at least one grading rubric component.',
      });
      return;
    }

    const cleanedRubric: GradingRubricItem[] = deptRubric.map((item) => ({
      id: item.id,
      name: item.name.trim(),
      category: item.category,
      weight: Math.max(0, Math.min(100, Number(item.weight) || 0)),
      description: item.description?.trim() ?? '',
    }));

    if (cleanedRubric.some((item) => !item.name)) {
      setBanner({
        tone: 'danger',
        text: 'Every grading rubric component must have a name.',
      });
      return;
    }

    if (!validateWeightsSum(cleanedRubric.map((item) => item.weight))) {
      setBanner({
        tone: 'danger',
        text: 'Grading rubric component weights must sum to exactly 100%.',
      });
      return;
    }
    if (!validateWeightsSum(GRADING_PERIODS.map((p) => deptPeriodWeights[p]))) {
      setBanner({
        tone: 'danger',
        text: 'Grading period weights must sum to exactly 100%.',
      });
      return;
    }

    setSavingDeptWeights(true);
    setBanner(null);
    try {
      const derived = deriveComponentPolicyFromRubric(cleanedRubric);
      const res = await api.updateDepartmentWeights(myDept.id, {
        gradingRubric: cleanedRubric,
        componentWeights: derived.componentWeights,
        componentLabels: derived.componentLabels,
        periodWeights: deptPeriodWeights,
      });
      onDepartmentsUpdated?.(res.departments);
      await loadAll();
      setBanner({
        tone: 'success',
        text: `Saved ${myDept.code} grading rubric (${cleanedRubric.map((r) => `${r.name} ${r.weight}%`).join(' · ')}) and synced ${res.updatedClassCount} class(es).`,
      });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to save department grading rubric.',
      });
    } finally {
      setSavingDeptWeights(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-xl border border-slate-200 bg-white animate-pulse" />
        <div className="h-72 rounded-xl border border-slate-200 bg-white animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          {myDept?.name ?? 'Department'} Administration
        </h1>
        <p className="mt-1 text-sm leading-snug text-slate-600 dark:text-slate-300">
          Program Head: {user.fullName} · Scoped strictly to {myDept?.code}
        </p>
      </div>

      <NotificationBanner notification={banner} onDismiss={() => setBanner(null)} />

      {activeTab === 'overview' && (
        <div className="space-y-6" data-testid="program-head-analytics">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
            <Surface className="p-4 sm:p-5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Department Mean Standing</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {analytics?.summary.averageGrade !== null && analytics?.summary.averageGrade !== undefined
                  ? analytics.summary.averageGrade.toFixed(2)
                  : '-'}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {analytics?.summary.passRate !== null && analytics?.summary.passRate !== undefined
                  ? `${analytics.summary.passRate.toFixed(1)}% pass rate`
                  : `${classes.length} active classes`}
              </div>
            </Surface>
            <Surface className="p-4 sm:p-5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Department Attendance Rate</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {analytics?.summary.averageAttendanceRate !== null &&
                analytics?.summary.averageAttendanceRate !== undefined
                  ? `${analytics.summary.averageAttendanceRate.toFixed(1)}%`
                  : '-'}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {activeStudentCount} active students - {activeTeacherCount} faculty
              </div>
            </Surface>
            <Surface className="p-4 sm:p-5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Flagged At-Risk Enrollments</div>
              <div
                className={`mt-2 text-2xl font-bold font-mono tabular-nums ${
                  (analytics?.summary.flaggedTotalCount ?? 0) > 0
                    ? 'text-red-700 dark:text-red-300'
                    : 'text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {analytics?.summary.flaggedTotalCount ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {analytics?.summary.excessiveAbsenceCount ?? 0} excessive absences -{' '}
                {analytics?.summary.lowGradeTotalCount ?? 0} low/borderline standing
              </div>
            </Surface>
            <Surface className="p-4 sm:p-5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Period Release Compliance</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {analytics ? `${analytics.summary.releaseCompletionRate.toFixed(0)}%` : '0%'}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {releasedSheetsCount} / {classes.length * 5} sheets published
              </div>
            </Surface>
          </div>

          {analytics && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch">
              <Surface className="lg:col-span-7 p-4 sm:p-5 flex flex-col justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {myDept?.code} Period Performance Trend
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Department-wide mean grade per grading period against passing threshold ({analytics.passingGrade}).
                  </p>
                </div>
                <div className="mt-4">
                  <PeriodPerformanceChart
                    trends={analytics.periodTrends}
                    passingGrade={analytics.passingGrade}
                  />
                </div>
              </Surface>

              <Surface className="lg:col-span-5 p-4 sm:p-5">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {myDept?.code} Grade Distribution
                </h2>
                <p className="mt-0.5 mb-4 text-xs text-slate-500 dark:text-slate-400">
                  Student standing spread across {analytics.summary.totalEnrollments} class enrollments.
                </p>
                <GradeDistributionBars bands={analytics.gradeBands} />
              </Surface>
            </div>
          )}

          <Surface className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 py-3.5">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {myDept?.code} Class Analytics & Risk Matrix
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Per-class academic standing, attendance, and clickable At Risk counts.
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={() => onTabChange('assignments')}>
                Manage Schedules
              </Button>
            </div>
            {isMobile ? (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {(analytics?.classes ?? []).length === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No scheduled classes in {myDept?.code} yet.
                  </div>
                ) : (
                  (analytics?.classes ?? []).map((c) => {
                    const counts = getClassFlaggedCounts(c);
                    return (
                      <div key={c.classId} className="p-4 space-y-3 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {c.subjectCode} - {c.sectionName}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {c.roomName} - {c.scheduleSlot}
                            </div>
                            <div className="text-[11px] text-slate-700 dark:text-slate-300 mt-0.5">{c.teacherName}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleInspectClass(
                                c.classId,
                                counts.flaggedCount > 0 ? 'flagged' : 'all'
                              )
                            }
                            aria-label={`Inspect ${counts.flaggedCount > 0 ? 'flagged students' : 'class roster'} in ${c.subjectCode} - ${c.sectionName}`}
                            className="cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-blue-700 dark:focus-visible:outline-sky-400 hover:brightness-95 dark:hover:brightness-110 transition"
                          >
                            {counts.flaggedCount > 0 ? (
                              <StatusTag tone="warning">
                                {counts.flaggedCount} ({counts.excessiveAbsenceCount} abs / {counts.lowGradeCount} low)
                              </StatusTag>
                            ) : (
                              <StatusTag tone="success">0 At Risk</StatusTag>
                            )}
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/70 p-2.5">
                          <div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">Roster / Mean</div>
                            <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                              {c.enrolledCount} - {c.averageStanding !== null ? c.averageStanding.toFixed(2) : '-'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">Attendance</div>
                            <div className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                              {c.averageAttendanceRate !== null
                                ? `${c.averageAttendanceRate.toFixed(1)}%`
                                : '-'}
                            </div>
                          </div>
                          <div className="col-span-2 flex items-center justify-between gap-2">
                            <span className="text-[10px] text-slate-500 dark:text-slate-400">Pass Rate</span>
                            <MetricBar
                              value={c.passRate}
                              tone={
                                c.passRate === null
                                  ? 'info'
                                  : c.passRate >= 80
                                    ? 'success'
                                    : c.passRate >= 65
                                      ? 'warning'
                                      : 'danger'
                              }
                            />
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            {counts.excessiveAbsenceCount} abs / {counts.lowGradeCount} low
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleInspectClass(c.classId, 'all')}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Inspect
                          </Button>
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
                      <th className="px-4 py-2.5 font-medium">Subject & Section</th>
                      <th className="px-4 py-2.5 font-medium">Instructor</th>
                      <th className="px-4 py-2.5 font-medium text-right">Roster</th>
                      <th className="px-4 py-2.5 font-medium text-right">Mean Grade</th>
                      <th className="px-4 py-2.5 font-medium text-right">Pass Rate</th>
                      <th className="px-4 py-2.5 font-medium text-right">Attendance</th>
                      <th className="px-4 py-2.5 font-medium text-right">At Risk</th>
                      <th className="px-4 py-2.5 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(analytics?.classes ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                          No scheduled classes in {myDept?.code} yet.
                        </td>
                      </tr>
                    ) : (
                      (analytics?.classes ?? []).map((c) => {
                        const counts = getClassFlaggedCounts(c);
                        return (
                        <tr key={c.classId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {c.subjectCode} - {c.sectionName}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {c.roomName} - {c.scheduleSlot}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-slate-800 dark:text-slate-200">{c.teacherName}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {c.enrolledCount}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                            {c.averageStanding !== null ? c.averageStanding.toFixed(2) : '-'}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <MetricBar
                              value={c.passRate}
                              tone={
                                c.passRate === null
                                  ? 'info'
                                  : c.passRate >= 80
                                    ? 'success'
                                    : c.passRate >= 65
                                      ? 'warning'
                                      : 'danger'
                              }
                            />
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {c.averageAttendanceRate !== null
                              ? `${c.averageAttendanceRate.toFixed(1)}%`
                              : '-'}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                handleInspectClass(
                                  c.classId,
                                  counts.flaggedCount > 0 ? 'flagged' : 'all'
                                )
                              }
                              aria-label={`Inspect ${counts.flaggedCount > 0 ? 'flagged students' : 'class roster'} in ${c.subjectCode} - ${c.sectionName}`}
                              className="cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-blue-700 dark:focus-visible:outline-sky-400 hover:brightness-95 dark:hover:brightness-110 transition"
                            >
                              {counts.flaggedCount > 0 ? (
                                <StatusTag tone="warning">
                                  {counts.flaggedCount} ({counts.excessiveAbsenceCount} abs / {counts.lowGradeCount} low)
                                </StatusTag>
                              ) : (
                                <StatusTag tone="success">0 At Risk</StatusTag>
                              )}
                            </button>
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleInspectClass(c.classId, 'all')}
                              className="inline-flex items-center gap-1 text-blue-900 dark:text-sky-300 hover:underline font-medium cursor-pointer"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Inspect
                            </button>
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

          {analytics && analytics.teacherLoad.length > 0 && (
            <Surface className="overflow-hidden">
              <div className="border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 py-3.5">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Faculty Teaching Load & Compliance
                </h2>
              </div>
              {isMobile ? (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {analytics.teacherLoad.map((t) => (
                    <div key={t.teacherId} className="p-4 space-y-2.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{t.teacherName}</div>
                        <StatusTag tone={t.flaggedCount > 0 ? 'warning' : 'success'}>
                          {t.flaggedCount} flagged
                        </StatusTag>
                      </div>
                      <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/70 p-2.5 font-mono tabular-nums">
                        <div>
                          <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Classes</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{t.classCount}</div>
                        </div>
                        <div>
                          <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Students</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{t.totalStudents}</div>
                        </div>
                        <div>
                          <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Mean</div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {t.averageGrade !== null ? t.averageGrade.toFixed(2) : '-'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">Releases</span>
                          <MetricBar value={t.releaseCompletionRate} tone="info" />
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setScheduleViewFilter(`teacher:${t.teacherId}`);
                            onTabChange('assignments');
                          }}
                        >
                          View Schedule
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Instructor</th>
                        <th className="px-4 py-2.5 font-medium text-right">Classes</th>
                        <th className="px-4 py-2.5 font-medium text-right">Students</th>
                        <th className="px-4 py-2.5 font-medium text-right">Mean Grade</th>
                        <th className="px-4 py-2.5 font-medium text-right">Releases</th>
                        <th className="px-4 py-2.5 font-medium text-right">Flagged</th>
                        <th className="px-4 py-2.5 font-medium text-right">Schedule</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {analytics.teacherLoad.map((t) => (
                        <tr key={t.teacherId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                          <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                            {t.teacherName}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {t.classCount}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {t.totalStudents}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {t.averageGrade !== null ? t.averageGrade.toFixed(2) : '-'}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <MetricBar value={t.releaseCompletionRate} tone="info" />
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {t.flaggedCount}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setScheduleViewFilter(`teacher:${t.teacherId}`);
                                onTabChange('assignments');
                              }}
                              className="text-blue-900 dark:text-sky-300 hover:underline font-medium cursor-pointer"
                            >
                              View Schedule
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
      )}

      {(activeTab === 'teachers' || activeTab === 'students') && (
        <Surface className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:flex-1 sm:min-w-[220px] sm:max-w-sm">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                placeholder={`Search ${activeTab === 'teachers' ? 'instructors' : activeTab} by name, email, or ID...`}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              {activeTab === 'students' && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setLocatorStudentId(students[0]?.id ?? null);
                    setLocatorOpen(true);
                  }}
                  className="flex-1 sm:flex-initial"
                >
                  <CalendarDays className="h-3.5 w-3.5" />
                  Student Schedules
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setBulkMode(activeTab === 'teachers' ? 'teacher' : 'student')
                }
                className="flex-1 sm:flex-initial"
              >
                <Upload className="h-3.5 w-3.5" />
                Bulk Excel Import
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  openCreateUser(activeTab === 'teachers' ? 'teacher' : 'student')
                }
                className="flex-1 sm:flex-initial"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Add {activeTab === 'teachers' ? 'Instructor' : 'Student'}
              </Button>
            </div>
          </div>

          {(() => {
            if (isMobile) {
              return (
                <div className="space-y-3">
                  {visibleUsers.length === 0 ? (
                    <div className="rounded-lg border border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
                      No matching {activeTab === 'teachers' ? 'instructors' : activeTab} found.
                    </div>
                  ) : (
                    visibleUsers.map((u) => (
                      <div
                        key={u.id}
                        className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2.5 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-mono tabular-nums text-[11px] font-semibold text-slate-500">
                              {u.identifier}
                            </div>
                            <div className="font-semibold text-sm text-slate-900 truncate">
                              {u.fullName}
                            </div>
                            <div className="text-[11px] text-slate-600 truncate">{u.email}</div>
                          </div>
                          <StatusTag tone={u.active ? 'success' : 'neutral'}>
                            {u.active ? 'Active' : 'Inactive'}
                          </StatusTag>
                        </div>

                        {activeTab === 'students' && (() => {
                          const loc = studentLocationMap[u.id];
                          return (
                            <div className="space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-50 border border-slate-200 px-2.5 py-1.5 font-mono tabular-nums text-[11px] text-slate-700">
                                <span>
                                  {myDept?.code ?? 'Program'} · Year {u.yearLevel ?? 1}
                                </span>
                                <span>
                                  RFID:{' '}
                                  {u.rfid ? (
                                    <span className="font-semibold text-slate-900">{u.rfid}</span>
                                  ) : (
                                    <span className="italic text-slate-400">null</span>
                                  )}
                                </span>
                              </div>
                              {loc && (() => {
                                const activeList = loc.subjects.filter(
                                  (s) => s.enrollmentStatus === 'active'
                                );
                                return (
                                  <div className="rounded-md border border-slate-200 bg-white px-2.5 py-2 space-y-1.5 text-[11px]">
                                    <div className="flex flex-wrap items-center gap-1">
                                      <span className="text-slate-500 font-medium">Subjects:</span>
                                      {loc.activeSubjectCodes.length === 0 ? (
                                        <span className="text-slate-400">None active</span>
                                      ) : (
                                        loc.activeSubjectCodes.map((code) => (
                                          <StatusTag key={code} tone="info">
                                            {code}
                                          </StatusTag>
                                        ))
                                      )}
                                    </div>
                                    <div className="flex items-start gap-1.5 text-slate-700">
                                      <CalendarDays className="h-3.5 w-3.5 shrink-0 mt-0.5 text-blue-900" />
                                      <div className="min-w-0 space-y-0.5">
                                        {activeList.length === 0 ? (
                                          <div className="text-slate-400">No active schedule</div>
                                        ) : (
                                          activeList.slice(0, 2).map((sub) => (
                                            <div key={sub.classId} className="truncate text-slate-700">
                                              <span className="font-semibold text-slate-900">
                                                {sub.subjectCode}
                                              </span>{' '}
                                              · <span className="font-mono">{sub.scheduleSlot}</span>
                                            </div>
                                          ))
                                        )}
                                        {activeList.length > 2 && (
                                          <div className="text-[10px] text-slate-500">
                                            +{activeList.length - 2} more scheduled{' '}
                                            {activeList.length - 2 === 1 ? 'class' : 'classes'}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>
                          );
                        })()}

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-slate-100">
                          {activeTab === 'students' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setLocatorStudentId(u.id);
                                setLocatorOpen(true);
                              }}
                            >
                              <CalendarDays className="h-3.5 w-3.5" />
                              Schedule
                            </Button>
                          )}
                          {activeTab === 'teachers' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setScheduleViewFilter(`teacher:${u.id}`);
                                onTabChange('assignments');
                              }}
                            >
                              Schedule
                            </Button>
                          )}
                          <Button size="sm" variant="outline" onClick={() => openEditUser(u)}>
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleToggleActive(u)}
                          >
                            {u.active ? 'Deactivate' : 'Reactivate'}
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              );
            }
            return (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">
                        {activeTab === 'teachers' ? 'Instructor ID' : 'Student ID'}
                      </th>
                      <th className="px-4 py-2.5 font-medium">Full Name</th>
                      {activeTab === 'students' && (
                        <>
                          <th className="px-4 py-2.5 font-medium">Course &amp; Year</th>
                          <th className="px-4 py-2.5 font-medium">Enrolled Subjects</th>
                          <th className="px-4 py-2.5 font-medium">Class Schedule</th>
                          <th className="px-4 py-2.5 font-medium">RFID</th>
                        </>
                      )}
                      <th className="px-4 py-2.5 font-medium">Email</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleUsers.map((u) => {
                      const loc = activeTab === 'students' ? studentLocationMap[u.id] : undefined;
                      return (
                      <tr key={u.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono tabular-nums font-medium text-slate-900">
                          {u.identifier}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{u.fullName}</td>
                        {activeTab === 'students' && (
                          <>
                            <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {myDept?.code ?? 'Program'} · Year {u.yearLevel ?? 1}
                            </td>
                            <td className="px-4 py-2.5">
                              {!loc ? (
                                <span className="text-slate-400">-</span>
                              ) : loc.activeSubjectCodes.length === 0 ? (
                                <span className="text-slate-400">
                                  {loc.droppedSubjectCount > 0
                                    ? `${loc.droppedSubjectCount} dropped`
                                    : 'None'}
                                </span>
                              ) : (
                                <div className="flex flex-wrap items-center gap-1 max-w-[200px]">
                                  {loc.activeSubjectCodes.map((code) => (
                                    <StatusTag key={code} tone="info">
                                      {code}
                                    </StatusTag>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-2.5 max-w-[260px]">
                              {!loc ? (
                                <span className="text-slate-400">-</span>
                              ) : (() => {
                                const activeList = loc.subjects.filter(
                                  (s) => s.enrollmentStatus === 'active'
                                );
                                if (activeList.length === 0) {
                                  return <span className="text-slate-400">No active schedule</span>;
                                }
                                const first = activeList[0];
                                const second = activeList[1];
                                return (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setLocatorStudentId(u.id);
                                      setLocatorOpen(true);
                                    }}
                                    className="text-left group cursor-pointer max-w-full"
                                  >
                                    <div className="font-medium text-slate-900 group-hover:text-blue-900 group-hover:underline truncate">
                                      {first.subjectCode} · {first.scheduleSlot}
                                    </div>
                                    <div className="text-[11px] text-slate-500 truncate">
                                      {activeList.length === 1
                                        ? `${first.roomName} · ${first.sectionName}`
                                        : activeList.length === 2 && second
                                          ? `${second.subjectCode} · ${second.scheduleSlot}`
                                          : `+${activeList.length - 1} more scheduled classes`}
                                    </div>
                                  </button>
                                );
                              })()}
                            </td>
                            <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                              {u.rfid ? (
                                <span className="text-slate-900">{u.rfid}</span>
                              ) : (
                                <span className="italic text-slate-400">null</span>
                              )}
                            </td>
                          </>
                        )}
                        <td className="px-4 py-2.5 text-slate-600">{u.email}</td>
                        <td className="px-4 py-2.5">
                          <StatusTag tone={u.active ? 'success' : 'neutral'}>
                            {u.active ? 'Active' : 'Inactive'}
                          </StatusTag>
                        </td>
                        <td className="px-4 py-2.5 text-right space-x-2.5 whitespace-nowrap">
                          {activeTab === 'students' && (
                            <button
                              type="button"
                              onClick={() => {
                                setLocatorStudentId(u.id);
                                setLocatorOpen(true);
                              }}
                              aria-label={`View schedule for ${u.fullName}`}
                              className="text-blue-900 hover:underline font-medium cursor-pointer"
                            >
                              Schedule
                            </button>
                          )}
                          {activeTab === 'teachers' && (
                            <button
                              type="button"
                              onClick={() => {
                                setScheduleViewFilter(`teacher:${u.id}`);
                                onTabChange('assignments');
                              }}
                              className="text-blue-900 hover:underline font-medium cursor-pointer"
                            >
                              Schedule
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditUser(u)}
                            className="text-blue-900 hover:underline font-medium cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(u)}
                            className="text-slate-600 hover:underline font-medium cursor-pointer"
                          >
                            {u.active ? 'Deactivate' : 'Reactivate'}
                          </button>
                        </td>
                      </tr>
                    );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </Surface>
      )}

      {activeTab === 'assignments' && (
        <ProgramHeadScheduleSection
          user={user}
          department={myDept}
          settings={settings}
          subjects={subjects}
          sections={sections}
          scheduleSections={scheduleSections}
          departments={departments}
          rooms={rooms}
          campusRooms={campusRooms}
          teachers={scheduleTeachers}
          classes={classes}
          campusClasses={campusClasses}
          incomingRoomRequests={incomingRoomRequests}
          outgoingRoomRequests={outgoingRoomRequests}
          selectedScheduleView={scheduleViewFilter}
          onSelectScheduleView={setScheduleViewFilter}
          onRefresh={loadAll}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'weights' && (
        <div className="space-y-5">
          <Surface className="p-4 sm:p-6">
            <form onSubmit={handleSaveDepartmentWeights} className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="h-4 w-4 text-blue-900" />
                    <h2 className="text-base font-semibold text-slate-900">
                      {myDept?.code} Department Grading Rubric &amp; Weights
                    </h2>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    Add, update, or remove grading rubric components and period weights applied uniformly across all {classes.length} class(es) and instructors in {myDept?.name ?? 'your department'}.
                  </p>
                </div>
                <StatusTag tone="info">Applied to All {myDept?.code} Classes</StatusTag>
              </div>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Grading Rubric Components (Must total 100%)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Customize rubric items, gradebook mapping categories, descriptions, and percentage weights for {myDept?.code}.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {(() => {
                      const rubricSum =
                        Math.round(
                          deptRubric.reduce((acc, item) => acc + (Number(item.weight) || 0), 0) *
                            100
                        ) / 100;
                      return (
                        <StatusTag
                          tone={validateWeightsSum(deptRubric.map((item) => item.weight))
                            ? 'success'
                            : 'danger'}
                        >
                          Rubric Total: {rubricSum}%
                        </StatusTag>
                      );
                    })()}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleAddRubricItem}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Rubric Item
                    </Button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-slate-500 font-medium">Rubric Presets:</span>
                  <button
                    type="button"
                    onClick={() =>
                      setDeptRubric([
                        {
                          id: 'rubric-qa',
                          name: 'Q/A & Activities',
                          category: 'qa',
                          weight: 30,
                          description: 'Quizzes, assignments, activities, and scored checklists',
                        },
                        {
                          id: 'rubric-att',
                          name: 'Attendance',
                          category: 'attendance',
                          weight: 20,
                          description: 'Class attendance and attitude participation',
                        },
                        {
                          id: 'rubric-exam',
                          name: 'Exam',
                          category: 'exam',
                          weight: 50,
                          description: 'Periodic major examinations',
                        },
                      ])
                    }
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Institutional Standard (30 / 20 / 50%)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDeptRubric([
                        {
                          id: 'rubric-quiz',
                          name: 'Quizzes & Seatwork',
                          category: 'qa',
                          weight: 20,
                          description: 'Short quizzes and written exercises',
                        },
                        {
                          id: 'rubric-lab',
                          name: 'Laboratory & Projects',
                          category: 'qa',
                          weight: 25,
                          description: 'Hands-on laboratory tasks and coding outputs',
                        },
                        {
                          id: 'rubric-att',
                          name: 'Attendance',
                          category: 'attendance',
                          weight: 10,
                          description: 'Regular class attendance and punctuality',
                        },
                        {
                          id: 'rubric-exam',
                          name: 'Practical Exam',
                          category: 'exam',
                          weight: 45,
                          description: 'Comprehensive written and practical exam',
                        },
                      ])
                    }
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    4-Part Lab Rubric (20 / 25 / 10 / 45%)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDeptRubric([
                        {
                          id: 'rubric-drills',
                          name: 'Practicum & Drills',
                          category: 'qa',
                          weight: 35,
                          description: 'Field drills, skills checkoffs, and assignments',
                        },
                        {
                          id: 'rubric-att',
                          name: 'Attendance & Conduct',
                          category: 'attendance',
                          weight: 15,
                          description: 'Attendance, uniform compliance, and attitude',
                        },
                        {
                          id: 'rubric-exam',
                          name: 'Written Exam',
                          category: 'exam',
                          weight: 50,
                          description: 'Periodic board-style written examination',
                        },
                      ])
                    }
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Practicum &amp; Conduct (35 / 15 / 50%)
                  </button>
                </div>

                <div className="space-y-3" data-testid="department-rubric-list">
                  {deptRubric.map((item, idx) => (
                    <div
                      key={item.id}
                      data-testid={`rubric-row-${idx}`}
                      className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end rounded-lg border border-slate-200 bg-slate-50/60 p-3.5"
                    >
                      <div className="lg:col-span-3">
                        <Label htmlFor={`rubric-name-${item.id}`}>
                          Component Name #{idx + 1}
                        </Label>
                        <Input
                          id={`rubric-name-${item.id}`}
                          required
                          maxLength={60}
                          placeholder="e.g., Laboratory Exercises"
                          value={item.name}
                          onChange={(e) =>
                            handleUpdateRubricItem(item.id, { name: e.target.value })
                          }
                        />
                      </div>

                      <div className="lg:col-span-3">
                        <Label htmlFor={`rubric-cat-${item.id}`}>Gradebook Bucket</Label>
                        <select
                          id={`rubric-cat-${item.id}`}
                          value={item.category}
                          onChange={(e) =>
                            handleUpdateRubricItem(item.id, {
                              category: e.target.value as GradingRubricCategory,
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-900/15"
                        >
                          <option value="qa">Quizzes / Labs / Activities</option>
                          <option value="attendance">Attendance &amp; Conduct</option>
                          <option value="exam">Major Examination</option>
                        </select>
                      </div>

                      <div className="lg:col-span-3">
                        <Label htmlFor={`rubric-desc-${item.id}`}>Criteria / Notes</Label>
                        <Input
                          id={`rubric-desc-${item.id}`}
                          maxLength={160}
                          placeholder="What activities count toward this rubric item"
                          value={item.description ?? ''}
                          onChange={(e) =>
                            handleUpdateRubricItem(item.id, { description: e.target.value })
                          }
                        />
                      </div>

                      <div className="lg:col-span-2">
                        <Label htmlFor={`rubric-weight-${item.id}`}>Weight (%)</Label>
                        <Input
                          id={`rubric-weight-${item.id}`}
                          type="number"
                          min={0}
                          max={100}
                          step="1"
                          value={item.weight}
                          onChange={(e) =>
                            handleUpdateRubricItem(item.id, {
                              weight: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                            })
                          }
                        />
                      </div>

                      <div className="lg:col-span-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => handleDeleteRubricItem(item.id)}
                          disabled={deptRubric.length <= 1}
                          aria-label={`Delete rubric item ${item.name || idx + 1}`}
                          title={
                            deptRubric.length <= 1
                              ? 'At least one rubric component is required'
                              : `Delete ${item.name || `Component #${idx + 1}`}`
                          }
                          className={`inline-flex items-center justify-center rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                            deptRubric.length <= 1
                              ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                              : 'border-red-200 bg-white text-red-700 hover:bg-red-50 cursor-pointer'
                          }`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {(() => {
                  const preview = deriveComponentPolicyFromRubric(deptRubric);
                  return (
                    <div className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-slate-700">
                        Gradebook Bucket Roll-Up:
                      </span>
                      <span className="font-mono tabular-nums text-slate-800">
                        {preview.componentLabels.qa} ({preview.componentWeights.qa}%) ·{' '}
                        {preview.componentLabels.attendance} ({preview.componentWeights.attendance}%) ·{' '}
                        {preview.componentLabels.exam} ({preview.componentWeights.exam}%)
                      </span>
                    </div>
                  );
                })()}
              </div>

              <div className="space-y-3 border-t border-slate-200 pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Grading Period Weights (Must total 100%)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Controls how Prelim through Final grades combine into the Semestral Average across {myDept?.code}.
                    </p>
                  </div>
                  {(() => {
                    const periodSum =
                      Math.round(
                        GRADING_PERIODS.reduce((acc, p) => acc + deptPeriodWeights[p], 0) * 100
                      ) / 100;
                    return (
                      <StatusTag
                        tone={validateWeightsSum(GRADING_PERIODS.map((p) => deptPeriodWeights[p]))
                          ? 'success'
                          : 'danger'}
                      >
                        Total: {periodSum}%
                      </StatusTag>
                    );
                  })()}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-slate-500 font-medium">Presets:</span>
                  <button
                    type="button"
                    onClick={() =>
                      setDeptPeriodWeights({
                        Prelim: 20,
                        Premid: 20,
                        Midterm: 20,
                        Prefinal: 20,
                        Final: 20,
                      })
                    }
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Equal Periods (20 × 5)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDeptPeriodWeights({
                        Prelim: 15,
                        Premid: 15,
                        Midterm: 20,
                        Prefinal: 20,
                        Final: 30,
                      })
                    }
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Finals-Weighted (15 / 15 / 20 / 20 / 30%)
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  {GRADING_PERIODS.map((p) => (
                    <div key={p}>
                      <Label htmlFor={`dept-period-${p}`}>{p} (%)</Label>
                      <Input
                        id={`dept-period-${p}`}
                        type="number"
                        min={0}
                        max={100}
                        step="1"
                        value={deptPeriodWeights[p]}
                        onChange={(e) =>
                          setDeptPeriodWeights((prev) => ({
                            ...prev,
                            [p]: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                          }))
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end border-t border-slate-200 pt-4">
                <Button
                  type="submit"
                  disabled={savingDeptWeights}
                  className="w-full sm:w-auto whitespace-normal text-center"
                >
                  <Save className="h-4 w-4 shrink-0" />
                  {savingDeptWeights
                    ? 'Saving & Syncing...'
                    : `Save & Apply to All ${myDept?.code ?? 'Department'} Classes`}
                </Button>
              </div>
            </form>
          </Surface>

          <Surface className="overflow-hidden">
            <div className="border-b border-slate-200 px-4 sm:px-5 py-3.5">
              <h3 className="text-sm font-semibold text-slate-900">
                Cross-Department Grading Standards
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Each department maintains its own standardized grading rubric and period distribution.
              </p>
            </div>
            {isMobile ? (
              <div className="divide-y divide-slate-200">
                {departments.map((dept) => {
                  const resolved = resolveDepartmentWeights(dept, settings);
                  const isMine = dept.id === myDept?.id;
                  return (
                    <div
                      key={dept.id}
                      className={`p-4 space-y-2.5 text-xs ${isMine ? 'bg-blue-50/40' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-semibold text-slate-900">{dept.code}</span>
                          <div className="text-[11px] text-slate-500">{dept.name}</div>
                        </div>
                        {isMine && <StatusTag tone="info">Your Dept</StatusTag>}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {resolved.gradingRubric.map((r) => (
                          <span
                            key={r.id}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-800"
                          >
                            {r.name}
                            <span className="font-mono text-slate-600">({r.weight}%)</span>
                          </span>
                        ))}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-600">
                        {GRADING_PERIODS.map(
                          (p) => `${p.slice(0, 3)} ${resolved.periodWeights[p]}%`
                        ).join(' · ')}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 whitespace-nowrap">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Department</th>
                      <th className="px-4 py-2.5 font-medium">Active Grading Rubric</th>
                      <th className="px-4 py-2.5 font-medium">Period Distribution</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {departments.map((dept) => {
                      const resolved = resolveDepartmentWeights(dept, settings);
                      const isMine = dept.id === myDept?.id;
                      return (
                        <tr
                          key={dept.id}
                          className={isMine ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'}
                        >
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-semibold text-slate-900">
                                {dept.code}
                              </span>
                              {isMine && <StatusTag tone="info">Your Dept</StatusTag>}
                            </div>
                            <div className="text-[11px] text-slate-500">{dept.name}</div>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap gap-1.5">
                              {resolved.gradingRubric.map((r) => (
                                <span
                                  key={r.id}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-800"
                                >
                                  {r.name}
                                  <span className="font-mono text-slate-600">({r.weight}%)</span>
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {GRADING_PERIODS.map(
                              (p) => `${p.slice(0, 3)} ${resolved.periodWeights[p]}%`
                            ).join(' · ')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Surface>
        </div>
      )}

      {activeTab === 'records' && (
        <Surface className="overflow-hidden">
          <div className="border-b border-slate-200 px-4 sm:px-5 py-3.5 sm:py-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Department Class Records & Grade Release Status
            </h2>
          </div>
          {isMobile ? (
            <div className="divide-y divide-slate-200">
              {classes.map((c) => (
                <div key={c.id} className="p-4 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        {c.subject?.code} · {c.section?.name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {c.room?.name} · {c.scheduleSlot}
                      </div>
                      <div className="text-[11px] text-slate-700 mt-0.5">{c.teacher?.fullName}</div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleInspectClass(c.id)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      View
                    </Button>
                  </div>
                  <div className="grid grid-cols-3 min-[420px]:grid-cols-5 gap-1.5">
                    {GRADING_PERIODS.map((p) => (
                      <div
                        key={p}
                        className="rounded border border-slate-200 bg-slate-50/70 px-2 py-1.5 text-center space-y-1"
                      >
                        <div className="text-[10px] font-medium text-slate-500">
                          {p.slice(0, 3)}
                        </div>
                        <StatusTag tone={c.releases[p] ? 'success' : 'neutral'}>
                          {c.releases[p] ? 'Rel' : 'Draft'}
                        </StatusTag>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Class</th>
                    <th className="px-4 py-2.5 font-medium">Instructor</th>
                    {GRADING_PERIODS.map((p) => (
                      <th key={p} className="px-3 py-2.5 font-medium text-center">
                        {p}
                      </th>
                    ))}
                    <th className="px-4 py-2.5 font-medium text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {classes.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">
                          {c.subject?.code} · {c.section?.name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {c.room?.name} · {c.scheduleSlot}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-800">{c.teacher?.fullName}</td>
                      {GRADING_PERIODS.map((p) => (
                        <td key={p} className="px-3 py-2.5 text-center">
                          <StatusTag tone={c.releases[p] ? 'success' : 'neutral'}>
                            {c.releases[p] ? 'Released' : 'Draft'}
                          </StatusTag>
                        </td>
                      ))}
                      <td className="px-4 py-2.5 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleInspectClass(c.id)}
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
      )}

      {activeTab === 'history' && (
        <HistoryLogsSection
          title={`${myDept?.code ?? 'Department'} Academic History Logs`}
          records={historyData?.records ?? []}
          terms={historyData?.terms ?? []}
          departments={historyData?.departments ?? departments}
          settings={historyData?.settings ?? settings}
          currentUser={user}
          onRecordUpdated={async () => {
            const [histRes, auditRes] = await Promise.all([
              api.getHistoryRecords(),
              api.getAuditLogs(),
            ]);
            setHistoryData(histRes);
            setAuditLogs(auditRes.auditLogs);
          }}
          emptyMessage="No archived department class records match your search or term filters."
        />
      )}

      {activeTab === 'audit' && (
        <AuditLogsSection
          title={`${myDept?.code ?? "Department"} Audit History`}
          logs={auditLogs}
          departments={departments}
          settings={settings}
          emptyMessage="No audit events are available for your department in the selected term."
        />
      )}

      {/* Modal: Create / Edit User */}
      <Dialog
        open={userModalOpen}
        onClose={() => setUserModalOpen(false)}
        title={
          editingUser
            ? `Edit ${editingUser.fullName}`
            : `Create ${userModalRole === 'teacher' ? 'Instructor' : 'Student'} Account`
        }
        description={`Scoped to ${myDept?.name ?? 'Department'}`}
      >
        <form onSubmit={handleSaveUser} className="space-y-4">
          <div>
            <Label htmlFor="ph-user-id">
              {userModalRole === 'teacher' ? 'Instructor ID' : 'Student ID'}
            </Label>
            <Input
              id="ph-user-id"
              required
              placeholder={userModalRole === 'teacher' ? 'TCH-2026-10' : '2026-0501'}
              value={formIdentifier}
              onChange={(e) => setFormIdentifier(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="ph-user-name">Full Name</Label>
            <Input
              id="ph-user-name"
              required
              placeholder="Last, First M."
              value={formFullName}
              onChange={(e) => setFormFullName(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="ph-user-email">Institutional Email</Label>
            <Input
              id="ph-user-email"
              type="email"
              required
              placeholder="name@veritas.edu"
              value={formEmail}
              onChange={(e) => setFormEmail(e.target.value)}
            />
          </div>
          {userModalRole === 'student' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="ph-user-course">Course / Program</Label>
                  <Input
                    id="ph-user-course"
                    value={myDept?.code ?? ''}
                    disabled
                  />
                </div>
                <div>
                  <Label htmlFor="ph-user-year">Year Level</Label>
                  <Select
                    id="ph-user-year"
                    value={formYearLevel}
                    onChange={(e) => setFormYearLevel(Number(e.target.value) || 1)}
                  >
                    {[1, 2, 3, 4, 5, 6].map((yr) => (
                      <option key={yr} value={yr}>
                        Year {yr}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div>
                <Label htmlFor="ph-user-rfid">RFID Tag / Card UID (Optional)</Label>
                <Input
                  id="ph-user-rfid"
                  placeholder="Leave blank if not yet assigned"
                  value={formRfid}
                  onChange={(e) => setFormRfid(e.target.value)}
                />
              </div>
            </>
          )}
          <div className="flex flex-wrap-reverse sm:flex-nowrap justify-end gap-2.5 sm:gap-3 pt-2">
            <Button
              variant="outline"
              onClick={() => setUserModalOpen(false)}
              className="w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button type="submit" className="w-full sm:w-auto">
              {editingUser ? 'Save Changes' : 'Create Account'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Bulk Import Modal */}
      {bulkMode && (
        <BulkImportModal
          open={Boolean(bulkMode)}
          onClose={() => setBulkMode(null)}
          mode={bulkMode}
          title={
            bulkMode === 'teacher'
              ? `Bulk Import Instructors (${myDept?.code})`
              : `Bulk Import Students (${myDept?.code})`
          }
          subtitle={`Import ${bulkMode === 'teacher' ? 'instructor' : bulkMode}s directly into ${myDept?.name} using Excel templates.`}
          defaultCourse={bulkMode === 'student' ? myDept?.code : undefined}
          onImport={handleBulkImport}
        />
      )}

      {/* Read-only Class Record Inspector */}
      <Dialog
        open={Boolean(inspectDetail)}
        onClose={() => setInspectDetail(null)}
        title={
          inspectDetail
            ? `${inspectDetail.subject?.code} - ${inspectDetail.section?.name}`
            : 'Class Record'
        }
        description={
          inspectDetail
            ? `Instructor: ${inspectDetail.teacher?.fullName} - ${inspectDetail.room?.name} - ${inspectDetail.classAssignment.scheduleSlot}`
            : undefined
        }
        maxWidth="max-w-5xl"
      >
        {inspectDetail && (() => {
          const sortedEnrollments = [...inspectDetail.enrollments].sort(
            (a, b) => a.masterlistNo - b.masterlistNo
          );
          const inspectChecklistBuckets = buildClassChecklistBucketIndex(
            inspectDetail.checklists ?? [],
            inspectDetail.checklistEntries ?? []
          );
          const inspectAnalysis = analyzeClass({
            classAssignment: inspectDetail.classAssignment,
            department: inspectDetail.department ?? myDept,
            subject: inspectDetail.subject,
            section: inspectDetail.section,
            room: inspectDetail.room,
            teacher: inspectDetail.teacher,
            enrollments: inspectDetail.enrollments,
            students: inspectDetail.students,
            grades: inspectDetail.grades,
            incRecords: inspectDetail.incRecords,
            checklists: inspectDetail.checklists,
            checklistEntries: inspectDetail.checklistEntries,
            sessions: inspectDetail.sessions,
            attendanceRecords: inspectDetail.attendanceRecords,
            passingGrade: inspectDetail.passingGrade,
          });
          const riskByStudentId = new Map(
            inspectAnalysis.students.map((s) => [s.studentId, s])
          );
          const flaggedEnrollmentsCount = sortedEnrollments.filter((enr) => {
            const r = riskByStudentId.get(enr.studentId);
            return Boolean(r && isStudentFlagged(r));
          }).length;
          const displayedEnrollments =
            inspectFilter === 'flagged'
              ? sortedEnrollments.filter((enr) => {
                  const r = riskByStudentId.get(enr.studentId);
                  return Boolean(r && isStudentFlagged(r));
                })
              : sortedEnrollments;

          return (
            <div className="space-y-3" data-testid="program-head-inspect-body">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setInspectFilter('all')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      inspectFilter === 'all'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    All Students ({sortedEnrollments.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectFilter('flagged')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      inspectFilter === 'flagged'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    Flagged Only ({flaggedEnrollmentsCount})
                  </button>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Passing Grade ≥ {inspectDetail.passingGrade}
                </div>
              </div>

              {displayedEnrollments.length === 0 ? (
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 px-4 py-8 text-center text-xs text-slate-600 dark:text-slate-300">
                  {inspectFilter === 'flagged'
                    ? 'No flagged students in this class.'
                    : 'No students enrolled in this class yet.'}
                </div>
              ) : isMobile ? (
                <div className="space-y-2.5">
                  {displayedEnrollments.map((enr) => {
                    const stu = inspectDetail.students.find((s) => s.id === enr.studentId);
                    if (!stu) return null;
                    const stuInc = inspectDetail.incRecords.find((r) => r.studentId === stu.id);
                    const dropped = isEnrollmentDropped(enr, stuInc);
                    const risk = riskByStudentId.get(stu.id);
                    const isFlagged = Boolean(risk && isStudentFlagged(risk));
                    const cardAccent =
                      isFlagged && risk
                        ? risk.riskLevel === 'critical'
                          ? 'border-l-4 border-l-red-500 bg-red-50/35 dark:bg-red-950/35'
                          : risk.riskLevel === 'warning'
                            ? 'border-l-4 border-l-amber-400 bg-amber-50/30 dark:bg-amber-950/30'
                            : 'border-l-4 border-l-sky-400 bg-sky-50/25 dark:bg-sky-950/25'
                        : 'bg-slate-50/50 dark:bg-slate-800/50';
                    const summary = computeStudentRecordSummary({
                      studentId: stu.id,
                      grades: inspectDetail.grades,
                      periodMaxScores: inspectDetail.classAssignment.periodMaxScores,
                      componentWeights: inspectDetail.classAssignment.componentWeights,
                      periodWeights: inspectDetail.classAssignment.periodWeights,
                      passingGrade: inspectDetail.passingGrade,
                      finalAdjustment: stuInc?.finalAdjustment ?? 0,
                      incStatus: stuInc?.incStatus ?? 'INCOMPLETE',
                      checklistBuckets: inspectChecklistBuckets.getStudentBuckets(stu.id),
                    });
                    return (
                      <div
                        key={stu.id}
                        data-flagged={isFlagged ? 'true' : 'false'}
                        className={`rounded-lg border border-slate-200 dark:border-slate-700 p-3 space-y-2 text-xs ${cardAccent}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <div className="font-semibold text-slate-900 dark:text-slate-100 break-words">
                              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 mr-1.5">
                                #{enr.masterlistNo}
                              </span>
                              {stu.fullName}
                            </div>
                            {isFlagged && risk && (
                              <FlaggedBadge
                                riskLevel={risk.riskLevel}
                                reasons={risk.reasons}
                                studentName={stu.fullName}
                                showReasonsInline
                              />
                            )}
                          </div>
                          <div className="text-right shrink-0 flex flex-col items-end gap-1">
                            <div className="flex items-baseline gap-1">
                              <span className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                {summary.isCompleteSemestral ? 'Sem Grade' : 'Avg'}
                              </span>
                              <span
                                className={`font-mono tabular-nums text-sm font-bold ${
                                  summary.remarks === 'Failed'
                                    ? 'text-red-700 dark:text-red-300'
                                    : 'text-slate-900 dark:text-slate-100'
                                }`}
                              >
                                {summary.roundedAverage !== null ? summary.roundedAverage : '-'}
                              </span>
                              {summary.exactAverage !== null && (
                                <span className="font-mono tabular-nums text-[10px] text-slate-500 dark:text-slate-400">
                                  ({summary.exactAverage.toFixed(2)})
                                </span>
                              )}
                            </div>
                            {dropped ? (
                              <StatusTag tone="danger">Dropped</StatusTag>
                            ) : summary.remarks ? (
                              <StatusTag tone={summary.remarks === 'Passed' ? 'success' : 'danger'}>
                                {summary.remarks}
                              </StatusTag>
                            ) : null}
                          </div>
                        </div>
                        <div className="grid grid-cols-5 gap-1.5 text-center">
                          {GRADING_PERIODS.map((p) => {
                            const comp = summary.periodGrades[p];
                            const shortPeriod: Record<string, string> = {
                              Prelim: 'Prelim',
                              Premid: 'Premid',
                              Midterm: 'Mid',
                              Prefinal: 'Prefin',
                              Final: 'Final',
                            };
                            return (
                              <div
                                key={p}
                                className="rounded border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 px-1 py-1"
                              >
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {shortPeriod[p] ?? p}
                                </div>
                                <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                                  {comp ? comp.grade : '-'}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700 whitespace-nowrap">
                      <tr>
                        <th className="px-3 py-2 font-medium">#</th>
                        <th className="px-3 py-2 font-medium min-w-[240px]">Student Name</th>
                        {GRADING_PERIODS.map((p) => (
                          <th key={p} className="px-3 py-2 font-medium text-right">
                            {p}
                          </th>
                        ))}
                        <th className="px-3 py-2 font-semibold text-right text-slate-900 dark:text-slate-100 bg-slate-100/70 dark:bg-slate-800">
                          Sem Grade
                        </th>
                        <th className="px-3 py-2 font-medium text-center">Remarks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {displayedEnrollments.map((enr) => {
                        const stu = inspectDetail.students.find((s) => s.id === enr.studentId);
                        if (!stu) return null;
                        const stuInc = inspectDetail.incRecords.find((r) => r.studentId === stu.id);
                        const dropped = isEnrollmentDropped(enr, stuInc);
                        const risk = riskByStudentId.get(stu.id);
                        const isFlagged = Boolean(risk && isStudentFlagged(risk));
                        const rowAccent =
                          isFlagged && risk
                            ? risk.riskLevel === 'critical'
                              ? 'border-l-4 border-l-red-500 bg-red-50/40 hover:bg-red-50/70 dark:bg-red-950/35 dark:hover:bg-red-950/50'
                              : risk.riskLevel === 'warning'
                                ? 'border-l-4 border-l-amber-400 bg-amber-50/35 hover:bg-amber-50/65 dark:bg-amber-950/30 dark:hover:bg-amber-950/45'
                                : 'border-l-4 border-l-sky-400 bg-sky-50/30 hover:bg-sky-50/60 dark:bg-sky-950/25 dark:hover:bg-sky-950/40'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/60';
                        const summary = computeStudentRecordSummary({
                          studentId: stu.id,
                          grades: inspectDetail.grades,
                          periodMaxScores: inspectDetail.classAssignment.periodMaxScores,
                          componentWeights: inspectDetail.classAssignment.componentWeights,
                          periodWeights: inspectDetail.classAssignment.periodWeights,
                          passingGrade: inspectDetail.passingGrade,
                          finalAdjustment: stuInc?.finalAdjustment ?? 0,
                          incStatus: stuInc?.incStatus ?? 'INCOMPLETE',
                          checklistBuckets: inspectChecklistBuckets.getStudentBuckets(stu.id),
                        });
                        return (
                          <tr
                            key={stu.id}
                            data-flagged={isFlagged ? 'true' : 'false'}
                            className={rowAccent}
                          >
                            <td className="px-3 py-2 font-mono tabular-nums text-slate-500 dark:text-slate-400 align-top">
                              {enr.masterlistNo}
                            </td>
                            <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100 align-top">
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span>{stu.fullName}</span>
                                  {isFlagged && risk && (
                                    <FlaggedBadge
                                      riskLevel={risk.riskLevel}
                                      reasons={risk.reasons}
                                      studentName={stu.fullName}
                                      showReasonsInline
                                    />
                                  )}
                                </div>
                              </div>
                            </td>
                            {GRADING_PERIODS.map((p) => {
                              const comp = summary.periodGrades[p];
                              return (
                                <td
                                  key={p}
                                  className="px-3 py-2 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 align-top"
                                >
                                  {comp ? comp.grade : '-'}
                                </td>
                              );
                            })}
                            <td
                              className={`px-3 py-2 text-right font-mono tabular-nums font-bold bg-slate-50/80 dark:bg-slate-800/60 whitespace-nowrap align-top ${
                                summary.remarks === 'Failed'
                                  ? 'text-red-700 dark:text-red-300'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {summary.roundedAverage !== null ? (
                                <div className="inline-flex items-baseline gap-1">
                                  <span>{summary.roundedAverage}</span>
                                  {summary.exactAverage !== null && (
                                    <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                                      ({summary.exactAverage.toFixed(2)})
                                    </span>
                                  )}
                                </div>
                              ) : (
                                '-'
                              )}
                            </td>
                            <td className="px-3 py-2 text-center align-top">
                              {dropped ? (
                                <StatusTag tone="danger">Dropped</StatusTag>
                              ) : summary.remarks ? (
                                <StatusTag tone={summary.remarks === 'Passed' ? 'success' : 'danger'}>
                                  {summary.remarks}
                                </StatusTag>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500">-</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })()}
      </Dialog>

      <StudentLocationDialog
        open={locatorOpen}
        onClose={() => setLocatorOpen(false)}
        initialStudentId={locatorStudentId}
        students={students}
        departments={departments}
        settings={settings}
      />
    </div>
  );
}
