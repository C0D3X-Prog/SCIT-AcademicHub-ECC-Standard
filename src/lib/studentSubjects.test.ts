import assert from 'node:assert/strict';
import test from 'node:test';
import type { EnrichedClass } from './api';
import {
  computePeriodGrade,
  computeSemestralGrade,
  DEFAULT_COMPONENT_WEIGHTS,
  DEFAULT_PERIOD_WEIGHTS,
} from './grading';
import {
  formatStudentSubjectOption,
  resolveSelectedStudentClassId,
} from './studentSubjects';

function makeClass(overrides: Partial<EnrichedClass> = {}): EnrichedClass {
  return {
    id: 'cls-1',
    departmentId: 'dept-1',
    subjectId: 'sub-1',
    sectionId: 'sec-1',
    teacherId: 'tch-1',
    roomId: 'rm-1',
    academicYear: '2026-2027',
    semester: '1st Semester',
    scheduleSlot: 'MWF 8:00-9:00',
    releases: {
      Prelim: true,
      Premid: false,
      Midterm: false,
      Prefinal: false,
      Final: false,
    },
    componentWeights: { qa: 30, attendance: 20, exam: 50 },
    periodWeights: { Prelim: 20, Premid: 20, Midterm: 20, Prefinal: 20, Final: 20 },
    periodMaxScores: {
      Prelim: { qaMax: 50, profMax: 0, attMax: 10, attitudeMax: 10, examMax: 50 },
      Premid: { qaMax: 50, profMax: 0, attMax: 10, attitudeMax: 10, examMax: 50 },
      Midterm: { qaMax: 50, profMax: 0, attMax: 10, attitudeMax: 10, examMax: 50 },
      Prefinal: { qaMax: 50, profMax: 0, attMax: 10, attitudeMax: 10, examMax: 50 },
      Final: { qaMax: 50, profMax: 0, attMax: 10, attitudeMax: 10, examMax: 50 },
    },
    subject: {
      id: 'sub-1',
      code: 'IT 401',
      title: 'Systems Administration & Maintenance',
      units: 3,
      departmentId: 'dept-1',
    },
    section: {
      id: 'sec-1',
      name: 'BSIT 4A',
      departmentId: 'dept-1',
      yearLevel: 4,
    },
    teacher: null,
    room: null,
    department: null,
    rosterCount: 25,
    ...overrides,
  };
}

test('formatStudentSubjectOption formats code, title, and section with standard hyphens', () => {
  const cls = makeClass();
  assert.equal(
    formatStudentSubjectOption(cls),
    'IT 401 - Systems Administration & Maintenance (BSIT 4A)'
  );
});

test('formatStudentSubjectOption appends Dropped tag for dropped enrollments', () => {
  const cls = makeClass({ myEnrollmentStatus: 'dropped' });
  assert.equal(
    formatStudentSubjectOption(cls),
    'IT 401 - Systems Administration & Maintenance (BSIT 4A) - Dropped'
  );
});

test('resolveSelectedStudentClassId preserves valid selection and falls back to first class', () => {
  const classes = [makeClass({ id: 'cls-a' }), makeClass({ id: 'cls-b' })];
  assert.equal(resolveSelectedStudentClassId(classes, 'cls-b'), 'cls-b');
  assert.equal(resolveSelectedStudentClassId(classes, 'missing'), 'cls-a');
  assert.equal(resolveSelectedStudentClassId([], 'cls-a'), '');
});

test('period and semestral calculations continue incorporating hidden instructor adjustments', () => {
  const base = computePeriodGrade(
    { qaScore: 40, profScore: 0, attScore: 8, attitudeScore: 8, examScore: 40, adjustment: 0 },
    { qaMax: 50, profMax: 0, attMax: 10, attitudeMax: 10, examMax: 50 },
    DEFAULT_COMPONENT_WEIGHTS,
    75
  );
  const adjusted = computePeriodGrade(
    { qaScore: 40, profScore: 0, attScore: 8, attitudeScore: 8, examScore: 40, adjustment: 3 },
    { qaMax: 50, profMax: 0, attMax: 10, attitudeMax: 10, examMax: 50 },
    DEFAULT_COMPONENT_WEIGHTS,
    75
  );
  assert.equal(adjusted.exactFinal, base.exactFinal + 3);
  assert.equal(adjusted.grade, base.grade + 3);

  const periods = {
    Prelim: adjusted,
    Premid: base,
    Midterm: base,
    Prefinal: base,
    Final: base,
  };
  const semNoAdj = computeSemestralGrade(periods, 0, DEFAULT_PERIOD_WEIGHTS, 75);
  const semWithAdj = computeSemestralGrade(periods, 2, DEFAULT_PERIOD_WEIGHTS, 75);
  assert.equal(semWithAdj.finalGrade, semNoAdj.finalGrade + 2);
});
