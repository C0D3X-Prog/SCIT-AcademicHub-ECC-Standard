import { z } from 'zod';
import { AcademicDatabase } from './seed';

export const BACKUP_FORMAT_VERSION = '1.0' as const;

const finiteNumber = z.number().finite();
const nonNegativeNumber = z.number().finite().min(0);
const nonNegativeInt = z.number().int().min(0);

const GradingPeriodSchema = z.enum(['Prelim', 'Premid', 'Midterm', 'Prefinal', 'Final']);
const RoleSchema = z.enum(['super_admin', 'program_head', 'teacher', 'student']);
const ActivityTypeSchema = z.enum([
  'Quiz',
  'Assignment',
  'Professionalism',
  'Participation',
  'Examination',
]);
const AttendanceStatusSchema = z.enum(['Present', 'Absent', 'Late', 'Excused']);
const IncStatusSchema = z.enum(['INCOMPLETE', 'PASSED', 'FAILED', 'DROPPED']);

const ComponentWeightsSchema = z.object({
  qa: nonNegativeNumber.max(100),
  attendance: nonNegativeNumber.max(100),
  exam: nonNegativeNumber.max(100),
});

const PeriodWeightsSchema = z.object({
  Prelim: nonNegativeNumber.max(100),
  Premid: nonNegativeNumber.max(100),
  Midterm: nonNegativeNumber.max(100),
  Prefinal: nonNegativeNumber.max(100),
  Final: nonNegativeNumber.max(100),
});

const PeriodMaxConfigSchema = z.object({
  qaMax: nonNegativeNumber,
  profMax: nonNegativeNumber,
  attMax: nonNegativeNumber,
  attitudeMax: nonNegativeNumber,
  examMax: nonNegativeNumber,
});

const PeriodPermitsSchema = z.object({
  Prelim: z.boolean(),
  Premid: z.boolean(),
  Midterm: z.boolean(),
  Prefinal: z.boolean(),
  Final: z.boolean(),
});

const SystemSettingsSchema = z.object({
  institutionName: z.string().trim().min(1).max(200),
  academicYear: z.string().trim().min(1).max(40),
  semester: z.string().trim().min(1).max(60),
  passingGrade: finiteNumber.min(50).max(95),
  defaultComponentWeights: ComponentWeightsSchema,
  defaultPeriodWeights: PeriodWeightsSchema,
});

const DepartmentSchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  componentWeights: ComponentWeightsSchema.optional(),
  periodWeights: PeriodWeightsSchema.optional(),
  componentLabels: z
    .object({
      qa: z.string().min(1),
      attendance: z.string().min(1),
      exam: z.string().min(1),
    })
    .optional(),
  gradingRubric: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        category: z.enum(['qa', 'attendance', 'exam']),
        weight: nonNegativeNumber.max(100),
        description: z.string().optional(),
      })
    )
    .optional(),
});

const StoredUserSchema = z.object({
  id: z.string().min(1),
  email: z.string().email(),
  fullName: z.string().min(1),
  role: RoleSchema,
  departmentId: z.string().nullable(),
  yearLevel: z.number().int().min(1).max(6).nullable().optional(),
  identifier: z.string().min(1),
  rfid: z.string().nullable().optional(),
  active: z.boolean(),
  createdAt: z.string().min(1),
  displayPreferences: z
    .object({
      theme: z.enum(['light', 'dark']),
      fontScale: z.enum(['normal', 'large', 'larger']),
    })
    .optional(),
  passwordHash: z.string().min(3),
});

const SubjectSchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  title: z.string().min(1),
  units: nonNegativeNumber,
  departmentId: z.string().min(1),
  allowCrossCourse: z.boolean().optional(),
  allowedDepartmentIds: z.array(z.string()).optional(),
});

const SectionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  yearLevel: z.number().int().min(1).max(6),
  departmentId: z.string().min(1),
});

const RoomSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  capacity: nonNegativeInt,
  building: z.string().min(1),
  departmentId: z.string().nullable().optional(),
  createdByUserId: z.string().nullable().optional(),
});

const RoomScheduleRequestSchema = z.object({
  id: z.string().min(1),
  requestingDepartmentId: z.string().min(1),
  requestedByUserId: z.string().min(1),
  targetDepartmentId: z.string(),
  targetOwnerUserId: z.string().nullable(),
  roomId: z.string().min(1),
  subjectId: z.string().min(1),
  sectionId: z.string().min(1),
  teacherId: z.string().min(1),
  scheduleSlot: z.string().min(1),
  color: z.string().optional(),
  targetClassId: z.string().nullable().optional(),
  status: z.enum(['pending', 'approved', 'rejected']),
  rejectionReason: z.string().optional(),
  createdAt: z.string().min(1),
  reviewedAt: z.string().optional(),
  reviewedByUserId: z.string().optional(),
});

const ClassAssignmentSchema = z.object({
  id: z.string().min(1),
  departmentId: z.string().min(1),
  subjectId: z.string().min(1),
  sectionId: z.string().min(1),
  roomId: z.string().min(1),
  scheduleSlot: z.string().min(1),
  teacherId: z.string().min(1),
  color: z.string().optional(),
  academicYear: z.string().min(1),
  semester: z.string().min(1),
  componentWeights: ComponentWeightsSchema,
  periodWeights: PeriodWeightsSchema,
  periodMaxScores: z.object({
    Prelim: PeriodMaxConfigSchema,
    Premid: PeriodMaxConfigSchema,
    Midterm: PeriodMaxConfigSchema,
    Prefinal: PeriodMaxConfigSchema,
    Final: PeriodMaxConfigSchema,
  }),
  releases: PeriodPermitsSchema,
});

const ClassEnrollmentSchema = z.object({
  id: z.string().min(1),
  classId: z.string().min(1),
  studentId: z.string().min(1),
  masterlistNo: nonNegativeInt,
  enrolledAt: z.string().min(1),
  status: z.enum(['active', 'dropped']).optional(),
  droppedAt: z.string().optional(),
  dropReason: z.string().optional(),
  droppedByUserId: z.string().optional(),
});

const StudentPeriodGradeSchema = z.object({
  id: z.string().min(1),
  classId: z.string().min(1),
  studentId: z.string().min(1),
  period: GradingPeriodSchema,
  qaScore: nonNegativeNumber,
  profScore: nonNegativeNumber,
  attScore: nonNegativeNumber,
  attitudeScore: nonNegativeNumber,
  examScore: nonNegativeNumber,
  adjustment: finiteNumber,
  updatedAt: z.string().min(1),
});

const IncRecordSchema = z.object({
  classId: z.string().min(1),
  studentId: z.string().min(1),
  permit: z.boolean(),
  permits: PeriodPermitsSchema.optional(),
  incStatus: IncStatusSchema,
  completionStatus: z.boolean(),
  dateComplied: z.string(),
  finalAdjustment: finiteNumber,
});

const ClassChecklistSchema = z.object({
  id: z.string().min(1),
  classId: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  period: z.union([GradingPeriodSchema, z.literal('All')]),
  hasPoints: z.boolean(),
  maxPoints: nonNegativeNumber,
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

const ClassChecklistEntrySchema = z.object({
  checklistId: z.string().min(1),
  studentId: z.string().min(1),
  checked: z.boolean(),
  points: nonNegativeNumber,
  note: z.string(),
  updatedAt: z.string().min(1),
});

const ActivitySchema = z.object({
  id: z.string().min(1),
  classId: z.string().min(1),
  period: GradingPeriodSchema,
  date: z.string().min(1),
  title: z.string().min(1),
  type: ActivityTypeSchema,
  maxScore: nonNegativeNumber,
  createdAt: z.string().min(1),
});

const ActivityScoreSchema = z.object({
  activityId: z.string().min(1),
  studentId: z.string().min(1),
  score: nonNegativeNumber,
});

const AttendanceSessionSchema = z.object({
  id: z.string().min(1),
  classId: z.string().min(1),
  period: GradingPeriodSchema,
  date: z.string().min(1),
  topic: z.string().min(1),
  status: z.enum(['open', 'closed']).optional(),
  startedAt: z.string().optional(),
  closedAt: z.string().nullable().optional(),
  createdAt: z.string().min(1),
});

const AttendanceRecordSchema = z.object({
  sessionId: z.string().min(1),
  studentId: z.string().min(1),
  status: AttendanceStatusSchema,
  recordedVia: z.enum(['rfid', 'manual', 'auto_absent']).optional(),
  recordedAt: z.string().optional(),
});

const AuditLogSchema = z.object({
  id: z.string().min(1),
  actorId: z.string().min(1),
  actorName: z.string().min(1),
  actorRole: RoleSchema,
  action: z.string().min(1),
  entityType: z.string().min(1),
  entityId: z.string().min(1),
  details: z.string(),
  createdAt: z.string().min(1),
  academicYear: z.string().optional(),
  semester: z.string().optional(),
  departmentId: z.string().nullable().optional(),
});

export const AcademicDatabaseDataSchema = z.object({
  settings: SystemSettingsSchema,
  departments: z.array(DepartmentSchema),
  users: z.array(StoredUserSchema),
  subjects: z.array(SubjectSchema),
  sections: z.array(SectionSchema),
  rooms: z.array(RoomSchema),
  roomRequests: z.array(RoomScheduleRequestSchema),
  classes: z.array(ClassAssignmentSchema),
  enrollments: z.array(ClassEnrollmentSchema),
  grades: z.array(StudentPeriodGradeSchema),
  incRecords: z.array(IncRecordSchema),
  checklists: z.array(ClassChecklistSchema),
  checklistEntries: z.array(ClassChecklistEntrySchema),
  activities: z.array(ActivitySchema),
  activityScores: z.array(ActivityScoreSchema),
  attendanceSessions: z.array(AttendanceSessionSchema),
  attendanceRecords: z.array(AttendanceRecordSchema),
  auditLogs: z.array(AuditLogSchema),
});

export const DatabaseBackupMetaSchema = z.object({
  version: z.literal(BACKUP_FORMAT_VERSION),
  exportedAt: z.string().min(1),
  exportedBy: z
    .object({
      id: z.string().min(1),
      email: z.string().email(),
      fullName: z.string().min(1),
    })
    .optional(),
  recordCounts: z.record(z.string(), nonNegativeInt).optional(),
});

export const DatabaseBackupSchema = z.object({
  meta: DatabaseBackupMetaSchema,
  data: AcademicDatabaseDataSchema,
});

export type DatabaseBackupPayload = z.infer<typeof DatabaseBackupSchema>;

export function validateDatabaseBackupPayload(
  rawPayload: unknown
):
  | { ok: true; value: { meta: DatabaseBackupPayload['meta']; data: AcademicDatabase } }
  | { ok: false; error: string } {
  const parsed = DatabaseBackupSchema.safeParse(rawPayload);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const pathLabel = firstIssue?.path?.length ? firstIssue.path.join('.') : 'payload';
    const message = firstIssue?.message ?? 'Invalid backup schema.';
    return {
      ok: false,
      error: `Invalid database backup format at "${pathLabel}": ${message}`,
    };
  }
  return {
    ok: true,
    value: {
      meta: parsed.data.meta,
      data: parsed.data.data as AcademicDatabase,
    },
  };
}
