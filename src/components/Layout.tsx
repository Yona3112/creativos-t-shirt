import React, { useRef, useState } from 'react';
import { User, Branch, CompanySettings } from '../types';
import { Modal } from './UIComponents';
import { canAccessPage, getVisibleMenuGroups, MENU_GROUPS, MENU_ITEMS } from '../lib/permissions';
export { MENU_GROUPS, MENU_ITEMS };

interface LayoutProps {
  children: React.ReactNode;
  user: User | null;
  currentBranch: Branch | null;
  branches: Branch[];
  settings: CompanySettings | null;
  onLogout: () => void;
  onChangeBranch: (id: string) => void;
  activePage: string;
  onNavigate: (page: string) => void;
  canGoBack?: boolean;
  onGoBack?: () => void;
  onManualUpload: () => void;
  onManualDownload: () => void;
  badges?: Record<string, number>;
  isSyncing?: boolean;
  alerts?: { type: string; message: string; link?: string }[];
}

const MOBILE_BOTTOM_TABS: Array<{ id: string; label: string; icon: string }> = [
  { id: 'pos', label: 'Vender', icon: 'cash-register' },
  { id: 'orders', label: 'Pedidos', icon: 'clipboard-list' },
  { id: 'workshop', label: 'Taller', icon: 'tools' },
  { id: 'catalog3d', label: 'Catálogo', icon: 'cube' }
];

// Notification Bell for Low Stock, Overdue Credits, Pending Orders
const NotificationBell: React.FC<{
  alerts: { type: string; message: string; link?: string }[];
  onNavigate: (page: string) => void;
}> = ({ alerts, onNavigate }) => {
  const [showDropdown, setShowDropdown] = useState(false);
  if (alerts.length === 0) return null;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setShowDropdown(!showDropdown)}
        className="w-10 h-10 flex items-center justify-center bg-red-100 rounded-xl relative transition-all hover:scale-105"
        title="Notificaciones"
      >
        <i className="fas fa-bell text-red-600 text-lg"></i>
        <span className="absolute -top-1 -right-1 w-5 h-5 bg-red-600 rounded-full text-white text-[10px] flex items-center justify-center font-bold animate-bounce">
          {alerts.length}
        </span>
      </button>
      {showDropdown && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setShowDropdown(false)}></div>
          <div className="absolute right-0 top-12 w-72 bg-white rounded-xl shadow-xl border border-gray-100 z-50 p-3 animate-scale-in origin-top-right max-h-80 overflow-y-auto">
            <p className="font-black text-gray-800 text-sm mb-2">
              <i className="fas fa-exclamation-triangle text-yellow-500 mr-2"></i>Alertas del Sistema
            </p>
            <div className="space-y-2">
              {alerts.map((a, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    if (a.link) {
                      onNavigate(a.link);
                      setShowDropdown(false);
                    }
                  }}
                  className={`w-full text-left p-2 rounded-lg text-xs ${
                    a.type === 'stock' ? 'bg-orange-50' : a.type === 'credit' ? 'bg-red-50' : 'bg-yellow-50'
                  } hover:opacity-80 transition-opacity`}
                >
                  <i
                    className={`fas ${
                      a.type === 'stock'
                        ? 'fa-boxes text-orange-500'
                        : a.type === 'credit'
                        ? 'fa-hand-holding-usd text-red-500'
                        : 'fa-clipboard-list text-yellow-600'
                    } mr-2`}
                  ></i>
                  {a.message}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

function isInsideInteractiveSwipeExclusion(target: EventTarget | null): boolean {
  let el = target as HTMLElement | null;
  while (el && el !== document.body) {
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'CANVAS' || tag === 'SVG' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true;
    }
    if (el.dataset?.noSwipe === 'true') return true;
    const style = window.getComputedStyle(el);
    if (
      (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
      el.scrollWidth > el.clientWidth + 8
    ) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

export const Layout: React.FC<LayoutProps> = ({
  children,
  user,
  settings,
  onLogout,
  activePage,
  onNavigate,
  canGoBack = false,
  onGoBack,
  badges = {},
  alerts = []
}) => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showLogoModal, setShowLogoModal] = useState(false);

  // Gestos táctiles estilo iPhone (regresar al menú anterior y abrir/cerrar menú)
  const swipeRef = useRef<{
    startX: number;
    startY: number;
    mode: 'left-edge' | 'right-edge' | 'close-sidebar' | null;
    triggered: boolean;
  }>({ startX: 0, startY: 0, mode: null, triggered: false });
  const [swipeHint, setSwipeHint] = useState<{
    side: 'left' | 'right';
    progress: number;
    label: string;
  } | null>(null);

  const visibleGroups = getVisibleMenuGroups(user?.role);

  const visibleBottomTabs = MOBILE_BOTTOM_TABS.filter((t) => canAccessPage(user?.role, t.id));

  const activeTitle =
    MENU_ITEMS.find((i) => i.id === activePage)?.label || settings?.name || 'Creativos Gift';

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    const vw = window.innerWidth || 390;

    if (sidebarOpen) {
      swipeRef.current = { startX: t.clientX, startY: t.clientY, mode: 'close-sidebar', triggered: false };
      return;
    }

    if (isInsideInteractiveSwipeExclusion(e.target)) {
      swipeRef.current.mode = null;
      return;
    }

    // Borde izquierdo (deslizar hacia la derecha como iPhone nativo -> regresar o abrir menú)
    if (t.clientX <= 44) {
      swipeRef.current = { startX: t.clientX, startY: t.clientY, mode: 'left-edge', triggered: false };
      return;
    }

    // Borde derecho (deslizar hacia la izquierda -> regresar al menú anterior)
    if (canGoBack && onGoBack && t.clientX >= vw - 44) {
      swipeRef.current = { startX: t.clientX, startY: t.clientY, mode: 'right-edge', triggered: false };
      return;
    }

    swipeRef.current.mode = null;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const st = swipeRef.current;
    if (!st.mode || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - st.startX;
    const dy = t.clientY - st.startY;

    // Si es desplazamiento vertical, cancelar gesto horizontal
    if (Math.abs(dy) > Math.abs(dx) * 0.9 && Math.abs(dy) > 18) {
      st.mode = null;
      setSwipeHint(null);
      return;
    }

    if (st.mode === 'left-edge' && dx > 16) {
      const progress = Math.min(1, dx / 72);
      setSwipeHint({
        side: 'left',
        progress,
        label: canGoBack && onGoBack ? 'Volver' : 'Menú'
      });
      if (dx >= 68 && !st.triggered) {
        st.triggered = true;
      }
    } else if (st.mode === 'right-edge' && dx < -16) {
      const progress = Math.min(1, Math.abs(dx) / 72);
      setSwipeHint({
        side: 'right',
        progress,
        label: 'Volver'
      });
      if (dx <= -68 && !st.triggered) {
        st.triggered = true;
      }
    } else if (st.mode === 'close-sidebar' && dx < -60) {
      st.triggered = true;
    }
  };

  const handleTouchCancel = () => {
    swipeRef.current.mode = null;
    swipeRef.current.triggered = false;
    setSwipeHint(null);
  };

  const handleTouchEnd = () => {
    const st = swipeRef.current;
    if (st.triggered) {
      if (st.mode === 'close-sidebar') {
        setSidebarOpen(false);
      } else if (st.mode === 'left-edge') {
        if (canGoBack && onGoBack) {
          onGoBack();
        } else {
          setSidebarOpen(true);
        }
      } else if (st.mode === 'right-edge' && canGoBack && onGoBack) {
        onGoBack();
      }
    }
    handleTouchCancel();
  };

  return (
    <div
      className="h-[100dvh] flex bg-[#F5F7FB] font-sans overflow-hidden"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
    >
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-slate-950/45 backdrop-blur-sm z-40 lg:hidden transition-opacity"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Indicador flotante estilo iPhone al deslizar para volver */}
      {swipeHint && (
        <div
          className={`fixed top-1/2 -translate-y-1/2 z-50 pointer-events-none flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-extrabold shadow-xl transition-transform ${
            swipeHint.side === 'left' ? 'left-3' : 'right-3'
          } ${
            swipeHint.progress >= 0.95
              ? 'bg-slate-900 text-white scale-105'
              : 'bg-white/95 text-slate-800 ring-1 ring-slate-900/10'
          }`}
          style={{
            opacity: Math.max(0.35, swipeHint.progress)
          }}
        >
          <i className={`fas ${swipeHint.label === 'Menú' ? 'fa-bars' : 'fa-chevron-left'} text-[11px]`} />
          <span>{swipeHint.label}</span>
        </div>
      )}

      <aside
        className={`fixed lg:static inset-y-0 left-0 z-50 w-[284px] lg:w-64 bg-white/95 backdrop-blur-xl border-r border-slate-200/70 rounded-r-3xl lg:rounded-none shadow-2xl lg:shadow-none transition-transform duration-300 ease-out transform ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        } lg:translate-x-0 flex flex-col shrink-0 font-sans`}
        style={{
          paddingTop: 'env(safe-area-inset-top)',
          paddingBottom: 'env(safe-area-inset-bottom)'
        }}
      >
        <div className="h-[76px] flex flex-col items-center justify-center px-5 border-b border-slate-100 shrink-0 relative">
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Cerrar menú"
            className="lg:hidden absolute right-3.5 top-3.5 w-8 h-8 rounded-full bg-slate-100/90 text-slate-500 flex items-center justify-center hover:bg-slate-200 hover:text-slate-900 transition"
          >
            <i className="fas fa-times text-xs" />
          </button>
          <div className="flex items-center gap-3 w-full pr-7 lg:pr-0">
            <button
              type="button"
              onClick={() => setShowLogoModal(true)}
              className="w-11 h-11 rounded-2xl bg-slate-50 flex items-center justify-center ring-1 ring-slate-900/[0.06] shadow-sm shrink-0 p-1.5 hover:scale-105 transition-all cursor-zoom-in group relative"
            >
              {settings?.logo ? (
                <img src={settings.logo} className="w-full h-full object-contain transition-all" alt="Logo" />
              ) : (
                <i className="fas fa-store text-lg text-slate-900"></i>
              )}
              <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-slate-900/20 rounded-2xl">
                <i className="fas fa-search-plus text-white drop-shadow-md text-xs"></i>
              </div>
            </button>
            <div className="flex flex-col overflow-hidden">
              <span className="text-[13.5px] font-black text-slate-900 leading-tight tracking-tight break-words line-clamp-2">
                {settings?.name || 'Creativos Gift'}
              </span>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                <span className="text-[10px] font-bold text-slate-400 tracking-wide">
                  Sistema Unificado
                </span>
              </div>
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3.5 space-y-4 custom-scrollbar" aria-label="Menú principal">
          {visibleGroups.map((group) => (
            <div key={group.id} className="space-y-0.5">
              <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400">
                {group.label}
              </p>
              {group.items.map((item) => {
                const isActive = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onNavigate(item.id);
                      setSidebarOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-2xl text-[13px] font-bold tracking-tight transition-all relative group ${
                      isActive
                        ? 'bg-slate-900 text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 transition-all ${
                        isActive
                          ? 'bg-white/15 text-white'
                          : 'bg-slate-100/90 text-slate-500 group-hover:bg-white group-hover:text-slate-900'
                      }`}
                    >
                      <i className={`fas fa-${item.icon} text-[13px]`}></i>
                    </div>
                    <span className="flex-1 text-left truncate whitespace-nowrap">{item.label}</span>
                    {badges[item.id] > 0 && (
                      <span
                        className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full min-w-[20px] text-center ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-rose-500 text-white shadow-sm'
                        }`}
                      >
                        {badges[item.id]}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-slate-100 space-y-2">
          {user && (
            <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-2xl bg-slate-50/90 ring-1 ring-slate-900/[0.04]">
              <div className="w-8 h-8 rounded-full bg-slate-900 text-white font-bold text-xs flex items-center justify-center shrink-0">
                {user.name?.charAt(0) || '?'}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-extrabold text-slate-900 truncate">{user.name}</p>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{user.role}</p>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-2xl text-xs font-bold text-rose-600 hover:bg-rose-50 transition"
          >
            <i className="fas fa-sign-out-alt"></i> Cerrar sesión
          </button>
        </div>
      </aside>

      <main className="flex-1 flex flex-col min-w-0 h-full relative">
        {/* Cabecera Desktop Glass */}
        <header className="hidden lg:flex h-16 bg-white/80 backdrop-blur-xl border-b border-slate-200/70 items-center justify-between px-8 shrink-0 z-20">
          <div className="font-semibold text-slate-400 text-sm flex items-center gap-2">
            {canGoBack && onGoBack && (
              <button
                type="button"
                onClick={onGoBack}
                className="mr-1 inline-flex items-center gap-1.5 rounded-full bg-slate-100/90 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200/80 transition"
              >
                <i className="fas fa-chevron-left text-[10px]" />
                <span>Atrás</span>
              </button>
            )}
            <span className="text-slate-400">Panel</span>
            <i className="fas fa-chevron-right text-[9px] text-slate-300"></i>
            <span className="font-extrabold text-slate-900 tracking-tight">{activeTitle}</span>
          </div>

          <div className="flex items-center gap-3.5">
            <NotificationBell alerts={alerts} onNavigate={onNavigate} />
            <div className="h-6 w-px bg-slate-200/80"></div>
            <div className="flex items-center gap-2.5">
              <div className="text-right hidden xl:block">
                <p className="text-xs font-extrabold text-slate-900 leading-none">{user?.name}</p>
                <p className="text-[10px] text-slate-400 font-semibold uppercase mt-1">{user?.role}</p>
              </div>
              <div className="w-9 h-9 bg-slate-900 text-white rounded-full flex items-center justify-center font-bold text-xs shadow-sm ring-2 ring-slate-900/10">
                {user?.name?.charAt(0) || '?'}
              </div>
            </div>
          </div>
        </header>

        {/* Cabecera Móvil Glass con Safe Area (Dynamic Island / Notch iPhone) */}
        <header
          className="lg:hidden bg-white/80 backdrop-blur-xl border-b border-slate-200/70 shrink-0 z-30"
          style={{ paddingTop: 'env(safe-area-inset-top)' }}
        >
          <div className="h-14 flex items-center justify-between gap-2 px-3">
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Abrir menú"
                className="w-9 h-9 flex items-center justify-center bg-slate-100/90 hover:bg-slate-200/80 active:scale-95 rounded-full text-slate-700 transition"
              >
                <i className="fas fa-bars text-sm"></i>
              </button>
              {canGoBack && onGoBack && (
                <button
                  type="button"
                  onClick={onGoBack}
                  aria-label="Regresar al menú anterior"
                  className="h-9 px-3 flex items-center gap-1 bg-slate-100/90 hover:bg-slate-200/80 active:scale-95 rounded-full text-slate-700 text-xs font-bold transition"
                >
                  <i className="fas fa-chevron-left text-[10px]" />
                  <span>Atrás</span>
                </button>
              )}
            </div>

            <span className="font-extrabold text-[15px] tracking-tight text-slate-900 truncate text-center flex-1 px-1">
              {activeTitle}
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              <NotificationBell alerts={alerts} onNavigate={onNavigate} />
              <div className="w-8 h-8 bg-slate-900 rounded-full flex items-center justify-center text-white font-bold text-xs shadow-sm ring-2 ring-slate-900/10">
                {user?.name?.charAt(0) || '?'}
              </div>
            </div>
          </div>
        </header>

        <div
          key={activePage}
          className="flex-1 overflow-y-auto px-3.5 py-3.5 lg:p-8 relative animate-fade-in-up pb-24 lg:pb-8"
          style={{ paddingBottom: 'calc(5.25rem + env(safe-area-inset-bottom))' }}
        >
          {children}
        </div>

        {/* Barra inferior estilo iOS Glass para acceso con el pulgar */}
        <nav
          aria-label="Navegación rápida móvil"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/88 backdrop-blur-xl border-t border-slate-200/70 shadow-[0_-8px_28px_rgba(15,23,42,0.06)]"
          style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        >
          <div className="grid grid-cols-5 h-[62px] max-w-lg mx-auto px-1.5">
            {visibleBottomTabs.map((tab) => {
              const isActive = activePage === tab.id && !sidebarOpen;
              const badgeCount = badges[tab.id] || 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setSidebarOpen(false);
                    onNavigate(tab.id);
                  }}
                  className={`flex flex-col items-center justify-center gap-0.5 relative transition active:scale-95 ${
                    isActive ? 'text-slate-900 font-extrabold' : 'text-slate-400 font-semibold'
                  }`}
                >
                  <div
                    className={`relative flex items-center justify-center rounded-full px-3 py-1 transition-all ${
                      isActive ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-500'
                    }`}
                  >
                    <i className={`fas fa-${tab.icon} text-[15px]`} />
                    {badgeCount > 0 && (
                      <span className="absolute -top-1 -right-1.5 bg-rose-500 text-white text-[9px] font-black px-1.5 rounded-full min-w-[16px] text-center leading-4 ring-2 ring-white">
                        {badgeCount > 99 ? '99+' : badgeCount}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] leading-none truncate max-w-full tracking-tight">{tab.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label="Abrir menú completo"
              className={`flex flex-col items-center justify-center gap-0.5 relative transition active:scale-95 ${
                sidebarOpen ? 'text-slate-900 font-extrabold' : 'text-slate-400 font-semibold'
              }`}
            >
              <div
                className={`flex items-center justify-center rounded-full px-3 py-1 transition-all ${
                  sidebarOpen ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-500'
                }`}
              >
                <i className={`fas ${sidebarOpen ? 'fa-times' : 'fa-bars'} text-[15px]`} />
              </div>
              <span className="text-[10px] leading-none tracking-tight">Menú</span>
            </button>
          </div>
        </nav>

        {/* LOGO MODAL */}
        <Modal
          isOpen={showLogoModal}
          onClose={() => setShowLogoModal(false)}
          title={settings?.name || 'Logo de Tienda'}
        >
          <div className="flex flex-col items-center justify-center p-4">
            <div className="w-64 h-64 md:w-96 md:h-96 rounded-full overflow-hidden border-4 border-white shadow-2xl bg-gray-100 mb-4">
              {settings?.logo ? (
                <img src={settings.logo} className="w-full h-full object-cover" alt="Logo Full" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-gray-300">
                  <i className="fas fa-store text-6xl"></i>
                </div>
              )}
            </div>
            <p className="text-center text-sm text-gray-500 font-bold uppercase tracking-widest">
              Vista previa de imagen de perfil
            </p>
          </div>
        </Modal>
      </main>
    </div>
  );
};
