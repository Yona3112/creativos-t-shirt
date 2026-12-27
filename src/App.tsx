import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { Layout } from './components/Layout';
import { Card, Button, ToastContainer, showToast } from './components/UIComponents';
import { FirebaseAuthService, type PosStaffUser } from './services/firebaseAuthService';
import { FirebasePosService } from './services/firebasePosService';
import { db } from './services/storageService';
import { subscribeToRealtime, unsubscribeFromRealtime, onRealtimeChange } from './services/realtimeService';
import { NotificationService } from './services/NotificationService';
import { Toasts } from './tshirt/components/ui';
import { readSharedCatalogHash, readWebOrderImportHash } from './tshirt/lib/sharedCatalogHash';
import { firebaseEngine, initStore, useAppState } from './tshirt/lib/store';
import { canAccessPage, getDefaultPageForRole, isAdminRole } from './lib/permissions';
import type { Branch, Category, CompanySettings, Consumable, CreditAccount, Customer, Expense, Product, Quote, Sale, User } from './types';

const CustomerCatalogView = lazy(() =>
  import('./tshirt/pages/Catalog3D').then((m) => ({ default: m.CustomerCatalogView }))
);
const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const Credits = lazy(() => import('./pages/Credits').then((m) => ({ default: m.Credits })));
const SalesHistory = lazy(() => import('./pages/SalesHistory').then((m) => ({ default: m.SalesHistory })));
const UnifiedSellPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedSellPage })));
const UnifiedInventoryPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedInventoryPage })));
const UnifiedOrdersPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedOrdersPage })));
const UnifiedCashPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedCashPage })));
const UnifiedCustomersPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedCustomersPage })));
const UnifiedReportsPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedReportsPage })));
const UnifiedSettingsPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedSettingsPage })));
const UnifiedCatalog3DPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedCatalog3DPage })));
const UnifiedWorkshopPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedWorkshopPage })));

const SENSITIVE_LS_KEYS = ['cgs_mcp_token', 'cgs_mcp_config_v1', 'cgs_boxful_v1'];

export default function App() {
  const [sharedCatalog, setSharedCatalog] = useState(readSharedCatalogHash);
  const publicStore = Boolean(sharedCatalog);
  const [user, setUser] = useState<PosStaffUser | null>(() => FirebaseAuthService.getCachedSession());
  const [authReady, setAuthReady] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');

  const [activePage, setActivePage] = useState<string>(() => {
    if (readWebOrderImportHash()) return 'pos';
    return getDefaultPageForRole(FirebaseAuthService.getCachedSession()?.role);
  });
  const [pageParams, setPageParams] = useState<any>(() => (readWebOrderImportHash() ? { tab: 'tshirt' } : {}));
  const [isSyncing, setIsSyncing] = useState(false);
  const [layoutAlerts, setLayoutAlerts] = useState<Array<{ type: string; message: string; link?: string }>>([]);

  const [settings, setSettings] = useState<CompanySettings | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [credits, setCredits] = useState<CreditAccount[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [consumables, setConsumables] = useState<Consumable[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [currentBranchId, setCurrentBranchId] = useState<string>('main');
  const [loadedQuote, setLoadedQuote] = useState<Quote | null>(null);

  const tshirtState = useAppState();
  const userRef = React.useRef<PosStaffUser | null>(user);
  userRef.current = user;

  useEffect(() => {
    const onHash = () => {
      setSharedCatalog(readSharedCatalogHash());
      if (readWebOrderImportHash()) {
        setActivePage('pos');
        setPageParams({ tab: 'tshirt' });
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const unsub = FirebaseAuthService.subscribeAuth((u) => {
      setUser(u);
      setAuthReady(true);
      if (u) {
        setActivePage((cur) => (canAccessPage(u.role, cur) ? cur : getDefaultPageForRole(u.role)));
      }
    });
    return unsub;
  }, []);

  const loadLocalPosData = useCallback(async () => {
    const [st, pr, ca, cu, sa, cr, ex, co, br, us] = await Promise.all([
      db.getSettings(),
      db.getProducts(),
      db.getCategories(),
      db.getCustomers(),
      db.getSales(),
      db.getCredits(),
      db.getExpenses(),
      db.getConsumables(),
      db.getBranches(),
      db.getUsers()
    ]);
    setSettings(st);
    setProducts(pr);
    setCategories(ca);
    setCustomers(cu);
    setSales(sa);
    setCredits(cr);
    setExpenses(ex);
    setConsumables(co);
    setBranches(br);
    setUsers(us);
  }, []);

  useEffect(() => {
    if (!authReady || !user || publicStore) return;
    void initStore();
    void loadLocalPosData();
    setIsSyncing(true);
    FirebasePosService.syncAll(true)
      .then(() => loadLocalPosData())
      .finally(() => setIsSyncing(false));

    void subscribeToRealtime();
    const unsubs = ['sales', 'products', 'customers', 'credits', 'expenses', 'cash_cuts'].map((tbl) =>
      onRealtimeChange(tbl, () => void loadLocalPosData())
    );
    return () => {
      unsubs.forEach((fn) => fn());
      void unsubscribeFromRealtime();
    };
  }, [authReady, user, publicStore, loadLocalPosData]);

  // Refrescar alertas para la campana del menú (POS + Camisas 3D, filtradas por rol)
  useEffect(() => {
    if (!authReady || !user || publicStore) return;
    let alive = true;
    const refreshAlerts = async () => {
      try {
        const list = await NotificationService.getAllNotifications();
        if (!alive) return;
        const mapped = list
          .filter((n) => !n.action?.page || canAccessPage(user.role, n.action.page))
          .map((n) => ({
            type: n.category === 'stock' ? 'stock' : n.category === 'credit' ? 'credit' : 'order',
            message: `${n.title}: ${n.message}`,
            link: n.action?.page
          }));

        // Sumar alertas vivas de Camisas 3D (colores por agotarse y pedidos en taller)
        const { computeStock, lowColorStockList } = await import('./tshirt/lib/inventory');
        const lowShirtColors = lowColorStockList(tshirtState, computeStock(tshirtState));
        if (lowShirtColors.length > 0 && canAccessPage(user.role, 'products')) {
          const sample = lowShirtColors
            .slice(0, 3)
            .map((c) => `${c.color.name} (${c.totalStock})`)
            .join(', ');
          mapped.unshift({
            type: 'stock',
            message: `Camisas 3D stock bajo: ${lowShirtColors.length} color(es) por agotarse (${sample})`,
            link: 'products'
          });
        }
        const workshopActive = (tshirtState.orders || []).filter(
          (o) => !o.deleted && o.status === 'en_produccion'
        ).length;
        if (workshopActive > 0 && canAccessPage(user.role, 'workshop')) {
          mapped.push({
            type: 'order',
            message: `Cola de Taller: ${workshopActive} pedido(s) de Camisas 3D pendientes de estampar`,
            link: 'workshop'
          });
        }

        setLayoutAlerts(mapped.slice(0, 14));
      } catch {
        /* ignore */
      }
    };
    void refreshAlerts();
    const timer = window.setInterval(() => void refreshAlerts(), 60_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [authReady, user, publicStore, products.length, credits.length, sales.length, tshirtState.orders.length, tshirtState.movements.length]);

  const badges = useMemo<Record<string, number>>(() => {
    const tshirtOrders = (tshirtState.orders || []).filter((o) => !o.deleted && o.status !== 'cancelado');
    const workshopCount = tshirtOrders.filter((o) => o.status === 'en_produccion').length;
    const pendingShirts = tshirtOrders.filter((o) => o.status !== 'borrador' && (o.balance || 0) > 0).length;
    const pendingPos = sales.filter((s) => s.status === 'active' && s.isOrder && s.fulfillmentStatus !== 'delivered').length;
    const lowPosStock = products.filter((p) => p.active !== false && p.stock <= (p.minStock || 0)).length;
    return {
      workshop: workshopCount,
      orders: pendingShirts + pendingPos,
      products: lowPosStock
    };
  }, [tshirtState.orders, sales, products]);

  const [navHistory, setNavHistory] = useState<Array<{ page: string; params: any }>>([]);
  const pageParamsRef = React.useRef<any>(pageParams);
  pageParamsRef.current = pageParams;

  const handleNavigate = useCallback((page: string, params?: any) => {
    const role = userRef.current?.role;
    if (!canAccessPage(role, page)) {
      showToast('No tienes permiso para abrir este módulo', 'error');
      const fallback = getDefaultPageForRole(role);
      setActivePage(fallback);
      setPageParams({});
      return;
    }
    let resolvedPage = page;
    let nextParams = params || {};
    if (page === 'calendar') {
      resolvedPage = 'orders';
      nextParams = { ...nextParams, tab: 'calendar' };
    } else if (page === 'expenses') {
      resolvedPage = 'cashCut';
      nextParams = { ...nextParams, tab: 'expenses' };
    } else if (page === 'sarBooks') {
      resolvedPage = 'reports';
      nextParams = { ...nextParams, tab: 'sar' };
    }
    setActivePage((prevPage) => {
      if (prevPage !== resolvedPage) {
        setNavHistory((hist) => [...hist.slice(-19), { page: prevPage, params: pageParamsRef.current }]);
        try {
          window.history.pushState({ cgsNav: true, page: resolvedPage }, '');
        } catch {
          /* ignore */
        }
      }
      return resolvedPage;
    });
    setPageParams(nextParams);
  }, []);

  const handleGoBack = useCallback(() => {
    const role = userRef.current?.role;
    const home = getDefaultPageForRole(role);
    setNavHistory((hist) => {
      let nextHist = hist;
      while (nextHist.length > 0) {
        const prev = nextHist[nextHist.length - 1];
        nextHist = nextHist.slice(0, -1);
        if (canAccessPage(role, prev.page)) {
          setActivePage(prev.page);
          setPageParams(prev.params || {});
          return nextHist;
        }
      }
      setActivePage((cur) => (cur !== home ? home : cur));
      setPageParams({});
      return [];
    });
  }, []);

  useEffect(() => {
    if (!user || publicStore) return;
    const onPopState = () => {
      handleGoBack();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [user, publicStore, handleGoBack]);

  const handleLogin = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setLoginBusy(true);
    setLoginError('');
    try {
      const profile = await FirebaseAuthService.login(email, password);
      setUser(profile);
      setPassword('');
      const targetPage = readWebOrderImportHash() ? 'pos' : getDefaultPageForRole(profile.role);
      setActivePage(targetPage);
      setPageParams(readWebOrderImportHash() ? { tab: 'tshirt' } : {});
      setNavHistory([]);
      showToast(`Bienvenido, ${profile.name}`, 'success');
    } catch (err: any) {
      setLoginError(err?.message || 'Credenciales inválidas.');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = async () => {
    await firebaseEngine.stop();
    await FirebaseAuthService.logout();
    try {
      for (const k of SENSITIVE_LS_KEYS) localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
    setUser(null);
    setNavHistory([]);
    setLayoutAlerts([]);
    setActivePage('pos');
    setPageParams({});
  };

  if (sharedCatalog) {
    return (
      <div className="tshirt-studio-scope min-h-screen bg-[#F5F5F7]">
        <Suspense fallback={<div className="p-8 text-center text-sm font-bold text-slate-600">Cargando Catálogo 3D…</div>}>
          <CustomerCatalogView payload={sharedCatalog} />
        </Suspense>
        <Toasts />
      </div>
    );
  }

  if (!authReady && !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm font-bold text-slate-500">
        Iniciando Creativos Gift POS &amp; T-Shirt…
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-100 via-white to-indigo-50 p-4">
        <Card className="w-full max-w-md border-none bg-white/90 shadow-2xl backdrop-blur-xl">
          <div className="mb-8 text-center">
            <div className="mx-auto mb-5 flex h-24 w-24 items-center justify-center rounded-3xl border border-slate-100 bg-white p-3 shadow-xl">
              <img src="/creativos-logo.webp" alt="Creativos Gift Shop" className="h-full w-full object-contain" />
            </div>
            <h1 className="text-2xl font-black tracking-tight text-slate-900">Creativos Gift Shop</h1>
            <p className="mt-1 text-xs font-semibold text-slate-500">
              Punto de Venta · Camisas 3D &amp; Regalos POS
            </p>
          </div>
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-bold uppercase text-slate-600">Usuario</label>
              <input
                type="email"
                required
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
                placeholder="admin@creativosgift.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold uppercase text-slate-600">Contraseña</label>
              <input
                type="password"
                required
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {loginError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
                {loginError}
              </div>
            )}
            <Button type="submit" disabled={loginBusy} className="w-full py-3 font-black tracking-wide">
              {loginBusy ? 'VALIDANDO…' : 'ENTRAR AL PANEL'}
            </Button>
          </form>
          <p className="mt-6 text-center text-[11px] font-medium text-slate-400">
            © 2026 Creativos Gift Shop • Sistema Unificado v2.7
          </p>
        </Card>
        <ToastContainer />
      </div>
    );
  }

  const currentBranch = branches.find((b) => b.id === currentBranchId) || branches[0] || null;
  const safeSettings = settings || ({} as CompanySettings);
  const roleHome = getDefaultPageForRole(user.role);
  const effectivePage = canAccessPage(user.role, activePage) ? activePage : roleHome;
  const isAdmin = isAdminRole(user.role);

  return (
    <>
      <Layout
        user={user}
        currentBranch={currentBranch}
        branches={branches}
        settings={settings}
        onLogout={handleLogout}
        onChangeBranch={setCurrentBranchId}
        activePage={effectivePage}
        onNavigate={(p) => handleNavigate(p, p === 'settings' ? { tab: 'store' } : undefined)}
        canGoBack={navHistory.length > 0 || effectivePage !== roleHome}
        onGoBack={handleGoBack}
        badges={badges}
        alerts={layoutAlerts}
        onManualUpload={async () => {
          setIsSyncing(true);
          const res = await FirebasePosService.syncAll(false);
          setIsSyncing(false);
          showToast(res.success ? 'Sincronizado con Firebase' : res.message || 'Error al sincronizar', res.success ? 'success' : 'error');
        }}
        onManualDownload={async () => {
          setIsSyncing(true);
          await FirebasePosService.pullAll();
          await loadLocalPosData();
          setIsSyncing(false);
          showToast('Datos actualizados desde la nube', 'success');
        }}
        isSyncing={isSyncing}
      >
        <Suspense fallback={<div className="py-16 text-center text-sm font-bold text-slate-500">Cargando…</div>}>
          {effectivePage === 'dashboard' && isAdmin && (
            <Dashboard
              products={products}
              sales={sales}
              credits={credits}
              customers={customers}
              consumables={consumables}
              expenses={expenses}
              onNavigate={handleNavigate}
            />
          )}
          {effectivePage === 'pos' && (
            <UnifiedSellPage
              initialTab={pageParams.tab || 'tshirt'}
              products={products}
              customers={customers}
              categories={categories}
              user={user}
              branchId={currentBranchId}
              onSaleComplete={() => void loadLocalPosData()}
              loadedQuote={loadedQuote}
              onQuoteProcessed={() => setLoadedQuote(null)}
              onRefreshData={() => void loadLocalPosData()}
              settings={safeSettings}
              onNavigate={handleNavigate}
            />
          )}
          {effectivePage === 'products' && (
            <UnifiedInventoryPage
              initialTab={pageParams.tab || 'tshirt'}
              initialFilter={pageParams.filter}
              products={products}
              sales={sales}
              categories={categories}
              users={users}
              onUpdate={() => void loadLocalPosData()}
              settings={safeSettings}
              user={user}
              onNavigate={handleNavigate}
            />
          )}
          {effectivePage === 'orders' && (
            <UnifiedOrdersPage
              initialTab={pageParams.tab || 'tshirt'}
              sales={sales}
              customers={customers}
              categories={categories}
              settings={safeSettings}
              user={user}
              onUpdate={() => void loadLocalPosData()}
              onNavigate={handleNavigate}
            />
          )}
          {effectivePage === 'catalog3d' && <UnifiedCatalog3DPage onNavigate={handleNavigate} />}
          {effectivePage === 'workshop' && <UnifiedWorkshopPage onNavigate={handleNavigate} />}
          {effectivePage === 'customers' && (
            <UnifiedCustomersPage
              initialTab={pageParams.tab || 'consolidated'}
              customers={customers}
              onUpdate={() => void loadLocalPosData()}
              user={user}
              settings={safeSettings}
              onNavigate={handleNavigate}
            />
          )}
          {effectivePage === 'cashCut' && (
            <UnifiedCashPage
              initialTab={pageParams.tab || 'cashCut'}
              user={user}
              branchId={currentBranchId}
              settings={safeSettings}
              onUpdate={() => void loadLocalPosData()}
            />
          )}
          {effectivePage === 'credits' && <Credits settings={safeSettings} />}
          {effectivePage === 'salesHistory' && (
            <SalesHistory
              sales={sales}
              customers={customers}
              users={users}
              onUpdate={() => void loadLocalPosData()}
              user={user}
              branchId={currentBranchId}
              onLoadQuote={(q: Quote) => {
                setLoadedQuote(q);
                handleNavigate('pos', { tab: 'pos' });
              }}
              settings={safeSettings}
            />
          )}
          {effectivePage === 'reports' && isAdmin && (
            <UnifiedReportsPage
              initialTab={pageParams.tab || 'consolidated'}
              sales={sales}
              products={products}
              customers={customers}
              categories={categories}
              onRefresh={() => void loadLocalPosData()}
              onNavigate={handleNavigate}
            />
          )}
          {effectivePage === 'settings' && isAdmin && (
            <UnifiedSettingsPage initialTab={pageParams.tab || 'store'} onUpdate={() => void loadLocalPosData()} />
          )}
        </Suspense>
      </Layout>
      <ToastContainer />
      <Toasts />
    </>
  );
}
