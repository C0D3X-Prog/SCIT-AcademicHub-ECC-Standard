import type { EnrichedClass } from './api';

export function formatStudentSubjectOption(cls: EnrichedClass): string {
  const code = cls.subject?.code?.trim() || 'Subject';
  const title = cls.subject?.title?.trim();
  const section = cls.section?.name?.trim();

  const baseLabel = title ? `${code} - ${title}` : code;
  const withSection = section ? `${baseLabel} (${section})` : baseLabel;

  return cls.myEnrollmentStatus === 'dropped'
    ? `${withSection} - Dropped`
    : withSection;
}

export function resolveSelectedStudentClassId(
  classes: EnrichedClass[],
  currentSelectedId: string
): string {
  if (classes.length === 0) return '';
  if (currentSelectedId && classes.some((cls) => cls.id === currentSelectedId)) {
    return currentSelectedId;
  }
  return classes[0].id;
}
