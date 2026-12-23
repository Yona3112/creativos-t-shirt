
import React, { useState } from 'react';
import { User, UserRole, Branch, CompanySettings } from '../types';
import { WhatsAppButton, Modal } from './UIComponents';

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
  onManualUpload: () => void;
  onManualDownload: () => void;
  badges?: Record<string, number>;
  isSyncing?: boolean;
  alerts?: { type: string; message: string; link?: string }[];
}

const MENU_ITEMS = [
  { id: 'dashboard', label: 'Inicio', icon: 'home' },
  { id: 'pos', label: 'Vender / Pedido', icon: 'cash-register' },
  { id: 'orders', label: 'Pedidos', icon: 'clipboard-list' },
  { id: 'catalog3d', label: 'Catálogo 3D', icon: 'cube' },
  { id: 'workshop', label: 'Cola de Taller', icon: 'tools' },
  { id: 'products', label: 'Inventario', icon: 'tshirt' },
  { id: 'calendar', label: 'Agenda de Producción', icon: 'calendar-alt' },
  { id: 'customers', label: 'Clientes', icon: 'users' },
  { id: 'cashCut', label: 'Cierre de Caja', icon: 'calculator' },
  { id: 'expenses', label: 'Gastos', icon: 'receipt' },
  { id: 'credits', label: 'Créditos y Cobros', icon: 'hand-holding-usd' },
  { id: 'salesHistory', label: 'Historial de Ventas', icon: 'file-invoice-dollar' },
  { id: 'reports', label: 'Reportes', icon: 'chart-bar' },
  { id: 'sarBooks', label: 'Libros SAR', icon: 'book' },
  { id: 'settings', label: 'Ajustes', icon: 'cog' },
];

// BackupReminderBell removed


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
            <p className="font-black text-gray-800 text-sm mb-2"><i className="fas fa-exclamation-triangle text-yellow-500 mr-2"></i>Alertas del Sistema</p>
            <div className="space-y-2">
              {alerts.map((a, i) => (
                <button
                  key={i}
                  onClick={() => { if (a.link) { onNavigate(a.link); setShowDropdown(false); } }}
                  className={`w-full text-left p-2 rounded-lg text-xs ${a.type === 'stock' ? 'bg-orange-50' : a.type === 'credit' ? 'bg-red-50' : 'bg-yellow-50'} hover:opacity-80 transition-opacity`}
                >
                  <i className={`fas ${a.type === 'stock' ? 'fa-boxes text-orange-500' : a.type === 'credit' ? 'fa-hand-holding-usd text-red-500' : 'fa-clipboard-list text-yellow-600'} mr-2`}></i>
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

export const Layout: React.FC<LayoutProps> = ({
  children, user, settings, onLogout, activePage, onNavigate, onManualUpload, onManualDownload, badges = {}, isSyncing, alerts = []
}) => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showLogoModal, setShowLogoModal] = useState(false);

  const filteredMenu = MENU_ITEMS.filter(item => {
    const restrictedForVendor = ['settings', 'reports', 'branches', 'users', 'sarBooks', 'expenses', 'dashboard'];
    // FIX: Added optional chaining to prevent crash if user is null
    if (user?.role === UserRole.VENDEDOR && restrictedForVendor.includes(item.id)) return false;
    return true;
  });

  return (
    <div className="h-screen flex bg-surface font-sans overflow-hidden">
      {sidebarOpen && <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm z-40 lg:hidden" onClick={() => setSidebarOpen(false)} />}

      <aside className={`fixed lg:static inset-y-0 left-0 z-50 w-64 bg-white border-r border-gray-200 transition-transform duration-300 transform ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'} lg:translate-x-0 flex flex-col shrink-0 font-sans`}>
        <div className="h-28 flex flex-col items-center justify-center px-6 border-b border-gray-100 mb-2 shrink-0 bg-gradient-to-b from-primary/5 to-transparent">
          <div className="flex items-center gap-3 w-full">
            <button
              onClick={() => setShowLogoModal(true)}
              className="w-14 h-14 rounded-2xl bg-white flex items-center justify-center shadow-xl shadow-primary/10 shrink-0 p-1.5 hover:scale-105 transition-all cursor-zoom-in group relative border border-gray-50"
            >
              {settings?.logo ? (
                <img src={settings.logo} className="w-full h-full object-contain transition-all" alt="Logo" />
              ) : (
                <i className="fas fa-store text-xl text-primary"></i>
              )}
              <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-primary/20 rounded-2xl">
                <i className="fas fa-search-plus text-white drop-shadow-md"></i>
              </div>
            </button>
            <div className="flex flex-col overflow-hidden">
              <span className="text-base font-black text-gray-900 leading-tight tracking-tight uppercase break-words line-clamp-2">
                {settings?.name || 'Creativos Gift'}
              </span>
              <div className="flex items-center gap-2 mt-1">
                <span className="w-2 h-2 rounded-full bg-green-500"></span>
                <span className="text-[9px] font-black text-gray-400 uppercase tracking-widest">
                  Punto de Venta
                </span>
              </div>
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-4 space-y-1.5 custom-scrollbar">
          {filteredMenu.map(item => (
            <button
              key={item.id}
              onClick={() => { onNavigate(item.id); setSidebarOpen(false); }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-bold tracking-tight transition-all relative group
                ${activePage === item.id
                  ? 'bg-primary text-white shadow-lg shadow-primary/25 translate-x-1'
                  : 'text-gray-600 hover:bg-primary/5 hover:text-primary'}`}
            >
              <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-all
                ${activePage === item.id ? 'bg-white/20 scale-110 shadow-sm' : 'bg-gray-100 group-hover:bg-primary/10 text-gray-500 group-hover:text-primary'}`}>
                <i className={`fas fa-${item.icon} text-sm`}></i>
              </div>
              <span className="flex-1 text-left truncate whitespace-nowrap">
                {item.label}
              </span>
              {badges[item.id] > 0 && (
                <span className="bg-red-500 text-white text-[10px] font-black px-2 py-0.5 rounded-full min-w-[20px] text-center shadow-lg border border-white/20">
                  {badges[item.id]}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="p-4 border-t border-gray-100">
          <button onClick={onLogout} className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-bold text-red-500 hover:bg-red-50"><i className="fas fa-sign-out-alt"></i> Salir</button>
        </div>
      </aside>

      <main className="flex-1 flex flex-col min-w-0 h-full relative">
        <header className="hidden lg:flex h-16 bg-white border-b border-gray-200 items-center justify-between px-8 shrink-0 z-20">
          <div className="font-bold text-gray-500 text-sm flex items-center gap-2">
            <span className="opacity-50">Menú</span>
            <i className="fas fa-chevron-right text-[10px]"></i>
            <span className="text-primary">{MENU_ITEMS.find(i => i.id === activePage)?.label || 'Panel Principal'}</span>
          </div>

          <div className="flex items-center gap-4">
            <NotificationBell alerts={alerts} onNavigate={onNavigate} />
            {/* BackupReminderBell removed */}

            <div className="h-8 w-px bg-gray-200 mx-2"></div>

            <div className="flex items-center gap-3">
              <div className="text-right hidden xl:block">
                <p className="text-sm font-bold text-gray-800 leading-none">{user?.name}</p>
                <p className="text-[10px] text-gray-500 font-bold uppercase mt-1">{user?.role}</p>
              </div>
              <div className="w-9 h-9 bg-primary/10 text-primary border border-primary/20 rounded-full flex items-center justify-center font-bold shadow-sm">
                {user?.name?.charAt(0) || '?'}
              </div>
            </div>
          </div>
        </header>
        <header className="lg:hidden h-16 bg-white border-b border-gray-200 flex items-center justify-between px-4 shrink-0">
          <button onClick={() => setSidebarOpen(true)} className="w-10 h-10 flex items-center justify-center bg-gray-50 rounded-xl"><i className="fas fa-bars"></i></button>
          <span className="font-black text-primary">{settings?.name || 'Creativos Gift'}</span>
          <div className="flex items-center gap-2">
            <NotificationBell alerts={alerts} onNavigate={onNavigate} />
            {/* BackupReminderBell removed */}
            <div className="w-8 h-8 bg-primary rounded-full flex items-center justify-center text-white font-bold text-xs">{user?.name?.charAt(0) || '?'}</div>
          </div>
        </header>
        <div key={activePage} className="flex-1 overflow-y-auto p-4 lg:p-8 relative animate-fade-in-up">{children}</div>
        {settings?.showFloatingWhatsapp && <WhatsAppButton phoneNumber={settings.whatsappNumber} />}

        {/* LOGO MODAL */}
        <Modal isOpen={showLogoModal} onClose={() => setShowLogoModal(false)} title={settings?.name || 'Logo de Tienda'}>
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
