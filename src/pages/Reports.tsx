import { useMemo, useState } from 'react';
import { useAppState } from '../lib/store';
import { addDays, dayKey, fmtDateTime, startOfDayTs } from '../lib/time';
import { fromCents, money } from '../lib/money';
import { folioLabel } from '../lib/ids';
import { STATUS_LABEL } from '../lib/actions';
import { downloadText, toCSV } from '../lib/csv';
import { ColorDot, Empty, toast } from '../components/ui';
import { WorkshopPdfModal } from '../components/WorkshopPdfModal';
import { printSalesSummaryReport } from '../lib/printReports';
import type { CatalogDesign, Order } from '../lib/types';

function resolveOrderItemDesign(
  o: Order,
  it: Order['items'][number],
  hasAnyItemDesign: boolean,
  catalogMap: Map<string, CatalogDesign>
): { code: string; name: string } {
  if (it.isGeneralProduct || it.productId) {
    const code = (it.sku || it.designCode || 'PRD').trim();
    const cat = (it.productCategory || it.brandName || '').trim();
    const name = `🎁 ${it.colorName || it.designName || 'Producto'}${cat ? ` (${cat})` : ''}`;
    return { code, name };
  }
  const itemHasOwn = Boolean(it.designId || it.designCode || it.designName || it.photoId);
  if (itemHasOwn) {
    const cat = it.designId ? catalogMap.get(it.designId) : undefined;
    const rawName = (it.designName || cat?.name || '').trim();
    const isPlainLabel = rawName.toLowerCase().includes('lisa');
    const code = (it.designCode || cat?.code || (isPlainLabel ? 'LISA' : 'CUSTOM')).trim();
    const name = rawName || 'Diseño personalizado';
    return { code: code || 'CUSTOM', name };
  }

  if (hasAnyItemDesign) {
    return { code: 'LISA', name: 'Camisa Lisa (Sin estampado)' };
  }

  const cat = o.designId ? catalogMap.get(o.designId) : undefined;
  let dCode = (o.designCode || cat?.code || '').trim();
  let dName = (o.designName || cat?.name || '').trim();
  if (!dName && o.notes) {
    const m = /Diseño:\s*(?:\[([^\]]+)\]\s*)?([^·|]+)/i.exec(o.notes);
    if (m) {
      if (m[1] && !dCode) dCode = m[1].trim();
      dName = m[2].trim();
    }
  }
  if (!dName) {
    if (!o.photoId || o.workType.toLowerCase().includes('lisa')) {
      return { code: dCode || 'LISA', name: 'Camisa Lisa (Sin estampado)' };
    }
    return { code: dCode || 'CUSTOM', name: `Diseño Personalizado (${o.workType})` };
  }
  return { code: dCode || 'S/C', name: dName };
}

type Preset = 'hoy' | '7d' | '30d' | 'todo' | 'rango';

export default function Reports() {
  const state = useAppState();
  const today = dayKey();
  const [preset, setPreset] = useState<Preset>('hoy');
  const [fromDay, setFromDay] = useState(today);
  const [toDay, setToDay] = useState(today);
  const [pdfModal, setPdfModal] = useState<{ orders: Order[]; title: string } | null>(null);

  const range = useMemo(() => {
    const endKey = preset === 'rango' ? toDay : today;
    const startKey =
      preset === 'hoy'
        ? today
        : preset === '7d'
        ? addDays(today, -6)
        : preset === '30d'
        ? addDays(today, -29)
        : preset === 'rango'
        ? fromDay
        : '2000-01-01';
    return {
      start: startOfDayTs(startKey),
      end: startOfDayTs(endKey) + 86400000 - 1,
      startKey,
      endKey
    };
  }, [preset, today, fromDay, toDay]);

  const orders = useMemo(
    () =>
      state.orders.filter(
        (o) =>
          !o.deleted &&
          o.status !== 'cancelado' &&
          o.status !== 'borrador' &&
          o.createdAt >= range.start &&
          o.createdAt <= range.end
      ),
    [state.orders, range]
  );

  const catalogMap = useMemo(
    () => new Map((state.catalogDesigns || []).map((d) => [d.id, d])),
    [state.catalogDesigns]
  );

  const summary = useMemo(() => {
    let total = 0;
    let collected = 0;
    let pending = 0;
    let shippingTotal = 0;
    let garmentCostTotal = 0;
    let units = 0;
    const bySize = new Map<string, number>();
    const byColor = new Map<string, { name: string; hex: string; qty: number }>();
    const byBrand = new Map<string, number>();
    const byDesign = new Map<
      string,
      { key: string; code: string; name: string; qty: number; ordersCount: number; revenue: number }
    >();
    const byPaymentMethod = new Map<
      string,
      { method: string; ordersCount: number; total: number; collected: number; pending: number }
    >();

    const brandCostMap = new Map(state.brands.map((b) => [b.id, b.cost || 0]));
    const productCostMap = new Map((state.products || []).map((p) => [p.id, p.cost || 0]));

    for (const o of orders) {
      total += o.total;
      collected += o.deposit;
      pending += o.balance;
      shippingTotal += o.shipping || 0;

      const pm = (o.paymentMethod || 'Efectivo').trim() || 'Efectivo';
      const prevPm = byPaymentMethod.get(pm);
      byPaymentMethod.set(pm, {
        method: pm,
        ordersCount: (prevPm?.ordersCount || 0) + 1,
        total: (prevPm?.total || 0) + o.total,
        collected: (prevPm?.collected || 0) + o.deposit,
        pending: (prevPm?.pending || 0) + o.balance
      });

      const hasAnyItemDesign = o.items.some((x) =>
        Boolean(x.designId || x.designCode || x.designName || x.photoId)
      );
      const seenDesignsInOrder = new Set<string>();

      for (const it of o.items) {
        units += it.qty;
        const lineRev = it.qty * it.unitPrice;
        const unitCost =
          it.unitCost !== null && it.unitCost !== undefined
            ? it.unitCost
            : it.productId
              ? productCostMap.get(it.productId) || 0
              : brandCostMap.get(it.brandId) || 0;
        garmentCostTotal += it.qty * unitCost;
        bySize.set(it.size, (bySize.get(it.size) || 0) + it.qty);
        byBrand.set(it.brandName, (byBrand.get(it.brandName) || 0) + it.qty);
        const prev = byColor.get(it.colorName);
        byColor.set(it.colorName, {
          name: it.colorName,
          hex: it.colorHex,
          qty: (prev?.qty || 0) + it.qty
        });

        const resolved = resolveOrderItemDesign(o, it, hasAnyItemDesign, catalogMap);
        const designKey = `${resolved.code}|${resolved.name}`.toLowerCase();
        const isFirstInOrder = !seenDesignsInOrder.has(designKey);
        if (isFirstInOrder) seenDesignsInOrder.add(designKey);

        const prevDesign = byDesign.get(designKey);
        byDesign.set(designKey, {
          key: designKey,
          code: resolved.code,
          name: resolved.name,
          qty: (prevDesign?.qty || 0) + it.qty,
          ordersCount: (prevDesign?.ordersCount || 0) + (isFirstInOrder ? 1 : 0),
          revenue: (prevDesign?.revenue || 0) + lineRev
        });
      }
    }

    const garmentRevenue = Math.max(0, total - shippingTotal);
    const grossProfit = garmentRevenue - garmentCostTotal;

    return {
      total,
      collected,
      pending,
      shippingTotal,
      garmentRevenue,
      garmentCostTotal,
      grossProfit,
      units,
      count: orders.length,
      bySize: Array.from(bySize.entries()),
      byColor: Array.from(byColor.values()).sort((a, b) => b.qty - a.qty),
      byBrand: Array.from(byBrand.entries()).sort((a, b) => b[1] - a[1]),
      byDesign: Array.from(byDesign.values()).sort((a, b) => b.qty - a.qty || b.revenue - a.revenue),
      byPaymentMethod: Array.from(byPaymentMethod.values()).sort((a, b) => b.collected - a.collected || b.total - a.total)
    };
  }, [orders, catalogMap, state.brands, state.products]);

  const exportCsv = () => {
    const brandCostMap = new Map(state.brands.map((b) => [b.id, b.cost || 0]));
    const productCostMap = new Map((state.products || []).map((p) => [p.id, p.cost || 0]));
    const rows: (string | number)[][] = [
      [
        'Folio',
        'Fecha',
        'Estado',
        'Cliente',
        'Teléfono',
        'Código Diseño',
        'Nombre Diseño / Estilo',
        'Trabajo',
        'Marca / Categoría',
        'Color / Producto',
        'Talla / Variante',
        'Cantidad',
        'Precio Unitario (L)',
        'Subtotal Línea (L)',
        'Costo Mercadería (L)',
        'Envío Pedido (L)',
        'Total Pedido (L)',
        'Anticipo (L)',
        'Saldo Pendiente (L)',
        'Método Pago',
        'Transportista',
        'Guía'
      ]
    ];
    for (const o of orders) {
      const hasAnyItemDesign = o.items.some((x) =>
        Boolean(x.designId || x.designCode || x.designName || x.photoId)
      );
      for (const it of o.items) {
        const resolved = resolveOrderItemDesign(o, it, hasAnyItemDesign, catalogMap);
        const unitCost =
          it.unitCost !== null && it.unitCost !== undefined
            ? it.unitCost
            : it.productId
              ? productCostMap.get(it.productId) || 0
              : brandCostMap.get(it.brandId) || 0;
        const lineCost = it.qty * unitCost;
        rows.push([
          folioLabel(o.folio),
          fmtDateTime(o.createdAt),
          STATUS_LABEL[o.status],
          o.shipTo.name,
          o.shipTo.phone,
          resolved.code,
          resolved.name,
          o.workType,
          it.brandName,
          it.colorName,
          it.size,
          it.qty,
          fromCents(it.unitPrice).toFixed(2),
          fromCents(it.qty * it.unitPrice).toFixed(2),
          fromCents(lineCost).toFixed(2),
          fromCents(o.shipping).toFixed(2),
          fromCents(o.total).toFixed(2),
          fromCents(o.deposit).toFixed(2),
          fromCents(o.balance).toFixed(2),
          o.paymentMethod,
          o.carrier,
          o.trackingNumber
        ]);
      }
    }
    downloadText(`reporte-${range.startKey}-${range.endKey}.csv`, toCSV(rows));
    toast('Reporte CSV exportado');
  };

  return (
    <div className="space-y-4">
      <div className="card space-y-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {(
            [
              ['hoy', 'Hoy'],
              ['7d', '7 días'],
              ['30d', '30 días'],
              ['todo', 'Todo'],
              ['rango', 'Fechas']
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              className={`chip ${preset === id ? 'chip-on' : 'chip-off'}`}
              onClick={() => setPreset(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {preset === 'rango' && (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label">Desde</label>
              <input
                type="date"
                className="input"
                value={fromDay}
                onChange={(e) => setFromDay(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Hasta</label>
              <input
                type="date"
                className="input"
                value={toDay}
                onChange={(e) => setToDay(e.target.value)}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <button
            type="button"
            className="btn-primary w-full"
            onClick={() =>
              printSalesSummaryReport(
                state.settings,
                preset === 'hoy' ? `Hoy (${today})` : `${range.startKey} a ${range.endKey}`,
                summary
              )
            }
            disabled={orders.length === 0}
          >
            🖨️ Imprimir Reporte y Arqueo
          </button>
          <button
            type="button"
            className="btn-soft w-full"
            onClick={() =>
              setPdfModal({
                orders,
                title:
                  preset === 'hoy'
                    ? `Pedidos de Hoy (${today})`
                    : `Pedidos del Período (${range.startKey} a ${range.endKey})`
              })
            }
            disabled={orders.length === 0}
          >
            📄 PDF Fichas de Taller ({orders.length})
          </button>
          <button type="button" className="btn-soft w-full" onClick={exportCsv} disabled={orders.length === 0}>
            📥 Exportar a CSV
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="card">
          <div className="text-xs font-bold uppercase text-slate-500">Vendido</div>
          <div className="mt-1 text-2xl font-extrabold text-emerald-700">{money(summary.total)}</div>
        </div>
        <div className="card">
          <div className="text-xs font-bold uppercase text-slate-500">Cobrado</div>
          <div className="mt-1 text-2xl font-extrabold text-brand-800">{money(summary.collected)}</div>
        </div>
        <div className="card">
          <div className="text-xs font-bold uppercase text-slate-500">Por cobrar</div>
          <div className="mt-1 text-2xl font-extrabold text-red-600">{money(summary.pending)}</div>
        </div>
        <div className="card">
          <div className="text-xs font-bold uppercase text-slate-500">Unidades / Pedidos</div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900">
            {summary.units} <span className="text-sm font-semibold text-slate-500">({summary.count})</span>
          </div>
        </div>
      </div>

      {orders.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="card">
            <div className="text-xs font-bold uppercase text-slate-500">Venta prendas (sin envío)</div>
            <div className="mt-1 text-lg font-extrabold text-slate-900">{money(summary.garmentRevenue)}</div>
            <div className="text-[11px] text-slate-400">Envíos facturados: {money(summary.shippingTotal)}</div>
          </div>
          <div className="card">
            <div className="text-xs font-bold uppercase text-slate-500">Costo camisas en blanco</div>
            <div className="mt-1 text-lg font-extrabold text-amber-700">{money(summary.garmentCostTotal)}</div>
            <div className="text-[11px] text-slate-400">Según costo por marca</div>
          </div>
          <div className="card">
            <div className="text-xs font-bold uppercase text-slate-500">Ganancia bruta estimada</div>
            <div className={`mt-1 text-lg font-extrabold ${summary.grossProfit >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
              {money(summary.grossProfit)}
            </div>
            <div className="text-[11px] text-slate-400">Antes de tinta DTF y gastos fijos</div>
          </div>
        </div>
      )}

      {orders.length === 0 ? (
        <Empty icon="📈" text="Sin ventas en este período" />
      ) : (
        <>
          {/* Arqueo de Caja por Método de Pago */}
          {summary.byPaymentMethod.length > 0 && (
            <section className="card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="section-title mb-0">💳 Arqueo de Caja por Método de Pago</h2>
                  <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                    Cuadre: Vendido ({money(summary.total)}) = Cobrado ({money(summary.collected)}) + Por cobrar ({money(summary.pending)})
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {Math.abs(summary.collected + summary.pending - summary.total) <= 1 ? (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 ring-1 ring-emerald-200">
                      ✓ Caja cuadrada
                    </span>
                  ) : (
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                      ⚠️ Revisar descuadre ({money(summary.total - (summary.collected + summary.pending))})
                    </span>
                  )}
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-extrabold text-emerald-900">
                    Cobrado: {money(summary.collected)}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3">
                {summary.byPaymentMethod.map((pm) => (
                  <div
                    key={pm.method}
                    className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-extrabold text-slate-800">{pm.method}</span>
                      <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 ring-1 ring-slate-200">
                        {pm.ordersCount} ped.
                      </span>
                    </div>
                    <div className="text-lg font-black text-emerald-700">{money(pm.collected)}</div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>Facturado: {money(pm.total)}</span>
                      {pm.pending > 0 && (
                        <span className="font-bold text-rose-600">Resta: {money(pm.pending)}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Ranking de Diseños / Estilos de Camisa más vendidos por Código y Nombre */}
          <section className="card space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="section-title mb-0">🎨 Diseños / Estilos de Camisa Más Vendidos (Por Código y Nombre)</h2>
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-extrabold text-amber-900">
                Ranking de estilos
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-bold uppercase text-slate-500">
                    <th className="py-2 pr-2">#</th>
                    <th className="py-2 pr-2">Código</th>
                    <th className="py-2 pr-2">Diseño / Estilo</th>
                    <th className="py-2 pr-2 text-center">Pedidos</th>
                    <th className="py-2 pr-2 text-center">Unidades</th>
                    <th className="py-2 text-right">Ventas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.byDesign.map((d, idx) => (
                    <tr key={d.key} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-2 font-extrabold text-slate-400">
                        {idx === 0 ? '🥇 1' : idx === 1 ? '🥈 2' : idx === 2 ? '🥉 3' : idx + 1}
                      </td>
                      <td className="py-2.5 pr-2">
                        <span className="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-xs font-extrabold text-amber-300">
                          {d.code}
                        </span>
                      </td>
                      <td className="py-2.5 pr-2 font-extrabold text-slate-900">{d.name}</td>
                      <td className="py-2.5 pr-2 text-center font-semibold text-slate-600">{d.ordersCount}</td>
                      <td className="py-2.5 pr-2 text-center">
                        <span className="rounded-lg bg-emerald-100 px-2.5 py-1 font-extrabold text-emerald-900">
                          {d.qty} uds
                        </span>
                      </td>
                      <td className="py-2.5 text-right font-extrabold text-slate-900">{money(d.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <section className="card space-y-2">
            <h2 className="section-title">Unidades por Talla</h2>
            <ul className="divide-y divide-slate-100">
              {state.settings.sizes.map((sz) => {
                const qty = summary.bySize.find(([s]) => s === sz)?.[1] || 0;
                return (
                  <li key={sz} className="flex items-center justify-between py-2">
                    <span className="font-bold text-slate-800">{sz}</span>
                    <span className="rounded-lg bg-slate-100 px-3 py-1 font-extrabold text-slate-900">
                      {qty}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="card space-y-2">
            <h2 className="section-title">Unidades por Color</h2>
            <ul className="divide-y divide-slate-100">
              {summary.byColor.map((c) => (
                <li key={c.name} className="flex items-center justify-between py-2">
                  <div className="flex items-center gap-2">
                    <ColorDot hex={c.hex} size={18} />
                    <span className="font-bold text-slate-800">{c.name}</span>
                  </div>
                  <span className="rounded-lg bg-slate-100 px-3 py-1 font-extrabold text-slate-900">
                    {c.qty}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="card space-y-2">
            <h2 className="section-title">Unidades por Marca</h2>
            <ul className="divide-y divide-slate-100">
              {summary.byBrand.map(([name, qty]) => (
                <li key={name} className="flex items-center justify-between py-2">
                  <span className="font-bold text-slate-800">{name}</span>
                  <span className="rounded-lg bg-slate-100 px-3 py-1 font-extrabold text-slate-900">
                    {qty}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          </div>
        </>
      )}

      {pdfModal && (
        <WorkshopPdfModal
          open
          onClose={() => setPdfModal(null)}
          orders={pdfModal.orders}
          settings={state.settings}
          title={pdfModal.title}
        />
      )}
    </div>
  );
}
