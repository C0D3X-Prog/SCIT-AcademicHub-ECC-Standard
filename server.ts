import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  appendAuditLog,
  createPreRestoreSnapshot,
  flushDb,
  getDatabaseRecordCounts,
  getDb,
  initDb,
  normalizeRestoredDatabase,
  saveDb,
  toPublicUser,
} from './server/db';
import { BACKUP_FORMAT_VERSION, validateDatabaseBackupPayload } from './server/backupSchema';
import { hashPassword, StoredUser, verifyPassword } from './server/seed';
import {
  ActivityType,
  AttendanceSession,
  AttendanceStatus,
  ClassAssignment,
  GRADING_PERIODS,
  GradingPeriod,
  IncStatus,
  PeriodPermits,
  RoomScheduleRequest,
  UserAccount,
  UserRole,
} from './src/types/academic';
import {
  buildRubricFromComponentPolicy,
  computeAttendanceSummaryForStudent,
  DEFAULT_COMPONENT_WEIGHTS,
  DEFAULT_PERIOD_MAX,
  DEFAULT_PERIOD_WEIGHTS,
  deriveComponentPolicyFromRubric,
  resolveDepartmentWeights,
  round2,
  validateWeightsSum,
  weightsMatch,
} from './src/lib/grading';
import { isRoomOwnedByActor, isScheduleSubsetOf, requiresRoomApproval, schedulesOverlap } from './src/lib/schedule';
import { describeClassCourseScope, isStudentEligibleForClass } from './src/lib/roster';
import { buildWorkspaceAnalytics } from './src/lib/analytics';
import { normalizeRfid } from './src/lib/excel';
import {
  areAllPeriodPermitsChecked,
  clampChecklistPoints,
  computeClassStudentSemestralRemarks,
  computeLegacyPermitFlag,
  DEFAULT_INC_STATUS,
  isEnrollmentDropped,
  resolveAutoStatusFromPermits,
  resolveIncPermits,
} from './src/lib/checklist';
import {
  buildCloseSessionAbsentRecords,
  resolveRfidOrStudentMatch,
} from './src/lib/attendance';
import {
  buildHistoricalClassSummary,
  buildHistoricalComplianceAuditDetails,
  countCheckedPermits,
  isInActiveTerm,
  sortHistoricalTerms,
} from './src/lib/history';
import { buildStudentLocationRecord } from './src/lib/studentLookup';

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

interface TokenPayload {
  sub: string;
  role: UserRole;
  exp: number;
}

function signToken(user: StoredUser): string {
  const payload: TokenPayload = {
    sub: user.id,
    role: user.role,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!payload.sub || !payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

interface AuthedRequest extends Request {
  authUser?: UserAccount;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid.' });
    return;
  }
  const db = getDb();
  const user = db.users.find((u) => u.id === payload.sub);
  if (!user || !user.active) {
    res.status(401).json({ error: 'Account is inactive or not found.' });
    return;
  }
  req.authUser = toPublicUser(user);
  next();
}

function requireRole(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser || !roles.includes(req.authUser.role)) {
      res.status(403).json({ error: 'You do not have permission to perform this action.' });
      return;
    }
    next();
  };
}

function ensureClassManageAccess(
  user: UserAccount,
  teacherId: string,
  departmentId: string
): boolean {
  if (user.role === 'super_admin') return true;
  if (user.role === 'program_head') return user.departmentId === departmentId;
  if (user.role === 'teacher') return teacherId === user.id;
  return false;
}

function formatClassAuditLabel(
  db: ReturnType<typeof getDb>,
  cls: ClassAssignment
): string {
  const subject = db.subjects.find((s) => s.id === cls.subjectId);
  const section = db.sections.find((s) => s.id === cls.sectionId);
  return `${subject?.code ?? cls.subjectId} - ${section?.name ?? cls.sectionId} (${cls.academicYear} ${cls.semester})`;
}

const PeriodSchema = z.enum(['Prelim', 'Premid', 'Midterm', 'Prefinal', 'Final']);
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

function groupBy<T, K>(items: readonly T[], getKey: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const item of items) {
    const key = getKey(item);
    const bucket = map.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      map.set(key, [item]);
    }
  }
  return map;
}

function asyncHandler(
  handler: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void
) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function isDemoLoginEnabled(): boolean {
  return process.env.ENABLE_DEMO_LOGIN === 'true';
}

function createLoginRateLimiter(options: { windowMs: number; maxAttempts: number }) {
  const { windowMs, maxAttempts } = options;
  const buckets = new Map<string, { count: number; resetAt: number }>();

  const pruneExpired = (now: number) => {
    for (const [key, entry] of buckets.entries()) {
      if (entry.resetAt <= now) {
        buckets.delete(key);
      }
    }
  };

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    if (buckets.size > 500) {
      pruneExpired(now);
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const existing = buckets.get(clientIp);
    const entry =
      existing && existing.resetAt > now
        ? existing
        : { count: 0, resetAt: now + windowMs };

    entry.count += 1;
    buckets.set(clientIp, entry);

    const remaining = Math.max(0, maxAttempts - entry.count);
    res.setHeader('X-RateLimit-Limit', String(maxAttempts));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > maxAttempts) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Too many login attempts. Please wait a few minutes and try again.',
      });
      return;
    }

    next();
  };
}

function syncAutoPermitStatusesForClass(
  db: ReturnType<typeof getDb>,
  cls: ClassAssignment,
  targetStudentIds?: Iterable<string>
): void {
  const gradesByStudent = new Map<string, typeof db.grades>();
  for (const g of db.grades) {
    if (g.classId !== cls.id) continue;
    const list = gradesByStudent.get(g.studentId);
    if (list) list.push(g);
    else gradesByStudent.set(g.studentId, [g]);
  }
  const classChecklists = db.checklists.filter((ch) => ch.classId === cls.id);
  const classChecklistIds = new Set(classChecklists.map((ch) => ch.id));
  const classChecklistEntries =
    classChecklistIds.size > 0
      ? db.checklistEntries.filter((ce) => classChecklistIds.has(ce.checklistId))
      : [];
  const passingGrade = db.settings.passingGrade;
  const targetSet = targetStudentIds ? new Set(targetStudentIds) : null;

  for (const rec of db.incRecords) {
    if (rec.classId !== cls.id) continue;
    if (targetSet && !targetSet.has(rec.studentId)) continue;
    if (rec.incStatus === 'DROPPED') continue;
    const permits = resolveIncPermits(rec);
    const semestralRemarks = computeClassStudentSemestralRemarks({
      classAssignment: cls,
      studentId: rec.studentId,
      grades: gradesByStudent.get(rec.studentId) ?? [],
      checklists: classChecklists,
      checklistEntries: classChecklistEntries,
      finalAdjustment: rec.finalAdjustment,
      passingGrade,
    });
    rec.incStatus = resolveAutoStatusFromPermits({
      permits,
      semestralRemarks,
      currentStatus: rec.incStatus,
    });
  }
}

export async function createAppServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '12mb' }));

  // Ensure DB initialized asynchronously (async scrypt seeding + non-blocking persistence)
  await initDb();

  const loginRateLimiter = createLoginRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxAttempts: 15,
  });

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Public directory of seeded demo accounts gated behind ENABLE_DEMO_LOGIN=true
  app.get('/api/auth/demo-accounts', (_req, res) => {
    if (!isDemoLoginEnabled()) {
      res.json({ enabled: false, accounts: [] });
      return;
    }

    const db = getDb();
    const deptById = new Map(db.departments.map((d) => [d.id, d]));
    const demoIds = new Set([
      'usr-super-1',
      'usr-head-it',
      'usr-head-crim',
      'usr-head-rt',
      'usr-tch-1',
      'usr-tch-2',
      'usr-stu-01',
      'usr-stu-12',
    ]);
    const items = db.users
      .filter((u) => demoIds.has(u.id) && u.active)
      .map((u) => ({
        id: u.id,
        email: u.email,
        fullName: u.fullName,
        role: u.role,
        identifier: u.identifier,
        departmentCode: u.departmentId ? deptById.get(u.departmentId)?.code ?? '' : 'Institution',
      }));
    res.json({ enabled: true, accounts: items });
  });

  app.post(
    '/api/auth/login',
    loginRateLimiter,
    asyncHandler(async (req, res) => {
      const parsed = z
        .object({
          email: z.string().email(),
          password: z.string().min(1),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid email and password are required.' });
        return;
      }

      const db = getDb();
      const emailLower = parsed.data.email.trim().toLowerCase();
      const user = db.users.find((u) => u.email.toLowerCase() === emailLower);
      if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      if (!user.active) {
        res.status(403).json({ error: 'This account has been deactivated. Contact your administrator.' });
        return;
      }

      const token = signToken(user);
      res.json({
        token,
        user: toPublicUser(user),
        settings: db.settings,
        departments: db.departments,
      });
    })
  );

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    res.json({
      user: req.authUser,
      settings: db.settings,
      departments: db.departments,
    });
  });

  // Personal preferences are stored on the authenticated account.
  app.put('/api/account/display-preferences', requireAuth, (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        theme: z.enum(['light', 'dark']),
        fontScale: z.enum(['normal', 'large', 'larger']),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid display preferences.' });
      return;
    }

    const db = getDb();
    const account = db.users.find((u) => u.id === req.authUser!.id);

    if (!account) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    account.displayPreferences = parsed.data;
    saveDb(db);

    res.json({ displayPreferences: account.displayPreferences });
  });

  // System Settings
  app.get('/api/settings', requireAuth, (_req, res) => {
    const db = getDb();
    res.json({ settings: db.settings });
  });

  app.put('/api/settings', requireAuth, requireRole('super_admin'), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        institutionName: z.string().trim().min(2).max(160),
        academicYear: z.string().trim().min(4).max(32),
        semester: z.string().trim().min(2).max(40),
        passingGrade: z.number().min(50).max(95),
        defaultComponentWeights: z
          .object({
            qa: z.number().min(0).max(100),
            attendance: z.number().min(0).max(100),
            exam: z.number().min(0).max(100),
          })
          .optional(),
        defaultPeriodWeights: z.object({
          Prelim: z.number().min(0).max(100),
          Premid: z.number().min(0).max(100),
          Midterm: z.number().min(0).max(100),
          Prefinal: z.number().min(0).max(100),
          Final: z.number().min(0).max(100),
        }),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid settings payload.' });
      return;
    }
    const db = getDb();
    const cw = parsed.data.defaultComponentWeights ?? db.settings.defaultComponentWeights;
    const pw = parsed.data.defaultPeriodWeights;
    if (!validateWeightsSum([cw.qa, cw.attendance, cw.exam])) {
      res.status(400).json({ error: 'Default component weights must sum to 100%.' });
      return;
    }
    if (!validateWeightsSum(GRADING_PERIODS.map((p) => pw[p]))) {
      res.status(400).json({ error: 'Default period weights must sum to 100%.' });
      return;
    }

    db.settings = {
      institutionName: parsed.data.institutionName,
      academicYear: parsed.data.academicYear,
      semester: parsed.data.semester,
      passingGrade: parsed.data.passingGrade,
      defaultComponentWeights: cw,
      defaultPeriodWeights: pw,
    };
    appendAuditLog(
      db,
      req.authUser!,
      'UPDATE_SETTINGS',
      'SystemSettings',
      'global',
      `Updated institutional settings (${parsed.data.academicYear}, ${parsed.data.semester}, Passing ${parsed.data.passingGrade})`
    );
    saveDb(db);
    res.json({ settings: db.settings });
  });

  // Database Backup & Restore (Super Admin only)
  app.get(
    '/api/admin/database/stats',
    requireAuth,
    requireRole('super_admin'),
    (_req, res) => {
      const db = getDb();
      res.json({ recordCounts: getDatabaseRecordCounts(db) });
    }
  );

  app.get(
    '/api/admin/database/backup',
    requireAuth,
    requireRole('super_admin'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const actor = req.authUser!;
      const exportedAt = new Date().toISOString();
      const dateSlug = exportedAt.slice(0, 10);
      const recordCounts = getDatabaseRecordCounts(db);

      const snapshot = {
        meta: {
          version: BACKUP_FORMAT_VERSION,
          exportedAt,
          exportedBy: {
            id: actor.id,
            email: actor.email,
            fullName: actor.fullName,
          },
          recordCounts,
        },
        data: structuredClone(db),
      };

      appendAuditLog(
        db,
        actor,
        'EXPORT_DATABASE_BACKUP',
        'AcademicDatabase',
        'global',
        `Exported database backup (${recordCounts.users} users, ${recordCounts.classes} classes, ${recordCounts.enrollments} enrollments, ${recordCounts.grades} grades, ${recordCounts.attendanceRecords} attendance records)`
      );
      saveDb(db);

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="academic-db-backup-${dateSlug}.json"`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.send(JSON.stringify(snapshot, null, 2));
    }
  );

  app.post(
    '/api/admin/database/restore',
    requireAuth,
    requireRole('super_admin'),
    asyncHandler(async (req: AuthedRequest, res) => {
      const validation = validateDatabaseBackupPayload(req.body);
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const currentDb = getDb();
      const actor = req.authUser!;
      const activeAdmin = currentDb.users.find((u) => u.id === actor.id);
      if (!activeAdmin) {
        res.status(401).json({ error: 'Active administrator account could not be verified.' });
        return;
      }

      // 1. Automatically create a pre-restore rollback snapshot before overwriting
      await createPreRestoreSnapshot(currentDb);

      // 2. Preserve the active super_admin account so the admin cannot lock themselves out
      const restoredDb = validation.value.data;
      const adminEmailLower = activeAdmin.email.toLowerCase();
      const preservedUsers = restoredDb.users.filter(
        (u) => u.id !== activeAdmin.id && u.email.toLowerCase() !== adminEmailLower
      );
      preservedUsers.unshift({
        ...activeAdmin,
        role: 'super_admin',
        active: true,
      });
      restoredDb.users = preservedUsers;

      // 3. Re-normalize structural invariants without injecting sample records
      normalizeRestoredDatabase(restoredDb);

      const restoredAt = new Date().toISOString();
      const recordCounts = getDatabaseRecordCounts(restoredDb);
      appendAuditLog(
        restoredDb,
        actor,
        'RESTORE_DATABASE',
        'AcademicDatabase',
        'global',
        `Restored database from backup exported ${validation.value.meta.exportedAt} (${recordCounts.users} users, ${recordCounts.classes} classes, ${recordCounts.enrollments} enrollments, ${recordCounts.grades} grades, ${recordCounts.attendanceRecords} attendance records)`
      );

      // 4. Persist via async queued saveDb
      saveDb(restoredDb);

      res.json({
        ok: true,
        restoredAt,
        preRestoreBackupCreated: true,
        recordCounts,
        settings: restoredDb.settings,
        departments: restoredDb.departments,
      });
    })
  );

  // Departments
  app.get('/api/departments', requireAuth, (_req, res) => {
    const db = getDb();
    res.json({ departments: db.departments });
  });

  app.post('/api/departments', requireAuth, requireRole('super_admin'), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        code: z.string().trim().min(2).max(20),
        name: z.string().trim().min(2).max(120),
        description: z.string().trim().max(240).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Department code and name are required.' });
      return;
    }

    const db = getDb();
    const codeUpper = parsed.data.code.toUpperCase();
    if (db.departments.some((d) => d.code.toUpperCase() === codeUpper)) {
      res.status(409).json({ error: `Department code "${codeUpper}" already exists.` });
      return;
    }
    const defaultDeptWeights = resolveDepartmentWeights(null, db.settings);
    const dept = {
      id: `dept-${crypto.randomUUID().slice(0, 8)}`,
      code: codeUpper,
      name: parsed.data.name,
      description: parsed.data.description ?? '',
      componentWeights: defaultDeptWeights.componentWeights,
      periodWeights: defaultDeptWeights.periodWeights,
      componentLabels: defaultDeptWeights.componentLabels,
      gradingRubric: defaultDeptWeights.gradingRubric,
    };
    db.departments.push(dept);
    appendAuditLog(
      db,
      req.authUser!,
      'CREATE_DEPARTMENT',
      'Department',
      dept.id,
      `Created department ${dept.code} - ${dept.name}`
    );
    saveDb(db);
    res.status(201).json({ department: dept });
  });

  app.patch('/api/departments/:id', requireAuth, requireRole('super_admin'), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        code: z.string().trim().min(2).max(20).optional(),
        name: z.string().trim().min(2).max(120).optional(),
        description: z.string().trim().max(240).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid department payload.' });
      return;
    }
    const db = getDb();
    const dept = db.departments.find((d) => d.id === req.params.id);
    if (!dept) {
      res.status(404).json({ error: 'Department not found.' });
      return;
    }
    if (parsed.data.code) {
      const nextCode = parsed.data.code.toUpperCase();
      if (db.departments.some((item) => item.id !== dept.id && item.code.toUpperCase() === nextCode)) {
        res.status(409).json({ error: `Department code "${nextCode}" already exists.` });
        return;
      }
      dept.code = nextCode;
    }
    if (parsed.data.name) dept.name = parsed.data.name;
    if (parsed.data.description !== undefined) dept.description = parsed.data.description;
    appendAuditLog(
      db,
      req.authUser!,
      'UPDATE_DEPARTMENT',
      'Department',
      dept.id,
      `Updated department ${dept.code}`
    );
    saveDb(db);
    res.json({ department: dept });
  });

  app.put(
    '/api/departments/:id/weights',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const rubricItemSchema = z.object({
        id: z.string().trim().min(1).max(60).optional(),
        name: z.string().trim().min(1).max(60),
        category: z.enum(['qa', 'attendance', 'exam']),
        weight: z.number().min(0).max(100),
        description: z.string().trim().max(160).optional(),
      });
      const parsed = z
        .object({
          componentWeights: z
            .object({
              qa: z.number().min(0).max(100),
              attendance: z.number().min(0).max(100),
              exam: z.number().min(0).max(100),
            })
            .optional(),
          periodWeights: z.object({
            Prelim: z.number().min(0).max(100),
            Premid: z.number().min(0).max(100),
            Midterm: z.number().min(0).max(100),
            Prefinal: z.number().min(0).max(100),
            Final: z.number().min(0).max(100),
          }),
          componentLabels: z
            .object({
              qa: z.string().trim().min(1).max(60),
              attendance: z.string().trim().min(1).max(60),
              exam: z.string().trim().min(1).max(60),
            })
            .optional(),
          gradingRubric: z.array(rubricItemSchema).min(1).max(12).optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid department grading rubric or period weights configuration.' });
        return;
      }

      const {
        componentWeights: bodyCw,
        periodWeights: pw,
        componentLabels: bodyLabels,
        gradingRubric: bodyRubric,
      } = parsed.data;

      if (!bodyRubric && !bodyCw) {
        res.status(400).json({ error: 'Grading rubric or component weights are required.' });
        return;
      }

      if (!validateWeightsSum(GRADING_PERIODS.map((p) => pw[p]))) {
        res.status(400).json({ error: 'Grading period weights must sum to exactly 100%.' });
        return;
      }

      const db = getDb();
      const actor = req.authUser!;
      const dept = db.departments.find((d) => d.id === req.params.id);
      if (!dept) {
        res.status(404).json({ error: 'Department not found.' });
        return;
      }
      if (actor.role === 'program_head' && actor.departmentId !== dept.id) {
        res.status(403).json({
          error: 'Program Heads can only configure grading weights for their own department.',
        });
        return;
      }

      const resolvedCurrent = resolveDepartmentWeights(dept, db.settings);
      let nextRubric = resolvedCurrent.gradingRubric;
      let nextComponentWeights = resolvedCurrent.componentWeights;
      let nextComponentLabels = resolvedCurrent.componentLabels;

      if (bodyRubric) {
        if (!validateWeightsSum(bodyRubric.map((r) => r.weight))) {
          res.status(400).json({ error: 'Grading rubric weights must sum to exactly 100%.' });
          return;
        }
        nextRubric = bodyRubric.map((item) => ({
          id: item.id?.trim() || `rub-${crypto.randomUUID().slice(0, 8)}`,
          name: item.name.trim(),
          category: item.category,
          weight: item.weight,
          description: item.description?.trim() ?? '',
        }));
        const derived = deriveComponentPolicyFromRubric(nextRubric);
        nextComponentWeights = derived.componentWeights;
        nextComponentLabels = derived.componentLabels;
      } else if (bodyCw) {
        if (!validateWeightsSum([bodyCw.qa, bodyCw.attendance, bodyCw.exam])) {
          res.status(400).json({ error: 'Component weights must sum to exactly 100%.' });
          return;
        }
        nextComponentWeights = { qa: bodyCw.qa, attendance: bodyCw.attendance, exam: bodyCw.exam };
        nextComponentLabels = bodyLabels
          ? { qa: bodyLabels.qa, attendance: bodyLabels.attendance, exam: bodyLabels.exam }
          : resolvedCurrent.componentLabels;
        nextRubric = buildRubricFromComponentPolicy(nextComponentWeights, nextComponentLabels);
      }

      dept.gradingRubric = nextRubric;
      dept.componentWeights = nextComponentWeights;
      dept.componentLabels = nextComponentLabels;
      dept.periodWeights = {
        Prelim: pw.Prelim,
        Premid: pw.Premid,
        Midterm: pw.Midterm,
        Prefinal: pw.Prefinal,
        Final: pw.Final,
      };

      let updatedClassCount = 0;
      for (const cls of db.classes) {
        if (cls.departmentId === dept.id && isInActiveTerm(cls, db.settings)) {
          cls.componentWeights = { ...dept.componentWeights };
          cls.periodWeights = { ...dept.periodWeights };
          updatedClassCount += 1;
        }
      }

      const rubricSummary = nextRubric.map((r) => `${r.name} ${r.weight}%`).join(', ');
      appendAuditLog(
        db,
        actor,
        'UPDATE_DEPARTMENT_WEIGHTS',
        'Department',
        dept.id,
        `Updated ${dept.code} department grading rubric (${rubricSummary}) across ${updatedClassCount} class(es)`
      );
      saveDb(db);
      res.json({
        department: dept,
        departments: db.departments,
        updatedClassCount,
      });
    }
  );

  app.delete('/api/departments/:id', requireAuth, requireRole('super_admin'), (req: AuthedRequest, res) => {
    const db = getDb();
    const dept = db.departments.find((item) => item.id === req.params.id);
    if (!dept) {
      res.status(404).json({ error: 'Department not found.' });
      return;
    }

    const linkedUsers = db.users.filter((item) => item.departmentId === dept.id).length;
    const linkedSubjects = db.subjects.filter((item) => item.departmentId === dept.id).length;
    const linkedSections = db.sections.filter((item) => item.departmentId === dept.id).length;
    const linkedClasses = db.classes.filter((item) => item.departmentId === dept.id).length;
    const linkedCount = linkedUsers + linkedSubjects + linkedSections + linkedClasses;

    if (linkedCount > 0) {
      res.status(409).json({
        error: `Cannot delete ${dept.code}: it is still referenced by ${linkedUsers} account(s), ${linkedSubjects} subject(s), ${linkedSections} section(s), and ${linkedClasses} class schedule(s). Reassign or remove those records first.`,
      });
      return;
    }

    db.departments = db.departments.filter((item) => item.id !== dept.id);
    appendAuditLog(
      db,
      req.authUser!,
      'DELETE_DEPARTMENT',
      'Department',
      dept.id,
      `Deleted department ${dept.code} - ${dept.name}`
    );
    saveDb(db);
    res.json({ ok: true });
  });

  // Users CRUD & Bulk Import
  app.get('/api/users', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const actor = req.authUser!;
    if (actor.role === 'student') {
      res.status(403).json({ error: 'Students cannot browse user directories.' });
      return;
    }
    let list = db.users;
    if (actor.role === 'program_head') {
      list = list.filter((u) => u.departmentId === actor.departmentId);
    } else if (actor.role === 'teacher') {
      // Teachers can see students (for roster enrollment) and themselves
      list = list.filter((u) => u.role === 'student' || u.id === actor.id);
    }

    const roleFilter = typeof req.query.role === 'string' ? req.query.role : '';
    const deptFilter = typeof req.query.departmentId === 'string' ? req.query.departmentId : '';
    if (roleFilter) {
      list = list.filter((u) => u.role === roleFilter);
    }
    if (deptFilter && actor.role === 'super_admin') {
      list = list.filter((u) => u.departmentId === deptFilter);
    }

    res.json({ users: list.map(toPublicUser) });
  });

  app.post(
    '/api/users',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    asyncHandler(async (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          email: z.string().trim().email(),
          fullName: z.string().trim().min(2).max(140),
          role: RoleSchema,
          departmentId: z.string().nullable().optional(),
          yearLevel: z.number().int().min(1).max(6).nullable().optional(),
          identifier: z.string().trim().min(2).max(60),
          rfid: z.string().trim().max(64).nullable().optional(),
          password: z.string().min(6).max(100).optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Valid name, email, role, and ID are required.' });
        return;
      }

      const actor = req.authUser!;
      const data = parsed.data;
      let targetDeptId = data.departmentId ?? null;

      if (actor.role === 'program_head') {
        if (data.role !== 'teacher' && data.role !== 'student') {
          res.status(403).json({
            error: 'Program Heads can only create Instructor or Student accounts.',
          });
          return;
        }
        targetDeptId = actor.departmentId;
      }

      if (data.role !== 'super_admin' && !targetDeptId) {
        res.status(400).json({ error: 'Department assignment is required for this role.' });
        return;
      }

      const db = getDb();
      if (targetDeptId && !db.departments.some((d) => d.id === targetDeptId)) {
        res.status(400).json({ error: 'Selected department does not exist.' });
        return;
      }

      const emailLower = data.email.toLowerCase();
      if (db.users.some((u) => u.email.toLowerCase() === emailLower)) {
        res.status(409).json({ error: `Email "${data.email}" is already registered.` });
        return;
      }
      if (
        db.users.some(
          (u) => u.identifier.toLowerCase() === data.identifier.toLowerCase()
        )
      ) {
        res.status(409).json({ error: `Identifier "${data.identifier}" is already in use.` });
        return;
      }

      const normalizedRfid = data.role === 'student' ? normalizeRfid(data.rfid) : null;
      if (
        normalizedRfid &&
        db.users.some((u) => u.rfid && u.rfid.toLowerCase() === normalizedRfid.toLowerCase())
      ) {
        res.status(409).json({ error: `RFID "${normalizedRfid}" is already assigned to another student.` });
        return;
      }

      const passwordHash = await hashPassword(data.password ?? 'Veritas2026!');
      const newUser: StoredUser = {
        id: `usr-${crypto.randomUUID().slice(0, 8)}`,
        email: emailLower,
        fullName: data.fullName,
        role: data.role,
        departmentId: data.role === 'super_admin' ? null : targetDeptId,
        yearLevel: data.role === 'student' ? data.yearLevel ?? 1 : null,
        identifier: data.identifier,
        rfid: normalizedRfid,
        active: true,
        createdAt: new Date().toISOString(),
        passwordHash,
      };
      db.users.push(newUser);
      appendAuditLog(
        db,
        actor,
        'CREATE_USER',
        'UserAccount',
        newUser.id,
        `Created ${newUser.role} account for ${newUser.fullName} (${newUser.identifier})`
      );
      saveDb(db);
      res.status(201).json({ user: toPublicUser(newUser) });
    })
  );

  app.patch(
    '/api/users/:id',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    asyncHandler(async (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          fullName: z.string().trim().min(2).max(140).optional(),
          email: z.string().trim().email().optional(),
          role: RoleSchema.optional(),
          departmentId: z.string().nullable().optional(),
          yearLevel: z.number().int().min(1).max(6).nullable().optional(),
          identifier: z.string().trim().min(2).max(60).optional(),
          rfid: z.string().trim().max(64).nullable().optional(),
          active: z.boolean().optional(),
          password: z.string().min(6).max(100).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid user update payload.' });
        return;
      }

      const db = getDb();
      const target = db.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }

      const actor = req.authUser!;
      if (actor.role === 'program_head') {
        if (
          target.departmentId !== actor.departmentId ||
          (target.role !== 'teacher' && target.role !== 'student')
        ) {
          res.status(403).json({
            error: 'Program Heads can only modify Instructors and Students in their own department.',
          });
          return;
        }
        if (parsed.data.role && parsed.data.role !== 'teacher' && parsed.data.role !== 'student') {
          res.status(403).json({ error: 'Program Heads cannot assign administrative roles.' });
          return;
        }
        if (parsed.data.departmentId && parsed.data.departmentId !== actor.departmentId) {
          res.status(403).json({ error: 'Cannot transfer account outside your department.' });
          return;
        }
      }

      if (target.id === actor.id && parsed.data.active === false) {
        res.status(400).json({ error: 'You cannot deactivate your own active session.' });
        return;
      }

      if (parsed.data.email) {
        const nextEmail = parsed.data.email.toLowerCase();
        if (db.users.some((u) => u.id !== target.id && u.email.toLowerCase() === nextEmail)) {
          res.status(409).json({ error: 'Another user already has this email address.' });
          return;
        }
        target.email = nextEmail;
      }
      if (parsed.data.identifier) {
        if (
          db.users.some(
            (u) =>
              u.id !== target.id &&
              u.identifier.toLowerCase() === parsed.data.identifier!.toLowerCase()
          )
        ) {
          res.status(409).json({ error: 'Another user already has this ID number.' });
          return;
        }
        target.identifier = parsed.data.identifier;
      }
      if (parsed.data.rfid !== undefined) {
        const nextRfid = (parsed.data.role ?? target.role) === 'student'
          ? normalizeRfid(parsed.data.rfid)
          : null;
        if (
          nextRfid &&
          db.users.some(
            (u) => u.id !== target.id && u.rfid && u.rfid.toLowerCase() === nextRfid.toLowerCase()
          )
        ) {
          res.status(409).json({ error: `RFID "${nextRfid}" is already assigned to another student.` });
          return;
        }
        target.rfid = nextRfid;
      }
      if (parsed.data.fullName !== undefined) target.fullName = parsed.data.fullName;
      if (parsed.data.role !== undefined) target.role = parsed.data.role;
      if (parsed.data.departmentId !== undefined) {
        target.departmentId = target.role === 'super_admin' ? null : parsed.data.departmentId;
      }
      if (parsed.data.yearLevel !== undefined) {
        target.yearLevel = target.role === 'student' ? parsed.data.yearLevel : null;
      }
      if (target.role !== 'student') {
        target.rfid = null;
      }
      if (parsed.data.active !== undefined) target.active = parsed.data.active;
      if (parsed.data.password) {
        target.passwordHash = await hashPassword(parsed.data.password);
      }

      appendAuditLog(
        db,
        actor,
        'UPDATE_USER',
        'UserAccount',
        target.id,
        `Updated account ${target.fullName} (${target.active ? 'Active' : 'Inactive'})`
      );
      saveDb(db);
      res.json({ user: toPublicUser(target) });
    })
  );

  app.post(
    '/api/users/bulk-import',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    asyncHandler(async (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          role: z.enum(['teacher', 'student']),
          departmentId: z.string().optional(),
          rows: z
            .array(
              z.object({
                identifier: z.string().trim().min(1),
                fullName: z.string().trim().min(1),
                email: z.string().trim().email(),
                course: z.string().trim().optional(),
                yearLevel: z.number().int().min(1).max(6).optional(),
                rfid: z.string().trim().max(64).nullable().optional(),
              })
            )
            .min(1)
            .max(500),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid bulk import payload.' });
        return;
      }

      const actor = req.authUser!;
      const fallbackDeptId =
        actor.role === 'program_head' ? actor.departmentId : parsed.data.departmentId ?? null;
      if (actor.role === 'program_head' && !fallbackDeptId) {
        res.status(400).json({ error: 'Target department is required.' });
        return;
      }

      const db = getDb();
      const deptById = new Map(db.departments.map((d) => [d.id, d]));
      const deptByLookupKey = new Map<string, (typeof db.departments)[number]>();
      for (const d of db.departments) {
        deptByLookupKey.set(d.code.toLowerCase(), d);
        deptByLookupKey.set(d.name.toLowerCase(), d);
      }
      const existingIdentifiers = new Set(db.users.map((u) => u.identifier.toLowerCase()));
      const existingEmails = new Set(db.users.map((u) => u.email.toLowerCase()));
      const existingRfids = new Set<string>();
      for (const u of db.users) {
        if (u.rfid) existingRfids.add(u.rfid.toLowerCase());
      }

      const actorDeptCode =
        (actor.departmentId ? deptById.get(actor.departmentId)?.code : undefined) ?? 'your department';
      const defaultPasswordHash = await hashPassword('Veritas2026!');
      const created: UserAccount[] = [];
      const skipped: Array<{ identifier: string; email: string; reason: string }> = [];

      for (const row of parsed.data.rows) {
        const emailLower = row.email.toLowerCase();
        const identifierLower = row.identifier.toLowerCase();
        const dupId = existingIdentifiers.has(identifierLower);
        const dupEmail = existingEmails.has(emailLower);
        if (dupId || dupEmail) {
          skipped.push({
            identifier: row.identifier,
            email: emailLower,
            reason: dupId ? 'Duplicate ID already exists' : 'Duplicate email already exists',
          });
          continue;
        }

        let rowDeptId = fallbackDeptId;
        let rowYearLevel: number | null = null;
        let rowRfid: string | null = null;

        if (parsed.data.role === 'student') {
          if (row.yearLevel === undefined || !Number.isInteger(row.yearLevel)) {
            skipped.push({
              identifier: row.identifier,
              email: emailLower,
              reason: 'Missing or invalid Year (must be 1-6)',
            });
            continue;
          }
          rowYearLevel = row.yearLevel;
          rowRfid = normalizeRfid(row.rfid);
          if (rowRfid && existingRfids.has(rowRfid.toLowerCase())) {
            skipped.push({
              identifier: row.identifier,
              email: emailLower,
              reason: `Duplicate RFID "${rowRfid}" already assigned`,
            });
            continue;
          }

          const courseInput = (row.course ?? '').trim();
          const matchedDept = courseInput
            ? deptByLookupKey.get(courseInput.toLowerCase())
            : undefined;

          if (actor.role === 'program_head') {
            if (courseInput && (!matchedDept || matchedDept.id !== actor.departmentId)) {
              skipped.push({
                identifier: row.identifier,
                email: emailLower,
                reason: `Course "${courseInput}" does not match your department (${actorDeptCode})`,
              });
              continue;
            }
            rowDeptId = actor.departmentId;
          } else {
            if (courseInput && !matchedDept) {
              skipped.push({
                identifier: row.identifier,
                email: emailLower,
                reason: `Unknown course/program "${courseInput}"`,
              });
              continue;
            }
            rowDeptId = matchedDept?.id ?? fallbackDeptId;
          }
        }

        if (!rowDeptId) {
          skipped.push({
            identifier: row.identifier,
            email: emailLower,
            reason: 'Missing or invalid Course / Department',
          });
          continue;
        }

        const newUser: StoredUser = {
          id: `usr-${crypto.randomUUID().slice(0, 8)}`,
          email: emailLower,
          fullName: row.fullName,
          role: parsed.data.role,
          departmentId: rowDeptId,
          yearLevel: rowYearLevel,
          identifier: row.identifier,
          rfid: rowRfid,
          active: true,
          createdAt: new Date().toISOString(),
          passwordHash: defaultPasswordHash,
        };
        db.users.push(newUser);
        existingIdentifiers.add(identifierLower);
        existingEmails.add(emailLower);
        if (rowRfid) existingRfids.add(rowRfid.toLowerCase());
        created.push(toPublicUser(newUser));
      }

      appendAuditLog(
        db,
        actor,
        'BULK_IMPORT_USERS',
        'UserAccount',
        fallbackDeptId ?? 'institutional',
        `Bulk imported ${created.length} ${parsed.data.role}(s); skipped ${skipped.length}`
      );
      saveDb(db);
      res.status(201).json({ created, skipped });
    })
  );

  // Academic Catalog: Subjects, Sections, Rooms
  app.get('/api/catalog', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const actor = req.authUser!;
    let subjects = db.subjects;
    let sections = db.sections;
    let rooms = db.rooms;
    if (actor.role === 'program_head') {
      subjects = subjects.filter((s) => s.departmentId === actor.departmentId);
      sections = sections.filter((s) => s.departmentId === actor.departmentId);
      // Registered rooms list is strictly scoped to rooms created by this Program Head.
      rooms = rooms.filter((r) => isRoomOwnedByActor(r, actor));
    }
    res.json({
      subjects,
      sections,
      // Program Heads maintain their own department's sections, but may
      // schedule classes for any section across the institution.
      scheduleSections: db.sections,
      // Any active faculty member may teach outside their home program.
      scheduleTeachers: db.users
        .filter((u) => u.role === 'teacher' && u.active)
        .map(toPublicUser),
      rooms,
      // All campus rooms remain viewable in Campus Room Schedules and schedulable (with approval if cross-department).
      campusRooms: db.rooms,
      departments: db.departments,
    });
  });

  app.post(
    '/api/subjects',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          code: z.string().trim().min(2).max(24),
          title: z.string().trim().min(2).max(160),
          units: z.number().min(1).max(12),
          departmentId: z.string().optional(),
          allowCrossCourse: z.boolean().optional(),
          allowedDepartmentIds: z.array(z.string()).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Subject code, title, and units are required.' });
        return;
      }
      const actor = req.authUser!;
      const deptId =
        actor.role === 'program_head' ? actor.departmentId : parsed.data.departmentId ?? null;
      if (!deptId) {
        res.status(400).json({ error: 'Department is required for subject.' });
        return;
      }
      const db = getDb();
      const codeUpper = parsed.data.code.toUpperCase();
      if (db.subjects.some((s) => s.departmentId === deptId && s.code.toUpperCase() === codeUpper)) {
        res.status(409).json({ error: `Subject code "${codeUpper}" already exists in this department.` });
        return;
      }
      const allowCrossCourse = Boolean(parsed.data.allowCrossCourse);
      const validOtherDeptIds = Array.from(
        new Set(
          (parsed.data.allowedDepartmentIds ?? []).filter(
            (id) => id !== deptId && db.departments.some((d) => d.id === id)
          )
        )
      );
      if (allowCrossCourse && validOtherDeptIds.length === 0) {
        res.status(400).json({
          error: 'Select at least one allowed other course when cross-course enrollment is enabled.',
        });
        return;
      }
      const subject = {
        id: `sub-${crypto.randomUUID().slice(0, 8)}`,
        code: codeUpper,
        title: parsed.data.title,
        units: parsed.data.units,
        departmentId: deptId,
        allowCrossCourse,
        allowedDepartmentIds: allowCrossCourse ? validOtherDeptIds : [],
      };
      db.subjects.push(subject);
      appendAuditLog(
        db,
        actor,
        'CREATE_SUBJECT',
        'Subject',
        subject.id,
        `Created subject ${subject.code} - ${subject.title}`
      );
      saveDb(db);
      res.status(201).json({ subject });
    }
  );

  app.patch(
    '/api/subjects/:id',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          code: z.string().trim().min(2).max(24).optional(),
          title: z.string().trim().min(2).max(160).optional(),
          units: z.number().min(1).max(12).optional(),
          allowCrossCourse: z.boolean().optional(),
          allowedDepartmentIds: z.array(z.string()).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid subject fields are required.' });
        return;
      }
      const db = getDb();
      const subject = db.subjects.find((s) => s.id === req.params.id);
      if (!subject) {
        res.status(404).json({ error: 'Subject not found.' });
        return;
      }
      const actor = req.authUser!;
      if (actor.role === 'program_head' && subject.departmentId !== actor.departmentId) {
        res.status(403).json({ error: 'Access denied outside your department.' });
        return;
      }
      if (parsed.data.code) {
        const nextCode = parsed.data.code.toUpperCase();
        if (
          db.subjects.some(
            (s) =>
              s.id !== subject.id &&
              s.departmentId === subject.departmentId &&
              s.code.toUpperCase() === nextCode
          )
        ) {
          res.status(409).json({ error: `Subject code "${nextCode}" already exists in this department.` });
          return;
        }
        subject.code = nextCode;
      }
      if (parsed.data.title !== undefined) subject.title = parsed.data.title;
      if (parsed.data.units !== undefined) subject.units = parsed.data.units;
      if (
        parsed.data.allowCrossCourse !== undefined ||
        parsed.data.allowedDepartmentIds !== undefined
      ) {
        const nextAllow =
          parsed.data.allowCrossCourse ?? Boolean(subject.allowCrossCourse);
        const nextIds = Array.from(
          new Set(
            (
              parsed.data.allowedDepartmentIds ??
              subject.allowedDepartmentIds ??
              []
            ).filter(
              (id) =>
                id !== subject.departmentId &&
                db.departments.some((d) => d.id === id)
            )
          )
        );
        if (nextAllow && nextIds.length === 0) {
          res.status(400).json({
            error: 'Select at least one allowed other course when cross-course enrollment is enabled.',
          });
          return;
        }
        subject.allowCrossCourse = nextAllow;
        subject.allowedDepartmentIds = nextAllow ? nextIds : [];
      }

      appendAuditLog(
        db,
        actor,
        'UPDATE_SUBJECT',
        'Subject',
        subject.id,
        `Updated subject ${subject.code} - ${subject.title}`
      );
      saveDb(db);
      res.json({ subject });
    }
  );

  app.delete(
    '/api/subjects/:id',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const subject = db.subjects.find((s) => s.id === req.params.id);
      if (!subject) {
        res.status(404).json({ error: 'Subject not found.' });
        return;
      }
      const actor = req.authUser!;
      if (actor.role === 'program_head' && subject.departmentId !== actor.departmentId) {
        res.status(403).json({ error: 'Access denied outside your department.' });
        return;
      }
      const inUseCount = db.classes.filter((c) => c.subjectId === subject.id).length;
      if (inUseCount > 0) {
        res.status(409).json({
          error: `Cannot delete ${subject.code} because it is assigned to ${inUseCount} scheduled class(es). Remove those class schedules first.`,
        });
        return;
      }
      db.subjects = db.subjects.filter((s) => s.id !== subject.id);
      appendAuditLog(
        db,
        actor,
        'DELETE_SUBJECT',
        'Subject',
        subject.id,
        `Deleted subject ${subject.code} - ${subject.title}`
      );
      saveDb(db);
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/sections',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          name: z.string().trim().min(2).max(40),
          yearLevel: z.number().int().min(1).max(6),
          departmentId: z.string().optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Section name and year level are required.' });
        return;
      }
      const actor = req.authUser!;
      const deptId =
        actor.role === 'program_head' ? actor.departmentId : parsed.data.departmentId ?? null;
      if (!deptId) {
        res.status(400).json({ error: 'Department is required for section.' });
        return;
      }
      const db = getDb();
      const nameUpper = parsed.data.name.toUpperCase();
      if (db.sections.some((s) => s.departmentId === deptId && s.name.toUpperCase() === nameUpper)) {
        res.status(409).json({ error: `Section "${nameUpper}" already exists in this department.` });
        return;
      }
      const section = {
        id: `sec-${crypto.randomUUID().slice(0, 8)}`,
        name: nameUpper,
        yearLevel: parsed.data.yearLevel,
        departmentId: deptId,
      };
      db.sections.push(section);
      appendAuditLog(
        db,
        actor,
        'CREATE_SECTION',
        'Section',
        section.id,
        `Created section ${section.name}`
      );
      saveDb(db);
      res.status(201).json({ section });
    }
  );

  app.patch(
    '/api/sections/:id',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          name: z.string().trim().min(2).max(40).optional(),
          yearLevel: z.number().int().min(1).max(6).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid section fields are required.' });
        return;
      }
      const db = getDb();
      const section = db.sections.find((s) => s.id === req.params.id);
      if (!section) {
        res.status(404).json({ error: 'Section not found.' });
        return;
      }
      const actor = req.authUser!;
      if (actor.role === 'program_head' && section.departmentId !== actor.departmentId) {
        res.status(403).json({ error: 'Access denied outside your department.' });
        return;
      }
      if (parsed.data.name) {
        const nextName = parsed.data.name.toUpperCase();
        if (
          db.sections.some(
            (s) =>
              s.id !== section.id &&
              s.departmentId === section.departmentId &&
              s.name.toUpperCase() === nextName
          )
        ) {
          res.status(409).json({ error: `Section "${nextName}" already exists in this department.` });
          return;
        }
        section.name = nextName;
      }
      if (parsed.data.yearLevel !== undefined) section.yearLevel = parsed.data.yearLevel;

      appendAuditLog(
        db,
        actor,
        'UPDATE_SECTION',
        'Section',
        section.id,
        `Updated section ${section.name} (Year ${section.yearLevel})`
      );
      saveDb(db);
      res.json({ section });
    }
  );

  app.delete(
    '/api/sections/:id',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const section = db.sections.find((s) => s.id === req.params.id);
      if (!section) {
        res.status(404).json({ error: 'Section not found.' });
        return;
      }
      const actor = req.authUser!;
      if (actor.role === 'program_head' && section.departmentId !== actor.departmentId) {
        res.status(403).json({ error: 'Access denied outside your department.' });
        return;
      }
      const inUseCount = db.classes.filter((c) => c.sectionId === section.id).length;
      if (inUseCount > 0) {
        res.status(409).json({
          error: `Cannot delete ${section.name} because it is assigned to ${inUseCount} scheduled class(es). Remove those class schedules first.`,
        });
        return;
      }
      db.sections = db.sections.filter((s) => s.id !== section.id);
      appendAuditLog(
        db,
        actor,
        'DELETE_SECTION',
        'Section',
        section.id,
        `Deleted section ${section.name}`
      );
      saveDb(db);
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/rooms',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          name: z.string().trim().min(2).max(60),
          capacity: z.number().int().min(5).max(300),
          building: z.string().trim().min(2).max(100),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Room name, capacity, and building are required.' });
        return;
      }
      const db = getDb();
      if (db.rooms.some((r) => r.name.toLowerCase() === parsed.data.name.toLowerCase())) {
        res.status(409).json({ error: `Room "${parsed.data.name}" already exists.` });
        return;
      }
      const actor = req.authUser!;
      const room = {
        id: `rm-${crypto.randomUUID().slice(0, 8)}`,
        name: parsed.data.name,
        capacity: parsed.data.capacity,
        building: parsed.data.building,
        departmentId: actor.departmentId ?? null,
        createdByUserId: actor.id,
      };
      db.rooms.push(room);
      appendAuditLog(
        db,
        actor,
        'CREATE_ROOM',
        'Room',
        room.id,
        `Added room ${room.name} (${room.building})`
      );
      saveDb(db);
      res.status(201).json({ room });
    }
  );

  app.patch(
    '/api/rooms/:id',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          name: z.string().trim().min(2).max(60).optional(),
          capacity: z.number().int().min(5).max(300).optional(),
          building: z.string().trim().min(2).max(100).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid room fields are required.' });
        return;
      }
      const db = getDb();
      const room = db.rooms.find((r) => r.id === req.params.id);
      if (!room) {
        res.status(404).json({ error: 'Room not found.' });
        return;
      }
      const actor = req.authUser!;
      if (actor.role === 'program_head' && !isRoomOwnedByActor(room, actor)) {
        res.status(403).json({ error: 'Only the Program Head who created this room can modify it.' });
        return;
      }
      if (parsed.data.name) {
        if (
          db.rooms.some(
            (r) => r.id !== room.id && r.name.toLowerCase() === parsed.data.name!.toLowerCase()
          )
        ) {
          res.status(409).json({ error: `Room "${parsed.data.name}" already exists.` });
          return;
        }
        room.name = parsed.data.name;
      }
      if (parsed.data.capacity !== undefined) room.capacity = parsed.data.capacity;
      if (parsed.data.building !== undefined) room.building = parsed.data.building;

      appendAuditLog(
        db,
        actor,
        'UPDATE_ROOM',
        'Room',
        room.id,
        `Updated room ${room.name} (${room.building}, cap ${room.capacity})`
      );
      saveDb(db);
      res.json({ room });
    }
  );

  app.delete(
    '/api/rooms/:id',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const room = db.rooms.find((r) => r.id === req.params.id);
      if (!room) {
        res.status(404).json({ error: 'Room not found.' });
        return;
      }
      const actor = req.authUser!;
      if (actor.role === 'program_head' && !isRoomOwnedByActor(room, actor)) {
        res.status(403).json({ error: 'Only the Program Head who created this room can delete it.' });
        return;
      }
      const inUseCount = db.classes.filter((c) => c.roomId === room.id).length;
      if (inUseCount > 0) {
        res.status(409).json({
          error: `Cannot delete ${room.name} because it is assigned to ${inUseCount} scheduled class(es). Remove or reassign those classes first.`,
        });
        return;
      }
      const pendingReqCount = db.roomRequests.filter(
        (r) => r.roomId === room.id && r.status === 'pending'
      ).length;
      if (pendingReqCount > 0) {
        res.status(409).json({
          error: `Cannot delete ${room.name} while it has ${pendingReqCount} pending approval request(s). Review those requests first.`,
        });
        return;
      }
      db.rooms = db.rooms.filter((r) => r.id !== room.id);
      appendAuditLog(
        db,
        actor,
        'DELETE_ROOM',
        'Room',
        room.id,
        `Deleted room ${room.name}`
      );
      saveDb(db);
      res.json({ ok: true });
    }
  );

  const enrichClasses = (db: ReturnType<typeof getDb>, list: typeof db.classes) => {
    const subjMap = new Map(db.subjects.map((s) => [s.id, s]));
    const secMap = new Map(db.sections.map((s) => [s.id, s]));
    const roomMap = new Map(db.rooms.map((r) => [r.id, r]));
    const deptMap = new Map(db.departments.map((d) => [d.id, d]));
    const userMap = new Map(db.users.map((u) => [u.id, toPublicUser(u)]));

    const incByClass = new Map<string, Map<string, (typeof db.incRecords)[number]>>();
    for (const r of db.incRecords) {
      let byStu = incByClass.get(r.classId);
      if (!byStu) {
        byStu = new Map();
        incByClass.set(r.classId, byStu);
      }
      byStu.set(r.studentId, r);
    }

    const enrollmentsByClass = groupBy(db.enrollments, (e) => e.classId);

    return list.map((cls) => {
      const incByStu = incByClass.get(cls.id);
      const classEnrollments = enrollmentsByClass.get(cls.id) ?? [];
      let activeCount = 0;
      for (const e of classEnrollments) {
        if (!isEnrollmentDropped(e, incByStu?.get(e.studentId))) {
          activeCount += 1;
        }
      }
      return {
        ...cls,
        department: deptMap.get(cls.departmentId) ?? null,
        subject: subjMap.get(cls.subjectId) ?? null,
        section: secMap.get(cls.sectionId) ?? null,
        room: roomMap.get(cls.roomId) ?? null,
        teacher: userMap.get(cls.teacherId) ?? null,
        rosterCount: activeCount,
      };
    });
  };

  const buildRoomRequestEnricher = (db: ReturnType<typeof getDb>) => {
    const roomMap = new Map(db.rooms.map((r) => [r.id, r]));
    const subjectMap = new Map(db.subjects.map((s) => [s.id, s]));
    const sectionMap = new Map(db.sections.map((s) => [s.id, s]));
    const deptMap = new Map(db.departments.map((d) => [d.id, d]));
    const publicUserMap = new Map(db.users.map((u) => [u.id, toPublicUser(u)]));

    return (reqItem: RoomScheduleRequest) => ({
      ...reqItem,
      room: roomMap.get(reqItem.roomId) ?? null,
      subject: subjectMap.get(reqItem.subjectId) ?? null,
      section: sectionMap.get(reqItem.sectionId) ?? null,
      teacher: publicUserMap.get(reqItem.teacherId) ?? null,
      requestingDepartment: deptMap.get(reqItem.requestingDepartmentId) ?? null,
      requestedBy: publicUserMap.get(reqItem.requestedByUserId) ?? null,
      targetDepartment: deptMap.get(reqItem.targetDepartmentId) ?? null,
      targetOwner: reqItem.targetOwnerUserId
        ? publicUserMap.get(reqItem.targetOwnerUserId) ?? null
        : null,
    });
  };

  const enrichRoomRequest = (
    db: ReturnType<typeof getDb>,
    reqItem: RoomScheduleRequest
  ) => buildRoomRequestEnricher(db)(reqItem);

  // Campus-wide Room Schedules (viewable by all department heads, active term)
  app.get(
    '/api/room-schedules',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (_req, res) => {
      const db = getDb();
      const activeClasses = db.classes.filter((c) => isInActiveTerm(c, db.settings));
      res.json({ classes: enrichClasses(db, activeClasses) });
    }
  );

  // Class Assignments (active term by default unless includeArchived=true)
  app.get('/api/classes', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const actor = req.authUser!;
    const includeArchived = req.query.includeArchived === 'true';
    let visible = includeArchived
      ? db.classes
      : db.classes.filter((c) => isInActiveTerm(c, db.settings));
    if (actor.role === 'program_head') {
      visible = visible.filter((c) => c.departmentId === actor.departmentId);
    } else if (actor.role === 'teacher') {
      visible = visible.filter((c) => c.teacherId === actor.id);
    } else if (actor.role === 'student') {
      const myEnrollments = new Map<string, (typeof db.enrollments)[number]>();
      for (const e of db.enrollments) {
        if (e.studentId === actor.id) {
          myEnrollments.set(e.classId, e);
        }
      }
      const myIncByClass = new Map<string, (typeof db.incRecords)[number]>();
      for (const r of db.incRecords) {
        if (r.studentId === actor.id) {
          myIncByClass.set(r.classId, r);
        }
      }
      visible = visible.filter((c) => myEnrollments.has(c.id));
      const enriched = enrichClasses(db, visible).map((cls) => {
        const enr = myEnrollments.get(cls.id);
        const inc = myIncByClass.get(cls.id);
        const dropped = enr ? isEnrollmentDropped(enr, inc) : false;
        return {
          ...cls,
          myEnrollmentStatus: (dropped ? 'dropped' : 'active') as 'active' | 'dropped',
          ...(dropped && enr?.droppedAt ? { myDroppedAt: enr.droppedAt } : {}),
          ...(dropped && enr?.dropReason ? { myDropReason: enr.dropReason } : {}),
        };
      });
      res.json({ classes: enriched });
      return;
    }

    res.json({ classes: enrichClasses(db, visible) });
  });

  app.post(
    '/api/classes',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          departmentId: z.string().optional(),
          subjectId: z.string().min(1),
          sectionId: z.string().min(1),
          roomId: z.string().min(1),
          scheduleSlot: z.string().trim().min(3).max(80),
          teacherId: z.string().min(1),
          color: z.string().trim().max(30).optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'All class assignment fields are required.' });
        return;
      }

      const actor = req.authUser!;
      const db = getDb();
      const subject = db.subjects.find((s) => s.id === parsed.data.subjectId);
      const section = db.sections.find((s) => s.id === parsed.data.sectionId);
      const room = db.rooms.find((r) => r.id === parsed.data.roomId);
      const teacher = db.users.find((u) => u.id === parsed.data.teacherId && u.role === 'teacher');

      if (!subject || !section || !room || !teacher) {
        res.status(400).json({ error: 'Invalid subject, section, room, or instructor selected.' });
        return;
      }
      if (!teacher.active) {
        res.status(400).json({ error: 'Cannot assign a class to an inactive instructor.' });
        return;
      }

      const deptId =
        actor.role === 'program_head' ? actor.departmentId! : parsed.data.departmentId ?? subject.departmentId;

      // Keep the class under the subject's department while allowing a
      // section from any program for cross-program teaching assignments.
      if (subject.departmentId !== deptId) {
        res.status(400).json({
          error: 'The selected subject must belong to the target department.',
        });
        return;
      }

      const nextSlot = parsed.data.scheduleSlot.trim();
      const activeTermClasses = db.classes.filter((c) => isInActiveTerm(c, db.settings));

      // Unique (subject + section + room + overlapping scheduleSlot) within active term
      const duplicateCombo = activeTermClasses.find(
        (c) =>
          c.subjectId === subject.id &&
          c.sectionId === section.id &&
          c.roomId === room.id &&
          schedulesOverlap(c.scheduleSlot, nextSlot)
      );
      if (duplicateCombo) {
        res.status(409).json({
          error:
            'This exact Subject + Section + Room + Schedule combination overlaps an existing assignment.',
        });
        return;
      }

      // Prevent room conflict in overlapping slot within active term
      const roomConflict = activeTermClasses.find(
        (c) => c.roomId === room.id && schedulesOverlap(c.scheduleSlot, nextSlot)
      );
      if (roomConflict) {
        res.status(409).json({
          error: `${room.name} is already occupied during "${nextSlot}" (${roomConflict.scheduleSlot}).`,
        });
        return;
      }

      // Prevent teacher double-booking in overlapping slot within active term
      const teacherConflict = activeTermClasses.find(
        (c) => c.teacherId === teacher.id && schedulesOverlap(c.scheduleSlot, nextSlot)
      );
      if (teacherConflict) {
        res.status(409).json({
          error: `${teacher.fullName} already has a class during "${nextSlot}" (${teacherConflict.scheduleSlot}).`,
        });
        return;
      }

      // Cross-department room scheduling requires approval from the room's owning Program Head
      if (requiresRoomApproval(room, actor)) {
        const duplicatePending = db.roomRequests.find(
          (r) =>
            r.status === 'pending' &&
            r.roomId === room.id &&
            r.requestingDepartmentId === deptId &&
            r.subjectId === subject.id &&
            r.sectionId === section.id &&
            schedulesOverlap(r.scheduleSlot, nextSlot)
        );
        if (duplicatePending) {
          res.status(409).json({
            error: `A pending approval request for ${room.name} (${nextSlot}) already exists.`,
          });
          return;
        }

        const ownerUser = room.createdByUserId
          ? db.users.find((u) => u.id === room.createdByUserId)
          : db.users.find(
              (u) => u.role === 'program_head' && u.departmentId === room.departmentId
            );
        const reqItem: RoomScheduleRequest = {
          id: `rreq-${crypto.randomUUID().slice(0, 8)}`,
          requestingDepartmentId: deptId,
          requestedByUserId: actor.id,
          targetDepartmentId: room.departmentId ?? ownerUser?.departmentId ?? '',
          targetOwnerUserId: room.createdByUserId ?? ownerUser?.id ?? null,
          roomId: room.id,
          subjectId: subject.id,
          sectionId: section.id,
          teacherId: teacher.id,
          scheduleSlot: nextSlot,
          color: parsed.data.color,
          targetClassId: null,
          status: 'pending',
          createdAt: new Date().toISOString(),
        };
        db.roomRequests.unshift(reqItem);
        appendAuditLog(
          db,
          actor,
          'REQUEST_ROOM_SCHEDULE',
          'RoomScheduleRequest',
          reqItem.id,
          `Requested approval to schedule ${subject.code} (${section.name}, ${room.name}, ${nextSlot})`
        );
        saveDb(db);
        res.status(202).json({
          pendingApproval: true,
          roomRequest: enrichRoomRequest(db, reqItem),
        });
        return;
      }

      const dept = db.departments.find((d) => d.id === deptId) ?? null;
      const deptWeights = resolveDepartmentWeights(dept, db.settings);

      const newClass = {
        id: `cls-${crypto.randomUUID().slice(0, 8)}`,
        departmentId: deptId,
        subjectId: subject.id,
        sectionId: section.id,
        roomId: room.id,
        scheduleSlot: nextSlot,
        teacherId: teacher.id,
        color: parsed.data.color,
        academicYear: db.settings.academicYear,
        semester: db.settings.semester,
        componentWeights: deptWeights.componentWeights,
        periodWeights: deptWeights.periodWeights,
        periodMaxScores: {
          Prelim: { ...DEFAULT_PERIOD_MAX },
          Premid: { ...DEFAULT_PERIOD_MAX },
          Midterm: { ...DEFAULT_PERIOD_MAX },
          Prefinal: { ...DEFAULT_PERIOD_MAX },
          Final: { ...DEFAULT_PERIOD_MAX },
        },
        releases: {
          Prelim: false,
          Premid: false,
          Midterm: false,
          Prefinal: false,
          Final: false,
        },
      };

      db.classes.push(newClass);
      appendAuditLog(
        db,
        actor,
        'ASSIGN_CLASS',
        'ClassAssignment',
        newClass.id,
        `Assigned ${subject.code} (${section.name}, ${room.name}, ${newClass.scheduleSlot}) to ${teacher.fullName}`
      );
      saveDb(db);
      res.status(201).json({ pendingApproval: false, classAssignment: newClass });
    }
  );

  app.patch(
    '/api/classes/:id',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          subjectId: z.string().min(1).optional(),
          sectionId: z.string().min(1).optional(),
          roomId: z.string().min(1).optional(),
          scheduleSlot: z.string().trim().min(3).max(80).optional(),
          teacherId: z.string().min(1).optional(),
          color: z.string().trim().max(30).optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid class update payload.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class schedule not found.' });
        return;
      }

      const actor = req.authUser!;
      if (actor.role === 'program_head' && cls.departmentId !== actor.departmentId) {
        res.status(403).json({ error: 'Access denied outside your department.' });
        return;
      }

      const nextSubjectId = parsed.data.subjectId ?? cls.subjectId;
      const nextSectionId = parsed.data.sectionId ?? cls.sectionId;
      const nextRoomId = parsed.data.roomId ?? cls.roomId;
      const nextTeacherId = parsed.data.teacherId ?? cls.teacherId;
      const nextSlot = (parsed.data.scheduleSlot ?? cls.scheduleSlot).trim();

      const subject = db.subjects.find((s) => s.id === nextSubjectId);
      const section = db.sections.find((s) => s.id === nextSectionId);
      const room = db.rooms.find((r) => r.id === nextRoomId);
      const teacher = db.users.find((u) => u.id === nextTeacherId && u.role === 'teacher');

      if (!subject || !section || !room || !teacher) {
        res.status(400).json({ error: 'Invalid subject, section, room, or instructor selected.' });
        return;
      }
      if (!teacher.active) {
        res.status(400).json({ error: 'Cannot assign a class to an inactive instructor.' });
        return;
      }
      // Keep the class under its subject's department; the selected section
      // may belong to another program for cross-program teaching assignments.
      if (subject.departmentId !== cls.departmentId) {
        res.status(400).json({ error: 'The selected subject must belong to the class department.' });
        return;
      }

      const sameTermClasses = db.classes.filter((c) => isInActiveTerm(c, cls));

      const roomConflict = sameTermClasses.find(
        (c) =>
          c.id !== cls.id &&
          c.roomId === room.id &&
          schedulesOverlap(c.scheduleSlot, nextSlot)
      );
      if (roomConflict) {
        res.status(409).json({
          error: `${room.name} is already occupied during "${nextSlot}" (${roomConflict.scheduleSlot}).`,
        });
        return;
      }

      const teacherConflict = sameTermClasses.find(
        (c) =>
          c.id !== cls.id &&
          c.teacherId === teacher.id &&
          schedulesOverlap(c.scheduleSlot, nextSlot)
      );
      if (teacherConflict) {
        res.status(409).json({
          error: `${teacher.fullName} already has a class during "${nextSlot}" (${teacherConflict.scheduleSlot}).`,
        });
        return;
      }

      // Moving a class into another department's room (or expanding days/time in another dept's room) requires approval.
      // Shrinking/removing days within the same approved room and time does not add new occupancy.
      const roomChanged = room.id !== cls.roomId;
      const expandsSlot = nextSlot !== cls.scheduleSlot && !isScheduleSubsetOf(nextSlot, cls.scheduleSlot);
      if ((roomChanged || expandsSlot) && requiresRoomApproval(room, actor)) {
        const ownerUser = room.createdByUserId
          ? db.users.find((u) => u.id === room.createdByUserId)
          : db.users.find(
              (u) => u.role === 'program_head' && u.departmentId === room.departmentId
            );
        const reqItem: RoomScheduleRequest = {
          id: `rreq-${crypto.randomUUID().slice(0, 8)}`,
          requestingDepartmentId: cls.departmentId,
          requestedByUserId: actor.id,
          targetDepartmentId: room.departmentId ?? ownerUser?.departmentId ?? '',
          targetOwnerUserId: room.createdByUserId ?? ownerUser?.id ?? null,
          roomId: room.id,
          subjectId: subject.id,
          sectionId: section.id,
          teacherId: teacher.id,
          scheduleSlot: nextSlot,
          color: parsed.data.color ?? cls.color,
          targetClassId: cls.id,
          status: 'pending',
          createdAt: new Date().toISOString(),
        };
        db.roomRequests.unshift(reqItem);
        appendAuditLog(
          db,
          actor,
          'REQUEST_ROOM_SCHEDULE',
          'RoomScheduleRequest',
          reqItem.id,
          `Requested approval to reschedule ${subject.code} (${section.name}) into ${room.name} (${nextSlot})`
        );
        saveDb(db);
        res.status(202).json({
          pendingApproval: true,
          roomRequest: enrichRoomRequest(db, reqItem),
        });
        return;
      }

      cls.subjectId = subject.id;
      cls.sectionId = section.id;
      cls.roomId = room.id;
      cls.teacherId = teacher.id;
      cls.scheduleSlot = nextSlot;
      if (parsed.data.color !== undefined) cls.color = parsed.data.color;

      appendAuditLog(
        db,
        actor,
        'UPDATE_CLASS',
        'ClassAssignment',
        cls.id,
        `Updated schedule ${subject.code} (${section.name}, ${room.name}, ${cls.scheduleSlot}) for ${teacher.fullName}`
      );
      saveDb(db);
      res.json({ pendingApproval: false, classAssignment: cls });
    }
  );

  // Cross-department Room Schedule Approval Requests
  app.get(
    '/api/room-requests',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const actor = req.authUser!;
      const enrich = buildRoomRequestEnricher(db);

      if (actor.role === 'super_admin') {
        const enrichedAll = db.roomRequests.map(enrich);
        res.json({ incoming: enrichedAll, outgoing: enrichedAll });
        return;
      }

      const roomById = new Map(db.rooms.map((rm) => [rm.id, rm]));
      const incoming = db.roomRequests
        .filter((r) => {
          const room = roomById.get(r.roomId);
          if (room) return isRoomOwnedByActor(room, actor);
          if (r.targetOwnerUserId) return r.targetOwnerUserId === actor.id;
          return r.targetDepartmentId === actor.departmentId;
        })
        .map(enrich);

      const outgoing = db.roomRequests
        .filter(
          (r) =>
            r.requestedByUserId === actor.id ||
            r.requestingDepartmentId === actor.departmentId
        )
        .map(enrich);

      res.json({ incoming, outgoing });
    }
  );

  app.post(
    '/api/room-requests/:id/approve',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const actor = req.authUser!;
      const reqItem = db.roomRequests.find((r) => r.id === req.params.id);
      if (!reqItem) {
        res.status(404).json({ error: 'Room approval request not found.' });
        return;
      }
      if (reqItem.status !== 'pending') {
        res.status(400).json({ error: `This request has already been ${reqItem.status}.` });
        return;
      }

      const room = db.rooms.find((r) => r.id === reqItem.roomId);
      const canReview =
        actor.role === 'super_admin' ||
        (room
          ? isRoomOwnedByActor(room, actor)
          : reqItem.targetOwnerUserId
            ? reqItem.targetOwnerUserId === actor.id
            : reqItem.targetDepartmentId === actor.departmentId);

      if (!canReview) {
        res.status(403).json({
          error: 'Only the Program Head who created this room can approve this request.',
        });
        return;
      }

      const subject = db.subjects.find((s) => s.id === reqItem.subjectId);
      const section = db.sections.find((s) => s.id === reqItem.sectionId);
      const teacher = db.users.find((u) => u.id === reqItem.teacherId && u.role === 'teacher');
      if (!room || !subject || !section || !teacher || !teacher.active) {
        res.status(400).json({
          error: 'Referenced room, subject, section, or active instructor is no longer available.',
        });
        return;
      }

      const ignoreClassId = reqItem.targetClassId ?? null;
      const targetTermClass = ignoreClassId
        ? db.classes.find((c) => c.id === ignoreClassId)
        : null;
      const activeApprovalClasses = db.classes.filter((c) =>
        isInActiveTerm(c, targetTermClass ?? db.settings)
      );

      const roomConflict = activeApprovalClasses.find(
        (c) =>
          c.id !== ignoreClassId &&
          c.roomId === room.id &&
          schedulesOverlap(c.scheduleSlot, reqItem.scheduleSlot)
      );
      if (roomConflict) {
        res.status(409).json({
          error: `${room.name} is already occupied during "${reqItem.scheduleSlot}" (${roomConflict.scheduleSlot}).`,
        });
        return;
      }

      const teacherConflict = activeApprovalClasses.find(
        (c) =>
          c.id !== ignoreClassId &&
          c.teacherId === teacher.id &&
          schedulesOverlap(c.scheduleSlot, reqItem.scheduleSlot)
      );
      if (teacherConflict) {
        res.status(409).json({
          error: `${teacher.fullName} already has a class during "${reqItem.scheduleSlot}" (${teacherConflict.scheduleSlot}).`,
        });
        return;
      }

      let classAssignment;
      if (reqItem.targetClassId) {
        const existing = db.classes.find((c) => c.id === reqItem.targetClassId);
        if (!existing) {
          res.status(404).json({ error: 'Original class schedule no longer exists.' });
          return;
        }
        existing.subjectId = subject.id;
        existing.sectionId = section.id;
        existing.roomId = room.id;
        existing.teacherId = teacher.id;
        existing.scheduleSlot = reqItem.scheduleSlot;
        if (reqItem.color !== undefined) existing.color = reqItem.color;
        classAssignment = existing;
      } else {
        const reqDept =
          db.departments.find((d) => d.id === reqItem.requestingDepartmentId) ?? null;
        const reqDeptWeights = resolveDepartmentWeights(reqDept, db.settings);
        classAssignment = {
          id: `cls-${crypto.randomUUID().slice(0, 8)}`,
          departmentId: reqItem.requestingDepartmentId,
          subjectId: subject.id,
          sectionId: section.id,
          roomId: room.id,
          scheduleSlot: reqItem.scheduleSlot,
          teacherId: teacher.id,
          color: reqItem.color,
          academicYear: db.settings.academicYear,
          semester: db.settings.semester,
          componentWeights: reqDeptWeights.componentWeights,
          periodWeights: reqDeptWeights.periodWeights,
          periodMaxScores: {
            Prelim: { ...DEFAULT_PERIOD_MAX },
            Premid: { ...DEFAULT_PERIOD_MAX },
            Midterm: { ...DEFAULT_PERIOD_MAX },
            Prefinal: { ...DEFAULT_PERIOD_MAX },
            Final: { ...DEFAULT_PERIOD_MAX },
          },
          releases: {
            Prelim: false,
            Premid: false,
            Midterm: false,
            Prefinal: false,
            Final: false,
          },
        };
        db.classes.push(classAssignment);
      }

      reqItem.status = 'approved';
      reqItem.reviewedAt = new Date().toISOString();
      reqItem.reviewedByUserId = actor.id;

      appendAuditLog(
        db,
        actor,
        'APPROVE_ROOM_REQUEST',
        'ClassAssignment',
        classAssignment.id,
        `Approved room request for ${subject.code} (${section.name}, ${room.name}, ${reqItem.scheduleSlot})`
      );
      saveDb(db);
      res.json({
        roomRequest: enrichRoomRequest(db, reqItem),
        classAssignment,
      });
    }
  );

  app.post(
    '/api/room-requests/:id/reject',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          reason: z
            .string()
            .trim()
            .min(1, 'Please include a rejection note explaining why the request is rejected.')
            .max(240),
        })
        .safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error:
            parsed.error.issues[0]?.message ??
            'Please include a rejection note explaining why the request is rejected.',
        });
        return;
      }

      const db = getDb();
      const actor = req.authUser!;
      const reqItem = db.roomRequests.find((r) => r.id === req.params.id);
      if (!reqItem) {
        res.status(404).json({ error: 'Room approval request not found.' });
        return;
      }
      if (reqItem.status !== 'pending') {
        res.status(400).json({ error: `This request has already been ${reqItem.status}.` });
        return;
      }

      const room = db.rooms.find((r) => r.id === reqItem.roomId);
      const canReview =
        actor.role === 'super_admin' ||
        (room
          ? isRoomOwnedByActor(room, actor)
          : reqItem.targetOwnerUserId
            ? reqItem.targetOwnerUserId === actor.id
            : reqItem.targetDepartmentId === actor.departmentId);

      if (!canReview) {
        res.status(403).json({
          error: 'Only the Program Head who created this room can reject this request.',
        });
        return;
      }

      reqItem.status = 'rejected';
      reqItem.rejectionReason = parsed.data.reason;
      reqItem.reviewedAt = new Date().toISOString();
      reqItem.reviewedByUserId = actor.id;

      appendAuditLog(
        db,
        actor,
        'REJECT_ROOM_REQUEST',
        'RoomScheduleRequest',
        reqItem.id,
        `Rejected room request for ${room?.name ?? reqItem.roomId} (${reqItem.scheduleSlot}) — Note: ${reqItem.rejectionReason}`
      );
      saveDb(db);
      res.json({ roomRequest: enrichRoomRequest(db, reqItem) });
    }
  );

  app.delete(
    '/api/room-requests/:id',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const actor = req.authUser!;
      const reqItem = db.roomRequests.find((r) => r.id === req.params.id);
      if (!reqItem) {
        res.status(404).json({ error: 'Room approval request not found.' });
        return;
      }
      if (
        actor.role === 'program_head' &&
        reqItem.requestedByUserId !== actor.id &&
        reqItem.requestingDepartmentId !== actor.departmentId
      ) {
        res.status(403).json({ error: 'You can only cancel your own department requests.' });
        return;
      }
      if (reqItem.status !== 'pending') {
        res.status(400).json({ error: 'Only pending requests can be cancelled.' });
        return;
      }
      db.roomRequests = db.roomRequests.filter((r) => r.id !== reqItem.id);
      appendAuditLog(
        db,
        actor,
        'CANCEL_ROOM_REQUEST',
        'RoomScheduleRequest',
        reqItem.id,
        `Cancelled pending room request (${reqItem.scheduleSlot})`
      );
      saveDb(db);
      res.json({ ok: true });
    }
  );

  app.delete(
    '/api/classes/:id',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class schedule not found.' });
        return;
      }
      const actor = req.authUser!;
      if (actor.role === 'program_head' && cls.departmentId !== actor.departmentId) {
        res.status(403).json({ error: 'Access denied outside your department.' });
        return;
      }

      const subject = db.subjects.find((s) => s.id === cls.subjectId);
      const section = db.sections.find((s) => s.id === cls.sectionId);

      const actIds = new Set(db.activities.filter((a) => a.classId === cls.id).map((a) => a.id));
      const sesIds = new Set(
        db.attendanceSessions.filter((s) => s.classId === cls.id).map((s) => s.id)
      );

      appendAuditLog(
        db,
        actor,
        'DELETE_CLASS',
        'ClassAssignment',
        cls.id,
        `Removed scheduled class ${subject?.code ?? cls.subjectId} (${section?.name ?? cls.sectionId}, ${cls.scheduleSlot})`
      );

      const chkIds = new Set(db.checklists.filter((ch) => ch.classId === cls.id).map((ch) => ch.id));

      db.classes = db.classes.filter((c) => c.id !== cls.id);
      db.enrollments = db.enrollments.filter((e) => e.classId !== cls.id);
      db.grades = db.grades.filter((g) => g.classId !== cls.id);
      db.incRecords = db.incRecords.filter((r) => r.classId !== cls.id);
      db.checklists = db.checklists.filter((ch) => ch.classId !== cls.id);
      db.checklistEntries = db.checklistEntries.filter((ce) => !chkIds.has(ce.checklistId));
      db.activities = db.activities.filter((a) => a.classId !== cls.id);
      db.activityScores = db.activityScores.filter((s) => !actIds.has(s.activityId));
      db.attendanceSessions = db.attendanceSessions.filter((s) => s.classId !== cls.id);
      db.attendanceRecords = db.attendanceRecords.filter((r) => !sesIds.has(r.sessionId));
      saveDb(db);
      res.json({ ok: true });
    }
  );

  // Class Detail (strict role + student grade release redaction)
  app.get('/api/classes/:id/detail', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const cls = db.classes.find((c) => c.id === req.params.id);
    if (!cls) {
      res.status(404).json({ error: 'Class not found.' });
      return;
    }

    const actor = req.authUser!;
    if (actor.role === 'program_head' && cls.departmentId !== actor.departmentId) {
      res.status(403).json({ error: 'Access denied outside your department.' });
      return;
    }
    if (actor.role === 'teacher' && cls.teacherId !== actor.id) {
      res.status(403).json({ error: 'You can only view classes assigned to you.' });
      return;
    }

    const isStudent = actor.role === 'student';
    const myEnrollment = isStudent
      ? db.enrollments.find((e) => e.classId === cls.id && e.studentId === actor.id)
      : null;

    if (isStudent && !myEnrollment) {
      res.status(403).json({ error: 'You are not enrolled in this class.' });
      return;
    }

    const enrollments = isStudent
      ? [myEnrollment!]
      : db.enrollments
          .filter((e) => e.classId === cls.id)
          .sort((a, b) => a.masterlistNo - b.masterlistNo);

    const studentIds = new Set(enrollments.map((e) => e.studentId));
    const students = db.users.filter((u) => studentIds.has(u.id)).map(toPublicUser);

    let grades = db.grades.filter((g) => g.classId === cls.id && studentIds.has(g.studentId));
    let activities = db.activities.filter((a) => a.classId === cls.id);
    const activityIds = new Set(activities.map((a) => a.id));
    let activityScores = db.activityScores.filter(
      (s) => activityIds.has(s.activityId) && studentIds.has(s.studentId)
    );

    const sessions = db.attendanceSessions
      .filter((s) => s.classId === cls.id)
      .sort((a, b) => a.date.localeCompare(b.date));
    const sessionIds = new Set(sessions.map((s) => s.id));
    const attendanceRecords = db.attendanceRecords.filter(
      (r) => sessionIds.has(r.sessionId) && studentIds.has(r.studentId)
    );

    let incRecords = db.incRecords.filter(
      (r) => r.classId === cls.id && studentIds.has(r.studentId)
    );
    let checklists = db.checklists.filter((ch) => ch.classId === cls.id);
    const checklistIds = new Set(checklists.map((ch) => ch.id));
    let checklistEntries = db.checklistEntries.filter(
      (ce) => checklistIds.has(ce.checklistId) && studentIds.has(ce.studentId)
    );

    let myPermits: PeriodPermits | undefined;
    if (isStudent) {
      const myInc = incRecords.find((r) => r.studentId === actor.id) ?? null;
      const resolvedMyPermits = resolveIncPermits(myInc);
      myPermits = resolvedMyPermits;

      // Server-side redaction: students can only view grades/activities for periods
      // that are BOTH released by the teacher AND checked in Checklist Permits.
      const allowedPeriods = new Set(
        GRADING_PERIODS.filter(
          (p) => cls.releases[p] === true && resolvedMyPermits[p] === true
        )
      );
      grades = grades.filter((g) => allowedPeriods.has(g.period));
      activities = activities.filter((a) => allowedPeriods.has(a.period));
      const allowedActIds = new Set(activities.map((a) => a.id));
      activityScores = activityScores.filter((s) => allowedActIds.has(s.activityId));
      // Hide INC/final adjustment until Final is released AND all Prelim-Final permits are checked
      if (!cls.releases.Final || !areAllPeriodPermitsChecked(resolvedMyPermits)) {
        incRecords = [];
      }
      checklists = checklists.filter(
        (ch) =>
          ch.hasPoints &&
          ch.maxPoints > 0 &&
          (ch.period === 'All'
            ? allowedPeriods.size > 0
            : allowedPeriods.has(ch.period))
      );
      const allowedChecklistIds = new Set(checklists.map((ch) => ch.id));
      checklistEntries = checklistEntries.filter(
        (ce) => ce.studentId === actor.id && allowedChecklistIds.has(ce.checklistId)
      );
    }

    res.json({
      classAssignment: cls,
      department: db.departments.find((d) => d.id === cls.departmentId) ?? null,
      departments: db.departments,
      subject: db.subjects.find((s) => s.id === cls.subjectId) ?? null,
      section: db.sections.find((s) => s.id === cls.sectionId) ?? null,
      room: db.rooms.find((r) => r.id === cls.roomId) ?? null,
      teacher: (() => {
        const t = db.users.find((u) => u.id === cls.teacherId);
        return t ? toPublicUser(t) : null;
      })(),
      enrollments,
      students,
      grades,
      incRecords,
      ...(myPermits ? { myPermits } : {}),
      checklists,
      checklistEntries,
      activities,
      activityScores,
      sessions,
      attendanceRecords,
      passingGrade: db.settings.passingGrade,
    });
  });

  // Roster Management (Teacher, Program Head, Super Admin)
  app.post(
    '/api/classes/:id/roster',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          studentId: z.string().optional(),
          identifier: z.string().optional(),
        })
        .safeParse(req.body);
      if (!parsed.success || (!parsed.data.studentId && !parsed.data.identifier)) {
        res.status(400).json({ error: 'Student selection or Student ID is required.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (!ensureClassManageAccess(req.authUser!, cls.teacherId, cls.departmentId)) {
        res.status(403).json({ error: 'Not authorized to manage this class roster.' });
        return;
      }

      const student = db.users.find(
        (u) =>
          u.role === 'student' &&
          (parsed.data.studentId
            ? u.id === parsed.data.studentId
            : u.identifier.toLowerCase() === parsed.data.identifier!.trim().toLowerCase())
      );
      if (!student) {
        res.status(404).json({ error: 'Matching student account not found.' });
        return;
      }

      const subject = db.subjects.find((s) => s.id === cls.subjectId) ?? null;
      const section = db.sections.find((s) => s.id === cls.sectionId) ?? null;
      const eligibilityCtx = {
        classDepartmentId: cls.departmentId,
        sectionDepartmentId: section?.departmentId ?? null,
        subject,
      };
      if (!isStudentEligibleForClass(student, eligibilityCtx)) {
        const scope = describeClassCourseScope(eligibilityCtx, db.departments);
        const stuDeptCode =
          db.departments.find((d) => d.id === student.departmentId)?.code ?? 'another course';
        res.status(403).json({
          error: `${subject?.code ?? 'This subject'} does not allow ${stuDeptCode} students. Eligible course(s): ${scope.allowedCodes.join(', ')}.`,
        });
        return;
      }

      const existingEnrollment = db.enrollments.find(
        (e) => e.classId === cls.id && e.studentId === student.id
      );
      if (existingEnrollment) {
        const existingInc = db.incRecords.find(
          (r) => r.classId === cls.id && r.studentId === student.id
        );
        if (isEnrollmentDropped(existingEnrollment, existingInc)) {
          res.status(409).json({
            error: `${student.fullName} was dropped from this class. Use Reinstate in the Roster tab to re-enroll.`,
          });
          return;
        }
        res.status(409).json({ error: `${student.fullName} is already in this class roster.` });
        return;
      }

      const maxNo = db.enrollments
        .filter((e) => e.classId === cls.id)
        .reduce((max, e) => Math.max(max, e.masterlistNo), 0);

      const enrollment = {
        id: `enr-${crypto.randomUUID().slice(0, 8)}`,
        classId: cls.id,
        studentId: student.id,
        masterlistNo: maxNo + 1,
        enrolledAt: new Date().toISOString(),
      };
      db.enrollments.push(enrollment);
      for (const period of GRADING_PERIODS) {
        if (
          !db.grades.some(
            (g) => g.classId === cls.id && g.studentId === student.id && g.period === period
          )
        ) {
          db.grades.push({
            id: `grd-${cls.id}-${student.id}-${period}`,
            classId: cls.id,
            studentId: student.id,
            period,
            qaScore: 0,
            profScore: 0,
            attScore: 0,
            attitudeScore: 0,
            examScore: 0,
            adjustment: 0,
            updatedAt: new Date().toISOString(),
          });
        }
      }
      if (!db.incRecords.some((r) => r.classId === cls.id && r.studentId === student.id)) {
        db.incRecords.push({
          classId: cls.id,
          studentId: student.id,
          permit: false,
          permits: { Prelim: false, Premid: false, Midterm: false, Prefinal: false, Final: false },
          incStatus: DEFAULT_INC_STATUS,
          completionStatus: false,
          dateComplied: '',
          finalAdjustment: 0,
        });
      }

      appendAuditLog(
        db,
        req.authUser!,
        'ENROLL_STUDENT',
        'ClassEnrollment',
        cls.id,
        `Added ${student.fullName} (${student.identifier}) to class ${cls.id}`
      );
      saveDb(db);
      res.status(201).json({ enrollment, student: toPublicUser(student) });
    }
  );

  app.post(
    '/api/classes/:id/roster/bulk-import',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          rows: z
            .array(
              z.object({
                identifier: z.string().trim().min(1),
                fullName: z.string().trim().optional(),
                email: z.string().trim().optional(),
                rfid: z.string().trim().max(64).nullable().optional(),
              })
            )
            .min(1)
            .max(300),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid roster import rows.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (!ensureClassManageAccess(req.authUser!, cls.teacherId, cls.departmentId)) {
        res.status(403).json({ error: 'Not authorized to manage this class roster.' });
        return;
      }

      const subject = db.subjects.find((s) => s.id === cls.subjectId) ?? null;
      const section = db.sections.find((s) => s.id === cls.sectionId) ?? null;
      const eligibilityCtx = {
        classDepartmentId: cls.departmentId,
        sectionDepartmentId: section?.departmentId ?? null,
        subject,
      };
      const scope = describeClassCourseScope(eligibilityCtx, db.departments);

      const deptById = new Map(db.departments.map((d) => [d.id, d]));
      const studentByIdentifier = new Map<string, StoredUser>();
      const userByRfid = new Map<string, StoredUser>();
      for (const u of db.users) {
        if (u.role === 'student') {
          studentByIdentifier.set(u.identifier.toLowerCase(), u);
        }
        if (u.rfid) {
          userByRfid.set(u.rfid.toLowerCase(), u);
        }
      }

      let maxNo = 0;
      const enrolledStudentIds = new Set<string>();
      for (const e of db.enrollments) {
        if (e.classId !== cls.id) continue;
        enrolledStudentIds.add(e.studentId);
        if (e.masterlistNo > maxNo) maxNo = e.masterlistNo;
      }
      let nextNo = maxNo + 1;

      const existingGradeKeys = new Set<string>();
      for (const g of db.grades) {
        if (g.classId === cls.id) {
          existingGradeKeys.add(`${g.studentId}::${g.period}`);
        }
      }

      const existingIncStudentIds = new Set<string>();
      for (const r of db.incRecords) {
        if (r.classId === cls.id) {
          existingIncStudentIds.add(r.studentId);
        }
      }

      const added: UserAccount[] = [];
      const rfidUpdated: UserAccount[] = [];
      const skipped: Array<{ identifier: string; reason: string }> = [];

      for (const row of parsed.data.rows) {
        const student = studentByIdentifier.get(row.identifier.toLowerCase());
        if (!student) {
          skipped.push({
            identifier: row.identifier,
            reason: 'No student account found with this Student ID',
          });
          continue;
        }
        if (!isStudentEligibleForClass(student, eligibilityCtx)) {
          const stuDeptCode =
            (student.departmentId ? deptById.get(student.departmentId)?.code : undefined) ??
            'other course';
          skipped.push({
            identifier: row.identifier,
            reason: `Course restriction (${stuDeptCode} not allowed; ${scope.allowedCodes.join(', ')} only)`,
          });
          continue;
        }

        const nextRfid = normalizeRfid(row.rfid);
        if (nextRfid) {
          const rfidConflict = userByRfid.get(nextRfid.toLowerCase());
          if (rfidConflict && rfidConflict.id !== student.id) {
            skipped.push({
              identifier: row.identifier,
              reason: `RFID "${nextRfid}" is already assigned to ${rfidConflict.identifier}`,
            });
            continue;
          }
        }

        const alreadyEnrolled = enrolledStudentIds.has(student.id);

        if (alreadyEnrolled) {
          if (nextRfid && (student.rfid ?? '').toLowerCase() !== nextRfid.toLowerCase()) {
            if (student.rfid) userByRfid.delete(student.rfid.toLowerCase());
            student.rfid = nextRfid;
            userByRfid.set(nextRfid.toLowerCase(), student);
            rfidUpdated.push(toPublicUser(student));
          } else {
            skipped.push({ identifier: row.identifier, reason: 'Already enrolled' });
          }
          continue;
        }

        if (nextRfid && (student.rfid ?? '').toLowerCase() !== nextRfid.toLowerCase()) {
          if (student.rfid) userByRfid.delete(student.rfid.toLowerCase());
          student.rfid = nextRfid;
          userByRfid.set(nextRfid.toLowerCase(), student);
          rfidUpdated.push(toPublicUser(student));
        }

        const nowIso = new Date().toISOString();
        db.enrollments.push({
          id: `enr-${crypto.randomUUID().slice(0, 8)}`,
          classId: cls.id,
          studentId: student.id,
          masterlistNo: nextNo++,
          enrolledAt: nowIso,
        });
        enrolledStudentIds.add(student.id);

        for (const period of GRADING_PERIODS) {
          const gradeKey = `${student.id}::${period}`;
          if (!existingGradeKeys.has(gradeKey)) {
            existingGradeKeys.add(gradeKey);
            db.grades.push({
              id: `grd-${cls.id}-${student.id}-${period}`,
              classId: cls.id,
              studentId: student.id,
              period,
              qaScore: 0,
              profScore: 0,
              attScore: 0,
              attitudeScore: 0,
              examScore: 0,
              adjustment: 0,
              updatedAt: nowIso,
            });
          }
        }
        if (!existingIncStudentIds.has(student.id)) {
          existingIncStudentIds.add(student.id);
          db.incRecords.push({
            classId: cls.id,
            studentId: student.id,
            permit: false,
            permits: { Prelim: false, Premid: false, Midterm: false, Prefinal: false, Final: false },
            incStatus: DEFAULT_INC_STATUS,
            completionStatus: false,
            dateComplied: '',
            finalAdjustment: 0,
          });
        }
        added.push(toPublicUser(student));
      }

      appendAuditLog(
        db,
        req.authUser!,
        'BULK_ENROLL_STUDENTS',
        'ClassEnrollment',
        cls.id,
        `Bulk enrolled ${added.length} student(s) into class ${cls.id}; updated RFID for ${rfidUpdated.length} student(s); skipped ${skipped.length}`
      );
      saveDb(db);
      res.status(201).json({ added, rfidUpdated, skipped });
    }
  );

  app.delete(
    '/api/classes/:id/roster/:studentId',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (!ensureClassManageAccess(req.authUser!, cls.teacherId, cls.departmentId)) {
        res.status(403).json({ error: 'Not authorized to manage this class roster.' });
        return;
      }
      const studentId = req.params.studentId;
      const before = db.enrollments.length;
      db.enrollments = db.enrollments.filter(
        (e) => !(e.classId === cls.id && e.studentId === studentId)
      );
      if (db.enrollments.length === before) {
        res.status(404).json({ error: 'Enrollment not found.' });
        return;
      }

      const classChecklistIds = new Set(
        db.checklists.filter((ch) => ch.classId === cls.id).map((ch) => ch.id)
      );
      const classActivityIds = new Set(
        db.activities.filter((a) => a.classId === cls.id).map((a) => a.id)
      );
      const classSessionIds = new Set(
        db.attendanceSessions.filter((s) => s.classId === cls.id).map((s) => s.id)
      );

      db.grades = db.grades.filter(
        (g) => !(g.classId === cls.id && g.studentId === studentId)
      );
      db.incRecords = db.incRecords.filter(
        (r) => !(r.classId === cls.id && r.studentId === studentId)
      );
      db.checklistEntries = db.checklistEntries.filter(
        (ce) => !(classChecklistIds.has(ce.checklistId) && ce.studentId === studentId)
      );
      db.activityScores = db.activityScores.filter(
        (s) => !(classActivityIds.has(s.activityId) && s.studentId === studentId)
      );
      db.attendanceRecords = db.attendanceRecords.filter(
        (r) => !(classSessionIds.has(r.sessionId) && r.studentId === studentId)
      );

      saveDb(db);
      res.json({ ok: true });
    }
  );

  // Drop a student from a class (preserves academic records & sets INC status to DROPPED)
  app.post(
    '/api/classes/:id/roster/:studentId/drop',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          reason: z.string().trim().max(240).optional(),
        })
        .safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Drop reason must be 240 characters or fewer.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (!ensureClassManageAccess(req.authUser!, cls.teacherId, cls.departmentId)) {
        res.status(403).json({ error: 'Not authorized to manage this class roster.' });
        return;
      }

      const enrollment = db.enrollments.find(
        (e) => e.classId === cls.id && e.studentId === req.params.studentId
      );
      if (!enrollment) {
        res.status(404).json({ error: 'Student enrollment not found in this class.' });
        return;
      }

      const existingInc = db.incRecords.find(
        (r) => r.classId === cls.id && r.studentId === req.params.studentId
      );
      if (isEnrollmentDropped(enrollment, existingInc)) {
        res.status(409).json({ error: 'This student has already been dropped from this class.' });
        return;
      }

      const now = new Date().toISOString();
      const reason = parsed.data.reason?.trim() || 'Officially dropped by instructor';
      enrollment.status = 'dropped';
      enrollment.droppedAt = now;
      enrollment.dropReason = reason;
      enrollment.droppedByUserId = req.authUser!.id;

      if (existingInc) {
        existingInc.incStatus = 'DROPPED';
      } else {
        db.incRecords.push({
          classId: cls.id,
          studentId: req.params.studentId,
          permit: false,
          permits: { Prelim: false, Premid: false, Midterm: false, Prefinal: false, Final: false },
          incStatus: 'DROPPED',
          completionStatus: false,
          dateComplied: '',
          finalAdjustment: 0,
        });
      }

      const student = db.users.find((u) => u.id === req.params.studentId);
      const subject = db.subjects.find((s) => s.id === cls.subjectId);
      const section = db.sections.find((s) => s.id === cls.sectionId);
      appendAuditLog(
        db,
        req.authUser!,
        'DROP_STUDENT',
        'ClassEnrollment',
        cls.id,
        `Dropped ${student?.fullName ?? req.params.studentId} (${student?.identifier ?? ''}) from ${subject?.code ?? cls.subjectId} (${section?.name ?? cls.sectionId}) — ${reason}`
      );
      saveDb(db);
      res.json({
        enrollment,
        incRecords: db.incRecords.filter((r) => r.classId === cls.id),
      });
    }
  );

  // Reinstate a previously dropped student back to active enrollment in a class
  app.post(
    '/api/classes/:id/roster/:studentId/reinstate',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (!ensureClassManageAccess(req.authUser!, cls.teacherId, cls.departmentId)) {
        res.status(403).json({ error: 'Not authorized to manage this class roster.' });
        return;
      }

      const enrollment = db.enrollments.find(
        (e) => e.classId === cls.id && e.studentId === req.params.studentId
      );
      if (!enrollment) {
        res.status(404).json({ error: 'Student enrollment not found in this class.' });
        return;
      }

      const existingInc = db.incRecords.find(
        (r) => r.classId === cls.id && r.studentId === req.params.studentId
      );
      if (!isEnrollmentDropped(enrollment, existingInc)) {
        res.status(409).json({ error: 'This student is already active in this class roster.' });
        return;
      }

      enrollment.status = 'active';
      delete enrollment.droppedAt;
      delete enrollment.dropReason;
      delete enrollment.droppedByUserId;

      if (existingInc) {
        const permits = resolveIncPermits(existingInc);
        const classChecklists = db.checklists.filter((ch) => ch.classId === cls.id);
        const classChecklistIds = new Set(classChecklists.map((ch) => ch.id));
        const semestralRemarks = computeClassStudentSemestralRemarks({
          classAssignment: cls,
          studentId: req.params.studentId,
          grades: db.grades.filter((g) => g.classId === cls.id),
          checklists: classChecklists,
          checklistEntries: db.checklistEntries.filter((ce) =>
            classChecklistIds.has(ce.checklistId)
          ),
          finalAdjustment: existingInc.finalAdjustment,
          passingGrade: db.settings.passingGrade,
        });
        existingInc.incStatus = resolveAutoStatusFromPermits({
          permits,
          semestralRemarks,
          currentStatus: DEFAULT_INC_STATUS,
        });
      }

      const student = db.users.find((u) => u.id === req.params.studentId);
      const subject = db.subjects.find((s) => s.id === cls.subjectId);
      const section = db.sections.find((s) => s.id === cls.sectionId);
      appendAuditLog(
        db,
        req.authUser!,
        'REINSTATE_STUDENT',
        'ClassEnrollment',
        cls.id,
        `Reinstated ${student?.fullName ?? req.params.studentId} (${student?.identifier ?? ''}) into ${subject?.code ?? cls.subjectId} (${section?.name ?? cls.sectionId})`
      );
      saveDb(db);
      res.json({
        enrollment,
        incRecords: db.incRecords.filter((r) => r.classId === cls.id),
      });
    }
  );

  // Class Weights & Max Score Configuration
  app.put(
    '/api/classes/:id/config',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      const maxConfigSchema = z.object({
        qaMax: z.number().min(0).max(1000),
        profMax: z.number().min(0).max(1000),
        attMax: z.number().min(0).max(1000),
        attitudeMax: z.number().min(0).max(1000),
        examMax: z.number().min(0).max(1000),
      });
      const parsed = z
        .object({
          componentWeights: z.object({
            qa: z.number().min(0).max(100),
            attendance: z.number().min(0).max(100),
            exam: z.number().min(0).max(100),
          }),
          periodWeights: z.object({
            Prelim: z.number().min(0).max(100),
            Premid: z.number().min(0).max(100),
            Midterm: z.number().min(0).max(100),
            Prefinal: z.number().min(0).max(100),
            Final: z.number().min(0).max(100),
          }),
          periodMaxScores: z.object({
            Prelim: maxConfigSchema,
            Premid: maxConfigSchema,
            Midterm: maxConfigSchema,
            Prefinal: maxConfigSchema,
            Final: maxConfigSchema,
          }),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid class weight or max score configuration.' });
        return;
      }
      const { componentWeights: cw, periodWeights: pw } = parsed.data;
      if (!validateWeightsSum([cw.qa, cw.attendance, cw.exam])) {
        res.status(400).json({ error: 'Component weights must sum to exactly 100%.' });
        return;
      }
      if (!validateWeightsSum(GRADING_PERIODS.map((p) => pw[p]))) {
        res.status(400).json({ error: 'Grading period weights must sum to exactly 100%.' });
        return;
      }

      const db = getDb();
      const actor = req.authUser!;
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (actor.role === 'program_head' && cls.departmentId !== actor.departmentId) {
        res.status(403).json({ error: 'Access denied outside your department.' });
        return;
      }
      if (actor.role === 'teacher' && cls.teacherId !== actor.id) {
        res.status(403).json({ error: 'You can only configure classes assigned to you.' });
        return;
      }

      const dept = db.departments.find((d) => d.id === cls.departmentId) ?? null;
      const deptWeights = resolveDepartmentWeights(dept, db.settings);

      if (actor.role === 'teacher') {
        if (!weightsMatch({ componentWeights: cw, periodWeights: pw }, deptWeights)) {
          res.status(403).json({
            error: 'Component and grading period weights are standardized by your department Program Head.',
          });
          return;
        }
        cls.componentWeights = deptWeights.componentWeights;
        cls.periodWeights = deptWeights.periodWeights;
      } else {
        cls.componentWeights = cw;
        cls.periodWeights = pw;
      }

      cls.periodMaxScores = parsed.data.periodMaxScores;
      syncAutoPermitStatusesForClass(db, cls);
      appendAuditLog(
        db,
        actor,
        'UPDATE_CLASS_CONFIG',
        'ClassAssignment',
        cls.id,
        actor.role === 'teacher'
          ? `Updated maximum possible scores for class ${cls.id}`
          : `Updated weights (${cw.qa}/${cw.attendance}/${cw.exam}%) and max scores for class ${cls.id}`
      );
      saveDb(db);
      res.json({ classAssignment: cls });
    }
  );

  // Batch Save Grades (Instructor / Owning Program Head / Super Admin)
  app.put(
    '/api/classes/:id/grades',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          period: PeriodSchema,
          complianceNote: z.string().trim().max(300).optional(),
          updates: z
            .array(
              z.object({
                studentId: z.string().min(1),
                qaScore: z.number().min(0).max(1000),
                profScore: z.number().min(0).max(1000),
                attScore: z.number().min(0).max(1000),
                attitudeScore: z.number().min(0).max(1000),
                examScore: z.number().min(0).max(1000),
                adjustment: z.number().min(-50).max(50),
              })
            )
            .min(1),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid grade update payload.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (!ensureClassManageAccess(req.authUser!, cls.teacherId, cls.departmentId)) {
        res.status(403).json({ error: 'You do not have permission to record grades for this class.' });
        return;
      }

      const enrolledIds = new Set(
        db.enrollments.filter((e) => e.classId === cls.id).map((e) => e.studentId)
      );
      const gradeByStudent = new Map<string, (typeof db.grades)[number]>();
      for (const g of db.grades) {
        if (g.classId === cls.id && g.period === parsed.data.period) {
          gradeByStudent.set(g.studentId, g);
        }
      }
      const now = new Date().toISOString();

      for (const item of parsed.data.updates) {
        if (!enrolledIds.has(item.studentId)) continue;
        const existing = gradeByStudent.get(item.studentId);
        if (existing) {
          existing.qaScore = round2(item.qaScore);
          existing.profScore = round2(item.profScore);
          existing.attScore = round2(item.attScore);
          existing.attitudeScore = round2(item.attitudeScore);
          existing.examScore = round2(item.examScore);
          existing.adjustment = round2(item.adjustment);
          existing.updatedAt = now;
        } else {
          const createdGrade = {
            id: `grd-${cls.id}-${item.studentId}-${parsed.data.period}`,
            classId: cls.id,
            studentId: item.studentId,
            period: parsed.data.period,
            qaScore: round2(item.qaScore),
            profScore: round2(item.profScore),
            attScore: round2(item.attScore),
            attitudeScore: round2(item.attitudeScore),
            examScore: round2(item.examScore),
            adjustment: round2(item.adjustment),
            updatedAt: now,
          };
          db.grades.push(createdGrade);
          gradeByStudent.set(item.studentId, createdGrade);
        }
      }

      syncAutoPermitStatusesForClass(
        db,
        cls,
        parsed.data.updates.map((u) => u.studentId)
      );

      const isPastTerm = !isInActiveTerm(cls, db.settings);
      const singleStudent =
        parsed.data.updates.length === 1
          ? db.users.find((u) => u.id === parsed.data.updates[0].studentId)
          : null;
      const auditDetails =
        isPastTerm || parsed.data.complianceNote
          ? buildHistoricalComplianceAuditDetails({
              isPastTerm,
              classLabel: formatClassAuditLabel(db, cls),
              studentName: singleStudent?.fullName,
              studentIdentifier: singleStudent?.identifier,
              actionSummary: `Updated ${parsed.data.period} grades for ${parsed.data.updates.length} student(s)`,
              complianceNote: parsed.data.complianceNote,
            })
          : `Saved ${parsed.data.period} grades for ${parsed.data.updates.length} student(s)`;

      appendAuditLog(
        db,
        req.authUser!,
        'SAVE_GRADES',
        'StudentPeriodGrade',
        cls.id,
        auditDetails
      );
      saveDb(db);
      res.json({
        grades: db.grades.filter(
          (g) => g.classId === cls.id && g.period === parsed.data.period
        ),
      });
    }
  );

  // Release Grades Toggle
  app.put(
    '/api/classes/:id/releases',
    requireAuth,
    requireRole('super_admin', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          period: PeriodSchema,
          released: z.boolean(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid grade release payload.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (req.authUser!.role === 'teacher' && cls.teacherId !== req.authUser!.id) {
        res.status(403).json({ error: 'Only the assigned teacher can release grades.' });
        return;
      }

      cls.releases[parsed.data.period] = parsed.data.released;
      appendAuditLog(
        db,
        req.authUser!,
        parsed.data.released ? 'RELEASE_GRADES' : 'UNRELEASE_GRADES',
        'GradeRelease',
        cls.id,
        `${parsed.data.released ? 'Released' : 'Hid'} ${parsed.data.period} grades for class ${cls.id}`
      );
      saveDb(db);
      res.json({ releases: cls.releases });
    }
  );

  // INC / Permit Status Update (supports Prelim-to-Final period permits & historical term compliance)
  const PeriodPermitsSchema = z.object({
    Prelim: z.boolean(),
    Premid: z.boolean(),
    Midterm: z.boolean(),
    Prefinal: z.boolean(),
    Final: z.boolean(),
  });

  function handleIncComplianceUpdate(
    req: AuthedRequest,
    res: Response,
    studentIdFromParams?: string
  ): void {
    const parsed = z
      .object({
        studentId: z.string().min(1).optional(),
        permit: z.boolean().optional(),
        permits: PeriodPermitsSchema.optional(),
        incStatus: IncStatusSchema.optional(),
        completionStatus: z.boolean().optional(),
        dateComplied: z.string().trim().max(40).optional(),
        finalAdjustment: z.number().min(-50).max(50).optional(),
        complianceNote: z.string().trim().max(300).optional(),
      })
      .safeParse(req.body);

    const targetStudentId = studentIdFromParams ?? parsed.data?.studentId;
    if (!parsed.success || !targetStudentId) {
      res.status(400).json({ error: 'Invalid permit / status payload.' });
      return;
    }

    const db = getDb();
    const cls = db.classes.find((c) => c.id === req.params.id);
    if (!cls) {
      res.status(404).json({ error: 'Class not found.' });
      return;
    }
    if (!ensureClassManageAccess(req.authUser!, cls.teacherId, cls.departmentId)) {
      res.status(403).json({ error: 'You do not have permission to update permit and status records for this class.' });
      return;
    }

    const matchedEnrollment = db.enrollments.find(
      (e) => e.classId === cls.id && e.studentId === targetStudentId
    );
    if (!matchedEnrollment) {
      res.status(404).json({ error: 'Student is not enrolled in this class.' });
      return;
    }

    const existing = db.incRecords.find(
      (r) => r.classId === cls.id && r.studentId === targetStudentId
    );
    const resolvedPermits = parsed.data.permits
      ? resolveIncPermits({ permit: false, permits: parsed.data.permits })
      : parsed.data.permit !== undefined
        ? resolveIncPermits({ permit: parsed.data.permit })
        : resolveIncPermits(existing);
    const legacyPermit = computeLegacyPermitFlag(resolvedPermits);
    const finalAdjustment = round2(
      parsed.data.finalAdjustment ?? existing?.finalAdjustment ?? 0
    );
    const completionStatus =
      parsed.data.completionStatus ?? existing?.completionStatus ?? false;
    const dateComplied =
      parsed.data.dateComplied ?? existing?.dateComplied ?? '';

    const classChecklists = db.checklists.filter((ch) => ch.classId === cls.id);
    const classChecklistIds = new Set(classChecklists.map((ch) => ch.id));
    const classChecklistEntries =
      classChecklistIds.size > 0
        ? db.checklistEntries.filter((ce) => classChecklistIds.has(ce.checklistId))
        : [];

    const resolvedStatus =
      parsed.data.incStatus ??
      resolveAutoStatusFromPermits({
        permits: resolvedPermits,
        semestralRemarks: computeClassStudentSemestralRemarks({
          classAssignment: cls,
          studentId: targetStudentId,
          grades: db.grades.filter((g) => g.classId === cls.id),
          checklists: classChecklists,
          checklistEntries: classChecklistEntries,
          finalAdjustment,
          passingGrade: db.settings.passingGrade,
        }),
        currentStatus: existing?.incStatus ?? DEFAULT_INC_STATUS,
      });

    if (existing) {
      existing.permit = legacyPermit;
      existing.permits = resolvedPermits;
      existing.incStatus = resolvedStatus;
      existing.completionStatus = completionStatus;
      existing.dateComplied = dateComplied;
      existing.finalAdjustment = finalAdjustment;
    } else {
      db.incRecords.push({
        classId: cls.id,
        studentId: targetStudentId,
        permit: legacyPermit,
        permits: resolvedPermits,
        incStatus: resolvedStatus,
        completionStatus,
        dateComplied,
        finalAdjustment,
      });
    }

    // Keep ClassEnrollment.status synchronized if INC status is explicitly toggled to/from DROPPED
    if (resolvedStatus === 'DROPPED' && matchedEnrollment.status !== 'dropped') {
      matchedEnrollment.status = 'dropped';
      matchedEnrollment.droppedAt = new Date().toISOString();
      matchedEnrollment.droppedByUserId = req.authUser!.id;
    } else if (resolvedStatus !== 'DROPPED' && matchedEnrollment.status === 'dropped') {
      matchedEnrollment.status = 'active';
      delete matchedEnrollment.droppedAt;
      delete matchedEnrollment.dropReason;
      delete matchedEnrollment.droppedByUserId;
    }

    const student = db.users.find((u) => u.id === targetStudentId);
    const isPastTerm = !isInActiveTerm(cls, db.settings);
    const checkedCount = countCheckedPermits(resolvedPermits);
    const summaryParts = [
      `${checkedCount}/5 permits checked`,
      `Status ${resolvedStatus}`,
      completionStatus
        ? `Complied${dateComplied ? ` (${dateComplied})` : ''}`
        : 'Pending compliance',
    ];
    if (finalAdjustment !== 0) {
      summaryParts.push(
        `Final Adj ${finalAdjustment > 0 ? `+${finalAdjustment}` : finalAdjustment}`
      );
    }

    appendAuditLog(
      db,
      req.authUser!,
      'UPDATE_INC_COMPLIANCE',
      'IncRecord',
      cls.id,
      buildHistoricalComplianceAuditDetails({
        isPastTerm,
        classLabel: formatClassAuditLabel(db, cls),
        studentName: student?.fullName ?? targetStudentId,
        studentIdentifier: student?.identifier,
        actionSummary: summaryParts.join(', '),
        complianceNote: parsed.data.complianceNote,
      })
    );

    saveDb(db);
    res.json({
      incRecords: db.incRecords.filter((r) => r.classId === cls.id),
    });
  }

  app.put(
    '/api/classes/:id/inc',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      handleIncComplianceUpdate(req, res);
    }
  );

  app.patch(
    '/api/classes/:id/inc/:studentId',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      handleIncComplianceUpdate(req, res, req.params.studentId);
    }
  );

  // Bulk Toggle Exam Permits for a single Grading Period across enrolled students
  app.put(
    '/api/classes/:id/permits/bulk',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          period: PeriodSchema,
          checked: z.boolean(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid grading period and checked state are required.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (!ensureClassManageAccess(req.authUser!, cls.teacherId, cls.departmentId)) {
        res.status(403).json({ error: 'You do not have permission to update permit records for this class.' });
        return;
      }

      const incByStudent = new Map<string, (typeof db.incRecords)[number]>();
      for (const r of db.incRecords) {
        if (r.classId === cls.id) {
          incByStudent.set(r.studentId, r);
        }
      }
      const enrolledIds = db.enrollments
        .filter((e) => e.classId === cls.id && !isEnrollmentDropped(e, incByStudent.get(e.studentId)))
        .map((e) => e.studentId);
      const gradesByStudent = new Map<string, typeof db.grades>();
      for (const g of db.grades) {
        if (g.classId !== cls.id) continue;
        const list = gradesByStudent.get(g.studentId);
        if (list) list.push(g);
        else gradesByStudent.set(g.studentId, [g]);
      }

      const classChecklists = db.checklists.filter((ch) => ch.classId === cls.id);
      const classChecklistIds = new Set(classChecklists.map((ch) => ch.id));
      const classChecklistEntries =
        classChecklistIds.size > 0
          ? db.checklistEntries.filter((ce) => classChecklistIds.has(ce.checklistId))
          : [];

      for (const studentId of enrolledIds) {
        const existing = incByStudent.get(studentId);
        const permits = resolveIncPermits(existing);
        permits[parsed.data.period] = parsed.data.checked;
        const legacyPermit = computeLegacyPermitFlag(permits);
        const semestralRemarks = computeClassStudentSemestralRemarks({
          classAssignment: cls,
          studentId,
          grades: gradesByStudent.get(studentId) ?? [],
          checklists: classChecklists,
          checklistEntries: classChecklistEntries,
          finalAdjustment: existing?.finalAdjustment ?? 0,
          passingGrade: db.settings.passingGrade,
        });
        const nextStatus = resolveAutoStatusFromPermits({
          permits,
          semestralRemarks,
          currentStatus: existing?.incStatus ?? DEFAULT_INC_STATUS,
        });
        if (existing) {
          existing.permits = permits;
          existing.permit = legacyPermit;
          existing.incStatus = nextStatus;
        } else {
          const createdInc = {
            classId: cls.id,
            studentId,
            permit: legacyPermit,
            permits,
            incStatus: nextStatus,
            completionStatus: false,
            dateComplied: '',
            finalAdjustment: 0,
          };
          db.incRecords.push(createdInc);
          incByStudent.set(studentId, createdInc);
        }
      }

      const isPastTerm = !isInActiveTerm(cls, db.settings);
      appendAuditLog(
        db,
        req.authUser!,
        'BULK_UPDATE_PERMITS',
        'IncRecord',
        cls.id,
        buildHistoricalComplianceAuditDetails({
          isPastTerm,
          classLabel: formatClassAuditLabel(db, cls),
          actionSummary: `${parsed.data.checked ? 'Checked' : 'Unchecked'} ${parsed.data.period} permits for ${enrolledIds.length} active student(s)`,
        })
      );

      saveDb(db);
      res.json({
        incRecords: db.incRecords.filter((r) => r.classId === cls.id),
      });
    }
  );

  // Configurable Custom Class Checklists (Books, Projects, Requirements + Optional Points)
  app.post(
    '/api/classes/:id/checklists',
    requireAuth,
    requireRole('super_admin', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          title: z.string().trim().min(1).max(120),
          description: z.string().trim().max(300).optional(),
          period: z.union([PeriodSchema, z.literal('All')]).optional(),
          hasPoints: z.boolean(),
          maxPoints: z.number().min(0).max(1000).optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Valid checklist title and point settings are required.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (req.authUser!.role === 'teacher' && cls.teacherId !== req.authUser!.id) {
        res.status(403).json({ error: 'Only the assigned teacher can create checklists.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const checklist = {
        id: `chk-${crypto.randomUUID()}`,
        classId: cls.id,
        title: parsed.data.title,
        description: parsed.data.description ?? '',
        period: parsed.data.period ?? ('All' as const),
        hasPoints: parsed.data.hasPoints,
        maxPoints: parsed.data.hasPoints
          ? Math.max(1, round2(parsed.data.maxPoints ?? 10))
          : 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.checklists.push(checklist);
      if (checklist.hasPoints && checklist.maxPoints > 0) {
        syncAutoPermitStatusesForClass(db, cls);
      }

      appendAuditLog(
        db,
        req.authUser!,
        'CREATE_CHECKLIST',
        'ClassAssignment',
        cls.id,
        `Created checklist "${checklist.title}" (${checklist.hasPoints ? `Max ${checklist.maxPoints} pts` : 'Checkoff only'})`
      );

      saveDb(db);
      res.status(201).json({ checklist });
    }
  );

  app.patch(
    '/api/classes/:id/checklists/:checklistId',
    requireAuth,
    requireRole('super_admin', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          title: z.string().trim().min(1).max(120),
          description: z.string().trim().max(300).optional(),
          period: z.union([PeriodSchema, z.literal('All')]),
          hasPoints: z.boolean(),
          maxPoints: z.number().min(0).max(1000).optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Valid checklist configuration is required.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (req.authUser!.role === 'teacher' && cls.teacherId !== req.authUser!.id) {
        res.status(403).json({ error: 'Only the assigned teacher can configure checklists.' });
        return;
      }

      const checklist = db.checklists.find(
        (ch) => ch.id === req.params.checklistId && ch.classId === cls.id
      );
      if (!checklist) {
        res.status(404).json({ error: 'Checklist not found.' });
        return;
      }

      checklist.title = parsed.data.title;
      checklist.description = parsed.data.description ?? '';
      checklist.period = parsed.data.period;
      checklist.hasPoints = parsed.data.hasPoints;
      checklist.maxPoints = parsed.data.hasPoints
        ? Math.max(1, round2(parsed.data.maxPoints ?? 10))
        : 0;
      checklist.updatedAt = new Date().toISOString();

      for (const entry of db.checklistEntries) {
        if (entry.checklistId === checklist.id) {
          entry.points = checklist.hasPoints
            ? clampChecklistPoints(entry.points, checklist.maxPoints)
            : 0;
        }
      }

      syncAutoPermitStatusesForClass(db, cls);
      saveDb(db);
      res.json({ checklist });
    }
  );

  app.delete(
    '/api/classes/:id/checklists/:checklistId',
    requireAuth,
    requireRole('super_admin', 'teacher'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (req.authUser!.role === 'teacher' && cls.teacherId !== req.authUser!.id) {
        res.status(403).json({ error: 'Only the assigned teacher can delete checklists.' });
        return;
      }

      const existing = db.checklists.find(
        (ch) => ch.id === req.params.checklistId && ch.classId === cls.id
      );
      if (!existing) {
        res.status(404).json({ error: 'Checklist not found.' });
        return;
      }

      db.checklists = db.checklists.filter((ch) => ch.id !== existing.id);
      db.checklistEntries = db.checklistEntries.filter((ce) => ce.checklistId !== existing.id);
      if (existing.hasPoints && existing.maxPoints > 0) {
        syncAutoPermitStatusesForClass(db, cls);
      }

      appendAuditLog(
        db,
        req.authUser!,
        'DELETE_CHECKLIST',
        'ClassAssignment',
        cls.id,
        `Deleted checklist "${existing.title}"`
      );

      saveDb(db);
      res.json({ ok: true });
    }
  );

  app.put(
    '/api/classes/:id/checklists/:checklistId/entries',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          complianceNote: z.string().trim().max(300).optional(),
          entries: z
            .array(
              z.object({
                studentId: z.string().min(1),
                checked: z.boolean(),
                points: z.number().min(0).max(1000).optional(),
                note: z.string().max(240).optional(),
              })
            )
            .min(1),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid checklist entries payload.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (!ensureClassManageAccess(req.authUser!, cls.teacherId, cls.departmentId)) {
        res.status(403).json({ error: 'You do not have permission to update checklist entries for this class.' });
        return;
      }

      const checklist = db.checklists.find(
        (ch) => ch.id === req.params.checklistId && ch.classId === cls.id
      );
      if (!checklist) {
        res.status(404).json({ error: 'Checklist not found.' });
        return;
      }

      const enrolledIds = new Set(
        db.enrollments.filter((e) => e.classId === cls.id).map((e) => e.studentId)
      );
      const entryByStudent = new Map<string, (typeof db.checklistEntries)[number]>();
      for (const ce of db.checklistEntries) {
        if (ce.checklistId === checklist.id) {
          entryByStudent.set(ce.studentId, ce);
        }
      }

      const nowIso = new Date().toISOString();
      for (const item of parsed.data.entries) {
        if (!enrolledIds.has(item.studentId)) continue;
        const sanitizedPoints = checklist.hasPoints
          ? clampChecklistPoints(item.points ?? 0, checklist.maxPoints)
          : 0;
        const existing = entryByStudent.get(item.studentId);
        if (existing) {
          existing.checked = item.checked;
          existing.points = sanitizedPoints;
          existing.note = item.note ?? existing.note;
          existing.updatedAt = nowIso;
        } else {
          const createdEntry = {
            checklistId: checklist.id,
            studentId: item.studentId,
            checked: item.checked,
            points: sanitizedPoints,
            note: item.note ?? '',
            updatedAt: nowIso,
          };
          db.checklistEntries.push(createdEntry);
          entryByStudent.set(item.studentId, createdEntry);
        }
      }

      checklist.updatedAt = nowIso;
      if (checklist.hasPoints && checklist.maxPoints > 0) {
        syncAutoPermitStatusesForClass(
          db,
          cls,
          parsed.data.entries.map((item) => item.studentId)
        );
      }

      const isPastTerm = !isInActiveTerm(cls, db.settings);
      if (isPastTerm || parsed.data.complianceNote) {
        const singleStudent =
          parsed.data.entries.length === 1
            ? db.users.find((u) => u.id === parsed.data.entries[0].studentId)
            : null;
        appendAuditLog(
          db,
          req.authUser!,
          'UPDATE_CHECKLIST_ENTRIES',
          'ClassChecklist',
          cls.id,
          buildHistoricalComplianceAuditDetails({
            isPastTerm,
            classLabel: formatClassAuditLabel(db, cls),
            studentName: singleStudent?.fullName,
            studentIdentifier: singleStudent?.identifier,
            actionSummary: `Updated checklist "${checklist.title}" for ${parsed.data.entries.length} student(s)`,
            complianceNote: parsed.data.complianceNote,
          })
        );
      }

      saveDb(db);
      res.json({
        checklistEntries: db.checklistEntries.filter((ce) => ce.checklistId === checklist.id),
      });
    }
  );

  // Helper to sync period component scores from dated activities
  function syncActivitiesIntoPeriod(
    classId: string,
    period: GradingPeriod
  ): void {
    const db = getDb();
    const cls = db.classes.find((c) => c.id === classId);
    if (!cls) return;
    const periodActs = db.activities.filter(
      (a) => a.classId === classId && a.period === period
    );
    if (periodActs.length === 0) return;

    const actIds = new Set(periodActs.map((a) => a.id));
    const scoresByStudent = new Map<string, Map<string, number>>();
    for (const s of db.activityScores) {
      if (!actIds.has(s.activityId)) continue;
      let stuScores = scoresByStudent.get(s.studentId);
      if (!stuScores) {
        stuScores = new Map<string, number>();
        scoresByStudent.set(s.studentId, stuScores);
      }
      stuScores.set(s.activityId, s.score);
    }

    const qaActs = periodActs.filter((a) => a.type === 'Quiz' || a.type === 'Assignment');
    const profActs = periodActs.filter((a) => a.type === 'Professionalism');
    const partActs = periodActs.filter((a) => a.type === 'Participation');
    const examActs = periodActs.filter((a) => a.type === 'Examination');

    const hasQa = qaActs.length > 0;
    const hasProf = profActs.length > 0;
    const hasPart = partActs.length > 0;
    const hasExam = examActs.length > 0;

    if (hasQa) cls.periodMaxScores[period].qaMax = round2(qaActs.reduce((sum, a) => sum + a.maxScore, 0));
    if (hasProf) cls.periodMaxScores[period].profMax = round2(profActs.reduce((sum, a) => sum + a.maxScore, 0));
    if (hasPart) cls.periodMaxScores[period].attitudeMax = round2(partActs.reduce((sum, a) => sum + a.maxScore, 0));
    if (hasExam) cls.periodMaxScores[period].examMax = round2(examActs.reduce((sum, a) => sum + a.maxScore, 0));

    const gradeByStudent = new Map<string, (typeof db.grades)[number]>();
    for (const g of db.grades) {
      if (g.classId === classId && g.period === period) {
        gradeByStudent.set(g.studentId, g);
      }
    }

    const nowIso = new Date().toISOString();
    for (const enr of db.enrollments) {
      if (enr.classId !== classId) continue;
      const gradeRow = gradeByStudent.get(enr.studentId);
      if (!gradeRow) continue;
      const stuScores = scoresByStudent.get(enr.studentId);
      if (hasQa) {
        gradeRow.qaScore = round2(
          qaActs.reduce((sum, a) => sum + (stuScores?.get(a.id) ?? 0), 0)
        );
      }
      if (hasProf) {
        gradeRow.profScore = round2(
          profActs.reduce((sum, a) => sum + (stuScores?.get(a.id) ?? 0), 0)
        );
      }
      if (hasPart) {
        gradeRow.attitudeScore = round2(
          partActs.reduce((sum, a) => sum + (stuScores?.get(a.id) ?? 0), 0)
        );
      }
      if (hasExam) {
        gradeRow.examScore = round2(
          examActs.reduce((sum, a) => sum + (stuScores?.get(a.id) ?? 0), 0)
        );
      }
      gradeRow.updatedAt = nowIso;
    }
    syncAutoPermitStatusesForClass(db, cls);
  }

  // Activities + Scores
  app.post(
    '/api/classes/:id/activities',
    requireAuth,
    requireRole('super_admin', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          period: PeriodSchema,
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          title: z.string().trim().min(2).max(160),
          type: ActivityTypeSchema,
          maxScore: z.number().min(1).max(1000),
          scores: z
            .array(
              z.object({
                studentId: z.string().min(1),
                score: z.number().min(0).max(1000),
              })
            )
            .optional(),
          syncToGradebook: z.boolean().optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Valid activity date, title, type, and max score are required.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (req.authUser!.role === 'teacher' && cls.teacherId !== req.authUser!.id) {
        res.status(403).json({ error: 'Only the assigned teacher can log activities.' });
        return;
      }

      const activity = {
        id: `act-${crypto.randomUUID().slice(0, 8)}`,
        classId: cls.id,
        period: parsed.data.period as GradingPeriod,
        date: parsed.data.date,
        title: parsed.data.title,
        type: parsed.data.type as ActivityType,
        maxScore: round2(parsed.data.maxScore),
        createdAt: new Date().toISOString(),
      };
      db.activities.push(activity);

      const enrolled = db.enrollments.filter((e) => e.classId === cls.id);
      const scoreInputMap = new Map(
        (parsed.data.scores ?? []).map((s) => [s.studentId, s.score])
      );
      for (const enr of enrolled) {
        const val = Math.min(
          activity.maxScore,
          Math.max(0, round2(scoreInputMap.get(enr.studentId) ?? 0))
        );
        db.activityScores.push({
          activityId: activity.id,
          studentId: enr.studentId,
          score: val,
        });
      }

      if (parsed.data.syncToGradebook !== false) {
        syncActivitiesIntoPeriod(cls.id, activity.period);
      }

      appendAuditLog(
        db,
        req.authUser!,
        'LOG_ACTIVITY',
        'Activity',
        activity.id,
        `Logged ${activity.date} ${activity.type} "${activity.title}" (/${activity.maxScore}) in ${activity.period}`
      );
      saveDb(db);
      res.status(201).json({ activity });
    }
  );

  app.put(
    '/api/classes/:id/activities/:activityId/scores',
    requireAuth,
    requireRole('super_admin', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          scores: z
            .array(
              z.object({
                studentId: z.string().min(1),
                score: z.number().min(0).max(1000),
              })
            )
            .min(1),
          syncToGradebook: z.boolean().optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid activity scores payload.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (req.authUser!.role === 'teacher' && cls.teacherId !== req.authUser!.id) {
        res.status(403).json({ error: 'Only the assigned teacher can update activity scores.' });
        return;
      }

      const act = db.activities.find(
        (a) => a.id === req.params.activityId && a.classId === cls.id
      );
      if (!act) {
        res.status(404).json({ error: 'Activity not found.' });
        return;
      }

      const scoreByStudent = new Map<string, (typeof db.activityScores)[number]>();
      for (const s of db.activityScores) {
        if (s.activityId === act.id) {
          scoreByStudent.set(s.studentId, s);
        }
      }

      for (const item of parsed.data.scores) {
        const clamped = Math.min(act.maxScore, Math.max(0, round2(item.score)));
        const existing = scoreByStudent.get(item.studentId);
        if (existing) {
          existing.score = clamped;
        } else {
          const createdScore = { activityId: act.id, studentId: item.studentId, score: clamped };
          db.activityScores.push(createdScore);
          scoreByStudent.set(item.studentId, createdScore);
        }
      }

      if (parsed.data.syncToGradebook !== false) {
        syncActivitiesIntoPeriod(cls.id, act.period);
      }
      saveDb(db);
      res.json({ ok: true });
    }
  );

  // Sync Attendance Sessions -> Gradebook ATT component (only finalized/closed sessions)
  function syncAttendanceIntoPeriod(classId: string, period: GradingPeriod): void {
    const db = getDb();
    const cls = db.classes.find((c) => c.id === classId);
    if (!cls) return;
    const periodSessions = db.attendanceSessions.filter(
      (s) => s.classId === classId && s.period === period && s.status !== 'open'
    );
    if (periodSessions.length === 0) return;

    cls.periodMaxScores[period].attMax = periodSessions.length;
    const incByStu = new Map<string, (typeof db.incRecords)[number]>();
    for (const r of db.incRecords) {
      if (r.classId === classId) incByStu.set(r.studentId, r);
    }
    const periodSessionIds = new Set(periodSessions.map((s) => s.id));
    const recordsByStudent = new Map<string, typeof db.attendanceRecords>();
    for (const rec of db.attendanceRecords) {
      if (!periodSessionIds.has(rec.sessionId)) continue;
      const list = recordsByStudent.get(rec.studentId);
      if (list) list.push(rec);
      else recordsByStudent.set(rec.studentId, [rec]);
    }
    const gradeByStudent = new Map<string, (typeof db.grades)[number]>();
    for (const g of db.grades) {
      if (g.classId === classId && g.period === period) {
        gradeByStudent.set(g.studentId, g);
      }
    }

    const nowIso = new Date().toISOString();
    for (const enr of db.enrollments) {
      if (enr.classId !== classId || isEnrollmentDropped(enr, incByStu.get(enr.studentId))) {
        continue;
      }
      const summary = computeAttendanceSummaryForStudent(
        periodSessions,
        recordsByStudent.get(enr.studentId) ?? [],
        enr.studentId
      );
      const gradeRow = gradeByStudent.get(enr.studentId);
      if (gradeRow) {
        gradeRow.attScore = summary.points;
        gradeRow.updatedAt = nowIso;
      }
    }
    syncAutoPermitStatusesForClass(db, cls);
  }

  app.post(
    '/api/classes/:id/attendance',
    requireAuth,
    requireRole('super_admin', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          period: PeriodSchema,
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          topic: z.string().trim().min(2).max(160),
          mode: z.enum(['start', 'record']).optional(),
          records: z
            .array(
              z.object({
                studentId: z.string().min(1),
                status: AttendanceStatusSchema,
              })
            )
            .optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid session date, period, and topic are required.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (req.authUser!.role === 'teacher' && cls.teacherId !== req.authUser!.id) {
        res.status(403).json({ error: 'Only the assigned teacher can launch attendance sessions.' });
        return;
      }

      const now = new Date().toISOString();
      const startLive = parsed.data.mode === 'start' || !parsed.data.records;

      const session: AttendanceSession = {
        id: `ses-${crypto.randomUUID().slice(0, 8)}`,
        classId: cls.id,
        period: parsed.data.period as GradingPeriod,
        date: parsed.data.date,
        topic: parsed.data.topic,
        status: startLive ? 'open' : 'closed',
        startedAt: now,
        closedAt: startLive ? null : now,
        createdAt: now,
      };
      db.attendanceSessions.push(session);

      if (!startLive && parsed.data.records) {
        const incByStu = new Map(
          db.incRecords.filter((r) => r.classId === cls.id).map((r) => [r.studentId, r])
        );
        const enrolled = db.enrollments.filter(
          (e) => e.classId === cls.id && !isEnrollmentDropped(e, incByStu.get(e.studentId))
        );
        const recMap = new Map(
          parsed.data.records.map((r) => [r.studentId, r.status])
        );
        for (const enr of enrolled) {
          db.attendanceRecords.push({
            sessionId: session.id,
            studentId: enr.studentId,
            status: (recMap.get(enr.studentId) ?? 'Present') as AttendanceStatus,
            recordedVia: 'manual',
            recordedAt: now,
          });
        }
        syncAttendanceIntoPeriod(cls.id, session.period);
      }

      saveDb(db);
      res.status(201).json({ session });
    }
  );

  app.post(
    '/api/classes/:id/attendance/:sessionId/scan',
    requireAuth,
    requireRole('super_admin', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          code: z.string().trim().min(1).max(64),
          status: z.enum(['Present', 'Late']).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Scan or enter a valid RFID UID or Student ID.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (req.authUser!.role === 'teacher' && cls.teacherId !== req.authUser!.id) {
        res.status(403).json({ error: 'Only the assigned teacher can record RFID scans.' });
        return;
      }

      const session = db.attendanceSessions.find(
        (s) => s.id === req.params.sessionId && s.classId === cls.id
      );
      if (!session) {
        res.status(404).json({ error: 'Attendance session not found.' });
        return;
      }
      if (session.status !== 'open') {
        res.status(409).json({
          error: 'This attendance session is closed. Reopen the session to record RFID scans.',
        });
        return;
      }

      const classEnrollments = db.enrollments.filter((e) => e.classId === cls.id);
      const incByStu = new Map(
        db.incRecords.filter((r) => r.classId === cls.id).map((r) => [r.studentId, r])
      );
      const activeEnrolledIds = new Set(
        classEnrollments
          .filter((e) => !isEnrollmentDropped(e, incByStu.get(e.studentId)))
          .map((e) => e.studentId)
      );
      const allClassStudentIds = new Set(classEnrollments.map((e) => e.studentId));
      const activeStudents = db.users
        .filter((u) => u.role === 'student' && u.active)
        .map(toPublicUser);

      const activeMatch = resolveRfidOrStudentMatch({
        allStudents: activeStudents,
        enrolledStudentIds: activeEnrolledIds,
        rawCode: parsed.data.code,
      });
      if (!activeMatch.matched || !activeMatch.student) {
        // Distinguish dropped students vs non-enrolled students
        const droppedCheck = resolveRfidOrStudentMatch({
          allStudents: activeStudents,
          enrolledStudentIds: allClassStudentIds,
          rawCode: parsed.data.code,
        });
        if (droppedCheck.matched && droppedCheck.student) {
          res.status(409).json({
            error: `${droppedCheck.student.fullName} has been dropped from this class and cannot check in.`,
          });
          return;
        }
        res.status(activeMatch.student ? 403 : 404).json({
          error: activeMatch.error ?? 'No matching active enrolled student found.',
        });
        return;
      }
      const matchedStudent = activeMatch.student;

      const targetStatus: AttendanceStatus = parsed.data.status ?? 'Present';
      const now = new Date().toISOString();
      let record = db.attendanceRecords.find(
        (r) => r.sessionId === session.id && r.studentId === matchedStudent.id
      );
      const alreadyRecorded = Boolean(record);
      const previousStatus = record?.status ?? null;
      if (record) {
        record.status = targetStatus;
        record.recordedVia = 'rfid';
        record.recordedAt = now;
      } else {
        record = {
          sessionId: session.id,
          studentId: matchedStudent.id,
          status: targetStatus,
          recordedVia: 'rfid',
          recordedAt: now,
        };
        db.attendanceRecords.push(record);
      }

      saveDb(db);
      res.json({
        record,
        student: matchedStudent,
        matchedBy: activeMatch.matchedBy,
        alreadyRecorded,
        previousStatus,
      });
    }
  );

  app.put(
    '/api/classes/:id/attendance/:sessionId/mark',
    requireAuth,
    requireRole('super_admin', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          studentId: z.string().min(1),
          status: AttendanceStatusSchema.nullable(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid manual attendance update.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (req.authUser!.role === 'teacher' && cls.teacherId !== req.authUser!.id) {
        res.status(403).json({ error: 'Only the assigned teacher can mark attendance.' });
        return;
      }

      const session = db.attendanceSessions.find(
        (s) => s.id === req.params.sessionId && s.classId === cls.id
      );
      if (!session) {
        res.status(404).json({ error: 'Attendance session not found.' });
        return;
      }

      const enrollment = db.enrollments.find(
        (e) => e.classId === cls.id && e.studentId === parsed.data.studentId
      );
      if (!enrollment) {
        res.status(404).json({ error: 'Student is not enrolled in this class.' });
        return;
      }
      const incRecord = db.incRecords.find(
        (r) => r.classId === cls.id && r.studentId === parsed.data.studentId
      );
      if (isEnrollmentDropped(enrollment, incRecord)) {
        res.status(409).json({ error: 'This student has been dropped from this class and cannot be marked.' });
        return;
      }

      if (parsed.data.status === null) {
        if (session.status !== 'open') {
          res.status(400).json({
            error: 'Closed sessions require a status for every student. Reopen the session to clear a mark.',
          });
          return;
        }
        db.attendanceRecords = db.attendanceRecords.filter(
          (r) => !(r.sessionId === session.id && r.studentId === parsed.data.studentId)
        );
        saveDb(db);
        res.json({ record: null });
        return;
      }

      const now = new Date().toISOString();
      let record = db.attendanceRecords.find(
        (r) => r.sessionId === session.id && r.studentId === parsed.data.studentId
      );
      if (record) {
        record.status = parsed.data.status;
        record.recordedVia = 'manual';
        record.recordedAt = now;
      } else {
        record = {
          sessionId: session.id,
          studentId: parsed.data.studentId,
          status: parsed.data.status,
          recordedVia: 'manual',
          recordedAt: now,
        };
        db.attendanceRecords.push(record);
      }

      if (session.status !== 'open') {
        syncAttendanceIntoPeriod(cls.id, session.period);
      }
      saveDb(db);
      res.json({ record });
    }
  );

  app.post(
    '/api/classes/:id/attendance/:sessionId/close',
    requireAuth,
    requireRole('super_admin', 'teacher'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (req.authUser!.role === 'teacher' && cls.teacherId !== req.authUser!.id) {
        res.status(403).json({ error: 'Only the assigned teacher can close attendance.' });
        return;
      }

      const session = db.attendanceSessions.find(
        (s) => s.id === req.params.sessionId && s.classId === cls.id
      );
      if (!session) {
        res.status(404).json({ error: 'Attendance session not found.' });
        return;
      }

      const now = new Date().toISOString();
      const incByStu = new Map(
        db.incRecords.filter((r) => r.classId === cls.id).map((r) => [r.studentId, r])
      );
      const enrolledIds = db.enrollments
        .filter((e) => e.classId === cls.id && !isEnrollmentDropped(e, incByStu.get(e.studentId)))
        .map((e) => e.studentId);

      const { absentRecords, markedAbsentStudentIds } = buildCloseSessionAbsentRecords({
        enrolledStudentIds: enrolledIds,
        existingSessionRecords: db.attendanceRecords,
        sessionId: session.id,
        nowIso: now,
      });

      if (absentRecords.length > 0) {
        db.attendanceRecords.push(...absentRecords);
      }

      session.status = 'closed';
      session.closedAt = now;
      syncAttendanceIntoPeriod(cls.id, session.period);
      saveDb(db);
      res.json({
        session,
        markedAbsentCount: markedAbsentStudentIds.length,
        markedAbsentStudentIds,
      });
    }
  );

  app.post(
    '/api/classes/:id/attendance/:sessionId/reopen',
    requireAuth,
    requireRole('super_admin', 'teacher'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (req.authUser!.role === 'teacher' && cls.teacherId !== req.authUser!.id) {
        res.status(403).json({ error: 'Only the assigned teacher can reopen attendance.' });
        return;
      }

      const session = db.attendanceSessions.find(
        (s) => s.id === req.params.sessionId && s.classId === cls.id
      );
      if (!session) {
        res.status(404).json({ error: 'Attendance session not found.' });
        return;
      }

      session.status = 'open';
      session.closedAt = null;
      syncAttendanceIntoPeriod(cls.id, session.period);
      saveDb(db);
      res.json({ session });
    }
  );

  app.put(
    '/api/classes/:id/attendance/:sessionId',
    requireAuth,
    requireRole('super_admin', 'teacher'),
    (req: AuthedRequest, res) => {
      const parsed = z
        .object({
          records: z
            .array(
              z.object({
                studentId: z.string().min(1),
                status: AttendanceStatusSchema,
              })
            )
            .min(1),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid attendance records payload.' });
        return;
      }

      const db = getDb();
      const cls = db.classes.find((c) => c.id === req.params.id);
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      if (req.authUser!.role === 'teacher' && cls.teacherId !== req.authUser!.id) {
        res.status(403).json({ error: 'Only the assigned teacher can edit attendance.' });
        return;
      }

      const session = db.attendanceSessions.find(
        (s) => s.id === req.params.sessionId && s.classId === cls.id
      );
      if (!session) {
        res.status(404).json({ error: 'Attendance session not found.' });
        return;
      }

      const recordByStudent = new Map<string, (typeof db.attendanceRecords)[number]>();
      for (const r of db.attendanceRecords) {
        if (r.sessionId === session.id) {
          recordByStudent.set(r.studentId, r);
        }
      }

      const now = new Date().toISOString();
      for (const item of parsed.data.records) {
        const existing = recordByStudent.get(item.studentId);
        if (existing) {
          if (existing.status !== item.status) {
            existing.status = item.status;
            existing.recordedVia = 'manual';
            existing.recordedAt = now;
          }
        } else {
          const createdRec = {
            sessionId: session.id,
            studentId: item.studentId,
            status: item.status,
            recordedVia: 'manual' as const,
            recordedAt: now,
          };
          db.attendanceRecords.push(createdRec);
          recordByStudent.set(item.studentId, createdRec);
        }
      }

      if (session.status !== 'open') {
        syncAttendanceIntoPeriod(cls.id, session.period);
      }
      saveDb(db);
      res.json({ ok: true });
    }
  );

  // Role-Scoped Analytics (Super Admin, Program Head, Teacher - strictly forbidden for students)
  app.get(
    '/api/analytics',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const actor = req.authUser!;

      const activeTermClasses = db.classes.filter((c) => isInActiveTerm(c, db.settings));
      let scopedClasses = activeTermClasses;
      let scopedDepartments = db.departments;
      let scopedUsers = db.users.map(toPublicUser);
      let scopedSubjects = db.subjects;
      let scopedSections = db.sections;

      if (actor.role === 'program_head') {
        scopedClasses = activeTermClasses.filter((c) => c.departmentId === actor.departmentId);
        scopedDepartments = db.departments.filter((d) => d.id === actor.departmentId);
        scopedUsers = scopedUsers.filter((u) => u.departmentId === actor.departmentId);
        scopedSubjects = db.subjects.filter((s) => s.departmentId === actor.departmentId);
        scopedSections = db.sections.filter((s) => s.departmentId === actor.departmentId);
      } else if (actor.role === 'teacher') {
        scopedClasses = activeTermClasses.filter((c) => c.teacherId === actor.id);
        const scopedDeptIds = new Set(scopedClasses.map((c) => c.departmentId));
        scopedDepartments = db.departments.filter((d) => scopedDeptIds.has(d.id));
        const classIds = new Set(scopedClasses.map((c) => c.id));
        const enrolledStudentIds = new Set(
          db.enrollments.filter((e) => classIds.has(e.classId)).map((e) => e.studentId)
        );
        scopedUsers = scopedUsers.filter(
          (u) => u.id === actor.id || enrolledStudentIds.has(u.id)
        );
      }

      const scopedClassIds = new Set(scopedClasses.map((c) => c.id));
      const scopedEnrollments = db.enrollments.filter((e) => scopedClassIds.has(e.classId));
      const scopedGrades = db.grades.filter((g) => scopedClassIds.has(g.classId));
      const scopedIncRecords = db.incRecords.filter((r) => scopedClassIds.has(r.classId));
      const scopedSessions = db.attendanceSessions.filter((s) => scopedClassIds.has(s.classId));
      const scopedSessionIds = new Set(scopedSessions.map((s) => s.id));
      const scopedAttendanceRecords = db.attendanceRecords.filter((r) =>
        scopedSessionIds.has(r.sessionId)
      );
      const scopedChecklists = db.checklists.filter((ch) => scopedClassIds.has(ch.classId));
      const scopedChecklistIds = new Set(scopedChecklists.map((ch) => ch.id));
      const scopedChecklistEntries = db.checklistEntries.filter((ce) =>
        scopedChecklistIds.has(ce.checklistId)
      );

      const analytics = buildWorkspaceAnalytics({
        scope: actor.role as 'super_admin' | 'program_head' | 'teacher',
        departments: scopedDepartments,
        users: scopedUsers,
        subjects: scopedSubjects,
        sections: scopedSections,
        rooms: db.rooms,
        classes: scopedClasses,
        enrollments: scopedEnrollments,
        grades: scopedGrades,
        incRecords: scopedIncRecords,
        sessions: scopedSessions,
        attendanceRecords: scopedAttendanceRecords,
        checklists: scopedChecklists,
        checklistEntries: scopedChecklistEntries,
        auditLogs: actor.role === 'super_admin' ? db.auditLogs : [],
        passingGrade: db.settings.passingGrade,
      });

      res.json(analytics);
    }
  );

  // Historical Academic Records across semesters/school years (Super Admin, Program Head, Teacher)
  app.get(
    '/api/history-records',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const actor = req.authUser!;

      let scopedClasses = db.classes;
      let scopedDepartments = db.departments;
      if (actor.role === 'program_head') {
        scopedClasses = db.classes.filter((c) => c.departmentId === actor.departmentId);
        scopedDepartments = db.departments.filter((d) => d.id === actor.departmentId);
      } else if (actor.role === 'teacher') {
        scopedClasses = db.classes.filter((c) => c.teacherId === actor.id);
        const deptIds = new Set(scopedClasses.map((c) => c.departmentId));
        scopedDepartments = db.departments.filter((d) => deptIds.has(d.id));
      }

      const deptMap = new Map(db.departments.map((d) => [d.id, d]));
      const subjectMap = new Map(db.subjects.map((s) => [s.id, s]));
      const sectionMap = new Map(db.sections.map((s) => [s.id, s]));
      const roomMap = new Map(db.rooms.map((r) => [r.id, r]));
      const userMap = new Map(db.users.map((u) => [u.id, toPublicUser(u)]));
      const studentUsers = db.users.filter((u) => u.role === 'student').map(toPublicUser);

      const enrollmentsByClass = groupBy(db.enrollments, (e) => e.classId);
      const gradesByClass = groupBy(db.grades, (g) => g.classId);
      const incByClass = groupBy(db.incRecords, (r) => r.classId);
      const activitiesByClass = groupBy(db.activities, (a) => a.classId);
      const sessionsByClass = groupBy(db.attendanceSessions, (s) => s.classId);
      const checklistsByClass = groupBy(db.checklists, (ch) => ch.classId);
      const entriesByChecklist = groupBy(db.checklistEntries, (ce) => ce.checklistId);

      const records = scopedClasses.map((cls) => {
        const clsChecklists = checklistsByClass.get(cls.id) ?? [];
        const clsChecklistEntries = clsChecklists.flatMap(
          (ch) => entriesByChecklist.get(ch.id) ?? []
        );
        return buildHistoricalClassSummary({
          classAssignment: cls,
          department: deptMap.get(cls.departmentId) ?? null,
          subject: subjectMap.get(cls.subjectId) ?? null,
          section: sectionMap.get(cls.sectionId) ?? null,
          room: roomMap.get(cls.roomId) ?? null,
          teacher: userMap.get(cls.teacherId) ?? null,
          enrollments: enrollmentsByClass.get(cls.id) ?? [],
          students: studentUsers,
          grades: gradesByClass.get(cls.id) ?? [],
          incRecords: incByClass.get(cls.id) ?? [],
          activities: activitiesByClass.get(cls.id) ?? [],
          sessions: sessionsByClass.get(cls.id) ?? [],
          checklists: clsChecklists,
          checklistEntries: clsChecklistEntries,
          settings: db.settings,
        });
      });

      const terms = sortHistoricalTerms(records, db.settings);

      res.json({
        settings: db.settings,
        departments: scopedDepartments,
        terms,
        records,
      });
    }
  );

  // Audit Logs: institution-wide for Super Admin; department-scoped for Program Heads.
  app.get(
    '/api/audit-logs',
    requireAuth,
    requireRole('super_admin', 'program_head'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const actor = req.authUser!;
      if (actor.role === 'super_admin') {
        res.json({ auditLogs: db.auditLogs });
        return;
      }

      const legacyActorDepartment = new Map(
        db.users.map((user) => [user.id, user.departmentId])
      );
      const departmentLogs = db.auditLogs.filter((log) => {
        if (log.departmentId) return log.departmentId === actor.departmentId;
        // Older entries predate department tagging. Only expose legacy entries
        // made by users currently assigned to this Program Head's department.
        return legacyActorDepartment.get(log.actorId) === actor.departmentId;
      });
      res.json({ auditLogs: departmentLogs });
    }
  );

  // Student Enrolled Subjects & Live Whereabouts Lookup (Program Head, Teacher, Super Admin; 403 for students)
  // Exposes strictly enrollment, class schedule, room/building, and live open roll-call check-in metadata (never grades/permits).
  function canInspectStudentLocation(
    actor: UserAccount,
    student: StoredUser,
    db: ReturnType<typeof getDb>
  ): boolean {
    if (actor.role === 'super_admin') return true;
    if (actor.role === 'teacher') return student.role === 'student';
    if (actor.role === 'program_head') {
      if (student.departmentId === actor.departmentId) return true;
      const deptActiveClassIds = new Set(
        db.classes
          .filter((c) => c.departmentId === actor.departmentId && isInActiveTerm(c, db.settings))
          .map((c) => c.id)
      );
      return db.enrollments.some(
        (e) => e.studentId === student.id && deptActiveClassIds.has(e.classId)
      );
    }
    return false;
  }

  function parseLookupTimestamp(rawAt: unknown): Date {
    if (typeof rawAt === 'string' && rawAt.trim()) {
      const parsed = new Date(rawAt);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed;
      }
    }
    return new Date();
  }

  app.get(
    '/api/students/:id/location',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const actor = req.authUser!;
      const student = db.users.find((u) => u.id === req.params.id && u.role === 'student');
      if (!student) {
        res.status(404).json({ error: 'Student account not found.' });
        return;
      }
      if (!canInspectStudentLocation(actor, student, db)) {
        res.status(403).json({
          error: 'You can only inspect students in your department or enrolled in your department classes.',
        });
        return;
      }

      const checkedAt = parseLookupTimestamp(req.query.at);
      const teachers = db.users
        .filter((u) => u.role === 'teacher')
        .map((u) => ({ id: u.id, fullName: u.fullName }));

      const location = buildStudentLocationRecord({
        studentId: student.id,
        classes: db.classes,
        settings: db.settings,
        enrollments: db.enrollments,
        incRecords: db.incRecords,
        departments: db.departments,
        subjects: db.subjects,
        sections: db.sections,
        rooms: db.rooms,
        teachers,
        sessions: db.attendanceSessions,
        attendanceRecords: db.attendanceRecords,
        now: checkedAt,
      });

      res.json({
        student: toPublicUser(student),
        department: db.departments.find((d) => d.id === student.departmentId) ?? null,
        academicYear: db.settings.academicYear,
        semester: db.settings.semester,
        checkedAt: checkedAt.toISOString(),
        ...location,
      });
    }
  );

  app.get(
    '/api/student-locations',
    requireAuth,
    requireRole('super_admin', 'program_head', 'teacher'),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const actor = req.authUser!;
      const checkedAt = parseLookupTimestamp(req.query.at);
      const teachers = db.users
        .filter((u) => u.role === 'teacher')
        .map((u) => ({ id: u.id, fullName: u.fullName }));

      let accessibleStudents: StoredUser[];
      if (actor.role === 'super_admin' || actor.role === 'teacher') {
        accessibleStudents = db.users.filter((u) => u.role === 'student');
      } else {
        const deptActiveClassIds = new Set(
          db.classes
            .filter((c) => c.departmentId === actor.departmentId && isInActiveTerm(c, db.settings))
            .map((c) => c.id)
        );
        const deptEnrolledStudentIds = new Set<string>();
        for (const enr of db.enrollments) {
          if (deptActiveClassIds.has(enr.classId)) {
            deptEnrolledStudentIds.add(enr.studentId);
          }
        }
        accessibleStudents = db.users.filter(
          (u) =>
            u.role === 'student' &&
            (u.departmentId === actor.departmentId || deptEnrolledStudentIds.has(u.id))
        );
      }

      const locations = accessibleStudents.map((student) =>
        buildStudentLocationRecord({
          studentId: student.id,
          classes: db.classes,
          settings: db.settings,
          enrollments: db.enrollments,
          incRecords: db.incRecords,
          departments: db.departments,
          subjects: db.subjects,
          sections: db.sections,
          rooms: db.rooms,
          teachers,
          sessions: db.attendanceSessions,
          attendanceRecords: db.attendanceRecords,
          now: checkedAt,
        })
      );

      res.json({
        academicYear: db.settings.academicYear,
        semester: db.settings.semester,
        checkedAt: checkedAt.toISOString(),
        locations,
      });
    }
  );

  // Unmatched API routes return structured JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Vite dev middleware or static dist serving
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  // Global JSON error handler (catches body-parser SyntaxError, payload limits, and async route rejections)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    const errRecord = err as { status?: number; statusCode?: number; type?: string; message?: string };
    const status = errRecord?.status ?? errRecord?.statusCode ?? 500;

    if (err instanceof SyntaxError && status === 400 && 'body' in err) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    if (errRecord?.type === 'entity.too.large' || status === 413) {
      res.status(413).json({ error: 'Request payload is too large.' });
      return;
    }

    console.error(`[API Error] ${req.method} ${req.originalUrl}:`, err instanceof Error ? err.message : err);
    const safeStatus = typeof status === 'number' && status >= 400 && status < 500 ? status : 500;
    const safeMessage = safeStatus === 500 ? 'Internal server error.' : 'Request could not be processed.';
    res.status(safeStatus).json({ error: safeMessage });
  });

  return app;
}

const isMainModule =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith('server.ts');

if (isMainModule) {
  const PORT = Number(process.env.PORT || 3000);
  createAppServer()
    .then((app) => {
      const server = app.listen(PORT, '0.0.0.0', () => {
        console.log(`Veritas Academic running on http://0.0.0.0:${PORT}`);
      });

      const handleShutdown = () => {
        flushDb()
          .catch(() => undefined)
          .finally(() => {
            server.close(() => process.exit(0));
          });
      };
      process.once('SIGTERM', handleShutdown);
      process.once('SIGINT', handleShutdown);
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
