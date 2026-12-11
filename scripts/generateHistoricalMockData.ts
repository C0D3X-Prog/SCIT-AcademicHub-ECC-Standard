import 'dotenv/config';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { BACKUP_FORMAT_VERSION, validateDatabaseBackupPayload } from '../server/backupSchema';
import {
  createPreRestoreSnapshot,
  flushDb,
  getDatabaseRecordCounts,
  initDb,
  normalizeRestoredDatabase,
  saveDb,
} from '../server/db';
import { AcademicDatabase, createSeedDatabase, hashPassword, StoredUser } from '../server/seed';
import {
  computePeriodGrade,
  computeSemestralGrade,
  DEFAULT_COMPONENT_WEIGHTS,
  DEFAULT_PERIOD_MAX,
  DEFAULT_PERIOD_WEIGHTS,
  resolveDepartmentWeights,
} from '../src/lib/grading';
import { computeLegacyPermitFlag, createEmptyPeriodPermits } from '../src/lib/checklist';
import {
  AttendanceRecord,
  AttendanceSession,
  AttendanceStatus,
  ClassAssignment,
  ClassEnrollment,
  ComputedPeriodGrade,
  Department,
  GRADING_PERIODS,
  GradingPeriod,
  IncRecord,
  IncStatus,
  PeriodMaxConfig,
  PeriodPermits,
  Room,
  Section,
  StudentPeriodGrade,
  Subject,
} from '../src/types/academic';

const xlsxLib = (XLSX as unknown as { default?: typeof XLSX }).default ?? XLSX;

const GENERATED_ROOM_PREFIX = 'rm-hist-ay-';
const GENERATED_SUBJECT_PREFIX = 'sub-hist-ay-';
const GENERATED_SECTION_PREFIX = 'sec-hist-ay-';
const GENERATED_CLASS_PREFIX = 'cls-hist-ay-';
const GENERATED_ENROLLMENT_PREFIX = 'enr-hist-ay-';
const GENERATED_GRADE_PREFIX = 'grd-hist-ay-';
const GENERATED_SESSION_PREFIX = 'ses-hist-ay-';
const GENERATED_AUDIT_ID = 'aud-hist-ay-seed-2024-2026';

interface HistoricalTermSpec {
  code: string;
  academicYear: string;
  semester: string;
  enrolledAt: string;
  closedAt: string;
  periodDates: Record<GradingPeriod, string>;
}

const HISTORICAL_TERMS: readonly HistoricalTermSpec[] = [
  {
    code: '2024-1',
    academicYear: '2024-2025',
    semester: '1st Semester',
    enrolledAt: '2024-08-05T08:00:00.000Z',
    closedAt: '2024-12-18T17:00:00.000Z',
    periodDates: {
      Prelim: '2024-09-06',
      Premid: '2024-09-27',
      Midterm: '2024-10-18',
      Prefinal: '2024-11-15',
      Final: '2024-12-13',
    },
  },
  {
    code: '2024-2',
    academicYear: '2024-2025',
    semester: '2nd Semester',
    enrolledAt: '2025-01-13T08:00:00.000Z',
    closedAt: '2025-05-23T17:00:00.000Z',
    periodDates: {
      Prelim: '2025-02-07',
      Premid: '2025-02-28',
      Midterm: '2025-03-21',
      Prefinal: '2025-04-25',
      Final: '2025-05-16',
    },
  },
  {
    code: '2025-1',
    academicYear: '2025-2026',
    semester: '1st Semester',
    enrolledAt: '2025-08-04T08:00:00.000Z',
    closedAt: '2025-12-19T17:00:00.000Z',
    periodDates: {
      Prelim: '2025-09-05',
      Premid: '2025-09-26',
      Midterm: '2025-10-17',
      Prefinal: '2025-11-14',
      Final: '2025-12-12',
    },
  },
  {
    code: '2025-2',
    academicYear: '2025-2026',
    semester: '2nd Semester',
    enrolledAt: '2026-01-12T08:00:00.000Z',
    closedAt: '2026-05-22T17:00:00.000Z',
    periodDates: {
      Prelim: '2026-02-06',
      Premid: '2026-02-27',
      Midterm: '2026-03-20',
      Prefinal: '2026-04-24',
      Final: '2026-05-15',
    },
  },
];

const PROGRAM_DEFINITIONS: readonly {
  id: string;
  code: string;
  name: string;
  description: string;
  building: string;
  roomCount: number;
  subjectPrefix: string;
  subjectTopics: readonly string[];
}[] = [
  {
    id: 'dept-it',
    code: 'BSIT',
    name: 'Information Technology',
    description: 'Computing, Software & Systems Engineering',
    building: 'Tech Center',
    roomCount: 4,
    subjectPrefix: 'IT',
    subjectTopics: [
      'Computing Fundamentals',
      'Computer Programming 1',
      'Data Structures & Algorithms',
      'Discrete Mathematics',
      'Object-Oriented Programming',
      'Database Management Systems',
      'Computer Networks 1',
      'Web Systems & Technologies',
      'Operating Systems Architecture',
      'Software Engineering 1',
      'Human-Computer Interaction',
      'Information Management',
      'Integrative Programming',
      'Cloud & Virtualization Systems',
      'IT Capstone Project 1',
      'Network Security Essentials',
    ],
  },
  {
    id: 'dept-crim',
    code: 'BSCRIM',
    name: 'Criminology',
    description: 'Criminal Justice & Forensic Studies',
    building: 'Main Academic Hall',
    roomCount: 5,
    subjectPrefix: 'CRIM',
    subjectTopics: [
      'Introduction to Philippine Criminal Justice',
      'Theories of Crime Causation',
      'Fundamentals of Investigation',
      'Criminal Law Book 1',
      'Forensic Photography & Documentation',
      'Personal Identification Techniques',
      'Criminal Law Book 2',
      'Law Enforcement Administration',
      'Questioned Documents Examination',
      'Forensic Chemistry & Toxicology',
      'Fire Technology & Arson Investigation',
      'Traffic Management & Accident Investigation',
      'Criminal Procedure & Court Testimony',
      'Correctional Administration',
      'Cybercrime Investigation & Forensics',
      'Criminological Research & Ethics',
    ],
  },
  {
    id: 'dept-rt',
    code: 'BSRT',
    name: 'Radiologic Technology',
    description: 'Medical Imaging & Diagnostic Sciences',
    building: 'Allied Health Wing',
    roomCount: 4,
    subjectPrefix: 'RT',
    subjectTopics: [
      'Introduction to Radiologic Technology',
      'Human Anatomy & Physiology 1',
      'Radiation Physics & Equipment',
      'Patient Care in Diagnostic Imaging',
      'Radiographic Positioning 1',
      'Image Production & Evaluation',
      'Radiobiology & Radiation Protection',
      'Radiographic Positioning 2',
      'Digital Imaging & PACS Systems',
      'Contrast Media & Special Procedures',
      'Computed Tomography Principles',
      'Magnetic Resonance Imaging Basics',
      'Ultrasound & Nuclear Medicine Overview',
      'Radiographic Pathology',
      'Clinical Quality Assurance',
      'Radiologic Ethics & Jurisprudence',
    ],
  },
  {
    id: 'dept-hm',
    code: 'BSHM',
    name: 'Hospitality Management',
    description: 'Hotel, Culinary & Tourism Operations',
    building: 'Hospitality Pavilion',
    roomCount: 4,
    subjectPrefix: 'HM',
    subjectTopics: [
      'Macro Perspective of Tourism & Hospitality',
      'Risk Management & Food Safety',
      'Kitchen Essentials & Basic Food Prep',
      'Front Office Operations',
      'Housekeeping Management',
      'Philippine Regional Cuisine',
      'Food & Beverage Service Operations',
      'Hospitality Cost Control',
      'Bar & Beverage Management',
      'Meetings, Incentives & Events Management',
      'Hospitality Marketing Strategies',
      'Baking & Pastry Arts',
      'Rooms Division Revenue Management',
      'Sustainable Tourism Planning',
      'Strategic Hospitality Operations',
      'Hospitality Legal & Labor Standards',
    ],
  },
  {
    id: 'dept-nurs',
    code: 'BSN',
    name: 'Nursing',
    description: 'Clinical & Community Health Nursing',
    building: 'Nursing & Clinical Sciences Hall',
    roomCount: 5,
    subjectPrefix: 'NURS',
    subjectTopics: [
      'Theoretical Foundations in Nursing',
      'Anatomy & Physiology for Nurses',
      'Biochemistry & Cellular Health',
      'Health Assessment & Physical Exam',
      'Fundamentals of Nursing Practice',
      'Microbiology & Parasitology',
      'Community Health Nursing 1',
      'Pharmacology & Medication Safety',
      'Care of Mother, Child & Adolescent',
      'Nutrition & Diet Therapy',
      'Medical-Surgical Nursing 1',
      'Care of Clients with Maladaptive Behavior',
      'Medical-Surgical Nursing 2',
      'Emergency & Disaster Nursing',
      'Nursing Leadership & Management',
      'Nursing Research & Evidence Practice',
    ],
  },
];

interface InstructorSeedSpec {
  id: string;
  departmentId: string;
  email: string;
  fullName: string;
  identifier: string;
}

const INSTRUCTOR_ROSTER: readonly InstructorSeedSpec[] = [
  // BSIT (2)
  {
    id: 'usr-tch-1',
    departmentId: 'dept-it',
    email: 'prof.ramos@veritas.edu',
    fullName: 'Prof. Adrian Ramos',
    identifier: 'TCH-2026-01',
  },
  {
    id: 'usr-tch-hist-it-2',
    departmentId: 'dept-it',
    email: 'prof.soriano@veritas.edu',
    fullName: 'Prof. Bianca Soriano',
    identifier: 'TCH-IT-02',
  },
  // BSCRIM (4)
  {
    id: 'usr-tch-2',
    departmentId: 'dept-crim',
    email: 'prof.santos@veritas.edu',
    fullName: 'Prof. Lorna Santos',
    identifier: 'TCH-2026-02',
  },
  {
    id: 'usr-tch-hist-crim-2',
    departmentId: 'dept-crim',
    email: 'prof.bautista@veritas.edu',
    fullName: 'Prof. Rafael Bautista',
    identifier: 'TCH-CRIM-02',
  },
  {
    id: 'usr-tch-hist-crim-3',
    departmentId: 'dept-crim',
    email: 'prof.tolentino@veritas.edu',
    fullName: 'Prof. Marisol Tolentino',
    identifier: 'TCH-CRIM-03',
  },
  {
    id: 'usr-tch-hist-crim-4',
    departmentId: 'dept-crim',
    email: 'prof.vergara@veritas.edu',
    fullName: 'Prof. Jericho Vergara',
    identifier: 'TCH-CRIM-04',
  },
  // BSRT (3)
  {
    id: 'usr-tch-3',
    departmentId: 'dept-rt',
    email: 'prof.lim@veritas.edu',
    fullName: 'Prof. Hector Lim',
    identifier: 'TCH-2026-03',
  },
  {
    id: 'usr-tch-hist-rt-2',
    departmentId: 'dept-rt',
    email: 'prof.deleon@veritas.edu',
    fullName: 'Prof. Camille De Leon',
    identifier: 'TCH-RT-02',
  },
  {
    id: 'usr-tch-hist-rt-3',
    departmentId: 'dept-rt',
    email: 'prof.evangelista@veritas.edu',
    fullName: 'Prof. Noel Evangelista',
    identifier: 'TCH-RT-03',
  },
  // BSHM (2)
  {
    id: 'usr-tch-hist-hm-1',
    departmentId: 'dept-hm',
    email: 'prof.mercado@veritas.edu',
    fullName: 'Prof. Katrina Mercado',
    identifier: 'TCH-HM-01',
  },
  {
    id: 'usr-tch-hist-hm-2',
    departmentId: 'dept-hm',
    email: 'prof.magbanua@veritas.edu',
    fullName: 'Prof. Paolo Magbanua',
    identifier: 'TCH-HM-02',
  },
  // BSN (4)
  {
    id: 'usr-tch-hist-nurs-1',
    departmentId: 'dept-nurs',
    email: 'prof.villanueva@veritas.edu',
    fullName: 'Prof. Theresa Villanueva',
    identifier: 'TCH-NURS-01',
  },
  {
    id: 'usr-tch-hist-nurs-2',
    departmentId: 'dept-nurs',
    email: 'prof.pangilinan@veritas.edu',
    fullName: 'Prof. Gabriel Pangilinan',
    identifier: 'TCH-NURS-02',
  },
  {
    id: 'usr-tch-hist-nurs-3',
    departmentId: 'dept-nurs',
    email: 'prof.quirino@veritas.edu',
    fullName: 'Prof. Vanessa Quirino',
    identifier: 'TCH-NURS-03',
  },
  {
    id: 'usr-tch-hist-nurs-4',
    departmentId: 'dept-nurs',
    email: 'prof.castellano@veritas.edu',
    fullName: 'Prof. Dominic Castellano',
    identifier: 'TCH-NURS-04',
  },
];

// 21 non-overlapping schedule slots per week
const SCHEDULE_SLOTS: readonly string[] = [
  'Mon / Wed 7:30 AM - 9:00 AM',
  'Mon / Wed 9:00 AM - 10:30 AM',
  'Mon / Wed 10:30 AM - 12:00 PM',
  'Mon / Wed 1:00 PM - 2:30 PM',
  'Mon / Wed 2:30 PM - 4:00 PM',
  'Mon / Wed 4:00 PM - 5:30 PM',
  'Mon / Wed 5:30 PM - 7:00 PM',
  'Tue / Thu 7:30 AM - 9:00 AM',
  'Tue / Thu 9:00 AM - 10:30 AM',
  'Tue / Thu 10:30 AM - 12:00 PM',
  'Tue / Thu 1:00 PM - 2:30 PM',
  'Tue / Thu 2:30 PM - 4:00 PM',
  'Tue / Thu 4:00 PM - 5:30 PM',
  'Tue / Thu 5:30 PM - 7:00 PM',
  'Fri / Sat 7:30 AM - 9:00 AM',
  'Fri / Sat 9:00 AM - 10:30 AM',
  'Fri / Sat 10:30 AM - 12:00 PM',
  'Fri / Sat 1:00 PM - 2:30 PM',
  'Fri / Sat 2:30 PM - 4:00 PM',
  'Fri / Sat 4:00 PM - 5:30 PM',
  'Fri / Sat 5:30 PM - 7:00 PM',
];

const CLASS_COLORS: readonly string[] = [
  '#2563eb',
  '#0f766e',
  '#7c3aed',
  '#b45309',
  '#be123c',
  '#0369a1',
];

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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

function resolveImportFilePath(): string {
  const candidates: string[] = [];
  if (process.env.HISTORICAL_IMPORT_FILE?.trim()) {
    candidates.push(process.env.HISTORICAL_IMPORT_FILE.trim());
  }
  candidates.push(
    'super_admin_students_bulk_import.xlsx',
    'data/super_admin_students_bulk_import.xlsx',
    'public/assets/aistudio/super_admin_students_bulk_import.xlsx',
    'public/assets/aistudio/super_admin_students_bulk_import_94fc916b.csv'
  );

  for (const rel of candidates) {
    const resolved = path.resolve(process.cwd(), rel);
    if (fs.existsSync(resolved)) {
      return resolved;
    }
  }

  const assetsDir = path.resolve(process.cwd(), 'public/assets/aistudio');
  if (fs.existsSync(assetsDir)) {
    const files = fs.readdirSync(assetsDir);
    const match = files.find(
      (file) =>
        file.startsWith('super_admin_students_bulk_import') &&
        (file.endsWith('.xlsx') || file.endsWith('.csv'))
    );
    if (match) {
      return path.join(assetsDir, match);
    }
  }

  throw new Error(
    'Could not locate super_admin_students_bulk_import.xlsx or super_admin_students_bulk_import*.csv. ' +
      'Place the file in the workspace root or set HISTORICAL_IMPORT_FILE.'
  );
}

interface ParsedStudentRow {
  identifier: string;
  fullName: string;
  email: string;
  courseCode: string;
  yearLevel: number;
  rfid: string | null;
}

async function loadImportStudents(filePath: string): Promise<ParsedStudentRow[]> {
  const buffer = await fsPromises.readFile(filePath);
  const workbook = xlsxLib.read(buffer, { type: 'buffer' });
  const sheetName =
    workbook.SheetNames.find((n) => n.trim().toLowerCase() === 'students') ??
    workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error(`No worksheet found in ${filePath}`);
  }
  const sheet = workbook.Sheets[sheetName];
  const rows = xlsxLib.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  const parsed: ParsedStudentRow[] = [];
  const seenIdentifiers = new Set<string>();
  const seenEmails = new Set<string>();

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const identifier = String(row['Student ID'] ?? '').trim();
    const fullName = String(row['Full Name'] ?? '').trim();
    const email = String(row['Email'] ?? '').trim().toLowerCase();
    const courseCode = String(row['Course'] ?? '').trim().toUpperCase();
    const yearRaw = Number(row['Year']);
    const yearLevel = Number.isFinite(yearRaw)
      ? Math.min(6, Math.max(1, Math.trunc(yearRaw)))
      : 1;
    const rfidRaw = String(row['RFID'] ?? '').trim();
    const rfid = rfidRaw ? rfidRaw : null;

    if (!identifier || !fullName || !email || !courseCode) {
      throw new Error(`Invalid student row at index ${i + 2}: missing required field.`);
    }
    const idKey = identifier.toLowerCase();
    if (seenIdentifiers.has(idKey)) {
      throw new Error(`Duplicate Student ID "${identifier}" at row ${i + 2}.`);
    }
    if (seenEmails.has(email)) {
      throw new Error(`Duplicate Email "${email}" at row ${i + 2}.`);
    }
    seenIdentifiers.add(idKey);
    seenEmails.add(email);

    parsed.push({
      identifier,
      fullName,
      email,
      courseCode,
      yearLevel,
      rfid,
    });
  }

  return parsed;
}

function clampScore(value: number, max: number): number {
  const rounded = Math.round(value * 2) / 2;
  return Math.max(0, Math.min(max, rounded));
}

function buildScoresForOutcome(params: {
  outcome: IncStatus;
  tierRatio: number;
  periodMaxScores: Record<GradingPeriod, PeriodMaxConfig>;
  componentWeights: ClassAssignment['componentWeights'];
  periodWeights: ClassAssignment['periodWeights'];
  passingGrade: number;
  rng: () => number;
}): {
  periodInputs: Record<
    GradingPeriod,
    {
      qaScore: number;
      profScore: number;
      attScore: number;
      attitudeScore: number;
      examScore: number;
      adjustment: number;
    }
  >;
  permits: PeriodPermits;
  completionStatus: boolean;
} {
  const { outcome, tierRatio, periodMaxScores, componentWeights, periodWeights, passingGrade, rng } =
    params;

  const periodInputs = {} as Record<
    GradingPeriod,
    {
      qaScore: number;
      profScore: number;
      attScore: number;
      attitudeScore: number;
      examScore: number;
      adjustment: number;
    }
  >;

  const makePeriodEntry = (ratio: number, maxCfg: PeriodMaxConfig) => {
    const jitter = () => (rng() - 0.5) * 0.14;
    const qaRatio = Math.max(0.05, Math.min(1, ratio + jitter()));
    const attRatio = Math.max(0.05, Math.min(1, ratio + 0.08 + jitter() * 0.5));
    const examRatio = Math.max(0.05, Math.min(1, ratio - 0.03 + jitter()));
    return {
      qaScore: clampScore(maxCfg.qaMax * qaRatio, maxCfg.qaMax),
      profScore: maxCfg.profMax > 0 ? clampScore(maxCfg.profMax * qaRatio, maxCfg.profMax) : 0,
      attScore: clampScore(maxCfg.attMax * attRatio, maxCfg.attMax),
      attitudeScore: clampScore(maxCfg.attitudeMax * attRatio, maxCfg.attitudeMax),
      examScore: clampScore(maxCfg.examMax * examRatio, maxCfg.examMax),
      adjustment: 0,
    };
  };

  if (outcome === 'DROPPED') {
    for (const period of GRADING_PERIODS) {
      const maxCfg = periodMaxScores[period];
      if (period === 'Prelim') {
        periodInputs[period] = makePeriodEntry(0.45 + rng() * 0.2, maxCfg);
      } else {
        periodInputs[period] = {
          qaScore: 0,
          profScore: 0,
          attScore: 0,
          attitudeScore: 0,
          examScore: 0,
          adjustment: 0,
        };
      }
    }
    return {
      periodInputs,
      permits: { Prelim: true, Premid: false, Midterm: false, Prefinal: false, Final: false },
      completionStatus: false,
    };
  }

  if (outcome === 'INCOMPLETE') {
    const missingTwo = rng() < 0.35;
    for (const period of GRADING_PERIODS) {
      const maxCfg = periodMaxScores[period];
      if (period === 'Final' || (missingTwo && period === 'Prefinal')) {
        periodInputs[period] = {
          qaScore: 0,
          profScore: 0,
          attScore: 0,
          attitudeScore: 0,
          examScore: 0,
          adjustment: 0,
        };
      } else {
        periodInputs[period] = makePeriodEntry(0.65 + rng() * 0.25, maxCfg);
      }
    }
    return {
      periodInputs,
      permits: {
        Prelim: true,
        Premid: true,
        Midterm: true,
        Prefinal: !missingTwo,
        Final: false,
      },
      completionStatus: false,
    };
  }

  // PASSED or FAILED: all 5 permits checked; guarantee computed semestral grade aligns strictly
  const targetBaseRatio = outcome === 'PASSED' ? tierRatio : 0.24 + rng() * 0.26;
  for (const period of GRADING_PERIODS) {
    periodInputs[period] = makePeriodEntry(targetBaseRatio, periodMaxScores[period]);
  }

  const evaluateSemestral = () => {
    const periodResults = {} as Record<GradingPeriod, ComputedPeriodGrade>;
    for (const period of GRADING_PERIODS) {
      periodResults[period] = computePeriodGrade(
        periodInputs[period],
        periodMaxScores[period],
        componentWeights,
        passingGrade
      );
    }
    return computeSemestralGrade(periodResults, 0, periodWeights, passingGrade, outcome);
  };

  let sem = evaluateSemestral();
  if (outcome === 'PASSED' && sem.finalExact < passingGrade) {
    for (const period of GRADING_PERIODS) {
      const maxCfg = periodMaxScores[period];
      periodInputs[period] = makePeriodEntry(0.76, maxCfg);
    }
    sem = evaluateSemestral();
  } else if (outcome === 'FAILED' && sem.finalExact >= passingGrade) {
    for (const period of GRADING_PERIODS) {
      const maxCfg = periodMaxScores[period];
      periodInputs[period] = makePeriodEntry(0.32, maxCfg);
    }
    sem = evaluateSemestral();
  }

  return {
    periodInputs,
    permits: createEmptyPeriodPermits(true),
    completionStatus: outcome === 'PASSED',
  };
}

function pickAttendanceStatus(outcome: IncStatus, periodIdx: number, rng: () => number): AttendanceStatus {
  const roll = rng();
  if (outcome === 'PASSED') {
    if (roll < 0.84) return 'Present';
    if (roll < 0.92) return 'Late';
    if (roll < 0.96) return 'Excused';
    return 'Absent';
  }
  if (outcome === 'FAILED') {
    if (roll < 0.55) return 'Absent';
    if (roll < 0.78) return 'Late';
    return 'Present';
  }
  if (outcome === 'INCOMPLETE') {
    if (periodIdx >= 3) {
      return roll < 0.7 ? 'Absent' : 'Late';
    }
    return roll < 0.65 ? 'Present' : roll < 0.85 ? 'Late' : 'Absent';
  }
  // DROPPED
  if (periodIdx === 0) {
    return roll < 0.5 ? 'Present' : 'Late';
  }
  return 'Absent';
}

async function readExistingDatabase(): Promise<{ db: AcademicDatabase; existedOnDisk: boolean }> {
  const dbPath = path.resolve(process.cwd(), 'data', 'academic_db.json');
  if (fs.existsSync(dbPath)) {
    const db = await initDb();
    return { db: structuredClone(db), existedOnDisk: true };
  }
  const seeded = await createSeedDatabase();
  normalizeRestoredDatabase(seeded);
  return { db: seeded, existedOnDisk: false };
}

async function main(): Promise<void> {
  const seedPassword = process.env.SEED_DEFAULT_PASSWORD?.trim();
  if (!seedPassword || seedPassword.length < 6) {
    throw new Error(
      'Missing or too-short SEED_DEFAULT_PASSWORD environment variable (min 6 characters). ' +
        'Set SEED_DEFAULT_PASSWORD in .env or your shell environment before running seed:historical.'
    );
  }

  const importFilePath = resolveImportFilePath();
  console.log(`Reading students from: ${path.relative(process.cwd(), importFilePath)}`);
  const importedStudents = await loadImportStudents(importFilePath);
  console.log(`Parsed ${importedStudents.length} students from import file.`);

  const { db: existingDb } = await readExistingDatabase();
  const db = structuredClone(existingDb);

  // Preserve rollback snapshot before making modifications
  await createPreRestoreSnapshot(existingDb);
  console.log('Created pre-restore snapshot at data/academic_db.pre-restore.json');

  // Hash default password once for any newly created accounts
  const defaultPasswordHash = await hashPassword(seedPassword);

  // 1. Ensure all 5 departments exist with weights & rubrics
  const deptByCode = new Map<string, Department>();
  const deptById = new Map<string, Department>();
  for (const dept of db.departments) {
    deptByCode.set(dept.code.toUpperCase(), dept);
    deptById.set(dept.id, dept);
  }

  for (const def of PROGRAM_DEFINITIONS) {
    let dept = deptById.get(def.id) ?? deptByCode.get(def.code);
    if (!dept) {
      const weights = resolveDepartmentWeights(null, db.settings);
      dept = {
        id: def.id,
        code: def.code,
        name: def.name,
        description: def.description,
        componentWeights: weights.componentWeights,
        periodWeights: weights.periodWeights,
        componentLabels: weights.componentLabels,
        gradingRubric: weights.gradingRubric,
      };
      db.departments.push(dept);
    } else {
      const resolved = resolveDepartmentWeights(dept, db.settings);
      dept.componentWeights = dept.componentWeights ?? resolved.componentWeights;
      dept.periodWeights = dept.periodWeights ?? resolved.periodWeights;
      dept.componentLabels = dept.componentLabels ?? resolved.componentLabels;
      dept.gradingRubric =
        Array.isArray(dept.gradingRubric) && dept.gradingRubric.length > 0
          ? dept.gradingRubric
          : resolved.gradingRubric;
    }
    deptByCode.set(dept.code.toUpperCase(), dept);
    deptById.set(dept.id, dept);
  }

  // 2. Ensure at least 2 active instructors per department (preserving existing accounts)
  const userById = new Map<string, StoredUser>(db.users.map((u) => [u.id, u]));
  const userByIdentifierLower = new Map<string, StoredUser>(
    db.users.map((u) => [u.identifier.trim().toLowerCase(), u])
  );
  const userByEmailLower = new Map<string, StoredUser>(
    db.users.map((u) => [u.email.trim().toLowerCase(), u])
  );

  for (const spec of INSTRUCTOR_ROSTER) {
    const existing =
      userById.get(spec.id) ??
      userByIdentifierLower.get(spec.identifier.toLowerCase()) ??
      userByEmailLower.get(spec.email.toLowerCase());

    if (existing) {
      existing.role = 'teacher';
      existing.departmentId = spec.departmentId;
      existing.active = true;
      continue;
    }

    const created: StoredUser = {
      id: spec.id,
      email: spec.email,
      fullName: spec.fullName,
      role: 'teacher',
      departmentId: spec.departmentId,
      identifier: spec.identifier,
      active: true,
      createdAt: '2024-06-01T08:00:00.000Z',
      passwordHash: defaultPasswordHash,
    };
    db.users.push(created);
    userById.set(created.id, created);
    userByIdentifierLower.set(created.identifier.toLowerCase(), created);
    userByEmailLower.set(created.email.toLowerCase(), created);
  }

  // Verify >= 2 active instructors per department
  const activeInstructorsByDept = new Map<string, StoredUser[]>();
  for (const def of PROGRAM_DEFINITIONS) {
    const dept = deptByCode.get(def.code)!;
    const list = db.users
      .filter((u) => u.role === 'teacher' && u.active && u.departmentId === dept.id)
      .sort((a, b) => a.id.localeCompare(b.id));
    if (list.length < 2) {
      throw new Error(`Department ${dept.code} has fewer than 2 active instructors.`);
    }
    activeInstructorsByDept.set(dept.id, list);
  }

  // 3. Upsert all 3,700 students from import file
  const importedStudentUsers: StoredUser[] = [];
  for (const row of importedStudents) {
    const dept = deptByCode.get(row.courseCode);
    if (!dept) {
      throw new Error(`Unknown Course code "${row.courseCode}" for Student ID ${row.identifier}`);
    }

    const existing =
      userByIdentifierLower.get(row.identifier.toLowerCase()) ??
      userByEmailLower.get(row.email.toLowerCase());

    if (existing) {
      existing.fullName = row.fullName;
      existing.email = row.email;
      existing.role = 'student';
      existing.departmentId = dept.id;
      existing.yearLevel = row.yearLevel;
      existing.rfid = row.rfid;
      existing.identifier = row.identifier;
      existing.active = true;
      importedStudentUsers.push(existing);
    } else {
      const safeId = `usr-csv-${row.identifier.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      const created: StoredUser = {
        id: safeId,
        email: row.email,
        fullName: row.fullName,
        role: 'student',
        departmentId: dept.id,
        yearLevel: row.yearLevel,
        identifier: row.identifier,
        rfid: row.rfid,
        active: true,
        createdAt: '2024-06-01T08:00:00.000Z',
        passwordHash: defaultPasswordHash,
      };
      db.users.push(created);
      userById.set(created.id, created);
      userByIdentifierLower.set(created.identifier.toLowerCase(), created);
      userByEmailLower.set(created.email.toLowerCase(), created);
      importedStudentUsers.push(created);
    }
  }

  // 4. Cleanly remove any previously generated historical-ay records for idempotency
  const prevGeneratedClassIds = new Set(
    db.classes.filter((c) => c.id.startsWith(GENERATED_CLASS_PREFIX)).map((c) => c.id)
  );
  const prevGeneratedSessionIds = new Set(
    db.attendanceSessions
      .filter((s) => s.id.startsWith(GENERATED_SESSION_PREFIX) || prevGeneratedClassIds.has(s.classId))
      .map((s) => s.id)
  );

  db.classes = db.classes.filter((c) => !c.id.startsWith(GENERATED_CLASS_PREFIX));
  db.enrollments = db.enrollments.filter(
    (e) => !e.id.startsWith(GENERATED_ENROLLMENT_PREFIX) && !prevGeneratedClassIds.has(e.classId)
  );
  db.grades = db.grades.filter(
    (g) => !g.id.startsWith(GENERATED_GRADE_PREFIX) && !prevGeneratedClassIds.has(g.classId)
  );
  db.incRecords = db.incRecords.filter((r) => !prevGeneratedClassIds.has(r.classId));
  db.attendanceSessions = db.attendanceSessions.filter(
    (s) => !s.id.startsWith(GENERATED_SESSION_PREFIX) && !prevGeneratedClassIds.has(s.classId)
  );
  db.attendanceRecords = db.attendanceRecords.filter(
    (r) => !prevGeneratedSessionIds.has(r.sessionId)
  );
  db.sections = db.sections.filter((s) => !s.id.startsWith(GENERATED_SECTION_PREFIX));
  db.subjects = db.subjects.filter((s) => !s.id.startsWith(GENERATED_SUBJECT_PREFIX));
  db.rooms = db.rooms.filter((r) => !r.id.startsWith(GENERATED_ROOM_PREFIX));
  db.auditLogs = db.auditLogs.filter((a) => a.id !== GENERATED_AUDIT_ID);

  // 5. Ensure rooms per department
  const headByDept = new Map<string, string>();
  for (const user of db.users) {
    if (user.role === 'program_head' && user.departmentId && !headByDept.has(user.departmentId)) {
      headByDept.set(user.departmentId, user.id);
    }
  }

  const roomsByDept = new Map<string, Room[]>();
  for (const def of PROGRAM_DEFINITIONS) {
    const dept = deptByCode.get(def.code)!;
    const existingDeptRooms = db.rooms.filter((r) => r.departmentId === dept.id);
    const needed = Math.max(0, def.roomCount - existingDeptRooms.length);
    for (let idx = 1; idx <= needed; idx += 1) {
      const room: Room = {
        id: `${GENERATED_ROOM_PREFIX}${def.code.toLowerCase()}-${idx}`,
        name: `${def.code} Hall ${100 + idx}`,
        capacity: 55,
        building: def.building,
        departmentId: dept.id,
        createdByUserId: headByDept.get(dept.id) ?? null,
      };
      db.rooms.push(room);
      existingDeptRooms.push(room);
    }
    roomsByDept.set(dept.id, existingDeptRooms);
  }

  // 6. Ensure 2 curriculum subjects per (department, yearLevel 1..4, semester 1..2)
  const subjectsByKey = new Map<string, Subject[]>();
  for (const def of PROGRAM_DEFINITIONS) {
    const dept = deptByCode.get(def.code)!;
    let topicCursor = 0;
    for (let yearLevel = 1; yearLevel <= 4; yearLevel += 1) {
      for (const semIdx of [1, 2] as const) {
        const key = `${dept.id}::${yearLevel}::${semIdx}`;
        const list: Subject[] = [];
        for (let slot = 1; slot <= 2; slot += 1) {
          const title = def.subjectTopics[topicCursor % def.subjectTopics.length];
          topicCursor += 1;
          const courseNum = yearLevel * 100 + (semIdx - 1) * 10 + slot;
          const sub: Subject = {
            id: `${GENERATED_SUBJECT_PREFIX}${def.code.toLowerCase()}-y${yearLevel}-s${semIdx}-${slot}`,
            code: `${def.subjectPrefix} ${courseNum}`,
            title,
            units: 3,
            departmentId: dept.id,
            allowCrossCourse: false,
            allowedDepartmentIds: [],
          };
          db.subjects.push(sub);
          list.push(sub);
        }
        subjectsByKey.set(key, list);
      }
    }
  }

  // 7. Partition the 3,700 students by (departmentId, yearLevel) into ~40-50 student sections
  interface SectionCohort {
    section: Section;
    students: StoredUser[];
  }
  const cohortsByDept = new Map<string, SectionCohort[]>();

  const studentsByDeptYear = new Map<string, StoredUser[]>();
  for (const stu of importedStudentUsers) {
    const deptId = stu.departmentId ?? 'dept-it';
    const yearLevel = stu.yearLevel ?? 1;
    const key = `${deptId}::${yearLevel}`;
    const arr = studentsByDeptYear.get(key) ?? [];
    arr.push(stu);
    studentsByDeptYear.set(key, arr);
  }

  for (const def of PROGRAM_DEFINITIONS) {
    const dept = deptByCode.get(def.code)!;
    const deptCohorts: SectionCohort[] = [];

    for (let yearLevel = 1; yearLevel <= 4; yearLevel += 1) {
      const group = (studentsByDeptYear.get(`${dept.id}::${yearLevel}`) ?? []).sort((a, b) =>
        a.identifier.localeCompare(b.identifier)
      );
      if (group.length === 0) continue;

      const sectionCount = Math.max(1, Math.round(group.length / 45));
      const baseSize = Math.floor(group.length / sectionCount);
      const remainder = group.length % sectionCount;

      let cursor = 0;
      for (let sIdx = 0; sIdx < sectionCount; sIdx += 1) {
        const size = baseSize + (sIdx < remainder ? 1 : 0);
        const slice = group
          .slice(cursor, cursor + size)
          .sort((a, b) => a.fullName.localeCompare(b.fullName));
        cursor += size;

        const letter = String.fromCharCode(65 + sIdx);
        const section: Section = {
          id: `${GENERATED_SECTION_PREFIX}${def.code.toLowerCase()}-${yearLevel}${letter.toLowerCase()}`,
          name: `${def.code} ${yearLevel}${letter}`,
          yearLevel,
          departmentId: dept.id,
        };
        db.sections.push(section);
        deptCohorts.push({ section, students: slice });
      }
    }
    cohortsByDept.set(dept.id, deptCohorts);
  }

  // 8. Generate 4 historical terms (2024-2025 & 2025-2026, 1st & 2nd Semesters)
  const outcomeCounts: Record<IncStatus, number> = {
    PASSED: 0,
    FAILED: 0,
    INCOMPLETE: 0,
    DROPPED: 0,
  };
  let generatedClassesCount = 0;
  let generatedEnrollmentsCount = 0;
  let generatedGradesCount = 0;
  let generatedSessionsCount = 0;
  let generatedAttendanceRecordsCount = 0;

  const passingGrade = db.settings.passingGrade;
  const periodMaxScores = makeDefaultPeriodMax();

  for (let termIdx = 0; termIdx < HISTORICAL_TERMS.length; termIdx += 1) {
    const term = HISTORICAL_TERMS[termIdx];
    const semNum = term.semester.startsWith('1st') ? 1 : 2;

    const usedTeacherSlots = new Set<string>();
    const usedRoomSlots = new Set<string>();
    const usedSectionSlots = new Set<string>();

    for (const def of PROGRAM_DEFINITIONS) {
      const dept = deptByCode.get(def.code)!;
      const resolvedWeights = resolveDepartmentWeights(dept, db.settings);
      const componentWeights = resolvedWeights.componentWeights ?? { ...DEFAULT_COMPONENT_WEIGHTS };
      const periodWeights = resolvedWeights.periodWeights ?? { ...DEFAULT_PERIOD_WEIGHTS };

      const deptInstructors = activeInstructorsByDept.get(dept.id)!;
      const deptRooms = roomsByDept.get(dept.id)!;
      const deptCohorts = cohortsByDept.get(dept.id) ?? [];

      let deptClassCounter = 0;

      for (const cohort of deptCohorts) {
        const subjects =
          subjectsByKey.get(`${dept.id}::${cohort.section.yearLevel}::${semNum}`) ?? [];

        for (let subIdx = 0; subIdx < subjects.length; subIdx += 1) {
          const subject = subjects[subIdx];
          const globalClassSeq = deptClassCounter;
          deptClassCounter += 1;

          // Pick teacher evenly across department's instructors, finding first conflict-free (room, slot)
          let chosenTeacher =
            deptInstructors[(globalClassSeq + termIdx) % deptInstructors.length];
          let chosenRoom = deptRooms[(globalClassSeq + termIdx) % deptRooms.length];
          let chosenSlot = SCHEDULE_SLOTS[globalClassSeq % SCHEDULE_SLOTS.length];
          let assigned = false;

          for (let tOffset = 0; tOffset < deptInstructors.length && !assigned; tOffset += 1) {
            const candidateTeacher =
              deptInstructors[(globalClassSeq + termIdx + tOffset) % deptInstructors.length];
            for (let sOffset = 0; sOffset < SCHEDULE_SLOTS.length && !assigned; sOffset += 1) {
              const candidateSlot =
                SCHEDULE_SLOTS[(globalClassSeq + sOffset) % SCHEDULE_SLOTS.length];
              if (usedTeacherSlots.has(`${candidateTeacher.id}::${candidateSlot}`)) continue;
              if (usedSectionSlots.has(`${cohort.section.id}::${candidateSlot}`)) continue;

              for (let rOffset = 0; rOffset < deptRooms.length; rOffset += 1) {
                const candidateRoom =
                  deptRooms[(globalClassSeq + termIdx + rOffset) % deptRooms.length];
                if (!usedRoomSlots.has(`${candidateRoom.id}::${candidateSlot}`)) {
                  chosenTeacher = candidateTeacher;
                  chosenRoom = candidateRoom;
                  chosenSlot = candidateSlot;
                  assigned = true;
                  break;
                }
              }
            }
          }

          if (!assigned) {
            throw new Error(
              `Unable to allocate conflict-free schedule slot for ${cohort.section.name} in ${term.academicYear} ${term.semester}`
            );
          }

          usedTeacherSlots.add(`${chosenTeacher.id}::${chosenSlot}`);
          usedRoomSlots.add(`${chosenRoom.id}::${chosenSlot}`);
          usedSectionSlots.add(`${cohort.section.id}::${chosenSlot}`);

          const classId = `${GENERATED_CLASS_PREFIX}${term.code}-${def.code.toLowerCase()}-${cohort.section.yearLevel}${cohort.section.name.slice(-1).toLowerCase()}-s${subIdx + 1}`;

          const cls: ClassAssignment = {
            id: classId,
            departmentId: dept.id,
            subjectId: subject.id,
            sectionId: cohort.section.id,
            roomId: chosenRoom.id,
            scheduleSlot: chosenSlot,
            teacherId: chosenTeacher.id,
            color: CLASS_COLORS[(globalClassSeq + subIdx) % CLASS_COLORS.length],
            academicYear: term.academicYear,
            semester: term.semester,
            componentWeights: { ...componentWeights },
            periodWeights: { ...periodWeights },
            periodMaxScores: makeDefaultPeriodMax(),
            releases: {
              Prelim: true,
              Premid: true,
              Midterm: true,
              Prefinal: true,
              Final: true,
            },
          };
          db.classes.push(cls);
          generatedClassesCount += 1;

          // Create 5 closed attendance sessions (1 per grading period)
          const classSessions: AttendanceSession[] = [];
          for (let pIdx = 0; pIdx < GRADING_PERIODS.length; pIdx += 1) {
            const period = GRADING_PERIODS[pIdx];
            const sesDate = term.periodDates[period];
            const session: AttendanceSession = {
              id: `${GENERATED_SESSION_PREFIX}${classId}-p${pIdx + 1}`,
              classId,
              period,
              date: sesDate,
              topic: `${subject.code} ${period} Session`,
              status: 'closed',
              startedAt: `${sesDate}T08:00:00.000Z`,
              closedAt: `${sesDate}T10:00:00.000Z`,
              createdAt: `${sesDate}T08:00:00.000Z`,
            };
            db.attendanceSessions.push(session);
            classSessions.push(session);
            generatedSessionsCount += 1;
          }

          // Enroll every student in the section and generate deterministic grades, incRecords, & attendance
          for (let mIdx = 0; mIdx < cohort.students.length; mIdx += 1) {
            const student = cohort.students[mIdx];
            const rng = mulberry32(fnv1a32(`${classId}::${student.identifier}`));

            const roll = rng();
            let outcome: IncStatus;
            if (roll < 0.74) {
              outcome = 'PASSED';
            } else if (roll < 0.86) {
              outcome = 'FAILED';
            } else if (roll < 0.95) {
              outcome = 'INCOMPLETE';
            } else {
              outcome = 'DROPPED';
            }
            outcomeCounts[outcome] += 1;

            // Varied passing performance bands (75-97)
            const tierRoll = rng();
            const tierRatio =
              tierRoll < 0.2
                ? 0.9 + rng() * 0.08
                : tierRoll < 0.55
                  ? 0.78 + rng() * 0.11
                  : 0.63 + rng() * 0.14;

            const enrollment: ClassEnrollment = {
              id: `${GENERATED_ENROLLMENT_PREFIX}${classId}-${student.id}`,
              classId,
              studentId: student.id,
              masterlistNo: mIdx + 1,
              enrolledAt: term.enrolledAt,
              status: outcome === 'DROPPED' ? 'dropped' : 'active',
              ...(outcome === 'DROPPED'
                ? {
                    droppedAt: `${term.periodDates.Premid}T12:00:00.000Z`,
                    dropReason: 'Excessive absences / official withdrawal',
                    droppedByUserId: chosenTeacher.id,
                  }
                : {}),
            };
            db.enrollments.push(enrollment);
            generatedEnrollmentsCount += 1;

            const { periodInputs, permits, completionStatus } = buildScoresForOutcome({
              outcome,
              tierRatio,
              periodMaxScores,
              componentWeights,
              periodWeights,
              passingGrade,
              rng,
            });

            for (const period of GRADING_PERIODS) {
              const pInput = periodInputs[period];
              const gradeRow: StudentPeriodGrade = {
                id: `${GENERATED_GRADE_PREFIX}${classId}-${student.id}-${period.toLowerCase()}`,
                classId,
                studentId: student.id,
                period,
                qaScore: pInput.qaScore,
                profScore: pInput.profScore,
                attScore: pInput.attScore,
                attitudeScore: pInput.attitudeScore,
                examScore: pInput.examScore,
                adjustment: pInput.adjustment,
                updatedAt: term.closedAt,
              };
              db.grades.push(gradeRow);
              generatedGradesCount += 1;
            }

            const incRecord: IncRecord = {
              classId,
              studentId: student.id,
              permit: computeLegacyPermitFlag(permits),
              permits,
              incStatus: outcome,
              completionStatus,
              dateComplied: outcome === 'PASSED' ? term.closedAt.slice(0, 10) : '',
              finalAdjustment: 0,
            };
            db.incRecords.push(incRecord);

            for (let pIdx = 0; pIdx < classSessions.length; pIdx += 1) {
              const ses = classSessions[pIdx];
              const attStatus = pickAttendanceStatus(outcome, pIdx, rng);
              const rec: AttendanceRecord = {
                sessionId: ses.id,
                studentId: student.id,
                status: attStatus,
                recordedVia: 'manual',
                recordedAt: ses.closedAt ?? ses.createdAt,
              };
              db.attendanceRecords.push(rec);
              generatedAttendanceRecordsCount += 1;
            }
          }
        }
      }
    }
  }

  // Record audit trail entry idempotently
  db.auditLogs.unshift({
    id: GENERATED_AUDIT_ID,
    actorId: 'usr-super-1',
    actorName: 'Dr. Elena Mendoza',
    actorRole: 'super_admin',
    action: 'HISTORICAL_DATA_SEEDED',
    entityType: 'SystemDatabase',
    entityId: 'historical-ay-2024-2026',
    details: `Seeded ${importedStudents.length} students and ${generatedClassesCount} classes across A.Y 2024-2025 & 2025-2026 (1st & 2nd Semesters).`,
    createdAt: new Date().toISOString(),
    academicYear: db.settings.academicYear,
    semester: db.settings.semester,
    departmentId: null,
  });

  // Normalize & validate against official backup schema before persisting
  normalizeRestoredDatabase(db);

  const backupPayload = {
    meta: {
      version: BACKUP_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      recordCounts: getDatabaseRecordCounts(db),
    },
    data: db,
  };

  const validation = validateDatabaseBackupPayload(backupPayload);
  if (!validation.ok) {
    throw new Error(`Schema validation failed: ${validation.error}`);
  }

  saveDb(db);
  await flushDb();

  console.log('\nHistorical mock data seeded and validated successfully:');
  console.log(`- Active term preserved: A.Y ${db.settings.academicYear} (${db.settings.semester})`);
  console.log(`- Total users: ${db.users.length} (Students upserted: ${importedStudents.length})`);
  console.log(`- Departments: ${db.departments.length}, Rooms: ${db.rooms.length}, Subjects: ${db.subjects.length}, Sections: ${db.sections.length}`);
  console.log(`- Generated historical classes: ${generatedClassesCount} (Total classes: ${db.classes.length})`);
  console.log(`- Generated enrollments: ${generatedEnrollmentsCount} (Total enrollments: ${db.enrollments.length})`);
  console.log(`- Generated period grades: ${generatedGradesCount} (Total grades: ${db.grades.length})`);
  console.log(`- Generated closed attendance sessions: ${generatedSessionsCount}, records: ${generatedAttendanceRecordsCount}`);
  console.log(`- Outcome distribution:`, outcomeCounts);
}

main().catch((err) => {
  console.error('Historical seed failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
