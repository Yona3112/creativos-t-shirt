import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { useAppState } from '../tshirt/lib/store';
import type { Section } from '../tshirt/lib/types';
import {
  computeTShirtPeriodMetrics,
  isCgsSarMirrorSale,
  mergeUnifiedCustomers,
  round2
} from '../lib/unifiedMetrics';

import { isAdminRole } from '../lib/permissions';

const TShirtNewOrder = lazy(() => import('../tshirt/pages/NewOrder'));
const TShirtInventory = lazy(() => import('../tshirt/pages/Inventory'));
const TShirtOrders = lazy(() => import('../tshirt/pages/Orders'));
const TShirtCustomers = lazy(() => import('../tshirt/pages/Customers'));
const TShirtReports = lazy(() => import('../tshirt/pages/Reports'));
const TShirtSettings = lazy(() => import('../tshirt/pages/Settings'));
const TShirtCatalog3D = lazy(() => import('../tshirt/pages/Catalog3D'));
const TShirtWorkshop = lazy(() => import('../tshirt/pages/Workshop'));

const PosSell = lazy(() => import('./POS').then((m) => ({ default: m.POS })));
const PosProducts = lazy(() => import('./Products').then((m) => ({ default: m.Products })));
const PosOrders = lazy(() => import('./Orders').then((m) => ({ default: m.Orders })));
const PosCustomers = lazy(() => import('./Customers').then((m) => ({ default: m.Customers })));
const PosReports = lazy(() => import('./Reports').then((m) => ({ default: m.Reports })));
const PosSettings = lazy(() => import('./Settings').then((m) => ({ default: m.Settings })));
const PosProductionCalendar = lazy(() => import('./ProductionCalendar').then((m) => ({ default: m.ProductionCalendar })));
const PosCashCut = lazy(() => import('./CashCut').then((m) => ({ default: m.CashCut })));
const PosExpenses = lazy(() => import('./Expenses').then((m) => ({ default: m.Expenses })));
const PosSARBooks = lazy(() => import('./SARBooks').then((m) => ({ default: m.SARBooks })));

interface TabItem {
  id: string;
  label: string;
  iconClass: string;
}

function TabBar({
  label,
  tabs,
  activeTab,
  onChange
}: {
  label: string;
  tabs: TabItem[];
  activeTab: string;
  onChange: (id: string) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex flex-wrap gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm"
    >
      {tabs.map((tab) => {
        const active = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold transition ${
              active
                ? 'bg-slate-900 text-white shadow'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <i className={tab.iconClass} aria-hidden="true" />
            <span>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function Loader() {
  return (
    <div className="flex items-center justify-center py-16 text-sm font-bold text-slate-500">
      <i className="fas fa-spinner fa-spin mr-2" /> Cargando módulo…
    </div>
  );
}

export function mapTShirtSectionToAppPage(section: Section): { page: string; params?: any } {
  switch (section) {
    case 'inicio':
      return { page: 'dashboard' };
    case 'vender':
      return { page: 'pos', params: { tab: 'tshirt' } };
    case 'catalogo':
      return { page: 'catalog3d' };
    case 'taller':
      return { page: 'workshop' };
    case 'inventario':
      return { page: 'products', params: { tab: 'tshirt' } };
    case 'pedidos':
      return { page: 'orders', params: { tab: 'tshirt' } };
    case 'clientes':
      return { page: 'customers', params: { tab: 'tshirt' } };
    case 'reportes':
      return { page: 'reports', params: { tab: 'tshirt' } };
    case 'ajustes':
      return { page: 'settings', params: { tab: 'tshirt' } };
    default:
      return { page: 'dashboard' };
  }
}

export const UnifiedSellPage: React.FC<any> = ({ initialTab = 'tshirt', onNavigate, ...posProps }) => {
  const [tab, setTab] = useState<string>(initialTab === 'pos' ? 'pos' : 'tshirt');
  useEffect(() => {
    setTab(initialTab === 'pos' ? 'pos' : 'tshirt');
  }, [initialTab]);
  const navTShirt = (s: Section) => {
    const mapped = mapTShirtSectionToAppPage(s);
    onNavigate?.(mapped.page, mapped.params);
  };
  return (
    <div className="space-y-4">
      <TabBar
        label="Módulo de ventas"
        activeTab={tab}
        onChange={setTab}
        tabs={[
          { id: 'tshirt', label: 'Pedido Camisas 3D', iconClass: 'fas fa-tshirt' },
          { id: 'pos', label: 'Regalos, DTF y Punto de Venta', iconClass: 'fas fa-cash-register' }
        ]}
      />
      <Suspense fallback={<Loader />}>
        {tab === 'tshirt' ? (
          <div className="tshirt-studio-scope">
            <TShirtNewOrder navigate={navTShirt} />
          </div>
        ) : (
          <PosSell {...posProps} onNavigate={onNavigate} />
        )}
      </Suspense>
    </div>
  );
};

export const UnifiedInventoryPage: React.FC<any> = ({ initialTab = 'tshirt', initialFilter, onNavigate, ...posProps }) => {
  const resolveInvTab = (t?: string, f?: string) =>
    t === 'pos' || t === 'consumables' || f === 'lowStock' ? 'pos' : 'tshirt';
  const [tab, setTab] = useState<string>(() => resolveInvTab(initialTab, initialFilter));
  useEffect(() => {
    setTab(resolveInvTab(initialTab, initialFilter));
  }, [initialTab, initialFilter]);
  return (
    <div className="space-y-4">
      <TabBar
        label="Inventario unificado"
        activeTab={tab}
        onChange={setTab}
        tabs={[
          { id: 'tshirt', label: 'Inventario Camisas 3D (Tallas)', iconClass: 'fas fa-tshirt' },
          { id: 'pos', label: 'Regalos, DTF y Otros Productos (POS)', iconClass: 'fas fa-boxes' }
        ]}
      />
      <Suspense fallback={<Loader />}>
        {tab === 'tshirt' ? (
          <div className="tshirt-studio-scope">
            <TShirtInventory />
          </div>
        ) : (
          <PosProducts
            {...posProps}
            initialTab={initialTab === 'consumables' ? 'consumables' : undefined}
            initialFilter={initialFilter}
          />
        )}
      </Suspense>
    </div>
  );
};

export const UnifiedOrdersPage: React.FC<any> = ({ initialTab = 'tshirt', onNavigate, ...posProps }) => {
  const resolveOrderTab = (t?: string) => (t === 'pos' ? 'pos' : t === 'calendar' ? 'calendar' : 'tshirt');
  const [tab, setTab] = useState<string>(() => resolveOrderTab(initialTab));
  useEffect(() => {
    setTab(resolveOrderTab(initialTab));
  }, [initialTab]);
  const navTShirt = (s: Section) => {
    const mapped = mapTShirtSectionToAppPage(s);
    onNavigate?.(mapped.page, mapped.params);
  };
  return (
    <div className="space-y-4">
      <TabBar
        label="Pedidos y agenda"
        activeTab={tab}
        onChange={setTab}
        tabs={[
          { id: 'tshirt', label: 'Pedidos Camisas 3D', iconClass: 'fas fa-tshirt' },
          { id: 'pos', label: 'Pedidos Regalos / POS', iconClass: 'fas fa-clipboard-list' },
          { id: 'calendar', label: 'Agenda', iconClass: 'fas fa-calendar-alt' }
        ]}
      />
      <Suspense fallback={<Loader />}>
        {tab === 'tshirt' ? (
          <div className="tshirt-studio-scope">
            <TShirtOrders navigate={navTShirt} />
          </div>
        ) : tab === 'calendar' ? (
          <PosProductionCalendar sales={posProps.sales || []} onNavigate={onNavigate} />
        ) : (
          <PosOrders {...posProps} />
        )}
      </Suspense>
    </div>
  );
};

export const UnifiedCashPage: React.FC<any> = ({
  initialTab = 'cashCut',
  user,
  branchId,
  settings,
  onUpdate
}) => {
  const canSeeExpenses = isAdminRole(user?.role);
  const resolveCashTab = (t?: string) => (t === 'expenses' && canSeeExpenses ? 'expenses' : 'cashCut');
  const [tab, setTab] = useState<string>(() => resolveCashTab(initialTab));
  useEffect(() => {
    setTab(resolveCashTab(initialTab));
  }, [initialTab, canSeeExpenses]);

  return (
    <div className="space-y-4">
      {canSeeExpenses && (
        <TabBar
          label="Caja y gastos"
          activeTab={tab}
          onChange={setTab}
          tabs={[
            { id: 'cashCut', label: 'Cierre de Caja', iconClass: 'fas fa-calculator' },
            { id: 'expenses', label: 'Gastos Operativos', iconClass: 'fas fa-receipt' }
          ]}
        />
      )}
      <Suspense fallback={<Loader />}>
        {tab === 'expenses' && canSeeExpenses ? (
          <PosExpenses user={user} onUpdate={onUpdate} settings={settings} />
        ) : (
          <PosCashCut user={user} branchId={branchId} />
        )}
      </Suspense>
    </div>
  );
};

export const UnifiedCustomersPage: React.FC<any> = ({ initialTab = 'consolidated', onNavigate, ...posProps }) => {
  const tshirtState = useAppState();
  const [tab, setTab] = useState<string>(initialTab || 'consolidated');
  useEffect(() => {
    setTab(initialTab || 'consolidated');
  }, [initialTab]);
  const [q, setQ] = useState('');
  const merged = useMemo(
    () => mergeUnifiedCustomers(posProps.customers || [], tshirtState.customers || [], tshirtState.orders || []),
    [posProps.customers, tshirtState.customers, tshirtState.orders]
  );
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return merged;
    return merged.filter((r) => r.name.toLowerCase().includes(s) || r.phone.toLowerCase().includes(s));
  }, [merged, q]);

  const navTShirt = (s: Section) => {
    const mapped = mapTShirtSectionToAppPage(s);
    onNavigate?.(mapped.page, mapped.params);
  };

  return (
    <div className="space-y-4">
      <TabBar
        label="Clientes consolidados"
        activeTab={tab}
        onChange={setTab}
        tabs={[
          { id: 'consolidated', label: `Consolidado (${merged.length})`, iconClass: 'fas fa-layer-group' },
          { id: 'tshirt', label: 'Clientes Camisas 3D', iconClass: 'fas fa-tshirt' },
          { id: 'pos', label: 'Clientes Gift POS', iconClass: 'fas fa-users' }
        ]}
      />
      {tab === 'consolidated' ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
          <input
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            placeholder="Buscar cliente unificado por nombre o teléfono…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b text-slate-500">
                  <th className="py-2 pr-3">Cliente</th>
                  <th className="py-2 pr-3">Teléfono</th>
                  <th className="py-2 pr-3">Origen</th>
                  <th className="py-2 pr-3 text-right">Pedidos Camisas</th>
                  <th className="py-2 text-right">Total Gastado</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, 120).map((row) => (
                  <tr key={row.key} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 font-bold text-slate-900">{row.name}</td>
                    <td className="py-2.5 pr-3 text-slate-600">{row.phone || '—'}</td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          row.source === 'both'
                            ? 'bg-emerald-100 text-emerald-800'
                            : row.source === 'tshirt'
                            ? 'bg-indigo-100 text-indigo-800'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {row.source === 'both' ? 'Camisas + POS' : row.source === 'tshirt' ? 'Camisas 3D' : 'Gift POS'}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold">{row.tshirtOrdersCount}</td>
                    <td className="py-2.5 text-right font-black text-slate-900">
                      L {row.totalSpent.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <Suspense fallback={<Loader />}>
          {tab === 'tshirt' ? (
            <div className="tshirt-studio-scope">
              <TShirtCustomers navigate={navTShirt} />
            </div>
          ) : (
            <PosCustomers {...posProps} />
          )}
        </Suspense>
      )}
    </div>
  );
};

export const UnifiedReportsPage: React.FC<any> = ({ initialTab = 'consolidated', onNavigate, ...posProps }) => {
  const tshirtState = useAppState();
  const resolveReportTab = (t?: string) => (t === 'tshirt' || t === 'pos' || t === 'sar' ? t : 'consolidated');
  const [tab, setTab] = useState<string>(() => resolveReportTab(initialTab));
  useEffect(() => {
    setTab(resolveReportTab(initialTab));
  }, [initialTab]);

  const summary = useMemo(() => {
    const tMetrics = computeTShirtPeriodMetrics(tshirtState);
    const activePosSales = (posProps.sales || []).filter((s: any) => s.status === 'active' && !isCgsSarMirrorSale(s));
    const sarMirrorsCount = (posProps.sales || []).filter((s: any) => s.status === 'active' && isCgsSarMirrorSale(s) && s.documentType === 'FACTURA').length;

    const posSold = round2(activePosSales.reduce((acc: number, s: any) => acc + Number(s.total || 0), 0));
    const posCollected = round2(
      activePosSales.reduce((acc: number, s: any) => {
        const bal = Math.max(0, Number(s.balance || 0));
        if (s.paymentMethod === 'Crédito' || bal > 0) {
          return acc + Math.max(0, Number(s.total || 0) - bal);
        }
        return acc + Number(s.total || 0);
      }, 0)
    );
    const posPending = round2(
      activePosSales.reduce((acc: number, s: any) => acc + Math.max(0, Number(s.balance || 0)), 0)
    );

    const activeShirts = (tshirtState.orders || []).filter(
      (o) => !o.deleted && o.status !== 'cancelado' && o.status !== 'borrador'
    );
    const tshirtSoldAll = round2(activeShirts.reduce((acc, o) => acc + Number(o.total || 0) / 100, 0));
    const tshirtCollectedAll = tMetrics.periodTotalCollected;
    const tshirtPendingAll = round2(activeShirts.reduce((acc, o) => acc + Math.max(0, Number(o.balance || 0)) / 100, 0));

    return {
      tMetrics,
      sarMirrorsCount,
      posSold,
      posCollected,
      posPending,
      tshirtSoldAll,
      tshirtCollectedAll,
      tshirtPendingAll,
      totalSold: round2(posSold + tshirtSoldAll),
      totalCollected: round2(posCollected + tshirtCollectedAll),
      totalPending: round2(posPending + tshirtPendingAll)
    };
  }, [tshirtState, posProps.sales]);

  return (
    <div className="space-y-4">
      <TabBar
        label="Reportes y libros SAR"
        activeTab={tab}
        onChange={setTab}
        tabs={[
          { id: 'consolidated', label: 'Consolidado', iconClass: 'fas fa-layer-group' },
          { id: 'tshirt', label: 'Camisas 3D', iconClass: 'fas fa-tshirt' },
          { id: 'pos', label: 'Gift POS', iconClass: 'fas fa-chart-bar' },
          { id: 'sar', label: 'Libros SAR / DFE', iconClass: 'fas fa-book' }
        ]}
      />
      {tab === 'consolidated' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl bg-slate-900 p-5 text-white shadow">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-300">Total Facturado Global</p>
              <p className="mt-1 text-2xl font-black">L {summary.totalSold.toLocaleString('en-US', { minimumFractionDigits: 2 })}</p>
              <p className="mt-1 text-[11px] text-slate-300">Camisas: L {summary.tshirtSoldAll.toFixed(2)} · POS: L {summary.posSold.toFixed(2)}</p>
            </div>
            <div className="rounded-2xl bg-emerald-600 p-5 text-white shadow">
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-100">Cobrado Real</p>
              <p className="mt-1 text-2xl font-black">L {summary.totalCollected.toLocaleString('en-US', { minimumFractionDigits: 2 })}</p>
              <p className="mt-1 text-[11px] text-emerald-100">Camisas: L {summary.tshirtCollectedAll.toFixed(2)} · POS: L {summary.posCollected.toFixed(2)}</p>
            </div>
            <div className="rounded-2xl bg-amber-500 p-5 text-white shadow">
              <p className="text-xs font-bold uppercase tracking-wider text-amber-100">Por Cobrar</p>
              <p className="mt-1 text-2xl font-black">L {summary.totalPending.toLocaleString('en-US', { minimumFractionDigits: 2 })}</p>
              <p className="mt-1 text-[11px] text-amber-100">Camisas: L {summary.tshirtPendingAll.toFixed(2)} · POS: L {summary.posPending.toFixed(2)}</p>
            </div>
            <div className="rounded-2xl bg-indigo-600 p-5 text-white shadow">
              <p className="text-xs font-bold uppercase tracking-wider text-indigo-100">Stock Camisas Blanco</p>
              <p className="mt-1 text-2xl font-black">{summary.tMetrics.totalBlankShirtUnits} uds</p>
              <p className="mt-1 text-[11px] text-indigo-100">En taller: {summary.tMetrics.activeProductionCount} · Diseños 3D: {summary.tMetrics.catalogDesignsCount}</p>
            </div>
          </div>
          {summary.sarMirrorsCount > 0 && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-900">
              ✅ {summary.sarMirrorsCount} factura(s) SAR emitida(s) desde Camisas 3D figuran en tu Libro SAR sin duplicar ingresos en este Consolidado.
            </div>
          )}
        </div>
      ) : (
        <Suspense fallback={<Loader />}>
          {tab === 'tshirt' ? (
            <div className="tshirt-studio-scope">
              <TShirtReports />
            </div>
          ) : tab === 'sar' ? (
            <PosSARBooks />
          ) : (
            <PosReports {...posProps} />
          )}
        </Suspense>
      )}
    </div>
  );
};

export const UnifiedSettingsPage: React.FC<any> = ({ initialTab = 'store', onUpdate }) => {
  const resolveTab = (t?: string) => {
    if (t === 'pos' || t === 'business') return 'business';
    if (t === 'printer') return 'printer';
    if (t === 'backup' || t === 'users') return 'backup';
    return 'store';
  };
  const [tab, setTab] = useState<string>(() => resolveTab(initialTab));
  useEffect(() => {
    setTab(resolveTab(initialTab));
  }, [initialTab]);
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-black tracking-tight text-slate-900">Ajustes</h1>
          <p className="text-xs text-slate-500">
            Solo lo esencial para tu tienda, facturación, impresora y respaldo
          </p>
        </div>
      </div>

      <TabBar
        label="Configuración simplificada"
        activeTab={tab}
        onChange={setTab}
        tabs={[
          { id: 'store', label: 'Tienda y Precios', iconClass: 'fas fa-tags' },
          { id: 'business', label: 'Negocio y SAR', iconClass: 'fas fa-store' },
          { id: 'printer', label: 'Impresora y Envíos', iconClass: 'fas fa-print' },
          { id: 'backup', label: 'Usuarios y Respaldo', iconClass: 'fas fa-shield-alt' }
        ]}
      />

      <Suspense fallback={<Loader />}>
        {tab === 'store' && (
          <div className="tshirt-studio-scope">
            <TShirtSettings section="store" />
          </div>
        )}
        {tab === 'business' && <PosSettings section="business" onUpdate={onUpdate} />}
        {tab === 'printer' && (
          <div className="tshirt-studio-scope">
            <TShirtSettings section="printer" />
          </div>
        )}
        {tab === 'backup' && (
          <div className="space-y-4">
            <PosSettings section="users" onUpdate={onUpdate} />
            <div className="tshirt-studio-scope">
              <TShirtSettings section="backup" />
            </div>
          </div>
        )}
      </Suspense>
    </div>
  );
};

export const UnifiedCatalog3DPage: React.FC<{ onNavigate?: (p: string, params?: any) => void }> = () => (
  <Suspense fallback={<Loader />}>
    <div className="tshirt-studio-scope">
      <TShirtCatalog3D />
    </div>
  </Suspense>
);

export const UnifiedWorkshopPage: React.FC<{ onNavigate?: (p: string, params?: any) => void }> = () => (
  <Suspense fallback={<Loader />}>
    <div className="tshirt-studio-scope">
      <TShirtWorkshop />
    </div>
  </Suspense>
);
