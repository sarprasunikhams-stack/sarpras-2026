import { DashboardRole, NavSection } from '../types/sarpras';

export const ALL_NAV_SECTIONS: NavSection[] = [
  'overview',
  'borrowings',
  'rooms',
  'assets',
  'procurement',
  'damage',
  'users',
  'reports',
];

const STAFF_FACULTY_SECTIONS: readonly NavSection[] = [
  'overview',
  'borrowings',
  'rooms',
  'assets',
  'procurement',
  'damage',
];

const STUDENT_SECTIONS: readonly NavSection[] = [
  'overview',
  'borrowings',
  'rooms',
  'assets',
  'damage',
];

const ROLE_ALLOWED_SECTIONS: Record<DashboardRole, readonly NavSection[]> = {
  SUPER_ADMIN: [
    'overview',
    'borrowings',
    'rooms',
    'assets',
    'procurement',
    'damage',
    'users',
    'reports',
  ],
  ADMIN_SARPRAS: [
    'overview',
    'borrowings',
    'rooms',
    'assets',
    'procurement',
    'damage',
    'users',
    'reports',
  ],
  PIMPINAN: [
    'overview',
    'borrowings',
    'rooms',
    'assets',
    'procurement',
    'damage',
    'reports',
  ],
  PETUGAS_SARPRAS: [
    'overview',
    'borrowings',
    'rooms',
    'assets',
    'procurement',
    'damage',
  ],
  DOSEN: STAFF_FACULTY_SECTIONS,
  MAHASISWA: STUDENT_SECTIONS,
  STAF: STAFF_FACULTY_SECTIONS,
};

export function canAccessSection(role: DashboardRole, section: NavSection): boolean {
  return ROLE_ALLOWED_SECTIONS[role].includes(section);
}

export function getAllowedSectionsForRole(role: DashboardRole): readonly NavSection[] {
  return ROLE_ALLOWED_SECTIONS[role];
}

export function resolveAccessibleSection(role: DashboardRole, current: NavSection): NavSection {
  return canAccessSection(role, current) ? current : 'overview';
}
