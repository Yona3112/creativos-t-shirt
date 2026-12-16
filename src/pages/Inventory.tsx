import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppState, useStock } from '../lib/store';
import { activeBrands, activeProducts, brandColors, lowColorStockList, negativeStockList, normalPrice, parseVKey, skuOf, vkey } from '../lib/inventory';
import { printDailyComparisonReport, printInventoryReport, printStockEntryReport } from '../lib/printReports';
import {
  addBrand,
  addReadyMadeShirt,
  createStockCount,
  createStockEntry,
  deleteBrand,
  deleteColor,
  purgeGarbageData,
  reconcileBackorderStock,
  removeReadyMadeShirt,
  sellReadyMadeShirt,
  setStockAbsolute,
  updateBrand,
  updateColor,
  updateReadyMadeShirt,
  voidStockEntry
} from '../lib/actions';
import { folioLabel } from '../lib/ids';
import { fromCents, money, toCents } from '../lib/money';
import { dayKey, fmtDateTime, startOfDayTs } from '../lib/time';
import { Confirm, Empty, Modal, Stepper, toast } from '../components/ui';
import { ColorSwatchPicker } from '../components/Shirt';
import { NewColorModal } from '../components/NewColorModal';
import { GeneralProductsPanel } from '../components/GeneralProductsPanel';
import { BASE_COLORS, QUICK_PALETTE } from '../lib/seed';
import type { Brand, Color, ReadyMadeShirt, StockEntry } from '../lib/types';

export default function Inventory() {
  const state = useAppState();
  const stockInfo = useStock();
  const { stock } = stockInfo;
  const { settings } = state;
  const brands = activeBrands(state);
  const lowThreshold = Math.max(1, settings.lowStock || 10);

  const [view, setView] = useState<'matriz' | 'ingresos' | 'tarjetas' | 'estampadas' | 'productos'>('matriz');
  const [ingresoTab, setIngresoTab] = useState<'nuevo' | 'cuadre' | 'historial'>('nuevo');
  const [entryDay, setEntryDay] = useState(() => dayKey());
  const [entryNote, setEntryNote] = useState('');
  const [entryDraft, setEntryDraft] = useState<Record<string, number>>({});
  const [countDraft, setCountDraft] = useState<Record<string, string>>({});

  const [query, setQuery] = useState('');
  const [brandFilter, setBrandFilter] = useState('all');
  const [colorFilter, setColorFilter] = useState('all');
  const [sizeFilter, setSizeFilter] = useState('all');

  const lowColors = useMemo(() => lowColorStockList(state, stockInfo), [state, stockInfo]);
  const negativeVariants = useMemo(() => negativeStockList(state, stockInfo), [state, stockInfo]);
  const totalNeededUnits = useMemo(
    () => negativeVariants.reduce((s, v) => s + v.needed, 0),
    [negativeVariants]
  );

  useEffect(() => {
    reconcileBackorderStock();
  }, []);

  const activeEntries = useMemo(
    () =>
      (state.stockEntries || [])
        .filter((e) => !e.deleted)
        .toSorted((a, b) => b.createdAt - a.createdAt),
    [state.stockEntries]
  );

  // Resumen del día seleccionado: saldo real antes del día + entradas/salidas exactas del día
  const dailyComparison = useMemo(() => {
    const dayStart = startOfDayTs(entryDay);
    const dayEnd = dayStart + 86400000 - 1;
    const beforeByKey = new Map<string, number>();
    const inByKey = new Map<string, number>();
    const outByKey = new Map<string, number>();

    for (const m of state.movements) {
      if (m.at < dayStart) {
        beforeByKey.set(m.key, (beforeByKey.get(m.key) || 0) + m.delta);
      } else if (m.at <= dayEnd) {
        if (m.delta > 0) {
          inByKey.set(m.key, (inByKey.get(m.key) || 0) + m.delta);
        } else if (m.delta < 0) {
          outByKey.set(m.key, (outByKey.get(m.key) || 0) + Math.abs(m.delta));
        }
      }
    }

    return { beforeByKey, inByKey, outByKey };
  }, [state.movements, entryDay]);

  const [confirmVoidEntry, setConfirmVoidEntry] = useState<StockEntry | null>(null);

  // Modales de Color (Crear / Editar / Eliminar)
  const [showNewColor, setShowNewColor] = useState(false);
  const [newColorBrandId, setNewColorBrandId] = useState<string | undefined>(undefined);
  const [editingColor, setEditingColor] = useState<Color | null>(null);
  const [editColorName, setEditColorName] = useState('');
  const [editColorHex, setEditColorHex] = useState('#1A1A1C');
  const [editColorCode, setEditColorCode] = useState('');
  const [confirmDeleteColor, setConfirmDeleteColor] = useState<Color | null>(null);

  // Modales de Marca (Crear / Editar / Eliminar)
  const [showNewBrand, setShowNewBrand] = useState(false);
  const [newBrandName, setNewBrandName] = useState('');
  const [newBrandCode, setNewBrandCode] = useState('');
  const [newBrandSeedColors, setNewBrandSeedColors] = useState(true);
  const [editingBrand, setEditingBrand] = useState<Brand | null>(null);
  const [editBrandName, setEditBrandName] = useState('');
  const [editBrandCode, setEditBrandCode] = useState('');
  const [editBrandCost, setEditBrandCost] = useState('');
  const [editBrandPrice, setEditBrandPrice] = useState('');
  const [confirmDeleteBrand, setConfirmDeleteBrand] = useState<Brand | null>(null);

  // Modales de Prenda Ya Estampada (Crear / Editar)
  const [showReadyModal, setShowReadyModal] = useState(false);
  const [editingReady, setEditingReady] = useState<ReadyMadeShirt | null>(null);
  const [rmBrandId, setRmBrandId] = useState('');
  const [rmColorId, setRmColorId] = useState('');
  const [rmSize, setRmSize] = useState('M');
  const [rmDesignName, setRmDesignName] = useState('');
  const [rmPrice, setRmPrice] = useState('350');
  const [rmQty, setRmQty] = useState('1');
  const [rmNotes, setRmNotes] = useState('');

  // Modal de Venta directa de Prenda Ya Estampada
  const [sellingReady, setSellingReady] = useState<ReadyMadeShirt | null>(null);
  const [sellRmQty, setSellRmQty] = useState(1);
  const [sellRmPrice, setSellRmPrice] = useState('');
  const [sellRmCustomer, setSellRmCustomer] = useState('Consumidor Final');
  const [sellRmPhone, setSellRmPhone] = useState('');
  const [sellRmPayment, setSellRmPayment] = useState('');

  const colorNames = useMemo(() => {
    const names = new Set<string>();
    for (const b of brands) {
      for (const c of brandColors(state, b.id)) names.add(c.name);
    }
    return Array.from(names);
  }, [brands, state]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out: {
      brand: (typeof brands)[number];
      color: ReturnType<typeof brandColors>[number];
      sizes: string[];
    }[] = [];

    for (const brand of brands) {
      if (brandFilter !== 'all' && brand.id !== brandFilter) continue;
      for (const color of brandColors(state, brand.id)) {
        if (colorFilter !== 'all' && color.name !== colorFilter) continue;
        const sizes = settings.sizes.filter((sz) => {
          if (sizeFilter !== 'all' && sz !== sizeFilter) return false;
          if (!q) return true;
          const sku = skuOf(brand, color, sz).toLowerCase();
          return (
            brand.name.toLowerCase().includes(q) ||
            brand.code.toLowerCase().includes(q) ||
            color.name.toLowerCase().includes(q) ||
            sku.includes(q)
          );
        });
        if (sizes.length > 0) out.push({ brand, color, sizes });
      }
    }
    return out;
  }, [brands, state, settings.sizes, query, brandFilter, colorFilter, sizeFilter]);

  const visibleSizes = useMemo(
    () => (sizeFilter === 'all' ? settings.sizes : settings.sizes.filter((s) => s === sizeFilter)),
    [settings.sizes, sizeFilter]
  );

  const totalUnits = useMemo(() => {
    let sum = 0;
    for (const r of rows) {
      for (const sz of r.sizes) {
        const val = stock.get(vkey(r.brand.id, r.color.id, sz)) || 0;
        if (val > 0) sum += val;
      }
    }
    return sum;
  }, [rows, stock]);

  const readyMadeList = (state.readyMadeStock || []).filter((r) => !r.deleted && r.qty > 0);
  const readyMadeCount = readyMadeList.reduce((sum, r) => sum + r.qty, 0);
  const productsList = useMemo(() => activeProducts(state), [state]);
  const productsTotalUnits = useMemo(
    () => productsList.reduce((sum, p) => sum + Math.max(0, p.stock), 0),
    [productsList]
  );

  const openEditColorModal = (c: Color) => {
    setEditingColor(c);
    setEditColorName(c.name);
    setEditColorHex(c.hex);
    setEditColorCode(c.code || '');
  };

  const handleSaveEditColor = () => {
    if (!editingColor) return;
    if (!editColorName.trim()) return toast('Escribe un nombre para el color', 'error');
    const cleanHex = editColorHex.trim().startsWith('#') ? editColorHex.trim().toUpperCase() : `#${editColorHex.trim().toUpperCase()}`;
    updateColor(editingColor.id, {
      name: editColorName.trim(),
      hex: cleanHex,
      ...(editColorCode.trim() ? { code: editColorCode.trim().toUpperCase().slice(0, 4) } : {})
    });
    toast(`Color "${editColorName.trim()}" actualizado`, 'ok');
    setEditingColor(null);
  };

  const openEditBrandModal = (b: Brand) => {
    setEditingBrand(b);
    setEditBrandName(b.name);
    setEditBrandCode(b.code);
    setEditBrandCost(String(fromCents(b.cost)));
    setEditBrandPrice(b.priceOverride === null ? '' : String(fromCents(b.priceOverride)));
  };

  const handleSaveEditBrand = () => {
    if (!editingBrand) return;
    if (!editBrandName.trim()) return toast('Escribe el nombre de la marca', 'error');
    updateBrand(editingBrand.id, {
      name: editBrandName.trim(),
      code: editBrandCode.trim().toUpperCase().slice(0, 4) || editingBrand.code,
      cost: toCents(editBrandCost),
      priceOverride: editBrandPrice.trim() === '' ? null : toCents(editBrandPrice)
    });
    toast(`Marca "${editBrandName.trim()}" actualizada`, 'ok');
    setEditingBrand(null);
  };

  const handleCreateBrand = () => {
    if (!newBrandName.trim()) return toast('Escribe el nombre de la marca', 'error');
    const id = addBrand(newBrandName, newBrandCode, newBrandSeedColors);
    if (!id) return toast('Esa marca o código ya existe', 'error');
    toast(`Marca "${newBrandName.trim()}" creada`, 'ok');
    setNewBrandName('');
    setNewBrandCode('');
    setShowNewBrand(false);
    setBrandFilter(id);
  };

  const openNewReadyModal = () => {
    const defaultBrand = brands[0];
    const defaultColors = defaultBrand ? brandColors(state, defaultBrand.id) : [];
    setEditingReady(null);
    setRmBrandId(defaultBrand?.id || '');
    setRmColorId(defaultColors[0]?.id || '');
    setRmSize(settings.sizes.includes('M') ? 'M' : settings.sizes[0] || 'M');
    setRmDesignName('');
    setRmPrice(String(fromCents(settings.priceCustom || 35000)));
    setRmQty('1');
    setRmNotes('');
    setShowReadyModal(true);
  };

  const openEditReadyModal = (r: ReadyMadeShirt) => {
    setEditingReady(r);
    setRmBrandId(r.brandId);
    setRmColorId(r.colorId);
    setRmSize(r.size);
    setRmDesignName(r.designName);
    setRmPrice(String(fromCents(r.price)));
    setRmQty(String(r.qty));
    setRmNotes(r.notes || '');
    setShowReadyModal(true);
  };

  const handleSaveReadyMade = () => {
    const qtyNum = Math.max(1, Math.floor(Number(rmQty) || 1));
    const priceCents = toCents(rmPrice);
    const brand = brands.find((b) => b.id === rmBrandId) || brands[0];
    const bColors = brand ? brandColors(state, brand.id) : [];
    const color = bColors.find((c) => c.id === rmColorId) || bColors[0];
    const designLabel = rmDesignName.trim() || 'Diseño Personalizado';

    if (editingReady) {
      updateReadyMadeShirt(editingReady.id, {
        brandId: brand?.id || editingReady.brandId,
        brandName: brand?.name || editingReady.brandName,
        colorId: color?.id || editingReady.colorId,
        colorName: color?.name || editingReady.colorName,
        colorHex: color?.hex || editingReady.colorHex,
        size: rmSize,
        designName: designLabel,
        price: priceCents,
        qty: qtyNum,
        notes: rmNotes.trim()
      });
      toast('Prenda estampada actualizada', 'ok');
    } else {
      addReadyMadeShirt({
        brandId: brand?.id || '',
        brandName: brand?.name || 'Marca',
        colorId: color?.id || '',
        colorName: color?.name || 'Color',
        colorHex: color?.hex || '#1A1A1C',
        size: rmSize,
        designName: designLabel,
        designCode: null,
        photoId: null,
        placement: 'back',
        price: priceCents,
        qty: qtyNum,
        notes: rmNotes.trim() || 'Agregada manualmente en inventario'
      });
      toast('Prenda ya estampada agregada al stock', 'ok');
    }
    setShowReadyModal(false);
  };

  const openSellReadyModal = (r: ReadyMadeShirt) => {
    setSellingReady(r);
    setSellRmQty(1);
    setSellRmPrice(String(fromCents(r.price)));
    setSellRmCustomer('Consumidor Final');
    setSellRmPhone('');
    setSellRmPayment(settings.paymentMethods[0] || 'Efectivo');
  };

  const handleConfirmSellReady = () => {
    if (!sellingReady) return;
    const customer = sellRmCustomer.trim() || 'Consumidor Final';
    const isConsumidorFinal =
      customer.toLowerCase().includes('consumidor final') ||
      customer.toLowerCase() === 'mostrador';
    const rawDigits = sellRmPhone.replace(/\D/g, '');
    const localDigits = rawDigits.startsWith('504') && rawDigits.length >= 11 ? rawDigits.slice(3) : rawDigits;
    if (!isConsumidorFinal && localDigits.length < 8) {
      return toast('Ingresa un teléfono de al menos 8 dígitos o usa "Consumidor Final"', 'error');
    }
    const normalizedPhone =
      localDigits.length >= 8
        ? rawDigits.startsWith('504') || localDigits.length === 8
          ? `+504 ${localDigits}`
          : `+${rawDigits}`
        : '';

    const unitPrice = toCents(sellRmPrice);
    if (unitPrice <= 0) {
      return toast('Ingresa un precio de venta mayor a 0', 'error');
    }

    const order = sellReadyMadeShirt({
      readyMadeId: sellingReady.id,
      qty: sellRmQty,
      unitPrice,
      customerName: customer,
      customerPhone: normalizedPhone,
      paymentMethod: sellRmPayment || settings.paymentMethods[0] || 'Efectivo'
    });
    setSellingReady(null);
    if (order) {
      toast(`Venta registrada · ${folioLabel(order.folio)} (${money(order.total)})`, 'ok');
    }
  };

  const selectedBrandObj = brandFilter !== 'all' ? brands.find((b) => b.id === brandFilter) : null;

  const draftTotalUnits = useMemo(
    () => Object.values(entryDraft).reduce((s, n) => s + (n > 0 ? n : 0), 0),
    [entryDraft]
  );

  const isCuadreToday = entryDay === dayKey();

  const handleSaveStockEntry = () => {
    const items = Object.entries(entryDraft)
      .filter(([, qty]) => qty > 0)
      .map(([key, qty]) => ({ key, qty }));
    if (items.length === 0) {
      toast('Ingresa al menos 1 camisa nueva en alguna talla', 'error');
      return;
    }
    const entryTs = isCuadreToday ? undefined : startOfDayTs(entryDay) + 12 * 3600000;
    const created = createStockEntry(
      items,
      entryNote.trim() || `Ingreso del día ${entryDay}`,
      entryTs
    );
    if (created) {
      const addedUnits = created.lines.reduce((s, l) => s + l.qty, 0);
      setEntryDraft({});
      setEntryNote('');
      setIngresoTab('cuadre');
      toast(
        `Ingreso ${created.folio} guardado (+${addedUnits} camisas)`,
        'ok'
      );
    }
  };

  const handleSavePhysicalCount = () => {
    if (!isCuadreToday) {
      toast(`Para aplicar el cuadre físico cambia la fecha a hoy (${dayKey()})`, 'info');
      return;
    }
    const counts: { key: string; counted: number }[] = [];
    for (const [key, raw] of Object.entries(countDraft)) {
      if (raw.trim() === '') continue;
      const num = Math.max(0, Math.floor(Number(raw) || 0));
      counts.push({ key, counted: num });
    }
    if (counts.length === 0) {
      toast('Escribe el conteo físico en al menos una talla para cuadrar', 'error');
      return;
    }
    const created = createStockCount(
      counts,
      entryNote.trim() || `Cuadre físico ${entryDay}`
    );
    if (created) {
      setCountDraft({});
      toast(`Cuadre ${created.folio} aplicado al inventario`, 'ok');
    } else {
      toast('Todo cuadra exactamente con el sistema (0 diferencias)', 'ok');
      setCountDraft({});
    }
  };

  return (
    <div className="space-y-4">
      <div className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid flex-1 grid-cols-2 gap-1.5 sm:grid-cols-5">
            <button
              className={`chip ${view === 'matriz' ? 'chip-on' : 'chip-off'}`}
              onClick={() => setView('matriz')}
            >
              Matriz
            </button>
            <button
              className={`chip ${view === 'ingresos' ? 'chip-on' : 'chip-off'}`}
              onClick={() => setView('ingresos')}
            >
              Ingresos y Cuadre
            </button>
            <button
              className={`chip ${view === 'tarjetas' ? 'chip-on' : 'chip-off'}`}
              onClick={() => setView('tarjetas')}
            >
              Tarjetas
            </button>
            <button
              className={`chip ${view === 'estampadas' ? 'chip-on' : 'chip-off'}`}
              onClick={() => setView('estampadas')}
            >
              Estampadas ({readyMadeCount})
            </button>
            <button
              className={`chip ${view === 'productos' ? 'chip-on' : 'chip-off'}`}
              onClick={() => setView('productos')}
            >
              🎁 Productos ({productsList.length})
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {totalNeededUnits > 0 && view !== 'estampadas' && view !== 'productos' && (
              <button
                type="button"
                onClick={() => {
                  setView('ingresos');
                  setIngresoTab('nuevo');
                }}
                className="rounded-xl bg-rose-600 px-3 py-2 text-xs font-extrabold text-white shadow-sm transition hover:bg-rose-700"
                title="Camisas facturadas por pedido pendientes de ingresar"
              >
                Por cubrir: −{totalNeededUnits} uds
              </button>
            )}
            <div className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white">
              {view === 'estampadas'
                ? `Estampadas: ${readyMadeCount} uds`
                : view === 'productos'
                  ? `Productos: ${productsTotalUnits} uds`
                  : `Stock disp.: ${totalUnits} uds`}
            </div>
          </div>
        </div>

        {/* Barra de acciones limpia */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className="btn-soft px-3 py-1.5 text-xs font-semibold text-slate-900"
              onClick={() =>
                printInventoryReport(state, {
                  brandFilter,
                  colorFilter
                })
              }
            >
              🖨️ Imprimir
            </button>
            {view !== 'productos' ? (
              <>
                <button
                  type="button"
                  className="btn-primary px-3 py-1.5 text-xs"
                  onClick={() => {
                    setNewColorBrandId(brandFilter !== 'all' ? brandFilter : brands[0]?.id);
                    setShowNewColor(true);
                  }}
                >
                  + Color
                </button>
                <button
                  type="button"
                  className="btn-ghost px-3 py-1.5 text-xs"
                  onClick={() => setShowNewBrand(true)}
                >
                  + Marca
                </button>
                <button
                  type="button"
                  className="btn-ghost px-3 py-1.5 text-xs text-slate-600"
                  onClick={() => {
                    const res = purgeGarbageData();
                    const total =
                      res.removedBrands +
                      res.removedColors +
                      res.removedDesigns +
                      res.compactedMovements;
                    if (total > 0) {
                      toast(`Se optimizaron ${total} registros`, 'ok');
                    } else {
                      toast('Inventario optimizado', 'ok');
                    }
                  }}
                >
                  Optimizar
                </button>
                {selectedBrandObj && (
                  <button
                    type="button"
                    className="btn-ghost px-3 py-1.5 text-xs"
                    onClick={() => openEditBrandModal(selectedBrandObj)}
                  >
                    Editar {selectedBrandObj.name}
                  </button>
                )}
                {view === 'estampadas' && (
                  <button
                    type="button"
                    className="btn-amber px-3 py-1.5 text-xs"
                    onClick={openNewReadyModal}
                  >
                    + Estampada
                  </button>
                )}
              </>
            ) : (
              <span className="text-xs font-medium text-slate-500">
                Inventario independiente de gorras, tazas, termos y regalos · No se mezcla con el Catálogo 3D salvo que actives «En #tienda».
              </span>
            )}
          </div>
        </div>

        {/* Alerta de Camisas Facturadas por Pedido (En Negativo / Pendientes de Ingresar) */}
        {view !== 'productos' && negativeVariants.length > 0 && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50/80 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-extrabold text-rose-900">
                  📦 Camisas facturadas por pedido pendientes de cubrir (−{totalNeededUnits}{' '}
                  {totalNeededUnits === 1 ? 'unidad' : 'unidades'} en negativo)
                </div>
                <p className="mt-0.5 text-[11px] font-medium text-rose-800/90">
                  Al registrar tu ingreso de mercadería (ej. +10), las unidades en negativo se descuentan solas (−2 + 10 = 8 disponibles) para que tu inventario quede 100% cuadrado.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {view !== 'ingresos' || ingresoTab !== 'nuevo' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setView('ingresos');
                      setIngresoTab('nuevo');
                    }}
                    className="rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-rose-700"
                  >
                    Ir a Registrar Ingreso →
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      const next: Record<string, number> = { ...entryDraft };
                      for (const v of negativeVariants) {
                        next[v.key] = Math.max(next[v.key] || 0, v.needed);
                      }
                      setEntryDraft(next);
                      toast(`Se rellenaron +${totalNeededUnits} uds para cubrir los pedidos`, 'info');
                    }}
                    className="rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs font-bold text-rose-800 shadow-sm transition hover:bg-rose-100"
                  >
                    ⚡ Rellenar exactas para cubrir (+{totalNeededUnits})
                  </button>
                )}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {negativeVariants.map((v) => (
                <button
                  key={v.key}
                  type="button"
                  onClick={() => {
                    setBrandFilter(v.brand.id);
                    setColorFilter(v.color.name);
                    setView('ingresos');
                    setIngresoTab('nuevo');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 shadow-sm transition hover:border-rose-400"
                >
                  <span
                    className="h-3 w-3 shrink-0 rounded-full border border-black/20"
                    style={{ backgroundColor: v.color.hex }}
                  />
                  <span>{v.color.name}</span>
                  <span className="rounded bg-slate-900 px-1.5 py-0.2 text-[10px] font-bold text-white">
                    {v.size}
                  </span>
                  <span className="font-extrabold text-rose-600">{v.stock}</span>
                  <span className="text-[10px] text-rose-700">(faltan {v.needed})</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Alerta compacta de Colores por Agotarse (1 a 10 uds) */}
        {view !== 'productos' && lowColors.length > 0 && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-2.5">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-amber-900">
                ⚠️ Stock bajo (1–{lowThreshold} uds): {lowColors.length} color
                {lowColors.length === 1 ? '' : 'es'}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {lowColors.map((item) => {
                const activeSizes = item.sizesBreakdown
                  .map((s) => `${s.size}:${s.qty}`)
                  .join(' · ');
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setBrandFilter(item.brand.id);
                      setColorFilter(item.color.name);
                      setView('matriz');
                    }}
                    className="flex items-center gap-1.5 rounded-xl border border-amber-200 bg-white px-2.5 py-1 text-left text-xs transition hover:border-amber-400"
                  >
                    <span
                      className="h-3 w-3 shrink-0 rounded-full border border-black/20"
                      style={{ backgroundColor: item.color.hex }}
                    />
                    <span className="font-semibold text-slate-900">{item.color.name}</span>
                    <span className="font-bold text-amber-800">({item.totalStock})</span>
                    {activeSizes && <span className="text-[11px] text-slate-500">{activeSizes}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {view !== 'productos' && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <input
              className="input"
              placeholder="Buscar color o SKU..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />

            <select
              className="input px-2"
              value={brandFilter}
              onChange={(e) => setBrandFilter(e.target.value)}
              aria-label="Filtrar por marca"
            >
              <option value="all">Todas las marcas</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>

            <select
              className="input px-2"
              value={colorFilter}
              onChange={(e) => setColorFilter(e.target.value)}
              aria-label="Filtrar por color"
            >
              <option value="all">Todos los colores</option>
              {colorNames.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>

            <select
              className="input px-2"
              value={sizeFilter}
              onChange={(e) => setSizeFilter(e.target.value)}
              aria-label="Filtrar por talla"
            >
              <option value="all">Todas las tallas</option>
              {settings.sizes.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {view === 'productos' ? (
        <GeneralProductsPanel />
      ) : view === 'ingresos' ? (
        <div className="space-y-4">
          {/* Sub-barra de Ingresos y Cuadre */}
          <div className="card space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-full bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setIngresoTab('nuevo')}
                  className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                    ingresoTab === 'nuevo'
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  + Registrar Ingreso
                </button>
                <button
                  type="button"
                  onClick={() => setIngresoTab('cuadre')}
                  className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                    ingresoTab === 'cuadre'
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Comparar y Cuadrar
                </button>
                <button
                  type="button"
                  onClick={() => setIngresoTab('historial')}
                  className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                    ingresoTab === 'historial'
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Historial ({activeEntries.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  className="input w-auto py-1.5 text-xs"
                  value={entryDay}
                  onChange={(e) => setEntryDay(e.target.value || dayKey())}
                />
                {ingresoTab !== 'historial' && (
                  <input
                    className="input w-48 py-1.5 text-xs sm:w-64"
                    placeholder="Nota (ej. Lote proveedor)"
                    value={entryNote}
                    onChange={(e) => setEntryNote(e.target.value)}
                  />
                )}
              </div>
            </div>

            {ingresoTab === 'nuevo' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-50 px-3.5 py-2.5">
                  <div className="text-xs font-semibold text-slate-700">
                    Escribe solo las unidades que entraron hoy. El sistema guarda el lote aparte con lo que había antes y lo que quedó.
                  </div>
                  <div className="flex items-center gap-2">
                    {draftTotalUnits > 0 && (
                      <button
                        type="button"
                        onClick={() => setEntryDraft({})}
                        className="btn-ghost px-3 py-1.5 text-xs"
                      >
                        Limpiar
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleSaveStockEntry}
                      disabled={draftTotalUnits === 0}
                      className="btn-primary px-4 py-2 text-xs disabled:opacity-40"
                    >
                      Guardar Ingreso ({draftTotalUnits > 0 ? `+${draftTotalUnits} uds` : '0 uds'})
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase text-slate-600">
                        <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2.5">Color</th>
                        {visibleSizes.map((sz) => (
                          <th key={sz} className="px-2 py-2.5 text-center">
                            {sz}
                          </th>
                        ))}
                        <th className="px-3 py-2.5 text-right">+ Ingreso Hoy</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rows.map(({ brand, color }) => {
                        const rowAdded = visibleSizes.reduce(
                          (s, sz) => s + (entryDraft[vkey(brand.id, color.id, sz)] || 0),
                          0
                        );
                        return (
                          <tr key={`ing-${brand.id}-${color.id}`} className="hover:bg-slate-50/70">
                            <td className="sticky left-0 z-10 bg-white px-3 py-2">
                              <div className="flex items-center gap-2">
                                <span
                                  className="h-4 w-4 shrink-0 rounded-full border border-black/20"
                                  style={{ backgroundColor: color.hex }}
                                />
                                <div>
                                  <div className="font-bold text-slate-900">{color.name}</div>
                                  <div className="text-[11px] text-slate-400">{brand.name}</div>
                                </div>
                              </div>
                            </td>
                            {visibleSizes.map((sz) => {
                              const k = vkey(brand.id, color.id, sz);
                              const currentVal = stock.get(k) || 0;
                              const addVal = entryDraft[k] || 0;
                              return (
                                <td key={sz} className="px-1.5 py-2 text-center">
                                  <div className="inline-flex flex-col items-center">
                                    <input
                                      type="number"
                                      min={0}
                                      inputMode="numeric"
                                      placeholder="+0"
                                      value={addVal > 0 ? String(addVal) : ''}
                                      onChange={(e) => {
                                        const n = Math.max(0, Math.floor(Number(e.target.value) || 0));
                                        setEntryDraft((prev) => {
                                          const next = { ...prev };
                                          if (n > 0) next[k] = n;
                                          else delete next[k];
                                          return next;
                                        });
                                      }}
                                      className={`h-9 w-16 rounded-xl border text-center text-sm font-bold outline-none transition ${
                                        addVal > 0
                                          ? 'border-emerald-500 bg-emerald-50 text-emerald-900 ring-2 ring-emerald-500/20'
                                          : currentVal < 0
                                          ? 'border-rose-300 bg-rose-50/70 text-rose-900 focus:border-rose-600'
                                          : 'border-slate-200 bg-white text-slate-900 focus:border-slate-900'
                                      }`}
                                    />
                                    <span
                                      className={`mt-0.5 text-[10px] font-medium ${
                                        currentVal < 0 ? 'font-bold text-rose-600' : 'text-slate-400'
                                      }`}
                                    >
                                      Había: {currentVal}
                                      {currentVal < 0 && addVal === 0 ? ' (pedido)' : ''}
                                      {addVal > 0 ? (
                                        <strong
                                          className={
                                            currentVal + addVal < 0
                                              ? 'text-rose-600'
                                              : 'text-emerald-700'
                                          }
                                        >
                                          {' '}
                                          → Queda: {currentVal + addVal}
                                          {currentVal < 0
                                            ? currentVal + addVal >= 0
                                              ? ` (cubre ${Math.abs(currentVal)})`
                                              : ` (faltan ${Math.abs(currentVal + addVal)})`
                                            : ''}
                                        </strong>
                                      ) : null}
                                    </span>
                                  </div>
                                </td>
                              );
                            })}
                            <td className="px-3 py-2 text-right font-extrabold">
                              {rowAdded > 0 ? (
                                <span className="rounded-lg bg-emerald-100 px-2 py-1 text-xs text-emerald-900">
                                  +{rowAdded}
                                </span>
                              ) : (
                                <span className="text-xs text-slate-300">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {ingresoTab === 'cuadre' && (() => {
              let sumBefore = 0;
              let sumIn = 0;
              let sumOut = 0;
              let sumEnd = 0;
              const cuadreRows = rows.flatMap(({ brand, color }) =>
                visibleSizes.map((sz) => {
                  const k = vkey(brand.id, color.id, sz);
                  const currentVal = stock.get(k) || 0;
                  const hadBefore = dailyComparison.beforeByKey.get(k) || 0;
                  const inToday = dailyComparison.inByKey.get(k) || 0;
                  const outToday = dailyComparison.outByKey.get(k) || 0;
                  const endOfDayVal = hadBefore + inToday - outToday;
                  sumBefore += hadBefore;
                  sumIn += inToday;
                  sumOut += outToday;
                  sumEnd += isCuadreToday ? currentVal : endOfDayVal;
                  return { k, color, sz, currentVal, hadBefore, inToday, outToday, endOfDayVal };
                })
              );

              return (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-50 px-3.5 py-2.5">
                  <div className="text-xs font-semibold text-slate-700">
                    Comparación del día <strong>{entryDay}</strong>: verifica lo que había antes, lo que ingresó ese día, ventas y que cuadre con tu conteo físico (preserva pedidos en negativo).
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        printDailyComparisonReport(state, entryDay, cuadreRows, isCuadreToday)
                      }
                      className="btn-soft px-3 py-1.5 text-xs font-semibold"
                    >
                      🖨️ Imprimir Cuadre
                    </button>
                    {!isCuadreToday && (
                      <button
                        type="button"
                        onClick={() => setEntryDay(dayKey())}
                        className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
                      >
                        Ir a Hoy
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!isCuadreToday}
                      onClick={handleSavePhysicalCount}
                      className="btn-primary px-4 py-1.5 text-xs disabled:opacity-40"
                    >
                      Aplicar Cuadre Físico
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase text-slate-600">
                        <th className="px-3 py-2.5">Color</th>
                        <th className="px-2 py-2.5 text-center">Talla</th>
                        <th className="px-3 py-2.5 text-right">Había (Antes)</th>
                        <th className="px-3 py-2.5 text-right">+ Ingresó ({entryDay})</th>
                        <th className="px-3 py-2.5 text-right">− Salidas</th>
                        <th className="px-3 py-2.5 text-right">
                          {isCuadreToday ? '= Hay en Sistema' : `= Cierre (${entryDay})`}
                        </th>
                        <th className="px-3 py-2.5 text-center">Conteo Físico</th>
                        <th className="px-3 py-2.5 text-center">Cuadre</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {cuadreRows.map(({ k, color, sz, currentVal, hadBefore, inToday, outToday, endOfDayVal }) => {
                        const expectedPhysical = Math.max(0, currentVal);
                        const backorderQty = currentVal < 0 ? Math.abs(currentVal) : 0;
                        const rawCount = countDraft[k];
                        const countedVal =
                          rawCount !== undefined && rawCount.trim() !== ''
                            ? Math.max(0, Math.floor(Number(rawCount) || 0))
                            : expectedPhysical;
                        const diff = countedVal - expectedPhysical;

                        return (
                          <tr key={`cua-${k}`} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2">
                              <div className="flex items-center gap-2">
                                <span
                                  className="h-3.5 w-3.5 shrink-0 rounded-full border border-black/20"
                                  style={{ backgroundColor: color.hex }}
                                />
                                <span className="font-semibold text-slate-900">{color.name}</span>
                              </div>
                            </td>
                            <td className="px-2 py-2 text-center">
                              <span className="rounded-md bg-slate-900 px-2 py-0.5 text-xs font-bold text-white">
                                {sz}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right font-medium text-slate-600">
                              {hadBefore}
                            </td>
                            <td className="px-3 py-2 text-right font-bold text-emerald-700">
                              {inToday > 0 ? `+${inToday}` : '0'}
                            </td>
                            <td className="px-3 py-2 text-right font-medium text-rose-600">
                              {outToday > 0 ? `−${outToday}` : '0'}
                            </td>
                            <td className="px-3 py-2 text-right font-extrabold">
                              {isCuadreToday ? (
                                <span className={currentVal < 0 ? 'text-rose-600' : 'text-slate-900'}>
                                  {currentVal}
                                  {backorderQty > 0 && (
                                    <span className="block text-[10px] font-semibold text-rose-600">
                                      0 estante · {backorderQty} pedido
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <span className={endOfDayVal < 0 ? 'text-rose-600' : 'text-slate-900'}>
                                  {endOfDayVal}
                                  {endOfDayVal !== currentVal && (
                                    <span className="ml-1 text-[10px] font-medium text-slate-400">
                                      (hoy {currentVal})
                                    </span>
                                  )}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-center">
                              <input
                                type="number"
                                min={0}
                                inputMode="numeric"
                                disabled={!isCuadreToday}
                                placeholder={String(expectedPhysical)}
                                value={rawCount !== undefined ? rawCount : ''}
                                onChange={(e) =>
                                  setCountDraft((prev) => ({
                                    ...prev,
                                    [k]: e.target.value
                                  }))
                                }
                                className="h-8 w-20 rounded-xl border border-slate-200 bg-white text-center text-sm font-bold text-slate-900 outline-none focus:border-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
                              />
                            </td>
                            <td className="px-3 py-2 text-center">
                              {!isCuadreToday ? (
                                <span className="text-[11px] font-medium text-slate-400">Histórico</span>
                              ) : diff === 0 ? (
                                <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                                  {backorderQty > 0 ? `✓ Cuadra (−${backorderQty} ped.)` : '✓ Cuadra'}
                                </span>
                              ) : (
                                <span
                                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold ${
                                    diff > 0
                                      ? 'bg-sky-100 text-sky-900'
                                      : 'bg-rose-100 text-rose-900'
                                  }`}
                                >
                                  {diff > 0
                                    ? `+${diff} sobrante → ${currentVal + diff}`
                                    : `${diff} faltante → ${currentVal + diff}`}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-200 bg-slate-50 text-xs font-extrabold text-slate-900">
                        <td colSpan={2} className="px-3 py-2.5 uppercase">
                          Total ({cuadreRows.length} variantes)
                        </td>
                        <td className="px-3 py-2.5 text-right">{sumBefore}</td>
                        <td className="px-3 py-2.5 text-right text-emerald-700">
                          {sumIn > 0 ? `+${sumIn}` : '0'}
                        </td>
                        <td className="px-3 py-2.5 text-right text-rose-600">
                          {sumOut > 0 ? `−${sumOut}` : '0'}
                        </td>
                        <td className={`px-3 py-2.5 text-right ${sumEnd < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                          {sumEnd}
                        </td>
                        <td colSpan={2} className="px-3 py-2.5 text-center text-[11px] font-semibold text-slate-500">
                          Había ({sumBefore}) + Ingresó ({sumIn}) − Salidas ({sumOut}) = {sumBefore + sumIn - sumOut}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
              );
            })()}

            {ingresoTab === 'historial' && (
              <div className="space-y-3">
                {activeEntries.length === 0 ? (
                  <Empty icon="📥" text="Aún no hay lotes de ingreso ni cuadres registrados" />
                ) : (
                  <div className="space-y-2.5">
                    {activeEntries.map((entry) => {
                      const code = entry.folio;
                      const entryDayLabel = dayKey(entry.createdAt);
                      const entryUnits = entry.lines.reduce((s, l) => s + l.qty, 0);
                      return (
                        <div
                          key={entry.id}
                          className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span
                                className={`rounded-lg px-2.5 py-1 font-mono text-xs font-bold ${
                                  entry.kind === 'cuadre'
                                    ? 'bg-amber-100 text-amber-900'
                                    : 'bg-emerald-100 text-emerald-900'
                                }`}
                              >
                                {code}
                              </span>
                              <div>
                                <div className="text-sm font-bold text-slate-900">
                                  {entry.note || 'Ingreso de inventario'}
                                </div>
                                <div className="text-xs text-slate-500">
                                  Día: {entryDayLabel} · Registrado: {fmtDateTime(entry.createdAt)}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-800">
                                {entryUnits > 0 ? `+${entryUnits}` : entryUnits} uds
                              </span>
                              <button
                                type="button"
                                onClick={() => printStockEntryReport(state, entry)}
                                className="btn-soft px-3 py-1.5 text-xs font-semibold"
                              >
                                🖨️ Imprimir
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmVoidEntry(entry)}
                                className="rounded-xl bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-100"
                              >
                                Anular
                              </button>
                            </div>
                          </div>

                          <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
                            {entry.lines.map((ln) => {
                              const { colorId, size } = parseVKey(ln.key);
                              const color = state.colors.find((c) => c.id === colorId);
                              return (
                                <span
                                  key={`${entry.id}-${ln.key}`}
                                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs"
                                >
                                  <span
                                    className="h-2.5 w-2.5 rounded-full border border-black/20"
                                    style={{ backgroundColor: color?.hex || '#111' }}
                                  />
                                  <strong className="text-slate-900">
                                    {color?.name || colorId} · {size}
                                  </strong>
                                  <span className="text-slate-500">
                                    Había {ln.before}{' '}
                                    <strong className="text-emerald-700">
                                      {ln.qty >= 0 ? `+${ln.qty}` : ln.qty}
                                    </strong>{' '}
                                    → Quedó <strong>{ln.after}</strong>
                                  </span>
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : view === 'estampadas' ? (
        <div className="space-y-3">
          {readyMadeList.length === 0 ? (
            <Empty icon="👕" text="No hay prendas ya estampadas en stock" />
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {readyMadeList.map((r) => (
                <div key={r.id} className="card space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-3">
                      <div
                        className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-slate-200 shadow-inner"
                        style={{ backgroundColor: r.colorHex }}
                      >
                        <span className="text-xl">👕</span>
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="rounded-lg bg-slate-900 px-2 py-0.5 text-xs font-black text-white">
                            {r.size}
                          </span>
                          <span className="text-sm font-black text-slate-900">
                            {r.brandName} · {r.colorName}
                          </span>
                        </div>
                        <div className="mt-1 text-xs font-bold text-slate-700">
                          {r.designName}
                        </div>
                        {r.notes && (
                          <div className="mt-0.5 text-[11px] text-slate-400">
                            {r.notes}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-base font-black text-slate-900">{money(r.price)}</div>
                      <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-extrabold text-emerald-800">
                        {r.qty} ud{r.qty > 1 ? 's' : ''}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditReadyModal(r)}
                        className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          removeReadyMadeShirt(r.id, 1);
                          toast(`1 ud de ${r.designName} (${r.size}) dada de baja`, 'info');
                        }}
                        className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100"
                        title="Descontar 1 unidad sin registrar venta"
                      >
                        −1 Baja
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          removeReadyMadeShirt(r.id, r.qty);
                          toast('Prenda descartada del inventario');
                        }}
                        className="rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                        title="Eliminar del inventario"
                      >
                        Borrar
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => openSellReadyModal(r)}
                      className="rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-extrabold text-white shadow hover:bg-emerald-700"
                    >
                      ⚡ Registrar Venta
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : rows.length === 0 ? (
        <div className="card space-y-3 text-center">
          <Empty icon="👕" text="Sin colores o variantes que coincidan con el filtro" />
          <div className="flex justify-center gap-2">
            <button
              type="button"
              className="btn-primary px-4 py-2 text-xs"
              onClick={() => {
                setNewColorBrandId(brandFilter !== 'all' ? brandFilter : brands[0]?.id);
                setShowNewColor(true);
              }}
            >
              + Color
            </button>
          </div>
        </div>
      ) : view === 'matriz' ? (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase text-slate-600">
                <th className="sticky left-0 z-10 bg-slate-50 px-3 py-3">Color</th>
                {visibleSizes.map((sz) => (
                  <th key={sz} className="px-2 py-3 text-center">
                    {sz}
                  </th>
                ))}
                <th className="px-3 py-3 text-right">Total</th>
                <th className="px-3 py-3 text-center">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(({ brand, color }) => {
                let rowPos = 0;
                let rowNeg = 0;
                for (const sz of visibleSizes) {
                  const v = stock.get(vkey(brand.id, color.id, sz)) || 0;
                  if (v > 0) rowPos += v;
                  else if (v < 0) rowNeg += Math.abs(v);
                }
                const rowTotal = rowPos - rowNeg;
                const isLowColor = rowPos >= 1 && rowPos <= lowThreshold;
                return (
                  <tr
                    key={`${brand.id}-${color.id}`}
                    className={
                      rowNeg > 0
                        ? 'bg-rose-50/35 hover:bg-rose-50/60'
                        : isLowColor
                        ? 'bg-amber-50/40 hover:bg-amber-50/70'
                        : 'hover:bg-slate-50/70'
                    }
                  >
                    <td className="sticky left-0 z-10 bg-white px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <ColorSwatchPicker
                          hex={color.hex}
                          title={`Cambiar tono de ${color.name}`}
                          onChange={(hex: string) => updateColor(color.id, { hex })}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditColorModal(color)}
                              className="truncate font-extrabold text-slate-900 hover:text-brand-700 hover:underline"
                              title="Clic para editar nombre o color"
                            >
                              {color.name}
                            </button>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-500">
                              {color.code}
                            </span>
                            {isLowColor && (
                              <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-black text-amber-900 ring-1 ring-amber-300">
                                ⚠️ Quedan {rowPos} uds
                              </span>
                            )}
                            {rowNeg > 0 && (
                              <span className="rounded-md bg-rose-100 px-1.5 py-0.5 text-[10px] font-black text-rose-800 ring-1 ring-rose-300">
                                Por cubrir: −{rowNeg}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1 text-xs text-slate-500">
                            <button
                              type="button"
                              onClick={() => openEditBrandModal(brand)}
                              className="font-semibold hover:text-slate-800 hover:underline"
                              title="Clic para editar marca"
                            >
                              {brand.name}
                            </button>
                            <span>· {money(normalPrice(settings, brand))}</span>
                          </div>
                        </div>
                      </div>
                    </td>
                    {visibleSizes.map((sz) => {
                      const k = vkey(brand.id, color.id, sz);
                      const val = stock.get(k) || 0;
                      return (
                        <td key={sz} className="px-1.5 py-2 text-center">
                          <CompactStockCell
                            value={val}
                            onCommit={(n) => setStockAbsolute(k, n)}
                            label={`${brand.name} ${color.name} ${sz}`}
                          />
                        </td>
                      );
                    })}
                    <td className="px-3 py-2.5 text-right font-extrabold text-slate-900">
                      <span
                        className={
                          rowTotal < 0
                            ? 'rounded-lg bg-rose-100 px-2 py-1 text-rose-800'
                            : isLowColor
                            ? 'rounded-lg bg-amber-100 px-2 py-1 text-amber-900'
                            : rowTotal === 0
                            ? 'text-slate-400'
                            : 'text-slate-900'
                        }
                      >
                        {rowTotal}
                      </span>
                    </td>
                    <td className="px-2 py-2.5 text-center">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditColorModal(color)}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                          title={`Editar ${color.name}`}
                        >
                          ✏️
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteColor(color)}
                          className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                          title={`Eliminar ${color.name}`}
                        >
                          🗑️
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map(({ brand, color, sizes }) => {
            let colorPos = 0;
            let colorNeg = 0;
            for (const sz of sizes) {
              const v = stock.get(vkey(brand.id, color.id, sz)) || 0;
              if (v > 0) colorPos += v;
              else if (v < 0) colorNeg += Math.abs(v);
            }
            const colorTotal = colorPos - colorNeg;
            const isLowColor = colorPos >= 1 && colorPos <= lowThreshold;
            return (
              <div
                key={`${brand.id}-${color.id}`}
                className={`card space-y-3 ${
                  colorNeg > 0
                    ? 'border-rose-300 bg-rose-50/20'
                    : isLowColor
                    ? 'border-amber-300 bg-amber-50/30'
                    : ''
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <ColorSwatchPicker
                      hex={color.hex}
                      title={`Cambiar tono de ${color.name}`}
                      onChange={(hex: string) => updateColor(color.id, { hex })}
                    />
                    <div>
                      <div className="flex flex-wrap items-center gap-2 font-extrabold text-slate-900">
                        <span>{brand.name} · {color.name}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-500">
                          {color.code}
                        </span>
                        {isLowColor && (
                          <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-black text-amber-900 ring-1 ring-amber-300">
                            ⚠️ Stock bajo: quedan {colorPos} uds
                          </span>
                        )}
                        {colorNeg > 0 && (
                          <span className="rounded-md bg-rose-100 px-2 py-0.5 text-xs font-black text-rose-800 ring-1 ring-rose-300">
                            Por cubrir: −{colorNeg}
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-semibold text-slate-500">
                        {money(settings.priceCustom || 35000)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded-xl px-3 py-1.5 text-sm font-extrabold ${
                        colorTotal < 0
                          ? 'bg-rose-100 text-rose-800'
                          : isLowColor
                          ? 'bg-amber-100 text-amber-900'
                          : colorTotal === 0
                          ? 'bg-slate-100 text-slate-400'
                          : 'bg-slate-100 text-slate-800'
                      }`}
                    >
                      {colorTotal} uds
                    </span>
                    <button
                      type="button"
                      onClick={() => openEditColorModal(color)}
                      className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                    >
                      ✏️ Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteColor(color)}
                      className="rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                    >
                      🗑️ Eliminar
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
                  {sizes.map((sz) => {
                    const k = vkey(brand.id, color.id, sz);
                    const val = stock.get(k) || 0;
                    const sku = skuOf(brand, color, sz);
                    return (
                      <div
                        key={sz}
                        className={`flex items-center justify-between rounded-xl border px-3 py-2 ${
                          val < 0 ? 'border-rose-200 bg-rose-50/50' : 'border-slate-200 bg-slate-50/60'
                        }`}
                      >
                        <div>
                          <div className={`text-base font-extrabold ${val < 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                            {sz}
                          </div>
                          <div className="font-mono text-xs text-slate-400">{sku}</div>
                          {val < 0 && (
                            <div className="mt-0.5 text-[10px] font-bold text-rose-600">
                              Por cubrir: {Math.abs(val)}
                            </div>
                          )}
                        </div>
                        <Stepper
                          size="sm"
                          min={-999}
                          value={val}
                          onCommit={(n) => setStockAbsolute(k, n)}
                          ariaLabel={`Stock ${sku}`}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Crear Nuevo Color */}
      <NewColorModal
        open={showNewColor}
        onClose={() => setShowNewColor(false)}
        brandId={newColorBrandId || brands[0]?.id || ''}
      />

      {/* Modal Editar Color (Viejos y Nuevos) */}
      <Modal
        open={!!editingColor}
        onClose={() => setEditingColor(null)}
        title={`Editar Color · ${editingColor?.name || ''}`}
      >
        {editingColor && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="label">Nombre del color</label>
                <input
                  className="input"
                  value={editColorName}
                  onChange={(e) => setEditColorName(e.target.value)}
                  placeholder="Ej. Negro, Beige Arena, Terracota..."
                />
              </div>
              <div>
                <label className="label">Código SKU</label>
                <input
                  className="input uppercase"
                  maxLength={4}
                  value={editColorCode}
                  onChange={(e) => setEditColorCode(e.target.value.toUpperCase())}
                  placeholder="NEG"
                />
              </div>
            </div>

            <div>
              <label className="label">Tono de la tela (Hex)</label>
              <div className="flex items-center gap-3">
                <label className="relative flex h-12 w-16 cursor-pointer items-center justify-center rounded-xl border border-slate-300 shadow-inner" style={{ backgroundColor: editColorHex }}>
                  <input
                    type="color"
                    className="sr-only"
                    value={editColorHex.startsWith('#') && editColorHex.length === 7 ? editColorHex : '#1A1A1C'}
                    onChange={(e) => setEditColorHex(e.target.value.toUpperCase())}
                  />
                </label>
                <input
                  className="input font-mono uppercase"
                  value={editColorHex}
                  onChange={(e) => setEditColorHex(e.target.value.toUpperCase())}
                  placeholder="#1A1A1C"
                />
              </div>
            </div>

            <div>
              <label className="label">Paleta rápida de tonos textiles</label>
              <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8">
                {[...BASE_COLORS, ...QUICK_PALETTE].map((p) => (
                  <button
                    key={`${p.name}-${p.hex}`}
                    type="button"
                    onClick={() => {
                      setEditColorHex(p.hex.toUpperCase());
                    }}
                    className={`flex flex-col items-center gap-1 rounded-xl border p-1.5 text-[10px] font-bold transition ${
                      editColorHex.toUpperCase() === p.hex.toUpperCase()
                        ? 'border-brand-700 bg-brand-50 ring-2 ring-brand-500/30'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                    title={`${p.name} (${p.hex})`}
                  >
                    <span
                      className="h-5 w-5 rounded-full border border-black/15"
                      style={{ backgroundColor: p.hex }}
                    />
                    <span className="w-full truncate text-center">{p.name}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                className="btn-danger px-3 py-2 text-xs"
                onClick={() => {
                  const target = editingColor;
                  setEditingColor(null);
                  setConfirmDeleteColor(target);
                }}
              >
                🗑️ Eliminar este color
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setEditingColor(null)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={handleSaveEditColor}
                >
                  Guardar cambios
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Confirmar Eliminar Color */}
      <Confirm
        open={!!confirmDeleteColor}
        onClose={() => setConfirmDeleteColor(null)}
        title="Eliminar color"
        text={
          confirmDeleteColor
            ? `¿Seguro que deseas eliminar el color "${confirmDeleteColor.name}"? Desaparecerá de la matriz, del inventario y del catálogo.`
            : ''
        }
        confirmLabel="Sí, eliminar color"
        danger
        onConfirm={() => {
          if (confirmDeleteColor) {
            deleteColor(confirmDeleteColor.id);
            toast(`Color "${confirmDeleteColor.name}" eliminado`, 'ok');
          }
        }}
      />

      {/* Modal Nueva Marca */}
      <Modal
        open={showNewBrand}
        onClose={() => setShowNewBrand(false)}
        title="Agregar Nueva Marca"
      >
        <div className="space-y-3">
          <div>
            <label className="label">Nombre de la marca</label>
            <input
              className="input"
              placeholder="Ej. Gildan Heavy Cotton"
              value={newBrandName}
              onChange={(e) => setNewBrandName(e.target.value)}
            />
          </div>
          <div>
            <label className="label">Código corto (2 a 4 letras para SKU)</label>
            <input
              className="input uppercase"
              maxLength={4}
              placeholder="Ej. GL"
              value={newBrandCode}
              onChange={(e) => setNewBrandCode(e.target.value.toUpperCase())}
            />
          </div>
          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-bold text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded accent-brand-700"
              checked={newBrandSeedColors}
              onChange={(e) => setNewBrandSeedColors(e.target.checked)}
            />
            <span>Incluir los 8 colores base iniciales (editables y eliminables)</span>
          </label>
          <button
            type="button"
            className="btn-primary w-full"
            onClick={handleCreateBrand}
          >
            Crear Marca
          </button>
        </div>
      </Modal>

      {/* Modal Editar Marca */}
      <Modal
        open={!!editingBrand}
        onClose={() => setEditingBrand(null)}
        title={`Editar Marca · ${editingBrand?.name || ''}`}
      >
        {editingBrand && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="label">Nombre de la marca</label>
                <input
                  className="input"
                  value={editBrandName}
                  onChange={(e) => setEditBrandName(e.target.value)}
                />
              </div>
              <div>
                <label className="label">Código SKU</label>
                <input
                  className="input uppercase"
                  maxLength={4}
                  value={editBrandCode}
                  onChange={(e) => setEditBrandCode(e.target.value.toUpperCase())}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Costo unitario (L)</label>
                <input
                  type="number"
                  className="input"
                  value={editBrandCost}
                  onChange={(e) => setEditBrandCost(e.target.value)}
                />
              </div>
              <div>
                <label className="label">Precio venta (vacío = general)</label>
                <input
                  type="number"
                  className="input"
                  placeholder={String(fromCents(settings.priceNormal))}
                  value={editBrandPrice}
                  onChange={(e) => setEditBrandPrice(e.target.value)}
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
              {brands.length > 1 ? (
                <button
                  type="button"
                  className="btn-danger px-3 py-2 text-xs"
                  onClick={() => {
                    const b = editingBrand;
                    setEditingBrand(null);
                    setConfirmDeleteBrand(b);
                  }}
                >
                  🗑️ Eliminar marca
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button type="button" className="btn-ghost" onClick={() => setEditingBrand(null)}>
                  Cancelar
                </button>
                <button type="button" className="btn-primary" onClick={handleSaveEditBrand}>
                  Guardar marca
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Confirmar Eliminar Marca */}
      <Confirm
        open={!!confirmDeleteBrand}
        onClose={() => setConfirmDeleteBrand(null)}
        title="Eliminar marca"
        text={
          confirmDeleteBrand
            ? `¿Eliminar la marca "${confirmDeleteBrand.name}"? El historial de pedidos se conservará.`
            : ''
        }
        confirmLabel="Eliminar marca"
        danger
        onConfirm={() => {
          if (confirmDeleteBrand) {
            deleteBrand(confirmDeleteBrand.id);
            if (brandFilter === confirmDeleteBrand.id) setBrandFilter('all');
            toast(`Marca "${confirmDeleteBrand.name}" eliminada`, 'ok');
          }
        }}
      />

      {/* Modal Crear / Editar Prenda Ya Estampada */}
      <Modal
        open={showReadyModal}
        onClose={() => setShowReadyModal(false)}
        title={editingReady ? 'Editar Prenda Ya Estampada' : 'Agregar Prenda Ya Estampada'}
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label">Marca</label>
              <select
                className="input"
                value={rmBrandId}
                onChange={(e) => {
                  const nextBrandId = e.target.value;
                  setRmBrandId(nextBrandId);
                  const cols = brandColors(state, nextBrandId);
                  if (cols[0]) setRmColorId(cols[0].id);
                }}
              >
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Color</label>
              <select
                className="input"
                value={rmColorId}
                onChange={(e) => setRmColorId(e.target.value)}
              >
                {(rmBrandId ? brandColors(state, rmBrandId) : []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="label">Talla</label>
              <select className="input" value={rmSize} onChange={(e) => setRmSize(e.target.value)}>
                {settings.sizes.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Cantidad</label>
              <input
                type="number"
                min={1}
                className="input"
                value={rmQty}
                onChange={(e) => setRmQty(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Precio (L)</label>
              <input
                type="number"
                min={0}
                className="input"
                value={rmPrice}
                onChange={(e) => setRmPrice(e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="label">Nombre del diseño estampado</label>
            <input
              className="input"
              placeholder="Ej. Rancho Sin Miedo al Sol (Espalda A3)"
              value={rmDesignName}
              onChange={(e) => setRmDesignName(e.target.value)}
            />
          </div>

          <div>
            <label className="label">Notas (opcional)</label>
            <input
              className="input"
              placeholder="Ej. Devolución contra entrega / Lista en vitrina"
              value={rmNotes}
              onChange={(e) => setRmNotes(e.target.value)}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-ghost" onClick={() => setShowReadyModal(false)}>
              Cancelar
            </button>
            <button type="button" className="btn-primary" onClick={handleSaveReadyMade}>
              Guardar prenda
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={!!sellingReady}
        onClose={() => setSellingReady(null)}
        title="⚡ Registrar Venta · Prenda Ya Estampada"
      >
        {sellingReady && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
              <div className="flex items-center gap-3">
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-black/15"
                  style={{ backgroundColor: sellingReady.colorHex }}
                >
                  <span>👕</span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-black text-slate-900">
                    {sellingReady.brandName} · {sellingReady.colorName} · Talla {sellingReady.size}
                  </div>
                  <div className="truncate text-xs font-bold text-slate-600">{sellingReady.designName}</div>
                </div>
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-extrabold text-emerald-800">
                  Stock: {sellingReady.qty}
                </span>
              </div>
              <p className="mt-2 text-[11px] text-slate-500">
                Crea el pedido pagado y entregado en Reportes sin descontar camisas lisas del inventario regular.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {sellingReady.qty > 1 && (
                <div>
                  <label className="label">Cantidad (máx. {sellingReady.qty})</label>
                  <Stepper
                    value={sellRmQty}
                    min={1}
                    onCommit={(n) => setSellRmQty(Math.min(sellingReady.qty, Math.max(1, n)))}
                    ariaLabel="Cantidad a vender"
                  />
                </div>
              )}
              <div className={sellingReady.qty > 1 ? '' : 'sm:col-span-2'}>
                <label className="label">Precio unitario (L)</label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  className="input font-bold"
                  value={sellRmPrice}
                  onChange={(e) => setSellRmPrice(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2 rounded-2xl border border-slate-200 p-3">
              <div className="flex items-center justify-between gap-2">
                <label className="label mb-0">Cliente</label>
                <button
                  type="button"
                  onClick={() => {
                    setSellRmCustomer('Consumidor Final');
                    setSellRmPhone('');
                  }}
                  className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-slate-800"
                >
                  Consumidor Final
                </button>
              </div>
              <input
                className="input"
                placeholder="Nombre del cliente o Consumidor Final"
                value={sellRmCustomer}
                onChange={(e) => setSellRmCustomer(e.target.value)}
              />
              <div>
                <label className="label">Teléfono (opcional si es Consumidor Final)</label>
                <input
                  className="input"
                  type="tel"
                  inputMode="tel"
                  placeholder="Ej. +504 9999-9999"
                  value={sellRmPhone}
                  onChange={(e) => setSellRmPhone(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="label">Método de pago</label>
              <select
                className="input"
                value={sellRmPayment}
                onChange={(e) => setSellRmPayment(e.target.value)}
              >
                {settings.paymentMethods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between rounded-2xl bg-emerald-50 px-4 py-3">
              <span className="text-xs font-extrabold uppercase text-emerald-900">Total a registrar</span>
              <span className="text-lg font-black text-emerald-800">
                {money(sellRmQty * toCents(sellRmPrice))}
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" className="btn-ghost" onClick={() => setSellingReady(null)}>
                Cancelar
              </button>
              <button type="button" className="btn-primary bg-emerald-600 hover:bg-emerald-700" onClick={handleConfirmSellReady}>
                Confirmar Venta
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Confirm
        open={!!confirmVoidEntry}
        onClose={() => setConfirmVoidEntry(null)}
        title="Anular lote de inventario"
        text={
          confirmVoidEntry
            ? `¿Anular el registro ${confirmVoidEntry.folio}? Se revertirán sus unidades del inventario.`
            : ''
        }
        confirmLabel="Sí, anular registro"
        danger
        onConfirm={() => {
          if (!confirmVoidEntry) return;
          voidStockEntry(confirmVoidEntry.id);
          toast(`Registro ${confirmVoidEntry.folio} anulado`, 'ok');
          setConfirmVoidEntry(null);
        }}
      />
    </div>
  );
}

function CompactStockCell({
  value,
  onCommit,
  label
}: {
  value: number;
  onCommit: (n: number) => void;
  label: string;
}) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(String(value));
  }, [value]);

  const commit = (raw: string) => {
    const parsed = Number(raw);
    const n = Number.isFinite(parsed) ? Math.floor(parsed) : value;
    setText(String(n));
    if (n !== value) onCommit(n);
  };

  const isNegative = value < 0;

  return (
    <div className="inline-flex flex-col items-center">
      <div className="inline-flex items-center gap-0.5">
        <button
          type="button"
          className="flex h-11 w-7 items-center justify-center rounded-l-lg bg-slate-100 font-bold text-slate-700 active:bg-slate-200"
          onClick={() => onCommit(value - 1)}
          aria-label={`Restar ${label}`}
        >
          −
        </button>
        <input
          type="number"
          inputMode="numeric"
          aria-label={label}
          className={`h-11 w-12 border-y text-center font-bold outline-none ${
            isNegative
              ? 'border-rose-300 bg-rose-50 text-rose-700 focus:border-rose-600'
              : 'border-slate-200 bg-white text-slate-900 focus:border-brand-600'
          }`}
          value={text}
          onFocus={(e) => {
            focused.current = true;
            e.currentTarget.select();
          }}
          onChange={(e) => setText(e.target.value)}
          onBlur={(e) => {
            focused.current = false;
            commit(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        <button
          type="button"
          className="flex h-11 w-7 items-center justify-center rounded-r-lg bg-brand-100 font-bold text-brand-900 active:bg-brand-200"
          onClick={() => onCommit(value + 1)}
          aria-label={`Sumar ${label}`}
        >
          +
        </button>
      </div>
      {isNegative && (
        <span className="mt-0.5 rounded bg-rose-100 px-1.5 py-0.2 text-[9px] font-extrabold text-rose-700">
          Por cubrir: {Math.abs(value)}
        </span>
      )}
    </div>
  );
}
