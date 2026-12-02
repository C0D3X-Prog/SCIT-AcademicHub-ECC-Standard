export interface ClassSuggestionInput {
  id: string;
  scheduleSlot: string;
  subject?: {
    code?: string;
    title?: string;
  } | null;
  section?: {
    name?: string;
  } | null;
  room?: {
    name?: string;
    building?: string;
  } | null;
  department?: {
    code?: string;
  } | null;
  rosterCount?: number;
}

export function formatClassOptionLabel(cls: ClassSuggestionInput): string {
  const subjectCode = cls.subject?.code ?? 'Subject';
  const sectionName = cls.section?.name ?? 'Section';
  const roomName = cls.room?.name ?? 'Room';
  return `${subjectCode} - ${sectionName} (${roomName} · ${cls.scheduleSlot})`;
}

export function formatClassSectionFirstLabel(cls: ClassSuggestionInput): string {
  const subjectCode = cls.subject?.code ?? 'Subject';
  const sectionName = cls.section?.name ?? 'Section';
  const roomName = cls.room?.name ?? 'Room';
  return `${sectionName} - ${subjectCode} (${roomName} · ${cls.scheduleSlot})`;
}

export function filterAndRankClasses<T extends ClassSuggestionInput>(
  classes: readonly T[],
  query: string
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [...classes].sort(
      (a, b) =>
        (a.subject?.code ?? '').localeCompare(b.subject?.code ?? '') ||
        (a.section?.name ?? '').localeCompare(b.section?.name ?? '') ||
        a.scheduleSlot.localeCompare(b.scheduleSlot)
    );
  }

  const scored: Array<{ classItem: T; rank: number; label: string }> = [];

  for (const classItem of classes) {
    const codeLower = (classItem.subject?.code ?? '').toLowerCase();
    const titleLower = (classItem.subject?.title ?? '').toLowerCase();
    const sectionLower = (classItem.section?.name ?? '').toLowerCase();
    const roomLower = (classItem.room?.name ?? '').toLowerCase();
    const buildingLower = (classItem.room?.building ?? '').toLowerCase();
    const deptLower = (classItem.department?.code ?? '').toLowerCase();
    const scheduleLower = classItem.scheduleSlot.toLowerCase();
    const fullLabel = formatClassOptionLabel(classItem);
    const fullLower = fullLabel.toLowerCase();
    const sectionFirstLower = formatClassSectionFirstLabel(classItem).toLowerCase();

    if (
      codeLower === q ||
      sectionLower === q ||
      titleLower === q ||
      fullLower === q ||
      sectionFirstLower === q
    ) {
      scored.push({ classItem, rank: 0, label: fullLabel });
    } else if (codeLower.startsWith(q)) {
      scored.push({ classItem, rank: 1, label: fullLabel });
    } else if (sectionLower.startsWith(q)) {
      scored.push({ classItem, rank: 2, label: fullLabel });
    } else if (fullLower.startsWith(q) || sectionFirstLower.startsWith(q)) {
      scored.push({ classItem, rank: 3, label: fullLabel });
    } else if (
      titleLower.startsWith(q) ||
      roomLower.startsWith(q) ||
      buildingLower.startsWith(q) ||
      scheduleLower.startsWith(q) ||
      deptLower.startsWith(q)
    ) {
      scored.push({ classItem, rank: 4, label: fullLabel });
    } else if (
      codeLower.includes(q) ||
      sectionLower.includes(q) ||
      titleLower.includes(q) ||
      roomLower.includes(q) ||
      buildingLower.includes(q) ||
      scheduleLower.includes(q) ||
      deptLower.includes(q) ||
      fullLower.includes(q) ||
      sectionFirstLower.includes(q)
    ) {
      scored.push({ classItem, rank: 5, label: fullLabel });
    }
  }

  scored.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));
  return scored.map((entry) => entry.classItem);
}

export function findExactClassMatch<T extends ClassSuggestionInput>(
  classes: readonly T[],
  query: string
): T | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;

  const fullMatch = classes.find(
    (classItem) =>
      formatClassOptionLabel(classItem).toLowerCase() === q ||
      formatClassSectionFirstLabel(classItem).toLowerCase() === q
  );
  if (fullMatch) return fullMatch;

  const codeMatches = classes.filter(
    (classItem) => (classItem.subject?.code ?? '').toLowerCase() === q
  );
  if (codeMatches.length === 1) return codeMatches[0];

  const sectionMatches = classes.filter(
    (classItem) => (classItem.section?.name ?? '').toLowerCase() === q
  );
  if (sectionMatches.length === 1) return sectionMatches[0];

  const titleMatches = classes.filter(
    (classItem) => (classItem.subject?.title ?? '').toLowerCase() === q
  );
  if (titleMatches.length === 1) return titleMatches[0];

  return null;
}

export function getClassInlineCompletion<T extends ClassSuggestionInput>(
  classes: readonly T[],
  typedQuery: string
): {
  classItem: T;
  completedText: string;
  selectionStart: number;
  selectionEnd: number;
} | null {
  if (!typedQuery) return null;
  if (!typedQuery.trimStart()) return null;

  const qLower = typedQuery.toLowerCase();
  const ranked = filterAndRankClasses(classes, typedQuery);

  const labelPrefixMatch = ranked.find((classItem) =>
    formatClassOptionLabel(classItem).toLowerCase().startsWith(qLower)
  );
  if (labelPrefixMatch) {
    const fullLabel = formatClassOptionLabel(labelPrefixMatch);
    const completedText = `${typedQuery}${fullLabel.slice(typedQuery.length)}`;
    return {
      classItem: labelPrefixMatch,
      completedText,
      selectionStart: typedQuery.length,
      selectionEnd: completedText.length,
    };
  }

  const sectionPrefixMatch = ranked.find((classItem) =>
    formatClassSectionFirstLabel(classItem).toLowerCase().startsWith(qLower)
  );
  if (sectionPrefixMatch) {
    const sectionFirstLabel = formatClassSectionFirstLabel(sectionPrefixMatch);
    const completedText = `${typedQuery}${sectionFirstLabel.slice(typedQuery.length)}`;
    return {
      classItem: sectionPrefixMatch,
      completedText,
      selectionStart: typedQuery.length,
      selectionEnd: completedText.length,
    };
  }

  return null;
}
