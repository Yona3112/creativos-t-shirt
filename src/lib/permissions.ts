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

export interface MenuItemDef {
  id: string;
  label: string;
  shortLabel?: string;
  icon: string;
}

export interface MenuGroupDef {
  id: string;
  label: string;
  items: MenuItemDef[];
}

export const MENU_GROUPS: MenuGroupDef[] = [
  {
    id: 'daily',
    label: 'Operación diaria',
    items: [
      { id: 'dashboard', label: 'Inicio', icon: 'home' },
      { id: 'pos', label: 'Vender / Pedido', shortLabel: 'Vender', icon: 'cash-register' },
      { id: 'catalog3d', label: 'Catálogo 3D', shortLabel: 'Catálogo', icon: 'cube' },
      { id: 'customers', label: 'Clientes', icon: 'users' }
    ]
  },
  {
    id: 'production',
    label: 'Pedidos y Taller',
    items: [
      { id: 'orders', label: 'Pedidos y Agenda', shortLabel: 'Pedidos', icon: 'clipboard-list' },
      { id: 'workshop', label: 'Cola de Taller', shortLabel: 'Taller', icon: 'tools' },
      { id: 'products', label: 'Inventario', icon: 'tshirt' }
    ]
  },
  {
    id: 'finance',
    label: 'Finanzas',
    items: [
      { id: 'cashCut', label: 'Caja y Gastos', shortLabel: 'Caja', icon: 'calculator' },
      { id: 'credits', label: 'Créditos y Cobros', icon: 'hand-holding-usd' },
      { id: 'salesHistory', label: 'Ventas y Cotizaciones', icon: 'file-invoice-dollar' }
    ]
  },
  {
    id: 'admin',
    label: 'Administración',
    items: [
      { id: 'reports', label: 'Reportes y SAR', icon: 'chart-bar' },
      { id: 'settings', label: 'Ajustes', icon: 'cog' }
    ]
  }
];

export const MENU_ITEMS: MenuItemDef[] = MENU_GROUPS.flatMap((g) => g.items);

export function getVisibleMenuGroups(role: UserRole | string | null | undefined): MenuGroupDef[] {
  return MENU_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => canAccessPage(role, item.id))
  })).filter((group) => group.items.length > 0);
}
