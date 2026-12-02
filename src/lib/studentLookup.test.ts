import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDateAtDayAndMinutes,
  buildStudentLocationRecord,
  buildStudentSubjectEnrollments,
  buildStudentWeeklySchedule,
  resolveStudentCurrentLocation,
} from './studentLookup';
import { DEFAULT_COMPONENT_WEIGHTS, DEFAULT_PERIOD_MAX, DEFAULT_PERIOD_WEIGHTS } from './grading';
import {
  AttendanceRecord,
  AttendanceSession,
  ClassAssignment,
  ClassEnrollment,
  Department,
  IncRecord,
  PeriodMaxConfig,
  Room,
  Section,
  Subject,
  SystemSettings,
  UserAccount,
} from '../types/academic';

const periodMax = {
  Prelim: { ...DEFAULT_PERIOD_MAX },
  Premid: { ...DEFAULT_PERIOD_MAX },
  Midterm: { ...DEFAULT_PERIOD_MAX },
  Prefinal: { ...DEFAULT_PERIOD_MAX },
  Final: { ...DEFAULT_PERIOD_MAX },
} as Record<'Prelim' | 'Premid' | 'Midterm' | 'Prefinal' | 'Final', PeriodMaxConfig>;

const settings: Pick<SystemSettings, 'academicYear' | 'semester'> = {
  academicYear: '2026-2027',
  semester: '1st Semester',
};

const departments: Department[] = [
  { id: 'dept-it', code: 'BSIT', name: 'Information Technology' },
];

const subjects: Subject[] = [
  { id: 'sub-401', code: 'IT 401', title: 'Systems Administration', units: 3, departmentId: 'dept-it' },
  { id: 'sub-305', code: 'IT 305', title: 'App Dev & Emerging Tech', units: 3, departmentId: 'dept-it' },
  { id: 'sub-old', code: 'IT 201', title: 'Legacy Term Subject', units: 3, departmentId: 'dept-it' },
];

const sections: Section[] = [
  { id: 'sec-4a', name: 'BSIT 4A', yearLevel: 4, departmentId: 'dept-it' },
  { id: 'sec-3a', name: 'BSIT 3A', yearLevel: 3, departmentId: 'dept-it' },
];

const rooms: Room[] = [
  { id: 'rm-302', name: 'Room 302', capacity: 45, building: 'Tech Center' },
  { id: 'rm-lab2', name: 'Computer Lab 2', capacity: 40, building: 'Tech Center' },
];

const teachers: Array<Pick<UserAccount, 'id' | 'fullName'>> = [
  { id: 'tch-1', fullName: 'Prof. Adrian Ramos' },
  { id: 'tch-2', fullName: 'Prof. Elena Gomez' },
];

const classes: ClassAssignment[] = [
  {
    id: 'cls-401',
    departmentId: 'dept-it',
    subjectId: 'sub-401',
    sectionId: 'sec-4a',
    roomId: 'rm-302',
    scheduleSlot: 'Mon / Wed 10:00 AM - 11:30 AM',
    teacherId: 'tch-1',
    academicYear: '2026-2027',
    semester: '1st Semester',
    componentWeights: DEFAULT_COMPONENT_WEIGHTS,
    periodWeights: DEFAULT_PERIOD_WEIGHTS,
    periodMaxScores: periodMax,
    releases: { Prelim: true, Premid: false, Midterm: false, Prefinal: false, Final: false },
  },
  {
    id: 'cls-305',
    departmentId: 'dept-it',
    subjectId: 'sub-305',
    sectionId: 'sec-3a',
    roomId: 'rm-lab2',
    scheduleSlot: 'Mon / Thu 1:00 PM - 2:30 PM',
    teacherId: 'tch-2',
    academicYear: '2026-2027',
    semester: '1st Semester',
    componentWeights: DEFAULT_COMPONENT_WEIGHTS,
    periodWeights: DEFAULT_PERIOD_WEIGHTS,
    periodMaxScores: periodMax,
    releases: { Prelim: false, Premid: false, Midterm: false, Prefinal: false, Final: false },
  },
  {
    id: 'cls-archived',
    departmentId: 'dept-it',
    subjectId: 'sub-old',
    sectionId: 'sec-3a',
    roomId: 'rm-302',
    scheduleSlot: 'Mon 8:00 AM - 10:00 AM',
    teacherId: 'tch-1',
    academicYear: '2025-2026',
    semester: '2nd Semester',
    componentWeights: DEFAULT_COMPONENT_WEIGHTS,
    periodWeights: DEFAULT_PERIOD_WEIGHTS,
    periodMaxScores: periodMax,
    releases: { Prelim: true, Premid: true, Midterm: true, Prefinal: true, Final: true },
  },
];

const baseEnrollments: ClassEnrollment[] = [
  { id: 'e1', classId: 'cls-401', studentId: 'stu-1', masterlistNo: 1, enrolledAt: '2026-08-01T00:00:00Z' },
  { id: 'e2', classId: 'cls-305', studentId: 'stu-1', masterlistNo: 2, enrolledAt: '2026-08-01T00:00:00Z' },
  { id: 'e3', classId: 'cls-archived', studentId: 'stu-1', masterlistNo: 1, enrolledAt: '2025-11-01T00:00:00Z' },
];

test('buildStudentSubjectEnrollments filters to active term only and identifies dropped classes', () => {
  const enrollments: ClassEnrollment[] = [
    baseEnrollments[0],
    {
      ...baseEnrollments[1],
      status: 'dropped',
      droppedAt: '2026-09-10T08:00:00Z',
      dropReason: 'Schedule conflict',
    },
    baseEnrollments[2],
  ];

  const list = buildStudentSubjectEnrollments({
    studentId: 'stu-1',
    classes,
    settings,
    enrollments,
    incRecords: [],
    departments,
    subjects,
    sections,
    rooms,
    teachers,
    sessions: [],
    attendanceRecords: [],
  });

  // Archived class is excluded
  assert.equal(list.length, 2);
  assert.equal(list[0].classId, 'cls-401');
  assert.equal(list[0].enrollmentStatus, 'active');
  assert.equal(list[1].classId, 'cls-305');
  assert.equal(list[1].enrollmentStatus, 'dropped');
  assert.equal(list[1].dropReason, 'Schedule conflict');
});

test('resolveStudentCurrentLocation identifies scheduled room right now and next class today', () => {
  const subjectsList = buildStudentSubjectEnrollments({
    studentId: 'stu-1',
    classes,
    settings,
    enrollments: baseEnrollments,
    incRecords: [],
    departments,
    subjects,
    sections,
    rooms,
    teachers,
    sessions: [],
    attendanceRecords: [],
  });

  // Monday 10:30 AM -> in IT 401 in Room 302 (Tech Center), next today IT 305 at 1:00 PM
  const mondayMorning = buildDateAtDayAndMinutes('Monday', 10 * 60 + 30);
  const morningWhereabouts = resolveStudentCurrentLocation(subjectsList, mondayMorning);
  assert.equal(morningWhereabouts.state, 'in_scheduled_class');
  assert.equal(morningWhereabouts.headline, 'Room 302 (Tech Center)');
  assert.equal(morningWhereabouts.currentClass?.subjectCode, 'IT 401');
  assert.equal(morningWhereabouts.nextClass?.subjectCode, 'IT 305');
  assert.equal(morningWhereabouts.nextClass?.dayLabel, 'Today');

  // Monday 12:15 PM -> between classes, next today IT 305 in Computer Lab 2 at 1:00 PM
  const mondayLunch = buildDateAtDayAndMinutes('Monday', 12 * 60 + 15);
  const lunchWhereabouts = resolveStudentCurrentLocation(subjectsList, mondayLunch);
  assert.equal(lunchWhereabouts.state, 'between_classes');
  assert.equal(lunchWhereabouts.currentClass, null);
  assert.equal(lunchWhereabouts.nextClass?.subjectCode, 'IT 305');
  assert.ok(lunchWhereabouts.detail.includes('Computer Lab 2'));

  // Tuesday 9:00 AM -> off schedule, next class Wednesday IT 401
  const tuesdayMorning = buildDateAtDayAndMinutes('Tuesday', 9 * 60);
  const tuesdayWhereabouts = resolveStudentCurrentLocation(subjectsList, tuesdayMorning);
  assert.equal(tuesdayWhereabouts.state, 'off_schedule');
  assert.equal(tuesdayWhereabouts.nextClass?.subjectCode, 'IT 401');
  assert.ok(tuesdayWhereabouts.nextClass?.dayLabel?.includes('Wednesday'));
});

test('live open attendance check-in takes highest priority for whereabouts and ignores dropped subjects', () => {
  const sessions: AttendanceSession[] = [
    {
      id: 'ses-live',
      classId: 'cls-305',
      period: 'Prelim',
      date: '2026-11-30',
      topic: 'Live RFID Lab Check',
      status: 'open',
      startedAt: '2026-11-30T09:00:00Z',
      createdAt: '2026-11-30T09:00:00Z',
    },
  ];
  const attendanceRecords: AttendanceRecord[] = [
    {
      sessionId: 'ses-live',
      studentId: 'stu-1',
      status: 'Present',
      recordedVia: 'rfid',
      recordedAt: '2026-11-30T09:05:00Z',
    },
  ];

  // Even on Tuesday 9:00 AM outside scheduled slot, an active live check-in places student in Computer Lab 2
  const tuesdayMorning = buildDateAtDayAndMinutes('Tuesday', 9 * 60);
  const activeRecord = buildStudentLocationRecord({
    studentId: 'stu-1',
    classes,
    settings,
    enrollments: baseEnrollments,
    incRecords: [],
    departments,
    subjects,
    sections,
    rooms,
    teachers,
    sessions,
    attendanceRecords,
    now: tuesdayMorning,
  });

  assert.equal(activeRecord.activeSubjectCount, 2);
  assert.equal(activeRecord.whereabouts.state, 'checked_in');
  assert.equal(activeRecord.whereabouts.headline, 'Computer Lab 2 (Tech Center)');
  assert.equal(activeRecord.whereabouts.currentClass?.attendanceStatus, 'Present');
  assert.ok(activeRecord.whereabouts.detail.includes('via RFID'));

  // If student is dropped from cls-305, live check-in / enrollment in cls-305 no longer places them there
  const incRecords: IncRecord[] = [
    {
      classId: 'cls-305',
      studentId: 'stu-1',
      permit: false,
      incStatus: 'DROPPED',
      completionStatus: false,
      dateComplied: '',
      finalAdjustment: 0,
    },
  ];
  const afterDropRecord = buildStudentLocationRecord({
    studentId: 'stu-1',
    classes,
    settings,
    enrollments: [
      baseEnrollments[0],
      { ...baseEnrollments[1], status: 'dropped', droppedAt: '2026-11-30T09:10:00Z' },
    ],
    incRecords,
    departments,
    subjects,
    sections,
    rooms,
    teachers,
    sessions,
    attendanceRecords,
    now: tuesdayMorning,
  });

  assert.equal(afterDropRecord.activeSubjectCount, 1);
  assert.equal(afterDropRecord.droppedSubjectCount, 1);
  assert.deepEqual(afterDropRecord.activeSubjectCodes, ['IT 401']);
  assert.equal(afterDropRecord.whereabouts.state, 'off_schedule');
});

test('student with all subjects dropped reports not_enrolled state', () => {
  const droppedAll = buildStudentLocationRecord({
    studentId: 'stu-1',
    classes,
    settings,
    enrollments: [
      { ...baseEnrollments[0], status: 'dropped' },
      { ...baseEnrollments[1], status: 'dropped' },
    ],
    incRecords: [],
    departments,
    subjects,
    sections,
    rooms,
    teachers,
    sessions: [],
    attendanceRecords: [],
    now: buildDateAtDayAndMinutes('Monday', 10 * 60 + 30),
  });

  assert.equal(droppedAll.activeSubjectCount, 0);
  assert.equal(droppedAll.droppedSubjectCount, 2);
  assert.equal(droppedAll.whereabouts.state, 'not_enrolled');
  assert.ok(droppedAll.whereabouts.detail.includes('Dropped from 2 subjects'));
});

test('buildStudentWeeklySchedule groups active enrolled subjects by day and excludes dropped classes', () => {
  const subjectsList = buildStudentSubjectEnrollments({
    studentId: 'stu-1',
    classes,
    settings,
    enrollments: baseEnrollments,
    incRecords: [],
    departments,
    subjects,
    sections,
    rooms,
    teachers,
    sessions: [],
    attendanceRecords: [],
  });

  const fullSchedule = buildStudentWeeklySchedule(subjectsList);
  assert.equal(fullSchedule.activeSubjectCount, 2);
  assert.equal(fullSchedule.droppedSubjectCount, 0);
  assert.equal(fullSchedule.totalActiveUnits, 6);
  assert.deepEqual(
    fullSchedule.days.map((d) => d.day),
    ['Monday', 'Wednesday', 'Thursday']
  );
  assert.deepEqual(
    fullSchedule.days[0].sessions.map((s) => s.subjectCode),
    ['IT 401', 'IT 305']
  );
  assert.equal(fullSchedule.days[0].sessions[0].timeRange, '10:00 AM - 11:30 AM');

  // With cls-305 dropped, Thursday and IT 305 should be excluded
  const afterDrop = buildStudentSubjectEnrollments({
    studentId: 'stu-1',
    classes,
    settings,
    enrollments: [
      baseEnrollments[0],
      { ...baseEnrollments[1], status: 'dropped', dropReason: 'Withdrawn' },
    ],
    incRecords: [],
    departments,
    subjects,
    sections,
    rooms,
    teachers,
    sessions: [],
    attendanceRecords: [],
  });

  const partialSchedule = buildStudentWeeklySchedule(afterDrop);
  assert.equal(partialSchedule.activeSubjectCount, 1);
  assert.equal(partialSchedule.droppedSubjectCount, 1);
  assert.equal(partialSchedule.totalActiveUnits, 3);
  assert.deepEqual(
    partialSchedule.days.map((d) => d.day),
    ['Monday', 'Wednesday']
  );
});
