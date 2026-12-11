import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Database,
  Download,
  FileUp,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Upload,
  UserPlus,
} from 'lucide-react';
import { api, DatabaseRecordCounts, EnrichedClass, isAbortError } from '../lib/api';
import { WorkspaceAnalyticsPayload } from '../lib/analytics';
import { ParsedBulkRow } from '../lib/excel';
import { validateWeightsSum } from '../lib/grading';
import { HistoryRecordsPayload } from '../lib/history';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { useIsMobile } from '../lib/useMediaQuery';
import { formatRoleLabel } from '../lib/utils';
import {
  AuditLog,
  Department,
  GRADING_PERIODS,
  Room,
  Section,
  Subject,
  SystemSettings,
  UserAccount,
  UserRole,
} from '../types/academic';
import { GradeDistributionBars, MetricBar, PeriodPerformanceChart } from './AnalyticsVisuals';
import { AuditLogsSection } from './AuditLogsSection';
import { BulkImportModal } from './BulkImportModal';
import { HistoryLogsSection } from './HistoryLogsSection';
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

export type SuperAdminTab = 'overview' | 'departments' | 'accounts' | 'catalog' | 'settings' | 'history' | 'audit';

interface RestoreBackupPreview {
  fileName: string;
  fileSizeBytes: number;
  version: string;
  exportedAt: string;
  exportedBy?: {
    id: string;
    email: string;
    fullName: string;
  };
  recordCounts: {
    users: number;
    classes: number;
    enrollments: number;
    grades: number;
    attendanceRecords: number;
    departments: number;
    auditLogs: number;
  };
  payload: unknown;
}

const REQUIRED_BACKUP_COLLECTIONS = [
  'departments',
  'users',
  'subjects',
  'sections',
  'rooms',
  'roomRequests',
  'classes',
  'enrollments',
  'grades',
  'incRecords',
  'checklists',
  'checklistEntries',
  'activities',
  'activityScores',
  'attendanceSessions',
  'attendanceRecords',
  'auditLogs',
] as const;

const MAX_BACKUP_FILE_BYTES = 12 * 1024 * 1024;

function formatBackupFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatBackupTimestamp(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString();
}

export function SuperAdminView({
  user,
  departments: initialDepts,
  settings: initialSettings,
  onSettingsUpdated,
  onDepartmentsUpdated,
  activeTab,
  onTabChange,
}: {
  user: UserAccount;
  departments: Department[];
  settings: SystemSettings;
  onSettingsUpdated: (s: SystemSettings) => void;
  onDepartmentsUpdated: (d: Department[]) => void;
  activeTab: SuperAdminTab;
  onTabChange: (tab: SuperAdminTab) => void;
}) {
  const isMobile = useIsMobile();
  const [departments, setDepartments] = useState<Department[]>(initialDepts);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [classes, setClasses] = useState<EnrichedClass[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [settingsDraft, setSettingsDraft] = useState<SystemSettings>(initialSettings);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<AppNotification | null>(null);
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Department create/edit form
  const [editingDepartment, setEditingDepartment] = useState<Department | null>(null);
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');
  const [deptDesc, setDeptDesc] = useState('');

  // Account modal
  const [acctOpen, setAcctOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [acctRole, setAcctRole] = useState<UserRole>('program_head');
  const [acctDeptId, setAcctDeptId] = useState<string>(initialDepts[0]?.id ?? '');
  const [acctName, setAcctName] = useState('');
  const [acctEmail, setAcctEmail] = useState('');
  const [acctId, setAcctId] = useState('');
  const [acctYearLevel, setAcctYearLevel] = useState(1);
  const [acctRfid, setAcctRfid] = useState('');
  const [studentBulkOpen, setStudentBulkOpen] = useState(false);
  const [analytics, setAnalytics] = useState<WorkspaceAnalyticsPayload | null>(null);
  const [historyData, setHistoryData] = useState<HistoryRecordsPayload | null>(null);
  const [databaseStats, setDatabaseStats] = useState<DatabaseRecordCounts | null>(null);
  const [backupDownloading, setBackupDownloading] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [restorePreview, setRestorePreview] = useState<RestoreBackupPreview | null>(null);
  const [restoreParseError, setRestoreParseError] = useState<string | null>(null);
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);
  const [restoreConfirmText, setRestoreConfirmText] = useState('');
  const [restoreSubmitting, setRestoreSubmitting] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const restoreFileInputRef = useRef<HTMLInputElement | null>(null);

  const loadAll = async (signal?: AbortSignal) => {
    const [dRes, uRes, cRes, clsRes, aRes, sRes, anRes, histRes, dbStatsRes] = await Promise.all([
      api.getDepartments({ signal }),
      api.getUsers(undefined, { signal }),
      api.getCatalog({ signal }),
      api.getClasses({ signal }),
      api.getAuditLogs({ signal }),
      api.getSettings({ signal }),
      api.getAnalytics({ signal }).catch((err) => {
        if (isAbortError(err)) throw err;
        return null;
      }),
      api.getHistoryRecords({ signal }).catch((err) => {
        if (isAbortError(err)) throw err;
        return null;
      }),
      api.getDatabaseStats({ signal }).catch((err) => {
        if (isAbortError(err)) throw err;
        return null;
      }),
    ]);
    if (signal?.aborted) return;
    setDepartments(dRes.departments);
    onDepartmentsUpdated(dRes.departments);
    setUsers(uRes.users);
    setSubjects(cRes.subjects);
    setSections(cRes.sections);
    setRooms(cRes.rooms);
    setClasses(clsRes.classes);
    setAuditLogs(aRes.auditLogs);
    setSettingsDraft(sRes.settings);
    if (anRes) setAnalytics(anRes);
    if (histRes) setHistoryData(histRes);
    if (dbStatsRes) setDatabaseStats(dbStatsRes.recordCounts);
  };

  useEffect(() => {
    const controller = new AbortController();
    loadAll(controller.signal)
      .catch((err) => {
        if (isAbortError(err)) return;
        setBanner({
          tone: 'danger',
          text: err instanceof Error ? err.message : 'Failed to load institutional records.',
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

  const resetDepartmentForm = () => {
    setEditingDepartment(null);
    setDeptCode('');
    setDeptName('');
    setDeptDesc('');
  };

  const openEditDepartment = (department: Department) => {
    setEditingDepartment(department);
    setDeptCode(department.code);
    setDeptName(department.name);
    setDeptDesc(department.description ?? '');
  };

  const handleSaveDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingDepartment) {
        await api.updateDepartment(editingDepartment.id, {
          code: deptCode,
          name: deptName,
          description: deptDesc,
        });
        setBanner({ tone: 'success', text: `Updated department ${deptCode.toUpperCase()}.` });
      } else {
        await api.createDepartment({
          code: deptCode,
          name: deptName,
          description: deptDesc,
        });
        setBanner({ tone: 'success', text: 'Department added to institution.' });
      }
      resetDepartmentForm();
      await loadAll();
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to save department.',
      });
    }
  };

  const handleDeleteDepartment = async (department: Department) => {
    const confirmed = window.confirm(
      `Delete ${department.code} - ${department.name}? This action is allowed only when no accounts, subjects, sections, or class schedules are assigned to it.`
    );
    if (!confirmed) return;
    try {
      await api.deleteDepartment(department.id);
      if (editingDepartment?.id === department.id) resetDepartmentForm();
      await loadAll();
      setBanner({ tone: 'success', text: `Deleted department ${department.code}.` });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to delete department.',
      });
    }
  };

  const openCreateUser = () => {
    setEditingUser(null);
    setAcctRole('program_head');
    setAcctDeptId(departments[0]?.id ?? '');
    setAcctName('');
    setAcctEmail('');
    setAcctId('');
    setAcctYearLevel(1);
    setAcctRfid('');
    setAcctOpen(true);
  };

  const openEditUser = (u: UserAccount) => {
    setEditingUser(u);
    setAcctRole(u.role);
    setAcctDeptId(u.departmentId ?? '');
    setAcctName(u.fullName);
    setAcctEmail(u.email);
    setAcctId(u.identifier);
    setAcctYearLevel(u.yearLevel ?? 1);
    setAcctRfid(u.rfid ?? '');
    setAcctOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const normalizedRfid = acctRfid.trim() ? acctRfid.trim() : null;
      if (editingUser) {
        await api.updateUser(editingUser.id, {
          fullName: acctName,
          email: acctEmail,
          identifier: acctId,
          role: acctRole,
          departmentId: acctRole === 'super_admin' ? null : acctDeptId,
          yearLevel: acctRole === 'student' ? acctYearLevel : null,
          rfid: acctRole === 'student' ? normalizedRfid : null,
        });
        setBanner({ tone: 'success', text: `Updated account ${acctName}.` });
      } else {
        await api.createUser({
          fullName: acctName,
          email: acctEmail,
          identifier: acctId,
          role: acctRole,
          departmentId: acctRole === 'super_admin' ? null : acctDeptId,
          yearLevel: acctRole === 'student' ? acctYearLevel : null,
          rfid: acctRole === 'student' ? normalizedRfid : null,
        });
        setBanner({ tone: 'success', text: `Created account ${acctName}.` });
      }
      setAcctOpen(false);
      await loadAll();
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to save user account.',
      });
    }
  };

  const handleBulkImportStudents = async (rows: ParsedBulkRow[]) => {
    const res = await api.bulkImportUsers({
      role: 'student',
      rows: rows.map((r) => ({
        identifier: r.identifier,
        fullName: r.fullName,
        email: r.email,
        course: r.course,
        yearLevel: r.yearLevel,
        rfid: r.rfid ?? null,
      })),
    });
    await loadAll();
    return {
      importedCount: res.created.length,
      skipped: res.skipped.map((s) => ({ identifier: s.identifier, reason: s.reason })),
    };
  };

  const handleToggleUserStatus = async (u: UserAccount) => {
    try {
      await api.updateUser(u.id, { active: !u.active });
      await loadAll();
      setBanner({
        tone: 'success',
        text: `${u.fullName} is now ${!u.active ? 'Active' : 'Deactivated'}.`,
      });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update status.',
      });
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const { defaultPeriodWeights: pw } = settingsDraft;
    if (!validateWeightsSum(GRADING_PERIODS.map((p) => pw[p]))) {
      setBanner({ tone: 'danger', text: 'Default period weights must sum to 100%.' });
      return;
    }
    try {
      const res = await api.updateSettings({
        institutionName: settingsDraft.institutionName,
        academicYear: settingsDraft.academicYear,
        semester: settingsDraft.semester,
        passingGrade: settingsDraft.passingGrade,
        defaultPeriodWeights: settingsDraft.defaultPeriodWeights,
      });
      onSettingsUpdated(res.settings);
      await loadAll();
      setBanner({ tone: 'success', text: 'System-wide academic settings updated.' });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update settings.',
      });
    }
  };

  const handleDownloadBackup = async () => {
    setBackupDownloading(true);
    setBackupError(null);
    try {
      const { fileName } = await api.downloadDatabaseBackup();
      await loadAll();
      setBanner({
        tone: 'success',
        text: `Downloaded database backup (${fileName}). Export event logged to Audit Logs.`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to download database backup.';
      setBackupError(message);
      setBanner({ tone: 'danger', text: message });
    } finally {
      setBackupDownloading(false);
    }
  };

  const handleBackupFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setRestoreParseError(null);
    setRestoreError(null);
    setRestorePreview(null);

    if (!file.name.toLowerCase().endsWith('.json')) {
      setRestoreParseError('Please select a valid .json database backup file.');
      return;
    }
    if (file.size === 0) {
      setRestoreParseError('The selected backup file is empty.');
      return;
    }
    if (file.size > MAX_BACKUP_FILE_BYTES) {
      setRestoreParseError('Backup file exceeds the 12 MB upload limit.');
      return;
    }

    try {
      const rawText = await file.text();
      const parsed: unknown = JSON.parse(rawText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setRestoreParseError('Invalid backup structure: root JSON value must be an object.');
        return;
      }

      const root = parsed as Record<string, unknown>;
      const meta = root.meta;
      const data = root.data;
      if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
        setRestoreParseError('Invalid backup file: missing "meta" header.');
        return;
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        setRestoreParseError('Invalid backup file: missing "data" snapshot payload.');
        return;
      }

      const metaRecord = meta as Record<string, unknown>;
      if (metaRecord.version !== '1.0') {
        setRestoreParseError(
          `Unsupported backup version (${String(metaRecord.version ?? 'missing')}). Expected version 1.0.`
        );
        return;
      }
      if (typeof metaRecord.exportedAt !== 'string' || !metaRecord.exportedAt.trim()) {
        setRestoreParseError('Invalid backup metadata: missing "exportedAt" timestamp.');
        return;
      }

      const dataRecord = data as Record<string, unknown>;
      if (!dataRecord.settings || typeof dataRecord.settings !== 'object' || Array.isArray(dataRecord.settings)) {
        setRestoreParseError('Invalid backup payload: missing system settings.');
        return;
      }

      for (const collectionKey of REQUIRED_BACKUP_COLLECTIONS) {
        if (!Array.isArray(dataRecord[collectionKey])) {
          setRestoreParseError(`Invalid backup payload: missing "${collectionKey}" collection array.`);
          return;
        }
      }

      let exportedBy: RestoreBackupPreview['exportedBy'];
      if (metaRecord.exportedBy && typeof metaRecord.exportedBy === 'object' && !Array.isArray(metaRecord.exportedBy)) {
        const eb = metaRecord.exportedBy as Record<string, unknown>;
        if (typeof eb.id === 'string' && typeof eb.email === 'string' && typeof eb.fullName === 'string') {
          exportedBy = { id: eb.id, email: eb.email, fullName: eb.fullName };
        }
      }

      setRestorePreview({
        fileName: file.name,
        fileSizeBytes: file.size,
        version: metaRecord.version,
        exportedAt: metaRecord.exportedAt,
        exportedBy,
        recordCounts: {
          users: (dataRecord.users as unknown[]).length,
          classes: (dataRecord.classes as unknown[]).length,
          enrollments: (dataRecord.enrollments as unknown[]).length,
          grades: (dataRecord.grades as unknown[]).length,
          attendanceRecords: (dataRecord.attendanceRecords as unknown[]).length,
          departments: (dataRecord.departments as unknown[]).length,
          auditLogs: (dataRecord.auditLogs as unknown[]).length,
        },
        payload: parsed,
      });
    } catch {
      setRestoreParseError('Could not parse JSON file. Ensure it is an unmodified SCIT database backup.');
    }
  };

  const handleOpenRestoreDialog = () => {
    if (!restorePreview) return;
    setRestoreConfirmText('');
    setRestoreError(null);
    setRestoreConfirmOpen(true);
  };

  const handleConfirmRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restorePreview || restoreConfirmText.trim() !== 'RESTORE') return;

    setRestoreSubmitting(true);
    setRestoreError(null);
    try {
      const res = await api.restoreDatabase(restorePreview.payload);
      onSettingsUpdated(res.settings);
      onDepartmentsUpdated(res.departments);
      setDatabaseStats(res.recordCounts);
      setRestoreConfirmOpen(false);
      setRestorePreview(null);
      setRestoreConfirmText('');
      await loadAll();
      setBanner({
        tone: 'success',
        title: 'Database Restored',
        text: `Restored institutional records (${res.recordCounts.users} users, ${res.recordCounts.classes} classes, ${res.recordCounts.enrollments} enrollments). Pre-restore rollback snapshot saved.`,
      });
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : 'Database restore failed.');
    } finally {
      setRestoreSubmitting(false);
    }
  };

  const debouncedSearchQuery = useDebouncedValue(searchQuery, 200);

  const deptById = useMemo(
    () => new Map(departments.map((d) => [d.id, d])),
    [departments]
  );

  const filteredUsers = useMemo(() => {
    const q = debouncedSearchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.identifier.toLowerCase().includes(q)
      );
    });
  }, [users, roleFilter, debouncedSearchQuery]);

  const { activeTeacherCount, activeStudentCount } = useMemo(() => {
    let teacherCount = 0;
    let studentCount = 0;
    for (const u of users) {
      if (!u.active) continue;
      if (u.role === 'teacher') teacherCount++;
      else if (u.role === 'student') studentCount++;
    }
    return { activeTeacherCount: teacherCount, activeStudentCount: studentCount };
  }, [users]);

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
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Institutional Governance
          </h1>
          <p className="mt-1 text-sm leading-snug text-slate-600 dark:text-slate-300">
            {settingsDraft.institutionName} · {settingsDraft.academicYear} · {settingsDraft.semester}
          </p>
        </div>

        <Button
          variant={activeTab === 'catalog' ? 'primary' : 'outline'}
          size="sm"
          onClick={() => onTabChange(activeTab === 'catalog' ? 'overview' : 'catalog')}
        >
          {activeTab === 'catalog' ? 'Back to Overview' : 'View All Classes & Catalog'}
        </Button>
      </div>

      <NotificationBanner notification={banner} onDismiss={() => setBanner(null)} />

      {activeTab === 'overview' && (
        <div className="space-y-6" data-testid="super-admin-analytics">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
            <Surface className="p-4 sm:p-5">
              <div className="text-xs text-slate-500">Institutional Pass Rate</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {analytics?.summary.passRate !== null && analytics?.summary.passRate !== undefined
                  ? `${analytics.summary.passRate.toFixed(1)}%`
                  : '-'}
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                Mean grade{' '}
                {analytics?.summary.averageGrade !== null &&
                analytics?.summary.averageGrade !== undefined
                  ? analytics.summary.averageGrade.toFixed(2)
                  : '-'}{' '}
                (pass ≥ {settingsDraft.passingGrade})
              </div>
            </Surface>
            <Surface className="p-4 sm:p-5">
              <div className="text-xs text-slate-500">Institution Attendance Rate</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {analytics?.summary.averageAttendanceRate !== null &&
                analytics?.summary.averageAttendanceRate !== undefined
                  ? `${analytics.summary.averageAttendanceRate.toFixed(1)}%`
                  : '-'}
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {activeTeacherCount} faculty ·{' '}
                {activeStudentCount} students
              </div>
            </Surface>
            <Surface className="p-4 sm:p-5">
              <div className="text-xs text-slate-500">At-Risk Flagged Enrollments</div>
              <div
                className={`mt-2 text-2xl font-bold font-mono tabular-nums ${
                  (analytics?.summary.flaggedTotalCount ?? 0) > 0
                    ? 'text-red-700'
                    : 'text-emerald-700'
                }`}
              >
                {analytics?.summary.flaggedTotalCount ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {analytics?.summary.excessiveAbsenceCount ?? 0} excessive absences ·{' '}
                {analytics?.summary.lowGradeTotalCount ?? 0} low/borderline standing
              </div>
            </Surface>
            <Surface className="p-4 sm:p-5">
              <div className="text-xs text-slate-500">Grade Release & Audit</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {analytics ? `${analytics.summary.releaseCompletionRate.toFixed(0)}%` : '0%'}
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {analytics?.summary.releasedSheetsCount ?? 0} /{' '}
                {analytics?.summary.totalPeriodSheets ?? classes.length * 5} sheets ·{' '}
                {auditLogs.length} audit events
              </div>
            </Surface>
          </div>

          {analytics && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch">
              <Surface className="lg:col-span-7 p-4 sm:p-5 flex flex-col justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Institution-Wide Period Performance Trend
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Mean period grades across {departments.length} departments and {classes.length} scheduled classes.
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
                <h2 className="text-sm font-semibold text-slate-900">
                  Institutional Grade Distribution
                </h2>
                <p className="mt-0.5 mb-4 text-xs text-slate-500">
                  Standing distribution across {analytics.summary.totalEnrollments} active seat enrollments.
                </p>
                <GradeDistributionBars bands={analytics.gradeBands} />
              </Surface>
            </div>
          )}

          <Surface className="overflow-hidden">
            <div className="border-b border-slate-200 px-4 sm:px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">
                Department Performance & Compliance Breakdown
              </h2>
            </div>
            {isMobile ? (
              <div className="divide-y divide-slate-200">
                {(analytics?.departments ?? []).map((d) => (
                  <div key={d.departmentId} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono font-semibold text-slate-900">{d.code}</div>
                        <div className="text-[11px] text-slate-600">{d.name}</div>
                      </div>
                      {d.flaggedCount > 0 ? (
                        <StatusTag tone="warning">{d.flaggedCount} flagged</StatusTag>
                      ) : (
                        <StatusTag tone="success">0 flagged</StatusTag>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 font-mono tabular-nums">
                      <div>
                        <div className="text-[10px] font-sans text-slate-500">Instr / Stu</div>
                        <div className="font-semibold text-slate-900">
                          {d.teacherCount} / {d.studentCount}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-sans text-slate-500">Classes</div>
                        <div className="font-semibold text-slate-900">{d.classCount}</div>
                      </div>
                      <div>
                        <div className="text-[10px] font-sans text-slate-500">Mean</div>
                        <div className="font-semibold text-slate-900">
                          {d.averageGrade !== null ? d.averageGrade.toFixed(2) : '-'}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 font-mono tabular-nums">
                      <span className="flex items-center gap-2 font-sans">
                        <span>Pass</span>
                        <MetricBar
                          value={d.passRate}
                          tone={
                            d.passRate === null
                              ? 'info'
                              : d.passRate >= 80
                                ? 'success'
                                : d.passRate >= 65
                                  ? 'warning'
                                  : 'danger'
                          }
                        />
                      </span>
                      <span>
                        Att:{' '}
                        {d.averageAttendanceRate !== null
                          ? `${d.averageAttendanceRate.toFixed(1)}%`
                          : '-'}{' '}
                        · Rel: {d.releaseCompletionRate.toFixed(0)}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 whitespace-nowrap">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Code</th>
                      <th className="px-4 py-2.5 font-medium">Department</th>
                      <th className="px-4 py-2.5 font-medium text-right">Instructors</th>
                      <th className="px-4 py-2.5 font-medium text-right">Students</th>
                      <th className="px-4 py-2.5 font-medium text-right">Classes</th>
                      <th className="px-4 py-2.5 font-medium text-right">Mean Grade</th>
                      <th className="px-4 py-2.5 font-medium text-right">Pass Rate</th>
                      <th className="px-4 py-2.5 font-medium text-right">Attendance</th>
                      <th className="px-4 py-2.5 font-medium text-right">Releases</th>
                      <th className="px-4 py-2.5 font-medium text-right">At Risk</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(analytics?.departments ?? []).map((d) => (
                      <tr key={d.departmentId} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                          {d.code}
                        </td>
                        <td className="px-4 py-2.5 text-slate-800">{d.name}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {d.teacherCount}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {d.studentCount}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {d.classCount}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {d.averageGrade !== null ? d.averageGrade.toFixed(2) : '-'}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <MetricBar
                            value={d.passRate}
                            tone={
                              d.passRate === null
                                ? 'info'
                                : d.passRate >= 80
                                  ? 'success'
                                  : d.passRate >= 65
                                    ? 'warning'
                                    : 'danger'
                            }
                          />
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {d.averageAttendanceRate !== null
                            ? `${d.averageAttendanceRate.toFixed(1)}%`
                            : '-'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {d.releaseCompletionRate.toFixed(0)}%
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {d.flaggedCount > 0 ? (
                            <StatusTag tone="warning">{d.flaggedCount} flagged</StatusTag>
                          ) : (
                            <StatusTag tone="success">0 flagged</StatusTag>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Surface>

          {analytics && analytics.auditBreakdown.length > 0 && (
            <Surface className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  Governance & Audit Event Distribution
                </h2>
                <button
                  type="button"
                  onClick={() => onTabChange('audit')}
                  className="text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                >
                  View Full Audit Trail
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {analytics.auditBreakdown.map((item) => (
                  <div
                    key={item.category}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5"
                  >
                    <div className="text-xs text-slate-500">{item.category}</div>
                    <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                      {item.count}
                    </div>
                  </div>
                ))}
              </div>
            </Surface>
          )}
        </div>
      )}

      {activeTab === 'departments' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <Surface className="lg:col-span-4 p-4 sm:p-5">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">
              {editingDepartment ? 'Edit Department' : 'Add Department'}
            </h2>
            <form onSubmit={handleSaveDepartment} className="space-y-3">
              <div>
                <Label htmlFor="sa-dept-code">Code</Label>
                <Input
                  id="sa-dept-code"
                  required
                  placeholder="BSBA"
                  value={deptCode}
                  onChange={(e) => setDeptCode(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="sa-dept-name">Department Name</Label>
                <Input
                  id="sa-dept-name"
                  required
                  placeholder="Business Administration"
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="sa-dept-desc">Description</Label>
                <Input
                  id="sa-dept-desc"
                  placeholder="Optional summary"
                  value={deptDesc}
                  onChange={(e) => setDeptDesc(e.target.value)}
                />
              </div>
              <Button type="submit" className="w-full">
                {editingDepartment ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                {editingDepartment ? 'Save Department Changes' : 'Create Department'}
              </Button>
              {editingDepartment && (
                <Button type="button" variant="outline" className="w-full" onClick={resetDepartmentForm}>
                  Cancel Editing
                </Button>
              )}
            </form>
          </Surface>

          <Surface className="lg:col-span-8 overflow-hidden">
            <div className="border-b border-slate-200 px-4 sm:px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">
                Institutional Departments
              </h2>
            </div>
            {isMobile ? (
              <div className="divide-y divide-slate-200">
                {departments.map((d) => (
                  <div key={d.id} className="p-4 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold text-slate-900">{d.code}</span>
                        <div className="font-medium text-slate-900 text-sm">{d.name}</div>
                        <div className="text-slate-600 mt-0.5">{d.description || '-'}</div>
                      </div>
                    </div>
                    <div className="flex justify-end gap-2 pt-1.5 border-t border-slate-100">
                      <Button size="sm" variant="outline" onClick={() => openEditDepartment(d)}>
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleDeleteDepartment(d)}
                        className="text-red-700 hover:bg-red-50"
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Code</th>
                      <th className="px-4 py-2.5 font-medium">Name</th>
                      <th className="px-4 py-2.5 font-medium">Description</th>
                      <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {departments.map((d) => (
                      <tr key={d.id}>
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                          {d.code}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{d.name}</td>
                        <td className="px-4 py-2.5 text-slate-600">{d.description || '-'}</td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditDepartment(d)}
                            className="mr-3 font-medium text-blue-900 hover:underline cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteDepartment(d)}
                            className="font-medium text-red-700 hover:underline cursor-pointer"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Surface>
        </div>
      )}

      {activeTab === 'accounts' && (
        <Surface className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full sm:w-auto sm:flex-1">
              <div className="relative w-full sm:min-w-[220px] sm:flex-1 sm:max-w-sm">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  placeholder="Search accounts..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-9"
                />
              </div>
              <Select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="w-full sm:w-44"
              >
                <option value="all">All Roles</option>
                <option value="super_admin">Super Admin</option>
                <option value="program_head">Program Head</option>
                <option value="teacher">Instructor</option>
                <option value="student">Student</option>
              </Select>
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setStudentBulkOpen(true)}
                className="flex-1 sm:flex-initial"
              >
                <Upload className="h-3.5 w-3.5" />
                Bulk Import Students
              </Button>
              <Button
                size="sm"
                onClick={openCreateUser}
                className="flex-1 sm:flex-initial"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Create Account
              </Button>
            </div>
          </div>

          {isMobile ? (
            <div className="space-y-3">
              {filteredUsers.map((u) => (
                <div
                  key={u.id}
                  className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono tabular-nums text-[11px] text-slate-500">
                        {u.identifier}
                      </div>
                      <div className="font-semibold text-sm text-slate-900 truncate">
                        {u.fullName}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">{u.email}</div>
                    </div>
                    <StatusTag tone={u.active ? 'success' : 'neutral'}>
                      {u.active ? 'Active' : 'Inactive'}
                    </StatusTag>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <StatusTag tone="info">{formatRoleLabel(u.role)}</StatusTag>
                    <span className="font-mono text-[11px] text-slate-700">
                      {u.departmentId ? deptById.get(u.departmentId)?.code ?? '-' : 'All'}
                      {u.role === 'student' ? ` · Year ${u.yearLevel ?? 1}` : ''}
                    </span>
                  </div>
                  <div className="flex justify-end gap-2 pt-1.5 border-t border-slate-100">
                    <Button size="sm" variant="outline" onClick={() => openEditUser(u)}>
                      Edit
                    </Button>
                    {u.id !== user.id && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleToggleUserStatus(u)}
                      >
                        {u.active ? 'Deactivate' : 'Activate'}
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">ID</th>
                    <th className="px-4 py-2.5 font-medium">Name</th>
                    <th className="px-4 py-2.5 font-medium">Role</th>
                    <th className="px-4 py-2.5 font-medium">Course / Dept &amp; Year</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.map((u) => (
                    <tr key={u.id}>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                        {u.identifier}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">{u.fullName}</div>
                        <div className="text-[11px] text-slate-500">{u.email}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusTag tone="info">{formatRoleLabel(u.role)}</StatusTag>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-700">
                        {u.departmentId ? deptById.get(u.departmentId)?.code ?? '-' : 'All'}
                        {u.role === 'student' ? ` · Year ${u.yearLevel ?? 1}` : ''}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusTag tone={u.active ? 'success' : 'neutral'}>
                          {u.active ? 'Active' : 'Inactive'}
                        </StatusTag>
                      </td>
                      <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditUser(u)}
                          className="text-blue-900 hover:underline font-medium cursor-pointer"
                        >
                          Edit
                        </button>
                        {u.id !== user.id && (
                          <button
                            type="button"
                            onClick={() => handleToggleUserStatus(u)}
                            className="text-slate-600 hover:underline font-medium cursor-pointer"
                          >
                            {u.active ? 'Deactivate' : 'Activate'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Surface>
      )}

      {activeTab === 'catalog' && (
        <div className="space-y-6">
          <Surface className="overflow-hidden">
            <div className="border-b border-slate-200 px-4 sm:px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">
                Institution-Wide Class Schedules ({classes.length})
              </h2>
            </div>
            {isMobile ? (
              <div className="divide-y divide-slate-200">
                {classes.map((c) => (
                  <div key={c.id} className="p-4 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-slate-700">
                        {c.department?.code}
                      </span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {c.rosterCount} students
                      </span>
                    </div>
                    <div className="font-semibold text-slate-900">
                      {c.subject?.code} - {c.subject?.title}
                    </div>
                    <div className="text-slate-700">
                      {c.section?.name} · {c.teacher?.fullName}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {c.room?.name} · {c.scheduleSlot}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Dept</th>
                      <th className="px-4 py-2.5 font-medium">Subject</th>
                      <th className="px-4 py-2.5 font-medium">Section</th>
                      <th className="px-4 py-2.5 font-medium">Room & Schedule</th>
                      <th className="px-4 py-2.5 font-medium">Instructor</th>
                      <th className="px-4 py-2.5 font-medium text-right">Students</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {classes.map((c) => (
                      <tr key={c.id}>
                        <td className="px-4 py-2.5 font-mono text-slate-700">
                          {c.department?.code}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {c.subject?.code} - {c.subject?.title}
                        </td>
                        <td className="px-4 py-2.5 text-slate-800">{c.section?.name}</td>
                        <td className="px-4 py-2.5 text-slate-600">
                          {c.room?.name} · {c.scheduleSlot}
                        </td>
                        <td className="px-4 py-2.5 text-slate-800">{c.teacher?.fullName}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {c.rosterCount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Surface>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Surface className="p-4 sm:p-5">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">
                Subjects ({subjects.length})
              </h3>
              <ul className="space-y-1.5 text-xs text-slate-700">
                {subjects.map((s) => (
                  <li key={s.id} className="flex justify-between gap-2 border-b border-slate-100 pb-1">
                    <span className="font-medium">{s.code} · {s.title}</span>
                    <span className="font-mono text-slate-500">{s.units}u</span>
                  </li>
                ))}
              </ul>
            </Surface>
            <Surface className="p-4 sm:p-5">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">
                Sections ({sections.length})
              </h3>
              <ul className="space-y-1.5 text-xs text-slate-700">
                {sections.map((s) => (
                  <li key={s.id} className="flex justify-between gap-2 border-b border-slate-100 pb-1">
                    <span className="font-medium">{s.name}</span>
                    <span className="text-slate-500">Year {s.yearLevel}</span>
                  </li>
                ))}
              </ul>
            </Surface>
            <Surface className="p-4 sm:p-5">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">
                Rooms ({rooms.length})
              </h3>
              <ul className="space-y-1.5 text-xs text-slate-700">
                {rooms.map((r) => (
                  <li key={r.id} className="flex justify-between gap-2 border-b border-slate-100 pb-1">
                    <span className="font-medium">{r.name}</span>
                    <span className="text-slate-500">{r.building} ({r.capacity})</span>
                  </li>
                ))}
              </ul>
            </Surface>
          </div>
        </div>
      )}

      {activeTab === 'settings' && (
        <div className="space-y-6 max-w-4xl">
          <Surface className="p-4 sm:p-6">
            <h2 className="text-base font-semibold text-slate-900 mb-4">
              System-Wide Academic Settings
            </h2>
            <form onSubmit={handleSaveSettings} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="set-inst">Institution Name</Label>
                  <Input
                    id="set-inst"
                    required
                    value={settingsDraft.institutionName}
                    onChange={(e) =>
                      setSettingsDraft((p) => ({ ...p, institutionName: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="set-pass">Passing Grade Threshold</Label>
                  <Input
                    id="set-pass"
                    type="number"
                    min="50"
                    max="95"
                    value={settingsDraft.passingGrade}
                    onChange={(e) =>
                      setSettingsDraft((p) => ({
                        ...p,
                        passingGrade: Number(e.target.value) || 75,
                      }))
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="set-ay">Academic Year</Label>
                  <Input
                    id="set-ay"
                    required
                    value={settingsDraft.academicYear}
                    onChange={(e) =>
                      setSettingsDraft((p) => ({ ...p, academicYear: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="set-sem">Semester</Label>
                  <Input
                    id="set-sem"
                    required
                    value={settingsDraft.semester}
                    onChange={(e) =>
                      setSettingsDraft((p) => ({ ...p, semester: e.target.value }))
                    }
                  />
                </div>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-800 mb-2">
                  Default Period Weights (Total 100%)
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 items-end">
                  {GRADING_PERIODS.map((period) => (
                    <div key={period}>
                      <Label className="whitespace-nowrap">{period} (%)</Label>
                      <Input
                        type="number"
                        value={settingsDraft.defaultPeriodWeights[period]}
                        onChange={(e) =>
                          setSettingsDraft((p) => ({
                            ...p,
                            defaultPeriodWeights: {
                              ...p.defaultPeriodWeights,
                              [period]: Number(e.target.value) || 0,
                            },
                          }))
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end">
                <Button type="submit" className="w-full sm:w-auto">
                  <Save className="h-4 w-4" />
                  Save Institutional Settings
                </Button>
              </div>
            </form>
          </Surface>

          <Surface className="p-4 sm:p-6 space-y-5" data-testid="database-backup-restore-card">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-900">
                  <Database className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Database Backup &amp; Restore
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Export a versioned JSON snapshot of institutional records or restore from a verified backup with automatic pre-restore rollback protection.
                  </p>
                </div>
              </div>
              <StatusTag tone="info">Super Admin Only</StatusTag>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {[
                { label: 'Users', value: databaseStats?.users ?? users.length },
                { label: 'Classes', value: databaseStats?.classes ?? classes.length },
                { label: 'Enrollments', value: databaseStats?.enrollments ?? null },
                { label: 'Grades', value: databaseStats?.grades ?? null },
                { label: 'Attendance Records', value: databaseStats?.attendanceRecords ?? null },
              ].map((metric) => (
                <div
                  key={metric.label}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5"
                >
                  <div className="text-[11px] font-medium text-slate-500">{metric.label}</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                    {metric.value !== null ? metric.value.toLocaleString() : '-'}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-lg border border-slate-200 p-4 flex flex-col justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Export Database Backup</h3>
                  <p className="mt-1 text-xs text-slate-600">
                    Downloads a complete snapshot (<span className="font-mono">academic-db-backup-YYYY-MM-DD.json</span>) containing all collections, metadata, and record counts. Every export is logged in Audit Logs.
                  </p>
                  {backupError && (
                    <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                      {backupError}
                    </div>
                  )}
                </div>
                <div>
                  <Button
                    variant="primary"
                    onClick={handleDownloadBackup}
                    disabled={backupDownloading}
                    className="w-full sm:w-auto"
                    data-testid="download-backup-button"
                  >
                    {backupDownloading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Generating Backup...
                      </>
                    ) : (
                      <>
                        <Download className="h-4 w-4" />
                        Download Backup (.json)
                      </>
                    )}
                  </Button>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 p-4 flex flex-col justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Restore from Backup</h3>
                  <p className="mt-1 text-xs text-slate-600">
                    Select a <span className="font-mono">.json</span> backup file to inspect its metadata and record counts before confirming a restore.
                  </p>
                  {restoreParseError && (
                    <div
                      className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                      role="alert"
                    >
                      {restoreParseError}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={restoreFileInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleBackupFileChange}
                    className="sr-only"
                    aria-label="Select backup JSON file"
                    data-testid="restore-file-input"
                  />
                  <Button
                    variant="outline"
                    onClick={() => restoreFileInputRef.current?.click()}
                    disabled={restoreSubmitting}
                    className="w-full sm:w-auto"
                  >
                    <FileUp className="h-4 w-4" />
                    Select Backup File (.json)
                  </Button>
                  {restorePreview && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setRestorePreview(null);
                        setRestoreParseError(null);
                        setRestoreError(null);
                      }}
                    >
                      Clear
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {restorePreview && (
              <div
                className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 space-y-4"
                data-testid="restore-preview-panel"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-amber-800" />
                      <span className="text-sm font-semibold text-slate-900">
                        Staged Backup Preview
                      </span>
                      <StatusTag tone="warning">v{restorePreview.version}</StatusTag>
                    </div>
                    <p className="mt-1 text-xs text-slate-700 font-mono">
                      {restorePreview.fileName} ({formatBackupFileSize(restorePreview.fileSizeBytes)})
                    </p>
                  </div>
                  <div className="text-xs text-slate-700 space-y-0.5 sm:text-right">
                    <div>
                      <span className="font-medium text-slate-900">Exported:</span>{' '}
                      {formatBackupTimestamp(restorePreview.exportedAt)}
                    </div>
                    {restorePreview.exportedBy && (
                      <div>
                        <span className="font-medium text-slate-900">By:</span>{' '}
                        {restorePreview.exportedBy.fullName} ({restorePreview.exportedBy.email})
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                  {[
                    { label: 'Users', value: restorePreview.recordCounts.users },
                    { label: 'Departments', value: restorePreview.recordCounts.departments },
                    { label: 'Classes', value: restorePreview.recordCounts.classes },
                    { label: 'Enrollments', value: restorePreview.recordCounts.enrollments },
                    { label: 'Grades', value: restorePreview.recordCounts.grades },
                    { label: 'Attendance', value: restorePreview.recordCounts.attendanceRecords },
                    { label: 'Audit Logs', value: restorePreview.recordCounts.auditLogs },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded-lg border border-amber-200/80 bg-white px-2.5 py-2"
                    >
                      <div className="text-[11px] text-slate-500">{item.label}</div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                        {item.value.toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <p className="text-xs text-slate-700">
                    A pre-restore rollback file is created automatically and your active Super Admin account remains active.
                  </p>
                  <Button
                    variant="danger"
                    onClick={handleOpenRestoreDialog}
                    data-testid="open-restore-dialog-button"
                    className="w-full sm:w-auto"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Review &amp; Restore Database...
                  </Button>
                </div>
              </div>
            )}
          </Surface>
        </div>
      )}

      {activeTab === 'history' && (
        <HistoryLogsSection
          title="Institutional Academic History Logs"
          records={historyData?.records ?? []}
          terms={historyData?.terms ?? []}
          departments={historyData?.departments ?? departments}
          settings={historyData?.settings ?? settingsDraft}
          currentUser={user}
          onRecordUpdated={async () => {
            const [histRes, auditRes] = await Promise.all([
              api.getHistoryRecords(),
              api.getAuditLogs(),
            ]);
            setHistoryData(histRes);
            setAuditLogs(auditRes.auditLogs);
          }}
          showDepartmentFilter
          emptyMessage="No past institutional class records match the selected school year, semester, or search query."
        />
      )}

      {activeTab === 'audit' && (
        <AuditLogsSection
          title="Institution-Wide Audit History"
          logs={auditLogs}
          departments={departments}
          settings={settingsDraft}
          emptyMessage="No institutional audit events match the selected academic year and semester."
        />
      )}

      {/* Modal: Create/Edit Account */}
      <Dialog
        open={acctOpen}
        onClose={() => setAcctOpen(false)}
        title={editingUser ? `Edit ${editingUser.fullName}` : 'Create Institutional Account'}
      >
        <form onSubmit={handleSaveUser} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="sa-acct-role">Role</Label>
              <Select
                id="sa-acct-role"
                value={acctRole}
                onChange={(e) => setAcctRole(e.target.value as UserRole)}
              >
                <option value="program_head">Program Head (Admin)</option>
                <option value="teacher">Instructor</option>
                <option value="student">Student</option>
                <option value="super_admin">Super Admin</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="sa-acct-dept">Department</Label>
              <Select
                id="sa-acct-dept"
                disabled={acctRole === 'super_admin'}
                value={acctDeptId}
                onChange={(e) => setAcctDeptId(e.target.value)}
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} - {d.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            <Label htmlFor="sa-acct-id">Identifier (Employee / Admin / Student ID)</Label>
            <Input
              id="sa-acct-id"
              required
              value={acctId}
              onChange={(e) => setAcctId(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="sa-acct-name">Full Name</Label>
            <Input
              id="sa-acct-name"
              required
              value={acctName}
              onChange={(e) => setAcctName(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="sa-acct-email">Email</Label>
            <Input
              id="sa-acct-email"
              type="email"
              required
              value={acctEmail}
              onChange={(e) => setAcctEmail(e.target.value)}
            />
          </div>
          {acctRole === 'student' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="sa-acct-year">Year Level</Label>
                <Select
                  id="sa-acct-year"
                  value={acctYearLevel}
                  onChange={(e) => setAcctYearLevel(Number(e.target.value) || 1)}
                >
                  {[1, 2, 3, 4, 5, 6].map((yr) => (
                    <option key={yr} value={yr}>
                      Year {yr}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="sa-acct-rfid">RFID Tag (Optional)</Label>
                <Input
                  id="sa-acct-rfid"
                  placeholder="Optional / blank"
                  value={acctRfid}
                  onChange={(e) => setAcctRfid(e.target.value)}
                />
              </div>
            </div>
          )}
          <div className="flex flex-wrap-reverse sm:flex-nowrap justify-end gap-2.5 sm:gap-3 pt-2">
            <Button
              variant="outline"
              onClick={() => setAcctOpen(false)}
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

      <Dialog
        open={restoreConfirmOpen}
        onClose={() => {
          if (!restoreSubmitting) setRestoreConfirmOpen(false);
        }}
        title="Confirm Institutional Database Restore"
        description="This replaces current academic collections with the uploaded backup snapshot."
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleConfirmRestore} className="space-y-4">
          <div className="rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs text-red-900 space-y-1.5">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
              <span>Overwrite Warning &amp; Safety Safeguards</span>
            </div>
            <ul className="list-disc pl-5 space-y-1 text-red-800">
              <li>
                All current departments, users, classes, enrollments, grades, and attendance records will be replaced.
              </li>
              <li>
                An automatic pre-restore rollback snapshot (<span className="font-mono">data/academic_db.pre-restore.json</span>) is saved first.
              </li>
              <li>
                Your active Super Admin account (<span className="font-mono">{user.email}</span>) is preserved so you remain signed in.
              </li>
            </ul>
          </div>

          {restorePreview && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
              <div>
                <span className="font-semibold text-slate-900">Backup File:</span>{' '}
                <span className="font-mono">{restorePreview.fileName}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-900">Exported At:</span>{' '}
                {formatBackupTimestamp(restorePreview.exportedAt)}
              </div>
              <div className="font-mono tabular-nums pt-1 text-slate-800">
                {restorePreview.recordCounts.users} users · {restorePreview.recordCounts.classes} classes · {restorePreview.recordCounts.enrollments} enrollments · {restorePreview.recordCounts.grades} grades · {restorePreview.recordCounts.attendanceRecords} attendance records
              </div>
            </div>
          )}

          <div>
            <Label htmlFor="restore-confirm-input">
              Type <span className="font-mono font-bold text-red-700">RESTORE</span> to proceed
            </Label>
            <Input
              id="restore-confirm-input"
              value={restoreConfirmText}
              onChange={(e) => setRestoreConfirmText(e.target.value)}
              placeholder="Type RESTORE"
              autoComplete="off"
              disabled={restoreSubmitting}
              data-testid="restore-confirm-input"
            />
          </div>

          {restoreError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800" role="alert">
              {restoreError}
            </div>
          )}

          <div className="flex flex-wrap-reverse sm:flex-nowrap justify-end gap-2.5 sm:gap-3 pt-1">
            <Button
              variant="outline"
              onClick={() => setRestoreConfirmOpen(false)}
              disabled={restoreSubmitting}
              className="w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              disabled={restoreSubmitting || restoreConfirmText.trim() !== 'RESTORE'}
              className="w-full sm:w-auto"
              data-testid="confirm-restore-button"
            >
              {restoreSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Restoring Database...
                </>
              ) : (
                <>
                  <RotateCcw className="h-4 w-4" />
                  Confirm Database Restore
                </>
              )}
            </Button>
          </div>
        </form>
      </Dialog>

      <BulkImportModal
        open={studentBulkOpen}
        onClose={() => setStudentBulkOpen(false)}
        mode="student"
        title="Bulk Import Students (Institutional)"
        subtitle="Import student accounts across courses using Course and Year columns."
        defaultCourse={departments[0]?.code ?? 'BSIT'}
        onImport={handleBulkImportStudents}
      />
    </div>
  );
}
