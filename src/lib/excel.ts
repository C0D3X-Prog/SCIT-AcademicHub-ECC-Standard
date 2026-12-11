import * as XLSX from 'xlsx';
import {
  Activity,
  ActivityScore,
  AttendanceRecord,
  AttendanceSession,
  ClassAssignment,
  ClassChecklist,
  ClassChecklistEntry,
  ClassEnrollment,
  ComputedPeriodGrade,
  ComputedSemestralGrade,
  GRADING_PERIODS,
  GradingPeriod,
  IncRecord,
  PeriodGradeInput,
  Room,
  Section,
  Subject,
  UserAccount,
} from '../types/academic';
import { buildClassChecklistBucketIndex, resolveIncPermits } from './checklist';
import {
  computePeriodGrade,
  computeSemestralGrade,
  round2,
} from './grading';

export interface ClassRecordExportContext {
  assignment: ClassAssignment;
  subject: Subject;
  section: Section;
  room: Room;
  teacher: UserAccount;
  roster: Array<{
    enrollment: ClassEnrollment;
    student: UserAccount;
  }>;
  grades: Record<string, Record<GradingPeriod, PeriodGradeInput>>; // studentId -> period -> input
  incRecords: Record<string, IncRecord>;
  checklists?: ClassChecklist[];
  checklistEntries?: ClassChecklistEntry[];
  activities: Activity[];
  activityScores: ActivityScore[];
  sessions: AttendanceSession[];
  attendanceRecords: AttendanceRecord[];
  passingGrade: number;
}

export function buildClassRecordWorkbook(ctx: ClassRecordExportContext): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const sortedRoster = [...ctx.roster].sort(
    (a, b) => a.enrollment.masterlistNo - b.enrollment.masterlistNo
  );

  const computedByStudent: Record<string, Record<GradingPeriod, ComputedPeriodGrade>> = {};
  const checklistBucketIndex = buildClassChecklistBucketIndex(
    ctx.checklists ?? [],
    ctx.checklistEntries ?? []
  );

  for (const period of GRADING_PERIODS) {
    const maxCfg = ctx.assignment.periodMaxScores[period];
    const weights = ctx.assignment.componentWeights;
    const checklistMax = checklistBucketIndex.maxPointsByPeriod[period] ?? 0;
    const qaMaxSum = round2(maxCfg.qaMax + checklistMax);
    const attMaxSum = round2(maxCfg.attMax + maxCfg.attitudeMax);

    const rows: unknown[][] = [
      [],
      ['Course & Section', `${ctx.section.name} - ${ctx.subject.code}`],
      ['Subject', `${ctx.subject.code} - ${ctx.subject.title}`],
      ['Room & Schedule', `${ctx.room.name} | ${ctx.assignment.scheduleSlot}`],
      ['Instructor', ctx.teacher.fullName],
      ['Coverage', period],
      [
        '',
        `${period} Grade`,
        '',
        'Quizzes, Activities & Checklists',
        '',
        '',
        '',
        '',
        'Attendance & Attitude',
        '',
        '',
        '',
        '',
        'Examination',
        '',
        '',
        '',
        'Grades',
        '',
        '',
        '',
        '',
      ],
      [
        '#',
        'Masterlist #',
        'Student Name',
        'Q/A',
        'Checklist',
        'Total',
        'Equivalent',
        `${weights.qa}%`,
        'ATT',
        'Attitude',
        'Total',
        'Equivalent',
        `${weights.attendance}%`,
        'Practical/Exam',
        'Total',
        'Equivalent',
        `${weights.exam}%`,
        'With Decimal',
        'Round Off',
        'Adjustment',
        'Grade',
        'Remarks',
      ],
      [
        'MAX',
        '',
        `${ctx.section.name} - ${ctx.subject.code}`,
        maxCfg.qaMax,
        checklistMax,
        qaMaxSum,
        100,
        weights.qa,
        maxCfg.attMax,
        maxCfg.attitudeMax,
        attMaxSum,
        100,
        weights.attendance,
        maxCfg.examMax,
        maxCfg.examMax,
        100,
        weights.exam,
        100,
        100,
        0,
        100,
        '',
      ],
    ];

    sortedRoster.forEach(({ enrollment, student }, idx) => {
      const input: PeriodGradeInput = ctx.grades[student.id]?.[period] ?? {
        qaScore: 0,
        profScore: 0,
        attScore: 0,
        attitudeScore: 0,
        examScore: 0,
        adjustment: 0,
      };
      const checklistBucket = checklistBucketIndex.getBucket(period, student.id);
      const computed = computePeriodGrade(
        input,
        maxCfg,
        weights,
        ctx.passingGrade,
        false,
        checklistBucket
      );
      if (!computedByStudent[student.id]) {
        computedByStudent[student.id] = {} as Record<GradingPeriod, ComputedPeriodGrade>;
      }
      computedByStudent[student.id][period] = computed;

      rows.push([
        idx + 1,
        enrollment.masterlistNo,
        student.fullName,
        input.qaScore,
        checklistBucket.points,
        computed.qaRaw,
        computed.qaEquivalent,
        computed.qaWeighted,
        input.attScore,
        input.attitudeScore,
        computed.attRaw,
        computed.attEquivalent,
        computed.attWeighted,
        input.examScore,
        computed.examRaw,
        computed.examEquivalent,
        computed.examWeighted,
        computed.withDecimal,
        computed.roundOff,
        computed.adjustment,
        computed.grade,
        computed.remarks,
      ]);
    });

    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet['!cols'] = [
      { wch: 5 },
      { wch: 13 },
      { wch: 28 },
      { wch: 8 },
      { wch: 8 },
      { wch: 8 },
      { wch: 11 },
      { wch: 8 },
      { wch: 8 },
      { wch: 9 },
      { wch: 8 },
      { wch: 11 },
      { wch: 8 },
      { wch: 13 },
      { wch: 8 },
      { wch: 11 },
      { wch: 8 },
      { wch: 13 },
      { wch: 10 },
      { wch: 11 },
      { wch: 8 },
      { wch: 12 },
    ];
    XLSX.utils.book_append_sheet(wb, sheet, period);
  }

  // Average / Semestral Sheet
  const avgRows: unknown[][] = [
    ['SECTION & SUBJECT:', `${ctx.section.name} - ${ctx.subject.code}`],
    ['INSTRUCTOR:', ctx.teacher.fullName],
    ['ACADEMIC TERM:', `${ctx.assignment.semester} ${ctx.assignment.academicYear}`],
    [],
    [
      '#',
      'Masterlist #',
      'Student Name',
      `Prelim (${ctx.assignment.periodWeights.Prelim}%)`,
      `Premid (${ctx.assignment.periodWeights.Premid}%)`,
      `Midterm (${ctx.assignment.periodWeights.Midterm}%)`,
      `Prefinal (${ctx.assignment.periodWeights.Prefinal}%)`,
      `Final (${ctx.assignment.periodWeights.Final}%)`,
      'Semestral Decimal',
      'Round Off',
      'Final Adjustment',
      'Semestral Grade',
      'Remarks',
      'Status',
    ],
  ];

  sortedRoster.forEach(({ enrollment, student }, idx) => {
    const inc = ctx.incRecords[student.id];
    const periodRes = computedByStudent[student.id];
    const sem: ComputedSemestralGrade = computeSemestralGrade(
      periodRes,
      inc?.finalAdjustment ?? 0,
      ctx.assignment.periodWeights,
      ctx.passingGrade,
      inc?.incStatus ?? 'INCOMPLETE'
    );

    avgRows.push([
      idx + 1,
      enrollment.masterlistNo,
      student.fullName,
      periodRes.Prelim.exactFinal,
      periodRes.Premid.exactFinal,
      periodRes.Midterm.exactFinal,
      periodRes.Prefinal.exactFinal,
      periodRes.Final.exactFinal,
      sem.semestralWithDecimal,
      sem.roundOff,
      sem.finalAdjustment,
      sem.finalGrade,
      sem.remarks,
      sem.incStatus,
    ]);
  });

  const avgSheet = XLSX.utils.aoa_to_sheet(avgRows);
  avgSheet['!cols'] = [
    { wch: 5 },
    { wch: 13 },
    { wch: 28 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 16 },
    { wch: 11 },
    { wch: 15 },
    { wch: 15 },
    { wch: 12 },
    { wch: 13 },
  ];
  XLSX.utils.book_append_sheet(wb, avgSheet, 'Average');

  // Class Record (Activities & Attendance Logs)
  const actHeader = ctx.activities.map(
    (a) => `${a.period} | ${a.date} | ${a.type}: ${a.title} (/${a.maxScore})`
  );
  const sesHeader = ctx.sessions.map((s) => `${s.period} | ${s.date} | Att: ${s.topic}`);
  const crRows: unknown[][] = [
    ['#', 'Masterlist #', 'Student Name', ...actHeader, ...sesHeader],
  ];
  const scoreMap = new Map<string, number>();
  ctx.activityScores.forEach((s) => scoreMap.set(`${s.activityId}:${s.studentId}`, s.score));
  const attMap = new Map<string, string>();
  ctx.attendanceRecords.forEach((r) => attMap.set(`${r.sessionId}:${r.studentId}`, r.status));

  sortedRoster.forEach(({ enrollment, student }, idx) => {
    const actCols = ctx.activities.map((a) => scoreMap.get(`${a.id}:${student.id}`) ?? 0);
    const sesCols = ctx.sessions.map((s) => {
      const st = attMap.get(`${s.id}:${student.id}`) ?? 'Present';
      return st[0]; // P, A, L, E
    });
    crRows.push([idx + 1, enrollment.masterlistNo, student.fullName, ...actCols, ...sesCols]);
  });

  const crSheet = XLSX.utils.aoa_to_sheet(crRows);
  XLSX.utils.book_append_sheet(wb, crSheet, 'Class Record');

  // Permits & INC Sheet
  const incRows: unknown[][] = [
    [
      '#',
      'Course',
      'Student Name',
      'Prelim Permit',
      'Premid Permit',
      'Midterm Permit',
      'Prefinal Permit',
      'Final Permit',
      'Status',
      'Completion Status',
      'Date Complied',
    ],
  ];
  sortedRoster.forEach(({ student }, idx) => {
    const inc = ctx.incRecords[student.id];
    const permits = resolveIncPermits(inc);
    incRows.push([
      idx + 1,
      `${ctx.section.name} - ${ctx.subject.code}`,
      student.fullName,
      permits.Prelim ? 'TRUE' : 'FALSE',
      permits.Premid ? 'TRUE' : 'FALSE',
      permits.Midterm ? 'TRUE' : 'FALSE',
      permits.Prefinal ? 'TRUE' : 'FALSE',
      permits.Final ? 'TRUE' : 'FALSE',
      inc?.incStatus ?? 'INCOMPLETE',
      inc?.completionStatus ? 'TRUE' : 'FALSE',
      inc?.dateComplied ?? '',
    ]);
  });
  const incSheet = XLSX.utils.aoa_to_sheet(incRows);
  XLSX.utils.book_append_sheet(wb, incSheet, 'INC Sheet');

  // Optional Custom Checklists Sheet
  if (ctx.checklists && ctx.checklists.length > 0) {
    const entryMap = new Map<string, ClassChecklistEntry>();
    for (const ce of ctx.checklistEntries ?? []) {
      entryMap.set(`${ce.checklistId}:${ce.studentId}`, ce);
    }
    const headers: unknown[] = ['#', 'Masterlist #', 'Student Name'];
    for (const chk of ctx.checklists) {
      headers.push(`${chk.title} (${chk.period}) Status`);
      if (chk.hasPoints) {
        headers.push(`${chk.title} Points (/${chk.maxPoints})`);
      }
      headers.push(`${chk.title} Note`);
    }
    const chkRows: unknown[][] = [headers];
    sortedRoster.forEach(({ enrollment, student }, idx) => {
      const row: unknown[] = [idx + 1, enrollment.masterlistNo, student.fullName];
      for (const chk of ctx.checklists!) {
        const entry = entryMap.get(`${chk.id}:${student.id}`);
        row.push(entry?.checked ? 'DONE' : 'PENDING');
        if (chk.hasPoints) {
          row.push(entry?.points ?? 0);
        }
        row.push(entry?.note ?? '');
      }
      chkRows.push(row);
    });
    const chkSheet = XLSX.utils.aoa_to_sheet(chkRows);
    XLSX.utils.book_append_sheet(wb, chkSheet, 'Checklists');
  }

  return wb;
}

export function exportClassRecordToXlsx(ctx: ClassRecordExportContext): void {
  const wb = buildClassRecordWorkbook(ctx);
  const safeName = `${ctx.section.name}_${ctx.subject.code}_Class_Record.xlsx`.replace(
    /[^a-zA-Z0-9._-]+/g,
    '_'
  );
  XLSX.writeFile(wb, safeName);
}

export interface ParsedBulkRow {
  rowNumber: number;
  identifier: string;
  fullName: string;
  email: string;
  course?: string;
  yearLevel?: number;
  yearRaw?: string;
  departmentCode?: string;
  rfid?: string | null;
  error?: string;
}

export function normalizeRfid(raw: unknown): string | null {
  const text = String(raw ?? '').trim();
  if (!text || text.toLowerCase() === 'null') return null;
  return text;
}

export function parseStudentYearLevel(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 1 && raw <= 6 ? raw : null;
  }
  const text = String(raw ?? '').trim();
  if (!text) return null;

  const directOrSuffix = text.match(
    /^([1-6])(?:st|nd|rd|th)?(?:\s*(?:yr|year))?$/i
  );
  if (directOrSuffix) {
    return Number(directOrSuffix[1]);
  }

  const prefixed = text.match(/^(?:year|yr)\s*([1-6])$/i);
  if (prefixed) {
    return Number(prefixed[1]);
  }

  return null;
}

export function buildStudentImportTemplateAoA(defaultCourse = 'BSIT'): unknown[][] {
  const courseCode = defaultCourse.trim().toUpperCase() || 'BSIT';
  return [
    ['Student ID', 'Full Name', 'Email', 'Course', 'Year', 'RFID'],
    ['2026-0411', 'Dela Cruz, Mateo S.', 'mateo.delacruz@student.veritas.edu', courseCode, 1, ''],
    ['2026-0412', 'Villanueva, Clara T.', 'clara.villanueva@student.veritas.edu', courseCode, 2, 'RFID-2026-0412'],
  ];
}

export function buildRosterImportTemplateAoA(): unknown[][] {
  return [
    ['Student ID', 'Student Name', 'RFID'],
    ['2026-0102', 'Abadiez, Jhony Jon', ''],
    ['2026-0103', 'Agohob, Luis', 'RFID-2026-0103'],
  ];
}

export function parseUserBulkExcelBuffer(
  buffer: ArrayBuffer,
  mode: 'teacher' | 'student' | 'roster'
): { valid: ParsedBulkRow[]; errors: ParsedBulkRow[] } {
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) {
    return {
      valid: [],
      errors: [
        {
          rowNumber: 1,
          identifier: '',
          fullName: '',
          email: '',
          error: 'Workbook contains no sheets.',
        },
      ],
    };
  }
  const sheet = wb.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  const valid: ParsedBulkRow[] = [];
  const errors: ParsedBulkRow[] = [];
  const seenIds = new Set<string>();
  const seenRfids = new Set<string>();

  rawRows.forEach((raw, idx) => {
    const rowNumber = idx + 2;
    const normalized: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) {
      normalized[k.trim().toLowerCase().replace(/[^a-z0-9]/g, '')] = String(v ?? '').trim();
    }

    const identifier =
      mode === 'teacher'
        ? normalized['instructorid'] ||
          normalized['teacherid'] ||
          normalized['id'] ||
          normalized['identifier'] ||
          ''
        : normalized['studentid'] ||
          normalized['studentno'] ||
          normalized['id'] ||
          normalized['identifier'] ||
          '';
    const fullName =
      normalized['fullname'] ||
      normalized['studentname'] ||
      normalized['instructorname'] ||
      normalized['teachername'] ||
      normalized['name'] ||
      '';
    const email = normalized['email'] || normalized['emailaddress'] || '';
    const courseRaw =
      normalized['course'] ||
      normalized['program'] ||
      normalized['courseprogram'] ||
      normalized['coursecode'] ||
      normalized['department'] ||
      normalized['dept'] ||
      normalized['departmentcode'] ||
      '';
    const yearRaw =
      normalized['year'] ||
      normalized['yearlevel'] ||
      normalized['yr'] ||
      normalized['level'] ||
      '';
    const rfidRaw =
      normalized['rfid'] ||
      normalized['rfidtag'] ||
      normalized['rfiduid'] ||
      normalized['rfidcode'] ||
      normalized['carduid'] ||
      normalized['tagid'] ||
      '';
    const rfid = mode === 'teacher' ? null : normalizeRfid(rfidRaw);

    const rowErrors: string[] = [];
    if (!identifier) {
      rowErrors.push(mode === 'teacher' ? 'Missing Instructor ID' : 'Missing Student ID');
    } else if (seenIds.has(identifier.toLowerCase())) {
      rowErrors.push(`Duplicate ID "${identifier}" in spreadsheet`);
    }

    if (rfid) {
      if (rfid.length > 64) {
        rowErrors.push('RFID exceeds 64 characters');
      } else if (seenRfids.has(rfid.toLowerCase())) {
        rowErrors.push(`Duplicate RFID "${rfid}" in spreadsheet`);
      }
      seenRfids.add(rfid.toLowerCase());
    }

    if (mode !== 'roster' && !fullName) {
      rowErrors.push('Missing Full Name');
    }
    if (mode !== 'roster' && email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      rowErrors.push('Invalid email format');
    }

    const parsedYear = mode === 'student' ? parseStudentYearLevel(yearRaw) : null;
    if (mode === 'student') {
      if (!courseRaw) {
        rowErrors.push('Missing Course / Program');
      }
      if (parsedYear === null) {
        rowErrors.push('Missing or invalid Year (use 1-6)');
      }
    }

    if (identifier) {
      seenIds.add(identifier.toLowerCase());
    }

    const parsed: ParsedBulkRow = {
      rowNumber,
      identifier,
      fullName,
      email:
        email ||
        (identifier
          ? `${identifier.toLowerCase().replace(/[^a-z0-9]/g, '')}@veritas.edu`
          : ''),
      course: courseRaw ? courseRaw.toUpperCase() : undefined,
      yearLevel: parsedYear ?? undefined,
      yearRaw: yearRaw || undefined,
      departmentCode: courseRaw ? courseRaw.toUpperCase() : '',
      ...(mode === 'teacher' ? {} : { rfid }),
    };

    if (rowErrors.length > 0) {
      parsed.error = rowErrors.join('; ');
      errors.push(parsed);
    } else {
      valid.push(parsed);
    }
  });

  if (rawRows.length === 0) {
    errors.push({
      rowNumber: 1,
      identifier: '',
      fullName: '',
      email: '',
      error: 'Spreadsheet has no data rows.',
    });
  }

  return { valid, errors };
}

export function downloadBulkTemplate(
  mode: 'teacher' | 'student' | 'roster',
  options?: { defaultCourse?: string }
): void {
  const wb = XLSX.utils.book_new();
  let rows: unknown[][];
  let filename: string;
  if (mode === 'teacher') {
    rows = [
      ['Instructor ID', 'Full Name', 'Email'],
      ['TCH-2026-101', 'Ramos, Elena V.', 'elena.ramos@veritas.edu'],
      ['TCH-2026-102', 'Bautista, Marco D.', 'marco.bautista@veritas.edu'],
    ];
    filename = 'Instructors_Import_Template.xlsx';
  } else if (mode === 'student') {
    rows = buildStudentImportTemplateAoA(options?.defaultCourse);
    filename = 'Students_Import_Template.xlsx';
  } else {
    rows = buildRosterImportTemplateAoA();
    filename = 'Class_Roster_Import_Template.xlsx';
  }
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, sheet, 'Template');
  XLSX.writeFile(wb, filename);
}
