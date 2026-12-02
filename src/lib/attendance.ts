import {
  AttendanceRecord,
  AttendanceSession,
  AttendanceStatus,
  UserAccount,
} from '../types/academic';

export function isAttendanceSessionOpen(
  session: Pick<AttendanceSession, 'status'> | null | undefined
): boolean {
  return session?.status === 'open';
}

export interface RfidMatchResult {
  matched: boolean;
  student: UserAccount | null;
  inClassRoster: boolean;
  matchedBy: 'rfid' | 'identifier' | null;
  error?: string;
}

export function resolveRfidOrStudentMatch(params: {
  allStudents: readonly UserAccount[];
  enrolledStudentIds: ReadonlySet<string>;
  rawCode: string;
}): RfidMatchResult {
  const { allStudents, enrolledStudentIds, rawCode } = params;
  const code = rawCode.trim().toLowerCase();
  if (!code) {
    return {
      matched: false,
      student: null,
      inClassRoster: false,
      matchedBy: null,
      error: 'Enter or scan an RFID tag or Student ID.',
    };
  }

  // 1. Prefer RFID match among enrolled students, then any student account
  const enrolledRfidMatch = allStudents.find(
    (u) =>
      u.role === 'student' &&
      enrolledStudentIds.has(u.id) &&
      Boolean(u.rfid) &&
      u.rfid!.trim().toLowerCase() === code
  );
  if (enrolledRfidMatch) {
    return {
      matched: true,
      student: enrolledRfidMatch,
      inClassRoster: true,
      matchedBy: 'rfid',
    };
  }

  const anyRfidMatch = allStudents.find(
    (u) =>
      u.role === 'student' &&
      Boolean(u.rfid) &&
      u.rfid!.trim().toLowerCase() === code
  );
  if (anyRfidMatch) {
    return {
      matched: false,
      student: anyRfidMatch,
      inClassRoster: false,
      matchedBy: 'rfid',
      error: `${anyRfidMatch.fullName} (${anyRfidMatch.identifier}) is not enrolled in this class.`,
    };
  }

  // 2. Fallback to Student ID match among enrolled students, then any student
  const enrolledIdMatch = allStudents.find(
    (u) =>
      u.role === 'student' &&
      enrolledStudentIds.has(u.id) &&
      u.identifier.trim().toLowerCase() === code
  );
  if (enrolledIdMatch) {
    return {
      matched: true,
      student: enrolledIdMatch,
      inClassRoster: true,
      matchedBy: 'identifier',
    };
  }

  const anyIdMatch = allStudents.find(
    (u) =>
      u.role === 'student' &&
      u.identifier.trim().toLowerCase() === code
  );
  if (anyIdMatch) {
    return {
      matched: false,
      student: anyIdMatch,
      inClassRoster: false,
      matchedBy: 'identifier',
      error: `${anyIdMatch.fullName} (${anyIdMatch.identifier}) is not enrolled in this class.`,
    };
  }

  return {
    matched: false,
    student: null,
    inClassRoster: false,
    matchedBy: null,
    error: `No student found matching RFID or Student ID "${rawCode.trim()}".`,
  };
}

export interface SessionRollCallSummary {
  totalEnrolled: number;
  recorded: number;
  unmarked: number;
  present: number;
  late: number;
  excused: number;
  absent: number;
}

export function summarizeSessionRollCall(
  enrolledStudentIds: readonly string[],
  sessionRecords: readonly AttendanceRecord[]
): SessionRollCallSummary {
  const statusByStudent = new Map<string, AttendanceStatus>();
  for (const rec of sessionRecords) {
    statusByStudent.set(rec.studentId, rec.status);
  }

  let present = 0;
  let late = 0;
  let excused = 0;
  let absent = 0;
  let unmarked = 0;

  for (const studentId of enrolledStudentIds) {
    const status = statusByStudent.get(studentId);
    if (!status) {
      unmarked++;
    } else if (status === 'Present') {
      present++;
    } else if (status === 'Late') {
      late++;
    } else if (status === 'Excused') {
      excused++;
    } else {
      absent++;
    }
  }

  return {
    totalEnrolled: enrolledStudentIds.length,
    recorded: enrolledStudentIds.length - unmarked,
    unmarked,
    present,
    late,
    excused,
    absent,
  };
}

export function buildCloseSessionAbsentRecords(params: {
  enrolledStudentIds: readonly string[];
  existingSessionRecords: readonly AttendanceRecord[];
  sessionId: string;
  nowIso: string;
}): {
  absentRecords: AttendanceRecord[];
  markedAbsentStudentIds: string[];
} {
  const { enrolledStudentIds, existingSessionRecords, sessionId, nowIso } = params;
  const recordedSet = new Set(
    existingSessionRecords
      .filter((r) => r.sessionId === sessionId)
      .map((r) => r.studentId)
  );

  const absentRecords: AttendanceRecord[] = [];
  const markedAbsentStudentIds: string[] = [];

  for (const studentId of enrolledStudentIds) {
    if (recordedSet.has(studentId)) continue;
    markedAbsentStudentIds.push(studentId);
    absentRecords.push({
      sessionId,
      studentId,
      status: 'Absent',
      recordedVia: 'auto_absent',
      recordedAt: nowIso,
    });
  }

  return {
    absentRecords,
    markedAbsentStudentIds,
  };
}
