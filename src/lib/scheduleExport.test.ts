import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTimetableGrid, TimetableEntryInput } from './schedule';
import {
  buildScheduleCsvContent,
  buildScheduleExportFilename,
  buildSchedulePdfDocument,
  escapeCsvCell,
  hexToRgb,
  ScheduleExportContext,
} from './scheduleExport';

function createSampleContext(): ScheduleExportContext {
  const entries: TimetableEntryInput[] = [
    {
      id: 'cls-1',
      scheduleSlot: 'Monday / Wednesday 8:00 AM - 10:00 AM',
      color: '#BAE6FD',
      subjectCode: 'IT 401',
      subjectTitle: 'Systems Administration & Maintenance',
      sectionName: 'BSIT 3A',
      roomName: 'Room 104',
      teacherName: 'Prof. Adrian Ramos',
    },
    {
      id: 'req-1',
      scheduleSlot: 'Monday 8:00 AM - 9:00 AM',
      subjectCode: 'CRIM 102',
      subjectTitle: 'Criminalistics, Lab & Practice',
      sectionName: 'BSCRIM 1B',
      roomName: 'Room 104',
      teacherName: 'Prof. Lorna Santos',
      isPendingApproval: true,
      requestingDeptCode: 'BSCRIM',
    },
  ];
  const grid = buildTimetableGrid(entries);
  return {
    title: 'Campus Room Schedules',
    bannerSubtitle: 'Allied Health Wing - Room 104 Room Schedule',
    semester: '1st Semester',
    academicYear: '2026-2027',
    departmentCode: 'BSRT',
    secondaryColumnLabel: 'TEACHER',
    entries,
    grid,
    scheduledCount: 1,
    pendingCount: 1,
    exportedAt: new Date('2026-11-26T10:30:00Z'),
  };
}

test('buildScheduleExportFilename generates sanitized, descriptive filenames', () => {
  const ctx = createSampleContext();
  assert.equal(
    buildScheduleExportFilename(ctx, 'csv'),
    'SCIT_Schedule_1st_Semester_AY_2026_2027_Allied_Health_Wing_Room_104_Room_Schedule.csv'
  );
  assert.equal(
    buildScheduleExportFilename(ctx, 'pdf'),
    'SCIT_Schedule_1st_Semester_AY_2026_2027_Allied_Health_Wing_Room_104_Room_Schedule.pdf'
  );
});

test('escapeCsvCell handles commas, quotes, and formula prefixes cleanly', () => {
  assert.equal(escapeCsvCell('Criminalistics, Lab'), '"Criminalistics, Lab"');
  assert.equal(escapeCsvCell('Say "Hi"'), '"Say ""Hi"""');
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell('Room 104'), 'Room 104');
});

test('buildScheduleCsvContent exports matrix lanes, pending tags, and schedule directory', () => {
  const csv = buildScheduleCsvContent(createSampleContext());
  assert.equal(csv.startsWith('\uFEFF'), true);
  assert.match(csv, /WEEKLY CLASS SCHEDULE MATRIX/);
  assert.match(csv, /MONDAY \(Lane 1\),TEACHER,MONDAY \(Lane 2\),TEACHER/);
  assert.match(
    csv,
    /IT 401 - Systems Administration & Maintenance \(BSIT 3A\) \[8am - 10am\]/
  );
  assert.match(
    csv,
    /"\[PENDING · BSCRIM\] CRIM 102 - Criminalistics, Lab & Practice \(BSCRIM 1B\) \[8am - 9am\]"/
  );
  assert.match(csv, /\(cont\.\) IT 401 · BSIT 3A/);
  assert.match(csv, /SCHEDULE ENTRIES DIRECTORY/);
  assert.match(csv, /Pending Approval \(BSCRIM\),CRIM 102/);
});

test('hexToRgb and buildSchedulePdfDocument produce valid multi-page PDF binary for current view', () => {
  assert.deepEqual(hexToRgb('#BAE6FD'), [186, 230, 253]);
  assert.deepEqual(hexToRgb('invalid'), [241, 245, 249]);

  const doc = buildSchedulePdfDocument(createSampleContext());
  assert.equal(doc.getNumberOfPages(), 2);
  const pdfOutput = doc.output('arraybuffer');
  assert.ok(pdfOutput.byteLength > 2000);
  const signature = new TextDecoder().decode(new Uint8Array(pdfOutput.slice(0, 5)));
  assert.equal(signature, '%PDF-');
});
