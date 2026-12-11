import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  buildRosterImportTemplateAoA,
  buildStudentImportTemplateAoA,
  normalizeRfid,
  parseStudentYearLevel,
  parseUserBulkExcelBuffer,
} from './excel';

test('normalizeRfid treats empty values and literal null as null and trims valid tags', () => {
  assert.equal(normalizeRfid(''), null);
  assert.equal(normalizeRfid('   '), null);
  assert.equal(normalizeRfid('null'), null);
  assert.equal(normalizeRfid('NULL'), null);
  assert.equal(normalizeRfid('  RFID-2026-0102  '), 'RFID-2026-0102');
});

test('parseStudentYearLevel parses numeric and ordinal year formats', () => {
  assert.equal(parseStudentYearLevel(1), 1);
  assert.equal(parseStudentYearLevel('3'), 3);
  assert.equal(parseStudentYearLevel('2nd Year'), 2);
  assert.equal(parseStudentYearLevel('Year 4'), 4);
  assert.equal(parseStudentYearLevel('4th yr'), 4);
  assert.equal(parseStudentYearLevel('0'), null);
  assert.equal(parseStudentYearLevel('7'), null);
  assert.equal(parseStudentYearLevel('Freshman'), null);
  assert.equal(parseStudentYearLevel(''), null);
});

test('buildStudentImportTemplateAoA includes Course, Year, and nullable RFID columns and parses back cleanly', () => {
  const rows = buildStudentImportTemplateAoA('BSCRIM');
  assert.deepEqual(rows[0], ['Student ID', 'Full Name', 'Email', 'Course', 'Year', 'RFID']);
  assert.equal(rows[1][3], 'BSCRIM');
  assert.equal(rows[1][4], 1);
  assert.equal(rows[1][5], '');
  assert.equal(rows[2][5], 'RFID-2026-0412');

  const wb = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, sheet, 'Template');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const parsed = parseUserBulkExcelBuffer(buf, 'student');
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.valid.length, 2);
  assert.equal(parsed.valid[0].course, 'BSCRIM');
  assert.equal(parsed.valid[0].yearLevel, 1);
  assert.equal(parsed.valid[0].rfid, null);
  assert.equal(parsed.valid[1].yearLevel, 2);
  assert.equal(parsed.valid[1].rfid, 'RFID-2026-0412');
});

test('buildRosterImportTemplateAoA requires Student ID (no Masterlist #) and includes optional RFID', () => {
  const rows = buildRosterImportTemplateAoA();
  assert.deepEqual(rows[0], ['Student ID', 'Student Name', 'RFID']);

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Roster');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const parsed = parseUserBulkExcelBuffer(buf, 'roster');
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.valid.length, 2);
  assert.equal(parsed.valid[0].identifier, '2026-0102');
  assert.equal(parsed.valid[0].rfid, null);
  assert.equal(parsed.valid[1].identifier, '2026-0103');
  assert.equal(parsed.valid[1].rfid, 'RFID-2026-0103');
});

test('parseUserBulkExcelBuffer rejects Masterlist #-only roster sheets and catches duplicate RFID', () => {
  const wb = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Masterlist #', 'Student Name', 'RFID'],
    ['1', 'Abadiez, Jhony Jon', 'RFID-101'],
  ]);
  XLSX.utils.book_append_sheet(wb, sheet, 'Roster');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const parsed = parseUserBulkExcelBuffer(buf, 'roster');
  assert.equal(parsed.valid.length, 0);
  assert.equal(parsed.errors.length, 1);
  assert.match(parsed.errors[0].error ?? '', /Missing Student ID/);

  const dupWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    dupWb,
    XLSX.utils.aoa_to_sheet([
      ['Student ID', 'Student Name', 'RFID'],
      ['2026-0102', 'Abadiez, Jhony Jon', 'TAG-99'],
      ['2026-0103', 'Agohob, Luis', 'tag-99'],
    ]),
    'Roster'
  );
  const dupBuf = XLSX.write(dupWb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const dupParsed = parseUserBulkExcelBuffer(dupBuf, 'roster');
  assert.equal(dupParsed.valid.length, 1);
  assert.equal(dupParsed.errors.length, 1);
  assert.match(dupParsed.errors[0].error ?? '', /Duplicate RFID/);
});

test('parseUserBulkExcelBuffer validates Course and Year for student imports', () => {
  const wb = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Student ID', 'Full Name', 'Email', 'Course', 'Year'],
    ['2026-0901', 'Reyes, Marco', 'marco@student.veritas.edu', 'bsit', '3rd Year'],
    ['2026-0902', 'Missing Course', 'mc@student.veritas.edu', '', '2'],
    ['2026-0903', 'Bad Year', 'by@student.veritas.edu', 'BSRT', 'invalid'],
  ]);
  XLSX.utils.book_append_sheet(wb, sheet, 'Students');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const parsed = parseUserBulkExcelBuffer(buf, 'student');
  assert.equal(parsed.valid.length, 1);
  assert.equal(parsed.valid[0].course, 'BSIT');
  assert.equal(parsed.valid[0].yearLevel, 3);
  assert.equal(parsed.valid[0].rfid, null);

  assert.equal(parsed.errors.length, 2);
  assert.match(parsed.errors[0].error ?? '', /Missing Course/);
  assert.match(parsed.errors[1].error ?? '', /Missing or invalid Year/);
});

test('parseUserBulkExcelBuffer accepts Instructor ID and legacy Teacher ID columns and reports Missing Instructor ID', () => {
  const wb = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Instructor ID', 'Full Name', 'Email'],
    ['TCH-2026-101', 'Ramos, Elena V.', 'elena.ramos@veritas.edu'],
    ['', 'Missing Id', 'missing@veritas.edu'],
  ]);
  XLSX.utils.book_append_sheet(wb, sheet, 'Instructors');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const parsed = parseUserBulkExcelBuffer(buf, 'teacher');
  assert.equal(parsed.valid.length, 1);
  assert.equal(parsed.valid[0].identifier, 'TCH-2026-101');
  assert.equal(parsed.errors.length, 1);
  assert.match(parsed.errors[0].error ?? '', /Missing Instructor ID/);

  const legacyWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    legacyWb,
    XLSX.utils.aoa_to_sheet([
      ['Teacher ID', 'Full Name', 'Email'],
      ['TCH-2026-102', 'Bautista, Marco D.', 'marco.bautista@veritas.edu'],
    ]),
    'Instructors'
  );
  const legacyBuf = XLSX.write(legacyWb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const legacyParsed = parseUserBulkExcelBuffer(legacyBuf, 'teacher');
  assert.equal(legacyParsed.errors.length, 0);
  assert.equal(legacyParsed.valid.length, 1);
  assert.equal(legacyParsed.valid[0].identifier, 'TCH-2026-102');
});

