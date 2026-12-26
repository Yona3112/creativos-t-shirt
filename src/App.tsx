import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Layout } from './components/Layout';
import { Card, Button, ToastContainer, showToast } from './components/UIComponents';
import { FirebaseAuthService, type PosStaffUser } from './services/firebaseAuthService';
import { FirebasePosService } from './services/firebasePosService';
import { db } from './services/storageService';
import { subscribeToRealtime, unsubscribeFromRealtime, onRealtimeChange } from './services/realtimeService';
import { Toasts } from './tshirt/components/ui';
import { readSharedCatalogHash } from './tshirt/lib/sharedCatalogHash';
import { firebaseEngine, initStore } from './tshirt/lib/store';
import type { Branch, Category, CompanySettings, Consumable, CreditAccount, Customer, Expense, Product, Quote, Sale, User } from './types';

const CustomerCatalogView = lazy(() =>
  import('./tshirt/pages/Catalog3D').then((m) => ({ default: m.CustomerCatalogView }))
);
const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const CashCut = lazy(() => import('./pages/CashCut').then((m) => ({ default: m.CashCut })));
const Credits = lazy(() => import('./pages/Credits').then((m) => ({ default: m.Credits })));
const Expenses = lazy(() => import('./pages/Expenses').then((m) => ({ default: m.Expenses })));
const SalesHistory = lazy(() => import('./pages/SalesHistory').then((m) => ({ default: m.SalesHistory })));
const SARBooks = lazy(() => import('./pages/SARBooks').then((m) => ({ default: m.SARBooks })));
const Promotions = lazy(() => import('./pages/Promotions').then((m) => ({ default: m.Promotions })));
const Users = lazy(() => import('./pages/Users').then((m) => ({ default: m.Users })));
const Branches = lazy(() => import('./pages/Branches').then((m) => ({ default: m.Branches })));
const ProductionCalendar = lazy(() =>
  import('./pages/ProductionCalendar').then((m) => ({ default: m.ProductionCalendar }))
);
const UnifiedSellPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedSellPage })));
const UnifiedInventoryPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedInventoryPage })));
const UnifiedOrdersPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedOrdersPage })));
const UnifiedCustomersPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedCustomersPage })));
const UnifiedReportsPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedReportsPage })));
const UnifiedSettingsPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedSettingsPage })));
const UnifiedCatalog3DPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedCatalog3DPage })));
const UnifiedWorkshopPage = lazy(() => import('./pages/UnifiedModules').then((m) => ({ default: m.UnifiedWorkshopPage })));

function isPublicStorefrontHash(): boolean {
  if (typeof window === 'undefined') return false;
  const h = (window.location.hash || '').toLowerCase();
  return h.startsWith('#tienda') || h.startsWith('#catalogo') || h.startsWith('#catalog');
}

export default function App() {
  const [sharedCatalog, setSharedCatalog] = useState(readSharedCatalogHash);
  const publicStore = Boolean(sharedCatalog);
  const [user, setUser] = useState<PosStaffUser | null>(() => FirebaseAuthService.getCachedSession());
  const [authReady, setAuthReady] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');

  const [activePage, setActivePage] = useState<string>('dashboard');
  const [pageParams, setPageParams] = useState<any>({});
  const [isSyncing, setIsSyncing] = useState(false);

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

  useEffect(() => {
    const onHash = () => setSharedCatalog(readSharedCatalogHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const unsub = FirebaseAuthService.subscribeAuth((u) => {
      setUser(u);
      setAuthReady(true);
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

  const [navHistory, setNavHistory] = useState<Array<{ page: string; params: any }>>([]);
  const pageParamsRef = React.useRef<any>(pageParams);
  pageParamsRef.current = pageParams;

  const handleNavigate = useCallback((page: string, params?: any) => {
    const nextParams = params || {};
    setActivePage((prevPage) => {
      if (prevPage !== page) {
        setNavHistory((hist) => [...hist.slice(-19), { page: prevPage, params: pageParamsRef.current }]);
        try {
          window.history.pushState({ cgsNav: true, page }, '');
        } catch {
          /* ignore */
        }
      }
      return page;
    });
    setPageParams(nextParams);
  }, []);

  const handleGoBack = useCallback(() => {
    setNavHistory((hist) => {
      if (hist.length === 0) {
        setActivePage((cur) => (cur !== 'dashboard' ? 'dashboard' : cur));
        setPageParams({});
        return hist;
      }
      const prev = hist[hist.length - 1];
      setActivePage(prev.page);
      setPageParams(prev.params || {});
      return hist.slice(0, -1);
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
    setUser(null);
    setNavHistory([]);
    setActivePage('dashboard');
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
            © 2026 Creativos Gift Shop • Sistema Unificado v2.2
          </p>
        </Card>
        <ToastContainer />
      </div>
    );
  }

  const currentBranch = branches.find((b) => b.id === currentBranchId) || branches[0] || null;
  const safeSettings = settings || ({} as CompanySettings);

  return (
    <>
      <Layout
        user={user}
        currentBranch={currentBranch}
        branches={branches}
        settings={settings}
        onLogout={handleLogout}
        onChangeBranch={setCurrentBranchId}
        activePage={activePage}
        onNavigate={(p) => handleNavigate(p)}
        canGoBack={navHistory.length > 0 || activePage !== 'dashboard'}
        onGoBack={handleGoBack}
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
          {activePage === 'dashboard' && (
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
          {activePage === 'pos' && (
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
          {activePage === 'products' && (
            <UnifiedInventoryPage
              initialTab={pageParams.tab || 'tshirt'}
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
          {activePage === 'orders' && (
            <UnifiedOrdersPage
              initialTab={pageParams.tab || 'tshirt'}
              sales={sales}
              customers={customers}
              categories={categories}
              settings={safeSettings}
              onUpdate={() => void loadLocalPosData()}
              onNavigate={handleNavigate}
            />
          )}
          {activePage === 'catalog3d' && <UnifiedCatalog3DPage onNavigate={handleNavigate} />}
          {activePage === 'workshop' && <UnifiedWorkshopPage onNavigate={handleNavigate} />}
          {activePage === 'calendar' && <ProductionCalendar sales={sales} onNavigate={handleNavigate} />}
          {activePage === 'customers' && (
            <UnifiedCustomersPage
              initialTab={pageParams.tab || 'consolidated'}
              customers={customers}
              onUpdate={() => void loadLocalPosData()}
              user={user}
              settings={safeSettings}
              onNavigate={handleNavigate}
            />
          )}
          {activePage === 'cashCut' && <CashCut />}
          {activePage === 'expenses' && <Expenses user={user} onUpdate={() => void loadLocalPosData()} settings={safeSettings} />}
          {activePage === 'credits' && <Credits settings={safeSettings} />}
          {activePage === 'salesHistory' && (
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
          {activePage === 'reports' && (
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
          {activePage === 'sarBooks' && <SARBooks />}
          {activePage === 'promotions' && <Promotions />}
          {activePage === 'users' && <Users />}
          {activePage === 'branches' && <Branches />}
          {activePage === 'settings' && (
            <UnifiedSettingsPage initialTab={pageParams.tab || 'tshirt'} onUpdate={() => void loadLocalPosData()} />
          )}
        </Suspense>
      </Layout>
      <ToastContainer />
      <Toasts />
    </>
  );
}
