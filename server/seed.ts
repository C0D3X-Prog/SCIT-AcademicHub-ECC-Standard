import crypto from 'node:crypto';
import { promisify } from 'node:util';
import {
  Activity,
  ActivityScore,
  AttendanceRecord,
  AttendanceSession,
  AuditLog,
  ClassAssignment,
  ClassChecklist,
  ClassChecklistEntry,
  ClassEnrollment,
  Department,
  GRADING_PERIODS,
  GradingPeriod,
  IncRecord,
  PeriodMaxConfig,
  Room,
  RoomScheduleRequest,
  Section,
  StudentPeriodGrade,
  Subject,
  SystemSettings,
  UserAccount,
} from '../src/types/academic';
import {
  DEFAULT_COMPONENT_WEIGHTS,
  DEFAULT_PERIOD_MAX,
  DEFAULT_PERIOD_WEIGHTS,
} from '../src/lib/grading';

const scryptAsync = promisify(crypto.scrypt) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number
) => Promise<Buffer>;

export interface StoredUser extends UserAccount {
  passwordHash: string;
}

export interface AcademicDatabase {
  settings: SystemSettings;
  departments: Department[];
  users: StoredUser[];
  subjects: Subject[];
  sections: Section[];
  rooms: Room[];
  roomRequests: RoomScheduleRequest[];
  classes: ClassAssignment[];
  enrollments: ClassEnrollment[];
  grades: StudentPeriodGrade[];
  incRecords: IncRecord[];
  checklists: ClassChecklist[];
  checklistEntries: ClassChecklistEntry[];
  activities: Activity[];
  activityScores: ActivityScore[];
  attendanceSessions: AttendanceSession[];
  attendanceRecords: AttendanceRecord[];
  auditLogs: AuditLog[];
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, 64);
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex || keyHex.length % 2 !== 0) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (keyBuf.length === 0) return false;
  const derived = await scryptAsync(password, salt, keyBuf.length);
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function makeDefaultPeriodMax(): Record<GradingPeriod, PeriodMaxConfig> {
  return {
    Prelim: { ...DEFAULT_PERIOD_MAX },
    Premid: { ...DEFAULT_PERIOD_MAX, attMax: 1, attitudeMax: 5 },
    Midterm: { ...DEFAULT_PERIOD_MAX },
    Prefinal: { ...DEFAULT_PERIOD_MAX },
    Final: { qaMax: 15, profMax: 0, attMax: 2, attitudeMax: 10, examMax: 50 },
  };
}

export async function createSeedDatabase(): Promise<AcademicDatabase> {
  const demoHash = await hashPassword('Veritas2026!');
  const now = '2026-08-15T08:00:00.000Z';

  const departments: Department[] = [
    { id: 'dept-it', code: 'BSIT', name: 'Information Technology', description: 'Computing, Software & Systems Engineering' },
    { id: 'dept-crim', code: 'BSCRIM', name: 'Criminology', description: 'Criminal Justice & Forensic Studies' },
    { id: 'dept-rt', code: 'BSRT', name: 'Radiologic Technology', description: 'Medical Imaging & Diagnostic Sciences' },
    { id: 'dept-hm', code: 'BSHM', name: 'Hospitality Management', description: 'Hotel, Culinary & Tourism Operations' },
    { id: 'dept-nurs', code: 'BSN', name: 'Nursing', description: 'Clinical & Community Health Nursing' },
  ];

  const users: StoredUser[] = [
    {
      id: 'usr-super-1',
      email: 'admin@veritas.edu',
      fullName: 'Dr. Elena Mendoza',
      role: 'super_admin',
      departmentId: null,
      identifier: 'SA-0001',
      active: true,
      createdAt: now,
      passwordHash: demoHash,
    },
    {
      id: 'usr-head-it',
      email: 'head.it@veritas.edu',
      fullName: 'Engr. Marco Villanueva',
      role: 'program_head',
      departmentId: 'dept-it',
      identifier: 'PH-IT-01',
      active: true,
      createdAt: now,
      passwordHash: demoHash,
    },
    {
      id: 'usr-head-crim',
      email: 'head.crim@veritas.edu',
      fullName: 'Dr. Dante Navarro',
      role: 'program_head',
      departmentId: 'dept-crim',
      identifier: 'PH-CRIM-01',
      active: true,
      createdAt: now,
      passwordHash: demoHash,
    },
    {
      id: 'usr-head-rt',
      email: 'head.rt@veritas.edu',
      fullName: 'Prof. Clarissa Reyes',
      role: 'program_head',
      departmentId: 'dept-rt',
      identifier: 'PH-RT-01',
      active: true,
      createdAt: now,
      passwordHash: demoHash,
    },
    {
      id: 'usr-tch-1',
      email: 'prof.ramos@veritas.edu',
      fullName: 'Prof. Adrian Ramos',
      role: 'teacher',
      departmentId: 'dept-it',
      identifier: 'TCH-2026-01',
      active: true,
      createdAt: now,
      passwordHash: demoHash,
    },
    {
      id: 'usr-tch-2',
      email: 'prof.santos@veritas.edu',
      fullName: 'Prof. Lorna Santos',
      role: 'teacher',
      departmentId: 'dept-crim',
      identifier: 'TCH-2026-02',
      active: true,
      createdAt: now,
      passwordHash: demoHash,
    },
    {
      id: 'usr-tch-3',
      email: 'prof.lim@veritas.edu',
      fullName: 'Prof. Hector Lim',
      role: 'teacher',
      departmentId: 'dept-rt',
      identifier: 'TCH-2026-03',
      active: true,
      createdAt: now,
      passwordHash: demoHash,
    },
  ];

  // Authentic student roster grounded in the attached class record files
  const it4aStudents: Array<[string, string, string, number]> = [
    ['usr-stu-01', 'abadiez.jhony@student.veritas.edu', 'Abadiez, Jhony Jon', 2],
    ['usr-stu-02', 'agohob.luis@student.veritas.edu', 'Agohob, Luis', 3],
    ['usr-stu-03', 'albores.kenneth@student.veritas.edu', 'Albores, Kenneth Paul', 4],
    ['usr-stu-04', 'amorado.yvan@student.veritas.edu', 'Amorado, Yvan Kirvy', 5],
    ['usr-stu-05', 'ampo.meljan@student.veritas.edu', 'Ampo, Meljan', 6],
    ['usr-stu-06', 'bagiuo.edjay@student.veritas.edu', 'Bagiuo, Edjay', 7],
    ['usr-stu-07', 'bandibas.lei@student.veritas.edu', 'Bandibas, Lei', 8],
    ['usr-stu-08', 'capina.keilah@student.veritas.edu', 'Capiña, Keilah', 9],
    ['usr-stu-09', 'celeste.angel@student.veritas.edu', 'Celeste, Angel Lyn', 10],
    ['usr-stu-10', 'dalmacio.benjie@student.veritas.edu', 'Dalmacio, Benjie', 11],
    ['usr-stu-11', 'davide.andrian@student.veritas.edu', 'Davide, Andrian', 12],
    ['usr-stu-12', 'libre.clyde@student.veritas.edu', 'Libre, Clyde', 19],
    ['usr-stu-13', 'pasaol.vivian@student.veritas.edu', 'Pasaol, Vivian', 29],
    ['usr-stu-14', 'awag.justine@student.veritas.edu', 'Awag, Justine Jeff L.', 26],
  ];

  for (const [id, email, fullName, mNo] of it4aStudents) {
    users.push({
      id,
      email,
      fullName,
      role: 'student',
      departmentId: 'dept-it',
      yearLevel: 4,
      identifier: `2026-01${String(mNo).padStart(2, '0')}`,
      rfid: null,
      active: true,
      createdAt: now,
      passwordHash: demoHash,
    });
  }

  const crimStudents: Array<[string, string, string, string]> = [
    ['usr-stu-c1', 'alocillo.fretchie@student.veritas.edu', 'Alocillo, Fretchie A.', '2026-0301'],
    ['usr-stu-c2', 'anit.anjela@student.veritas.edu', 'Anit, Anjela M.', '2026-0302'],
    ['usr-stu-c3', 'austria.kate@student.veritas.edu', 'Austria, Kate Rihanna R.', '2026-0303'],
    ['usr-stu-c4', 'canoy.ebss@student.veritas.edu', 'Canoy, Ebss Jaylord C.', '2026-0304'],
  ];

  for (const [id, email, fullName, ident] of crimStudents) {
    users.push({
      id,
      email,
      fullName,
      role: 'student',
      departmentId: 'dept-crim',
      yearLevel: 1,
      identifier: ident,
      rfid: null,
      active: true,
      createdAt: now,
      passwordHash: demoHash,
    });
  }

  const rtStudents: Array<[string, string, string, string]> = [
    ['usr-stu-r1', 'abe.kenny@student.veritas.edu', 'Abe, Kenny Huxrey G.', '2026-0401'],
    ['usr-stu-r2', 'adaya.princess@student.veritas.edu', 'Adaya, Princess Divine S.', '2026-0402'],
    ['usr-stu-r3', 'aguilar.diane@student.veritas.edu', 'Aguilar, Princess Diane E.', '2026-0403'],
    ['usr-stu-r4', 'alejandro.krisziel@student.veritas.edu', 'Alejandro, Krisziel S.', '2026-0404'],
  ];

  for (const [id, email, fullName, ident] of rtStudents) {
    users.push({
      id,
      email,
      fullName,
      role: 'student',
      departmentId: 'dept-rt',
      yearLevel: 1,
      identifier: ident,
      rfid: null,
      active: true,
      createdAt: now,
      passwordHash: demoHash,
    });
  }

  const subjects: Subject[] = [
    { id: 'sub-sam', code: 'IT 401', title: 'Systems Administration & Maintenance', units: 3, departmentId: 'dept-it', allowCrossCourse: false, allowedDepartmentIds: [] },
    { id: 'sub-ads', code: 'IT 305', title: 'Application Development & Emerging Tech', units: 3, departmentId: 'dept-it', allowCrossCourse: false, allowedDepartmentIds: [] },
    { id: 'sub-ias', code: 'IT 402', title: 'Information Assurance & Security', units: 3, departmentId: 'dept-it', allowCrossCourse: false, allowedDepartmentIds: [] },
    { id: 'sub-itera-crim', code: 'GE 104', title: 'Living in the IT Era', units: 3, departmentId: 'dept-crim', allowCrossCourse: false, allowedDepartmentIds: [] },
    { id: 'sub-crimlaw', code: 'CRIM 102', title: 'Introduction to Criminology', units: 3, departmentId: 'dept-crim', allowCrossCourse: false, allowedDepartmentIds: [] },
    { id: 'sub-itera-rt', code: 'GE 104R', title: 'Living in the IT Era (Health Sci)', units: 3, departmentId: 'dept-rt', allowCrossCourse: false, allowedDepartmentIds: [] },
  ];

  const sections: Section[] = [
    { id: 'sec-it4a', name: 'BSIT 4A', yearLevel: 4, departmentId: 'dept-it' },
    { id: 'sec-it3a', name: 'BSIT 3A', yearLevel: 3, departmentId: 'dept-it' },
    { id: 'sec-crim1b', name: 'BSCRIM 1B', yearLevel: 1, departmentId: 'dept-crim' },
    { id: 'sec-rt1a', name: 'BSRT 1A', yearLevel: 1, departmentId: 'dept-rt' },
  ];

  const rooms: Room[] = [
    { id: 'rm-5', name: 'Room 5', capacity: 45, building: 'Main Academic Hall', departmentId: 'dept-crim', createdByUserId: 'usr-head-crim' },
    { id: 'rm-302', name: 'Room 302', capacity: 45, building: 'Tech Center', departmentId: 'dept-it', createdByUserId: 'usr-head-it' },
    { id: 'rm-lab2', name: 'Computer Lab 2', capacity: 40, building: 'Tech Center', departmentId: 'dept-it', createdByUserId: 'usr-head-it' },
    { id: 'rm-104', name: 'Room 104', capacity: 45, building: 'Allied Health Wing', departmentId: 'dept-rt', createdByUserId: 'usr-head-rt' },
  ];

  const classes: ClassAssignment[] = [
    {
      id: 'cls-sam-4a',
      departmentId: 'dept-it',
      subjectId: 'sub-sam',
      sectionId: 'sec-it4a',
      roomId: 'rm-302',
      scheduleSlot: 'Mon / Wed 10:00 AM - 11:30 AM',
      teacherId: 'usr-tch-1',
      academicYear: '2026-2027',
      semester: '1st Semester',
      componentWeights: { ...DEFAULT_COMPONENT_WEIGHTS },
      periodWeights: { ...DEFAULT_PERIOD_WEIGHTS },
      periodMaxScores: makeDefaultPeriodMax(),
      releases: {
        Prelim: true,
        Premid: true,
        Midterm: true,
        Prefinal: false,
        Final: false,
      },
    },
    {
      id: 'cls-ads-3a',
      departmentId: 'dept-it',
      subjectId: 'sub-ads',
      sectionId: 'sec-it3a',
      roomId: 'rm-lab2',
      scheduleSlot: 'Tue / Thu 1:00 PM - 2:30 PM',
      teacherId: 'usr-tch-1',
      academicYear: '2026-2027',
      semester: '1st Semester',
      componentWeights: { ...DEFAULT_COMPONENT_WEIGHTS },
      periodWeights: { ...DEFAULT_PERIOD_WEIGHTS },
      periodMaxScores: makeDefaultPeriodMax(),
      releases: {
        Prelim: true,
        Premid: false,
        Midterm: false,
        Prefinal: false,
        Final: false,
      },
    },
    {
      id: 'cls-itera-crim1b',
      departmentId: 'dept-crim',
      subjectId: 'sub-itera-crim',
      sectionId: 'sec-crim1b',
      roomId: 'rm-5',
      scheduleSlot: 'Monday 8:00 AM - 11:00 AM',
      teacherId: 'usr-tch-2',
      academicYear: '2026-2027',
      semester: '1st Semester',
      componentWeights: { ...DEFAULT_COMPONENT_WEIGHTS },
      periodWeights: { ...DEFAULT_PERIOD_WEIGHTS },
      periodMaxScores: makeDefaultPeriodMax(),
      releases: {
        Prelim: true,
        Premid: true,
        Midterm: false,
        Prefinal: false,
        Final: false,
      },
    },
    {
      id: 'cls-itera-rt1a',
      departmentId: 'dept-rt',
      subjectId: 'sub-itera-rt',
      sectionId: 'sec-rt1a',
      roomId: 'rm-104',
      scheduleSlot: 'Friday 1:00 PM - 4:00 PM',
      teacherId: 'usr-tch-3',
      academicYear: '2026-2027',
      semester: '1st Semester',
      componentWeights: { ...DEFAULT_COMPONENT_WEIGHTS },
      periodWeights: { ...DEFAULT_PERIOD_WEIGHTS },
      periodMaxScores: makeDefaultPeriodMax(),
      releases: {
        Prelim: true,
        Premid: false,
        Midterm: false,
        Prefinal: false,
        Final: false,
      },
    },
  ];

  const enrollments: ClassEnrollment[] = [];
  it4aStudents.forEach(([stuId, , , mNo]) => {
    enrollments.push({
      id: `enr-sam-${stuId}`,
      classId: 'cls-sam-4a',
      studentId: stuId,
      masterlistNo: mNo,
      enrolledAt: now,
    });
  });

  // Also enroll first 6 IT students in ADS 3A for multi-class views
  it4aStudents.slice(0, 6).forEach(([stuId, , , mNo]) => {
    enrollments.push({
      id: `enr-ads-${stuId}`,
      classId: 'cls-ads-3a',
      studentId: stuId,
      masterlistNo: mNo,
      enrolledAt: now,
    });
  });

  crimStudents.forEach(([stuId], idx) => {
    enrollments.push({
      id: `enr-crim-${stuId}`,
      classId: 'cls-itera-crim1b',
      studentId: stuId,
      masterlistNo: idx + 1,
      enrolledAt: now,
    });
  });

  rtStudents.forEach(([stuId], idx) => {
    enrollments.push({
      id: `enr-rt-${stuId}`,
      classId: 'cls-itera-rt1a',
      studentId: stuId,
      masterlistNo: idx + 1,
      enrolledAt: now,
    });
  });

  // Seed authentic scores from PRELIM & PREMID HTMLs for BSIT 4A SAM
  const prelimScores: Record<string, [number, number, number, number, number]> = {
    'usr-stu-01': [36, 1, 4, 40, 1],
    'usr-stu-02': [32, 1, 4, 39, 0],
    'usr-stu-03': [36, 3, 12, 40, 0],
    'usr-stu-04': [38, 2, 8, 42, 0],
    'usr-stu-05': [40, 2, 8, 43, 0],
    'usr-stu-06': [30, 0, 0, 34, 0],
    'usr-stu-07': [32, 1, 4, 39, 0],
    'usr-stu-08': [38, 3, 12, 42, 2],
    'usr-stu-09': [36, 1, 4, 41, 0],
    'usr-stu-10': [36, 2, 8, 40, 1],
    'usr-stu-11': [25, 0, 0, 35, 14],
    'usr-stu-12': [30, 3, 8, 35, 3],
    'usr-stu-13': [30, 1, 4, 34, 1],
    'usr-stu-14': [40, 3, 12, 43, 0],
  };

  const premidScores: Record<string, [number, number, number, number, number]> = {
    'usr-stu-01': [36, 1, 5, 40, 1],
    'usr-stu-02': [32, 1, 5, 39, 0],
    'usr-stu-03': [36, 1, 5, 40, 0],
    'usr-stu-04': [38, 1, 5, 42, 0],
    'usr-stu-05': [40, 1, 5, 43, 0],
    'usr-stu-06': [30, 0, 0, 34, 0],
    'usr-stu-07': [32, 1, 5, 39, 0],
    'usr-stu-08': [38, 1, 5, 42, 2],
    'usr-stu-09': [36, 1, 5, 41, 0],
    'usr-stu-10': [36, 1, 5, 40, 1],
    'usr-stu-11': [25, 0, 0, 35, 14],
    'usr-stu-12': [30, 0, 0, 35, 3], // Exact edge case: 71.80 + 3 = 74.80 -> 75 Failed
    'usr-stu-13': [30, 1, 5, 34, 1],
    'usr-stu-14': [40, 1, 5, 43, 0],
  };

  const grades: StudentPeriodGrade[] = [];
  for (const [stuId] of it4aStudents) {
    const p = prelimScores[stuId];
    const pm = premidScores[stuId];
    for (const period of GRADING_PERIODS) {
      let qaScore = 36;
      let attScore = 2.5;
      let attitudeScore = 12;
      let examScore = 40;
      let adjustment = 0;

      if (period === 'Prelim' && p) {
        [qaScore, attScore, attitudeScore, examScore, adjustment] = p;
      } else if (period === 'Premid' && pm) {
        [qaScore, attScore, attitudeScore, examScore, adjustment] = pm;
      } else if (period === 'Final') {
        qaScore = stuId === 'usr-stu-06' ? 9 : 12;
        attScore = stuId === 'usr-stu-06' ? 1.5 : 2;
        attitudeScore = stuId === 'usr-stu-06' ? 5 : 8;
        examScore = stuId === 'usr-stu-06' ? 34 : 42;
      }

      grades.push({
        id: `grd-sam-${stuId}-${period}`,
        classId: 'cls-sam-4a',
        studentId: stuId,
        period,
        qaScore,
        profScore: 0,
        attScore,
        attitudeScore,
        examScore,
        adjustment,
        updatedAt: now,
      });
    }
  }

  // Seed initial grades for ADS, CRIM, RT
  for (const enr of enrollments.filter((e) => e.classId !== 'cls-sam-4a')) {
    for (const period of GRADING_PERIODS) {
      grades.push({
        id: `grd-${enr.classId}-${enr.studentId}-${period}`,
        classId: enr.classId,
        studentId: enr.studentId,
        period,
        qaScore: period === 'Final' ? 12 : 38,
        profScore: 0,
        attScore: period === 'Premid' ? 1 : period === 'Final' ? 2 : 3,
        attitudeScore: period === 'Premid' ? 4 : period === 'Final' ? 8 : 13,
        examScore: 41,
        adjustment: 0,
        updatedAt: now,
      });
    }
  }

  const incRecords: IncRecord[] = [
    {
      classId: 'cls-sam-4a',
      studentId: 'usr-stu-01',
      permit: true,
      permits: { Prelim: true, Premid: true, Midterm: true, Prefinal: false, Final: false },
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
    {
      classId: 'cls-sam-4a',
      studentId: 'usr-stu-02',
      permit: true,
      permits: { Prelim: true, Premid: true, Midterm: true, Prefinal: true, Final: true },
      incStatus: 'PASSED',
      completionStatus: true,
      dateComplied: '2026-10-18',
      finalAdjustment: 0,
    },
    {
      classId: 'cls-sam-4a',
      studentId: 'usr-stu-03',
      permit: true,
      permits: { Prelim: true, Premid: true, Midterm: true, Prefinal: false, Final: false },
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
    {
      classId: 'cls-sam-4a',
      studentId: 'usr-stu-06',
      permit: false,
      permits: { Prelim: false, Premid: false, Midterm: false, Prefinal: false, Final: false },
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
  ];

  const seededIncKeys = new Set(incRecords.map((r) => `${r.classId}::${r.studentId}`));
  for (const enr of enrollments) {
    const key = `${enr.classId}::${enr.studentId}`;
    if (seededIncKeys.has(key)) continue;
    seededIncKeys.add(key);
    incRecords.push({
      classId: enr.classId,
      studentId: enr.studentId,
      permit: false,
      permits: { Prelim: false, Premid: false, Midterm: false, Prefinal: false, Final: false },
      incStatus: 'INCOMPLETE',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    });
  }

  const checklists: ClassChecklist[] = [
    {
      id: 'chk-sam-book',
      classId: 'cls-sam-4a',
      title: 'Course Book & Lab Manual',
      description: 'Required Systems Administration textbook and signed lab workbook.',
      period: 'All',
      hasPoints: true,
      maxPoints: 20,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const checklistEntries: ClassChecklistEntry[] = [
    { checklistId: 'chk-sam-book', studentId: 'usr-stu-01', checked: true, points: 20, note: 'Verified book & manual', updatedAt: now },
    { checklistId: 'chk-sam-book', studentId: 'usr-stu-02', checked: true, points: 18, note: '', updatedAt: now },
    { checklistId: 'chk-sam-book', studentId: 'usr-stu-03', checked: true, points: 20, note: '', updatedAt: now },
    { checklistId: 'chk-sam-book', studentId: 'usr-stu-04', checked: true, points: 20, note: '', updatedAt: now },
    { checklistId: 'chk-sam-book', studentId: 'usr-stu-06', checked: false, points: 0, note: 'Pending submission', updatedAt: now },
  ];

  const activities: Activity[] = [
    {
      id: 'act-sam-1',
      classId: 'cls-sam-4a',
      period: 'Prelim',
      date: '2026-08-24',
      title: 'Linux Permissions & CLI Quiz 1',
      type: 'Quiz',
      maxScore: 20,
      createdAt: now,
    },
    {
      id: 'act-sam-2',
      classId: 'cls-sam-4a',
      period: 'Prelim',
      date: '2026-09-02',
      title: 'Server Hardening Lab Assignment',
      type: 'Assignment',
      maxScore: 30,
      createdAt: now,
    },
    {
      id: 'act-sam-3',
      classId: 'cls-sam-4a',
      period: 'Prelim',
      date: '2026-09-12',
      title: 'Prelim Practical Examination',
      type: 'Examination',
      maxScore: 50,
      createdAt: now,
    },
  ];

  const activityScores: ActivityScore[] = [];
  it4aStudents.forEach(([stuId]) => {
    const p = prelimScores[stuId] ?? [35, 2, 10, 40, 0];
    const q1 = Math.min(20, Math.round(p[0] * 0.4));
    const a1 = Math.max(0, p[0] - q1);
    activityScores.push(
      { activityId: 'act-sam-1', studentId: stuId, score: q1 },
      { activityId: 'act-sam-2', studentId: stuId, score: a1 },
      { activityId: 'act-sam-3', studentId: stuId, score: p[3] }
    );
  });

  const attendanceSessions: AttendanceSession[] = [
    {
      id: 'ses-sam-1',
      classId: 'cls-sam-4a',
      period: 'Prelim',
      date: '2026-08-17',
      topic: 'Introduction to Enterprise Systems & Active Directory',
      createdAt: now,
    },
    {
      id: 'ses-sam-2',
      classId: 'cls-sam-4a',
      period: 'Prelim',
      date: '2026-08-24',
      topic: 'DNS, DHCP & Subnet Troubleshooting',
      createdAt: now,
    },
    {
      id: 'ses-sam-3',
      classId: 'cls-sam-4a',
      period: 'Prelim',
      date: '2026-08-31',
      topic: 'Storage Volumes & Backup Policies',
      createdAt: now,
    },
  ];

  const attendanceRecords: AttendanceRecord[] = [];
  it4aStudents.forEach(([stuId], idx) => {
    attendanceSessions.forEach((ses, sIdx) => {
      let status: 'Present' | 'Late' | 'Absent' | 'Excused' = 'Present';
      if (stuId === 'usr-stu-06') status = 'Absent';
      else if (idx % 4 === 1 && sIdx === 1) status = 'Late';
      else if (idx % 5 === 2 && sIdx === 2) status = 'Excused';
      attendanceRecords.push({ sessionId: ses.id, studentId: stuId, status });
    });
  });

  const auditLogs: AuditLog[] = [
    {
      id: 'aud-1',
      actorId: 'usr-head-it',
      actorName: 'Engr. Marco Villanueva',
      actorRole: 'program_head',
      action: 'ASSIGN_CLASS',
      entityType: 'ClassAssignment',
      entityId: 'cls-sam-4a',
      details: 'Assigned IT 401 (BSIT 4A, Room 302, Mon/Wed 10:00 AM - 11:30 AM) to Prof. Adrian Ramos',
      createdAt: '2026-08-15T08:15:00.000Z',
    },
    {
      id: 'aud-2',
      actorId: 'usr-tch-1',
      actorName: 'Prof. Adrian Ramos',
      actorRole: 'teacher',
      action: 'RELEASE_GRADES',
      entityType: 'GradeRelease',
      entityId: 'cls-sam-4a',
      details: 'Released Prelim, Premid, and Midterm grades for BSIT 4A - IT 401',
      createdAt: '2026-10-20T14:30:00.000Z',
    },
  ];

  const baseDb: AcademicDatabase = {
    settings: {
      institutionName: 'Veritas Higher Education Institution',
      academicYear: '2026-2027',
      semester: '1st Semester',
      passingGrade: 75,
      defaultComponentWeights: { ...DEFAULT_COMPONENT_WEIGHTS },
      defaultPeriodWeights: { ...DEFAULT_PERIOD_WEIGHTS },
    },
    departments,
    users,
    subjects,
    sections,
    rooms,
    roomRequests: [],
    classes,
    enrollments,
    grades,
    incRecords,
    checklists,
    checklistEntries,
    activities,
    activityScores,
    attendanceSessions,
    attendanceRecords,
    auditLogs,
  };

  const archived = buildSampleArchivedHistoryData();
  baseDb.classes.push(...archived.classes);
  baseDb.enrollments.push(...archived.enrollments);
  baseDb.grades.push(...archived.grades);
  baseDb.incRecords.push(...archived.incRecords);
  baseDb.activities.push(...archived.activities);
  baseDb.activityScores.push(...archived.activityScores);
  baseDb.attendanceSessions.push(...archived.attendanceSessions);
  baseDb.attendanceRecords.push(...archived.attendanceRecords);

  return baseDb;
}

export function buildSampleArchivedHistoryData(): {
  classes: ClassAssignment[];
  enrollments: ClassEnrollment[];
  grades: StudentPeriodGrade[];
  incRecords: IncRecord[];
  activities: Activity[];
  activityScores: ActivityScore[];
  attendanceSessions: AttendanceSession[];
  attendanceRecords: AttendanceRecord[];
} {
  const archivedAtIt = '2026-03-28T10:00:00.000Z';
  const archivedAtCrim = '2025-10-25T10:00:00.000Z';

  const classes: ClassAssignment[] = [
    {
      id: 'cls-hist-2025-2-it',
      departmentId: 'dept-it',
      subjectId: 'sub-ads',
      sectionId: 'sec-it3a',
      roomId: 'rm-lab2',
      scheduleSlot: 'Mon / Wed 1:00 PM - 2:30 PM',
      teacherId: 'usr-tch-1',
      academicYear: '2025-2026',
      semester: '2nd Semester',
      componentWeights: { ...DEFAULT_COMPONENT_WEIGHTS },
      periodWeights: { ...DEFAULT_PERIOD_WEIGHTS },
      periodMaxScores: makeDefaultPeriodMax(),
      releases: {
        Prelim: true,
        Premid: true,
        Midterm: true,
        Prefinal: true,
        Final: true,
      },
    },
    {
      id: 'cls-hist-2025-1-crim',
      departmentId: 'dept-crim',
      subjectId: 'sub-crimlaw',
      sectionId: 'sec-crim1b',
      roomId: 'rm-5',
      scheduleSlot: 'Tue / Thu 8:00 AM - 9:30 AM',
      teacherId: 'usr-tch-2',
      academicYear: '2025-2026',
      semester: '1st Semester',
      componentWeights: { ...DEFAULT_COMPONENT_WEIGHTS },
      periodWeights: { ...DEFAULT_PERIOD_WEIGHTS },
      periodMaxScores: makeDefaultPeriodMax(),
      releases: {
        Prelim: true,
        Premid: true,
        Midterm: true,
        Prefinal: true,
        Final: true,
      },
    },
  ];

  const itHistStudents = [
    'usr-stu-01',
    'usr-stu-02',
    'usr-stu-03',
    'usr-stu-04',
    'usr-stu-05',
    'usr-stu-06',
    'usr-stu-07',
    'usr-stu-08',
  ];
  const crimHistStudents = ['usr-stu-c1', 'usr-stu-c2', 'usr-stu-c3', 'usr-stu-c4'];

  const enrollments: ClassEnrollment[] = [];
  itHistStudents.forEach((stuId, idx) => {
    enrollments.push({
      id: `enr-hist-it-${stuId}`,
      classId: 'cls-hist-2025-2-it',
      studentId: stuId,
      masterlistNo: idx + 1,
      enrolledAt: '2026-01-12T08:00:00.000Z',
    });
  });
  crimHistStudents.forEach((stuId, idx) => {
    enrollments.push({
      id: `enr-hist-crim-${stuId}`,
      classId: 'cls-hist-2025-1-crim',
      studentId: stuId,
      masterlistNo: idx + 1,
      enrolledAt: '2025-06-16T08:00:00.000Z',
    });
  });

  const grades: StudentPeriodGrade[] = [];
  itHistStudents.forEach((stuId, idx) => {
    const struggling = stuId === 'usr-stu-06';
    for (const period of GRADING_PERIODS) {
      const qaScore =
        period === 'Final'
          ? struggling
            ? 8
            : 13
          : struggling
            ? 25
            : 36 + (idx % 5);
      const attScore =
        period === 'Premid'
          ? 1
          : period === 'Final'
            ? struggling
              ? 1
              : 2
            : struggling
              ? 1.5
              : 3;
      const attitudeScore =
        period === 'Premid'
          ? struggling
            ? 2
            : 5
          : period === 'Final'
            ? struggling
              ? 4
              : 9
            : struggling
              ? 5
              : 11;
      const examScore = struggling ? 28 : 40 + (idx % 4);
      grades.push({
        id: `grd-hist-it-${stuId}-${period}`,
        classId: 'cls-hist-2025-2-it',
        studentId: stuId,
        period,
        qaScore,
        profScore: 0,
        attScore,
        attitudeScore,
        examScore,
        adjustment: 0,
        updatedAt: archivedAtIt,
      });
    }
  });

  crimHistStudents.forEach((stuId, idx) => {
    const lowGrade = stuId === 'usr-stu-c4';
    for (const period of GRADING_PERIODS) {
      const qaScore =
        period === 'Final'
          ? lowGrade
            ? 7
            : 13
          : lowGrade
            ? 24
            : 35 + (idx % 4);
      const attScore =
        period === 'Premid' ? 1 : period === 'Final' ? 2 : lowGrade ? 1.5 : 3;
      const attitudeScore =
        period === 'Premid'
          ? lowGrade
            ? 2
            : 5
          : period === 'Final'
            ? lowGrade
              ? 4
              : 9
            : lowGrade
              ? 6
              : 11;
      const examScore = lowGrade ? 26 : 39 + (idx % 5);
      grades.push({
        id: `grd-hist-crim-${stuId}-${period}`,
        classId: 'cls-hist-2025-1-crim',
        studentId: stuId,
        period,
        qaScore,
        profScore: 0,
        attScore,
        attitudeScore,
        examScore,
        adjustment: 0,
        updatedAt: archivedAtCrim,
      });
    }
  });

  const incRecords: IncRecord[] = [
    ...itHistStudents.map((stuId): IncRecord => {
      const incomplete = stuId === 'usr-stu-06';
      return {
        classId: 'cls-hist-2025-2-it',
        studentId: stuId,
        permit: !incomplete,
        permits: {
          Prelim: true,
          Premid: true,
          Midterm: true,
          Prefinal: !incomplete,
          Final: !incomplete,
        },
        incStatus: incomplete ? 'INCOMPLETE' : 'PASSED',
        completionStatus: !incomplete,
        dateComplied: incomplete ? '' : '2026-03-22',
        finalAdjustment: 0,
      };
    }),
    ...crimHistStudents.map((stuId): IncRecord => {
      const failed = stuId === 'usr-stu-c4';
      return {
        classId: 'cls-hist-2025-1-crim',
        studentId: stuId,
        permit: true,
        permits: { Prelim: true, Premid: true, Midterm: true, Prefinal: true, Final: true },
        incStatus: failed ? 'FAILED' : 'PASSED',
        completionStatus: true,
        dateComplied: '2025-10-20',
        finalAdjustment: 0,
      };
    }),
  ];

  const activities: Activity[] = [
    {
      id: 'act-hist-it-1',
      classId: 'cls-hist-2025-2-it',
      period: 'Prelim',
      date: '2026-01-28',
      title: 'REST API Design Quiz',
      type: 'Quiz',
      maxScore: 20,
      createdAt: archivedAtIt,
    },
    {
      id: 'act-hist-it-2',
      classId: 'cls-hist-2025-2-it',
      period: 'Final',
      date: '2026-03-18',
      title: 'Capstone Prototype Defense',
      type: 'Examination',
      maxScore: 50,
      createdAt: archivedAtIt,
    },
    {
      id: 'act-hist-crim-1',
      classId: 'cls-hist-2025-1-crim',
      period: 'Midterm',
      date: '2025-08-19',
      title: 'Criminal Law Case Digest',
      type: 'Assignment',
      maxScore: 30,
      createdAt: archivedAtCrim,
    },
  ];

  const activityScores: ActivityScore[] = [];
  itHistStudents.forEach((stuId, idx) => {
    const low = stuId === 'usr-stu-06';
    activityScores.push(
      { activityId: 'act-hist-it-1', studentId: stuId, score: low ? 11 : 17 + (idx % 3) },
      { activityId: 'act-hist-it-2', studentId: stuId, score: low ? 28 : 42 + (idx % 4) }
    );
  });
  crimHistStudents.forEach((stuId, idx) => {
    const low = stuId === 'usr-stu-c4';
    activityScores.push({
      activityId: 'act-hist-crim-1',
      studentId: stuId,
      score: low ? 16 : 25 + (idx % 4),
    });
  });

  const attendanceSessions: AttendanceSession[] = [
    {
      id: 'ses-hist-it-1',
      classId: 'cls-hist-2025-2-it',
      period: 'Prelim',
      date: '2026-01-19',
      topic: 'Modern Web Architecture & TypeScript Setup',
      status: 'closed',
      closedAt: archivedAtIt,
      createdAt: archivedAtIt,
    },
    {
      id: 'ses-hist-it-2',
      classId: 'cls-hist-2025-2-it',
      period: 'Final',
      date: '2026-03-16',
      topic: 'Final Integration Review',
      status: 'closed',
      closedAt: archivedAtIt,
      createdAt: archivedAtIt,
    },
    {
      id: 'ses-hist-crim-1',
      classId: 'cls-hist-2025-1-crim',
      period: 'Prelim',
      date: '2025-06-24',
      topic: 'Foundations of Criminology',
      status: 'closed',
      closedAt: archivedAtCrim,
      createdAt: archivedAtCrim,
    },
  ];

  const attendanceRecords: AttendanceRecord[] = [];
  itHistStudents.forEach((stuId, idx) => {
    attendanceRecords.push(
      {
        sessionId: 'ses-hist-it-1',
        studentId: stuId,
        status: stuId === 'usr-stu-06' ? 'Absent' : idx % 4 === 1 ? 'Late' : 'Present',
      },
      {
        sessionId: 'ses-hist-it-2',
        studentId: stuId,
        status: stuId === 'usr-stu-06' ? 'Absent' : 'Present',
      }
    );
  });
  crimHistStudents.forEach((stuId) => {
    attendanceRecords.push({
      sessionId: 'ses-hist-crim-1',
      studentId: stuId,
      status: stuId === 'usr-stu-c4' ? 'Late' : 'Present',
    });
  });

  return {
    classes,
    enrollments,
    grades,
    incRecords,
    activities,
    activityScores,
    attendanceSessions,
    attendanceRecords,
  };
}

