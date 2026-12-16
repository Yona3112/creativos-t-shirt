import { useMemo, useRef, useState } from 'react';
import type { GeneralProduct } from '../lib/types';
import { notifyPhotos, useAppState } from '../lib/store';
import { activeProducts, DEFAULT_PRODUCT_CATEGORIES } from '../lib/inventory';
import {
  addGeneralProduct,
  adjustGeneralProductStock,
  deleteGeneralProduct,
  sellGeneralProductQuick,
  updateGeneralProduct
} from '../lib/actions';
import { compressImage } from '../lib/image';
import { savePhoto } from '../lib/db';
import { uploadPhotoNow } from '../lib/sync';
import { folioLabel, uid } from '../lib/ids';
import { money } from '../lib/money';
import { Confirm, Empty, Modal, MoneyInput, Stepper, toast, usePhoto } from './ui';

function categoryEmoji(cat: string): string {
  const c = (cat || '').toLowerCase();
  if (c.includes('gorra')) return '🧢';
  if (c.includes('taza') || c.includes('termo') || c.includes('vaso')) return '☕';
  if (c.includes('sudadera') || c.includes('hoodie') || c.includes('sueter')) return '🧥';
  if (c.includes('regalo') || c.includes('caja')) return '🎁';
  if (c.includes('sublim')) return '🎨';
  if (c.includes('accesor') || c.includes('llavero')) return '✨';
  return '📦';
}

function ProductThumb({ product }: { product: GeneralProduct }) {
  const src = usePhoto(product.photoId || null);
  if (src) {
    return (
      <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 shadow-sm">
        <img src={src} alt={product.name} className="h-full w-full object-cover" />
      </div>
    );
  }
  return (
    <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-slate-100 text-2xl">
      {categoryEmoji(product.category)}
    </div>
  );
}

interface ProductFormState {
  id: string | null;
  code: string;
  name: string;
  category: string;
  customCategory: string;
  variant: string;
  price: number;
  cost: number;
  stock: number;
  minStock: number;
  notes: string;
  showInCatalog: boolean;
  photoId: string | null;
  photoPreview: string | null;
}

const EMPTY_FORM: ProductFormState = {
  id: null,
  code: '',
  name: '',
  category: 'Gorras',
  customCategory: '',
  variant: '',
  price: 25000,
  cost: 12000,
  stock: 0,
  minStock: 5,
  notes: '',
  showInCatalog: false,
  photoId: null,
  photoPreview: null
};

export function GeneralProductsPanel() {
  const state = useAppState();
  const { settings } = state;
  const products = useMemo(() => activeProducts(state), [state]);

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState<ProductFormState>(EMPTY_FORM);
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<GeneralProduct | null>(null);
  const [sellingProduct, setSellingProduct] = useState<GeneralProduct | null>(null);
  const [sellQty, setSellQty] = useState(1);
  const [sellPrice, setSellPrice] = useState(0);
  const [sellCustomer, setSellCustomer] = useState('Consumidor Final');
  const [sellPhone, setSellPhone] = useState('');
  const [sellMethod, setSellMethod] = useState(
    () =>
      settings.paymentMethods.find((m) => !m.toLowerCase().includes('pendiente')) ||
      settings.paymentMethods[0] ||
      'Efectivo'
  );
  const photoInputRef = useRef<HTMLInputElement>(null);

  const categories = useMemo(() => {
    const existing = products.map((p) => p.category).filter(Boolean);
    return Array.from(new Set([...DEFAULT_PRODUCT_CATEGORIES, ...existing]));
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (catFilter !== 'all' && p.category !== catFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.variant || '').toLowerCase().includes(q) ||
        (p.notes || '').toLowerCase().includes(q)
      );
    });
  }, [products, search, catFilter]);

  const totalUnits = useMemo(
    () => products.reduce((s, p) => s + Math.max(0, p.stock || 0), 0),
    [products]
  );
  const lowCount = useMemo(
    () => products.filter((p) => p.stock > 0 && p.stock <= Math.max(1, p.minStock || 5)).length,
    [products]
  );
  const webVisibleCount = useMemo(
    () => products.filter((p) => p.showInCatalog).length,
    [products]
  );

  const openNewModal = () => {
    setForm({
      ...EMPTY_FORM,
      category: catFilter !== 'all' ? catFilter : 'Gorras'
    });
    setShowModal(true);
  };

  const openEditModal = (p: GeneralProduct) => {
    const isKnownCat = categories.includes(p.category);
    setForm({
      id: p.id,
      code: p.code,
      name: p.name,
      category: isKnownCat ? p.category : '__custom__',
      customCategory: isKnownCat ? '' : p.category,
      variant: p.variant || '',
      price: p.price,
      cost: p.cost,
      stock: p.stock,
      minStock: p.minStock || 5,
      notes: p.notes || '',
      showInCatalog: Boolean(p.showInCatalog),
      photoId: p.photoId || null,
      photoPreview: null
    });
    setShowModal(true);
  };

  const handlePhotoSelected = async (file: File | undefined) => {
    if (!file) return;
    setSavingPhoto(true);
    try {
      const dataUrl = await compressImage(file, 1000, 0.88, false);
      const pid = `prd_img_${uid()}`;
      await savePhoto(pid, dataUrl, 0);
      void uploadPhotoNow(pid, dataUrl);
      notifyPhotos();
      setForm((prev) => ({ ...prev, photoId: pid, photoPreview: dataUrl }));
      toast('Foto del producto cargada');
    } catch (e) {
      toast((e as Error).message || 'No se pudo cargar la foto', 'error');
    } finally {
      setSavingPhoto(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  };

  const handleSaveProduct = () => {
    const cleanName = form.name.trim();
    if (!cleanName) return toast('Escribe el nombre del producto', 'error');
    const resolvedCategory =
      form.category === '__custom__'
        ? form.customCategory.trim() || 'Otros'
        : form.category.trim() || 'Otros';

    if (form.id) {
      updateGeneralProduct(form.id, {
        code: form.code.trim().toUpperCase() || undefined,
        name: cleanName,
        category: resolvedCategory,
        variant: form.variant.trim() || undefined,
        price: form.price,
        cost: form.cost,
        stock: form.stock,
        minStock: Math.max(1, form.minStock || 5),
        photoId: form.photoId,
        notes: form.notes.trim(),
        showInCatalog: form.showInCatalog
      });
      toast(`Producto "${cleanName}" actualizado`);
    } else {
      const created = addGeneralProduct({
        code: form.code.trim().toUpperCase() || undefined,
        name: cleanName,
        category: resolvedCategory,
        variant: form.variant.trim() || undefined,
        price: form.price,
        cost: form.cost,
        stock: form.stock,
        minStock: Math.max(1, form.minStock || 5),
        photoId: form.photoId,
        notes: form.notes.trim(),
        showInCatalog: form.showInCatalog
      });
      toast(`Producto "${created.name}" (${created.code}) creado`);
    }
    setShowModal(false);
  };

  const openQuickSell = (p: GeneralProduct) => {
    setSellingProduct(p);
    setSellQty(1);
    setSellPrice(p.price);
    setSellCustomer('Consumidor Final');
    setSellPhone('');
    setSellMethod(
      settings.paymentMethods.find((m) => !m.toLowerCase().includes('pendiente')) ||
        settings.paymentMethods[0] ||
        'Efectivo'
    );
  };

  const handleConfirmQuickSell = () => {
    if (!sellingProduct) return;
    const order = sellGeneralProductQuick({
      productId: sellingProduct.id,
      qty: sellQty,
      unitPrice: sellPrice,
      customerName: sellCustomer,
      customerPhone: sellPhone,
      paymentMethod: sellMethod
    });
    if (order) {
      toast(`✅ Venta ${folioLabel(order.folio)} registrada (${money(order.total)})`);
    }
    setSellingProduct(null);
  };

  return (
    <div className="space-y-3">
      {/* Encabezado y separación clara respecto al Catálogo 3D de Camisas */}
      <div className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">
              🎁 Otros Productos (Inventario General)
            </h2>
            <p className="text-xs text-slate-500">
              Gorras, tazas, termos, sudaderas y regalos separados de las camisas en blanco.{' '}
              <strong>No se mezclan en el maniquí 3D</strong>; solo se muestran en la pestaña "Más Productos" de #tienda si tú activas el botón Web.
            </p>
          </div>
          <button
            type="button"
            onClick={openNewModal}
            className="btn-primary px-4 py-2 text-xs"
          >
            + Nuevo Producto
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-2xl border border-slate-200 bg-slate-50/80 px-3 py-2">
            <div className="text-[10px] font-bold uppercase text-slate-500">Referencias</div>
            <div className="text-lg font-black text-slate-900">{products.length}</div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-slate-50/80 px-3 py-2">
            <div className="text-[10px] font-bold uppercase text-slate-500">Unidades en Stock</div>
            <div className="text-lg font-black text-emerald-700">{totalUnits} uds</div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-slate-50/80 px-3 py-2">
            <div className="text-[10px] font-bold uppercase text-slate-500">En #tienda Web</div>
            <div className="text-lg font-black text-indigo-700">
              {webVisibleCount}
              {lowCount > 0 && (
                <span className="ml-1.5 text-[11px] font-extrabold text-amber-700">
                  · ⚠️ {lowCount} bajo
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <input
            className="input min-w-[200px] flex-1"
            placeholder="Buscar producto por nombre, SKU, categoría o variante..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setCatFilter('all')}
            className={`rounded-full px-3 py-1 text-xs font-bold transition ${
              catFilter === 'all'
                ? 'bg-slate-900 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Todas ({products.length})
          </button>
          {categories
            .filter((cat) => products.some((p) => p.category === cat))
            .map((cat) => {
              const cnt = products.filter((p) => p.category === cat).length;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCatFilter(cat)}
                  className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                    catFilter === cat
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {categoryEmoji(cat)} {cat} ({cnt})
                </button>
              );
            })}
        </div>
      </div>

      {/* Lista de productos */}
      {filtered.length === 0 ? (
        <div className="card space-y-3 text-center">
          <Empty
            icon="🎁"
            text={
              products.length === 0
                ? 'Aún no tienes otros productos registrados (gorras, tazas, termos, regalos...)'
                : 'Ningún producto coincide con tu búsqueda'
            }
          />
          {products.length === 0 && (
            <div className="flex justify-center">
              <button type="button" onClick={openNewModal} className="btn-primary px-5 py-2.5 text-xs">
                ➕ Agregar mi primer producto
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filtered.map((p) => {
            const isLow = p.stock > 0 && p.stock <= Math.max(1, p.minStock || 5);
            const isNeg = p.stock < 0;
            const margin = p.price - p.cost;
            return (
              <div
                key={p.id}
                className={`card space-y-3 ${
                  isNeg
                    ? 'border-rose-200 bg-rose-50/25'
                    : isLow
                    ? 'border-amber-200 bg-amber-50/25'
                    : ''
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <ProductThumb product={p} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                          {p.code}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                          {p.category}
                        </span>
                        {p.variant && (
                          <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-800">
                            {p.variant}
                          </span>
                        )}
                      </div>
                      <h3 className="mt-1 truncate text-sm font-extrabold text-slate-900">
                        {p.name}
                      </h3>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <span>Costo: {money(p.cost)}</span>
                        {margin > 0 && (
                          <span className="font-semibold text-emerald-700">
                            Ganancia: {money(margin)}
                          </span>
                        )}
                      </div>
                      {p.notes && (
                        <p className="mt-0.5 truncate text-[11px] text-slate-400">{p.notes}</p>
                      )}
                    </div>
                  </div>

                  <div className="shrink-0 text-right">
                    <div className="text-base font-black text-slate-900">{money(p.price)}</div>
                    <span
                      className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-xs font-extrabold ${
                        isNeg
                          ? 'bg-rose-100 text-rose-800'
                          : p.stock === 0
                          ? 'bg-slate-100 text-slate-500'
                          : isLow
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {isNeg ? `Por cubrir: ${p.stock}` : `${p.stock} uds`}
                    </span>
                  </div>
                </div>

                {/* Controles rápidos: stock +/- , visibilidad en tienda web, editar y vender */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => adjustGeneralProductStock(p.id, -1)}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-black text-slate-700 hover:bg-slate-100"
                      title="Restar 1 unidad"
                    >
                      −1
                    </button>
                    <button
                      type="button"
                      onClick={() => adjustGeneralProductStock(p.id, 1)}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-black text-slate-700 hover:bg-slate-100"
                      title="Sumar 1 unidad"
                    >
                      +1
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const nextVis = !p.showInCatalog;
                        updateGeneralProduct(p.id, { showInCatalog: nextVis });
                        toast(
                          nextVis
                            ? `🌐 "${p.name}" activado en #tienda (pestaña Otros Productos)`
                            : `🔒 "${p.name}" oculto de #tienda (solo POS interno)`
                        );
                      }}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                        p.showInCatalog
                          ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100'
                          : 'border border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                      }`}
                      title="Controla si este producto aparece en la pestaña 'Más Productos' de #tienda"
                    >
                      {p.showInCatalog ? '🌐 En #tienda' : '🔒 Solo POS'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(p)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      ✏️
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(p)}
                      className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 hover:bg-rose-100"
                    >
                      🗑️
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => openQuickSell(p)}
                    className="rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-emerald-700 active:scale-95"
                  >
                    ⚡ Vender
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Crear / Editar Producto */}
      <Modal
        open={showModal}
        onClose={() => setShowModal(false)}
        title={form.id ? `Editar Producto · ${form.code}` : 'Nuevo Producto (Inventario General)'}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-ghost" onClick={() => setShowModal(false)}>
              Cancelar
            </button>
            <button type="button" className="btn-primary" onClick={handleSaveProduct}>
              {form.id ? 'Guardar Cambios' : 'Crear Producto'}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          {/* Foto del producto */}
          <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handlePhotoSelected(e.target.files?.[0])}
            />
            {form.photoPreview ? (
              <img
                src={form.photoPreview}
                alt="Preview"
                className="h-16 w-16 rounded-xl border border-slate-200 object-cover"
              />
            ) : form.photoId ? (
              <ExistingPhotoPreview photoId={form.photoId} />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white text-2xl">
                {categoryEmoji(form.category)}
              </div>
            )}
            <div className="flex-1 space-y-1">
              <div className="text-xs font-bold text-slate-800">Foto del producto (opcional)</div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={savingPhoto}
                  onClick={() => photoInputRef.current?.click()}
                  className="rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingPhoto ? 'Subiendo...' : form.photoId ? '📷 Cambiar foto' : '📷 Subir foto'}
                </button>
                {form.photoId && (
                  <button
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, photoId: null, photoPreview: null }))}
                    className="rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-bold text-rose-700"
                  >
                    Quitar
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="label">Nombre del producto *</label>
              <input
                className="input"
                placeholder="Ej. Gorra Trucker Negra, Taza 11oz Mágica, Termo 20oz..."
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <div>
              <label className="label">Código / SKU</label>
              <input
                className="input font-mono"
                placeholder="Auto (PRD-001)"
                value={form.code}
                onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Categoría</label>
              <select
                className="input"
                value={form.category}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {categoryEmoji(cat)} {cat}
                  </option>
                ))}
                <option value="__custom__">+ Otra categoría...</option>
              </select>
              {form.category === '__custom__' && (
                <input
                  className="input mt-2"
                  placeholder="Escribe el nombre de la categoría"
                  value={form.customCategory}
                  onChange={(e) => setForm((f) => ({ ...f, customCategory: e.target.value }))}
                />
              )}
            </div>
            <div>
              <label className="label">Presentación / Color (opcional)</label>
              <input
                className="input"
                placeholder="Ej. Negro, 11oz, 20oz, Única"
                value={form.variant}
                onChange={(e) => setForm((f) => ({ ...f, variant: e.target.value }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Precio de Venta (L) *</label>
              <MoneyInput
                value={form.price}
                onChange={(c) => c !== null && setForm((f) => ({ ...f, price: c }))}
              />
            </div>
            <div>
              <label className="label">Costo Unitario (L)</label>
              <MoneyInput
                value={form.cost}
                onChange={(c) => c !== null && setForm((f) => ({ ...f, cost: c }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Existencia Actual</label>
              <input
                type="number"
                className="input font-bold"
                value={form.stock}
                onChange={(e) => setForm((f) => ({ ...f, stock: Math.trunc(Number(e.target.value) || 0) }))}
              />
            </div>
            <div>
              <label className="label">Alerta Stock Bajo</label>
              <input
                type="number"
                min={1}
                className="input"
                value={form.minStock}
                onChange={(e) =>
                  setForm((f) => ({ ...f, minStock: Math.max(1, Math.trunc(Number(e.target.value) || 5)) }))
                }
              />
            </div>
          </div>

          <div>
            <label className="label">Descripción / Notas</label>
            <input
              className="input"
              placeholder="Ej. Incluye caja de regalo o estampado DTF / Sublimación"
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-3">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-indigo-300 text-indigo-600"
              checked={form.showInCatalog}
              onChange={(e) => setForm((f) => ({ ...f, showInCatalog: e.target.checked }))}
            />
            <span className="text-xs text-indigo-950">
              <strong>🌐 Mostrar en Tienda Web (#tienda)</strong>
              <span className="block text-[11px] font-medium text-indigo-800/80">
                Aparecerá en una pestaña aparte "🎁 Otros Productos" con su foto real, sin mezclarse con el catálogo 3D de camisas.
              </span>
            </span>
          </label>
        </div>
      </Modal>

      {/* Modal Venta Rápida de Mostrador */}
      <Modal
        open={Boolean(sellingProduct)}
        onClose={() => setSellingProduct(null)}
        title={sellingProduct ? `Venta Rápida · ${sellingProduct.name}` : ''}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-ghost" onClick={() => setSellingProduct(null)}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn-success"
              onClick={handleConfirmQuickSell}
            >
              ✅ Cobrar {money(sellQty * sellPrice)}
            </button>
          </div>
        }
      >
        {sellingProduct && (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 p-3">
              <div>
                <div className="text-sm font-extrabold text-slate-900">{sellingProduct.name}</div>
                <div className="text-xs text-slate-500">
                  {sellingProduct.category} · {sellingProduct.code} · Stock actual: {sellingProduct.stock} uds
                </div>
              </div>
              <Stepper value={sellQty} min={1} onCommit={setSellQty} ariaLabel="Cantidad a vender" />
            </div>

            <div>
              <label className="label">Precio unitario (L)</label>
              <MoneyInput value={sellPrice} onChange={(c) => c !== null && setSellPrice(c)} />
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label className="label">Cliente</label>
                <input
                  className="input"
                  value={sellCustomer}
                  onChange={(e) => setSellCustomer(e.target.value)}
                />
              </div>
              <div>
                <label className="label">Teléfono (opcional)</label>
                <input
                  className="input"
                  value={sellPhone}
                  onChange={(e) => setSellPhone(e.target.value)}
                  placeholder="+504 ..."
                />
              </div>
            </div>

            <div>
              <label className="label">Método de pago</label>
              <select
                className="input"
                value={sellMethod}
                onChange={(e) => setSellMethod(e.target.value)}
              >
                {settings.paymentMethods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </Modal>

      <Confirm
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title="Eliminar producto"
        text={
          confirmDelete
            ? `¿Eliminar "${confirmDelete.name}" (${confirmDelete.code}) del inventario de Otros Productos? Los pedidos anteriores conservarán su historial.`
            : ''
        }
        confirmLabel="Sí, eliminar"
        danger
        onConfirm={() => {
          if (!confirmDelete) return;
          deleteGeneralProduct(confirmDelete.id);
          toast(`Producto "${confirmDelete.name}" eliminado`);
          setConfirmDelete(null);
        }}
      />
    </div>
  );
}

function ExistingPhotoPreview({ photoId }: { photoId: string }) {
  const src = usePhoto(photoId);
  if (!src) {
    return (
      <div className="flex h-16 w-16 items-center justify-center rounded-xl border border-slate-200 bg-white text-xl">
        📦
      </div>
    );
  }
  return (
    <img
      src={src}
      alt="Producto"
      className="h-16 w-16 rounded-xl border border-slate-200 object-cover"
    />
  );
}
