export interface StudentSuggestionInput {
  id: string;
  identifier: string;
  fullName: string;
  email?: string;
  departmentId?: string | null;
  courseCode?: string;
  yearLevel?: number | null;
}

export interface ClassCourseEligibilityContext {
  classDepartmentId: string;
  sectionDepartmentId?: string | null;
  subject?: {
    code?: string;
    departmentId: string;
    allowCrossCourse?: boolean;
    allowedDepartmentIds?: string[];
  } | null;
}

export interface DepartmentCodeInput {
  id: string;
  code: string;
  name?: string;
}

export function getAllowedCourseDepartmentIds(
  ctx: ClassCourseEligibilityContext
): Set<string> {
  const baseCourseId = ctx.sectionDepartmentId || ctx.classDepartmentId;
  const allowed = new Set<string>();
  if (baseCourseId) allowed.add(baseCourseId);

  if (ctx.subject?.allowCrossCourse) {
    if (ctx.subject.departmentId) {
      allowed.add(ctx.subject.departmentId);
    }
    for (const deptId of ctx.subject.allowedDepartmentIds ?? []) {
      if (deptId) allowed.add(deptId);
    }
  }

  return allowed;
}

export function isStudentEligibleForClass(
  student: { departmentId?: string | null },
  ctx: ClassCourseEligibilityContext
): boolean {
  if (!student.departmentId) return false;
  return getAllowedCourseDepartmentIds(ctx).has(student.departmentId);
}

export function filterEligibleStudentsForClass<
  T extends { departmentId?: string | null },
>(students: readonly T[], ctx: ClassCourseEligibilityContext): T[] {
  const allowed = getAllowedCourseDepartmentIds(ctx);
  return students.filter(
    (student) => Boolean(student.departmentId && allowed.has(student.departmentId))
  );
}

export function describeClassCourseScope(
  ctx: ClassCourseEligibilityContext,
  departments: readonly DepartmentCodeInput[]
): {
  allowsOtherCourses: boolean;
  allowedIds: string[];
  allowedCodes: string[];
  label: string;
} {
  const deptMap = new Map(departments.map((d) => [d.id, d.code]));
  const baseCourseId = ctx.sectionDepartmentId || ctx.classDepartmentId;
  const allowedIds = Array.from(getAllowedCourseDepartmentIds(ctx));
  const allowedCodes = allowedIds
    .map((id) => deptMap.get(id))
    .filter((code): code is string => Boolean(code));

  const allowsOtherCourses = Boolean(
    ctx.subject?.allowCrossCourse &&
      allowedIds.some((id) => id !== baseCourseId)
  );

  const label = allowsOtherCourses
    ? `Open to ${allowedCodes.join(', ')}`
    : `${allowedCodes[0] ?? 'Course'} Only`;

  return {
    allowsOtherCourses,
    allowedIds,
    allowedCodes,
    label,
  };
}

export function formatStudentLabel(student: StudentSuggestionInput): string {
  return `${student.identifier} - ${student.fullName}`;
}

export function formatStudentNameFirstLabel(student: StudentSuggestionInput): string {
  return `${student.fullName} - ${student.identifier}`;
}

export function filterAndRankStudents<T extends StudentSuggestionInput>(
  students: readonly T[],
  query: string
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [...students].sort(
      (a, b) =>
        a.identifier.localeCompare(b.identifier) ||
        a.fullName.localeCompare(b.fullName)
    );
  }

  const scored: Array<{ student: T; rank: number; label: string }> = [];

  for (const student of students) {
    const idLower = student.identifier.toLowerCase();
    const nameLower = student.fullName.toLowerCase();
    const emailLower = (student.email ?? '').toLowerCase();
    const courseLower = (student.courseCode ?? '').toLowerCase();
    const fullLabel = formatStudentLabel(student);
    const fullLower = fullLabel.toLowerCase();
    const nameFirstLower = formatStudentNameFirstLabel(student).toLowerCase();

    if (
      idLower === q ||
      nameLower === q ||
      emailLower === q ||
      fullLower === q ||
      nameFirstLower === q
    ) {
      scored.push({ student, rank: 0, label: fullLabel });
    } else if (idLower.startsWith(q)) {
      scored.push({ student, rank: 1, label: fullLabel });
    } else if (nameLower.startsWith(q)) {
      scored.push({ student, rank: 2, label: fullLabel });
    } else if (fullLower.startsWith(q) || nameFirstLower.startsWith(q)) {
      scored.push({ student, rank: 3, label: fullLabel });
    } else if (emailLower.startsWith(q) || courseLower.startsWith(q)) {
      scored.push({ student, rank: 4, label: fullLabel });
    } else if (
      idLower.includes(q) ||
      nameLower.includes(q) ||
      emailLower.includes(q) ||
      courseLower.includes(q) ||
      fullLower.includes(q) ||
      nameFirstLower.includes(q)
    ) {
      scored.push({ student, rank: 5, label: fullLabel });
    }
  }

  scored.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));
  return scored.map((entry) => entry.student);
}

export function findExactStudentMatch<T extends StudentSuggestionInput>(
  students: readonly T[],
  query: string
): T | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;

  const fullMatch = students.find(
    (student) =>
      formatStudentLabel(student).toLowerCase() === q ||
      formatStudentNameFirstLabel(student).toLowerCase() === q
  );
  if (fullMatch) return fullMatch;

  const idMatches = students.filter(
    (student) => student.identifier.toLowerCase() === q
  );
  if (idMatches.length === 1) return idMatches[0];

  const nameMatches = students.filter(
    (student) => student.fullName.toLowerCase() === q
  );
  if (nameMatches.length === 1) return nameMatches[0];

  const emailMatches = students.filter(
    (student) => (student.email ?? '').toLowerCase() === q
  );
  if (emailMatches.length === 1) return emailMatches[0];

  return null;
}

export function getStudentInlineCompletion<T extends StudentSuggestionInput>(
  students: readonly T[],
  typedQuery: string
): {
  student: T;
  completedText: string;
  selectionStart: number;
  selectionEnd: number;
} | null {
  if (!typedQuery) return null;
  if (!typedQuery.trimStart()) return null;

  const qLower = typedQuery.toLowerCase();
  const ranked = filterAndRankStudents(students, typedQuery);

  const labelPrefixMatch = ranked.find((student) =>
    formatStudentLabel(student).toLowerCase().startsWith(qLower)
  );
  if (labelPrefixMatch) {
    const fullLabel = formatStudentLabel(labelPrefixMatch);
    const completedText = `${typedQuery}${fullLabel.slice(typedQuery.length)}`;
    return {
      student: labelPrefixMatch,
      completedText,
      selectionStart: typedQuery.length,
      selectionEnd: completedText.length,
    };
  }

  const namePrefixMatch = ranked.find((student) =>
    formatStudentNameFirstLabel(student).toLowerCase().startsWith(qLower)
  );
  if (namePrefixMatch) {
    const nameFirstLabel = formatStudentNameFirstLabel(namePrefixMatch);
    const completedText = `${typedQuery}${nameFirstLabel.slice(typedQuery.length)}`;
    return {
      student: namePrefixMatch,
      completedText,
      selectionStart: typedQuery.length,
      selectionEnd: completedText.length,
    };
  }

  return null;
}

export function filterRosterStudents<
  T extends {
    enrollment: { masterlistNo: number };
    student: {
      fullName: string;
      identifier: string;
      email?: string;
      rfid?: string | null;
      departmentId?: string | null;
      yearLevel?: number | null;
    };
  },
>(
  roster: readonly T[],
  query: string,
  options?: {
    deptCodeById?: Map<string, string>;
    fallbackCourseCode?: string;
  }
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...roster];

  return roster.filter(({ enrollment, student }) => {
    const stuCourse =
      (student.departmentId && options?.deptCodeById?.get(student.departmentId)) ||
      options?.fallbackCourseCode ||
      '';
    const yearText = student.yearLevel ? `year ${student.yearLevel}` : '';
    const masterlistTag = `#${enrollment.masterlistNo}`;

    return (
      student.fullName.toLowerCase().includes(q) ||
      student.identifier.toLowerCase().includes(q) ||
      (student.email ?? '').toLowerCase().includes(q) ||
      (student.rfid ?? '').toLowerCase().includes(q) ||
      masterlistTag.toLowerCase().includes(q) ||
      String(enrollment.masterlistNo) === q ||
      stuCourse.toLowerCase().includes(q) ||
      yearText.includes(q)
    );
  });
}

