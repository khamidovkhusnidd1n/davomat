export const ADMIN_PANEL_ROLES = ['sysadmin', 'admin', 'director', 'academic', 'nazoratchi'];

export const MANAGEMENT_ROLES = ['sysadmin', 'admin', 'director', 'academic'];

export const PRIVILEGED_ADMIN_ROLES = ['sysadmin', 'admin', 'director', 'academic'];

export const STAFF_WRITE_ROLES = ['sysadmin', 'admin', 'academic'];

export const ROLE_LABELS = {
  sysadmin: 'System Administrator (SYSADMIN)',
  admin: 'Administrator (Admin)',
  director: 'Director (Direktor)',
  academic: "Academic Affairs Admin (O'quv Admini)",
  nazoratchi: 'Guruh nazoratchisi',
  monitor: 'Guruh sardori (Monitor)',
  student: 'Tinglovchi (Student)',
};

export const ROUTE_ACCESS = {
  sysadmin: [
    '/dashboard',
    '/students',
    '/tutors',
    '/teachers',
    '/groups',
    '/schedules',
    '/lessons',
    '/online-lessons',
    '/attendance',
    '/reports',
    '/courses',
    '/settings',
    '/soc',
    '/profile',
  ],
  admin: [
    '/dashboard',
    '/students',
    '/tutors',
    '/teachers',
    '/groups',
    '/schedules',
    '/lessons',
    '/online-lessons',
    '/attendance',
    '/reports',
    '/courses',
    '/profile',
  ],
  director: [
    '/dashboard',
    '/students',
    '/tutors',
    '/teachers',
    '/groups',
    '/online-lessons',
    '/attendance',
    '/reports',
    '/courses',
    '/profile',
  ],
  academic: [
    '/dashboard',
    '/students',
    '/teachers',
    '/groups',
    '/schedules',
    '/lessons',
    '/online-lessons',
    '/attendance',
    '/reports',
    '/courses',
    '/profile',
  ],
  nazoratchi: [
    '/dashboard',
    '/lessons',
    '/online-lessons',
    '/attendance',
    '/profile',
  ],
};

export function canAccessRoute(role, pathname) {
  if (!role || !pathname || !ROUTE_ACCESS[role]) return false;
  const firstSegment = `/${String(pathname).split('/').filter(Boolean)[0] || ''}`;
  return ROUTE_ACCESS[role].includes(firstSegment);
}
