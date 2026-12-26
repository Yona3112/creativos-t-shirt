import { UserRole } from '../types';

export const ADMIN_ONLY_PAGES = new Set<string>([
  'dashboard',
  'settings',
  'reports',
  'sarBooks',
  'expenses',
  'branches',
  'users',
  'promotions'
]);

export function isAdminRole(role?: UserRole | string | null): boolean {
  const r = String(role || '').trim().toLowerCase();
  return r === UserRole.ADMIN.toLowerCase() || r === 'admin' || r === 'administrador';
}

export function getDefaultPageForRole(role?: UserRole | string | null): string {
  return isAdminRole(role) ? 'dashboard' : 'pos';
}

export function canAccessPage(role: UserRole | string | null | undefined, page: string): boolean {
  if (isAdminRole(role)) return true;
  return !ADMIN_ONLY_PAGES.has(page);
}
