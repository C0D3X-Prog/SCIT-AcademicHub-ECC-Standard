import {
  AttendanceRecord,
  AttendanceSession,
  AttendanceStatus,
  ClassAssignment,
  ClassEnrollment,
  Department,
  IncRecord,
  Room,
  Section,
  Subject,
  SystemSettings,
  UserAccount,
} from '../types/academic';
import { isEnrollmentDropped } from './checklist';
import { isInActiveTerm } from './history';
import {
  ALL_SCHEDULE_DAYS,
  formatMinutes12h,
  parseScheduleSlot,
  ScheduleDay,
} from './schedule';

export interface LiveSessionCheckIn {
  sessionId: string;
  date: string;
  topic: string;
  period: string;
  attendanceStatus: AttendanceStatus | null;
  recordedVia?: 'rfid' | 'manual' | 'auto_absent';
  recordedAt?: string;
}

export interface StudentSubjectEnrollmentSummary {
  classId: string;
  subjectId: string;
  subjectCode: string;
  subjectTitle: string;
  units: number;
  sectionId: string;
  sectionName: string;
  departmentId: string;
  departmentCode: string;
  roomId: string;
  roomName: string;
  building: string;
  scheduleSlot: string;
  teacherId: string;
  teacherName: string;
  masterlistNo: number;
  enrolledAt: string;
  enrollmentStatus: 'active' | 'dropped';
  droppedAt?: string;
  dropReason?: string;
  liveSession: LiveSessionCheckIn | null;
}

export type StudentLocationState =
  | 'checked_in'
  | 'in_scheduled_class'
  | 'between_classes'
  | 'off_schedule'
  | 'not_enrolled';

export interface StudentLocationClassRef {
  classId: string;
  subjectCode: string;
  subjectTitle: string;
  sectionName: string;
  roomName: string;
  building: string;
  scheduleSlot: string;
  teacherName: string;
  dayLabel?: string;
  startMinutes?: number;
  endMinutes?: number;
  attendanceStatus?: AttendanceStatus | null;
  recordedVia?: 'rfid' | 'manual' | 'auto_absent';
  sessionTopic?: string;
}

export interface StudentWhereabouts {
  state: StudentLocationState;
  headline: string;
  detail: string;
  dayLabel: string;
  timeLabel: string;
  currentClass: StudentLocationClassRef | null;
  nextClass: StudentLocationClassRef | null;
}

export interface StudentLocationRecord {
  studentId: string;
  activeSubjectCount: number;
  droppedSubjectCount: number;
  activeSubjectCodes: string[];
  subjects: StudentSubjectEnrollmentSummary[];
  whereabouts: StudentWhereabouts;
}

export interface StudentScheduleSession {
  classId: string;
  subjectCode: string;
  subjectTitle: string;
  sectionName: string;
  roomName: string;
  building: string;
  teacherName: string;
  scheduleSlot: string;
  timeRange: string;
  startMinutes: number;
  endMinutes: number;
}

export interface StudentWeeklyScheduleDay {
  day: ScheduleDay;
  sessions: StudentScheduleSession[];
}

export interface StudentWeeklyScheduleSummary {
  activeSubjectCount: number;
  droppedSubjectCount: number;
  totalActiveUnits: number;
  days: StudentWeeklyScheduleDay[];
  unparsedSubjects: StudentSubjectEnrollmentSummary[];
}

const JS_DAY_TO_SCHEDULE_DAY: Array<ScheduleDay | null> = [
  null, // 0 = Sunday
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export function getScheduleDayFromDate(date: Date): ScheduleDay | null {
  return JS_DAY_TO_SCHEDULE_DAY[date.getDay()] ?? null;
}

export function getWeekdayLabelFromDate(date: Date): string {
  return WEEKDAY_NAMES[date.getDay()] ?? 'Unknown';
}

export function buildDateAtDayAndMinutes(day: ScheduleDay | 'Sunday', minutes: number): Date {
  // Use a stable reference Sunday (2026-11-29 is a Sunday) so tests & preview time checks are deterministic
  const dayOffsetMap: Record<ScheduleDay | 'Sunday', number> = {
    Sunday: 0,
    Monday: 1,
    Tuesday: 2,
    Wednesday: 3,
    Thursday: 4,
    Friday: 5,
    Saturday: 6,
  };
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return new Date(2026, 10, 29 + dayOffsetMap[day], hours, mins, 0, 0);
}

export function buildStudentSubjectEnrollments(params: {
  studentId: string;
  classes: readonly ClassAssignment[];
  settings: Pick<SystemSettings, 'academicYear' | 'semester'>;
  enrollments: readonly ClassEnrollment[];
  incRecords: readonly IncRecord[];
  departments: readonly Department[];
  subjects: readonly Subject[];
  sections: readonly Section[];
  rooms: readonly Room[];
  teachers: readonly Pick<UserAccount, 'id' | 'fullName'>[];
  sessions: readonly AttendanceSession[];
  attendanceRecords: readonly AttendanceRecord[];
}): StudentSubjectEnrollmentSummary[] {
  const {
    studentId,
    classes,
    settings,
    enrollments,
    incRecords,
    departments,
    subjects,
    sections,
    rooms,
    teachers,
    sessions,
    attendanceRecords,
  } = params;

  const activeClassMap = new Map<string, ClassAssignment>();
  for (const cls of classes) {
    if (isInActiveTerm(cls, settings)) {
      activeClassMap.set(cls.id, cls);
    }
  }

  const deptById = new Map(departments.map((d) => [d.id, d]));
  const subById = new Map(subjects.map((s) => [s.id, s]));
  const secById = new Map(sections.map((s) => [s.id, s]));
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const teacherById = new Map(teachers.map((t) => [t.id, t]));

  const incByClass = new Map<string, IncRecord>();
  for (const rec of incRecords) {
    if (rec.studentId === studentId) {
      incByClass.set(rec.classId, rec);
    }
  }

  const openSessionByClass = new Map<string, AttendanceSession>();
  const sortedOpenSessions = [...sessions]
    .filter((s) => s.status === 'open')
    .sort((a, b) => (b.startedAt ?? b.createdAt).localeCompare(a.startedAt ?? a.createdAt));
  for (const ses of sortedOpenSessions) {
    if (!openSessionByClass.has(ses.classId)) {
      openSessionByClass.set(ses.classId, ses);
    }
  }

  const recordBySession = new Map<string, AttendanceRecord>();
  for (const rec of attendanceRecords) {
    if (rec.studentId === studentId) {
      recordBySession.set(rec.sessionId, rec);
    }
  }

  const list: StudentSubjectEnrollmentSummary[] = [];
  for (const enr of enrollments) {
    if (enr.studentId !== studentId) continue;
    const cls = activeClassMap.get(enr.classId);
    if (!cls) continue;

    const inc = incByClass.get(cls.id);
    const dropped = isEnrollmentDropped(enr, inc);
    const subject = subById.get(cls.subjectId);
    const section = secById.get(cls.sectionId);
    const room = roomById.get(cls.roomId);
    const dept = deptById.get(cls.departmentId);
    const teacher = teacherById.get(cls.teacherId);

    let liveSession: LiveSessionCheckIn | null = null;
    if (!dropped) {
      const openSes = openSessionByClass.get(cls.id);
      if (openSes) {
        const stuRec = recordBySession.get(openSes.id);
        liveSession = {
          sessionId: openSes.id,
          date: openSes.date,
          topic: openSes.topic,
          period: openSes.period,
          attendanceStatus: stuRec?.status ?? null,
          recordedVia: stuRec?.recordedVia,
          recordedAt: stuRec?.recordedAt,
        };
      }
    }

    list.push({
      classId: cls.id,
      subjectId: cls.subjectId,
      subjectCode: subject?.code ?? cls.subjectId,
      subjectTitle: subject?.title ?? 'Untitled Subject',
      units: subject?.units ?? 0,
      sectionId: cls.sectionId,
      sectionName: section?.name ?? cls.sectionId,
      departmentId: cls.departmentId,
      departmentCode: dept?.code ?? '',
      roomId: cls.roomId,
      roomName: room?.name ?? 'Assigned Room',
      building: room?.building ?? '',
      scheduleSlot: cls.scheduleSlot,
      teacherId: cls.teacherId,
      teacherName: teacher?.fullName ?? 'Unassigned',
      masterlistNo: enr.masterlistNo,
      enrolledAt: enr.enrolledAt,
      enrollmentStatus: dropped ? 'dropped' : 'active',
      ...(dropped && enr.droppedAt ? { droppedAt: enr.droppedAt } : {}),
      ...(dropped && enr.dropReason ? { dropReason: enr.dropReason } : {}),
      liveSession,
    });
  }

  return list.sort((a, b) => {
    if (a.enrollmentStatus !== b.enrollmentStatus) {
      return a.enrollmentStatus === 'active' ? -1 : 1;
    }
    const parsedA = parseScheduleSlot(a.scheduleSlot);
    const parsedB = parseScheduleSlot(b.scheduleSlot);
    const dayIdxA = parsedA?.days[0] ? ALL_SCHEDULE_DAYS.indexOf(parsedA.days[0]) : 99;
    const dayIdxB = parsedB?.days[0] ? ALL_SCHEDULE_DAYS.indexOf(parsedB.days[0]) : 99;
    if (dayIdxA !== dayIdxB) return dayIdxA - dayIdxB;
    const startA = parsedA?.startMinutes ?? 9999;
    const startB = parsedB?.startMinutes ?? 9999;
    if (startA !== startB) return startA - startB;
    return a.subjectCode.localeCompare(b.subjectCode);
  });
}

function toClassRef(
  item: StudentSubjectEnrollmentSummary,
  extra?: Partial<StudentLocationClassRef>
): StudentLocationClassRef {
  return {
    classId: item.classId,
    subjectCode: item.subjectCode,
    subjectTitle: item.subjectTitle,
    sectionName: item.sectionName,
    roomName: item.roomName,
    building: item.building,
    scheduleSlot: item.scheduleSlot,
    teacherName: item.teacherName,
    ...extra,
  };
}

function formatRoomWithBuilding(roomName: string, building: string): string {
  return building ? `${roomName} (${building})` : roomName;
}

export function resolveStudentCurrentLocation(
  subjects: readonly StudentSubjectEnrollmentSummary[],
  now: Date = new Date()
): StudentWhereabouts {
  const activeSubjects = subjects.filter((s) => s.enrollmentStatus === 'active');
  const droppedCount = subjects.length - activeSubjects.length;
  const dayLabel = getWeekdayLabelFromDate(now);
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const timeLabel = formatMinutes12h(currentMinutes);
  const todayScheduleDay = getScheduleDayFromDate(now);

  if (activeSubjects.length === 0) {
    return {
      state: 'not_enrolled',
      headline: 'No active subjects this term',
      detail:
        droppedCount > 0
          ? `Dropped from ${droppedCount} subject${droppedCount === 1 ? '' : 's'} this semester.`
          : 'This student is not currently enrolled in any active class this semester.',
      dayLabel,
      timeLabel,
      currentClass: null,
      nextClass: null,
    };
  }

  // Compute upcoming class today or in upcoming days
  let nextClassRef: StudentLocationClassRef | null = null;
  if (todayScheduleDay) {
    const laterToday = activeSubjects
      .map((item) => ({ item, parsed: parseScheduleSlot(item.scheduleSlot) }))
      .filter(
        (x): x is { item: StudentSubjectEnrollmentSummary; parsed: NonNullable<ReturnType<typeof parseScheduleSlot>> } =>
          Boolean(x.parsed && x.parsed.days.includes(todayScheduleDay) && x.parsed.startMinutes > currentMinutes)
      )
      .sort((a, b) => a.parsed.startMinutes - b.parsed.startMinutes);

    if (laterToday.length > 0) {
      const first = laterToday[0];
      nextClassRef = toClassRef(first.item, {
        dayLabel: 'Today',
        startMinutes: first.parsed.startMinutes,
        endMinutes: first.parsed.endMinutes,
      });
    }
  }

  if (!nextClassRef) {
    // Look ahead across the next 6 days of the week
    const startJsDay = now.getDay();
    for (let offset = 1; offset <= 7; offset++) {
      const futureJsDay = (startJsDay + offset) % 7;
      const futureSchedDay = JS_DAY_TO_SCHEDULE_DAY[futureJsDay];
      if (!futureSchedDay) continue;
      const dayMatches = activeSubjects
        .map((item) => ({ item, parsed: parseScheduleSlot(item.scheduleSlot) }))
        .filter(
          (x): x is { item: StudentSubjectEnrollmentSummary; parsed: NonNullable<ReturnType<typeof parseScheduleSlot>> } =>
            Boolean(x.parsed && x.parsed.days.includes(futureSchedDay))
        )
        .sort((a, b) => a.parsed.startMinutes - b.parsed.startMinutes);
      if (dayMatches.length > 0) {
        const first = dayMatches[0];
        nextClassRef = toClassRef(first.item, {
          dayLabel: offset === 1 ? `Tomorrow (${futureSchedDay})` : futureSchedDay,
          startMinutes: first.parsed.startMinutes,
          endMinutes: first.parsed.endMinutes,
        });
        break;
      }
    }
  }

  // Priority 1: Checked into an active open attendance session (Present or Late)
  const checkedInSubjects = activeSubjects
    .filter(
      (item) =>
        item.liveSession &&
        (item.liveSession.attendanceStatus === 'Present' ||
          item.liveSession.attendanceStatus === 'Late')
    )
    .sort((a, b) =>
      (b.liveSession?.recordedAt ?? '').localeCompare(a.liveSession?.recordedAt ?? '')
    );

  if (checkedInSubjects.length > 0) {
    const activeCheckIn = checkedInSubjects[0];
    const ses = activeCheckIn.liveSession!;
    const parsed = parseScheduleSlot(activeCheckIn.scheduleSlot);
    const viaLabel =
      ses.recordedVia === 'rfid'
        ? 'via RFID'
        : ses.recordedVia === 'manual'
          ? 'manual roll call'
          : 'attendance';
    return {
      state: 'checked_in',
      headline: formatRoomWithBuilding(activeCheckIn.roomName, activeCheckIn.building),
      detail: `Checked in (${ses.attendanceStatus} · ${viaLabel}) for ${activeCheckIn.subjectCode} (${activeCheckIn.sectionName}) — ${ses.topic}`,
      dayLabel,
      timeLabel,
      currentClass: toClassRef(activeCheckIn, {
        dayLabel: 'Live Session',
        startMinutes: parsed?.startMinutes,
        endMinutes: parsed?.endMinutes,
        attendanceStatus: ses.attendanceStatus,
        recordedVia: ses.recordedVia,
        sessionTopic: ses.topic,
      }),
      nextClass: nextClassRef && nextClassRef.classId !== activeCheckIn.classId ? nextClassRef : null,
    };
  }

  // Priority 2: Scheduled class currently in session at `now`
  if (todayScheduleDay) {
    const runningNow = activeSubjects
      .map((item) => ({ item, parsed: parseScheduleSlot(item.scheduleSlot) }))
      .filter(
        (x): x is { item: StudentSubjectEnrollmentSummary; parsed: NonNullable<ReturnType<typeof parseScheduleSlot>> } =>
          Boolean(
            x.parsed &&
              x.parsed.days.includes(todayScheduleDay) &&
              currentMinutes >= x.parsed.startMinutes &&
              currentMinutes < x.parsed.endMinutes
          )
      )
      .sort((a, b) => a.parsed.startMinutes - b.parsed.startMinutes);

    if (runningNow.length > 0) {
      const current = runningNow[0];
      const ses = current.item.liveSession;
      const checkInNote = ses
        ? ses.attendanceStatus
          ? ` · Live session: ${ses.attendanceStatus}`
          : ' · Live roll call open (Unmarked)'
        : '';
      return {
        state: 'in_scheduled_class',
        headline: formatRoomWithBuilding(current.item.roomName, current.item.building),
        detail: `${current.item.subjectCode} · ${current.item.subjectTitle} (${current.item.sectionName}) · ${current.item.scheduleSlot}${checkInNote}`,
        dayLabel,
        timeLabel,
        currentClass: toClassRef(current.item, {
          dayLabel: 'Scheduled Now',
          startMinutes: current.parsed.startMinutes,
          endMinutes: current.parsed.endMinutes,
          attendanceStatus: ses?.attendanceStatus ?? null,
          recordedVia: ses?.recordedVia,
          sessionTopic: ses?.topic,
        }),
        nextClass: nextClassRef,
      };
    }
  }

  // Priority 3: Between classes today
  if (nextClassRef && nextClassRef.dayLabel === 'Today' && nextClassRef.startMinutes !== undefined) {
    return {
      state: 'between_classes',
      headline: 'Not currently in a scheduled class',
      detail: `Next today: ${nextClassRef.subjectCode} in ${formatRoomWithBuilding(nextClassRef.roomName, nextClassRef.building)} at ${formatMinutes12h(nextClassRef.startMinutes)}`,
      dayLabel,
      timeLabel,
      currentClass: null,
      nextClass: nextClassRef,
    };
  }

  // Priority 4: Off schedule for today
  return {
    state: 'off_schedule',
    headline: 'Not currently in a scheduled class',
    detail:
      nextClassRef && nextClassRef.startMinutes !== undefined
        ? `Next scheduled: ${nextClassRef.dayLabel} at ${formatMinutes12h(nextClassRef.startMinutes)} · ${nextClassRef.subjectCode} in ${formatRoomWithBuilding(nextClassRef.roomName, nextClassRef.building)}`
        : 'Enrolled in active subjects; no classes running right now.',
    dayLabel,
    timeLabel,
    currentClass: null,
    nextClass: nextClassRef,
  };
}

export function buildStudentLocationRecord(params: {
  studentId: string;
  classes: readonly ClassAssignment[];
  settings: Pick<SystemSettings, 'academicYear' | 'semester'>;
  enrollments: readonly ClassEnrollment[];
  incRecords: readonly IncRecord[];
  departments: readonly Department[];
  subjects: readonly Subject[];
  sections: readonly Section[];
  rooms: readonly Room[];
  teachers: readonly Pick<UserAccount, 'id' | 'fullName'>[];
  sessions: readonly AttendanceSession[];
  attendanceRecords: readonly AttendanceRecord[];
  now?: Date;
}): StudentLocationRecord {
  const subjects = buildStudentSubjectEnrollments(params);
  const activeSubjects = subjects.filter((s) => s.enrollmentStatus === 'active');
  const droppedCount = subjects.length - activeSubjects.length;
  const whereabouts = resolveStudentCurrentLocation(subjects, params.now ?? new Date());

  return {
    studentId: params.studentId,
    activeSubjectCount: activeSubjects.length,
    droppedSubjectCount: droppedCount,
    activeSubjectCodes: activeSubjects.map((s) => s.subjectCode),
    subjects,
    whereabouts,
  };
}

export function buildStudentWeeklySchedule(
  subjects: readonly StudentSubjectEnrollmentSummary[]
): StudentWeeklyScheduleSummary {
  const activeSubjects = subjects.filter((s) => s.enrollmentStatus === 'active');
  const droppedSubjectCount = subjects.length - activeSubjects.length;
  const totalActiveUnits = activeSubjects.reduce((sum, s) => sum + (s.units || 0), 0);

  const dayMap = new Map<ScheduleDay, StudentScheduleSession[]>();
  for (const day of ALL_SCHEDULE_DAYS) {
    dayMap.set(day, []);
  }

  const unparsedSubjects: StudentSubjectEnrollmentSummary[] = [];

  for (const sub of activeSubjects) {
    const parsed = parseScheduleSlot(sub.scheduleSlot);
    if (!parsed || parsed.days.length === 0) {
      unparsedSubjects.push(sub);
      continue;
    }
    const timeRange = `${formatMinutes12h(parsed.startMinutes)} - ${formatMinutes12h(parsed.endMinutes)}`;
    for (const day of parsed.days) {
      const bucket = dayMap.get(day);
      if (!bucket) continue;
      bucket.push({
        classId: sub.classId,
        subjectCode: sub.subjectCode,
        subjectTitle: sub.subjectTitle,
        sectionName: sub.sectionName,
        roomName: sub.roomName,
        building: sub.building,
        teacherName: sub.teacherName,
        scheduleSlot: sub.scheduleSlot,
        timeRange,
        startMinutes: parsed.startMinutes,
        endMinutes: parsed.endMinutes,
      });
    }
  }

  const days: StudentWeeklyScheduleDay[] = [];
  for (const day of ALL_SCHEDULE_DAYS) {
    const sessions = (dayMap.get(day) ?? []).sort(
      (a, b) => a.startMinutes - b.startMinutes || a.subjectCode.localeCompare(b.subjectCode)
    );
    if (sessions.length > 0) {
      days.push({ day, sessions });
    }
  }

  return {
    activeSubjectCount: activeSubjects.length,
    droppedSubjectCount,
    totalActiveUnits,
    days,
    unparsedSubjects,
  };
}
