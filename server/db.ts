import fsPromises from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  AcademicDatabase,
  buildSampleArchivedHistoryData,
  createSeedDatabase,
  StoredUser,
} from './seed';
import { resolveDepartmentWeights } from '../src/lib/grading';
import { reconcileIncAndGradeIntegrity } from '../src/lib/checklist';
import { UserAccount, UserRole } from '../src/types/academic';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'academic_db.json');
export const PRE_RESTORE_DB_FILE = path.join(DATA_DIR, 'academic_db.pre-restore.json');

let cachedDb: AcademicDatabase | null = null;
let initPromise: Promise<AcademicDatabase> | null = null;
let writeQueue: Promise<void> = Promise.resolve();
let pendingPayload: string | null = null;
let writeScheduled = false;

// One-time normalization for existing local JSON records. This ensures text
// saved before the UI punctuation update also uses regular hyphens.
function normalizeStoredText(value: unknown): boolean {
  let changed = false;

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const item = value[index];
      if (typeof item === 'string' && item.includes('\u2014')) {
        value[index] = item.replace(/\u2014/g, '-');
        changed = true;
      } else if (item && typeof item === 'object') {
        changed = normalizeStoredText(item) || changed;
      }
    }
    return changed;
  }

  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const [key, item] of Object.entries(record)) {
      if (typeof item === 'string' && item.includes('\u2014')) {
        record[key] = item.replace(/\u2014/g, '-');
        changed = true;
      } else if (item && typeof item === 'object') {
        changed = normalizeStoredText(item) || changed;
      }
    }
  }

  return changed;
}

function ensureRoomOwnershipAndRequests(db: AcademicDatabase): boolean {
  let changed = false;
  if (!Array.isArray(db.roomRequests)) {
    db.roomRequests = [];
    changed = true;
  }

  const headByDept = new Map<string, string>();
  for (const user of db.users) {
    if (user.role === 'program_head' && user.departmentId && !headByDept.has(user.departmentId)) {
      headByDept.set(user.departmentId, user.id);
    }
  }

  const defaultDeptByRoomId: Record<string, string> = {
    'rm-5': 'dept-crim',
    'rm-302': 'dept-it',
    'rm-lab2': 'dept-it',
    'rm-104': 'dept-rt',
  };

  const firstClassDeptByRoom = new Map<string, string>();
  for (const cls of db.classes) {
    if (!firstClassDeptByRoom.has(cls.roomId)) {
      firstClassDeptByRoom.set(cls.roomId, cls.departmentId);
    }
  }

  for (const room of db.rooms) {
    if (room.departmentId === undefined || room.createdByUserId === undefined) {
      const inferredDept =
        room.departmentId ??
        defaultDeptByRoomId[room.id] ??
        firstClassDeptByRoom.get(room.id) ??
        null;
      const inferredOwner =
        room.createdByUserId ?? (inferredDept ? headByDept.get(inferredDept) ?? null : null);
      room.departmentId = inferredDept;
      room.createdByUserId = inferredOwner;
      changed = true;
    }
  }

  return changed;
}

function ensureDepartmentWeights(db: AcademicDatabase): boolean {
  let changed = false;
  for (const dept of db.departments) {
    const resolved = resolveDepartmentWeights(dept, db.settings);
    if (!dept.componentWeights) {
      dept.componentWeights = resolved.componentWeights;
      changed = true;
    }
    if (!dept.periodWeights) {
      dept.periodWeights = resolved.periodWeights;
      changed = true;
    }
    if (!dept.componentLabels) {
      dept.componentLabels = resolved.componentLabels;
      changed = true;
    } else if (dept.componentLabels.qa === 'Q/A & Prof') {
      dept.componentLabels = {
        ...dept.componentLabels,
        qa: resolved.componentLabels.qa,
      };
      changed = true;
    }
    if (!Array.isArray(dept.gradingRubric) || dept.gradingRubric.length === 0) {
      dept.gradingRubric = resolved.gradingRubric;
      changed = true;
    } else if (
      dept.gradingRubric.some(
        (item) =>
          item.name.trim() === 'Q/A & Prof' ||
          item.description?.trim() ===
            'Quizzes, assignments, activities, and professionalism'
      )
    ) {
      dept.gradingRubric = resolved.gradingRubric;
      changed = true;
    }
  }
  return changed;
}

function ensureStudentYearAndSubjectScope(db: AcademicDatabase): boolean {
  let changed = false;

  for (const subject of db.subjects) {
    if (subject.allowCrossCourse === undefined) {
      subject.allowCrossCourse = false;
      changed = true;
    }
    if (!Array.isArray(subject.allowedDepartmentIds)) {
      subject.allowedDepartmentIds = [];
      changed = true;
    }
  }

  const sectionById = new Map(db.sections.map((s) => [s.id, s]));
  const classById = new Map(db.classes.map((c) => [c.id, c]));
  const maxYearByStudent = new Map<string, number>();
  for (const enr of db.enrollments) {
    const cls = classById.get(enr.classId);
    const sec = cls ? sectionById.get(cls.sectionId) : undefined;
    if (sec?.yearLevel && sec.yearLevel >= 1 && sec.yearLevel <= 6) {
      const prev = maxYearByStudent.get(enr.studentId) ?? 1;
      if (sec.yearLevel > prev) {
        maxYearByStudent.set(enr.studentId, sec.yearLevel);
      }
    }
  }

  for (const user of db.users) {
    if (user.role === 'student') {
      if (user.yearLevel === undefined || user.yearLevel === null) {
        user.yearLevel = maxYearByStudent.get(user.id) ?? 1;
        changed = true;
      }
      if (user.rfid === undefined) {
        user.rfid = null;
        changed = true;
      }
    }
  }

  return changed;
}

function ensureChecklistsAndPermits(db: AcademicDatabase): boolean {
  let changed = false;
  if (!Array.isArray(db.checklists)) {
    db.checklists = [];
    changed = true;
  }
  if (!Array.isArray(db.checklistEntries)) {
    db.checklistEntries = [];
    changed = true;
  }
  if (!Array.isArray(db.incRecords)) {
    db.incRecords = [];
    changed = true;
  }

  const reconciled = reconcileIncAndGradeIntegrity({
    classes: db.classes,
    enrollments: db.enrollments,
    grades: db.grades,
    incRecords: db.incRecords,
    passingGrade: db.settings.passingGrade,
  });
  if (reconciled.changed) {
    db.enrollments = reconciled.enrollments;
    db.grades = reconciled.grades;
    db.incRecords = reconciled.incRecords;
    changed = true;
  }

  return changed;
}

function ensureArchivedSampleHistory(db: AcademicDatabase): boolean {
  const sample = buildSampleArchivedHistoryData();
  const existingClassIds = new Set(db.classes.map((c) => c.id));
  const missingClasses = sample.classes.filter((c) => !existingClassIds.has(c.id));
  if (missingClasses.length === 0) return false;

  const addedClassIds = new Set(missingClasses.map((c) => c.id));
  const existingUserIds = new Set(db.users.map((u) => u.id));
  const existingSubjectIds = new Set(db.subjects.map((s) => s.id));
  const existingSectionIds = new Set(db.sections.map((s) => s.id));
  const existingRoomIds = new Set(db.rooms.map((r) => r.id));

  const validMissingClasses = missingClasses.filter(
    (c) =>
      existingSubjectIds.has(c.subjectId) &&
      existingSectionIds.has(c.sectionId) &&
      existingRoomIds.has(c.roomId) &&
      existingUserIds.has(c.teacherId)
  );
  if (validMissingClasses.length === 0) return false;

  const validClassIds = new Set(validMissingClasses.map((c) => c.id));
  db.classes.push(...validMissingClasses);

  const addedEnrollments = sample.enrollments.filter(
    (e) =>
      addedClassIds.has(e.classId) &&
      validClassIds.has(e.classId) &&
      existingUserIds.has(e.studentId)
  );
  db.enrollments.push(...addedEnrollments);

  const enrolledKey = new Set(addedEnrollments.map((e) => `${e.classId}::${e.studentId}`));
  db.grades.push(...sample.grades.filter((g) => enrolledKey.has(`${g.classId}::${g.studentId}`)));
  db.incRecords.push(...sample.incRecords.filter((r) => enrolledKey.has(`${r.classId}::${r.studentId}`)));

  const addedActivities = sample.activities.filter((a) => validClassIds.has(a.classId));
  const addedActIds = new Set(addedActivities.map((a) => a.id));
  db.activities.push(...addedActivities);
  db.activityScores.push(
    ...sample.activityScores.filter((s) => addedActIds.has(s.activityId) && existingUserIds.has(s.studentId))
  );

  const addedSessions = sample.attendanceSessions.filter((s) => validClassIds.has(s.classId));
  const addedSesIds = new Set(addedSessions.map((s) => s.id));
  db.attendanceSessions.push(...addedSessions);
  db.attendanceRecords.push(
    ...sample.attendanceRecords.filter((r) => addedSesIds.has(r.sessionId) && existingUserIds.has(r.studentId))
  );

  return true;
}

async function performWrite(serialized: string): Promise<void> {
  await fsPromises.mkdir(DATA_DIR, { recursive: true });
  const tmpFile = `${DB_FILE}.${process.pid}.tmp`;
  await fsPromises.writeFile(tmpFile, serialized, 'utf8');
  await fsPromises.rename(tmpFile, DB_FILE);
}

async function drainWriteQueue(): Promise<void> {
  while (pendingPayload !== null) {
    const nextPayload = pendingPayload;
    pendingPayload = null;
    try {
      await performWrite(nextPayload);
    } catch (error) {
      console.error('Failed to persist academic database:', error);
    }
  }
}

export async function initDb(): Promise<AcademicDatabase> {
  if (cachedDb) return cachedDb;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    await fsPromises.mkdir(DATA_DIR, { recursive: true });
    try {
      const raw = await fsPromises.readFile(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as AcademicDatabase;
      const textChanged = normalizeStoredText(parsed);
      const migrated = ensureRoomOwnershipAndRequests(parsed);
      const weightsMigrated = ensureDepartmentWeights(parsed);
      const studentScopeMigrated = ensureStudentYearAndSubjectScope(parsed);
      const archivedSampleAdded = ensureArchivedSampleHistory(parsed);
      const checklistMigrated = ensureChecklistsAndPermits(parsed);
      const beforeAuditLen = parsed.auditLogs.length;
      parsed.auditLogs = parsed.auditLogs.filter(
        (log) =>
          log.entityType !== 'AttendanceSession' &&
          !log.action.toUpperCase().includes('ATTENDANCE')
      );
      const auditCleaned = parsed.auditLogs.length !== beforeAuditLen;
      cachedDb = parsed;
      if (
        textChanged ||
        migrated ||
        weightsMigrated ||
        studentScopeMigrated ||
        archivedSampleAdded ||
        checklistMigrated ||
        auditCleaned
      ) {
        saveDb(cachedDb);
        await flushDb();
      }
      return cachedDb;
    } catch {
      // Fallback to fresh async seed if DB file does not exist or is unreadable
    }

    const seeded = await createSeedDatabase();
    ensureDepartmentWeights(seeded);
    ensureStudentYearAndSubjectScope(seeded);
    ensureChecklistsAndPermits(seeded);
    cachedDb = seeded;
    saveDb(cachedDb);
    await flushDb();
    return cachedDb;
  })();

  try {
    return await initPromise;
  } finally {
    initPromise = null;
  }
}

export function getDb(): AcademicDatabase {
  if (!cachedDb) {
    throw new Error('Database has not been initialized. Await initDb() on startup.');
  }
  return cachedDb;
}

export function saveDb(db: AcademicDatabase): void {
  cachedDb = db;
  pendingPayload = JSON.stringify(db, null, 2);
  if (!writeScheduled) {
    writeScheduled = true;
    writeQueue = writeQueue
      .catch(() => undefined)
      .then(() => {
        writeScheduled = false;
        return drainWriteQueue();
      });
  }
}

export async function flushDb(): Promise<void> {
  await writeQueue;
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

export function getDatabaseRecordCounts(db: AcademicDatabase): DatabaseRecordCounts {
  return {
    users: db.users.length,
    departments: db.departments.length,
    subjects: db.subjects.length,
    sections: db.sections.length,
    rooms: db.rooms.length,
    classes: db.classes.length,
    enrollments: db.enrollments.length,
    grades: db.grades.length,
    incRecords: db.incRecords.length,
    checklists: db.checklists.length,
    activities: db.activities.length,
    attendanceSessions: db.attendanceSessions.length,
    attendanceRecords: db.attendanceRecords.length,
    auditLogs: db.auditLogs.length,
  };
}

export async function createPreRestoreSnapshot(db: AcademicDatabase): Promise<void> {
  await fsPromises.mkdir(DATA_DIR, { recursive: true });
  const serialized = JSON.stringify(db, null, 2);
  const tmpFile = `${PRE_RESTORE_DB_FILE}.${process.pid}.tmp`;
  await fsPromises.writeFile(tmpFile, serialized, 'utf8');
  await fsPromises.rename(tmpFile, PRE_RESTORE_DB_FILE);
}

export function normalizeRestoredDatabase(db: AcademicDatabase): void {
  ensureRoomOwnershipAndRequests(db);
  ensureDepartmentWeights(db);
  ensureStudentYearAndSubjectScope(db);
  ensureChecklistsAndPermits(db);
}

export function toPublicUser(user: StoredUser): UserAccount {
  const { passwordHash: _ignored, ...rest } = user;
  return rest;
}

export function appendAuditLog(
  db: AcademicDatabase,
  actor: { id: string; fullName: string; role: UserRole; departmentId?: string | null },
  action: string,
  entityType: string,
  entityId: string,
  details: string
): void {
  // Resolve the academic term and department from a class whenever the event
  // belongs to one. This keeps edits to an older class attached to its original term.
  const activityClassId = db.activities.find((item) => item.id === entityId)?.classId;
  const relatedUser = entityType === 'UserAccount'
    ? db.users.find((item) => item.id === entityId)
    : undefined;
  const relatedSubject = entityType === 'Subject'
    ? db.subjects.find((item) => item.id === entityId)
    : undefined;
  const relatedSection = entityType === 'Section'
    ? db.sections.find((item) => item.id === entityId)
    : undefined;
  const classAssignment =
    db.classes.find((item) => item.id === entityId) ??
    db.classes.find((item) => item.id === activityClassId);

  const departmentId =
    classAssignment?.departmentId ??
    (entityType === 'Department' ? entityId : undefined) ??
    relatedUser?.departmentId ??
    relatedSubject?.departmentId ??
    relatedSection?.departmentId ??
    actor.departmentId ??
    null;

  db.auditLogs.unshift({
    id: `aud-${crypto.randomUUID()}`,
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: actor.role,
    action,
    entityType,
    entityId,
    details,
    createdAt: new Date().toISOString(),
    academicYear: classAssignment?.academicYear ?? db.settings.academicYear,
    semester: classAssignment?.semester ?? db.settings.semester,
    departmentId,
  });
}
