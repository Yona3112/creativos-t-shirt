import React, { useState, useEffect } from 'react';
import { db } from '../services/storageService';
import { CompanySettings, User, UserRole } from '../types';
import { Button, Input, Alert, Modal, ConfirmDialog, showToast } from '../components/UIComponents';
import { updateSettings as updateTShirtSettings } from '../tshirt/lib/actions';
import {
  getCaeeWarningBanner,
  getSarDfeConfig,
  saveSarDfeConfig,
  type SarBillingMode,
  type SarDfeConfig
} from '../lib/sarDfe';

export type PosSettingsSection = 'business' | 'users' | 'all';

interface SettingsProps {
  onUpdate?: () => void;
  section?: PosSettingsSection;
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class SettingsErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(_error: Error): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('❌ Settings Crash:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-8 text-center">
          <h2 className="mb-2 text-xl font-bold text-red-600">Error en Configuración</h2>
          <p className="mb-4 text-gray-600">Ocurrió un error al mostrar esta sección.</p>
          <button
            type="button"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white"
            onClick={() => this.setState({ hasError: false })}
          >
            Reintentar
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const SettingsContent: React.FC<SettingsProps> = ({ onUpdate, section = 'all' }) => {
  const [settings, setSettings] = useState<CompanySettings | null>(null);
  const [dfeConfig, setDfeConfig] = useState<SarDfeConfig>(() => getSarDfeConfig());
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateDfe = (patch: Partial<SarDfeConfig>) => {
    const next = saveSarDfeConfig(patch);
    setDfeConfig(next);
    setSettings((prev) => (prev ? { ...prev, sarDfeConfig: next } : prev));
  };

  const [users, setUsers] = useState<User[]>([]);
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [userFormData, setUserFormData] = useState<Partial<User>>({
    role: UserRole.VENDEDOR,
    active: true
  });
  const [deleteUserConfirm, setDeleteUserConfirm] = useState<{ open: boolean; id: string }>({
    open: false,
    id: ''
  });

  const INVOICE_FORMAT_REGEX = /^\d{3}-\d{3}-\d{2}-\d{8}$/;

  const showBusiness = section === 'all' || section === 'business';
  const showUsers = section === 'all' || section === 'users';

  useEffect(() => {
    const load = async () => {
      const s = await db.getSettings();
      const syncedDfe = getSarDfeConfig(s.sarDfeConfig);
      setDfeConfig(syncedDfe);
      setSettings({ ...s, sarDfeConfig: syncedDfe });
      const u = await db.getUsers();
      setUsers(u.filter((user) => user.active !== false));
    };
    void load();
  }, [saved]);

  if (!settings) return null;

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => {
    const { name, value } = e.target;
    setSettings((prev) => (prev ? { ...prev, [name]: value } : null));
    if (error) setError(null);
  };

  const handleNumChange = (name: keyof CompanySettings, val: string) => {
    const num = val === '' ? 0 : parseFloat(val);
    setSettings((prev) => (prev ? { ...prev, [name]: num } : null));
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressedLogo = await db.compressImage(file);
      const versionedLogo = compressedLogo.startsWith('data:')
        ? compressedLogo
        : `${compressedLogo}${compressedLogo.includes('?') ? '&' : '?'}v=${Date.now()}`;
      setSettings((prev) => (prev ? { ...prev, logo: versionedLogo } : null));
    } catch {
      showToast('Error al procesar el logo.', 'error');
    }
  };

  const validateSAR = (): boolean => {
    if (settings.billingRangeStart && !INVOICE_FORMAT_REGEX.test(settings.billingRangeStart)) {
      setError('Rango Inicial SAR inválido (formato esperado: 000-001-01-00000001).');
      return false;
    }
    if (settings.billingRangeEnd && !INVOICE_FORMAT_REGEX.test(settings.billingRangeEnd)) {
      setError('Rango Final SAR inválido (formato esperado: 000-001-01-00001000).');
      return false;
    }
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateSAR()) return;
    await db.saveSettings(settings);

    // Sincronizar automáticamente datos del negocio hacia Camisas 3D y #tienda (sin duplicar)
    try {
      updateTShirtSettings({
        ...(settings.name?.trim() ? { storeName: settings.name.trim() } : {}),
        ...(settings.whatsappNumber?.trim() || settings.phone?.trim()
          ? { storePhone: (settings.whatsappNumber || settings.phone).trim() }
          : {}),
        ...(settings.address?.trim() ? { storeAddress: settings.address.trim() } : {})
      });
    } catch {
      /* ignore */
    }

    setSaved(true);
    setError(null);
    showToast('Configuración guardada.', 'success');
    setTimeout(() => setSaved(false), 3000);
    if (onUpdate) onUpdate();
  };

  const handleSaveUser = async () => {
    const isNewUser = !userFormData.id;
    if (!userFormData.name || !userFormData.email || (isNewUser && !userFormData.password)) {
      showToast('Complete todos los campos obligatorios', 'warning');
      return;
    }
    const newUser: User = {
      id: userFormData.id || Date.now().toString(),
      name: userFormData.name,
      email: userFormData.email,
      password: userFormData.password,
      role: userFormData.role || UserRole.VENDEDOR,
      branchId: 'main-branch',
      active: true
    };
    await db.saveUser(newUser);
    setUsers((await db.getUsers()).filter((u) => u.active !== false));
    setIsUserModalOpen(false);
    showToast('Usuario guardado.', 'success');
  };

  const openUserModal = (user?: User) => {
    setUserFormData(user || { role: UserRole.VENDEDOR, active: true });
    setIsUserModalOpen(true);
  };

  return (
    <div className="space-y-4 pb-6">
      {error && <Alert variant="danger">{error}</Alert>}

      {/* ==================== NEGOCIO Y FACTURACIÓN SAR ==================== */}
      {showBusiness && (
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* 1. Datos del Negocio */}
          <section className="overflow-hidden rounded-[24px] border border-slate-200/80 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-5 py-3.5">
              <div>
                <h2 className="text-base font-bold text-slate-900">🏪 Datos del Negocio</h2>
                <p className="text-xs text-slate-500">
                  Aparecen en tus facturas, tickets y tienda en línea (#tienda)
                </p>
              </div>
              <div className="flex items-center gap-2">
                {saved && (
                  <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-700">
                    ✓ Guardado
                  </span>
                )}
                <Button type="submit" size="sm" icon="save">
                  Guardar Cambios
                </Button>
              </div>
            </div>

            <div className="p-5">
              <div className="flex flex-col gap-5 sm:flex-row">
                <div className="flex-shrink-0">
                  <label className="mb-1.5 block text-xs font-bold text-slate-600">Logotipo</label>
                  <div className="relative">
                    <div className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50">
                      {settings.logo ? (
                        <img src={settings.logo} alt="Logo" className="h-full w-full object-contain" />
                      ) : (
                        <i className="fas fa-image text-3xl text-slate-300" />
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => document.getElementById('logo-upload')?.click()}
                      className="absolute -bottom-1.5 -right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-white shadow hover:bg-slate-800"
                      title="Cambiar logo"
                    >
                      <i className="fas fa-camera text-[11px]" />
                    </button>
                    <input
                      id="logo-upload"
                      type="file"
                      className="hidden"
                      accept="image/*"
                      onChange={handleLogoUpload}
                    />
                  </div>
                </div>

                <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <Input
                      label="Nombre del Negocio"
                      name="name"
                      value={settings.name}
                      onChange={handleChange}
                      required
                      placeholder="Ej: Creativos Gift Shop"
                    />
                  </div>
                  <Input label="RTN" name="rtn" value={settings.rtn} onChange={handleChange} required />
                  <Input
                    label="WhatsApp / Teléfono"
                    name="whatsappNumber"
                    value={settings.whatsappNumber || settings.phone || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSettings((prev) => (prev ? { ...prev, whatsappNumber: val, phone: val } : null));
                    }}
                    placeholder="+504 9999-9999"
                  />
                  <Input
                    label="Dirección Física"
                    name="address"
                    value={settings.address}
                    onChange={handleChange}
                    required
                  />
                  <Input
                    label="Correo Electrónico"
                    name="email"
                    value={settings.email}
                    onChange={handleChange}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* 2. Facturación SAR (CAI) */}
          <section className="overflow-hidden rounded-[24px] border border-slate-200/80 bg-white shadow-sm">
            <div className="border-b border-slate-100 bg-slate-50/80 px-5 py-3.5">
              <h2 className="text-base font-bold text-slate-900">🧾 Facturación SAR (CAI)</h2>
              <p className="text-xs text-slate-500">
                Rangos fiscales autorizados para emitir facturas legales (los recibos sin serie son independientes)
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Input
                  label="CAI (Clave de Autorización)"
                  name="cai"
                  value={settings.cai}
                  onChange={handleChange}
                  required
                  className="font-mono text-sm"
                  placeholder="XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XX"
                />
              </div>
              <Input
                label="Rango Inicial"
                name="billingRangeStart"
                value={settings.billingRangeStart}
                onChange={handleChange}
                required
                className="font-mono"
              />
              <Input
                label="Rango Final"
                name="billingRangeEnd"
                value={settings.billingRangeEnd}
                onChange={handleChange}
                required
                className="font-mono"
              />
              <Input
                label="Fecha Límite de Emisión"
                type="date"
                name="billingDeadline"
                value={settings.billingDeadline}
                onChange={handleChange}
                required
              />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold uppercase text-slate-500">
                    Próx. Factura SAR
                  </label>
                  <input
                    type="number"
                    className="w-full rounded-xl border border-slate-200 p-2 font-mono font-bold text-emerald-700"
                    value={settings.currentInvoiceNumber}
                    onChange={(e) => handleNumChange('currentInvoiceNumber', e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold uppercase text-slate-500">
                    Próx. Recibo
                  </label>
                  <input
                    type="number"
                    className="w-full rounded-xl border border-slate-200 p-2 font-mono font-bold text-slate-700"
                    value={settings.currentTicketNumber || 1}
                    onChange={(e) => handleNumChange('currentTicketNumber', e.target.value)}
                  />
                </div>
              </div>
            </div>

            <details className="group border-t border-slate-100 bg-indigo-50/40 px-5 py-3.5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-extrabold text-indigo-950">
                <span>⚡ Preparación Factura Electrónica SAR (Acuerdo 739-2026 · CAEE)</span>
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-indigo-700 ring-1 ring-indigo-200">
                  {dfeConfig.mode === 'CAI_VIGENTE'
                    ? 'CAI Vigente (Actual)'
                    : dfeConfig.mode === 'DFE_PRUEBAS'
                    ? 'DFE Pruebas'
                    : 'DFE Producción'}
                </span>
              </summary>

              <div className="mt-3 space-y-3 border-t border-indigo-100 pt-3">
                <p className="text-[11px] text-indigo-900/80">
                  El <strong>Acuerdo 739-2026</strong> entra en vigor el <strong>6 de enero de 2027</strong>.
                  Sigues facturando con tu <strong>CAI vigente</strong> hasta que el SAR publique el calendario y los
                  protocolos JSON (Arts. 57 y 58). Cuando te toque, activa aquí el modo electrónico:
                </p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-700">
                      Modalidad de Emisión
                    </label>
                    <select
                      className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs font-bold text-slate-800"
                      value={dfeConfig.mode}
                      onChange={(e) => updateDfe({ mode: e.target.value as SarBillingMode })}
                    >
                      <option value="CAI_VIGENTE">CAI Vigente (Recomendado hoy)</option>
                      <option value="DFE_PRUEBAS">DFE Electrónica — Simulación / Pruebas (Art. 35-B)</option>
                      <option value="DFE_PRODUCCION">DFE Electrónica — Producción SAR (Art. 58)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-700">
                      Referencia Certificado Firma Electrónica (opcional)
                    </label>
                    <input
                      type="text"
                      className="w-full rounded-xl border border-slate-200 bg-white p-2.5 font-mono text-xs"
                      placeholder="Ej. SAR-FEA-2027-XXXX"
                      value={dfeConfig.signatureCertSerial}
                      onChange={(e) => updateDfe({ signatureCertSerial: e.target.value })}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-indigo-100 bg-white px-3 py-2 text-xs font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-indigo-600"
                      checked={dfeConfig.hasElectronicSignature}
                      onChange={(e) => updateDfe({ hasElectronicSignature: e.target.checked })}
                    />
                    <span>Ya tramité mi Firma Electrónica Avanzada (Art. 35-A)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-indigo-100 bg-white px-3 py-2 text-xs font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-indigo-600"
                      checked={dfeConfig.acceptsElectronicPayments}
                      onChange={(e) => updateDfe({ acceptsElectronicPayments: e.target.checked })}
                    />
                    <span>Acepto pagos electrónicos: Tarjeta/Transf. (Art. 54-A)</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-700">
                      URL API Transmisión SAR (cuando publiquen Art. 58)
                    </label>
                    <input
                      type="url"
                      className="w-full rounded-xl border border-slate-200 bg-white p-2 font-mono text-xs"
                      placeholder="https://api.sar.gob.hn/dfe/v1 (pendiente SAR)"
                      value={dfeConfig.sarApiBaseUrl}
                      onChange={(e) => updateDfe({ sarApiBaseUrl: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-700">
                      URL Consulta Pública SAR (Art. 35-B)
                    </label>
                    <input
                      type="url"
                      className="w-full rounded-xl border border-slate-200 bg-white p-2 font-mono text-xs"
                      value={dfeConfig.sarConsultBaseUrl}
                      onChange={(e) => updateDfe({ sarConsultBaseUrl: e.target.value })}
                    />
                  </div>
                </div>

                {(() => {
                  const warn = getCaeeWarningBanner(
                    dfeConfig.mode === 'DFE_PRUEBAS' ? 'CAEE-SIM-PREVIEW' : undefined,
                    dfeConfig
                  );
                  if (!warn) return null;
                  return (
                    <div
                      className={`rounded-xl border px-3 py-2.5 text-xs ${
                        warn.level === 'danger'
                          ? 'border-rose-300 bg-rose-50 text-rose-900'
                          : 'border-amber-300 bg-amber-50 text-amber-950'
                      }`}
                    >
                      <p className="font-black uppercase tracking-wide">{warn.title}</p>
                      <p className="mt-0.5 opacity-90">{warn.detail}</p>
                    </div>
                  );
                })()}

                <p className="text-[11px] font-semibold text-indigo-700/80">
                  <i className="fas fa-cloud-arrow-up mr-1"></i>
                  Al pulsar <strong>Guardar Cambios</strong>, esta configuración DFE se sincroniza en Firestore para todas las cajas.
                </p>
              </div>
            </details>
          </section>

          {/* 3. Preferencias de Ticket y App */}
          <section className="overflow-hidden rounded-[24px] border border-slate-200/80 bg-white shadow-sm">
            <div className="border-b border-slate-100 bg-slate-50/80 px-5 py-3.5">
              <h2 className="text-base font-bold text-slate-900">🎛️ Ticket y Preferencias</h2>
            </div>
            <div className="space-y-4 p-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input
                  label="Mensaje final en Ticket"
                  name="thanksMessage"
                  value={settings.thanksMessage || ''}
                  onChange={handleChange}
                  placeholder="¡Gracias por su compra!"
                />
                <div>
                  <label className="mb-1 block text-sm font-bold text-gray-700">
                    Ancho de Ticket POS
                  </label>
                  <select
                    name="printerSize"
                    value={settings.printerSize}
                    onChange={handleChange}
                    className="w-full rounded-xl border border-gray-200 bg-gray-50 p-2.5 text-sm font-semibold"
                  >
                    <option value="58mm">58mm (Estándar)</option>
                    <option value="80mm">80mm (Ancho)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <div>
                    <div className="text-xs font-bold text-slate-800">🔊 Sonido al escanear</div>
                    <div className="text-[11px] text-slate-500">Emitir beep al cobrar</div>
                  </div>
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-slate-900"
                    checked={settings.enableBeep || false}
                    onChange={(e) => setSettings({ ...settings, enableBeep: e.target.checked })}
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <div>
                    <div className="text-xs font-bold text-slate-800">🌙 Modo Oscuro</div>
                    <div className="text-[11px] text-slate-500">Tema oscuro de interfaz</div>
                  </div>
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-slate-900"
                    checked={settings.darkMode || false}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setSettings({ ...settings, darkMode: next });
                      document.documentElement.classList.toggle('dark', next);
                    }}
                  />
                </label>
              </div>
            </div>
          </section>
        </form>
      )}

      {/* ==================== USUARIOS Y ACCESOS ==================== */}
      {showUsers && (
        <section className="overflow-hidden rounded-[24px] border border-slate-200/80 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/80 px-5 py-3.5">
            <div>
              <h2 className="text-base font-bold text-slate-900">👥 Usuarios y Accesos</h2>
              <p className="text-xs text-slate-500">Cajeros y administradores del sistema</p>
            </div>
            <Button size="sm" onClick={() => openUserModal()} icon="plus">
              Nuevo Usuario
            </Button>
          </div>
          <div className="divide-y divide-slate-100">
            {users.map((u) => (
              <div
                key={u.id}
                className="flex items-center justify-between px-5 py-3 hover:bg-slate-50"
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold text-white ${
                      u.role === UserRole.ADMIN ? 'bg-indigo-600' : 'bg-emerald-600'
                    }`}
                  >
                    {u.name.substring(0, 1).toUpperCase()}
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900">{u.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {u.email} · <span className="uppercase">{u.role}</span>
                    </p>
                  </div>
                </div>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => openUserModal(u)}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-indigo-600 hover:bg-indigo-50"
                    title="Editar"
                  >
                    <i className="fas fa-pen text-xs" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteUserConfirm({ open: true, id: u.id })}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-rose-500 hover:bg-rose-50"
                    title="Desactivar"
                  >
                    <i className="fas fa-trash text-xs" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <Modal
        isOpen={isUserModalOpen}
        onClose={() => setIsUserModalOpen(false)}
        title={userFormData.id ? 'Editar Usuario' : 'Nuevo Usuario'}
      >
        <div className="space-y-4">
          <Input
            label="Nombre Completo"
            value={userFormData.name || ''}
            onChange={(e) => setUserFormData({ ...userFormData, name: e.target.value })}
          />
          <Input
            label="Correo / Usuario"
            type="email"
            value={userFormData.email || ''}
            onChange={(e) => setUserFormData({ ...userFormData, email: e.target.value })}
          />
          <Input
            label="Contraseña"
            type="password"
            value={userFormData.password || ''}
            onChange={(e) => setUserFormData({ ...userFormData, password: e.target.value })}
          />
          <div>
            <label className="mb-1 block text-sm font-bold text-gray-700">Rol de Acceso</label>
            <select
              className="w-full rounded-xl border border-gray-200 bg-white p-3 outline-none focus:border-primary"
              value={userFormData.role}
              onChange={(e) => setUserFormData({ ...userFormData, role: e.target.value as UserRole })}
            >
              <option value={UserRole.VENDEDOR}>Vendedor (Caja y Ventas)</option>
              <option value={UserRole.ADMIN}>Administrador (Acceso Total)</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="secondary" onClick={() => setIsUserModalOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={handleSaveUser}>Guardar Usuario</Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={deleteUserConfirm.open}
        title="Desactivar Usuario"
        message="¿Desactivar este usuario? Ya no podrá iniciar sesión."
        confirmText="Desactivar"
        cancelText="Cancelar"
        variant="danger"
        onConfirm={async () => {
          await db.deleteUser(deleteUserConfirm.id);
          setUsers((await db.getUsers()).filter((u) => u.active !== false));
          setDeleteUserConfirm({ open: false, id: '' });
        }}
        onCancel={() => setDeleteUserConfirm({ open: false, id: '' })}
      />
    </div>
  );
};

export const Settings = (props: SettingsProps) => {
  return (
    <SettingsErrorBoundary>
      <SettingsContent {...props} />
    </SettingsErrorBoundary>
  );
};
