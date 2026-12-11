import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const ROLE_DISPLAY_LABELS: Record<string, string> = {
  super_admin: 'Super Admin',
  program_head: 'Program Head',
  teacher: 'Instructor',
  student: 'Student',
};

export function formatRoleLabel(role: string | null | undefined): string {
  if (!role) return 'User';
  const normalized = role.trim().toLowerCase();
  if (ROLE_DISPLAY_LABELS[normalized]) {
    return ROLE_DISPLAY_LABELS[normalized];
  }
  return normalized
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

