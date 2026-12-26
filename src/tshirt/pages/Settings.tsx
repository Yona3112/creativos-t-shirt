import { useRef, useState } from 'react';
import { McpConnectionPanel, ThermalPrinterPanel } from '../../components/ThermalAndMcpPanels';
import type { AppState } from '../lib/types';
import { firebaseEngine, getState, replaceState, useAppState, useStock, useSyncStatus } from '../lib/store';
import { purgeGarbageData, updateSettings } from '../lib/actions';
import { activeBrands, brandColors, skuOf, vkey } from '../lib/inventory';
import { downloadText, toCSV } from '../lib/csv';
import { dayKey } from '../lib/time';
import { Confirm, MoneyInput, toast } from '../components/ui';
import { authenticateBoxful, getBoxfulConfig, saveBoxfulConfig } from '../lib/boxful';

function isValidBackupPayload(raw: unknown): raw is AppState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    Array.isArray(obj.brands) &&
    Array.isArray(obj.colors) &&
    Array.isArray(obj.orders) &&
    Array.isArray(obj.customers) &&
    Array.isArray(obj.movements) &&
    Boolean(obj.settings) &&
    typeof obj.settings === 'object' &&
    !Array.isArray(obj.settings)
  );
}

const DEFAULT_CAMPAIGNS = ['Ranchero', 'Turístico', 'Cristiana'];

export type TShirtSettingsSection = 'store' | 'printer' | 'backup' | 'all';

export default function SettingsPage({ section = 'all' }: { section?: TShirtSettingsSection }) {
  const state = useAppState();
  const { stock } = useStock();
  const { status: syncStatus } = useSyncStatus();
  const cloudLive = syncStatus === 'live' || syncStatus === 'syncing' || firebaseEngine.connected;
  const { settings } = state;

  const campaigns =
    settings.campaigns && settings.campaigns.length > 0
      ? settings.campaigns
      : DEFAULT_CAMPAIGNS;

  const [newCampaign, setNewCampaign] = useState('');
  const [newSize, setNewSize] = useState('');
  const [newCarrier, setNewCarrier] = useState('');
  const [newPaymentMethod, setNewPaymentMethod] = useState('');
  const [pendingBackup, setPendingBackup] = useState<{
    fileName: string;
    state: AppState;
  } | null>(null);
  const initialBoxful = getBoxfulConfig();
  const [boxfulEnv, setBoxfulEnv] = useState<'prod' | 'dev'>(initialBoxful?.env || 'prod');
  const [boxfulEmail, setBoxfulEmail] = useState(initialBoxful?.email || '');
  const [boxfulPass, setBoxfulPass] = useState('');
  const [boxfulCourierId, setBoxfulCourierId] = useState(initialBoxful?.courierId || '');
  const [boxfulConnected, setBoxfulConnected] = useState(Boolean(initialBoxful?.accessToken));
  const [busyBoxful, setBusyBoxful] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const showStore = section === 'all' || section === 'store';
  const showPrinter = section === 'all' || section === 'printer';
  const showBackup = section === 'all' || section === 'backup';

  const connectBoxful = async () => {
    if (!boxfulEmail.trim()) return toast('Escribe tu correo de Boxful', 'error');
    if (!boxfulPass && !getBoxfulConfig()?.accessToken) {
      return toast('Escribe tu contraseña de Boxful para generar el token de acceso', 'error');
    }
    setBusyBoxful(true);
    try {
      const existing = getBoxfulConfig();
      const nextCfg = {
        env: boxfulEnv,
        email: boxfulEmail.trim(),
        password: boxfulPass || undefined,
        accessToken: boxfulPass ? undefined : existing?.accessToken,
        courierId: boxfulCourierId.trim() || undefined
      };
      const token = await authenticateBoxful(nextCfg);
      if (!boxfulPass) {
        saveBoxfulConfig({
          env: nextCfg.env,
          email: nextCfg.email,
          accessToken: token,
          courierId: nextCfg.courierId
        });
      }
      setBoxfulPass('');
      setBoxfulConnected(true);
      toast('📦 Boxful conectado en este dispositivo');
    } catch (e) {
      toast((e as Error).message || 'No se pudo autenticar con Boxful', 'error');
    } finally {
      setBusyBoxful(false);
    }
  };

  const disconnectBoxful = () => {
    saveBoxfulConfig(null);
    setBoxfulPass('');
    setBoxfulConnected(false);
    toast('Boxful desconectado (modo asistido activo en Pedidos)');
  };

  const addCampaign = () => {
    const clean = newCampaign.trim();
    if (!clean) return;
    if (campaigns.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      return toast('Esa colección ya existe', 'error');
    }
    updateSettings({ campaigns: [...campaigns, clean] });
    setNewCampaign('');
    toast(`Colección "${clean}" agregada`);
  };

  const removeCampaign = (camp: string) => {
    if (campaigns.length <= 1) return;
    const next = campaigns.filter((c) => c !== camp);
    updateSettings({
      campaigns: next,
      ...(settings.activeCampaign === camp ? { activeCampaign: 'all' } : {})
    });
  };

  const addSize = () => {
    const sz = newSize.trim().toUpperCase();
    if (!sz) return;
    if (settings.sizes.some((s) => s.trim().toUpperCase() === sz)) {
      return toast('Esa talla ya existe', 'error');
    }
    updateSettings({ sizes: [...settings.sizes, sz] });
    setNewSize('');
    toast(`Talla ${sz} agregada`);
  };

  const removeSize = (sz: string) => {
    if (settings.sizes.length <= 1) return;
    updateSettings({
      sizes: settings.sizes.filter((s) => s !== sz),
      ...(Array.isArray(settings.storeSizes)
        ? { storeSizes: settings.storeSizes.filter((s) => s !== sz) }
        : {})
    });
  };

  const addCarrier = () => {
    const c = newCarrier.trim();
    if (!c) return;
    if (settings.carriers.some((x) => x.trim().toLowerCase() === c.toLowerCase())) {
      return toast('Ese transportista ya existe', 'error');
    }
    updateSettings({ carriers: [...settings.carriers, c] });
    setNewCarrier('');
    toast(`Transportista "${c}" agregado`);
  };

  const addPaymentMethod = () => {
    const v = newPaymentMethod.trim();
    if (!v) return;
    if (settings.paymentMethods.some((x) => x.trim().toLowerCase() === v.toLowerCase())) {
      return toast('Ya existe ese método de pago', 'error');
    }
    updateSettings({ paymentMethods: [...settings.paymentMethods, v] });
    setNewPaymentMethod('');
    toast(`Método "${v}" agregado`);
  };

  const exportJson = () => {
    const json = JSON.stringify(getState(), null, 2);
    downloadText(`respaldo-creativos-gift-${dayKey()}.json`, json, 'application/json');
    toast('Respaldo JSON descargado');
  };

  const importJson = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (!isValidBackupPayload(parsed)) {
        toast('El archivo no es un respaldo válido de Creativos Gift', 'error');
        return;
      }
      setPendingBackup({ fileName: file.name, state: parsed });
    } catch (e) {
      toast(`Archivo inválido: ${(e as Error).message}`, 'error');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const exportStockCsv = () => {
    const rows: (string | number)[][] = [['Marca', 'Color', 'Hex', 'Talla', 'SKU', 'Existencias']];
    for (const b of activeBrands(state)) {
      for (const c of brandColors(state, b.id)) {
        for (const sz of settings.sizes) {
          rows.push([
            b.name,
            c.name,
            c.hex,
            sz,
            skuOf(b, c, sz),
            stock.get(vkey(b.id, c.id, sz)) || 0
          ]);
        }
      }
    }
    downloadText(`inventario-${dayKey()}.csv`, toCSV(rows));
    toast('Inventario CSV descargado');
  };

  return (
    <div className="space-y-4 pb-6">
      {/* ==================== SECCIÓN 1: TIENDA Y PRECIOS ==================== */}
      {showStore && (
        <>
          <section className="space-y-4 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold tracking-tight text-slate-900">
                  🏷️ Precios de Tienda, Ofertas y Mayoreo
                </h2>
                <p className="text-xs text-slate-500">
                  Cualquier cambio aquí actualiza al instante lo que ven tus clientes en #tienda
                </p>
              </div>
              <div className="flex items-center gap-2">
                {(settings.priceCompareAt || 0) > (settings.priceCustom || 35000) && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-3 py-1 text-xs font-extrabold text-rose-700 ring-1 ring-rose-200">
                    🔥 OFERTA -
                    {Math.round(
                      (((settings.priceCompareAt || 0) - (settings.priceCustom || 35000)) /
                        (settings.priceCompareAt || 1)) *
                        100
                    )}
                    %
                  </span>
                )}
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                    cloudLive
                      ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      cloudLive ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  />
                  {cloudLive ? 'Sincronizado' : 'Local'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  Precio Normal / Antes (L)
                </label>
                <MoneyInput
                  value={settings.priceCompareAt || 0}
                  onChange={(c) => c !== null && updateSettings({ priceCompareAt: c })}
                />
                <p className="mt-1 text-[11px] text-slate-400">
                  Aparece tachado (0 = sin oferta)
                </p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-emerald-700">
                  Precio de Oferta / Venta (L)
                </label>
                <MoneyInput
                  value={settings.priceCustom || 35000}
                  onChange={(c) => c !== null && updateSettings({ priceCustom: c })}
                />
                <p className="mt-1 text-[11px] text-slate-400">Camisa con diseño</p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  Camisa Lisa (L)
                </label>
                <MoneyInput
                  value={settings.priceNormal}
                  onChange={(c) => c !== null && updateSettings({ priceNormal: c })}
                />
                <p className="mt-1 text-[11px] text-slate-400">Sin estampado</p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  Envío base (L)
                </label>
                <MoneyInput
                  value={settings.shipping}
                  onChange={(c) => c !== null && updateSettings({ shipping: c })}
                />
                <p className="mt-1 text-[11px] text-slate-400">Tarifa estándar</p>
              </div>
            </div>

            {/* Descuento automático por volumen */}
            <div className="space-y-3 rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm font-bold text-slate-900">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded accent-indigo-600"
                    checked={Boolean(settings.enableWholesale)}
                    onChange={(e) =>
                      updateSettings({
                        enableWholesale: e.target.checked,
                        wholesaleMin: Math.max(2, Number(settings.wholesaleMin) || 3),
                        priceWholesale: settings.priceWholesale || 30000
                      })
                    }
                  />
                  <span>📉 Activar precio más bajo por cantidad (Mayoreo)</span>
                </label>
                <span className="text-[11px] font-semibold text-indigo-700">
                  {settings.enableWholesale ? 'Activo en tienda' : 'Desactivado'}
                </span>
              </div>

              {settings.enableWholesale && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Desde cuántas camisas
                    </label>
                    <input
                      type="number"
                      min={2}
                      max={100}
                      className="input"
                      value={Math.max(2, Number(settings.wholesaleMin) || 3)}
                      onChange={(e) => {
                        const n = Math.max(2, Math.floor(Number(e.target.value) || 3));
                        updateSettings({ wholesaleMin: n });
                      }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Nuevo precio por camisa (L)
                    </label>
                    <MoneyInput
                      value={settings.priceWholesale || 30000}
                      onChange={(c) => c !== null && updateSettings({ priceWholesale: c })}
                    />
                  </div>
                  <div className="flex items-center rounded-xl border border-indigo-200 bg-white px-3 py-2 text-xs text-slate-700">
                    <div>
                      <div className="font-extrabold text-indigo-900">Así lo ve tu cliente:</div>
                      <p className="mt-0.5 text-[11px]">
                        🔥 Lleva <strong>{Math.max(2, Number(settings.wholesaleMin) || 3)}+</strong> y paga{' '}
                        <strong>L {((settings.priceWholesale || 30000) / 100).toFixed(2)}</strong> c/u
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <div>
                <div className="text-xs font-bold text-slate-700">Alerta de stock bajo (camisas)</div>
                <div className="text-[11px] text-slate-400">
                  Avisa cuando una talla tenga {settings.lowStock || 10} o menos unidades
                </div>
              </div>
              <input
                type="number"
                min={1}
                max={100}
                className="input w-24 text-center font-bold"
                value={settings.lowStock || 10}
                onChange={(e) => {
                  const n = Math.max(1, Math.floor(Number(e.target.value) || 10));
                  updateSettings({ lowStock: n });
                }}
              />
            </div>
          </section>

          {/* Opciones de Catálogo y Pedidos */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <section className="space-y-3 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-sm">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Colecciones del Catálogo</h2>
                <p className="text-xs text-slate-500">Filtros que ven tus clientes en #tienda</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {campaigns.map((camp) => (
                  <span
                    key={camp}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800"
                  >
                    {camp}
                    {campaigns.length > 1 && (
                      <button
                        type="button"
                        className="text-slate-400 hover:text-rose-600"
                        onClick={() => removeCampaign(camp)}
                        aria-label={`Quitar ${camp}`}
                      >
                        ✕
                      </button>
                    )}
                  </span>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  className="input flex-1 text-xs"
                  placeholder="Nueva colección..."
                  value={newCampaign}
                  onChange={(e) => setNewCampaign(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addCampaign()}
                />
                <button
                  type="button"
                  className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  onClick={addCampaign}
                >
                  + Agregar
                </button>
              </div>
            </section>

            <section className="space-y-3 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-sm">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Tallas Activas</h2>
                <p className="text-xs text-slate-500">Disponibles en inventario y tienda</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {settings.sizes.map((sz) => (
                  <span
                    key={sz}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-800"
                  >
                    {sz}
                    {settings.sizes.length > 1 && (
                      <button
                        type="button"
                        className="text-slate-400 hover:text-rose-600"
                        onClick={() => removeSize(sz)}
                        aria-label={`Quitar ${sz}`}
                      >
                        ✕
                      </button>
                    )}
                  </span>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  className="input flex-1 text-xs"
                  placeholder="Nueva talla (ej. 3XL)..."
                  value={newSize}
                  onChange={(e) => setNewSize(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addSize()}
                />
                <button
                  type="button"
                  className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  onClick={addSize}
                >
                  + Agregar
                </button>
              </div>
            </section>

            <section className="space-y-3 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-sm">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Métodos de Pago</h2>
                <p className="text-xs text-slate-500">Opciones en tienda y pedidos</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {settings.paymentMethods.map((m) => (
                  <span
                    key={m}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800"
                  >
                    {m}
                    {settings.paymentMethods.length > 1 && (
                      <button
                        type="button"
                        className="text-slate-400 hover:text-rose-600"
                        onClick={() =>
                          updateSettings({
                            paymentMethods: settings.paymentMethods.filter((x) => x !== m)
                          })
                        }
                      >
                        ✕
                      </button>
                    )}
                  </span>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  className="input flex-1 text-xs"
                  placeholder="Ej. BAC, Ficohsa, Efectivo..."
                  value={newPaymentMethod}
                  onChange={(e) => setNewPaymentMethod(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addPaymentMethod()}
                />
                <button
                  type="button"
                  className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  onClick={addPaymentMethod}
                >
                  + Agregar
                </button>
              </div>
            </section>

            <section className="space-y-3 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-sm">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Transportistas</h2>
                <p className="text-xs text-slate-500">Empresas de envío para guías</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {settings.carriers.map((c) => (
                  <span
                    key={c}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800"
                  >
                    {c}
                    {settings.carriers.length > 1 && (
                      <button
                        type="button"
                        className="text-slate-400 hover:text-rose-600"
                        onClick={() =>
                          updateSettings({ carriers: settings.carriers.filter((x) => x !== c) })
                        }
                      >
                        ✕
                      </button>
                    )}
                  </span>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  className="input flex-1 text-xs"
                  placeholder="Ej. Boxful, Cargo Expreso..."
                  value={newCarrier}
                  onChange={(e) => setNewCarrier(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addCarrier()}
                />
                <button
                  type="button"
                  className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  onClick={addCarrier}
                >
                  + Agregar
                </button>
              </div>
            </section>
          </div>

          {/* Plantillas de WhatsApp (colapsable para no recargar la vista) */}
          <details className="group rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-sm">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold text-slate-900">
              <span>💬 Mensajes automáticos de WhatsApp (opcional)</span>
              <span className="text-xs font-semibold text-indigo-600 group-open:hidden">Editar ▾</span>
              <span className="hidden text-xs font-semibold text-slate-500 group-open:inline">Ocultar ▴</span>
            </summary>
            <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
              <p className="text-xs text-slate-500">
                Variables disponibles:{' '}
                <span className="font-mono text-[11px] text-slate-700">
                  {'{cliente}'} {'{folio}'} {'{transportista}'} {'{guia}'} {'{rastreo}'} {'{total}'} {'{saldo}'}
                </span>
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">
                    Pedido enviado con guía
                  </label>
                  <textarea
                    className="input min-h-[88px] py-2 text-xs"
                    value={settings.waShipped}
                    onChange={(e) => updateSettings({ waShipped: e.target.value })}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">
                    Pedido listo para entrega
                  </label>
                  <textarea
                    className="input min-h-[88px] py-2 text-xs"
                    value={settings.waReady}
                    onChange={(e) => updateSettings({ waReady: e.target.value })}
                  />
                </div>
              </div>
            </div>
          </details>
        </>
      )}

      {/* ==================== SECCIÓN 2: IMPRESORA Y ENVÍOS ==================== */}
      {showPrinter && (
        <>
          <ThermalPrinterPanel toast={toast} storeSettings={settings} />

          <section className="space-y-3 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold tracking-tight text-slate-900">
                  📦 Envíos Automáticos (Boxful)
                </h2>
                <p className="text-xs text-slate-500">
                  Opcional. Si no conectas tu cuenta, Pedidos usa el modo asistido 1-clic.
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                  boxfulConnected
                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${boxfulConnected ? 'bg-emerald-500' : 'bg-slate-400'}`}
                />
                {boxfulConnected ? 'API conectada' : 'Modo asistido'}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Ambiente</label>
                <select
                  className="input text-xs"
                  value={boxfulEnv}
                  onChange={(e) => setBoxfulEnv(e.target.value === 'dev' ? 'dev' : 'prod')}
                >
                  <option value="prod">Producción (HN/SV)</option>
                  <option value="dev">Pruebas (Sandbox)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Correo Boxful</label>
                <input
                  type="email"
                  className="input text-xs"
                  placeholder="correo@negocio.com"
                  value={boxfulEmail}
                  onChange={(e) => setBoxfulEmail(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  Courier ID (opcional)
                </label>
                <input
                  className="input font-mono text-xs"
                  placeholder="Opcional"
                  value={boxfulCourierId}
                  onChange={(e) => setBoxfulCourierId(e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[200px] flex-1">
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  Contraseña Boxful {boxfulConnected ? '(solo para renovar)' : ''}
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  className="input text-xs"
                  placeholder={boxfulConnected ? '•••••••• (conectado)' : 'Tu contraseña de Boxful'}
                  value={boxfulPass}
                  onChange={(e) => setBoxfulPass(e.target.value)}
                />
              </div>
              <button
                type="button"
                disabled={busyBoxful}
                onClick={() => void connectBoxful()}
                className="rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
              >
                {busyBoxful ? 'Conectando...' : boxfulConnected ? 'Actualizar' : 'Conectar Boxful'}
              </button>
              {boxfulConnected && (
                <button
                  type="button"
                  onClick={disconnectBoxful}
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  Desconectar
                </button>
              )}
            </div>
          </section>
        </>
      )}

      {/* ==================== SECCIÓN 3: RESPALDO Y AVANZADO ==================== */}
      {showBackup && (
        <>
          <section className="space-y-3 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold tracking-tight text-slate-900">
                  ☁️ Respaldo y Copia de Seguridad
                </h2>
                <p className="text-xs text-slate-500">
                  Tus datos se guardan automáticamente en Firebase. También puedes descargar una copia local.
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                  cloudLive
                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    cloudLive ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
                {cloudLive ? 'Firebase en vivo' : 'Modo local'}
              </span>
            </div>

            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => void importJson(e.target.files?.[0])}
            />

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                className="rounded-2xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                onClick={exportJson}
              >
                💾 Descargar Respaldo
              </button>
              <button
                type="button"
                className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-100"
                onClick={() => fileRef.current?.click()}
              >
                📂 Restaurar Respaldo
              </button>
              <button
                type="button"
                className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-100"
                onClick={exportStockCsv}
              >
                📊 Exportar Stock CSV
              </button>
            </div>
          </section>

          {/* Opciones Avanzadas (colapsadas por defecto: MCP + Limpieza) */}
          <details className="group rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-sm">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold text-slate-700">
              <span>🛠️ Opciones Avanzadas (Agentes IA / MCP y Optimización)</span>
              <span className="text-xs font-semibold text-indigo-600 group-open:hidden">Mostrar ▾</span>
              <span className="hidden text-xs font-semibold text-slate-500 group-open:inline">Ocultar ▴</span>
            </summary>
            <div className="mt-4 space-y-4 border-t border-slate-100 pt-4">
              <div>
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                  🤖 Conexión MCP 2.1 (Agentes IA)
                </h3>
                <McpConnectionPanel toast={toast} />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                <div>
                  <div className="text-xs font-bold text-slate-800">Limpiar registros duplicados</div>
                  <div className="text-[11px] text-slate-500">
                    Compacta movimientos antiguos sin borrar pedidos ni inventario
                  </div>
                </div>
                <button
                  type="button"
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  onClick={() => {
                    const res = purgeGarbageData();
                    const totalRemoved =
                      res.removedBrands +
                      res.removedColors +
                      res.removedDesigns +
                      res.compactedMovements;
                    if (totalRemoved > 0) {
                      toast(`Optimización lista: ${totalRemoved} registros limpiados`, 'ok');
                    } else {
                      toast('El sistema ya está limpio y optimizado', 'ok');
                    }
                  }}
                >
                  🧹 Optimizar Base de Datos
                </button>
              </div>
            </div>
          </details>
        </>
      )}

      <Confirm
        open={Boolean(pendingBackup)}
        onClose={() => setPendingBackup(null)}
        title="Restaurar respaldo"
        text={
          pendingBackup
            ? `¿Reemplazar los datos actuales con "${pendingBackup.fileName}"? Contiene ${pendingBackup.state.orders.filter((o) => !o.deleted).length} pedidos, ${pendingBackup.state.customers.filter((c) => !c.deleted).length} clientes y ${pendingBackup.state.brands.filter((b) => !b.deleted).length} marcas.`
            : ''
        }
        confirmLabel="Sí, restaurar respaldo"
        danger
        onConfirm={() => {
          if (!pendingBackup) return;
          replaceState(pendingBackup.state);
          toast('Respaldo restaurado correctamente');
          setPendingBackup(null);
        }}
      />
    </div>
  );
}
