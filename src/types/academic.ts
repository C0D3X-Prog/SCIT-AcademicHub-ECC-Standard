export type UserRole = 'super_admin' | 'program_head' | 'teacher' | 'student';

export type GradingPeriod = 'Prelim' | 'Premid' | 'Midterm' | 'Prefinal' | 'Final';

export const GRADING_PERIODS: GradingPeriod[] = [
  'Prelim',
  'Premid',
  'Midterm',
  'Prefinal',
  'Final',
];

export type GradeRemarks = 'Passed' | 'Failed';

export type IncStatus = 'INCOMPLETE' | 'PASSED' | 'FAILED' | 'DROPPED';

export type AttendanceStatus = 'Present' | 'Absent' | 'Late' | 'Excused';

export type ActivityType = 'Quiz' | 'Assignment' | 'Professionalism' | 'Participation' | 'Examination';

export interface ComponentWeights {
  qa: number; // default 30
  attendance: number; // default 20
  exam: number; // default 50
}

export interface ComponentLabels {
  qa: string;
  attendance: string;
  exam: string;
}

export type GradingRubricCategory = 'qa' | 'attendance' | 'exam';

export interface GradingRubricItem {
  id: string;
  name: string;
  category: GradingRubricCategory;
  weight: number;
  description?: string;
}

export type PeriodWeights = Record<GradingPeriod, number>;

export interface SystemSettings {
  institutionName: string;
  academicYear: string;
  semester: string;
  passingGrade: number;
  defaultComponentWeights: ComponentWeights;
  defaultPeriodWeights: PeriodWeights;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  description?: string;
  componentWeights?: ComponentWeights;
  periodWeights?: PeriodWeights;
  componentLabels?: ComponentLabels;
  gradingRubric?: GradingRubricItem[];
}

export type ThemePreference = 'light' | 'dark';
export type FontScale = 'normal' | 'large' | 'larger';

export interface DisplayPreferences {
  theme: ThemePreference;
  fontScale: FontScale;
}

export interface UserAccount {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  departmentId: string | null;
  yearLevel?: number | null; // Student year level (e.g., 1-4)
  identifier: string; // Employee/Teacher ID, Admin ID, or Student ID
  rfid?: string | null; // Optional RFID card/tag UID for student attendance
  active: boolean;
  createdAt: string;
  displayPreferences?: DisplayPreferences;
}

export interface Subject {
  id: string;
  code: string;
  title: string;
  units: number;
  departmentId: string;
  allowCrossCourse?: boolean;
  allowedDepartmentIds?: string[];
}

export interface Section {
  id: string;
  name: string; // e.g., "BSCRIM 1B", "BSIT 4A"
  yearLevel: number;
  departmentId: string;
}

export interface Room {
  id: string;
  name: string; // e.g., "Room 5", "Lab 2"
  capacity: number;
  building: string;
  departmentId?: string | null;
  createdByUserId?: string | null;
}

export type RoomRequestStatus = 'pending' | 'approved' | 'rejected';

export interface RoomScheduleRequest {
  id: string;
  requestingDepartmentId: string;
  requestedByUserId: string;
  targetDepartmentId: string;
  targetOwnerUserId: string | null;
  roomId: string;
  subjectId: string;
  sectionId: string;
  teacherId: string;
  scheduleSlot: string;
  color?: string;
  targetClassId?: string | null;
  status: RoomRequestStatus;
  rejectionReason?: string;
  createdAt: string;
  reviewedAt?: string;
  reviewedByUserId?: string;
}

export interface ClassAssignment {
  id: string;
  departmentId: string;
  subjectId: string;
  sectionId: string;
  roomId: string;
  scheduleSlot: string; // e.g., "Monday 8:00 AM - 11:00 AM"
  teacherId: string;
  color?: string;
  academicYear: string;
  semester: string;
  componentWeights: ComponentWeights;
  periodWeights: PeriodWeights;
  periodMaxScores: Record<GradingPeriod, PeriodMaxConfig>;
  releases: Record<GradingPeriod, boolean>;
}

export interface PeriodMaxConfig {
  qaMax: number;
  profMax: number;
  attMax: number;
  attitudeMax: number;
  examMax: number;
}

export type EnrollmentStatus = 'active' | 'dropped';

export interface ClassEnrollment {
  id: string;
  classId: string;
  studentId: string;
  masterlistNo: number;
  enrolledAt: string;
  status?: EnrollmentStatus;
  droppedAt?: string;
  dropReason?: string;
  droppedByUserId?: string;
}

export interface PeriodGradeInput {
  qaScore: number;
  profScore: number;
  attScore: number;
  attitudeScore: number;
  examScore: number;
  adjustment: number;
}

export interface StudentPeriodGrade extends PeriodGradeInput {
  id: string;
  classId: string;
  studentId: string;
  period: GradingPeriod;
  updatedAt: string;
}

export type PeriodPermits = Record<GradingPeriod, boolean>;

export interface IncRecord {
  classId: string;
  studentId: string;
  permit: boolean;
  permits?: PeriodPermits;
  incStatus: IncStatus;
  completionStatus: boolean;
  dateComplied: string;
  finalAdjustment: number;
}

export interface ClassChecklist {
  id: string;
  classId: string;
  title: string;
  description: string;
  period: GradingPeriod | 'All';
  hasPoints: boolean;
  maxPoints: number;
  createdAt: string;
  updatedAt: string;
}

export interface ClassChecklistEntry {
  checklistId: string;
  studentId: string;
  checked: boolean;
  points: number;
  note: string;
  updatedAt: string;
}

export interface Activity {
  id: string;
  classId: string;
  period: GradingPeriod;
  date: string; // YYYY-MM-DD
  title: string;
  type: ActivityType;
  maxScore: number;
  createdAt: string;
}

export interface ActivityScore {
  activityId: string;
  studentId: string;
  score: number;
}

export type AttendanceSessionStatus = 'open' | 'closed';

export interface AttendanceSession {
  id: string;
  classId: string;
  period: GradingPeriod;
  date: string; // YYYY-MM-DD
  topic: string;
  status?: AttendanceSessionStatus;
  startedAt?: string;
  closedAt?: string | null;
  createdAt: string;
}

export interface AttendanceRecord {
  sessionId: string;
  studentId: string;
  status: AttendanceStatus;
  recordedVia?: 'rfid' | 'manual' | 'auto_absent';
  recordedAt?: string;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  createdAt: string;
  /** Academic term associated with the event. Older entries may not have these fields. */
  academicYear?: string;
  semester?: string;
  /** Department scope used to enforce Program Head audit visibility. */
  departmentId?: string | null;
}

export interface ComputedPeriodGrade {
  qaRaw: number;
  qaMax: number;
  qaEquivalent: number;
  qaWeighted: number;
  attRaw: number;
  attMax: number;
  attEquivalent: number;
  attWeighted: number;
  examRaw: number;
  examMax: number;
  examEquivalent: number;
  examWeighted: number;
  withDecimal: number;
  roundOff: number;
  adjustment: number;
  exactFinal: number;
  grade: number;
  remarks: GradeRemarks;
}

export interface ComputedSemestralGrade {
  semestralWithDecimal: number;
  roundOff: number;
  finalAdjustment: number;
  finalExact: number;
  finalGrade: number;
  remarks: GradeRemarks;
  incStatus: IncStatus;
}
