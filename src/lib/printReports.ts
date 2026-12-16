import type { AppState, Color, Order, Settings, StockEntry } from './types';
import { activeBrands, activeProducts, brandColors, computeStock, lowColorStockList, negativeStockList, parseVKey, vkey } from './inventory';
import { money } from './money';
import { folioLabel } from './ids';
import { dayKey, fmtDateTime } from './time';
import { STATUS_LABEL } from './actions';
import { db } from './db';
import { getState } from './store';
import { fetchSharedPhoto } from './sync';
import { openInAppPrintPortal, showPrintLoadingPortal } from './printEngine';

function esc(s: string | number | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildReportPortalStyles(extraCss = ''): string {
  return `
    #cgs-print-portal .cgs-print-sheet {
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      font-size: 12px;
      line-height: 1.4;
    }
    #cgs-print-portal .cgs-print-sheet * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    #cgs-print-portal .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 14px;
    }
    #cgs-print-portal .header h1 {
      margin: 0;
      font-size: 20px;
      font-weight: 900;
      letter-spacing: -0.02em;
    }
    #cgs-print-portal .header .sub {
      font-size: 11px;
      color: #475569;
      margin-top: 2px;
    }
    #cgs-print-portal .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 14px;
    }
    @media (max-width: 640px) {
      #cgs-print-portal .kpi-grid {
        grid-template-columns: repeat(2, 1fr);
      }
    }
    @media print {
      #cgs-print-portal .kpi-grid {
        grid-template-columns: repeat(4, 1fr) !important;
      }
    }
    #cgs-print-portal .kpi {
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 8px 12px;
      background: #f8fafc;
    }
    #cgs-print-portal .kpi .lbl {
      font-size: 10px;
      font-weight: 800;
      text-transform: uppercase;
      color: #64748b;
    }
    #cgs-print-portal .kpi .val {
      font-size: 16px;
      font-weight: 900;
      color: #0f172a;
      margin-top: 2px;
    }
    #cgs-print-portal h2 {
      font-size: 13px;
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      margin: 14px 0 6px 0;
      color: #1e293b;
    }
    #cgs-print-portal table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      font-size: 11.5px;
    }
    #cgs-print-portal th,
    #cgs-print-portal td {
      border: 1px solid #cbd5e1;
      padding: 6px 8px;
      text-align: left;
      vertical-align: top;
    }
    #cgs-print-portal th {
      background: #f1f5f9;
      font-weight: 800;
      font-size: 10.5px;
      text-transform: uppercase;
      color: #334155;
    }
    #cgs-print-portal .center { text-align: center; }
    #cgs-print-portal .right { text-align: right; }
    #cgs-print-portal .bold { font-weight: 800; }
    #cgs-print-portal .swatch {
      display: inline-block;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      border: 1px solid rgba(0,0,0,0.25);
      vertical-align: middle;
      margin-right: 5px;
    }
    #cgs-print-portal .badge {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 6px;
      font-size: 10px;
      font-weight: 800;
    }
    #cgs-print-portal .badge-paid {
      background: #dcfce7;
      color: #166534;
      border: 1px solid #86efac;
    }
    #cgs-print-portal .badge-unpaid {
      background: #fee2e2;
      color: #991b1b;
      border: 1px solid #fca5a5;
    }
    #cgs-print-portal .badge-pending-store {
      background: #fef3c7;
      color: #92400e;
      border: 1px solid #fcd34d;
    }
    #cgs-print-portal .badge-low {
      background: #fef3c7;
      color: #92400e;
      border: 1px solid #fcd34d;
    }
    #cgs-print-portal .badge-size {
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
      #cgs-print-portal tr,
      #cgs-print-portal .order-card {
        page-break-inside: avoid;
        break-inside: avoid;
      }
    }
  `;
}

function openPrintDocument(title: string, bodyHtml: string, extraCss = ''): void {
  void openInAppPrintPortal({
    title,
    stylesCss: buildReportPortalStyles(extraCss),
    bodyHtml,
    pageCss: 'size: auto; margin: 10mm;',
    previewMaxWidth: '960px',
    autoTriggerPrint: true
  });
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
            <span class="swatch" style="background:${esc(color.hex)}"></span>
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
  const generalProducts = activeProducts(state);
  const generalProductsUnits = generalProducts.reduce((s, p) => s + Math.max(0, p.stock), 0);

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
              <span class="swatch" style="background:${esc(nv.color.hex)}"></span>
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
              <span class="swatch" style="background:${esc(lc.color.hex)}"></span>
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
              <span class="swatch" style="background:${esc(r.colorHex)}"></span>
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

  const generalProductsHtml =
    generalProducts.length > 0
      ? `
    <h2>🎁 Otros Productos (Inventario General · ${generalProducts.length} refs · ${generalProductsUnits} uds)</h2>
    <table>
      <thead>
        <tr>
          <th>SKU</th>
          <th>Categoría</th>
          <th>Producto</th>
          <th class="center">Variante</th>
          <th class="right">Precio</th>
          <th class="right">Stock</th>
          <th class="center">Estado</th>
        </tr>
      </thead>
      <tbody>
        ${generalProducts
          .map((p) => {
            const pBadge =
              p.stock <= 0
                ? `<span class="badge badge-unpaid">Agotado (${p.stock})</span>`
                : p.stock <= (p.minStock || 5)
                  ? `<span class="badge badge-low">⚠️ Bajo (${p.stock})</span>`
                  : `<span class="badge badge-paid">✓ Disponible</span>`;
            return `
          <tr>
            <td style="font-family:monospace;font-size:11px;">${esc(p.code)}</td>
            <td class="bold">${esc(p.category)}</td>
            <td class="bold">${esc(p.name)}</td>
            <td class="center"><span class="badge-size">${esc(p.variant || 'ÚNICA')}</span></td>
            <td class="right">${esc(money(p.price))}</td>
            <td class="right bold" style="${p.stock <= 0 ? 'color:#b91c1c;' : ''}">${p.stock}</td>
            <td class="center">${pBadge}</td>
          </tr>
        `;
          })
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
        <div class="lbl">${generalProducts.length > 0 ? 'Otros Productos' : 'Marcas Activas'}</div>
        <div class="val">${generalProducts.length > 0 ? `${generalProductsUnits} uds` : brands.length}</div>
        ${generalProducts.length > 0 ? `<div class="sub">${generalProducts.length} refs · ${brands.length} marcas</div>` : ''}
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
    ${generalProductsHtml}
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

/**
 * Imprime los Pedidos del Día (o lista filtrada) en diseño minimalista estilo Apple,
 * mostrando miniatura de cada diseño sobre el color de camisa para que Taller entienda al instante.
 */
export function printDailyOrdersReport(
  orders: Order[],
  settings: Settings,
  periodLabel = 'Pedidos del Día'
): void {
  showPrintLoadingPortal(`${periodLabel} - ${settings.storeName}`);

  const activeOrders = orders.filter((o) => !o.deleted && o.status !== 'cancelado');

  void (async () => {
    const photoMap = await resolveOrderPhotosMap(activeOrders);
    const catalogDesigns = getState().catalogDesigns || [];
    const lookupPhotoSrc = (opts: Parameters<typeof lookupOrderDesignThumb>[0]) =>
      lookupOrderDesignThumb(opts, photoMap, catalogDesigns);

    let totalRevenue = 0;
    let totalPaid = 0;
    let totalPending = 0;
    let totalUnits = 0;

    // Agrupación para picking/taller por Marca + Color + Talla + Diseño + Imagen
    const pickingMap = new Map<
      string,
      {
        brandName: string;
        colorName: string;
        colorHex: string;
        size: string;
        designLabel: string;
        workType: string;
        placementLabel: string;
        thumbSrc: string | null;
        qty: number;
      }
    >();

    for (const o of activeOrders) {
      totalRevenue += o.total;
      totalPaid += o.deposit;
      totalPending += o.balance;
      const fallbackOrderDesign = o.designName
        ? `${o.designCode ? `[${o.designCode}] ` : ''}${o.designName}`
        : o.photoId
        ? 'Diseño Personalizado'
        : 'Camisa Lisa';

      for (const it of o.items) {
        totalUnits += it.qty;
        const isGenProd = Boolean(it.isGeneralProduct || it.productId);
        const itemDesign = isGenProd
          ? `🎁 ${it.sku ? `[${it.sku}] ` : ''}${it.colorName}`
          : it.designName
            ? `${it.designCode ? `[${it.designCode}] ` : ''}${it.designName}`
            : fallbackOrderDesign;
        const itemPlace = it.placement || o.placement;
        const placementLabel = isGenProd
          ? 'Producto'
          : it.designName || it.photoId || o.photoId
            ? itemPlace === 'back'
              ? 'Espalda'
              : itemPlace === 'pocket'
              ? 'Bolsillo'
              : 'Frente'
            : 'Lisa';
        const thumbSrc = lookupPhotoSrc({
          photoId: it.photoId,
          photoUrl: it.photoUrl,
          designId: isGenProd ? null : it.designId || o.designId,
          designCode: isGenProd ? null : it.designCode || o.designCode,
          designName: isGenProd ? null : it.designName || o.designName,
          orderPhotoId: isGenProd ? null : it.designName || it.photoId ? o.photoId : null
        });

        const pKey = `${it.brandName}|${it.colorName}|${it.size}|${itemDesign}|${placementLabel}`;
        const prev = pickingMap.get(pKey);
        if (prev) {
          prev.qty += it.qty;
          if (!prev.thumbSrc && thumbSrc) prev.thumbSrc = thumbSrc;
        } else {
          pickingMap.set(pKey, {
            brandName: it.brandName,
            colorName: it.colorName,
            colorHex: it.colorHex,
            size: it.size,
            designLabel: itemDesign,
            workType: isGenProd ? 'Productos / Tienda' : o.workType,
            placementLabel,
            thumbSrc,
            qty: it.qty
          });
        }
      }
    }

    const pickingList = Array.from(pickingMap.values()).sort(
      (a, b) =>
        a.brandName.localeCompare(b.brandName) ||
        a.colorName.localeCompare(b.colorName) ||
        a.size.localeCompare(b.size)
    );

    const ordersCardsHtml = activeOrders.map((o) => {
      const isPaid = o.balance <= 0;
      const isPendingStore = o.balance > 0 && o.deposit <= 0;

      const orderFallbackImg = lookupPhotoSrc({
        photoId: o.photoId,
        designId: o.designId,
        designCode: o.designCode,
        designName: o.designName
      });

      const itemsHtml = o.items
        .map((it) => {
          const isGenProd = Boolean(it.isGeneralProduct || it.productId);
          const itemImg = isGenProd
            ? lookupPhotoSrc({
                photoId: it.photoId,
                photoUrl: it.photoUrl
              })
            : lookupPhotoSrc({
                photoId: it.photoId,
                photoUrl: it.photoUrl,
                designId: it.designId || o.designId,
                designCode: it.designCode || o.designCode,
                designName: it.designName || o.designName,
                orderPhotoId: o.photoId
              }) || (o.photoId || o.designName ? orderFallbackImg : null);

          const hasPrint =
            !isGenProd &&
            Boolean(it.designName || it.photoId || (o.designName && !o.workType.toLowerCase().includes('lisa')) || o.photoId);
          const itemDesignLabel = isGenProd
            ? `${it.sku ? `[${it.sku}] ` : ''}${it.colorName}`
            : it.designName
              ? `${it.designCode ? `[${it.designCode}] ` : ''}${it.designName}`
              : hasPrint
                ? o.designName
                  ? `${o.designCode ? `[${o.designCode}] ` : ''}${o.designName}`
                  : 'Diseño Personalizado'
                : 'Camisa Lisa (Sin estampado)';
          const rawPlace = it.placement || o.placement;
          const placeLabel = isGenProd
            ? '🎁 Producto'
            : hasPrint
              ? rawPlace === 'back'
                ? 'Espalda'
                : rawPlace === 'pocket'
                ? 'Bolsillo'
                : 'Frente'
              : 'Sin diseño';

          const thumbHtml = itemImg
            ? `<div class="thumb-frame" style="background:${esc(isGenProd ? '#f8fafc' : it.colorHex || '#f1f5f9')}"><img src="${esc(itemImg)}" alt="${esc(itemDesignLabel)}" /></div>`
            : `<div class="thumb-frame thumb-plain" style="background:${esc(isGenProd ? '#f1f5f9' : it.colorHex || '#f1f5f9')}"><span>${isGenProd ? '🎁' : hasPrint ? '🎨' : '👕'}</span></div>`;

          return `
            <div class="item-row">
              ${thumbHtml}
              <div class="item-meta">
                <div class="item-top">
                  <span class="badge-size">${esc(it.size)} × ${it.qty}</span>
                  <span class="swatch" style="background:${esc(it.colorHex)}"></span>
                  <strong>${esc(it.colorName)}</strong>
                  <span class="muted">(${esc(it.brandName)})</span>
                </div>
                <div class="item-design">
                  <strong>${esc(itemDesignLabel)}</strong>
                  <span class="pill-side">${esc(placeLabel)}</span>
                </div>
              </div>
            </div>
          `;
        })
        .join('');

      const paymentBadge = isPaid
        ? `<span class="badge badge-paid">✅ PAGADO 100%</span>`
        : isPendingStore
        ? `<span class="badge badge-pending-store">⏳ PAGO PENDIENTE EN TIENDA · ${esc(money(o.balance))}</span>`
        : `<span class="badge badge-unpaid">⚠️ SALDO PENDIENTE · ${esc(money(o.balance))}</span>`;

      const paymentSub = isPaid
        ? `Total: <strong>${esc(money(o.total))}</strong> · ${esc(o.paymentMethod)}`
        : isPendingStore
        ? `Total por cobrar: <strong>${esc(money(o.total))}</strong> · ${esc(o.paymentMethod)}`
        : `Total: <strong>${esc(money(o.total))}</strong> · Abonó: ${esc(money(o.deposit))} · ${esc(o.paymentMethod)}`;

      const addressText = o.shipTo.address?.trim()
        ? `📍 ${esc(o.shipTo.address.trim())}`
        : '🏪 Entrega / Recoge en tienda';

      return `
        <article class="order-card">
          <div class="order-head">
            <div class="order-head-left">
              <span class="folio">${esc(folioLabel(o.folio))}</span>
              <span class="pill-status">${esc(STATUS_LABEL[o.status])}</span>
              <span class="pill-work">${esc(o.workType)}</span>
              <span class="muted">${esc(fmtDateTime(o.createdAt))}</span>
            </div>
            <div class="order-head-right">
              <div>${paymentBadge}</div>
              <div class="pay-sub">${paymentSub}</div>
            </div>
          </div>

          <div class="order-grid">
            <div class="order-client">
              <div class="section-cap">Cliente y Entrega</div>
              <div class="client-name">${esc(o.shipTo.name || 'Cliente Mostrador')}</div>
              ${o.shipTo.phone ? `<div class="client-line">📞 ${esc(o.shipTo.phone)}</div>` : ''}
              <div class="client-addr">${addressText}</div>
              ${
                o.carrier || o.trackingNumber
                  ? `<div class="client-ship">🚚 ${esc(o.carrier || 'Envío')}${
                      o.trackingNumber ? ` · Guía: <strong>${esc(o.trackingNumber)}</strong>` : ''
                    }</div>`
                  : ''
              }
              ${
                o.notes
                  ? `<div class="note-box">📝 ${esc(o.notes)}</div>`
                  : ''
              }
            </div>

            <div class="order-items">
              <div class="section-cap">Prendas y Diseños (${o.items.reduce((s, x) => s + x.qty, 0)} uds)</div>
              ${itemsHtml}
            </div>
          </div>
        </article>
      `;
    });

    const pickingHtml =
      pickingList.length > 0
        ? `
      <h2>📋 Hoja Rápida de Taller y Preparación (${totalUnits} prendas)</h2>
      <table>
        <thead>
          <tr>
            <th class="center" style="width:60px;">Diseño</th>
            <th class="center" style="width:60px;">Talla</th>
            <th>Color de Camisa</th>
            <th>Marca</th>
            <th>Diseño / Ubicación</th>
            <th class="right">Cantidad</th>
          </tr>
        </thead>
        <tbody>
          ${pickingList
            .map(
              (p) => `
            <tr>
              <td class="center">
                ${
                  p.thumbSrc
                    ? `<div class="thumb-mini" style="background:${esc(p.colorHex || '#f1f5f9')}"><img src="${esc(p.thumbSrc)}" alt="${esc(p.designLabel)}" /></div>`
                    : `<div class="thumb-mini thumb-plain" style="background:${esc(p.colorHex || '#f1f5f9')}">👕</div>`
                }
              </td>
              <td class="center"><span class="badge-size">${esc(p.size)}</span></td>
              <td>
                <span class="swatch" style="background:${esc(p.colorHex)}"></span>
                <span class="bold">${esc(p.colorName)}</span>
              </td>
              <td>${esc(p.brandName)}</td>
              <td>
                <div class="bold">${esc(p.designLabel)}</div>
                <div style="font-size:10px;color:#475569;">${esc(p.placementLabel)} · ${esc(p.workType)}</div>
              </td>
              <td class="right bold" style="font-size:13px;">${p.qty} uds</td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>
    `
        : '';

    const appleCardsCss = `
      .order-card {
        border: 1px solid #d1d5db;
        border-radius: 14px;
        background: #ffffff;
        margin-bottom: 12px;
        overflow: hidden;
      }
      .order-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        background: #f5f5f7;
        border-bottom: 1px solid #e5e7eb;
        padding: 9px 14px;
      }
      .order-head-left {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .order-head-right {
        text-align: right;
      }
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
        padding: 2px 8px;
        font-size: 10px;
        font-weight: 800;
      }
      .pill-work {
        display: inline-block;
        background: #0f172a;
        color: #ffffff;
        border-radius: 999px;
        padding: 2px 8px;
        font-size: 10px;
        font-weight: 700;
      }
      .pay-sub {
        font-size: 10px;
        color: #475569;
        margin-top: 2px;
      }
      .order-grid {
        display: grid;
        grid-template-columns: 34% 66%;
        gap: 0;
      }
      .order-client {
        padding: 11px 14px;
        border-right: 1px solid #e5e7eb;
        background: #fafafa;
      }
      .order-items {
        padding: 11px 14px;
      }
      .section-cap {
        font-size: 9.5px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: #64748b;
        margin-bottom: 6px;
      }
      .client-name {
        font-size: 13px;
        font-weight: 800;
        color: #0f172a;
      }
      .client-line {
        font-size: 11px;
        color: #334155;
        margin-top: 2px;
      }
      .client-addr {
        font-size: 11px;
        font-weight: 600;
        color: #1e293b;
        white-space: pre-line;
        margin-top: 4px;
      }
      .client-ship {
        font-size: 10.5px;
        color: #0369a1;
        margin-top: 4px;
      }
      .note-box {
        margin-top: 7px;
        font-size: 10.5px;
        background: #fef3c7;
        border: 1px solid #fde68a;
        color: #92400e;
        padding: 5px 8px;
        border-radius: 8px;
      }
      .item-row {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 6px 0;
        border-bottom: 1px solid #f1f5f9;
      }
      .item-row:last-child {
        border-bottom: none;
        padding-bottom: 0;
      }
      .thumb-frame {
        width: 112px;
        height: 112px;
        flex-shrink: 0;
        border-radius: 14px;
        border: 1px solid rgba(15, 23, 42, 0.16);
        padding: 6px;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
      }
      .thumb-frame img, .thumb-mini img {
        width: 100%;
        height: 100%;
        object-fit: contain;
        display: block;
      }
      .thumb-mini {
        width: 68px;
        height: 68px;
        margin: 0 auto;
        border-radius: 10px;
        border: 1px solid rgba(15, 23, 42, 0.16);
        padding: 4px;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
      }
      .thumb-plain {
        font-size: 18px;
      }
      .item-meta {
        flex: 1;
        min-width: 0;
      }
      .item-top {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 5px;
      }
      .item-design {
        margin-top: 3px;
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
        font-size: 11px;
        color: #1e293b;
      }
      .pill-side {
        display: inline-block;
        background: #f1f5f9;
        border: 1px solid #cbd5e1;
        border-radius: 999px;
        padding: 1px 7px;
        font-size: 9.5px;
        font-weight: 700;
        color: #334155;
      }
      .muted {
        color: #64748b;
        font-size: 10.5px;
      }
    `;

    const bodyHtml = `
      <div class="header">
        <div>
          <h1>${esc(settings.storeName || 'Creativos Gift Shop')} · ${esc(periodLabel)}</h1>
          <div class="sub">Guía Visual de Taller y Pedidos · Imagen de diseño, color, talla, entrega y pago</div>
        </div>
        <div class="right">
          <div class="bold">Impreso el</div>
          <div class="sub">${esc(fmtDateTime(Date.now()))}</div>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi">
          <div class="lbl">Pedidos Activos</div>
          <div class="val">${activeOrders.length} pedidos (${totalUnits} camisas)</div>
        </div>
        <div class="kpi">
          <div class="lbl">Total Vendido</div>
          <div class="val">${esc(money(totalRevenue))}</div>
        </div>
        <div class="kpi">
          <div class="lbl">Ya Pagado / Cobrado</div>
          <div class="val" style="color:#15803d;">${esc(money(totalPaid))}</div>
        </div>
        <div class="kpi">
          <div class="lbl">Pendiente por Cobrar</div>
          <div class="val" style="color:#dc2626;">${esc(money(totalPending))}</div>
        </div>
      </div>

      <h2>📦 Detalle Visual de Pedidos (${activeOrders.length})</h2>
      ${
        ordersCardsHtml.length > 0
          ? ordersCardsHtml.join('')
          : `<div style="border:1px dashed #cbd5e1;border-radius:12px;padding:18px;text-align:center;color:#64748b;">No hay pedidos para mostrar en esta selección</div>`
      }

      ${pickingHtml}
    `;

    openPrintDocument(`${periodLabel} - ${settings.storeName}`, bodyHtml, appleCardsCss);
  })();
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
            <span class="swatch" style="background:${esc(color?.hex || '#111111')}"></span>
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

/**
 * Imprime la hoja de Comparación Diaria y Cuadre Físico (Había / Ingresó / Vendido / Debe Haber + Casilla Conteo).
 */
export function printDailyComparisonReport(
  state: AppState,
  entryDay: string,
  rows: Array<{
    color: Color;
    sz: string;
    hadBefore: number;
    inToday: number;
    outToday: number;
    endOfDayVal: number;
    currentVal: number;
  }>,
  isToday = true
): void {
  const { settings } = state;
  const brandMap = new Map(state.brands.map((b) => [b.id, b.name]));
  let sumBefore = 0;
  let sumIn = 0;
  let sumOut = 0;
  let sumEnd = 0;

  const bodyRowsHtml = rows
    .map((r) => {
      const expected = isToday ? r.currentVal : r.endOfDayVal;
      sumBefore += r.hadBefore;
      sumIn += r.inToday;
      sumOut += r.outToday;
      sumEnd += expected;
      return `
        <tr>
          <td class="bold">${esc(brandMap.get(r.color.brandId) || '')}</td>
          <td>
            <span class="swatch" style="background:${esc(r.color.hex)}"></span>
            <span class="bold">${esc(r.color.name)}</span>
          </td>
          <td class="center"><span class="badge-size">${esc(r.sz)}</span></td>
          <td class="right">${r.hadBefore}</td>
          <td class="right" style="${r.inToday > 0 ? 'color:#15803d;font-weight:800;' : 'color:#94a3b8;'}">${
        r.inToday > 0 ? `+${r.inToday}` : '0'
      }</td>
          <td class="right" style="${r.outToday > 0 ? 'color:#b91c1c;font-weight:800;' : 'color:#94a3b8;'}">${
        r.outToday > 0 ? `−${r.outToday}` : '0'
      }</td>
          <td class="right bold" style="font-size:13px;${expected < 0 ? 'color:#b91c1c;' : ''}">${expected}</td>
          <td class="center" style="width:110px;"></td>
        </tr>
      `;
    })
    .join('');

  const bodyHtml = `
    <div class="header">
      <div>
        <h1>${esc(settings.storeName || 'Creativos Gift Shop')} · Hoja de Cuadre y Comparación Diaria</h1>
        <div class="sub">Día evaluado: <strong>${esc(entryDay)}</strong> · Incluye columna en blanco para anotar conteo físico en estante</div>
      </div>
      <div class="right">
        <div class="bold">Fecha de Impresión</div>
        <div class="sub">${esc(fmtDateTime(Date.now()))}</div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi">
        <div class="lbl">Había al Iniciar (${esc(entryDay)})</div>
        <div class="val">${sumBefore} uds</div>
      </div>
      <div class="kpi">
        <div class="lbl">Ingresó ese Día (+)</div>
        <div class="val" style="color:#15803d;">+${sumIn} uds</div>
      </div>
      <div class="kpi">
        <div class="lbl">Vendido / Salidas (−)</div>
        <div class="val" style="color:#b91c1c;">−${sumOut} uds</div>
      </div>
      <div class="kpi">
        <div class="lbl">${isToday ? 'Stock Actual Sistema' : 'Cierre del Día'}</div>
        <div class="val">${sumEnd} uds</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th>Marca</th>
          <th>Color</th>
          <th class="center">Talla</th>
          <th class="right">Había (Antes)</th>
          <th class="right">Ingresó (+)</th>
          <th class="right">Vendido (−)</th>
          <th class="right">${isToday ? 'Hay en Sistema' : 'Quedó al Cierre'}</th>
          <th class="center">Conteo Físico</th>
        </tr>
      </thead>
      <tbody>
        ${bodyRowsHtml}
      </tbody>
      <tfoot>
        <tr style="background:#f1f5f9;font-weight:900;">
          <td colspan="3" class="bold">TOTALES</td>
          <td class="right bold">${sumBefore}</td>
          <td class="right bold" style="color:#15803d;">+${sumIn}</td>
          <td class="right bold" style="color:#b91c1c;">−${sumOut}</td>
          <td class="right bold" style="font-size:13px;">${sumEnd}</td>
          <td></td>
        </tr>
      </tfoot>
    </table>
  `;

  openPrintDocument(`Cuadre Diario ${entryDay} - ${settings.storeName}`, bodyHtml);
}

/**
 * Imprime el Reporte Financiero, Arqueo de Caja por Método de Pago y Ranking de Diseños desde Reportes.
 */
export function printSalesSummaryReport(
  settings: Settings,
  periodLabel: string,
  summary: {
    total: number;
    collected: number;
    pending: number;
    shippingTotal: number;
    garmentRevenue: number;
    garmentCostTotal: number;
    grossProfit: number;
    units: number;
    count: number;
    bySize: Array<[string, number]>;
    byColor: Array<{ name: string; hex: string; qty: number }>;
    byBrand: Array<[string, number]>;
    byDesign: Array<{ code: string; name: string; qty: number; ordersCount: number; revenue: number }>;
    byPaymentMethod: Array<{
      method: string;
      ordersCount: number;
      total: number;
      collected: number;
      pending: number;
    }>;
  }
): void {
  const pmRows = summary.byPaymentMethod
    .map(
      (pm) => `
      <tr>
        <td class="bold">${esc(pm.method)}</td>
        <td class="center">${pm.ordersCount}</td>
        <td class="right">${esc(money(pm.total))}</td>
        <td class="right bold" style="color:#15803d;">${esc(money(pm.collected))}</td>
        <td class="right" style="${pm.pending > 0 ? 'color:#b91c1c;font-weight:800;' : 'color:#64748b;'}">${esc(
        money(pm.pending)
      )}</td>
      </tr>`
    )
    .join('');

  const designRows = summary.byDesign
    .map(
      (d, idx) => `
      <tr>
        <td class="center bold">${idx + 1}</td>
        <td><span class="badge-size">${esc(d.code)}</span></td>
        <td class="bold">${esc(d.name)}</td>
        <td class="center">${d.ordersCount}</td>
        <td class="center bold">${d.qty} uds</td>
        <td class="right bold">${esc(money(d.revenue))}</td>
      </tr>`
    )
    .join('');

  const colorRows = summary.byColor
    .map(
      (c) => `
      <tr>
        <td>
          <span class="swatch" style="background:${esc(c.hex)}"></span>
          <span class="bold">${esc(c.name)}</span>
        </td>
        <td class="right bold">${c.qty} uds</td>
      </tr>`
    )
    .join('');

  const sizeRows = settings.sizes
    .map((sz) => {
      const q = summary.bySize.find(([s]) => s === sz)?.[1] || 0;
      return `
      <tr>
        <td class="bold">${esc(sz)}</td>
        <td class="right bold">${q} uds</td>
      </tr>`;
    })
    .join('');

  const bodyHtml = `
    <div class="header">
      <div>
        <h1>${esc(settings.storeName || 'Creativos Gift Shop')} · Reporte Financiero y Arqueo de Caja</h1>
        <div class="sub">Período: <strong>${esc(periodLabel)}</strong> · ${esc(
    [settings.storeAddress, settings.storeCity, settings.storePhone].filter(Boolean).join(' · ')
  )}</div>
      </div>
      <div class="right">
        <div class="bold">Impreso el</div>
        <div class="sub">${esc(fmtDateTime(Date.now()))}</div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi">
        <div class="lbl">Total Vendido</div>
        <div class="val" style="color:#15803d;">${esc(money(summary.total))}</div>
      </div>
      <div class="kpi">
        <div class="lbl">Cobrado en Caja</div>
        <div class="val">${esc(money(summary.collected))}</div>
      </div>
      <div class="kpi">
        <div class="lbl">Saldo por Cobrar</div>
        <div class="val" style="color:#dc2626;">${esc(money(summary.pending))}</div>
      </div>
      <div class="kpi">
        <div class="lbl">Prendas / Pedidos</div>
        <div class="val">${summary.units} uds (${summary.count} ped.)</div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi">
        <div class="lbl">Venta Prendas (Sin Envío)</div>
        <div class="val">${esc(money(summary.garmentRevenue))}</div>
      </div>
      <div class="kpi">
        <div class="lbl">Envíos Facturados</div>
        <div class="val">${esc(money(summary.shippingTotal))}</div>
      </div>
      <div class="kpi">
        <div class="lbl">Costo Camisas en Blanco</div>
        <div class="val" style="color:#b45309;">${esc(money(summary.garmentCostTotal))}</div>
      </div>
      <div class="kpi">
        <div class="lbl">Ganancia Bruta Estimada</div>
        <div class="val" style="color:${summary.grossProfit >= 0 ? '#15803d' : '#dc2626'};">${esc(
    money(summary.grossProfit)
  )}</div>
      </div>
    </div>

    ${
      pmRows
        ? `
      <h2>💳 Arqueo de Caja por Método de Pago</h2>
      <table>
        <thead>
          <tr>
            <th>Método de Pago</th>
            <th class="center">Pedidos</th>
            <th class="right">Total Facturado</th>
            <th class="right">Cobrado</th>
            <th class="right">Por Cobrar</th>
          </tr>
        </thead>
        <tbody>${pmRows}</tbody>
      </table>`
        : ''
    }

    ${
      designRows
        ? `
      <h2>🎨 Ranking de Diseños / Estilos Más Vendidos</h2>
      <table>
        <thead>
          <tr>
            <th class="center">#</th>
            <th>Código</th>
            <th>Diseño / Estilo</th>
            <th class="center">Pedidos</th>
            <th class="center">Unidades</th>
            <th class="right">Ventas</th>
          </tr>
        </thead>
        <tbody>${designRows}</tbody>
      </table>`
        : ''
    }

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;">
      <div>
        <h2>👕 Unidades por Talla</h2>
        <table>
          <thead><tr><th>Talla</th><th class="right">Cantidad</th></tr></thead>
          <tbody>${sizeRows}</tbody>
        </table>
      </div>
      <div>
        <h2>🎨 Unidades por Color</h2>
        <table>
          <thead><tr><th>Color</th><th class="right">Cantidad</th></tr></thead>
          <tbody>${colorRows}</tbody>
        </table>
      </div>
    </div>
  `;

  openPrintDocument(`Reporte y Arqueo (${periodLabel}) - ${settings.storeName}`, bodyHtml);
}


