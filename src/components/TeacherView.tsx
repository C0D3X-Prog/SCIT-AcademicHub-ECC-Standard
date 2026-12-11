import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  CalendarPlus,
  Check,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  Lock,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Square,
  Trash2,
  Upload,
  UserCheck,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { api, ClassDetailResponse, EnrichedClass, isAbortError } from '../lib/api';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { useIsMobile } from '../lib/useMediaQuery';
import {
  analyzeClass,
  buildFlaggedStudentOverview,
  FlaggedQuickActionType,
  FlaggedStudentTarget,
  isStudentFlagged,
  resolveFlaggedStudentTarget,
  StudentRiskRecord,
  WorkspaceAnalyticsPayload,
} from '../lib/analytics';
import { exportClassRecordToXlsx, ParsedBulkRow } from '../lib/excel';
import {
  computeAttendanceSummaryForStudent,
  computePeriodGrade,
  computeSemestralGrade,
  resolveDepartmentWeights,
  round2,
  validateWeightsSum,
} from '../lib/grading';
import {
  describeClassCourseScope,
  filterEligibleStudentsForClass,
  filterRosterStudents,
} from '../lib/roster';
import {
  ActivityType,
  AttendanceStatus,
  ComponentWeights,
  ComputedPeriodGrade,
  GRADING_PERIODS,
  GradingPeriod,
  IncStatus,
  PeriodGradeInput,
  PeriodMaxConfig,
  PeriodPermits,
  PeriodWeights,
  StudentPeriodGrade,
  SystemSettings,
  UserAccount,
} from '../types/academic';
import {
  buildClassChecklistBucketIndex,
  computeLegacyPermitFlag,
  DEFAULT_INC_STATUS,
  isEnrollmentDropped,
  resolveAutoStatusFromPermits,
  resolveIncPermits,
} from '../lib/checklist';
import {
  isAttendanceSessionOpen,
  summarizeSessionRollCall,
} from '../lib/attendance';
import { BulkImportModal } from './BulkImportModal';
import { FlaggedBadge } from './FlaggedBadge';
import { FlaggedStudentOverviewDialog } from './FlaggedStudentOverviewDialog';
import { HistoryLogsSection } from './HistoryLogsSection';
import { ScheduleTimetable } from './ScheduleTimetable';
import { SearchableClassCombobox } from './SearchableClassCombobox';
import { SearchableStudentCombobox } from './SearchableStudentCombobox';
import { StudentLocationDialog } from './StudentLocationDialog';
import { TeacherAnalyticsSection, TeacherRiskAlertStrip } from './TeacherAnalyticsSection';
import { TeacherChecklistSection } from './TeacherChecklistSection';
import {
  GradebookDesktopRow,
  GradebookMobileCard,
  SemestralAverageDesktopRow,
  SemestralAverageMobileCard,
} from './TeacherGradebookRows';
import { HistoryRecordsPayload } from '../lib/history';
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

export type TeacherTab = 'gradebook' | 'analytics' | 'activities' | 'attendance' | 'roster' | 'checklist' | 'config' | 'history';

const EMPTY_INPUT: PeriodGradeInput = {
  qaScore: 0,
  profScore: 0,
  attScore: 0,
  attitudeScore: 0,
  examScore: 0,
  adjustment: 0,
};

export function TeacherView({
  user,
  settings,
  activeTab,
  onTabChange,
}: {
  user: UserAccount;
  settings: SystemSettings;
  activeTab: TeacherTab;
  onTabChange: (tab: TeacherTab) => void;
}) {
  const isMobile = useIsMobile();
  const [classes, setClasses] = useState<EnrichedClass[]>([]);
  const [selectedClassId, setSelectedClassId] = useState('');
  const [detail, setDetail] = useState<ClassDetailResponse | null>(null);
  const [allStudents, setAllStudents] = useState<UserAccount[]>([]);
  const [selectedPeriod, setSelectedPeriod] = useState<GradingPeriod | 'Average'>('Prelim');
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<AppNotification | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [workspaceAnalytics, setWorkspaceAnalytics] = useState<WorkspaceAnalyticsPayload | null>(null);
  const [historyData, setHistoryData] = useState<HistoryRecordsPayload | null>(null);
  const [focusedFlaggedTarget, setFocusedFlaggedTarget] = useState<FlaggedStudentTarget | null>(null);
  const [inspectingFlaggedStudentId, setInspectingFlaggedStudentId] = useState<string | null>(null);
  const focusedBannerRef = useRef<HTMLDivElement | null>(null);
  const focusedRowRef = useRef<HTMLTableRowElement | null>(null);

  // Editable grade buffer for active period
  const [draftGrades, setDraftGrades] = useState<Record<string, PeriodGradeInput>>({});
  const [dirtyGrades, setDirtyGrades] = useState(false);
  const [savingGrades, setSavingGrades] = useState(false);

  // Roster modal & add/drop student state
  const [addStudentId, setAddStudentId] = useState('');
  const [rosterSearchQuery, setRosterSearchQuery] = useState('');
  const [rosterBulkOpen, setRosterBulkOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<UserAccount | null>(null);
  const [confirmDrop, setConfirmDrop] = useState<{ student: UserAccount; reason: string } | null>(null);
  const [droppingStudent, setDroppingStudent] = useState(false);
  const [reinstatingStudentId, setReinstatingStudentId] = useState<string | null>(null);
  const [locatorOpen, setLocatorOpen] = useState(false);
  const [locatorStudentId, setLocatorStudentId] = useState<string | null>(null);

  // Activity modal state
  const [actModalOpen, setActModalOpen] = useState(false);
  const [actPeriod, setActPeriod] = useState<GradingPeriod>('Prelim');
  const [actDate, setActDate] = useState('2026-11-25');
  const [actTitle, setActTitle] = useState('');
  const [actType, setActType] = useState<ActivityType>('Quiz');
  const [actMax, setActMax] = useState(20);
  const [actScores, setActScores] = useState<Record<string, number>>({});
  const [selectedActId, setSelectedActId] = useState<string>('');
  const [editActScores, setEditActScores] = useState<Record<string, number>>({});

  // Attendance modal & live roll-call state
  const [sesModalOpen, setSesModalOpen] = useState(false);
  const [sesPeriod, setSesPeriod] = useState<GradingPeriod>('Prelim');
  const [sesDate, setSesDate] = useState('2026-11-25');
  const [sesTopic, setSesTopic] = useState('');
  const [startingSession, setStartingSession] = useState(false);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [editSesRecords, setEditSesRecords] = useState<Partial<Record<string, AttendanceStatus>>>({});
  const [rfidScanCode, setRfidScanCode] = useState('');
  const [rfidScanMode, setRfidScanMode] = useState<'Present' | 'Late'>('Present');
  const [rfidScanLoading, setRfidScanLoading] = useState(false);
  const [rfidScanFeedback, setRfidScanFeedback] = useState<{
    tone: 'success' | 'warning' | 'danger';
    text: string;
  } | null>(null);
  const [attendanceSearchQuery, setAttendanceSearchQuery] = useState('');
  const [closingSession, setClosingSession] = useState(false);
  const [markingStudentId, setMarkingStudentId] = useState<string | null>(null);
  const rfidInputRef = useRef<HTMLInputElement | null>(null);

  // Config drafts
  const [draftCompWeights, setDraftCompWeights] = useState<ComponentWeights>({
    qa: 30,
    attendance: 20,
    exam: 50,
  });
  const [draftPeriodWeights, setDraftPeriodWeights] = useState<PeriodWeights>({
    Prelim: 20,
    Premid: 20,
    Midterm: 20,
    Prefinal: 20,
    Final: 20,
  });
  const [draftMaxScores, setDraftMaxScores] = useState<Record<GradingPeriod, PeriodMaxConfig> | null>(null);

  const deptWeights = useMemo(
    () => resolveDepartmentWeights(detail?.department, settings),
    [detail?.department, settings]
  );

  const savedGradesMap = useMemo(() => {
    const map = new Map<string, StudentPeriodGrade>();
    if (!detail) return map;
    for (const g of detail.grades) {
      map.set(`${g.studentId}::${g.period}`, g);
    }
    return map;
  }, [detail]);

  const loadClasses = async (signal?: AbortSignal) => {
    const res = await api.getClasses({ signal });
    if (signal?.aborted) return;
    setClasses(res.classes);
    if (res.classes.length === 0) {
      setSelectedClassId('');
      setDetail(null);
    } else if (!selectedClassId || !res.classes.some((c) => c.id === selectedClassId)) {
      setSelectedClassId(res.classes[0].id);
    }
  };

  const loadDetail = async (classId: string, signal?: AbortSignal) => {
    const [res, analyticsRes] = await Promise.all([
      api.getClassDetail(classId, { signal }),
      api.getAnalytics({ signal }).catch((err) => {
        if (isAbortError(err)) throw err;
        return null;
      }),
    ]);
    if (signal?.aborted) return;
    setDetail(res);
    if (analyticsRes) setWorkspaceAnalytics(analyticsRes);
    const resolved = resolveDepartmentWeights(res.department, settings);
    setDraftCompWeights(resolved.componentWeights);
    setDraftPeriodWeights(resolved.periodWeights);
    setDraftMaxScores(res.classAssignment.periodMaxScores);
    if (res.activities.length > 0 && !res.activities.some((a) => a.id === selectedActId)) {
      setSelectedActId(res.activities[0].id);
    }
    if (res.sessions.length > 0 && !res.sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(res.sessions[0].id);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    Promise.all([
      loadClasses(signal),
      api.getUsers({ role: 'student' }, { signal }),
      api.getHistoryRecords({ signal }).catch((err) => {
        if (isAbortError(err)) throw err;
        return null;
      }),
    ])
      .then(([, stuRes, histRes]) => {
        if (signal.aborted) return;
        setAllStudents(stuRes.users);
        if (histRes) setHistoryData(histRes);
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        setBanner({
          tone: 'danger',
          text: err instanceof Error ? err.message : 'Failed to load instructor classes.',
        });
      })
      .finally(() => {
        if (!signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (!selectedClassId) return;
    const controller = new AbortController();
    setAddStudentId('');
    setRosterSearchQuery('');
    setFocusedFlaggedTarget(null);
    setInspectingFlaggedStudentId(null);
    loadDetail(selectedClassId, controller.signal).catch((err) => {
      if (isAbortError(err)) return;
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to load class detail.',
      });
    });

    return () => {
      controller.abort();
    };
  }, [selectedClassId]);

  useEffect(() => {
    if (!focusedFlaggedTarget) return;
    const raf = requestAnimationFrame(() => {
      const rowEl = focusedRowRef.current;
      const bannerEl = focusedBannerRef.current;
      if (rowEl) {
        rowEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      if (bannerEl) {
        const rect = bannerEl.getBoundingClientRect();
        if (rect.top < 80) {
          bannerEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [focusedFlaggedTarget, activeTab, selectedPeriod, activeSessionId]);

  // Populate draftGrades when detail or selectedPeriod changes
  useEffect(() => {
    if (!detail || selectedPeriod === 'Average') return;
    const map: Record<string, PeriodGradeInput> = {};
    for (const stu of detail.students) {
      const row = savedGradesMap.get(`${stu.id}::${selectedPeriod}`);
      map[stu.id] = row
        ? {
            qaScore: row.qaScore,
            profScore: row.profScore,
            attScore: row.attScore,
            attitudeScore: row.attitudeScore,
            examScore: row.examScore,
            adjustment: row.adjustment,
          }
        : { ...EMPTY_INPUT };
    }
    setDraftGrades(map);
    setDirtyGrades(false);
  }, [detail, selectedPeriod, savedGradesMap]);

  // Populate activity edit buffer
  useEffect(() => {
    if (!detail || !selectedActId) return;
    const map: Record<string, number> = {};
    for (const stu of detail.students) {
      map[stu.id] =
        detail.activityScores.find(
          (s) => s.activityId === selectedActId && s.studentId === stu.id
        )?.score ?? 0;
    }
    setEditActScores(map);
  }, [detail, selectedActId]);

  // Populate attendance edit buffer (keep open session students unmarked until recorded)
  useEffect(() => {
    if (!detail || !activeSessionId) return;
    const activeSes = detail.sessions.find((s) => s.id === activeSessionId);
    const isOpen = isAttendanceSessionOpen(activeSes);
    const map: Partial<Record<string, AttendanceStatus>> = {};
    for (const stu of detail.students) {
      const existing = detail.attendanceRecords.find(
        (r) => r.sessionId === activeSessionId && r.studentId === stu.id
      );
      if (existing) {
        map[stu.id] = existing.status;
      } else if (!isOpen) {
        map[stu.id] = 'Present';
      }
    }
    setEditSesRecords(map);
  }, [detail, activeSessionId]);

  useEffect(() => {
    setRfidScanFeedback(null);
    setRfidScanCode('');
  }, [activeSessionId, selectedClassId]);

  const sortedRoster = useMemo(() => {
    if (!detail) return [];
    const stuMap = new Map(detail.students.map((s) => [s.id, s]));
    return [...detail.enrollments]
      .sort((a, b) => a.masterlistNo - b.masterlistNo)
      .map((enrollment) => ({
        enrollment,
        student: stuMap.get(enrollment.studentId)!,
      }))
      .filter((item) => Boolean(item.student));
  }, [detail]);

  const incMap = useMemo(() => {
    const map: Record<string, NonNullable<ClassDetailResponse['incRecords']>[number]> = {};
    if (!detail) return map;
    for (const rec of detail.incRecords) {
      map[rec.studentId] = rec;
    }
    return map;
  }, [detail]);

  const activeRoster = useMemo(
    () =>
      sortedRoster.filter(
        ({ enrollment, student }) => !isEnrollmentDropped(enrollment, incMap[student.id])
      ),
    [sortedRoster, incMap]
  );

  const droppedRosterCount = sortedRoster.length - activeRoster.length;

  const checklistBucketIndex = useMemo(
    () =>
      buildClassChecklistBucketIndex(
        detail?.checklists ?? [],
        detail?.checklistEntries ?? []
      ),
    [detail?.checklists, detail?.checklistEntries]
  );

  const savedComputedByStudent = useMemo(() => {
    const out: Record<string, Record<GradingPeriod, ComputedPeriodGrade>> = {};
    if (!detail) return out;
    const classAssignment = detail.classAssignment;
    for (const { student } of sortedRoster) {
      const byPeriod = {} as Record<GradingPeriod, ComputedPeriodGrade>;
      for (const period of GRADING_PERIODS) {
        const input =
          savedGradesMap.get(`${student.id}::${period}`) ?? EMPTY_INPUT;
        byPeriod[period] = computePeriodGrade(
          input,
          classAssignment.periodMaxScores[period],
          classAssignment.componentWeights,
          detail.passingGrade,
          false,
          checklistBucketIndex.getBucket(period, student.id)
        );
      }
      out[student.id] = byPeriod;
    }
    return out;
  }, [detail, sortedRoster, savedGradesMap, checklistBucketIndex]);

  const semestralByStudent = useMemo(() => {
    const out: Record<string, ReturnType<typeof computeSemestralGrade>> = {};
    if (!detail) return out;
    const classAssignment = detail.classAssignment;
    for (const { student } of sortedRoster) {
      const periodRes = savedComputedByStudent[student.id];
      if (!periodRes) continue;
      const inc = incMap[student.id];
      out[student.id] = computeSemestralGrade(
        periodRes,
        inc?.finalAdjustment ?? 0,
        classAssignment.periodWeights,
        detail.passingGrade,
        inc?.incStatus ?? 'INCOMPLETE'
      );
    }
    return out;
  }, [detail, sortedRoster, savedComputedByStudent, incMap]);

  const cls = detail?.classAssignment;
  const allDepartments = useMemo(() => {
    if (detail?.departments && detail.departments.length > 0) {
      return detail.departments;
    }
    return detail?.department ? [detail.department] : [];
  }, [detail?.departments, detail?.department]);

  const deptCodeById = useMemo(
    () => new Map(allDepartments.map((d) => [d.id, d.code])),
    [allDepartments]
  );

  const debouncedRosterSearchQuery = useDebouncedValue(rosterSearchQuery, 200);
  const debouncedAttendanceSearchQuery = useDebouncedValue(attendanceSearchQuery, 200);

  const filteredRoster = useMemo(() => {
    return filterRosterStudents(sortedRoster, debouncedRosterSearchQuery, {
      deptCodeById,
      fallbackCourseCode: detail?.department?.code,
    });
  }, [sortedRoster, debouncedRosterSearchQuery, deptCodeById, detail?.department?.code]);

  const sortedAttendanceSessions = useMemo(() => {
    if (!detail) return [];
    return [...detail.sessions].sort((a, b) => {
      const aOpen = isAttendanceSessionOpen(a) ? 0 : 1;
      const bOpen = isAttendanceSessionOpen(b) ? 0 : 1;
      if (aOpen !== bOpen) return aOpen - bOpen;
      return (
        b.date.localeCompare(a.date) ||
        b.createdAt.localeCompare(a.createdAt)
      );
    });
  }, [detail]);

  const activeAttendanceSession = useMemo(
    () => detail?.sessions.find((s) => s.id === activeSessionId) ?? null,
    [detail?.sessions, activeSessionId]
  );

  const { activeRecordByStudentId, activeRollSummary } = useMemo(() => {
    if (!detail || !activeAttendanceSession) {
      return {
        activeRecordByStudentId: new Map<string, ClassDetailResponse['attendanceRecords'][number]>(),
        activeRollSummary: { present: 0, late: 0, excused: 0, absent: 0, unmarked: 0 },
      };
    }
    const sessionRecords = detail.attendanceRecords.filter(
      (r) => r.sessionId === activeAttendanceSession.id
    );
    return {
      activeRecordByStudentId: new Map(sessionRecords.map((r) => [r.studentId, r])),
      activeRollSummary: summarizeSessionRollCall(
        activeRoster.map(({ student }) => student.id),
        sessionRecords
      ),
    };
  }, [detail, activeAttendanceSession, activeRoster]);

  const filteredAttendanceRoster = useMemo(() => {
    const query = debouncedAttendanceSearchQuery.trim().toLowerCase();
    if (!query) return activeRoster;
    return activeRoster.filter(({ student }) =>
      student.fullName.toLowerCase().includes(query) ||
      student.identifier.toLowerCase().includes(query) ||
      (student.rfid ?? '').toLowerCase().includes(query)
    );
  }, [activeRoster, debouncedAttendanceSearchQuery]);

  const attendanceSummaryByStudentId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeAttendanceSummaryForStudent>>();
    if (!detail) return map;
    for (const { student } of activeRoster) {
      map.set(
        student.id,
        computeAttendanceSummaryForStudent(
          detail.sessions,
          detail.attendanceRecords,
          student.id
        )
      );
    }
    return map;
  }, [detail, activeRoster]);

  const classRiskSummary = useMemo(() => {
    if (!detail) return null;
    return analyzeClass({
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
    });
  }, [detail]);

  const flaggedStudentMap = useMemo(() => {
    const map = new Map<string, StudentRiskRecord>();
    if (!classRiskSummary) return map;
    for (const stu of classRiskSummary.students) {
      if (isStudentFlagged(stu)) {
        map.set(stu.studentId, stu);
      }
    }
    return map;
  }, [classRiskSummary]);

  const inspectingFlaggedOverview = useMemo(() => {
    if (!detail || !inspectingFlaggedStudentId) return null;
    const stu = flaggedStudentMap.get(inspectingFlaggedStudentId);
    if (!stu) return null;
    return buildFlaggedStudentOverview({
      student: stu,
      classAssignment: detail.classAssignment,
      grades: detail.grades,
      incRecord: incMap[stu.studentId],
      sessions: detail.sessions,
      attendanceRecords: detail.attendanceRecords,
      checklists: detail.checklists,
      checklistEntries: detail.checklistEntries,
      passingGrade: detail.passingGrade,
    });
  }, [detail, inspectingFlaggedStudentId, flaggedStudentMap, incMap]);

  const handleJumpFromAnalytics = (
    student: StudentRiskRecord,
    action: FlaggedQuickActionType,
    options?: {
      targetPeriod?: GradingPeriod;
      targetSessionId?: string;
      targetChecklistId?: string;
    }
  ) => {
    if (!detail) return;
    const target = resolveFlaggedStudentTarget({
      student,
      action,
      sessions: detail.sessions,
      attendanceRecords: detail.attendanceRecords,
      overridePeriod: options?.targetPeriod,
      overrideSessionId: options?.targetSessionId,
      overrideChecklistId: options?.targetChecklistId,
    });
    setInspectingFlaggedStudentId(null);
    setFocusedFlaggedTarget(target);
    if (action === 'attendance' && target.targetSessionId) {
      setActiveSessionId(target.targetSessionId);
    }
    if (action === 'gradebook' && target.targetPeriod) {
      setSelectedPeriod(target.targetPeriod);
    }
    onTabChange(action);
  };

  const getFlaggedRowClass = useCallback(
    (studentId: string) => {
      const isFocused = focusedFlaggedTarget?.studentId === studentId;
      const flagInfo = flaggedStudentMap.get(studentId);
      const level = flagInfo?.riskLevel ?? (isFocused ? focusedFlaggedTarget.riskLevel : undefined);

      if (isFocused) {
        if (!flagInfo) {
          return 'border-l-4 border-l-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/45 ring-2 ring-inset ring-emerald-400';
        }
        return level === 'critical'
          ? 'border-l-4 border-l-red-600 bg-red-100/75 dark:bg-red-950/60 ring-2 ring-inset ring-red-500'
          : level === 'warning'
            ? 'border-l-4 border-l-amber-500 bg-amber-100/75 dark:bg-amber-950/55 ring-2 ring-inset ring-amber-500'
            : 'border-l-4 border-l-sky-500 bg-sky-100/75 dark:bg-sky-950/55 ring-2 ring-inset ring-sky-500';
      }

      if (flagInfo) {
        return flagInfo.riskLevel === 'critical'
          ? 'border-l-4 border-l-red-500 bg-red-50/40 hover:bg-red-50/70 dark:bg-red-950/35 dark:hover:bg-red-950/50'
          : flagInfo.riskLevel === 'warning'
            ? 'border-l-4 border-l-amber-400 bg-amber-50/35 hover:bg-amber-50/65 dark:bg-amber-950/30 dark:hover:bg-amber-950/45'
            : 'border-l-4 border-l-sky-400 bg-sky-50/30 hover:bg-sky-50/60 dark:bg-sky-950/25 dark:hover:bg-sky-950/40';
      }

      return 'hover:bg-slate-50/80 dark:hover:bg-slate-800/50';
    },
    [focusedFlaggedTarget, flaggedStudentMap]
  );

  const handleInspectFlaggedStudent = useCallback((studentId: string) => {
    setInspectingFlaggedStudentId(studentId);
  }, []);

  const setFocusedRowElement = useCallback((el: HTMLElement | null) => {
    focusedRowRef.current = el as HTMLTableRowElement | null;
  }, []);

  const renderFocusedFlagBanner = (contextTab: FlaggedQuickActionType) => {
    if (!focusedFlaggedTarget || !detail) return null;
    const t = focusedFlaggedTarget;
    const liveStu = flaggedStudentMap.get(t.studentId);
    const activeRiskLevel = liveStu ? liveStu.riskLevel : null;
    const isCritical = activeRiskLevel === 'critical';
    const isWarning = activeRiskLevel === 'warning';
    const isInfo = activeRiskLevel === 'info';
    const isResolved = !liveStu;
    const boxStyle = isResolved
      ? 'border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-100'
      : isCritical
        ? 'border-red-300 bg-red-50 text-red-950 dark:border-red-800 dark:bg-red-950/70 dark:text-red-100'
        : isWarning
          ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/70 dark:text-amber-100'
          : 'border-sky-300 bg-sky-50 text-sky-950 dark:border-sky-800 dark:bg-sky-950/70 dark:text-sky-100';

    const absentOrLateSessions = detail.sessions.filter(
      (s) => t.absentSessionIds.includes(s.id) || t.lateSessionIds.includes(s.id)
    );
    const activeReasons = liveStu ? liveStu.reasons : [];
    const hasGradeIssue =
      Boolean(liveStu?.hasLowPerformance) ||
      t.hasLowPerformance ||
      t.belowPassingPeriods.length > 0 ||
      t.borderlinePeriods.length > 0;

    return (
      <div
        ref={focusedBannerRef}
        data-testid="focused-flagged-banner"
        className={`scroll-mt-24 rounded-xl border px-4 py-3 text-xs shadow-xs ${boxStyle}`}
      >
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
          <div className="flex-1 space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <AlertTriangle
                className={`h-4 w-4 shrink-0 ${
                  isResolved
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : isCritical
                      ? 'text-red-700 dark:text-red-300'
                      : isWarning
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-sky-700 dark:text-sky-300'
                }`}
              />
              <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                {t.studentName}
              </span>
              <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                {t.identifier}
              </span>
              <StatusTag
                tone={
                  isResolved
                    ? 'success'
                    : isCritical
                      ? 'danger'
                      : isWarning
                        ? 'warning'
                        : 'info'
                }
              >
                {isResolved
                  ? 'Flag Resolved'
                  : isCritical
                    ? 'Critical Risk'
                    : isWarning
                      ? 'At Risk'
                      : isInfo
                        ? 'Checklist Pending'
                        : 'Flagged'}
              </StatusTag>
            </div>

            <div className="text-xs text-slate-800 dark:text-slate-200">
              <span className="font-semibold">
                {isResolved ? 'Status:' : 'Why flagged:'}
              </span>{' '}
              {isResolved
                ? 'All flagged requirements for this student have been resolved.'
                : activeReasons.length > 0
                  ? activeReasons.join(' - ')
                  : 'Flagged in analytics'}
            </div>

            {contextTab === 'gradebook' && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <span>
                  <span className="font-semibold">Where:</span>{' '}
                  {t.belowPassingPeriods.length > 0
                    ? `Below passing in ${t.belowPassingPeriods.join(', ')}${
                        t.lowestPeriod && t.lowestPeriodGrade !== null
                          ? ` (${t.lowestPeriod}: ${t.lowestPeriodGrade.toFixed(2)})`
                          : ''
                      }`
                    : t.borderlinePeriods.length > 0
                      ? `Borderline in ${t.borderlinePeriods.join(', ')}${
                          t.lowestPeriod && t.lowestPeriodGrade !== null
                            ? ` (${t.lowestPeriod}: ${t.lowestPeriodGrade.toFixed(2)})`
                            : ''
                        }`
                      : `Viewing ${selectedPeriod}`}
                  {t.weakestComponent ? ` - Weakest component: ${t.weakestComponent}` : ''}
                </span>
                {t.evaluatedPeriods.length > 1 && (
                  <span className="inline-flex flex-wrap items-center gap-1">
                    {t.evaluatedPeriods.map((p) => {
                      const isBelowPassing = t.belowPassingPeriods.includes(p);
                      const isBorderline = !isBelowPassing && t.borderlinePeriods.includes(p);
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setSelectedPeriod(p)}
                          className={`rounded border px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
                            selectedPeriod === p
                              ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                              : isBelowPassing
                                ? 'border-red-300 bg-white text-red-800 hover:bg-red-50 dark:border-red-700 dark:bg-slate-900 dark:text-red-300 dark:hover:bg-red-950/60'
                                : isBorderline
                                  ? 'border-amber-300 bg-white text-amber-800 hover:bg-amber-50 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-300 dark:hover:bg-amber-950/60'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
                          }`}
                        >
                          {p}
                          {isBelowPassing
                            ? ' (Below Passing)'
                            : isBorderline
                              ? ' (Borderline)'
                              : ''}
                        </button>
                      );
                    })}
                  </span>
                )}
              </div>
            )}

            {contextTab === 'attendance' && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                <span className="font-semibold">Where flagged:</span>
                {absentOrLateSessions.length === 0 ? (
                  <span>No absent or late sessions found.</span>
                ) : (
                  absentOrLateSessions.map((ses) => {
                    const isAbsent = t.absentSessionIds.includes(ses.id);
                    const isActive = activeSessionId === ses.id;
                    return (
                      <button
                        key={ses.id}
                        type="button"
                        onClick={() => setActiveSessionId(ses.id)}
                        className={`rounded border px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
                          isActive
                            ? isAbsent
                              ? 'border-red-700 bg-red-700 text-white'
                              : 'border-amber-700 bg-amber-700 text-white'
                            : isAbsent
                              ? 'border-red-300 bg-white text-red-800 hover:bg-red-100 dark:border-red-700 dark:bg-slate-900 dark:text-red-300 dark:hover:bg-red-950/60'
                              : 'border-amber-300 bg-white text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-300 dark:hover:bg-amber-950/60'
                        }`}
                      >
                        {ses.date} - {ses.topic} ({isAbsent ? 'Absent' : 'Late'})
                      </button>
                    );
                  })
                )}
              </div>
            )}

            {contextTab === 'checklist' && (
              <div className="text-xs text-slate-700 dark:text-slate-300">
                <span className="font-semibold">Where flagged:</span>{' '}
                {liveStu && liveStu.pendingChecklists.length > 0
                  ? `Pending checklists (${liveStu.pendingChecklists.map((c) => c.title).join(', ')}) - `
                  : ''}
                Status: <span className="font-mono font-semibold">{t.incStatus}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {flaggedStudentMap.get(t.studentId) && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setInspectingFlaggedStudentId(t.studentId)}
                >
                  Overview
                </Button>
                {contextTab !== 'attendance' && Boolean(liveStu?.hasExcessiveAbsences) && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const stu = flaggedStudentMap.get(t.studentId);
                      if (stu) handleJumpFromAnalytics(stu, 'attendance');
                    }}
                  >
                    Attendance
                  </Button>
                )}
                {contextTab !== 'gradebook' && hasGradeIssue && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const stu = flaggedStudentMap.get(t.studentId);
                      if (stu) handleJumpFromAnalytics(stu, 'gradebook');
                    }}
                  >
                    {t.belowPassingPeriods.length > 0 || t.borderlinePeriods.length > 0
                      ? `Gradebook (${t.lowestPeriod ?? 'Prelim'})`
                      : 'Gradebook'}
                  </Button>
                )}
                {contextTab !== 'checklist' &&
                  (Boolean(liveStu?.hasIncRisk) ||
                    t.incStatus === 'DROPPED' ||
                    t.incStatus === 'FAILED' ||
                    Boolean(liveStu?.hasPendingChecklists)) && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const stu = flaggedStudentMap.get(t.studentId);
                        if (stu) handleJumpFromAnalytics(stu, 'checklist');
                      }}
                    >
                      {liveStu?.hasPendingChecklists && !liveStu?.hasIncRisk
                        ? 'Checklists'
                        : 'Permits & Status'}
                    </Button>
                  )}
              </>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setFocusedFlaggedTarget(null);
                onTabChange('analytics');
              }}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Analytics
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setFocusedFlaggedTarget(null)}
            >
              <X className="h-3.5 w-3.5" />
              Clear Highlight
            </Button>
          </div>
        </div>
      </div>
    );
  };

  const courseEligibilityCtx = useMemo(
    () =>
      cls
        ? {
            classDepartmentId: cls.departmentId,
            sectionDepartmentId: detail?.section?.departmentId ?? null,
            subject: detail?.subject ?? null,
          }
        : null,
    [cls, detail?.section?.departmentId, detail?.subject]
  );

  const courseScope = useMemo(
    () =>
      courseEligibilityCtx
        ? describeClassCourseScope(courseEligibilityCtx, allDepartments)
        : null,
    [courseEligibilityCtx, allDepartments]
  );

  const availableStudentsToEnroll = useMemo(() => {
    const base = allStudents.filter(
      (s) =>
        s.active &&
        !detail?.enrollments.some((e) => e.studentId === s.id)
    );
    const eligible = courseEligibilityCtx
      ? filterEligibleStudentsForClass(base, courseEligibilityCtx)
      : base;
    return eligible.map((s) => ({
      ...s,
      courseCode: s.departmentId ? deptCodeById.get(s.departmentId) ?? '' : '',
    }));
  }, [allStudents, detail?.enrollments, courseEligibilityCtx, deptCodeById]);

  const handleGradeCellChange = useCallback(
    (studentId: string, field: keyof PeriodGradeInput, rawVal: string) => {
      const num = rawVal === '' ? 0 : Number(rawVal);
      if (!Number.isFinite(num)) return;
      setDraftGrades((prev) => ({
        ...prev,
        [studentId]: {
          ...(prev[studentId] ?? EMPTY_INPUT),
          [field]: num,
        },
      }));
      setDirtyGrades(true);
    },
    []
  );

  const handleSavePeriodGrades = async () => {
    if (!detail || selectedPeriod === 'Average') return;
    setSavingGrades(true);
    setBanner(null);
    try {
      const updates = sortedRoster.map(({ student }) => ({
        studentId: student.id,
        ...(draftGrades[student.id] ?? EMPTY_INPUT),
      }));
      await api.saveGrades(detail.classAssignment.id, selectedPeriod, updates);
      await loadDetail(detail.classAssignment.id);
      setDirtyGrades(false);
      setBanner({
        tone: 'success',
        text: `Saved ${selectedPeriod} grades for ${updates.length} student(s).`,
      });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to save grades.',
      });
    } finally {
      setSavingGrades(false);
    }
  };

  const handleToggleRelease = async (period: GradingPeriod) => {
    if (!detail) return;
    const nextState = !detail.classAssignment.releases[period];
    try {
      await api.setRelease(detail.classAssignment.id, period, nextState);
      await loadDetail(detail.classAssignment.id);
      await loadClasses();
      setBanner({
        tone: 'success',
        text: nextState
          ? `${period} grades are now released and visible to students.`
          : `${period} grades have been hidden from students.`,
      });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update release visibility.',
      });
    }
  };

  const handleExportWorkbook = () => {
    if (!detail || !detail.subject || !detail.section || !detail.room || !detail.teacher) {
      return;
    }
    const gradesLookup: Record<string, Record<GradingPeriod, PeriodGradeInput>> = {};
    for (const { student } of sortedRoster) {
      gradesLookup[student.id] = {} as Record<GradingPeriod, PeriodGradeInput>;
      for (const p of GRADING_PERIODS) {
        const g = detail.grades.find(
          (row) => row.studentId === student.id && row.period === p
        );
        gradesLookup[student.id][p] = g ?? { ...EMPTY_INPUT };
      }
    }
    exportClassRecordToXlsx({
      assignment: detail.classAssignment,
      subject: detail.subject,
      section: detail.section,
      room: detail.room,
      teacher: detail.teacher,
      roster: sortedRoster,
      grades: gradesLookup,
      incRecords: incMap,
      checklists: detail.checklists,
      checklistEntries: detail.checklistEntries,
      activities: detail.activities,
      activityScores: detail.activityScores,
      sessions: detail.sessions,
      attendanceRecords: detail.attendanceRecords,
      passingGrade: detail.passingGrade,
    });
  };

  const handleCreateActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    try {
      const scores = sortedRoster.map(({ student }) => ({
        studentId: student.id,
        score: actScores[student.id] ?? 0,
      }));
      const res = await api.createActivity(detail.classAssignment.id, {
        period: actPeriod,
        date: actDate,
        title: actTitle,
        type: actType,
        maxScore: Number(actMax),
        scores,
        syncToGradebook: true,
      });
      setActModalOpen(false);
      setActTitle('');
      setSelectedActId(res.activity.id);
      await loadDetail(detail.classAssignment.id);
      setBanner({
        tone: 'success',
        text: `Logged "${res.activity.title}" (${res.activity.date}) and synced totals into ${res.activity.period} gradebook.`,
      });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to log activity.',
      });
    }
  };

  const handleSaveActivityScores = async () => {
    if (!detail || !selectedActId) return;
    try {
      const scores = sortedRoster.map(({ student }) => ({
        studentId: student.id,
        score: editActScores[student.id] ?? 0,
      }));
      await api.updateActivityScores(detail.classAssignment.id, selectedActId, scores, true);
      await loadDetail(detail.classAssignment.id);
      setBanner({
        tone: 'success',
        text: 'Activity scores saved and synced to the period gradebook.',
      });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update scores.',
      });
    }
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || startingSession) return;
    setStartingSession(true);
    try {
      const res = await api.createAttendanceSession(detail.classAssignment.id, {
        period: sesPeriod,
        date: sesDate,
        topic: sesTopic,
        mode: 'start',
      });
      setSesModalOpen(false);
      setSesTopic('');
      setActiveSessionId(res.session.id);
      setRfidScanFeedback(null);
      setRfidScanCode('');
      setAttendanceSearchQuery('');
      await loadDetail(detail.classAssignment.id);
      setBanner({
        tone: 'success',
        text: `Live attendance started for ${res.session.date} (${res.session.topic}). Scan RFID cards or mark students manually, then click Close Attendance when finished.`,
      });
      setTimeout(() => {
        rfidInputRef.current?.focus();
      }, 60);
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to start attendance session.',
      });
    } finally {
      setStartingSession(false);
    }
  };

  const handleRfidScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !activeSessionId || rfidScanLoading) return;
    const code = rfidScanCode.trim();
    if (!code) {
      setRfidScanFeedback({
        tone: 'warning',
        text: 'Tap an RFID card or enter a Student ID first.',
      });
      rfidInputRef.current?.focus();
      return;
    }
    setRfidScanLoading(true);
    try {
      const res = await api.scanAttendanceRfid(detail.classAssignment.id, activeSessionId, {
        code,
        status: rfidScanMode,
      });
      setRfidScanCode('');
      setEditSesRecords((prev) => ({
        ...prev,
        [res.student.id]: res.record.status,
      }));
      await loadDetail(detail.classAssignment.id);
      const viaLabel = res.matchedBy === 'rfid' ? 'RFID card' : 'Student ID';
      setRfidScanFeedback({
        tone: 'success',
        text: res.alreadyRecorded
          ? `Updated ${res.student.fullName} to ${res.record.status} via ${viaLabel}.`
          : `Recorded ${res.student.fullName} as ${res.record.status} via ${viaLabel}.`,
      });
    } catch (err) {
      setRfidScanFeedback({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'RFID / Student ID scan failed.',
      });
    } finally {
      setRfidScanLoading(false);
      setTimeout(() => {
        rfidInputRef.current?.focus();
      }, 20);
    }
  };

  const handleManualMark = async (studentId: string, nextStatus: AttendanceStatus | null) => {
    if (!detail || !activeSessionId || markingStudentId) return;
    setMarkingStudentId(studentId);
    try {
      const res = await api.markStudentAttendance(detail.classAssignment.id, activeSessionId, {
        studentId,
        status: nextStatus,
      });
      setEditSesRecords((prev) => {
        const next = { ...prev };
        if (res.record) next[studentId] = res.record.status;
        else delete next[studentId];
        return next;
      });
      await loadDetail(detail.classAssignment.id);
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update student attendance.',
      });
    } finally {
      setMarkingStudentId(null);
    }
  };

  const handleCloseAttendance = async () => {
    if (!detail || !activeSessionId || closingSession) return;
    setClosingSession(true);
    try {
      const res = await api.closeAttendanceSession(detail.classAssignment.id, activeSessionId);
      await loadDetail(detail.classAssignment.id);
      setBanner({
        tone: 'success',
        text: `Attendance closed. ${res.markedAbsentCount} unmarked student${res.markedAbsentCount === 1 ? '' : 's'} automatically marked Absent and synced to ${res.session.period} ATT.`,
      });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to close attendance session.',
      });
    } finally {
      setClosingSession(false);
    }
  };

  const handleReopenAttendance = async () => {
    if (!detail || !activeSessionId || closingSession) return;
    setClosingSession(true);
    try {
      const res = await api.reopenAttendanceSession(detail.classAssignment.id, activeSessionId);
      await loadDetail(detail.classAssignment.id);
      setBanner({
        tone: 'info',
        text: `Session "${res.session.topic}" reopened for additional RFID scans or manual updates.`,
      });
      setTimeout(() => {
        rfidInputRef.current?.focus();
      }, 60);
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to reopen attendance session.',
      });
    } finally {
      setClosingSession(false);
    }
  };

  const handleSaveSessionRecords = async () => {
    if (!detail || !activeSessionId) return;
    try {
      const records = sortedRoster.map(({ student }) => ({
        studentId: student.id,
        status: editSesRecords[student.id] ?? 'Present',
      }));
      await api.updateAttendanceSession(
        detail.classAssignment.id,
        activeSessionId,
        records
      );
      await loadDetail(detail.classAssignment.id);
      setBanner({
        tone: 'success',
        text: 'Attendance updated and ATT gradebook column re-synced.',
      });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to save attendance.',
      });
    }
  };

  const handleAddStudentToRoster = async () => {
    if (!detail || !addStudentId) return;
    try {
      await api.addStudentToRoster(detail.classAssignment.id, {
        studentId: addStudentId,
      });
      setAddStudentId('');
      await loadDetail(detail.classAssignment.id);
      await loadClasses();
      setBanner({ tone: 'success', text: 'Student added to class roster.' });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to add student.',
      });
    }
  };

  const handleBulkRosterImport = async (rows: ParsedBulkRow[]) => {
    if (!detail) return { importedCount: 0, updatedCount: 0, skipped: [] };
    const res = await api.bulkImportRoster(
      detail.classAssignment.id,
      rows.map((r) => ({
        identifier: r.identifier,
        fullName: r.fullName,
        email: r.email,
        rfid: r.rfid ?? null,
      }))
    );
    await loadDetail(detail.classAssignment.id);
    await loadClasses();
    return {
      importedCount: res.added.length,
      updatedCount: res.rfidUpdated?.length ?? 0,
      skipped: res.skipped,
    };
  };

  const handleRemoveRosterStudent = async () => {
    if (!detail || !confirmRemove) return;
    try {
      await api.removeStudentFromRoster(detail.classAssignment.id, confirmRemove.id);
      setConfirmRemove(null);
      await loadDetail(detail.classAssignment.id);
      await loadClasses();
      setBanner({ tone: 'success', text: 'Student removed from class roster.' });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to remove student.',
      });
    }
  };

  const handleDropStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !confirmDrop || droppingStudent) return;
    setDroppingStudent(true);
    try {
      await api.dropStudentFromClass(
        detail.classAssignment.id,
        confirmDrop.student.id,
        confirmDrop.reason.trim() || undefined
      );
      const droppedName = confirmDrop.student.fullName;
      setConfirmDrop(null);
      await loadDetail(detail.classAssignment.id);
      await loadClasses();
      setBanner({
        tone: 'success',
        text: `${droppedName} has been marked as Dropped from this class.`,
      });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to drop student.',
      });
    } finally {
      setDroppingStudent(false);
    }
  };

  const handleReinstateStudent = async (student: UserAccount) => {
    if (!detail || reinstatingStudentId) return;
    setReinstatingStudentId(student.id);
    try {
      await api.reinstateStudentInClass(detail.classAssignment.id, student.id);
      await loadDetail(detail.classAssignment.id);
      await loadClasses();
      setBanner({
        tone: 'success',
        text: `${student.fullName} has been reinstated to active enrollment.`,
      });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to reinstate student.',
      });
    } finally {
      setReinstatingStudentId(null);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !draftMaxScores) return;
    if (
      !validateWeightsSum([
        deptWeights.componentWeights.qa,
        deptWeights.componentWeights.attendance,
        deptWeights.componentWeights.exam,
      ])
    ) {
      setBanner({ tone: 'danger', text: 'Component weights must sum to exactly 100%.' });
      return;
    }
    if (!validateWeightsSum(GRADING_PERIODS.map((p) => deptWeights.periodWeights[p]))) {
      setBanner({ tone: 'danger', text: 'Grading period weights must sum to exactly 100%.' });
      return;
    }
    try {
      const normalizedMaxScores = {
        Prelim: { ...draftMaxScores.Prelim, profMax: 0 },
        Premid: { ...draftMaxScores.Premid, profMax: 0 },
        Midterm: { ...draftMaxScores.Midterm, profMax: 0 },
        Prefinal: { ...draftMaxScores.Prefinal, profMax: 0 },
        Final: { ...draftMaxScores.Final, profMax: 0 },
      };
      await api.updateClassConfig(detail.classAssignment.id, {
        componentWeights: deptWeights.componentWeights,
        periodWeights: deptWeights.periodWeights,
        periodMaxScores: normalizedMaxScores,
      });
      await loadDetail(detail.classAssignment.id);
      setBanner({ tone: 'success', text: 'Maximum possible scores saved.' });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update configuration.',
      });
    }
  };

  const handleUpdateInc = async (
    studentId: string,
    patch: Partial<{
      permit: boolean;
      permits: PeriodPermits;
      incStatus: IncStatus;
      completionStatus: boolean;
      dateComplied: string;
      finalAdjustment: number;
    }>
  ) => {
    if (!detail) return;
    const current = incMap[studentId] ?? {
      classId: detail.classAssignment.id,
      studentId,
      permit: false,
      permits: resolveIncPermits(null),
      incStatus: DEFAULT_INC_STATUS,
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    };
    const nextPermits = patch.permits ?? resolveIncPermits(current);
    const nextLegacyPermit = computeLegacyPermitFlag(nextPermits);
    const nextFinalAdjustment = patch.finalAdjustment ?? current.finalAdjustment;
    const periodRes = savedComputedByStudent[studentId];
    const semestralRemarks = periodRes
      ? computeSemestralGrade(
          periodRes,
          nextFinalAdjustment,
          detail.classAssignment.periodWeights,
          detail.passingGrade,
          current.incStatus
        ).remarks
      : 'Failed';
    const autoStatus = resolveAutoStatusFromPermits({
      permits: nextPermits,
      semestralRemarks,
      currentStatus: current.incStatus,
    });
    const next = {
      ...current,
      ...patch,
      permits: nextPermits,
      permit: patch.permit ?? nextLegacyPermit,
      incStatus: patch.incStatus !== undefined ? patch.incStatus : autoStatus,
    };
    setDetail((prev) => {
      if (!prev) return prev;
      const exists = prev.incRecords.some((r) => r.studentId === studentId);
      const nextIncRecords = exists
        ? prev.incRecords.map((r) => (r.studentId === studentId ? next : r))
        : [...prev.incRecords, next];
      return { ...prev, incRecords: nextIncRecords };
    });
    try {
      const res = await api.updateInc(detail.classAssignment.id, {
        studentId,
        permit: next.permit,
        permits: next.permits,
        incStatus: next.incStatus,
        completionStatus: next.completionStatus,
        dateComplied: next.dateComplied,
        finalAdjustment: next.finalAdjustment,
      });
      setDetail((prev) => (prev ? { ...prev, incRecords: res.incRecords } : prev));
    } catch (err) {
      await loadDetail(detail.classAssignment.id);
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update permit / status.',
      });
    }
  };

  const handleBulkPeriodPermits = async (period: GradingPeriod, checked: boolean) => {
    if (!detail) return;
    try {
      const res = await api.bulkUpdatePeriodPermits(
        detail.classAssignment.id,
        period,
        checked
      );
      setDetail((prev) => (prev ? { ...prev, incRecords: res.incRecords } : prev));
      setBanner({
        tone: 'success',
        text: checked
          ? `Checked ${period} exam permit for all ${sortedRoster.length} students.`
          : `Cleared ${period} exam permit for all ${sortedRoster.length} students.`,
      });
    } catch (err) {
      setBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update period permits.',
      });
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-xl border border-slate-200 bg-white animate-pulse" />
        <div className="h-96 rounded-xl border border-slate-200 bg-white animate-pulse" />
      </div>
    );
  }

  if (classes.length === 0) {
    if (activeTab === 'history') {
      return (
        <div className="space-y-4">
          <NotificationBanner notification={banner} onDismiss={() => setBanner(null)} />
          <HistoryLogsSection
            title="Teaching History Logs"
            records={historyData?.records ?? []}
            terms={historyData?.terms ?? []}
            departments={historyData?.departments ?? []}
            settings={historyData?.settings ?? settings}
            currentUser={user}
            onRecordUpdated={async () => {
              const histRes = await api.getHistoryRecords();
              setHistoryData(histRes);
            }}
            emptyMessage="No archived classes taught by you match the selected search or term filters."
          />
        </div>
      );
    }
    return (
      <Surface className="p-10 text-center">
        <h2 className="text-base font-semibold text-slate-900">
          No Classes Assigned Yet
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Ask your Department Program Head to assign a Subject, Section, Room, and Schedule to {user.fullName}.
        </p>
      </Surface>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Class Switcher + Quick Metadata + Export */}
      {activeTab !== 'history' && (
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 sm:gap-3 min-w-0">
          <SearchableClassCombobox
            id="teacher-class-select"
            label="Assigned Class"
            classes={classes}
            value={selectedClassId}
            onChange={setSelectedClassId}
            className="w-full sm:w-[460px] lg:w-[490px] max-w-full"
          />
          {detail && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
              <span>{detail.subject?.title}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {activeRoster.length} Active{droppedRosterCount > 0 ? ` · ${droppedRosterCount} Dropped` : ' Students'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{detail.department?.code}</span>
              {courseScope && (
                <StatusTag tone={courseScope.allowsOtherCourses ? 'info' : 'neutral'}>
                  {courseScope.label}
                </StatusTag>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 w-full lg:w-auto">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setLocatorStudentId(activeRoster[0]?.student.id ?? allStudents[0]?.id ?? null);
              setLocatorOpen(true);
            }}
            className="flex-1 sm:flex-initial"
          >
            <CalendarDays className="h-3.5 w-3.5" />
            Student Schedules
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setScheduleOpen(true)}
            className="flex-1 sm:flex-initial"
          >
            <CalendarDays className="h-3.5 w-3.5" />
            My Schedule
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportWorkbook}
            disabled={!detail}
            className="flex-1 sm:flex-initial"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="sm:hidden">Export (.xlsx)</span>
            <span className="hidden sm:inline">Export Class Record (.xlsx)</span>
          </Button>
        </div>
      </div>
      )}

      {cls && activeTab === 'gradebook' && selectedPeriod !== 'Average' && (
        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 sm:gap-2.5 border-b border-slate-200 pb-3">
          <Button
            variant={cls.releases[selectedPeriod] ? 'outline' : 'secondary'}
            size="sm"
            onClick={() => handleToggleRelease(selectedPeriod)}
            className="flex-1 sm:flex-initial"
          >
            {cls.releases[selectedPeriod] ? (
              <>
                <EyeOff className="h-3.5 w-3.5" />
                Hide {selectedPeriod} Grades
              </>
            ) : (
              <>
                <Eye className="h-3.5 w-3.5" />
                Release {selectedPeriod} Grades
              </>
            )}
          </Button>

          <Button
            size="sm"
            onClick={handleSavePeriodGrades}
            disabled={!dirtyGrades || savingGrades}
            className="flex-1 sm:flex-initial"
          >
            <Save className="h-3.5 w-3.5" />
            {savingGrades ? 'Saving...' : `Save ${selectedPeriod}`}
          </Button>
        </div>
      )}

      <NotificationBanner notification={banner} onDismiss={() => setBanner(null)} />

      {/* TAB 1: GRADEBOOK */}
      {detail && cls && activeTab === 'gradebook' && (
        <div className="space-y-4">
          {focusedFlaggedTarget ? (
            renderFocusedFlagBanner('gradebook')
          ) : (
            <TeacherRiskAlertStrip
              detail={detail}
              onReviewAnalytics={() => onTabChange('analytics')}
            />
          )}
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 sm:gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap pb-0.5">
              {GRADING_PERIODS.map((p) => {
                const released = cls.releases[p];
                const isActive = selectedPeriod === p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setSelectedPeriod(p)}
                    className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive
                        ? 'border-blue-900 bg-blue-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span>{p}</span>
                    <span
                      className={`text-[10px] font-mono ${
                        isActive
                          ? 'text-blue-100'
                          : released
                            ? 'text-emerald-700'
                            : 'text-slate-400'
                      }`}
                    >
                      {released ? 'Released' : 'Draft'}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setSelectedPeriod('Average')}
                className={`min-h-[36px] rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedPeriod === 'Average'
                    ? 'border-blue-900 bg-blue-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Semestral Average
              </button>
            </div>

            {selectedPeriod !== 'Average' && (
              <div className="text-xs text-slate-600">
                Status:{' '}
                <StatusTag tone={cls.releases[selectedPeriod] ? 'success' : 'warning'}>
                  {cls.releases[selectedPeriod]
                    ? `${selectedPeriod} Released to Students`
                    : `${selectedPeriod} Hidden (Draft)`}
                </StatusTag>
              </div>
            )}
          </div>

          {selectedPeriod !== 'Average' ? (
            (() => {
              const activePeriodChecklistMax =
                checklistBucketIndex.maxPointsByPeriod[selectedPeriod];
              const showChecklistColumn = activePeriodChecklistMax > 0;
              return isMobile ? (
                <Surface className="overflow-hidden">
                  {(() => {
                    const m = cls.periodMaxScores[selectedPeriod];
                    return (
                      <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 text-[11px] text-slate-600 space-y-1">
                        <div className="font-semibold text-slate-900">
                          {selectedPeriod} Max Scores ({detail.section?.name} · Passing ≥{detail.passingGrade})
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono tabular-nums">
                          <span>Q/A: {m.qaMax}</span>
                          {showChecklistColumn && (
                            <span>Checklist: {activePeriodChecklistMax}</span>
                          )}
                          <span>ATT: {m.attMax}</span>
                          <span>Attitude: {m.attitudeMax}</span>
                          <span>Exam: {m.examMax}</span>
                        </div>
                      </div>
                    );
                  })()}
                  {sortedRoster.length === 0 ? (
                    <div className="px-4 py-10 text-center text-xs text-slate-500">
                      No students enrolled in this class yet. Add students in the Roster tab.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200">
                      {sortedRoster.map(({ enrollment, student }, idx) => {
                        const flagInfo = flaggedStudentMap.get(student.id);
                        const isFocused = focusedFlaggedTarget?.studentId === student.id;
                        const checklistBucket = checklistBucketIndex.getBucket(
                          selectedPeriod,
                          student.id
                        );
                        return (
                          <GradebookMobileCard
                            key={student.id}
                            index={idx}
                            masterlistNo={enrollment.masterlistNo}
                            student={student}
                            input={draftGrades[student.id] ?? EMPTY_INPUT}
                            maxConfig={cls.periodMaxScores[selectedPeriod]}
                            checklistPoints={checklistBucket.points}
                            checklistMax={checklistBucket.maxPoints}
                            componentWeights={cls.componentWeights}
                            componentLabels={deptWeights.componentLabels}
                            passingGrade={detail.passingGrade}
                            isDropped={isEnrollmentDropped(enrollment, incMap[student.id])}
                            flagInfo={flagInfo}
                            isFocused={isFocused}
                            weakestComp={isFocused ? focusedFlaggedTarget.weakestComponent : null}
                            rowClassName={getFlaggedRowClass(student.id)}
                            onGradeCellChange={handleGradeCellChange}
                            onInspectFlagged={handleInspectFlaggedStudent}
                            onFocusRow={isFocused ? setFocusedRowElement : undefined}
                          />
                        );
                      })}
                    </div>
                  )}
                </Surface>
              ) : (
                <Surface className="overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-100 text-slate-700 border-b border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700">
                          <th colSpan={3} className="px-3 py-2 text-left font-semibold border-r border-slate-200 dark:border-slate-700">
                            {selectedPeriod} Class Record
                          </th>
                          <th
                            colSpan={showChecklistColumn ? 5 : 4}
                            className="px-3 py-2 text-center font-semibold border-r border-slate-200 dark:border-slate-700 bg-blue-50/70 text-blue-950 dark:bg-blue-950/50 dark:text-sky-200"
                          >
                            {deptWeights.componentLabels.qa} ({cls.componentWeights.qa}%)
                          </th>
                          <th colSpan={5} className="px-3 py-2 text-center font-semibold border-r border-slate-200 dark:border-slate-700 bg-emerald-50/60 text-emerald-950 dark:bg-emerald-950/50 dark:text-emerald-200">
                            {deptWeights.componentLabels.attendance} ({cls.componentWeights.attendance}%)
                          </th>
                          <th colSpan={4} className="px-3 py-2 text-center font-semibold border-r border-slate-200 dark:border-slate-700 bg-amber-50/60 text-amber-950 dark:bg-amber-950/50 dark:text-amber-200">
                            {deptWeights.componentLabels.exam} ({cls.componentWeights.exam}%)
                          </th>
                          <th colSpan={5} className="px-3 py-2 text-center font-semibold">
                            Period Summary
                          </th>
                        </tr>
                        <tr className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700 whitespace-nowrap">
                          <th className="px-2.5 py-2 text-left font-medium">#</th>
                          <th className="px-2.5 py-2 text-left font-medium">ID #</th>
                          <th className="px-3 py-2 text-left font-medium border-r border-slate-200 dark:border-slate-700 min-w-[180px]">
                            Student Name
                          </th>
                          <th className="px-2 py-2 text-right font-medium">Q/A</th>
                          {showChecklistColumn && (
                            <th
                              className="px-2 py-2 text-right font-medium"
                              title="Scored Checklist Points"
                            >
                              Checklist
                            </th>
                          )}
                          <th className="px-2 py-2 text-right font-medium">Total</th>
                          <th className="px-2 py-2 text-right font-medium">Equiv</th>
                          <th className="px-2 py-2 text-right font-medium border-r border-slate-200 dark:border-slate-700">
                            {cls.componentWeights.qa}%
                          </th>
                          <th className="px-2 py-2 text-right font-medium">ATT</th>
                          <th className="px-2 py-2 text-right font-medium">Attitude</th>
                          <th className="px-2 py-2 text-right font-medium">Total</th>
                          <th className="px-2 py-2 text-right font-medium">Equiv</th>
                          <th className="px-2 py-2 text-right font-medium border-r border-slate-200 dark:border-slate-700">
                            {cls.componentWeights.attendance}%
                          </th>
                          <th className="px-2 py-2 text-right font-medium">Exam</th>
                          <th className="px-2 py-2 text-right font-medium">Total</th>
                          <th className="px-2 py-2 text-right font-medium">Equiv</th>
                          <th className="px-2 py-2 text-right font-medium border-r border-slate-200 dark:border-slate-700">
                            {cls.componentWeights.exam}%
                          </th>
                          <th className="px-2 py-2 text-right font-medium">Dec</th>
                          <th className="px-2 py-2 text-right font-medium">Rnd</th>
                          <th className="px-2 py-2 text-right font-medium">Adj</th>
                          <th className="px-2 py-2 text-right font-semibold text-slate-900 dark:text-slate-100">Grade</th>
                          <th className="px-3 py-2 text-center font-medium">Remarks</th>
                        </tr>
                        {(() => {
                          const m = cls.periodMaxScores[selectedPeriod];
                          return (
                            <tr className="bg-slate-50/70 text-slate-500 border-b border-slate-200 font-mono tabular-nums text-[11px]">
                              <td className="px-2.5 py-1.5 font-semibold" colSpan={2}>
                                MAX
                              </td>
                              <td className="px-3 py-1.5 border-r border-slate-200 font-sans">
                                {detail.section?.name} · {detail.subject?.code}
                              </td>
                              <td className="px-2 py-1.5 text-right">{m.qaMax}</td>
                              {showChecklistColumn && (
                                <td className="px-2 py-1.5 text-right">
                                  {activePeriodChecklistMax}
                                </td>
                              )}
                              <td className="px-2 py-1.5 text-right font-semibold">
                                {round2(m.qaMax + activePeriodChecklistMax)}
                              </td>
                              <td className="px-2 py-1.5 text-right">100</td>
                              <td className="px-2 py-1.5 text-right border-r border-slate-200">
                                {cls.componentWeights.qa}
                              </td>
                              <td className="px-2 py-1.5 text-right">{m.attMax}</td>
                              <td className="px-2 py-1.5 text-right">{m.attitudeMax}</td>
                              <td className="px-2 py-1.5 text-right font-semibold">
                                {m.attMax + m.attitudeMax}
                              </td>
                              <td className="px-2 py-1.5 text-right">100</td>
                              <td className="px-2 py-1.5 text-right border-r border-slate-200">
                                {cls.componentWeights.attendance}
                              </td>
                              <td className="px-2 py-1.5 text-right">{m.examMax}</td>
                              <td className="px-2 py-1.5 text-right font-semibold">{m.examMax}</td>
                              <td className="px-2 py-1.5 text-right">100</td>
                              <td className="px-2 py-1.5 text-right border-r border-slate-200">
                                {cls.componentWeights.exam}
                              </td>
                              <td className="px-2 py-1.5 text-right">100</td>
                              <td className="px-2 py-1.5 text-right">100</td>
                              <td className="px-2 py-1.5 text-right">0</td>
                              <td className="px-2 py-1.5 text-right">100</td>
                              <td className="px-3 py-1.5 text-center">≥{detail.passingGrade}</td>
                            </tr>
                          );
                        })()}
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sortedRoster.length === 0 ? (
                          <tr>
                            <td
                              colSpan={showChecklistColumn ? 22 : 21}
                              className="px-4 py-10 text-center text-sm text-slate-500"
                            >
                              No students enrolled in this class yet. Add students in the Class Roster tab.
                            </td>
                          </tr>
                        ) : (
                          sortedRoster.map(({ enrollment, student }, idx) => {
                            const flagInfo = flaggedStudentMap.get(student.id);
                            const isFocused = focusedFlaggedTarget?.studentId === student.id;
                            const checklistBucket = checklistBucketIndex.getBucket(
                              selectedPeriod,
                              student.id
                            );
                            return (
                              <GradebookDesktopRow
                                key={student.id}
                                index={idx}
                                masterlistNo={enrollment.masterlistNo}
                                student={student}
                                input={draftGrades[student.id] ?? EMPTY_INPUT}
                                maxConfig={cls.periodMaxScores[selectedPeriod]}
                                checklistPoints={checklistBucket.points}
                                checklistMax={checklistBucket.maxPoints}
                                componentWeights={cls.componentWeights}
                                passingGrade={detail.passingGrade}
                                isDropped={isEnrollmentDropped(enrollment, incMap[student.id])}
                                flagInfo={flagInfo}
                                isFocused={isFocused}
                                weakestComp={isFocused ? focusedFlaggedTarget.weakestComponent : null}
                                rowClassName={getFlaggedRowClass(student.id)}
                                onGradeCellChange={handleGradeCellChange}
                                onInspectFlagged={handleInspectFlaggedStudent}
                                onFocusRow={isFocused ? setFocusedRowElement : undefined}
                              />
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </Surface>
              );
            })()
          ) : isMobile ? (
            <Surface className="overflow-hidden">
              <div className="divide-y divide-slate-200">
                {sortedRoster.map(({ enrollment, student }, idx) => {
                  const periodRes = savedComputedByStudent[student.id];
                  const sem = semestralByStudent[student.id];
                  if (!periodRes || !sem) return null;
                  const inc = incMap[student.id];
                  const flagInfo = flaggedStudentMap.get(student.id);
                  const isFocused = focusedFlaggedTarget?.studentId === student.id;
                  return (
                    <SemestralAverageMobileCard
                      key={student.id}
                      index={idx}
                      masterlistNo={enrollment.masterlistNo}
                      student={student}
                      periodRes={periodRes}
                      periodWeights={cls.periodWeights}
                      sem={sem}
                      isDropped={isEnrollmentDropped(enrollment, inc)}
                      flagInfo={flagInfo}
                      isFocused={isFocused}
                      rowClassName={getFlaggedRowClass(student.id)}
                      onInspectFlagged={handleInspectFlaggedStudent}
                      onFocusRow={isFocused ? setFocusedRowElement : undefined}
                    />
                  );
                })}
              </div>
            </Surface>
          ) : (
            <Surface className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 whitespace-nowrap">
                    <tr>
                      <th className="px-2 py-2.5 font-medium">#</th>
                      <th className="px-1.5 py-2.5 font-medium">ML #</th>
                      <th className="px-2 py-2.5 font-medium">Student Name</th>
                      {GRADING_PERIODS.map((p) => (
                        <th key={p} className="px-1.5 py-2.5 font-medium text-right">
                          {p} ({cls.periodWeights[p]}%)
                        </th>
                      ))}
                      <th className="px-1.5 py-2.5 font-medium text-right">Sem Dec</th>
                      <th className="px-1.5 py-2.5 font-medium text-right">Rnd Off</th>
                      <th className="px-1.5 py-2.5 font-medium text-right">Adj</th>
                      <th className="px-1.5 py-2.5 font-semibold text-right text-slate-900">
                        Sem Grade
                      </th>
                      <th className="px-2 py-2.5 font-medium text-center">Remarks</th>
                      <th className="px-2 py-2.5 font-medium text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sortedRoster.map(({ enrollment, student }, idx) => {
                      const periodRes = savedComputedByStudent[student.id];
                      const sem = semestralByStudent[student.id];
                      if (!periodRes || !sem) return null;
                      const inc = incMap[student.id];
                      const flagInfo = flaggedStudentMap.get(student.id);
                      const isFocused = focusedFlaggedTarget?.studentId === student.id;
                      return (
                        <SemestralAverageDesktopRow
                          key={student.id}
                          index={idx}
                          masterlistNo={enrollment.masterlistNo}
                          student={student}
                          periodRes={periodRes}
                          sem={sem}
                          isDropped={isEnrollmentDropped(enrollment, inc)}
                          flagInfo={flagInfo}
                          isFocused={isFocused}
                          rowClassName={getFlaggedRowClass(student.id)}
                          onInspectFlagged={handleInspectFlaggedStudent}
                          onFocusRow={isFocused ? setFocusedRowElement : undefined}
                        />
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Surface>
          )}
        </div>
      )}

      {/* TAB 2: ACTIVITIES */}
      {detail && cls && activeTab === 'activities' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
          <div className="lg:col-span-5 space-y-4">
            <Surface className="p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Dated Activities
                  </h2>
                  <p className="text-xs text-slate-500">
                    Activities auto-aggregate into period Q/A, Participation, or Exam totals.
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    const init: Record<string, number> = {};
                    sortedRoster.forEach(({ student }) => {
                      init[student.id] = 0;
                    });
                    setActScores(init);
                    setActModalOpen(true);
                  }}
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                  Log Activity
                </Button>
              </div>

              {detail.activities.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  No dated activities logged yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {detail.activities.map((act) => (
                    <button
                      key={act.id}
                      type="button"
                      onClick={() => setSelectedActId(act.id)}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-3 text-left rounded-lg transition-colors cursor-pointer ${
                        act.id === selectedActId
                          ? 'bg-blue-50/80 text-blue-950'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {act.title}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                          {act.date} · {act.period} · {act.type}
                        </div>
                      </div>
                      <StatusTag tone="neutral">
                        <span className="font-mono tabular-nums">/{act.maxScore}</span>
                      </StatusTag>
                    </button>
                  ))}
                </div>
              )}
            </Surface>
          </div>

          <div className="lg:col-span-7">
            <Surface className="overflow-hidden">
              {(() => {
                const act = detail.activities.find((a) => a.id === selectedActId);
                if (!act) {
                  return (
                    <div className="p-8 sm:p-10 text-center text-sm text-slate-500">
                      Select an activity or click Log Activity to record scores.
                    </div>
                  );
                }
                return (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 sm:px-5 py-3.5 sm:py-4">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-slate-900 break-words">
                          {act.title}
                        </h3>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {act.date} · {act.period} · {act.type} · Max Score {act.maxScore}
                        </div>
                      </div>
                      <Button size="sm" onClick={handleSaveActivityScores}>
                        <Save className="h-3.5 w-3.5" />
                        Save & Sync to {act.period}
                      </Button>
                    </div>
                    {isMobile ? (
                      <div className="divide-y divide-slate-100">
                        {sortedRoster.map(({ enrollment, student }) => (
                          <div key={student.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 truncate">
                                <span className="font-mono tabular-nums text-slate-400 mr-1.5">
                                  #{enrollment.masterlistNo}
                                </span>
                                {student.fullName}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <input
                                type="number"
                                min="0"
                                max={act.maxScore}
                                step="0.5"
                                aria-label={`Score for ${student.fullName}`}
                                value={editActScores[student.id] ?? 0}
                                onChange={(e) =>
                                  setEditActScores((prev) => ({
                                    ...prev,
                                    [student.id]: Number(e.target.value) || 0,
                                  }))
                                }
                                className="h-9 w-20 rounded border border-slate-300 px-2 text-right font-mono tabular-nums text-xs"
                              />
                              <span className="font-mono text-[11px] text-slate-500">
                                /{act.maxScore}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                            <tr>
                              <th className="px-4 py-2.5 font-medium">#</th>
                              <th className="px-4 py-2.5 font-medium">Student Name</th>
                              <th className="px-4 py-2.5 font-medium text-right">
                                Score (/{act.maxScore})
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {sortedRoster.map(({ enrollment, student }) => (
                              <tr key={student.id}>
                                <td className="px-4 py-2 font-mono tabular-nums text-slate-500">
                                  {enrollment.masterlistNo}
                                </td>
                                <td className="px-4 py-2 font-medium text-slate-900">
                                  {student.fullName}
                                </td>
                                <td className="px-4 py-2 text-right">
                                  <input
                                    type="number"
                                    min="0"
                                    max={act.maxScore}
                                    step="0.5"
                                    aria-label={`Score for ${student.fullName}`}
                                    value={editActScores[student.id] ?? 0}
                                    onChange={(e) =>
                                      setEditActScores((prev) => ({
                                        ...prev,
                                        [student.id]: Number(e.target.value) || 0,
                                      }))
                                    }
                                    className="w-20 rounded border border-slate-300 px-2 py-1 text-right font-mono tabular-nums text-xs"
                                  />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                );
              })()}
            </Surface>
          </div>
        </div>
      )}

      {/* TAB: CLASS ANALYTICS & EARLY WARNING */}
      {detail && cls && activeTab === 'analytics' && (
        <TeacherAnalyticsSection
          detail={detail}
          workspaceAnalytics={workspaceAnalytics}
          onJumpToAttendance={(student) => handleJumpFromAnalytics(student, 'attendance')}
          onJumpToGradebook={(student) => handleJumpFromAnalytics(student, 'gradebook')}
          onJumpToInc={(student) => handleJumpFromAnalytics(student, 'checklist')}
          onSelectClass={(cid) => setSelectedClassId(cid)}
        />
      )}

      {/* TAB 3: ATTENDANCE */}
      {detail && cls && activeTab === 'attendance' && (
        <div className="space-y-4">
          {focusedFlaggedTarget ? (
            renderFocusedFlagBanner('attendance')
          ) : (
            <TeacherRiskAlertStrip
              detail={detail}
              onReviewAnalytics={() => onTabChange('analytics')}
            />
          )}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
          <div className="lg:col-span-4 space-y-4">
            <Surface className="p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Attendance Sessions
                  </h2>
                  <p className="text-xs text-slate-500">
                    Present/Excused = 1.0 · Late = 0.75 · Absent = 0.0 (syncs on close)
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    if (selectedPeriod !== 'Average') {
                      setSesPeriod(selectedPeriod);
                    }
                    setSesModalOpen(true);
                  }}
                >
                  <CalendarPlus className="h-3.5 w-3.5" />
                  New Session
                </Button>
              </div>

              {detail.sessions.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  No attendance sessions recorded yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {sortedAttendanceSessions.map((ses) => {
                    const isFocusedAbsent = focusedFlaggedTarget?.absentSessionIds.includes(ses.id);
                    const isFocusedLate = focusedFlaggedTarget?.lateSessionIds.includes(ses.id);
                    const sesIsOpen = isAttendanceSessionOpen(ses);
                    return (
                    <button
                      key={ses.id}
                      type="button"
                      onClick={() => setActiveSessionId(ses.id)}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-3 text-left rounded-lg transition-colors cursor-pointer ${
                        ses.id === activeSessionId
                          ? 'bg-blue-50/80 text-blue-950'
                          : sesIsOpen
                            ? 'bg-emerald-50/50 hover:bg-emerald-50'
                            : isFocusedAbsent
                              ? 'bg-red-50/50 hover:bg-red-50'
                              : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {ses.topic}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                          {ses.date} · {ses.period}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isFocusedAbsent && <StatusTag tone="danger">Absent</StatusTag>}
                        {!isFocusedAbsent && isFocusedLate && (
                          <StatusTag tone="warning">Late</StatusTag>
                        )}
                        {sesIsOpen ? (
                          <StatusTag tone="success">Live</StatusTag>
                        ) : (
                          <StatusTag tone="neutral">{ses.period}</StatusTag>
                        )}
                      </div>
                    </button>
                    );
                  })}
                </div>
              )}
            </Surface>
          </div>

          <div className="lg:col-span-8">
            <Surface className="overflow-hidden">
              {(() => {
                const ses = activeAttendanceSession;
                if (!ses) {
                  return (
                    <div className="p-8 sm:p-10 text-center text-sm text-slate-500">
                      Select an attendance session or click New Session to configure and start roll call.
                    </div>
                  );
                }

                const sesIsOpen = isAttendanceSessionOpen(ses);
                const recordByStudentId = activeRecordByStudentId;
                const rollSummary = activeRollSummary;

                const statusOptions: AttendanceStatus[] = [
                  'Present',
                  'Late',
                  'Excused',
                  'Absent',
                ];

                const getStatusPillTone = (status: AttendanceStatus | undefined) => {
                  if (!status) return 'neutral' as const;
                  if (status === 'Present' || status === 'Excused') return 'success' as const;
                  if (status === 'Late') return 'warning' as const;
                  return 'danger' as const;
                };

                const getStatusBtnClass = (
                  opt: AttendanceStatus,
                  isActive: boolean
                ): string => {
                  const base =
                    'px-2 py-1.5 sm:py-1 rounded text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-50';
                  if (!isActive) {
                    return `${base} border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900`;
                  }
                  if (opt === 'Present' || opt === 'Excused') {
                    return `${base} border-emerald-600 bg-emerald-600 text-white`;
                  }
                  if (opt === 'Late') {
                    return `${base} border-amber-500 bg-amber-500 text-white`;
                  }
                  return `${base} border-red-600 bg-red-600 text-white`;
                };

                return (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 sm:px-5 py-3.5 sm:py-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-900 break-words">
                            {ses.topic}
                          </h3>
                          <StatusTag tone={sesIsOpen ? 'success' : 'neutral'}>
                            {sesIsOpen ? 'Live · Open' : 'Closed'}
                          </StatusTag>
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {ses.date} · {ses.period}
                          {sesIsOpen
                            ? ' · Unmarked students will become Absent when closed'
                            : ' · Synced to Gradebook ATT'}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {sesIsOpen ? (
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={closingSession}
                            onClick={handleCloseAttendance}
                          >
                            <Square className="h-3.5 w-3.5" />
                            {closingSession ? 'Closing...' : 'Close Attendance'}
                          </Button>
                        ) : (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={closingSession}
                              onClick={handleReopenAttendance}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Reopen Session
                            </Button>
                            <Button size="sm" onClick={handleSaveSessionRecords}>
                              <Check className="h-3.5 w-3.5" />
                              Save & Sync ATT
                            </Button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Roll-call summary counters */}
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 border-b border-slate-200 bg-slate-50/70 px-4 sm:px-5 py-3 text-xs">
                      <div className="rounded-md border border-emerald-200 bg-white px-2.5 py-1.5">
                        <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                          Present
                        </div>
                        <div className="mt-0.5 font-mono text-sm font-bold text-emerald-700 tabular-nums">
                          {rollSummary.present}
                        </div>
                      </div>
                      <div className="rounded-md border border-amber-200 bg-white px-2.5 py-1.5">
                        <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                          Late
                        </div>
                        <div className="mt-0.5 font-mono text-sm font-bold text-amber-700 tabular-nums">
                          {rollSummary.late}
                        </div>
                      </div>
                      <div className="rounded-md border border-sky-200 bg-white px-2.5 py-1.5">
                        <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                          Excused
                        </div>
                        <div className="mt-0.5 font-mono text-sm font-bold text-sky-700 tabular-nums">
                          {rollSummary.excused}
                        </div>
                      </div>
                      <div className="rounded-md border border-red-200 bg-white px-2.5 py-1.5">
                        <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                          Absent
                        </div>
                        <div className="mt-0.5 font-mono text-sm font-bold text-red-700 tabular-nums">
                          {rollSummary.absent}
                        </div>
                      </div>
                      <div className="col-span-2 sm:col-span-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5">
                        <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                          Unmarked
                        </div>
                        <div className="mt-0.5 font-mono text-sm font-bold text-slate-800 tabular-nums">
                          {sesIsOpen ? rollSummary.unmarked : 0}
                        </div>
                      </div>
                    </div>

                    {/* Integrated RFID Scanner (active when session is open) */}
                    {sesIsOpen && (
                      <div className="border-b border-slate-200 bg-blue-50/40 px-4 sm:px-5 py-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                            <CreditCard className="h-4 w-4 text-blue-700 shrink-0" />
                            <span>RFID & Student ID Quick Scan</span>
                          </div>
                          <div className="inline-flex items-center rounded-md border border-slate-200 bg-white p-0.5 text-[11px]">
                            <button
                              type="button"
                              onClick={() => setRfidScanMode('Present')}
                              className={`px-2.5 py-1 rounded font-medium cursor-pointer transition-colors ${
                                rfidScanMode === 'Present'
                                  ? 'bg-emerald-600 text-white'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Scan as Present
                            </button>
                            <button
                              type="button"
                              onClick={() => setRfidScanMode('Late')}
                              className={`px-2.5 py-1 rounded font-medium cursor-pointer transition-colors ${
                                rfidScanMode === 'Late'
                                  ? 'bg-amber-500 text-white'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Scan as Late
                            </button>
                          </div>
                        </div>

                        <form
                          onSubmit={handleRfidScan}
                          className="flex flex-col sm:flex-row gap-2"
                        >
                          <Input
                            ref={rfidInputRef}
                            aria-label="RFID tag or Student ID"
                            placeholder="Tap RFID card or enter Student ID (e.g., 2026-0105)..."
                            value={rfidScanCode}
                            onChange={(e) => setRfidScanCode(e.target.value)}
                            className="flex-1 font-mono"
                          />
                          <Button
                            type="submit"
                            size="sm"
                            disabled={rfidScanLoading}
                            className="shrink-0"
                          >
                            <CreditCard className="h-3.5 w-3.5" />
                            {rfidScanLoading ? 'Recording...' : `Record ${rfidScanMode}`}
                          </Button>
                        </form>

                        {rfidScanFeedback && (
                          <div
                            role="status"
                            className={`rounded-md px-3 py-2 text-xs font-medium border ${
                              rfidScanFeedback.tone === 'success'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                : rfidScanFeedback.tone === 'warning'
                                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                                  : 'bg-red-50 border-red-200 text-red-900'
                            }`}
                          >
                            {rfidScanFeedback.text}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Manual search filter */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 sm:px-5 py-2.5 bg-white">
                      <div className="relative flex-1 min-w-[200px]">
                        <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <Input
                          aria-label="Filter attendance roster"
                          placeholder="Search students by name, ID, or RFID..."
                          value={attendanceSearchQuery}
                          onChange={(e) => setAttendanceSearchQuery(e.target.value)}
                          className="pl-8 h-8 text-xs"
                        />
                      </div>
                      <span className="text-[11px] text-slate-500">
                        {sesIsOpen
                          ? 'Click a status button to mark manually (click again to clear)'
                          : 'Manual edits update ATT immediately'}
                      </span>
                    </div>

                    {filteredAttendanceRoster.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-500">
                        No students matched &ldquo;{attendanceSearchQuery}&rdquo;.
                      </div>
                    ) : isMobile ? (
                      <div className="divide-y divide-slate-100">
                        {filteredAttendanceRoster.map(({ enrollment, student }) => {
                          const sum = attendanceSummaryByStudentId.get(student.id) ?? {
                            present: 0,
                            late: 0,
                            excused: 0,
                            absent: 0,
                            ratePercent: 0,
                          };
                          const liveRec = recordByStudentId.get(student.id);
                          const status = sesIsOpen
                            ? (liveRec?.status ?? editSesRecords[student.id])
                            : (editSesRecords[student.id] ?? liveRec?.status ?? 'Present');
                          const flagInfo = flaggedStudentMap.get(student.id);
                          const isFocused = focusedFlaggedTarget?.studentId === student.id;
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
                              className={`p-4 space-y-2.5 text-xs ${getFlaggedRowClass(student.id)}`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 space-y-1">
                                  <div className="font-medium text-slate-900 dark:text-slate-100 break-words">
                                    <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500 mr-1.5">
                                      #{enrollment.masterlistNo}
                                    </span>
                                    {flagInfo ? (
                                      <button
                                        type="button"
                                        onClick={() => handleInspectFlaggedStudent(student.id)}
                                        className="text-left hover:underline decoration-red-400 underline-offset-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700 dark:focus-visible:outline-sky-400 rounded"
                                      >
                                        {student.fullName}
                                      </button>
                                    ) : (
                                      student.fullName
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                    <span className="font-mono">{student.identifier}</span>
                                    {student.rfid && (
                                      <span className="font-mono rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-700 dark:text-slate-300">
                                        RFID: {student.rfid}
                                      </span>
                                    )}
                                    <span
                                      className={`font-mono tabular-nums ${
                                        flagInfo?.hasExcessiveAbsences
                                          ? 'font-bold text-red-700 dark:text-red-300'
                                          : 'text-slate-600 dark:text-slate-300'
                                      }`}
                                    >
                                      Rate: {sum.ratePercent}%
                                    </span>
                                    {flagInfo && (
                                      <FlaggedBadge
                                        riskLevel={flagInfo.riskLevel}
                                        reasons={flagInfo.reasons}
                                        studentName={student.fullName}
                                        label={
                                          flagInfo.hasExcessiveAbsences
                                            ? `${flagInfo.absentCount} Abs`
                                            : 'Flagged'
                                        }
                                        onClick={() => handleInspectFlaggedStudent(student.id)}
                                      />
                                    )}
                                  </div>
                                  {flagInfo && flagInfo.reasons.length > 0 && (
                                    <div className="text-[11px] font-normal text-slate-600 dark:text-slate-300 leading-snug">
                                      {flagInfo.reasons[0]}
                                      {flagInfo.reasons.length > 1
                                        ? ` (+${flagInfo.reasons.length - 1} more)`
                                        : ''}
                                    </div>
                                  )}
                                </div>
                                <div className="shrink-0 flex flex-col items-end gap-1">
                                  <StatusTag tone={getStatusPillTone(status)}>
                                    {status ?? 'Unmarked'}
                                  </StatusTag>
                                  {liveRec?.recordedVia === 'rfid' && (
                                    <span className="text-[10px] text-blue-700 dark:text-sky-300 font-medium">
                                      via RFID
                                    </span>
                                  )}
                                  {liveRec?.recordedVia === 'auto_absent' && (
                                    <span className="text-[10px] text-red-700 dark:text-red-300 font-medium">
                                      Auto-absent
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="grid grid-cols-4 gap-1.5">
                                {statusOptions.map((opt) => {
                                  const isActive = status === opt;
                                  return (
                                    <button
                                      key={opt}
                                      type="button"
                                      disabled={markingStudentId === student.id}
                                      aria-label={`Mark ${student.fullName} as ${opt}`}
                                      aria-pressed={isActive}
                                      onClick={() => {
                                        if (sesIsOpen) {
                                          handleManualMark(student.id, isActive ? null : opt);
                                        } else {
                                          setEditSesRecords((prev) => ({
                                            ...prev,
                                            [student.id]: opt,
                                          }));
                                          handleManualMark(student.id, opt);
                                        }
                                      }}
                                      className={getStatusBtnClass(opt, isActive)}
                                    >
                                      {opt}
                                    </button>
                                  );
                                })}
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
                              <th className="px-4 py-2.5 font-medium">#</th>
                              <th className="px-4 py-2.5 font-medium">Student</th>
                              <th className="px-4 py-2.5 font-medium text-right">Term Rate</th>
                              <th className="px-4 py-2.5 font-medium">Status</th>
                              <th className="px-4 py-2.5 font-medium text-right">Mark Roll Call</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {filteredAttendanceRoster.map(({ enrollment, student }) => {
                              const sum = attendanceSummaryByStudentId.get(student.id) ?? {
                                present: 0,
                                late: 0,
                                excused: 0,
                                absent: 0,
                                ratePercent: 0,
                              };
                              const liveRec = recordByStudentId.get(student.id);
                              const status = sesIsOpen
                                ? (liveRec?.status ?? editSesRecords[student.id])
                                : (editSesRecords[student.id] ?? liveRec?.status ?? 'Present');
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
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {flagInfo ? (
                                        <button
                                          type="button"
                                          onClick={() => handleInspectFlaggedStudent(student.id)}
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
                                          label={
                                            flagInfo.hasExcessiveAbsences
                                              ? `${flagInfo.absentCount} Abs`
                                              : 'Flagged'
                                          }
                                          onClick={() => handleInspectFlaggedStudent(student.id)}
                                        />
                                      )}
                                    </div>
                                    {flagInfo && flagInfo.reasons.length > 0 && (
                                      <div className="mt-0.5 text-[10px] font-normal text-slate-600 dark:text-slate-300 truncate max-w-[280px]">
                                        {flagInfo.reasons[0]}
                                        {flagInfo.reasons.length > 1
                                          ? ` (+${flagInfo.reasons.length - 1} more)`
                                          : ''}
                                      </div>
                                    )}
                                    <div className="mt-0.5 flex items-center gap-2 text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                      <span className="font-mono">{student.identifier}</span>
                                      {student.rfid ? (
                                        <span className="font-mono text-slate-600 dark:text-slate-300">
                                          RFID: {student.rfid}
                                        </span>
                                      ) : (
                                        <span className="text-slate-400 dark:text-slate-500">No RFID</span>
                                      )}
                                    </div>
                                  </td>
                                  <td
                                    className={`px-4 py-2.5 text-right font-mono tabular-nums ${
                                      flagInfo?.hasExcessiveAbsences
                                        ? 'font-bold text-red-700 dark:text-red-300'
                                        : 'text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    {sum.ratePercent}%
                                  </td>
                                  <td className="px-4 py-2.5">
                                    <div className="flex flex-col items-start gap-0.5">
                                      <StatusTag tone={getStatusPillTone(status)}>
                                        {status ?? 'Unmarked'}
                                      </StatusTag>
                                      {liveRec?.recordedVia === 'rfid' && (
                                        <span className="text-[10px] text-blue-700 font-medium">
                                          via RFID
                                        </span>
                                      )}
                                      {liveRec?.recordedVia === 'auto_absent' && (
                                        <span className="text-[10px] text-red-700 font-medium">
                                          Auto-absent
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="px-4 py-2.5 text-right">
                                    <div className="inline-flex flex-wrap justify-end gap-1">
                                      {statusOptions.map((opt) => {
                                        const isActive = status === opt;
                                        return (
                                          <button
                                            key={opt}
                                            type="button"
                                            disabled={markingStudentId === student.id}
                                            aria-label={`Mark ${student.fullName} as ${opt}`}
                                            aria-pressed={isActive}
                                            onClick={() => {
                                              if (sesIsOpen) {
                                                handleManualMark(student.id, isActive ? null : opt);
                                              } else {
                                                setEditSesRecords((prev) => ({
                                                  ...prev,
                                                  [student.id]: opt,
                                                }));
                                                handleManualMark(student.id, opt);
                                              }
                                            }}
                                            className={getStatusBtnClass(opt, isActive)}
                                          >
                                            {opt}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                );
              })()}
            </Surface>
          </div>
        </div>
        </div>
      )}

      {/* TAB 4: CLASS ROSTER */}
      {detail && cls && activeTab === 'roster' && (
        <Surface className="p-4 sm:p-6 space-y-4 sm:space-y-5">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 sm:gap-4">
            <div className="flex flex-col sm:flex-row sm:items-end gap-2.5 sm:gap-3 flex-1 min-w-0">
              <SearchableStudentCombobox
                id="enroll-student-select"
                label="Add Student to Roster"
                students={availableStudentsToEnroll}
                value={addStudentId}
                onChange={setAddStudentId}
                className="flex-1 max-w-sm"
              />
              <Button
                onClick={handleAddStudentToRoster}
                disabled={!addStudentId}
              >
                <UserPlus className="h-4 w-4" />
                Add Student
              </Button>
            </div>

            <Button variant="outline" onClick={() => setRosterBulkOpen(true)}>
              <Upload className="h-4 w-4" />
              Bulk Import Roster (.xlsx)
            </Button>
          </div>

          {courseScope && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
              {courseScope.allowsOtherCourses ? (
                <span>
                  Cross-course enrollment is enabled for{' '}
                  <strong className="font-semibold text-slate-800">
                    {detail.subject?.code}
                  </strong>
                  : you can add students from{' '}
                  <span className="font-mono font-medium text-slate-900">
                    {courseScope.allowedCodes.join(', ')}
                  </span>
                  .
                </span>
              ) : (
                <span>
                  Course restriction:{' '}
                  <strong className="font-semibold text-slate-800">
                    {detail.subject?.code}
                  </strong>{' '}
                  is restricted to{' '}
                  <span className="font-mono font-medium text-slate-900">
                    {courseScope.allowedCodes[0] ?? detail.department?.code ?? 'own course'}
                  </span>{' '}
                  students only. Cross-course enrollment can be enabled on the subject by the Program Head.
                </span>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-0 w-full sm:max-w-sm">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400 pointer-events-none" />
              <Input
                id="roster-search-input"
                placeholder="Search roster by name, Student ID, RFID, email..."
                value={rosterSearchQuery}
                onChange={(e) => setRosterSearchQuery(e.target.value)}
                className="pl-9 pr-8"
                aria-label="Search roster students"
              />
              {rosterSearchQuery && (
                <button
                  type="button"
                  onClick={() => setRosterSearchQuery('')}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                  title="Clear search"
                  aria-label="Clear search"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <div className="text-xs text-slate-500 font-medium">
              {rosterSearchQuery ? (
                <span>
                  Showing <span className="font-semibold text-slate-900 tabular-nums">{filteredRoster.length}</span> of{' '}
                  <span className="font-semibold text-slate-900 tabular-nums">{sortedRoster.length}</span> students ({activeRoster.length} active{droppedRosterCount > 0 ? `, ${droppedRosterCount} dropped` : ''})
                </span>
              ) : (
                <span>
                  <span className="font-semibold text-slate-900 tabular-nums">{activeRoster.length}</span> active enrolled
                  {droppedRosterCount > 0 && (
                    <> · <span className="font-semibold text-red-700 tabular-nums">{droppedRosterCount}</span> dropped</>
                  )}
                </span>
              )}
            </div>
          </div>

          {isMobile ? (
            <div className="rounded-lg border border-slate-200 divide-y divide-slate-100">
              {filteredRoster.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-slate-500">
                  {sortedRoster.length === 0 ? (
                    'No students enrolled in this class yet. Add students above or bulk import a roster.'
                  ) : (
                    <div className="space-y-1">
                      <p className="font-medium text-slate-700">No students match &ldquo;{rosterSearchQuery}&rdquo;</p>
                      <button
                        type="button"
                        onClick={() => setRosterSearchQuery('')}
                        className="text-blue-900 hover:underline cursor-pointer"
                      >
                        Clear search filter
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                filteredRoster.map(({ enrollment, student }) => {
                  const stuCourse =
                    (student.departmentId && deptCodeById.get(student.departmentId)) ||
                    detail.department?.code ||
                    '-';
                  const dropped = isEnrollmentDropped(enrollment, incMap[student.id]);
                  return (
                    <div
                      key={student.id}
                      className={`p-4 space-y-2.5 text-xs ${dropped ? 'bg-slate-50/80' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5 font-semibold text-sm text-slate-900 break-words">
                            <span className="font-mono tabular-nums text-slate-400">
                              #{enrollment.masterlistNo}
                            </span>
                            <span className={dropped ? 'line-through text-slate-500' : ''}>
                              {student.fullName}
                            </span>
                            <StatusTag tone={dropped ? 'danger' : 'success'}>
                              {dropped ? 'Dropped' : 'Active'}
                            </StatusTag>
                          </div>
                          <div className="font-mono tabular-nums text-[11px] text-slate-600">
                            {student.identifier} · {stuCourse} · Year {student.yearLevel ?? 1}
                          </div>
                          {dropped && (enrollment.dropReason || enrollment.droppedAt) && (
                            <div className="text-[11px] text-red-700">
                              {enrollment.droppedAt ? `${new Date(enrollment.droppedAt).toLocaleDateString()} · ` : ''}
                              {enrollment.dropReason ?? 'Dropped'}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span className="truncate">{student.email}</span>
                        <span className="font-mono tabular-nums">
                          RFID:{' '}
                          {student.rfid ? (
                            <span className="text-slate-900">{student.rfid}</span>
                          ) : (
                            <span className="italic text-slate-400">null</span>
                          )}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => {
                            setLocatorStudentId(student.id);
                            setLocatorOpen(true);
                          }}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-blue-900 hover:bg-blue-50 cursor-pointer"
                        >
                          <CalendarDays className="h-3.5 w-3.5" />
                          Schedule
                        </button>
                        {dropped ? (
                          <button
                            type="button"
                            disabled={reinstatingStudentId === student.id}
                            onClick={() => handleReinstateStudent(student)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-emerald-200 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                          >
                            <UserCheck className="h-3.5 w-3.5" />
                            Reinstate
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDrop({ student, reason: '' })}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-amber-300 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-50 cursor-pointer"
                          >
                            <UserMinus className="h-3.5 w-3.5" />
                            Drop
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setConfirmRemove(student)}
                          className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remove
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Masterlist #</th>
                    <th className="px-4 py-2.5 font-medium">Student ID</th>
                    <th className="px-4 py-2.5 font-medium">Full Name</th>
                    <th className="px-4 py-2.5 font-medium">Course &amp; Year</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">RFID</th>
                    <th className="px-4 py-2.5 font-medium">Email</th>
                    <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRoster.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-500">
                        {sortedRoster.length === 0 ? (
                          'No students enrolled in this class yet. Add students above or bulk import a roster.'
                        ) : (
                          <div className="space-y-1">
                            <p className="font-medium text-slate-700">No students match &ldquo;{rosterSearchQuery}&rdquo;</p>
                            <button
                              type="button"
                              onClick={() => setRosterSearchQuery('')}
                              className="text-primary-700 hover:underline cursor-pointer"
                            >
                              Clear search filter
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ) : (
                    filteredRoster.map(({ enrollment, student }) => {
                      const stuCourse =
                        (student.departmentId && deptCodeById.get(student.departmentId)) ||
                        detail.department?.code ||
                        '-';
                      const dropped = isEnrollmentDropped(enrollment, incMap[student.id]);
                      return (
                        <tr
                          key={student.id}
                          className={dropped ? 'bg-slate-50/75 text-slate-500' : ''}
                        >
                          <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                            {enrollment.masterlistNo}
                          </td>
                          <td className="px-4 py-2.5 font-mono tabular-nums font-medium text-slate-900">
                            {student.identifier}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className={`font-medium ${dropped ? 'line-through text-slate-500' : 'text-slate-900'}`}>
                              {student.fullName}
                            </div>
                            {dropped && enrollment.dropReason && (
                              <div className="text-[11px] text-red-700 mt-0.5">
                                {enrollment.dropReason}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {stuCourse} · Year {student.yearLevel ?? 1}
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusTag tone={dropped ? 'danger' : 'success'}>
                              {dropped ? 'Dropped' : 'Active'}
                            </StatusTag>
                          </td>
                          <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                            {student.rfid ? (
                              <span className="text-slate-900">{student.rfid}</span>
                            ) : (
                              <span className="italic text-slate-400">null</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600">{student.email}</td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1">
                            <button
                              type="button"
                              onClick={() => {
                                setLocatorStudentId(student.id);
                                setLocatorOpen(true);
                              }}
                              aria-label={`View schedule for ${student.fullName}`}
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-blue-900 hover:bg-blue-50 cursor-pointer"
                            >
                              <CalendarDays className="h-3.5 w-3.5" />
                              Schedule
                            </button>
                            {dropped ? (
                              <button
                                type="button"
                                disabled={reinstatingStudentId === student.id}
                                onClick={() => handleReinstateStudent(student)}
                                aria-label={`Reinstate ${student.fullName}`}
                                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                              >
                                <UserCheck className="h-3.5 w-3.5" />
                                Reinstate
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDrop({ student, reason: '' })}
                                aria-label={`Drop ${student.fullName}`}
                                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-amber-800 hover:bg-amber-50 cursor-pointer"
                              >
                                <UserMinus className="h-3.5 w-3.5" />
                                Drop
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setConfirmRemove(student)}
                              aria-label={`Remove ${student.fullName}`}
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Remove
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
      )}

      {/* TAB 5: WEIGHTS & SETUP */}
      {detail && cls && draftMaxScores && activeTab === 'config' && (
        <Surface className="p-4 sm:p-6">
          <form onSubmit={handleSaveConfig} className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 space-y-3">
                <h3 className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-slate-900">
                  <span>Component Weights (Total 100%)</span>
                  <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                    <Lock className="h-3 w-3" />
                    {detail.department?.code ?? 'Department'} Policy
                  </span>
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div>
                    <Label
                      className="leading-snug"
                      title={`${deptWeights.componentLabels.qa} (%)`}
                    >
                      {deptWeights.componentLabels.qa} (%)
                    </Label>
                    <Input
                      type="number"
                      disabled
                      readOnly
                      value={deptWeights.componentWeights.qa}
                      className="bg-slate-50 text-slate-600 cursor-not-allowed"
                    />
                  </div>
                  <div>
                    <Label
                      className="leading-snug"
                      title={`${deptWeights.componentLabels.attendance} (%)`}
                    >
                      {deptWeights.componentLabels.attendance} (%)
                    </Label>
                    <Input
                      type="number"
                      disabled
                      readOnly
                      value={deptWeights.componentWeights.attendance}
                      className="bg-slate-50 text-slate-600 cursor-not-allowed"
                    />
                  </div>
                  <div>
                    <Label
                      className="leading-snug"
                      title={`${deptWeights.componentLabels.exam} (%)`}
                    >
                      {deptWeights.componentLabels.exam} (%)
                    </Label>
                    <Input
                      type="number"
                      disabled
                      readOnly
                      value={deptWeights.componentWeights.exam}
                      className="bg-slate-50 text-slate-600 cursor-not-allowed"
                    />
                  </div>
                </div>
              </div>

              <div className="lg:col-span-7 space-y-3">
                <h3 className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-slate-900">
                  <span>Grading Period Weights (Total 100%)</span>
                  <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                    <Lock className="h-3 w-3" />
                    Standardized by Program Head
                  </span>
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 items-end">
                  {GRADING_PERIODS.map((p) => (
                    <div key={p}>
                      <Label className="whitespace-nowrap">{p} (%)</Label>
                      <Input
                        type="number"
                        disabled
                        readOnly
                        value={deptWeights.periodWeights[p]}
                        className="bg-slate-50 text-slate-600 cursor-not-allowed"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-blue-200 bg-blue-50/60 px-4 py-3 text-xs text-blue-950 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold">
                  Department Grading Policy ({detail.department?.code ?? 'Department'}):
                </span>{' '}
                Grading rubric components, component weights, and period weights are configured by your Program Head so every instructor in {detail.department?.name ?? 'this department'} grades on the same standard.
              </div>
            </div>

            {deptWeights.gradingRubric.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900">
                  {detail.department?.code ?? 'Department'} Grading Rubric Breakdown
                </h3>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2 font-medium">Rubric Component</th>
                        <th className="px-3 py-2 font-medium">Gradebook Bucket</th>
                        <th className="px-3 py-2 font-medium">Criteria / Notes</th>
                        <th className="px-3 py-2 font-medium text-right">Weight</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {deptWeights.gradingRubric.map((r) => (
                        <tr key={r.id}>
                          <td className="px-3 py-2 font-semibold text-slate-900">{r.name}</td>
                          <td className="px-3 py-2 text-slate-600">
                            {r.category === 'qa'
                              ? 'Quizzes / Labs / Activities'
                              : r.category === 'attendance'
                                ? 'Attendance & Conduct'
                                : 'Major Examination'}
                          </td>
                          <td className="px-3 py-2 text-slate-600">
                            {r.description || '-'}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {r.weight}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Maximum Possible Scores per Period
              </h3>
              {isMobile ? (
                <div className="space-y-3">
                  {GRADING_PERIODS.map((p) => (
                    <div key={p} className="rounded-lg border border-slate-200 p-3.5 space-y-2.5">
                      <div className="text-xs font-semibold text-slate-900">{p}</div>
                      <div className="grid grid-cols-2 min-[380px]:grid-cols-3 gap-2">
                        {(
                          [
                            ['qaMax', 'Q/A Max'],
                            ['attMax', 'ATT Max'],
                            ['attitudeMax', 'Attitude Max'],
                            ['examMax', 'Exam Max'],
                          ] as const
                        ).map(([field, label]) => (
                          <div key={field}>
                            <span className="block text-[10px] text-slate-500 mb-0.5">{label}</span>
                            <input
                              type="number"
                              min="0"
                              value={draftMaxScores[p][field]}
                              onChange={(e) =>
                                setDraftMaxScores((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        [p]: {
                                          ...prev[p],
                                          [field]: Number(e.target.value) || 0,
                                        },
                                      }
                                    : prev
                                )
                              }
                              className="h-9 w-full rounded border border-slate-300 px-2 text-right font-mono tabular-nums text-xs"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2 font-medium">Period</th>
                        <th className="px-3 py-2 font-medium">Q/A Max</th>
                        <th className="px-3 py-2 font-medium">ATT Max</th>
                        <th className="px-3 py-2 font-medium">Attitude Max</th>
                        <th className="px-3 py-2 font-medium">Exam Max</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {GRADING_PERIODS.map((p) => (
                        <tr key={p}>
                          <td className="px-3 py-2 font-semibold text-slate-900">{p}</td>
                          {(
                            ['qaMax', 'attMax', 'attitudeMax', 'examMax'] as const
                          ).map((field) => (
                            <td key={field} className="px-3 py-1.5">
                              <input
                                type="number"
                                min="0"
                                value={draftMaxScores[p][field]}
                                onChange={(e) =>
                                  setDraftMaxScores((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          [p]: {
                                            ...prev[p],
                                            [field]: Number(e.target.value) || 0,
                                          },
                                        }
                                      : prev
                                  )
                                }
                                className="w-20 rounded border border-slate-300 px-2 py-1 text-right font-mono tabular-nums"
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <Button type="submit">
                <Save className="h-4 w-4" />
                Save Max Scores
              </Button>
            </div>
          </form>
        </Surface>
      )}

      {/* TAB 6: CHECKLIST (PERMITS + CUSTOM REQUIREMENTS) */}
      {detail && cls && activeTab === 'checklist' && (
        <TeacherChecklistSection
          detail={detail}
          sortedRoster={sortedRoster}
          incMap={incMap}
          flaggedStudentMap={flaggedStudentMap}
          focusedFlaggedTarget={focusedFlaggedTarget}
          focusedBanner={focusedFlaggedTarget ? renderFocusedFlagBanner('checklist') : null}
          focusedRowRef={focusedRowRef}
          getFlaggedRowClass={getFlaggedRowClass}
          onUpdateInc={handleUpdateInc}
          onBulkPeriodPermits={handleBulkPeriodPermits}
          onReloadDetail={loadDetail}
          onNotify={setBanner}
          onInspectFlagged={(studentId) => setInspectingFlaggedStudentId(studentId)}
        />
      )}

      {/* TAB 7: TEACHING HISTORY LOGS */}
      {activeTab === 'history' && (
        <HistoryLogsSection
          title="Teaching History Logs"
          records={historyData?.records ?? []}
          terms={historyData?.terms ?? []}
          departments={historyData?.departments ?? allDepartments}
          settings={historyData?.settings ?? settings}
          currentUser={user}
          onRecordUpdated={async () => {
            const histRes = await api.getHistoryRecords();
            setHistoryData(histRes);
            if (selectedClassId) {
              await loadDetail(selectedClassId);
            }
          }}
          emptyMessage="No archived classes taught by you match the selected search or term filters."
        />
      )}

      {/* Modal: Log New Activity */}
      <Dialog
        open={actModalOpen}
        onClose={() => setActModalOpen(false)}
        title="Log Dated Activity"
        description="Scores entered here automatically sum into the period's component total."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleCreateActivity} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <Label htmlFor="act-period">Period</Label>
              <Select
                id="act-period"
                value={actPeriod}
                onChange={(e) => setActPeriod(e.target.value as GradingPeriod)}
              >
                {GRADING_PERIODS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="act-date">Date</Label>
              <Input
                id="act-date"
                type="date"
                required
                value={actDate}
                onChange={(e) => setActDate(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="act-type">Type</Label>
              <Select
                id="act-type"
                value={actType}
                onChange={(e) => setActType(e.target.value as ActivityType)}
              >
                <option value="Quiz">Quiz</option>
                <option value="Assignment">Assignment</option>
                <option value="Participation">Participation</option>
                <option value="Examination">Examination</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="act-max">Max Score</Label>
              <Input
                id="act-max"
                type="number"
                min="1"
                required
                value={actMax}
                onChange={(e) => setActMax(Number(e.target.value) || 1)}
              />
            </div>
          </div>

          <div>
            <Label htmlFor="act-title">Activity Title</Label>
            <Input
              id="act-title"
              required
              placeholder="e.g., Network Subnetting Quiz"
              value={actTitle}
              onChange={(e) => setActTitle(e.target.value)}
            />
          </div>

          <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2 font-medium">Student</th>
                  <th className="px-3 py-2 font-medium text-right">Score (/{actMax})</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedRoster.map(({ student }) => (
                  <tr key={student.id}>
                    <td className="px-3 py-1.5 text-slate-900">{student.fullName}</td>
                    <td className="px-3 py-1.5 text-right">
                      <input
                        type="number"
                        min="0"
                        max={actMax}
                        step="0.5"
                        value={actScores[student.id] ?? 0}
                        onChange={(e) =>
                          setActScores((prev) => ({
                            ...prev,
                            [student.id]: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-20 rounded border border-slate-300 px-2 py-1 text-right font-mono tabular-nums"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <Button variant="outline" onClick={() => setActModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">
              <Plus className="h-4 w-4" />
              Save Activity & Sync
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Modal: Configure New Attendance Session -> Start Attendance */}
      <Dialog
        open={sesModalOpen}
        onClose={() => setSesModalOpen(false)}
        title="Configure New Attendance Session"
        description="Start a live attendance roll call for RFID card scanning and manual marking. Students left unmarked are automatically marked Absent when you close attendance."
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleCreateSession} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="ses-period">Period</Label>
              <Select
                id="ses-period"
                value={sesPeriod}
                onChange={(e) => setSesPeriod(e.target.value as GradingPeriod)}
              >
                {GRADING_PERIODS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="ses-date">Session Date</Label>
              <Input
                id="ses-date"
                type="date"
                required
                value={sesDate}
                onChange={(e) => setSesDate(e.target.value)}
              />
            </div>
          </div>

          <div>
            <Label htmlFor="ses-topic">Topic / Meeting Title</Label>
            <Input
              id="ses-topic"
              required
              placeholder="e.g., Week 6 Lecture"
              value={sesTopic}
              onChange={(e) => setSesTopic(e.target.value)}
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 space-y-1">
            <div className="font-medium text-slate-800">
              {activeRoster.length} active enrolled student{activeRoster.length === 1 ? '' : 's'} will begin Unmarked
            </div>
            <div>
              Use RFID taps or manual status buttons during roll call. Clicking{' '}
              <span className="font-semibold text-slate-900">Close Attendance</span> marks
              remaining unmarked students as <span className="font-semibold text-red-700">Absent</span> and
              syncs {sesPeriod} ATT.
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <Button variant="outline" onClick={() => setSesModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={startingSession}>
              <Play className="h-3.5 w-3.5" />
              {startingSession ? 'Starting...' : 'Start Attendance'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Bulk Roster Import */}
      <BulkImportModal
        open={rosterBulkOpen}
        onClose={() => setRosterBulkOpen(false)}
        mode="roster"
        title="Bulk Enroll Students by Student ID"
        subtitle="Upload an Excel roster with Student ID (Masterlist # is auto-generated by order) and optional RFID to sync with student records."
        onImport={handleBulkRosterImport}
      />

      {/* Drop student confirmation dialog */}
      <Dialog
        open={Boolean(confirmDrop)}
        onClose={() => !droppingStudent && setConfirmDrop(null)}
        title="Drop Student from Class"
        description={
          confirmDrop
            ? `Officially drop ${confirmDrop.student.fullName} (${confirmDrop.student.identifier}) from ${detail?.subject?.code ?? 'this class'}? Existing records are preserved and the student will be marked Dropped.`
            : undefined
        }
      >
        <form onSubmit={handleDropStudent} className="space-y-4">
          <div>
            <Label htmlFor="drop-reason-input">Drop Reason (Optional)</Label>
            <Input
              id="drop-reason-input"
              placeholder="e.g., Official withdrawal, Excessive absences..."
              maxLength={240}
              value={confirmDrop?.reason ?? ''}
              onChange={(e) =>
                setConfirmDrop((prev) =>
                  prev ? { ...prev, reason: e.target.value } : prev
                )
              }
            />
          </div>
          <div className="flex justify-end gap-3">
            <Button
              variant="outline"
              disabled={droppingStudent}
              onClick={() => setConfirmDrop(null)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={droppingStudent}>
              <UserMinus className="h-3.5 w-3.5" />
              {droppingStudent ? 'Dropping...' : 'Confirm Drop'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Remove student confirmation dialog (never window.confirm) */}
      <Dialog
        open={Boolean(confirmRemove)}
        onClose={() => setConfirmRemove(null)}
        title="Remove Student from Class Roster"
        description={
          confirmRemove
            ? `Remove ${confirmRemove.fullName} (${confirmRemove.identifier}) from this class?`
            : undefined
        }
      >
        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={() => setConfirmRemove(null)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={handleRemoveRosterStudent}>
            Remove Student
          </Button>
        </div>
      </Dialog>

      {/* Teacher Individual Weekly Schedule Modal */}
      <Dialog
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        title={`Teaching Schedule - ${user.fullName}`}
        description={`${settings.semester} · A.Y ${settings.academicYear}`}
        maxWidth="max-w-[1280px]"
      >
        <ScheduleTimetable
          classes={classes}
          semester={settings.semester}
          academicYear={settings.academicYear}
          teacherTitle={user.fullName}
          embedded
          onNotify={setBanner}
        />
      </Dialog>

      {/* Flagged Student Overview & Shortcuts Modal */}
      <FlaggedStudentOverviewDialog
        overview={inspectingFlaggedOverview}
        open={Boolean(inspectingFlaggedOverview)}
        onClose={() => setInspectingFlaggedStudentId(null)}
        onNavigate={(tab, options) => {
          if (!inspectingFlaggedOverview) return;
          handleJumpFromAnalytics(inspectingFlaggedOverview.student, tab, options);
        }}
      />

      {/* Student Schedule & Enrolled Subjects Lookup */}
      <StudentLocationDialog
        open={locatorOpen}
        onClose={() => setLocatorOpen(false)}
        initialStudentId={locatorStudentId}
        students={allStudents}
        departments={allDepartments}
        settings={settings}
      />
    </div>
  );
}
