import {
  Activity,
  ActivityScore,
  ActivityType,
  AttendanceRecord,
  AttendanceSession,
  AttendanceStatus,
  AuditLog,
  ClassAssignment,
  ClassChecklist,
  ClassChecklistEntry,
  ClassEnrollment,
  ComponentLabels,
  ComponentWeights,
  Department,
  DisplayPreferences,
  GradingPeriod,
  GradingRubricItem,
  IncRecord,
  IncStatus,
  PeriodMaxConfig,
  PeriodPermits,
  PeriodWeights,
  Room,
  RoomScheduleRequest,
  Section,
  StudentPeriodGrade,
  Subject,
  SystemSettings,
  UserAccount,
  UserRole,
} from '../types/academic';
import { WorkspaceAnalyticsPayload } from './analytics';
import { HistoryRecordsPayload } from './history';
import { StudentLocationRecord } from './studentLookup';

// Token stays strictly in JS memory (never localStorage or sessionStorage)
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface RequestOptions {
  signal?: AbortSignal;
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException) {
    return error.name === 'AbortError';
  }
  return error instanceof Error && error.name === 'AbortError';
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(path, {
    ...init,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export interface DemoAccountInfo {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  identifier: string;
  departmentCode: string;
}

export interface LoginResponse {
  token: string;
  user: UserAccount;
  settings: SystemSettings;
  departments: Department[];
}

export interface EnrichedClass extends ClassAssignment {
  department: Department | null;
  subject: Subject | null;
  section: Section | null;
  room: Room | null;
  teacher: UserAccount | null;
  rosterCount: number;
  myEnrollmentStatus?: 'active' | 'dropped';
  myDroppedAt?: string;
  myDropReason?: string;
}

export interface StudentLocationDetailResponse extends StudentLocationRecord {
  student: UserAccount;
  department: Department | null;
  academicYear: string;
  semester: string;
  checkedAt: string;
}

export interface EnrichedRoomScheduleRequest extends RoomScheduleRequest {
  room: Room | null;
  subject: Subject | null;
  section: Section | null;
  teacher: UserAccount | null;
  requestingDepartment: Department | null;
  requestedBy: UserAccount | null;
  targetDepartment: Department | null;
  targetOwner: UserAccount | null;
}

export interface ClassDetailResponse {
  classAssignment: ClassAssignment;
  department: Department | null;
  departments?: Department[];
  subject: Subject | null;
  section: Section | null;
  room: Room | null;
  teacher: UserAccount | null;
  enrollments: ClassEnrollment[];
  students: UserAccount[];
  grades: StudentPeriodGrade[];
  incRecords: IncRecord[];
  myPermits?: PeriodPermits;
  checklists?: ClassChecklist[];
  checklistEntries?: ClassChecklistEntry[];
  activities: Activity[];
  activityScores: ActivityScore[];
  sessions: AttendanceSession[];
  attendanceRecords: AttendanceRecord[];
  passingGrade: number;
}

export interface DatabaseRecordCounts {
  users: number;
  departments: number;
  subjects: number;
  sections: number;
  rooms: number;
  classes: number;
  enrollments: number;
  grades: number;
  incRecords: number;
  checklists: number;
  activities: number;
  attendanceSessions: number;
  attendanceRecords: number;
  auditLogs: number;
}

export interface DatabaseRestoreResponse {
  ok: boolean;
  restoredAt: string;
  preRestoreBackupCreated: boolean;
  recordCounts: DatabaseRecordCounts;
  settings: SystemSettings;
  departments: Department[];
}

export const api = {
  getDemoAccounts: (options?: RequestOptions) =>
    request<{ enabled?: boolean; accounts: DemoAccountInfo[] }>('/api/auth/demo-accounts', {
      signal: options?.signal,
    }),

  login: (email: string, password: string) =>
    request<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  me: (options?: RequestOptions) =>
    request<{
      user: UserAccount;
      settings: SystemSettings;
      departments: Department[];
    }>('/api/auth/me', {
      signal: options?.signal,
    }),

  updateDisplayPreferences: (displayPreferences: DisplayPreferences) =>
    request<{ displayPreferences: DisplayPreferences }>(
      '/api/account/display-preferences',
      {
        method: 'PUT',
        body: JSON.stringify(displayPreferences),
      }
    ),

  getSettings: (options?: RequestOptions) =>
    request<{ settings: SystemSettings }>('/api/settings', {
      signal: options?.signal,
    }),

  updateSettings: (
    settings: Omit<SystemSettings, 'defaultComponentWeights'> & {
      defaultComponentWeights?: SystemSettings['defaultComponentWeights'];
    }
  ) =>
    request<{ settings: SystemSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),

  getDepartments: (options?: RequestOptions) =>
    request<{ departments: Department[] }>('/api/departments', {
      signal: options?.signal,
    }),

  createDepartment: (payload: { code: string; name: string; description?: string }) =>
    request<{ department: Department }>('/api/departments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateDepartment: (
    id: string,
    payload: Partial<{ code: string; name: string; description: string }>
  ) =>
    request<{ department: Department }>(`/api/departments/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updateDepartmentWeights: (
    id: string,
    payload: {
      componentWeights?: ComponentWeights;
      periodWeights: PeriodWeights;
      componentLabels?: ComponentLabels;
      gradingRubric?: GradingRubricItem[];
    }
  ) =>
    request<{ department: Department; departments: Department[]; updatedClassCount: number }>(
      `/api/departments/${encodeURIComponent(id)}/weights`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),

  deleteDepartment: (id: string) =>
    request<{ ok: boolean }>(`/api/departments/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getUsers: (params?: { role?: UserRole; departmentId?: string }, options?: RequestOptions) => {
    const qs = new URLSearchParams();
    if (params?.role) qs.set('role', params.role);
    if (params?.departmentId) qs.set('departmentId', params.departmentId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ users: UserAccount[] }>(`/api/users${suffix}`, {
      signal: options?.signal,
    });
  },

  createUser: (payload: {
    email: string;
    fullName: string;
    role: UserRole;
    departmentId?: string | null;
    yearLevel?: number | null;
    identifier: string;
    rfid?: string | null;
    password?: string;
  }) =>
    request<{ user: UserAccount }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateUser: (
    id: string,
    payload: Partial<{
      fullName: string;
      email: string;
      role: UserRole;
      departmentId: string | null;
      yearLevel: number | null;
      identifier: string;
      rfid: string | null;
      active: boolean;
      password: string;
    }>
  ) =>
    request<{ user: UserAccount }>(`/api/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  bulkImportUsers: (payload: {
    role: 'teacher' | 'student';
    departmentId?: string;
    rows: Array<{
      identifier: string;
      fullName: string;
      email: string;
      course?: string;
      yearLevel?: number;
      rfid?: string | null;
    }>;
  }) =>
    request<{
      created: UserAccount[];
      skipped: Array<{ identifier: string; email: string; reason: string }>;
    }>('/api/users/bulk-import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getCatalog: (options?: RequestOptions) =>
    request<{
      subjects: Subject[];
      sections: Section[];
      scheduleSections: Section[];
      scheduleTeachers: UserAccount[];
      rooms: Room[];
      campusRooms: Room[];
      departments: Department[];
    }>('/api/catalog', {
      signal: options?.signal,
    }),

  createSubject: (payload: {
    code: string;
    title: string;
    units: number;
    departmentId?: string;
    allowCrossCourse?: boolean;
    allowedDepartmentIds?: string[];
  }) =>
    request<{ subject: Subject }>('/api/subjects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSubject: (
    id: string,
    payload: Partial<{
      code: string;
      title: string;
      units: number;
      allowCrossCourse: boolean;
      allowedDepartmentIds: string[];
    }>
  ) =>
    request<{ subject: Subject }>(`/api/subjects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteSubject: (id: string) =>
    request<{ ok: boolean }>(`/api/subjects/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  createSection: (payload: {
    name: string;
    yearLevel: number;
    departmentId?: string;
  }) =>
    request<{ section: Section }>('/api/sections', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSection: (
    id: string,
    payload: Partial<{ name: string; yearLevel: number }>
  ) =>
    request<{ section: Section }>(`/api/sections/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteSection: (id: string) =>
    request<{ ok: boolean }>(`/api/sections/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  createRoom: (payload: { name: string; capacity: number; building: string }) =>
    request<{ room: Room }>('/api/rooms', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateRoom: (
    id: string,
    payload: Partial<{ name: string; capacity: number; building: string }>
  ) =>
    request<{ room: Room }>(`/api/rooms/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteRoom: (id: string) =>
    request<{ ok: boolean }>(`/api/rooms/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getClasses: (options?: RequestOptions) =>
    request<{ classes: EnrichedClass[] }>('/api/classes', {
      signal: options?.signal,
    }),

  getRoomSchedules: (options?: RequestOptions) =>
    request<{ classes: EnrichedClass[] }>('/api/room-schedules', {
      signal: options?.signal,
    }),

  createClass: (payload: {
    departmentId?: string;
    subjectId: string;
    sectionId: string;
    roomId: string;
    scheduleSlot: string;
    teacherId: string;
    color?: string;
  }) =>
    request<{
      pendingApproval?: boolean;
      classAssignment?: ClassAssignment;
      roomRequest?: EnrichedRoomScheduleRequest;
    }>('/api/classes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateClass: (
    id: string,
    payload: Partial<{
      subjectId: string;
      sectionId: string;
      roomId: string;
      scheduleSlot: string;
      teacherId: string;
      color: string;
    }>
  ) =>
    request<{
      pendingApproval?: boolean;
      classAssignment?: ClassAssignment;
      roomRequest?: EnrichedRoomScheduleRequest;
    }>(`/api/classes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteClass: (id: string) =>
    request<{ ok: boolean }>(`/api/classes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getRoomRequests: (options?: RequestOptions) =>
    request<{
      incoming: EnrichedRoomScheduleRequest[];
      outgoing: EnrichedRoomScheduleRequest[];
    }>('/api/room-requests', {
      signal: options?.signal,
    }),

  approveRoomRequest: (id: string) =>
    request<{
      roomRequest: EnrichedRoomScheduleRequest;
      classAssignment: ClassAssignment;
    }>(`/api/room-requests/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
    }),

  rejectRoomRequest: (id: string, reason?: string) =>
    request<{ roomRequest: EnrichedRoomScheduleRequest }>(
      `/api/room-requests/${encodeURIComponent(id)}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    ),

  cancelRoomRequest: (id: string) =>
    request<{ ok: boolean }>(`/api/room-requests/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getClassDetail: (classId: string, options?: RequestOptions) =>
    request<ClassDetailResponse>(`/api/classes/${encodeURIComponent(classId)}/detail`, {
      signal: options?.signal,
    }),

  addStudentToRoster: (
    classId: string,
    payload: { studentId?: string; identifier?: string }
  ) =>
    request<{ enrollment: ClassEnrollment; student: UserAccount }>(
      `/api/classes/${encodeURIComponent(classId)}/roster`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  bulkImportRoster: (
    classId: string,
    rows: Array<{ identifier: string; fullName?: string; email?: string; rfid?: string | null }>
  ) =>
    request<{
      added: UserAccount[];
      rfidUpdated?: UserAccount[];
      skipped: Array<{ identifier: string; reason: string }>;
    }>(`/api/classes/${encodeURIComponent(classId)}/roster/bulk-import`, {
      method: 'POST',
      body: JSON.stringify({ rows }),
    }),

  removeStudentFromRoster: (classId: string, studentId: string) =>
    request<{ ok: boolean }>(
      `/api/classes/${encodeURIComponent(classId)}/roster/${encodeURIComponent(studentId)}`,
      { method: 'DELETE' }
    ),

  dropStudentFromClass: (classId: string, studentId: string, reason?: string) =>
    request<{ enrollment: ClassEnrollment; incRecords: IncRecord[] }>(
      `/api/classes/${encodeURIComponent(classId)}/roster/${encodeURIComponent(studentId)}/drop`,
      {
        method: 'POST',
        body: JSON.stringify(reason ? { reason } : {}),
      }
    ),

  reinstateStudentInClass: (classId: string, studentId: string) =>
    request<{ enrollment: ClassEnrollment; incRecords: IncRecord[] }>(
      `/api/classes/${encodeURIComponent(classId)}/roster/${encodeURIComponent(studentId)}/reinstate`,
      { method: 'POST' }
    ),

  updateClassConfig: (
    classId: string,
    payload: {
      componentWeights: ComponentWeights;
      periodWeights: PeriodWeights;
      periodMaxScores: Record<GradingPeriod, PeriodMaxConfig>;
    }
  ) =>
    request<{ classAssignment: ClassAssignment }>(
      `/api/classes/${encodeURIComponent(classId)}/config`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),

  saveGrades: (
    classId: string,
    period: GradingPeriod,
    updates: Array<{
      studentId: string;
      qaScore: number;
      profScore: number;
      attScore: number;
      attitudeScore: number;
      examScore: number;
      adjustment: number;
    }>,
    complianceNote?: string
  ) =>
    request<{ grades: StudentPeriodGrade[] }>(
      `/api/classes/${encodeURIComponent(classId)}/grades`,
      {
        method: 'PUT',
        body: JSON.stringify({
          period,
          updates,
          ...(complianceNote ? { complianceNote } : {}),
        }),
      }
    ),

  setRelease: (classId: string, period: GradingPeriod, released: boolean) =>
    request<{ releases: Record<GradingPeriod, boolean> }>(
      `/api/classes/${encodeURIComponent(classId)}/releases`,
      {
        method: 'PUT',
        body: JSON.stringify({ period, released }),
      }
    ),

  updateInc: (
    classId: string,
    payload: {
      studentId: string;
      permit?: boolean;
      permits?: PeriodPermits;
      incStatus?: IncStatus;
      completionStatus: boolean;
      dateComplied: string;
      finalAdjustment: number;
      complianceNote?: string;
    }
  ) =>
    request<{ incRecords: IncRecord[] }>(
      `/api/classes/${encodeURIComponent(classId)}/inc`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),

  patchIncStudent: (
    classId: string,
    studentId: string,
    payload: {
      permits?: PeriodPermits;
      incStatus?: IncStatus;
      completionStatus?: boolean;
      dateComplied?: string;
      finalAdjustment?: number;
      complianceNote?: string;
    }
  ) =>
    request<{ incRecords: IncRecord[] }>(
      `/api/classes/${encodeURIComponent(classId)}/inc/${encodeURIComponent(studentId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  bulkUpdatePeriodPermits: (
    classId: string,
    period: GradingPeriod,
    checked: boolean
  ) =>
    request<{ incRecords: IncRecord[] }>(
      `/api/classes/${encodeURIComponent(classId)}/permits/bulk`,
      {
        method: 'PUT',
        body: JSON.stringify({ period, checked }),
      }
    ),

  createChecklist: (
    classId: string,
    payload: {
      title: string;
      description?: string;
      period?: GradingPeriod | 'All';
      hasPoints: boolean;
      maxPoints?: number;
    }
  ) =>
    request<{ checklist: ClassChecklist }>(
      `/api/classes/${encodeURIComponent(classId)}/checklists`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  updateChecklist: (
    classId: string,
    checklistId: string,
    payload: {
      title: string;
      description?: string;
      period: GradingPeriod | 'All';
      hasPoints: boolean;
      maxPoints?: number;
    }
  ) =>
    request<{ checklist: ClassChecklist }>(
      `/api/classes/${encodeURIComponent(classId)}/checklists/${encodeURIComponent(checklistId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  deleteChecklist: (classId: string, checklistId: string) =>
    request<{ ok: boolean }>(
      `/api/classes/${encodeURIComponent(classId)}/checklists/${encodeURIComponent(checklistId)}`,
      {
        method: 'DELETE',
      }
    ),

  saveChecklistEntries: (
    classId: string,
    checklistId: string,
    entries: Array<{
      studentId: string;
      checked: boolean;
      points?: number;
      note?: string;
    }>,
    complianceNote?: string
  ) =>
    request<{ checklistEntries: ClassChecklistEntry[] }>(
      `/api/classes/${encodeURIComponent(classId)}/checklists/${encodeURIComponent(checklistId)}/entries`,
      {
        method: 'PUT',
        body: JSON.stringify({
          entries,
          ...(complianceNote ? { complianceNote } : {}),
        }),
      }
    ),

  createActivity: (
    classId: string,
    payload: {
      period: GradingPeriod;
      date: string;
      title: string;
      type: ActivityType;
      maxScore: number;
      scores?: Array<{ studentId: string; score: number }>;
      syncToGradebook?: boolean;
    }
  ) =>
    request<{ activity: Activity }>(
      `/api/classes/${encodeURIComponent(classId)}/activities`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  updateActivityScores: (
    classId: string,
    activityId: string,
    scores: Array<{ studentId: string; score: number }>,
    syncToGradebook = true
  ) =>
    request<{ ok: boolean }>(
      `/api/classes/${encodeURIComponent(classId)}/activities/${encodeURIComponent(activityId)}/scores`,
      {
        method: 'PUT',
        body: JSON.stringify({ scores, syncToGradebook }),
      }
    ),

  createAttendanceSession: (
    classId: string,
    payload: {
      period: GradingPeriod;
      date: string;
      topic: string;
      mode?: 'start' | 'record';
      records?: Array<{ studentId: string; status: AttendanceStatus }>;
    }
  ) =>
    request<{ session: AttendanceSession }>(
      `/api/classes/${encodeURIComponent(classId)}/attendance`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  scanAttendanceRfid: (
    classId: string,
    sessionId: string,
    payload: { code: string; status?: 'Present' | 'Late' }
  ) =>
    request<{
      record: AttendanceRecord;
      student: UserAccount;
      matchedBy: 'rfid' | 'identifier';
      alreadyRecorded: boolean;
      previousStatus: AttendanceStatus | null;
    }>(
      `/api/classes/${encodeURIComponent(classId)}/attendance/${encodeURIComponent(sessionId)}/scan`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  markStudentAttendance: (
    classId: string,
    sessionId: string,
    payload: { studentId: string; status: AttendanceStatus | null }
  ) =>
    request<{ record: AttendanceRecord | null }>(
      `/api/classes/${encodeURIComponent(classId)}/attendance/${encodeURIComponent(sessionId)}/mark`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),

  closeAttendanceSession: (classId: string, sessionId: string) =>
    request<{
      session: AttendanceSession;
      markedAbsentCount: number;
      markedAbsentStudentIds: string[];
    }>(
      `/api/classes/${encodeURIComponent(classId)}/attendance/${encodeURIComponent(sessionId)}/close`,
      {
        method: 'POST',
      }
    ),

  reopenAttendanceSession: (classId: string, sessionId: string) =>
    request<{ session: AttendanceSession }>(
      `/api/classes/${encodeURIComponent(classId)}/attendance/${encodeURIComponent(sessionId)}/reopen`,
      {
        method: 'POST',
      }
    ),

  updateAttendanceSession: (
    classId: string,
    sessionId: string,
    records: Array<{ studentId: string; status: AttendanceStatus }>
  ) =>
    request<{ ok: boolean }>(
      `/api/classes/${encodeURIComponent(classId)}/attendance/${encodeURIComponent(sessionId)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ records }),
      }
    ),

  getAnalytics: (options?: RequestOptions) =>
    request<WorkspaceAnalyticsPayload>('/api/analytics', {
      signal: options?.signal,
    }),

  getHistoryRecords: (options?: RequestOptions) =>
    request<HistoryRecordsPayload>('/api/history-records', {
      signal: options?.signal,
    }),

  getAuditLogs: (options?: RequestOptions) =>
    request<{ auditLogs: AuditLog[] }>('/api/audit-logs', {
      signal: options?.signal,
    }),

  getStudentLocation: (studentId: string, atIso?: string, options?: RequestOptions) => {
    const qs = atIso ? `?at=${encodeURIComponent(atIso)}` : '';
    return request<StudentLocationDetailResponse>(
      `/api/students/${encodeURIComponent(studentId)}/location${qs}`,
      {
        signal: options?.signal,
      }
    );
  },

  getStudentLocations: (atIso?: string, options?: RequestOptions) => {
    const qs = atIso ? `?at=${encodeURIComponent(atIso)}` : '';
    return request<{
      academicYear: string;
      semester: string;
      checkedAt: string;
      locations: StudentLocationRecord[];
    }>(`/api/student-locations${qs}`, {
      signal: options?.signal,
    });
  },

  getDatabaseStats: (options?: RequestOptions) =>
    request<{ recordCounts: DatabaseRecordCounts }>('/api/admin/database/stats', {
      signal: options?.signal,
    }),

  downloadDatabaseBackup: async (): Promise<{ fileName: string }> => {
    const headers = new Headers();
    if (memoryToken) {
      headers.set('Authorization', `Bearer ${memoryToken}`);
    }
    const res = await fetch('/api/admin/database/backup', {
      method: 'GET',
      headers,
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new ApiError(res.status, errBody?.error || `Backup download failed (${res.status})`);
    }
    const disposition = res.headers.get('Content-Disposition') ?? '';
    const match = disposition.match(/filename="([^"]+)"/i);
    const fallbackName = `academic-db-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const fileName = match?.[1] || fallbackName;
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
    return { fileName };
  },

  restoreDatabase: (payload: unknown) =>
    request<DatabaseRestoreResponse>('/api/admin/database/restore', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
