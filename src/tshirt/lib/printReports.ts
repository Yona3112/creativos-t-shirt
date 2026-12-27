import type { AppState, Order, Settings, StockEntry } from './types';
import { activeBrands, brandColors, computeStock, lowColorStockList, negativeStockList, parseVKey, vkey } from './inventory';
import { money } from './money';
import { folioLabel } from './ids';
import { dayKey, fmtDateTime } from './time';
import { STATUS_LABEL } from './actions';
import { db } from './db';
import { getState } from './store';
import { fetchSharedPhoto } from './sync';
import { toast } from '../components/ui';

import { escapeHtml, safeCssColor } from '../../lib/html';
import { openHtmlInPrintModal, openAsyncHtmlInPrintModal } from '../../services/printerService';

function esc(s: string | number | null | undefined): string {
  return escapeHtml(s);
}

function safeHex(s: string | null | undefined): string {
  return safeCssColor(s);
}

function buildPrintHtml(title: string, bodyHtml: string, extraCss = '', _autoPrint = false): string {
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${esc(title)}</title>
  <style>
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 18px;
      font-size: 12px;
      line-height: 1.4;
    }
    .no-print {
      display: none;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 14px;
    }
    .header h1 {
      margin: 0;
      font-size: 20px;
      font-weight: 900;
      letter-spacing: -0.02em;
    }
    .header .sub {
      font-size: 11px;
      color: #475569;
      margin-top: 2px;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 14px;
    }
    .kpi {
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 8px 12px;
      background: #f8fafc;
    }
    .kpi .lbl {
      font-size: 10px;
      font-weight: 800;
      text-transform: uppercase;
      color: #64748b;
    }
    .kpi .val {
      font-size: 16px;
      font-weight: 900;
      color: #0f172a;
      margin-top: 2px;
    }
    h2 {
      font-size: 13px;
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      margin: 14px 0 6px 0;
      color: #1e293b;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      font-size: 11.5px;
    }
    th, td {
      border: 1px solid #cbd5e1;
      padding: 6px 8px;
      text-align: left;
      vertical-align: top;
    }
    th {
      background: #f1f5f9;
      font-weight: 800;
      font-size: 10.5px;
      text-transform: uppercase;
      color: #334155;
    }
    .center { text-align: center; }
    .right { text-align: right; }
    .bold { font-weight: 800; }
    .swatch {
      display: inline-block;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      border: 1px solid rgba(0,0,0,0.25);
      vertical-align: middle;
      margin-right: 5px;
    }
    .badge {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 6px;
      font-size: 10px;
      font-weight: 800;
    }
    .badge-paid {
      background: #dcfce7;
      color: #166534;
      border: 1px solid #86efac;
    }
    .badge-unpaid {
      background: #fee2e2;
      color: #991b1b;
      border: 1px solid #fca5a5;
    }
    .badge-pending-store {
      background: #fef3c7;
      color: #92400e;
      border: 1px solid #fcd34d;
    }
    .badge-low {
      background: #fef3c7;
      color: #92400e;
      border: 1px solid #fcd34d;
    }
    .badge-size {
      display: inline-block;
      background: #0f172a;
      color: #ffffff;
      padding: 2px 7px;
      border-radius: 5px;
      font-weight: 900;
      font-size: 11px;
      margin: 1px 2px;
    }
    ${extraCss}
    @media print {
      body { padding: 0; }
      .no-print { display: none !important; }
      tr, .order-card { page-break-inside: avoid; break-inside: avoid; }
    }
  </style>
</head>
<body>
  ${bodyHtml}
</body>
</html>`;
}

function openPrintDocument(title: string, bodyHtml: string): void {
  openHtmlInPrintModal(buildPrintHtml(title, bodyHtml, '', false), title);
}

/**
 * Imprime el reporte completo de Inventario (Matriz por Marca, Color y Talla + Alertas 1–10 uds + Ya Estampadas).
 */
export function printInventoryReport(
  state: AppState,
  options?: { brandFilter?: string; colorFilter?: string }
): void {
  const info = computeStock(state);
  const { stock } = info;
  const { settings } = state;
  const brands = activeBrands(state).filter((b) =>
    !options?.brandFilter || options.brandFilter === 'all' ? true : b.id === options.brandFilter
  );
  const sizes = settings.sizes;
  const threshold = settings.lowStock || 10;

  let grandTotal = 0;
  let grandAvailable = 0;
  let grandNegative = 0;
  const sizeTotals = new Map<string, number>();
  sizes.forEach((sz) => sizeTotals.set(sz, 0));

  const matrixRowsHtml: string[] = [];

  for (const brand of brands) {
    const colors = brandColors(state, brand.id).filter((c) =>
      !options?.colorFilter || options.colorFilter === 'all' ? true : c.name === options.colorFilter
    );
    for (const color of colors) {
      let rowTotal = 0;
      const sizeCells: string[] = [];
      for (const sz of sizes) {
        const val = stock.get(vkey(brand.id, color.id, sz)) || 0;
        rowTotal += val;
        if (val > 0) grandAvailable += val;
        else if (val < 0) grandNegative += Math.abs(val);
        sizeTotals.set(sz, (sizeTotals.get(sz) || 0) + val);
        const cellStyle =
          val < 0
            ? 'background:#fef2f2;color:#b91c1c;font-weight:800;'
            : val === 0
            ? 'color:#94a3b8;'
            : val <= threshold
            ? 'background:#fffbeb;color:#92400e;'
            : '';
        sizeCells.push(
          `<td class="center ${val > 0 ? 'bold' : ''}" style="${cellStyle}">${val}</td>`
        );
      }
      grandTotal += rowTotal;

      const statusBadge =
        rowTotal < 0
          ? `<span class="badge badge-unpaid">Por cubrir: −${Math.abs(rowTotal)}</span>`
          : rowTotal >= 1 && rowTotal <= threshold
          ? `<span class="badge badge-low">⚠️ Quedan ${rowTotal} uds (1–${threshold})</span>`
          : rowTotal > threshold
          ? `<span class="badge badge-paid">✓ En stock (${rowTotal})</span>`
          : `<span style="color:#94a3b8;font-size:10px;">0 uds</span>`;

      matrixRowsHtml.push(`
        <tr>
          <td class="bold">${esc(brand.name)}</td>
          <td>
            <span class="swatch" style="background:${safeHex(color.hex)}"></span>
            <span class="bold">${esc(color.name)}</span>
            <span style="color:#64748b;font-family:monospace;font-size:10px;"> (${esc(color.code)})</span>
          </td>
          ${sizeCells.join('')}
          <td class="right bold" style="font-size:13px;${rowTotal < 0 ? 'color:#b91c1c;' : ''}">${rowTotal}</td>
          <td class="center">${statusBadge}</td>
        </tr>
      `);
    }
  }

  const lowColors = lowColorStockList(state, info);
  const negativeVariants = negativeStockList(state, info);
  const readyMade = (state.readyMadeStock || []).filter((r) => !r.deleted && r.qty > 0);
  const readyMadeTotal = readyMade.reduce((s, r) => s + r.qty, 0);

  const negativeHtml =
    negativeVariants.length > 0
      ? `
    <h2 style="color:#b91c1c;">📦 Camisas Facturadas por Pedido (Por Cubrir: −${grandNegative} uds)</h2>
    <table>
      <thead>
        <tr>
          <th>Marca</th>
          <th>Color</th>
          <th class="center">Talla</th>
          <th class="right">Saldo en Negativo</th>
          <th class="right">Por Cubrir al Ingresar</th>
        </tr>
      </thead>
      <tbody>
        ${negativeVariants
          .map(
            (nv) => `
          <tr>
            <td class="bold">${esc(nv.brand.name)}</td>
            <td>
              <span class="swatch" style="background:${safeHex(nv.color.hex)}"></span>
              <span class="bold">${esc(nv.color.name)}</span>
            </td>
            <td class="center"><span class="badge-size">${esc(nv.size)}</span></td>
            <td class="right bold" style="color:#b91c1c;">${nv.stock}</td>
            <td class="right bold"><span class="badge badge-unpaid">Faltan ${nv.needed} uds</span></td>
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  `
      : '';

  const lowColorsHtml =
    lowColors.length > 0
      ? `
    <h2>⚠️ Colores por Agotarse (Entre 1 y ${threshold} unidades · Excluye colores en 0)</h2>
    <table>
      <thead>
        <tr>
          <th>Marca</th>
          <th>Color</th>
          <th>Desglose por Tallas Disponibles</th>
          <th class="right">Total Restante</th>
        </tr>
      </thead>
      <tbody>
        ${lowColors
          .map(
            (lc) => `
          <tr>
            <td class="bold">${esc(lc.brand.name)}</td>
            <td>
              <span class="swatch" style="background:${safeHex(lc.color.hex)}"></span>
              <span class="bold">${esc(lc.color.name)}</span>
            </td>
            <td>${lc.sizesBreakdown.map((sb) => `<span class="badge-size">${esc(sb.size)}: ${sb.qty}</span>`).join(' ')}</td>
            <td class="right bold"><span class="badge badge-low">⚠️ ${lc.totalStock} uds</span></td>
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  `
      : '';

  const readyMadeHtml =
    readyMade.length > 0
      ? `
    <h2>⚡ Prendas Ya Estampadas (Listas para Entrega Inmediata)</h2>
    <table>
      <thead>
        <tr>
          <th>Marca · Color</th>
          <th class="center">Talla</th>
          <th>Diseño Estampado</th>
          <th>Notas</th>
          <th class="right">Precio</th>
          <th class="right">Cantidad</th>
        </tr>
      </thead>
      <tbody>
        ${readyMade
          .map(
            (r) => `
          <tr>
            <td>
              <span class="swatch" style="background:${safeHex(r.colorHex)}"></span>
              <span class="bold">${esc(r.brandName)} · ${esc(r.colorName)}</span>
            </td>
            <td class="center"><span class="badge-size">${esc(r.size)}</span></td>
            <td class="bold">${esc(r.designName)}</td>
            <td>${esc(r.notes || '—')}</td>
            <td class="right">${esc(money(r.price))}</td>
            <td class="right bold">${r.qty}</td>
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  `
      : '';

  const bodyHtml = `
    <div class="header">
      <div>
        <h1>${esc(settings.storeName || 'Creativos Gift Shop')} · Reporte de Inventario</h1>
        <div class="sub">${esc([settings.storeAddress, settings.storeCity, settings.storePhone].filter(Boolean).join(' · '))}</div>
      </div>
      <div class="right">
        <div class="bold">Fecha de Impresión</div>
        <div class="sub">${esc(fmtDateTime(Date.now()))}</div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi">
        <div class="lbl">Disponibles en Estante</div>
        <div class="val">${grandAvailable} uds</div>
        ${grandNegative > 0 ? `<div class="sub" style="color:#b91c1c;font-weight:800;">Por cubrir: −${grandNegative} uds</div>` : ''}
      </div>
      <div class="kpi">
        <div class="lbl">Colores en Alerta (1–${threshold} uds)</div>
        <div class="val" style="color:#b45309;">${lowColors.length} colores</div>
      </div>
      <div class="kpi">
        <div class="lbl">Prendas Ya Estampadas</div>
        <div class="val" style="color:#4338ca;">${readyMadeTotal} uds</div>
      </div>
      <div class="kpi">
        <div class="lbl">Marcas Activas</div>
        <div class="val">${brands.length}</div>
      </div>
    </div>

    ${negativeHtml}
    ${lowColorsHtml}

    <h2>👕 Matriz de Inventario por Marca, Color y Talla</h2>
    <table>
      <thead>
        <tr>
          <th>Marca</th>
          <th>Color</th>
          ${sizes.map((sz) => `<th class="center">${esc(sz)}</th>`).join('')}
          <th class="right">Total Color</th>
          <th class="center">Estado</th>
        </tr>
      </thead>
      <tbody>
        ${matrixRowsHtml.join('')}
      </tbody>
      <tfoot>
        <tr style="background:#f1f5f9;font-weight:900;">
          <td colspan="2" class="bold">TOTAL POR TALLA</td>
          ${sizes.map((sz) => `<td class="center bold">${sizeTotals.get(sz) || 0}</td>`).join('')}
          <td class="right bold" style="font-size:14px;">${grandTotal}</td>
          <td></td>
        </tr>
      </tfoot>
    </table>

    ${readyMadeHtml}
  `;

  openPrintDocument(`Inventario - ${settings.storeName}`, bodyHtml);
}

/**
 * Resuelve la fuente de imagen de un diseño (desde IndexedDB local o Firestore compartido)
 * usando primero `photoId` del ítem, luego fallback en catálogo por id/código/nombre y por último `order.photoId`.
 */
export async function resolveOrderPhotosMap(orders: Order[]): Promise<Map<string, string>> {
  const photoMap = new Map<string, string>();
  const designs = getState().catalogDesigns || [];
  const findFallbackPhotoId = (
    designId?: string | null,
    designCode?: string | null,
    designName?: string | null
  ): string | null => {
    const match = designs.find(
      (d) =>
        !d.deleted &&
        d.photoId &&
        ((designId && d.id === designId) ||
          (designCode && d.code && d.code.toLowerCase() === designCode.toLowerCase()) ||
          (designName && d.name.toLowerCase() === designName.toLowerCase()))
    );
    return match?.photoId || null;
  };

  const wantedIds = new Set<string>();
  for (const o of orders) {
    if (o.photoId) wantedIds.add(o.photoId);
    const orderFb = findFallbackPhotoId(o.designId, o.designCode, o.designName);
    if (orderFb) wantedIds.add(orderFb);
    for (const it of o.items) {
      if (it.photoId) wantedIds.add(it.photoId);
      const itFb = findFallbackPhotoId(it.designId, it.designCode, it.designName);
      if (itFb) wantedIds.add(itFb);
    }
  }

  const idList = Array.from(wantedIds);
  if (idList.length === 0) return photoMap;

  try {
    const localRows = await db.photos.where('id').anyOf(idList).toArray();
    for (const row of localRows) {
      if (row?.data) photoMap.set(row.id, row.data);
    }
  } catch {
    /* continuar con fetchSharedPhoto */
  }

  const missing = idList.filter((id) => !photoMap.has(id));
  if (missing.length > 0) {
    await Promise.all(
      missing.map(async (id) => {
        try {
          const data = await fetchSharedPhoto(id);
          if (data) photoMap.set(id, data);
        } catch {
          /* ignorar fallo de red */
        }
      })
    );
  }
  return photoMap;
}

export function lookupOrderDesignThumb(
  opts: {
    photoId?: string | null;
    photoUrl?: string | null;
    designId?: string | null;
    designCode?: string | null;
    designName?: string | null;
    orderPhotoId?: string | null;
  },
  photoMap: Map<string, string>,
  catalogDesigns = getState().catalogDesigns || []
): string | null {
  const match = catalogDesigns.find(
    (d) =>
      !d.deleted &&
      d.photoId &&
      ((opts.designId && d.id === opts.designId) ||
        (opts.designCode && d.code && d.code.toLowerCase() === opts.designCode.toLowerCase()) ||
        (opts.designName && d.name.toLowerCase() === opts.designName.toLowerCase()))
  );
  // Priorizar el PNG original maestro del catálogo en máxima resolución cuando existe coincidencia
  if (match?.photoId && photoMap.has(match.photoId)) return photoMap.get(match.photoId) || null;
  if (opts.photoId && photoMap.has(opts.photoId)) return photoMap.get(opts.photoId) || null;
  if (opts.photoUrl && (opts.photoUrl.startsWith('data:') || opts.photoUrl.startsWith('http'))) return opts.photoUrl;
  if (opts.orderPhotoId && photoMap.has(opts.orderPhotoId)) {
    return photoMap.get(opts.orderPhotoId) || null;
  }
  return null;
}

const SHIRT_SIZE_ORDER = ['2XS', 'XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', 'XXL', '3XL', 'XXXL', '4XL'];

export function compareShirtSize(a: string, b: string): number {
  const ia = SHIRT_SIZE_ORDER.indexOf((a || '').trim().toUpperCase());
  const ib = SHIRT_SIZE_ORDER.indexOf((b || '').trim().toUpperCase());
  const ra = ia >= 0 ? ia : 999;
  const rb = ib >= 0 ? ib : 999;
  return ra - rb || (a || '').localeCompare(b || '');
}

const EXPLICIT_PLAIN_RE = /^(camisa\s+lisa|lisa|sin\s+dise[ñn]o|sin\s+estampado)$/i;

function isExplicitPlainLabel(name?: string | null): boolean {
  return EXPLICIT_PLAIN_RE.test((name || '').trim());
}

function itemHasOwnDesign(it: Order['items'][number]): boolean {
  return Boolean(
    it.photoId ||
      it.photoUrl ||
      it.designId ||
      it.designCode ||
      (it.designName && !isExplicitPlainLabel(it.designName))
  );
}

export interface ResolvedItemDesign {
  hasPrint: boolean;
  photoId: string | null;
  photoUrl: string | null;
  designId: string | null;
  designCode: string | null;
  designName: string | null;
  orderPhotoId: string | null;
  placement: Order['placement'] | null;
  designLabel: string;
}

/**
 * Resuelve el diseño efectivo de una prenda dentro de un pedido evitando contaminar
 * camisas lisas en pedidos mixtos con el diseño de otra prenda del mismo pedido.
 */
export function resolveOrderItemDesign(
  order: Pick<Order, 'items' | 'photoId' | 'designId' | 'designCode' | 'designName' | 'placement' | 'workType'>,
  item: Order['items'][number]
): ResolvedItemDesign {
  const plain: ResolvedItemDesign = {
    hasPrint: false,
    photoId: null,
    photoUrl: null,
    designId: null,
    designCode: null,
    designName: null,
    orderPhotoId: null,
    placement: null,
    designLabel: 'Camisa Lisa (Sin estampado)'
  };

  if (itemHasOwnDesign(item)) {
    const matchesOrderDesign =
      (!item.designId || !order.designId || item.designId === order.designId) &&
      (!item.designName || !order.designName || item.designName === order.designName);
    const label = item.designName
      ? `${item.designCode ? `[${item.designCode}] ` : ''}${item.designName}`
      : 'Diseño Personalizado';
    return {
      hasPrint: true,
      photoId: item.photoId || null,
      photoUrl: item.photoUrl || null,
      designId: item.designId || null,
      designCode: item.designCode || null,
      designName: item.designName || null,
      orderPhotoId: !item.photoId && !item.photoUrl && matchesOrderDesign ? order.photoId || null : null,
      placement: item.placement || order.placement || 'center',
      designLabel: label
    };
  }

  if (isExplicitPlainLabel(item.designName)) return plain;

  const anyItemHasDesign = (order.items || []).some(itemHasOwnDesign);
  const orderWorkIsPlain = (order.workType || '').toLowerCase().includes('lisa');
  if (anyItemHasDesign || orderWorkIsPlain) return plain;

  const orderHasDesign = Boolean(
    order.photoId ||
      order.designId ||
      order.designCode ||
      (order.designName && !isExplicitPlainLabel(order.designName))
  );
  if (!orderHasDesign) return plain;

  const label = order.designName
    ? `${order.designCode ? `[${order.designCode}] ` : ''}${order.designName}`
    : 'Diseño Personalizado';
  return {
    hasPrint: true,
    photoId: order.photoId || null,
    photoUrl: null,
    designId: order.designId || null,
    designCode: order.designCode || null,
    designName: order.designName || null,
    orderPhotoId: order.photoId || null,
    placement: item.placement || order.placement || 'center',
    designLabel: label
  };
}

export interface WorkshopItemGroup {
  key: string;
  brandName: string;
  colorName: string;
  colorHex: string;
  resolved: ResolvedItemDesign;
  sizes: { size: string; qty: number }[];
  totalQty: number;
}

/**
 * Agrupa prendas idénticas dentro de un pedido (misma marca, color, diseño y ubicación)
 * para mostrar 1 sola miniatura nítida con todas sus tallas ordenadas (XS → 3XL),
 * ahorrando espacio y facilitando la lectura en Taller.
 */
export function groupOrderItemsForWorkshop(
  order: Pick<Order, 'items' | 'photoId' | 'designId' | 'designCode' | 'designName' | 'placement' | 'workType'>
): WorkshopItemGroup[] {
  const map = new Map<string, WorkshopItemGroup>();
  for (const it of order.items || []) {
    const resolved = resolveOrderItemDesign(order, it);
    const designKey = resolved.hasPrint
      ? [
          resolved.designId || '',
          resolved.designCode || '',
          resolved.designName || '',
          resolved.photoId || '',
          resolved.photoUrl || '',
          resolved.placement || 'center'
        ].join('|')
      : '__PLAIN__';
    const gKey = `${it.brandName}|${it.colorName}|${it.colorHex || ''}|${designKey}`;
    const prev = map.get(gKey);
    if (prev) {
      prev.totalQty += it.qty;
      const existingSize = prev.sizes.find(
        (s) => s.size.trim().toUpperCase() === (it.size || '').trim().toUpperCase()
      );
      if (existingSize) {
        existingSize.qty += it.qty;
      } else {
        prev.sizes.push({ size: it.size, qty: it.qty });
      }
    } else {
      map.set(gKey, {
        key: gKey,
        brandName: it.brandName,
        colorName: it.colorName,
        colorHex: it.colorHex || '#1A1A1C',
        resolved,
        sizes: [{ size: it.size, qty: it.qty }],
        totalQty: it.qty
      });
    }
  }
  const groups = Array.from(map.values());
  for (const g of groups) {
    g.sizes.sort((a, b) => compareShirtSize(a.size, b.size));
  }
  return groups;
}

/**
 * Imprime los Pedidos del Día (o lista filtrada) en diseño compacto y claro para Taller:
 * agrupa tallas del mismo diseño/color con miniatura nítida y rejilla 2 columnas para caber
 * en la menor cantidad de hojas posible sin perder claridad visual.
 */
export function printDailyOrdersReport(
  orders: Order[],
  settings: Settings,
  periodLabel = 'Pedidos del Día'
): void {
  const activeOrders = orders.filter((o) => !o.deleted && o.status !== 'cancelado');

  openAsyncHtmlInPrintModal(`${periodLabel} - ${settings.storeName}`, async () => {
    const photoMap = await resolveOrderPhotosMap(activeOrders);
    const catalogDesigns = getState().catalogDesigns || [];
    const lookupPhotoSrc = (opts: Parameters<typeof lookupOrderDesignThumb>[0]) =>
      lookupOrderDesignThumb(opts, photoMap, catalogDesigns);

    let totalRevenue = 0;
    let totalPaid = 0;
    let totalPending = 0;
    let totalUnits = 0;

    // Resumen compacto de camisas en blanco a sacar de estante (solo cuando hay 2+ pedidos)
    const shelfMap = new Map<
      string,
      { brandName: string; colorName: string; colorHex: string; size: string; qty: number }
    >();

    for (const o of activeOrders) {
      totalRevenue += o.total;
      totalPaid += o.deposit;
      totalPending += o.balance;
      for (const it of o.items) {
        totalUnits += it.qty;
        const sKey = `${it.brandName}|${it.colorName}|${it.size}`;
        const prev = shelfMap.get(sKey);
        if (prev) prev.qty += it.qty;
        else {
          shelfMap.set(sKey, {
            brandName: it.brandName,
            colorName: it.colorName,
            colorHex: it.colorHex || '#111827',
            size: it.size,
            qty: it.qty
          });
        }
      }
    }

    const shelfList = Array.from(shelfMap.values()).sort(
      (a, b) =>
        a.brandName.localeCompare(b.brandName) ||
        a.colorName.localeCompare(b.colorName) ||
        compareShirtSize(a.size, b.size)
    );

    const ordersCardsHtml = activeOrders.map((o) => {
      const isPaid = o.balance <= 0;
      const isPendingStore = o.balance > 0 && o.deposit <= 0;
      const groups = groupOrderItemsForWorkshop(o);
      const useTwoCols = groups.length >= 2;

      const itemsHtml = groups
        .map((g) => {
          const resolved = g.resolved;
          const itemImg = resolved.hasPrint
            ? lookupPhotoSrc({
                photoId: resolved.photoId,
                photoUrl: resolved.photoUrl,
                designId: resolved.designId,
                designCode: resolved.designCode,
                designName: resolved.designName,
                orderPhotoId: resolved.orderPhotoId
              })
            : null;

          const hasPrint = resolved.hasPrint;
          const itemDesignLabel = resolved.designLabel;
          const rawPlace = resolved.placement;
          const placeLabel = hasPrint
            ? rawPlace === 'back'
              ? 'ESPALDA'
              : rawPlace === 'pocket'
              ? 'BOLSILLO'
              : 'FRENTE'
            : 'LISA (SIN DISEÑO)';
          const placeClass = hasPrint
            ? rawPlace === 'back'
              ? 'pill-side pill-back'
              : rawPlace === 'pocket'
              ? 'pill-side pill-pocket'
              : 'pill-side pill-front'
            : 'pill-side pill-plain';

          const thumbHtml = itemImg
            ? `<div class="thumb-frame" style="background:${safeHex(g.colorHex || '#f1f5f9')}"><img src="${esc(itemImg)}" alt="${esc(itemDesignLabel)}" /></div>`
            : `<div class="thumb-frame thumb-plain" style="background:${safeHex(g.colorHex || '#f1f5f9')}"><span>${hasPrint ? '🎨' : 'LISA'}</span></div>`;

          const sizesHtml = g.sizes
            .map((sz) => `<span class="badge-size">${esc(sz.size)} × ${sz.qty}</span>`)
            .join('');

          return `
            <div class="item-tile">
              ${thumbHtml}
              <div class="item-meta">
                <div class="item-top">
                  <span class="swatch" style="background:${safeHex(g.colorHex)}"></span>
                  <strong>${esc(g.colorName)}</strong>
                  <span class="muted">· ${esc(g.brandName)}</span>
                </div>
                <div class="item-design">${esc(itemDesignLabel)}</div>
                <div class="item-place-row">
                  <span class="${placeClass}">${esc(placeLabel)}</span>
                  <span class="muted bold">${g.totalQty} ${g.totalQty === 1 ? 'ud' : 'uds'}</span>
                </div>
                <div class="item-sizes">${sizesHtml}</div>
              </div>
            </div>
          `;
        })
        .join('');

      const paymentBadge = isPaid
        ? `<span class="badge badge-paid">PAGADO 100% · ${esc(money(o.total))}</span>`
        : isPendingStore
        ? `<span class="badge badge-pending-store">COBRAR EN TIENDA · ${esc(money(o.balance))}</span>`
        : `<span class="badge badge-unpaid">SALDO · ${esc(money(o.balance))}</span>`;

      const addressText = o.shipTo.address?.trim()
        ? `📍 ${esc(o.shipTo.address.trim())}`
        : '🏪 Recoge en tienda';

      const orderUnits = o.items.reduce((s, x) => s + x.qty, 0);

      return `
        <article class="order-card">
          <div class="order-head">
            <div class="order-head-left">
              <span class="folio">${esc(folioLabel(o.folio))}</span>
              <span class="pill-work">${esc(o.workType)}</span>
              <span class="pill-status">${esc(STATUS_LABEL[o.status])}</span>
              <span class="muted bold">${orderUnits} ${orderUnits === 1 ? 'prenda' : 'prendas'}</span>
            </div>
            <div class="order-head-right">${paymentBadge}</div>
          </div>

          <div class="client-bar">
            <strong>${esc(o.shipTo.name || 'Cliente Mostrador')}</strong>
            ${o.shipTo.phone ? `<span>· 📞 ${esc(o.shipTo.phone)}</span>` : ''}
            <span>· ${addressText}</span>
            ${
              o.carrier || o.trackingNumber
                ? `<span class="ship-tag">· 🚚 ${esc(o.carrier || 'Envío')}${
                    o.trackingNumber ? ` (${esc(o.trackingNumber)})` : ''
                  }</span>`
                : ''
            }
          </div>

          ${o.notes ? `<div class="note-box">📝 <strong>Nota taller:</strong> ${esc(o.notes)}</div>` : ''}

          <div class="items-grid ${useTwoCols ? 'items-grid-2' : 'items-grid-1'}">
            ${itemsHtml}
          </div>
        </article>
      `;
    });

    const shelfHtml =
      activeOrders.length > 1 && shelfList.length > 0
        ? `
      <section class="shelf-box">
        <div class="shelf-title">📦 Sacar de Estante Primero (${totalUnits} camisas en ${activeOrders.length} pedidos)</div>
        <div class="shelf-chips">
          ${shelfList
            .map(
              (p) => `
            <span class="shelf-chip">
              <span class="swatch" style="background:${safeHex(p.colorHex)}"></span>
              <strong>${p.qty}×</strong> ${esc(p.colorName)}
              <span class="shelf-size">${esc(p.size)}</span>
            </span>
          `
            )
            .join('')}
        </div>
      </section>
    `
        : '';

    const appleCardsCss = `
      @page { margin: 8mm; }
      body { padding: 10px; font-size: 11px; }
      .header { padding-bottom: 6px; margin-bottom: 8px; }
      .header h1 { font-size: 16px; }
      .kpi-strip {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 8px;
        padding: 6px 10px;
        border: 1px solid #e2e8f0;
        border-radius: 10px;
        background: #f8fafc;
        font-size: 10.5px;
      }
      .kpi-strip span { color: #475569; }
      .kpi-strip strong { color: #0f172a; }
      .shelf-box {
        border: 1px solid #cbd5e1;
        border-radius: 10px;
        background: #f8fafc;
        padding: 7px 10px;
        margin-bottom: 8px;
      }
      .shelf-title {
        font-size: 10px;
        font-weight: 900;
        text-transform: uppercase;
        color: #334155;
        margin-bottom: 5px;
      }
      .shelf-chips { display: flex; flex-wrap: wrap; gap: 5px; }
      .shelf-chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        background: #ffffff;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        padding: 2px 6px;
        font-size: 10px;
        font-weight: 700;
      }
      .shelf-size {
        background: #0f172a;
        color: #ffffff;
        border-radius: 4px;
        padding: 0 5px;
        font-size: 9.5px;
        font-weight: 900;
      }
      .order-card {
        border: 1.5px solid #cbd5e1;
        border-radius: 12px;
        background: #ffffff;
        margin-bottom: 8px;
        overflow: hidden;
        page-break-inside: avoid;
        break-inside: avoid;
      }
      .order-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        background: #f1f5f9;
        border-bottom: 1px solid #e2e8f0;
        padding: 6px 10px;
      }
      .order-head-left {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
      }
      .order-head-right { text-align: right; }
      .folio {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 13px;
        font-weight: 900;
        color: #0f172a;
      }
      .pill-status {
        display: inline-block;
        background: #ffffff;
        border: 1px solid #cbd5e1;
        color: #1e293b;
        border-radius: 999px;
        padding: 1px 7px;
        font-size: 9.5px;
        font-weight: 800;
      }
      .pill-work {
        display: inline-block;
        background: #0f172a;
        color: #ffffff;
        border-radius: 999px;
        padding: 1px 7px;
        font-size: 9.5px;
        font-weight: 700;
      }
      .client-bar {
        padding: 5px 10px;
        background: #fafafa;
        border-bottom: 1px solid #f1f5f9;
        font-size: 10.5px;
        color: #334155;
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
      }
      .ship-tag { color: #0369a1; font-weight: 700; }
      .note-box {
        margin: 6px 10px 0 10px;
        font-size: 10.5px;
        background: #fef3c7;
        border: 1px solid #fde68a;
        color: #92400e;
        padding: 4px 8px;
        border-radius: 7px;
      }
      .items-grid {
        display: grid;
        gap: 7px;
        padding: 8px 10px;
      }
      .items-grid-1 { grid-template-columns: 1fr; }
      .items-grid-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .item-tile {
        display: flex;
        align-items: center;
        gap: 9px;
        padding: 6px;
        border: 1px solid #e2e8f0;
        border-radius: 10px;
        background: #ffffff;
      }
      .thumb-frame {
        width: 84px;
        height: 84px;
        flex-shrink: 0;
        border-radius: 10px;
        border: 1px solid rgba(15, 23, 42, 0.16);
        padding: 4px;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
      }
      .thumb-frame img {
        width: 100%;
        height: 100%;
        object-fit: contain;
        display: block;
      }
      .thumb-plain {
        font-size: 10px;
        font-weight: 900;
        color: #94a3b8;
      }
      .item-meta { flex: 1; min-width: 0; }
      .item-top {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 4px;
        font-size: 11px;
      }
      .item-design {
        margin-top: 2px;
        font-size: 11.5px;
        font-weight: 800;
        color: #0f172a;
        line-height: 1.2;
      }
      .item-place-row {
        margin-top: 4px;
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .pill-side {
        display: inline-block;
        border-radius: 6px;
        padding: 2px 7px;
        font-size: 9.5px;
        font-weight: 900;
        letter-spacing: 0.02em;
      }
      .pill-back { background: #1d4ed8; color: #ffffff; }
      .pill-front { background: #b45309; color: #ffffff; }
      .pill-pocket { background: #0f766e; color: #ffffff; }
      .pill-plain { background: #e2e8f0; color: #475569; }
      .item-sizes {
        margin-top: 5px;
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
      }
      .badge-size {
        background: #0f172a;
        color: #ffffff;
        padding: 2px 7px;
        border-radius: 6px;
        font-weight: 900;
        font-size: 11px;
      }
      .muted { color: #64748b; font-size: 10px; }
    `;

    const bodyHtml = `
      <div class="header">
        <div>
          <h1>${esc(settings.storeName || 'Creativos Gift Shop')} · ${esc(periodLabel)}</h1>
          <div class="sub">Guía Visual de Taller · Imagen del diseño, color, ubicación y tallas</div>
        </div>
        <div class="right">
          <div class="bold">${esc(fmtDateTime(Date.now()))}</div>
          <div class="sub">${activeOrders.length} pedido(s) · ${totalUnits} prenda(s)</div>
        </div>
      </div>

      ${
        activeOrders.length > 1
          ? `<div class="kpi-strip">
              <span>Pedidos: <strong>${activeOrders.length}</strong> (${totalUnits} uds)</span>
              <span>· Total: <strong>${esc(money(totalRevenue))}</strong></span>
              <span>· Cobrado: <strong style="color:#15803d;">${esc(money(totalPaid))}</strong></span>
              <span>· Pendiente: <strong style="color:#dc2626;">${esc(money(totalPending))}</strong></span>
            </div>`
          : ''
      }

      ${shelfHtml}

      ${
        ordersCardsHtml.length > 0
          ? ordersCardsHtml.join('')
          : `<div style="border:1px dashed #cbd5e1;border-radius:12px;padding:18px;text-align:center;color:#64748b;">No hay pedidos para mostrar en esta selección</div>`
      }
    `;

    return buildPrintHtml(`${periodLabel} - ${settings.storeName}`, bodyHtml, appleCardsCss, false);
  });
}

/**
 * Imprime el comprobante detallado de un Lote de Ingreso (ING-XXXX) o Cuadre Físico (CUA-XXXX)
 * mostrando qué había antes, cuánto ingresó o se ajustó ese día, y cuánto quedó en sistema.
 */
export function printStockEntryReport(state: AppState, entry: StockEntry): void {
  const { settings } = state;
  const code = entry.folio;
  const entryDay = dayKey(entry.createdAt);
  const totalUnits = entry.lines.reduce((s, l) => s + l.qty, 0);
  const isCuadre = entry.kind === 'cuadre';

  const brandMap = new Map(state.brands.map((b) => [b.id, b]));
  const colorMap = new Map(state.colors.map((c) => [c.id, c]));

  const rowsHtml = entry.lines
    .map((ln) => {
      const { brandId, colorId, size } = parseVKey(ln.key);
      const brand = brandMap.get(brandId);
      const color = colorMap.get(colorId);
      const diffLabel = ln.qty > 0 ? `+${ln.qty}` : `${ln.qty}`;
      const diffStyle =
        ln.qty > 0
          ? 'color:#15803d;font-weight:900;'
          : ln.qty < 0
          ? 'color:#dc2626;font-weight:900;'
          : 'color:#64748b;';

      return `
        <tr>
          <td class="bold">${esc(brand?.name || brandId)}</td>
          <td>
            <span class="swatch" style="background:${safeHex(color?.hex || '#111111')}"></span>
            <span class="bold">${esc(color?.name || colorId)}</span>
          </td>
          <td class="center"><span class="badge-size">${esc(size)}</span></td>
          <td class="right">${ln.before}</td>
          <td class="right" style="${diffStyle}">${esc(diffLabel)}</td>
          <td class="right bold" style="font-size:13px;">${ln.after}</td>
        </tr>
      `;
    })
    .join('');

  const bodyHtml = `
    <div class="header">
      <div>
        <h1>${esc(settings.storeName || 'Creativos Gift Shop')} · ${
    isCuadre ? 'Acta de Cuadre Físico' : 'Comprobante de Ingreso de Inventario'
  }</h1>
        <div class="sub">Folio: <strong>${esc(code)}</strong> · Fecha: ${esc(entryDay)} · Nota: ${esc(entry.note || '—')}</div>
      </div>
      <div class="right">
        <div class="bold">Registrado el</div>
        <div class="sub">${esc(fmtDateTime(entry.createdAt))}</div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi">
        <div class="lbl">Folio</div>
        <div class="val">${esc(code)}</div>
      </div>
      <div class="kpi">
        <div class="lbl">Fecha del Día</div>
        <div class="val">${esc(entryDay)}</div>
      </div>
      <div class="kpi">
        <div class="lbl">${isCuadre ? 'Diferencia Neta' : 'Unidades Ingresadas'}</div>
        <div class="val" style="color:${totalUnits >= 0 ? '#15803d' : '#dc2626'};">${totalUnits > 0 ? `+${totalUnits}` : totalUnits} uds</div>
      </div>
      <div class="kpi">
        <div class="lbl">Tallas / Variantes</div>
        <div class="val">${entry.lines.length}</div>
      </div>
    </div>

    <h2>📋 Comparación: Lo que Había vs ${isCuadre ? 'Ajuste de Cuadre' : 'Lo que Ingresó'} vs Lo que Quedó</h2>
    <table>
      <thead>
        <tr>
          <th>Marca</th>
          <th>Color</th>
          <th class="center">Talla</th>
          <th class="right">Había (Antes)</th>
          <th class="right">${isCuadre ? 'Diferencia' : 'Ingresó (+)'}</th>
          <th class="right">Quedó (Hay)</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>
  `;

  openPrintDocument(`${code} - ${settings.storeName}`, bodyHtml);
}

