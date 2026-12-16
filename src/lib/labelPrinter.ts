/**
 * Módulo de Impresora Térmica de Guías de Envío (4x6" / 100x150mm, 4x4", 80mm)
 *
 * Modos de conexión soportados:
 * - 'system'    : Impresión térmica 1-clic vía navegador (@page exacto blanco/negro alto contraste + Code 128 SVG)
 * - 'webusb'    : Impresión directa silenciosa por cable USB (Zebra, Xprinter, TSC, Munbyn, 4BARCODE)
 * - 'webserial' : Impresión directa por puerto serie USB / COM virtual
 * - 'bluetooth' : Impresora térmica portátil Bluetooth BLE (Web Bluetooth GATT)
 * - 'rawbt'     : Impresora Bluetooth clásica en Android mediante app RawBT (rawbt:base64,...)
 * - 'network'   : Puente HTTP / servidor de impresión en red local (POST ZPL/TSPL)
 */

import type { Order, Settings } from './types';
import { folioLabel } from './ids';
import { money } from './money';
import { fmtDate } from './time';
import { downloadText } from './csv';
import { openInAppPrintPortal } from './printEngine';

export type PrinterConnectionMode =
  | 'system'
  | 'webusb'
  | 'webserial'
  | 'bluetooth'
  | 'rawbt'
  | 'network';

export type PrinterLanguage = 'tspl' | 'zpl';
export type LabelPaperSize = '4x6' | '4x4' | '80mm';

export interface LabelPrinterConfig {
  connection: PrinterConnectionMode;
  language: PrinterLanguage;
  paperSize: LabelPaperSize;
  copies: number;
  autoPrintOnBoxful: boolean;
  networkUrl: string;
  deviceName: string;
  usbVendorId?: number;
  usbProductId?: number;
}

const LS_PRINTER_CFG = 'cgs_label_printer_v1';

export const DEFAULT_PRINTER_CONFIG: LabelPrinterConfig = {
  connection: 'system',
  language: 'tspl',
  paperSize: '4x6',
  copies: 1,
  autoPrintOnBoxful: false,
  networkUrl: 'http://localhost:9100',
  deviceName: ''
};

export function getLabelPrinterConfig(): LabelPrinterConfig {
  try {
    const raw = localStorage.getItem(LS_PRINTER_CFG);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LabelPrinterConfig>;
      if (parsed && typeof parsed === 'object') {
        return {
          ...DEFAULT_PRINTER_CONFIG,
          ...parsed,
          copies: Math.max(1, Math.min(5, Math.trunc(Number(parsed.copies) || 1)))
        };
      }
    }
  } catch {
    /* ignorar */
  }
  return { ...DEFAULT_PRINTER_CONFIG };
}

export function saveLabelPrinterConfig(cfg: LabelPrinterConfig): void {
  try {
    localStorage.setItem(LS_PRINTER_CFG, JSON.stringify(cfg));
  } catch {
    /* ignorar */
  }
}

/* --------------- Generador Nativo Código de Barras Code 128-B ------------ */

// Tabla oficial ISO/IEC 15417 de anchos de barras/espacios (valores 0..106)
const CODE128_PATTERNS: readonly string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312',
  '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222',
  '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131',
  '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321',
  '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121',
  '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321',
  '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224',
  '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
  '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112',
  '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113',
  '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412',
  '211214', '211232', '2331112'
];

export function sanitizeBarcodeValue(raw: string): string {
  const clean = (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
  return clean.slice(0, 32) || '00011001';
}

export function encodeCode128B(rawText: string): {
  value: string;
  codes: number[];
  totalModules: number;
  bars: { x: number; w: number }[];
} {
  const value = sanitizeBarcodeValue(rawText);
  const codes: number[] = [104]; // Start Code B
  let checksum = 104;

  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i) - 32;
    const safeCode = code >= 0 && code <= 94 ? code : 0;
    codes.push(safeCode);
    checksum += safeCode * (i + 1);
  }

  codes.push(checksum % 103);
  codes.push(106); // Stop

  const quietZone = 10;
  let cursor = quietZone;
  const bars: { x: number; w: number }[] = [];

  for (const c of codes) {
    const pat = CODE128_PATTERNS[c];
    for (let i = 0; i < pat.length; i++) {
      const w = Number(pat[i]);
      if (i % 2 === 0) {
        bars.push({ x: cursor, w });
      }
      cursor += w;
    }
  }

  return {
    value,
    codes,
    totalModules: cursor + quietZone,
    bars
  };
}

export function buildCode128Svg(rawText: string, heightPx = 56): string {
  const { totalModules, bars } = encodeCode128B(rawText);
  const rects = bars
    .map((b) => `<rect x="${b.x}" y="0" width="${b.w}" height="${heightPx}" fill="#000000" />`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalModules} ${heightPx}" width="100%" height="${heightPx}" preserveAspectRatio="none" shape-rendering="crispEdges" role="img" aria-label="Barcode">${rects}</svg>`;
}

/* --------------------- Comandos Térmicos ZPL II y TSPL ------------------- */

function asciiClean(raw: string | null | undefined): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildLabelZpl(
  order: Order,
  settings: Settings,
  paperSize: LabelPaperSize = '4x6',
  copies = 1
): string {
  const pw = paperSize === '80mm' ? 608 : 812; // 203 DPI: 4" = 812 dots, 80mm ≈ 608 dots
  const ll = paperSize === '4x4' ? 812 : paperSize === '80mm' ? 960 : 1218;
  const innerW = pw - 64;

  const store = asciiClean(settings.storeName || 'Creativos Gift Shop').slice(0, 32);
  const sub = asciiClean([settings.storeCity, settings.storePhone].filter(Boolean).join(' - ')).slice(0, 46);
  const folio = folioLabel(order.folio);
  const recipient = asciiClean(order.shipTo.name || 'Cliente').slice(0, 30);
  const phone = asciiClean(order.shipTo.phone || 'Sin telefono').slice(0, 26);
  const addr = asciiClean(order.shipTo.address || 'Entrega en tienda').slice(0, 140);
  const carrier = asciiClean(order.carrier || 'Envio Directo').slice(0, 20);
  const tracking = sanitizeBarcodeValue(order.trackingNumber || String(order.folio).padStart(8, '0'));
  const units = order.items.reduce((s, i) => s + i.qty, 0);
  const itemsSummary = asciiClean(
    order.items
      .slice(0, 3)
      .map((it) => `${it.qty}x ${it.colorName} ${it.size}${it.designCode ? ` [${it.designCode}]` : ''}`)
      .join(', ')
  ).slice(0, 64);
  const codStr = asciiClean(money(order.balance));
  const totalStr = asciiClean(money(order.total));
  const qtyCopies = Math.max(1, Math.min(5, Math.trunc(copies || 1)));

  const compact = paperSize !== '4x6';
  const yDest = compact ? 132 : 154;
  const yRule1 = compact ? 344 : 426;
  const yMeta = yRule1 + 20;
  const yBarcode = yMeta + (compact ? 66 : 86);
  const bHeight = compact ? 90 : 128;
  const yRule2 = yBarcode + bHeight + (compact ? 38 : 50);
  const yInfo = yRule2 + 20;
  const yCod = yInfo + (compact ? 64 : 84);

  return [
    '^XA',
    '^CI28',
    `^PW${pw}`,
    `^LL${ll}`,
    '^LH0,0',
    `^FO0,0^GB${pw},118,118^FS`,
    `^FO28,22^FR^CF0,36^FD${store}^FS`,
    `^FO28,70^FR^CF0,22^FD${sub}^FS`,
    `^FO${pw - 252},32^FR^CF0,38^FD${folio}^FS`,
    `^FO32,${yDest}^CF0,22^FDDESTINATARIO^FS`,
    `^FO32,${yDest + 28}^CF0,42^FD${recipient}^FS`,
    `^FO32,${yDest + 80}^CF0,30^FDTel: ${phone}^FS`,
    `^FO32,${yDest + 122}^CF0,26^FB${innerW},3,5,L,0^FD${addr}^FS`,
    `^FO32,${yRule1}^GB${innerW},3,3^FS`,
    `^FO32,${yMeta}^CF0,20^FDTRANSPORTISTA^FS`,
    `^FO${Math.round(pw * 0.52)},${yMeta}^CF0,20^FDNUMERO DE GUIA^FS`,
    `^FO32,${yMeta + 26}^CF0,32^FD${carrier}^FS`,
    `^FO${Math.round(pw * 0.52)},${yMeta + 26}^CF0,32^FD${tracking}^FS`,
    `^FO48,${yBarcode}^BY3,2,${bHeight}^BCN,${bHeight},Y,N,N`,
    `^FD${tracking}^FS`,
    `^FO32,${yRule2}^GB${innerW},3,3^FS`,
    `^FO32,${yInfo}^CF0,26^FDPrendas: ${units}  |  ${asciiClean(order.workType).slice(0, 22)}  |  Total: ${totalStr}^FS`,
    `^FO32,${yInfo + 34}^CF0,22^FD${itemsSummary}^FS`,
    order.balance > 0
      ? [
          `^FO32,${yCod}^GB${innerW},${compact ? 116 : 146},${compact ? 116 : 146}^FS`,
          `^FO54,${yCod + 20}^FR^CF0,26^FDCOBRAR AL ENTREGAR (COD)^FS`,
          `^FO54,${yCod + 58}^FR^CF0,${compact ? 48 : 58}^FD${codStr}^FS`
        ].join('\n')
      : [
          `^FO32,${yCod}^GB${innerW},${compact ? 94 : 112},6^FS`,
          `^FO54,${yCod + 32}^CF0,44^FDPAGADO 100%^FS`
        ].join('\n'),
    `^PQ${qtyCopies},0,1,Y`,
    '^XZ'
  ].join('\n');
}

export function buildLabelTspl(
  order: Order,
  settings: Settings,
  paperSize: LabelPaperSize = '4x6',
  copies = 1
): string {
  const sizeMm =
    paperSize === '4x4' ? '100 mm, 100 mm' : paperSize === '80mm' ? '80 mm, 120 mm' : '100 mm, 150 mm';
  const wDots = paperSize === '80mm' ? 600 : 760;
  const compact = paperSize !== '4x6';

  const q = (s: string) => asciiClean(s).replace(/"/g, "'");
  const store = q(settings.storeName || 'Creativos Gift Shop').slice(0, 28);
  const folio = q(folioLabel(order.folio));
  const recipient = q(order.shipTo.name || 'Cliente').slice(0, 28);
  const phone = q(order.shipTo.phone || 'Sin telefono').slice(0, 24);
  const fullAddr = q(order.shipTo.address || 'Entrega en tienda');
  const addr1 = fullAddr.slice(0, 40);
  const addr2 = fullAddr.slice(40, 80);
  const carrier = q(order.carrier || 'Envio Directo').slice(0, 20);
  const tracking = sanitizeBarcodeValue(order.trackingNumber || String(order.folio).padStart(8, '0')).replace(
    /"/g,
    ''
  );
  const units = order.items.reduce((s, i) => s + i.qty, 0);
  const itemsLine = q(
    order.items
      .slice(0, 2)
      .map((it) => `${it.qty}x ${it.colorName} ${it.size}`)
      .join(', ')
  ).slice(0, 38);
  const codStr = q(money(order.balance));
  const qtyCopies = Math.max(1, Math.min(5, Math.trunc(copies || 1)));

  const lines: string[] = [
    `SIZE ${sizeMm}`,
    'GAP 2 mm, 0 mm',
    'DIRECTION 1',
    'CLS',
    `BAR 20, 20, ${wDots}, 88`,
    `TEXT 36, 42, "3", 0, 1, 1, "${store}"`,
    `TEXT ${wDots - 210}, 42, "4", 0, 1, 1, "${folio}"`,
    `REVERSE 20, 20, ${wDots}, 88`,
    'TEXT 28, 128, "2", 0, 1, 1, "DESTINATARIO:"',
    `TEXT 28, 158, "4", 0, 1, 1, "${recipient}"`,
    `TEXT 28, 208, "3", 0, 1, 1, "Tel: ${phone}"`,
    `TEXT 28, 248, "2", 0, 1, 1, "${addr1}"`
  ];

  if (addr2) {
    lines.push(`TEXT 28, 278, "2", 0, 1, 1, "${addr2}"`);
  }

  const yDiv1 = compact ? 314 : 332;
  const bHeight = compact ? 86 : 126;
  lines.push(
    `BAR 28, ${yDiv1}, ${wDots - 16}, 3`,
    `TEXT 28, ${yDiv1 + 18}, "3", 0, 1, 1, "Transp: ${carrier}"`,
    `TEXT 28, ${yDiv1 + 56}, "3", 0, 1, 1, "Guia: ${tracking}"`,
    `BARCODE 48, ${yDiv1 + 100}, "128", ${bHeight}, 1, 0, 2, 4, "${tracking}"`
  );

  const yDiv2 = yDiv1 + 100 + bHeight + 42;
  lines.push(
    `BAR 28, ${yDiv2}, ${wDots - 16}, 3`,
    `TEXT 28, ${yDiv2 + 18}, "3", 0, 1, 1, "Prendas: ${units} - ${q(order.workType).slice(0, 18)}"`,
    `TEXT 28, ${yDiv2 + 54}, "2", 0, 1, 1, "${itemsLine}"`
  );

  const yBox = yDiv2 + 92;
  if (order.balance > 0) {
    lines.push(
      `BOX 28, ${yBox}, ${wDots + 12}, ${yBox + (compact ? 108 : 138)}, 6`,
      `TEXT 48, ${yBox + 20}, "3", 0, 1, 1, "COBRAR AL ENTREGAR (COD):"`,
      `TEXT 48, ${yBox + 62}, "4", 0, 1, 1, "${codStr}"`
    );
  } else {
    lines.push(
      `BOX 28, ${yBox}, ${wDots + 12}, ${yBox + 94}, 4`,
      `TEXT 48, ${yBox + 30}, "4", 0, 1, 1, "PAGADO 100%"`
    );
  }

  lines.push(`PRINT ${qtyCopies},1`, '');
  return lines.join('\r\n');
}

export function buildRawThermalPayload(orders: Order[], settings: Settings, cfg: LabelPrinterConfig): string {
  return orders
    .map((o) =>
      cfg.language === 'zpl'
        ? buildLabelZpl(o, settings, cfg.paperSize, cfg.copies)
        : buildLabelTspl(o, settings, cfg.paperSize, cfg.copies)
    )
    .join('\n');
}

/* --------------- HTML Térmico 1-Clic (Alto Contraste + SVG 128) ---------- */

function escHtml(s: string | number | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildThermalLabelsHtml(
  orders: Order[],
  settings: Settings,
  paperSize: LabelPaperSize = '4x6',
  copies = 1
): string {
  const pageDims =
    paperSize === '4x4'
      ? { w: '4in', h: '4in' }
      : paperSize === '80mm'
      ? { w: '80mm', h: '120mm' }
      : { w: '4in', h: '6in' };
  const compact = paperSize !== '4x6';
  const qtyCopies = Math.max(1, Math.min(5, Math.trunc(copies || 1)));

  const expandedOrders: Order[] = [];
  for (const o of orders) {
    for (let c = 0; c < qtyCopies; c++) {
      expandedOrders.push(o);
    }
  }

  const cardsHtml = expandedOrders
    .map((o, idx) => {
      const trackingCode = sanitizeBarcodeValue(o.trackingNumber || String(o.folio).padStart(8, '0'));
      const barcodeSvg = buildCode128Svg(trackingCode, compact ? 42 : 56);
      const units = o.items.reduce((s, i) => s + i.qty, 0);
      const itemsText = o.items
        .slice(0, 3)
        .map(
          (it) =>
            `${it.qty}× ${it.colorName} (${it.size})${it.designCode ? ` [${it.designCode}]` : it.designName ? ` · ${it.designName}` : ''}`
        )
        .join(' · ');
      const isLast = idx === expandedOrders.length - 1;

      return `
      <section class="label-sheet${isLast ? ' last-sheet' : ''}">
        <header class="lbl-head">
          <div class="store-block">
            <div class="store-name">${escHtml(settings.storeName || 'Creativos Gift Shop')}</div>
            <div class="store-sub">${escHtml([settings.storeCity, settings.storePhone].filter(Boolean).join(' · '))}</div>
          </div>
          <div class="folio-pill">${escHtml(folioLabel(o.folio))}</div>
        </header>

        <div class="dest-box">
          <div class="sec-tag">DESTINATARIO</div>
          <div class="dest-name">${escHtml(o.shipTo.name || 'Cliente')}</div>
          ${o.shipTo.phone ? `<div class="dest-phone">Tel: ${escHtml(o.shipTo.phone)}</div>` : ''}
          <div class="dest-addr">${escHtml(o.shipTo.address || 'Entrega en tienda')}</div>
        </div>

        <div class="carrier-grid">
          <div>
            <div class="sec-tag">TRANSPORTISTA</div>
            <div class="carrier-val">${escHtml(o.carrier || 'Envío Directo')}</div>
          </div>
          <div>
            <div class="sec-tag">NÚMERO DE GUÍA</div>
            <div class="carrier-val mono">${escHtml(trackingCode)}</div>
          </div>
        </div>

        <div class="barcode-box">
          <div class="barcode-svg">${barcodeSvg}</div>
          <div class="barcode-txt">${escHtml(trackingCode)}</div>
        </div>

        <div class="items-box">
          <div class="items-top">
            <span><strong>Prendas: ${units}</strong> · ${escHtml(o.workType)}</span>
            <span>${escHtml(fmtDate(o.createdAt))}</span>
          </div>
          <div class="items-list">${escHtml(itemsText)}</div>
        </div>

        ${
          o.balance > 0
            ? `<div class="cod-box cod-due">
                <div class="cod-lbl">COBRAR AL ENTREGAR (COD)</div>
                <div class="cod-amt">${escHtml(money(o.balance))}</div>
               </div>`
            : `<div class="cod-box cod-paid">
                <div class="cod-paid-txt">✓ PAGADO 100% (NO COBRAR)</div>
               </div>`
        }
      </section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Guías Térmicas (${expandedOrders.length})</title>
  <style>
    @page {
      size: ${pageDims.w} ${pageDims.h};
      margin: 0;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #e2e8f0;
      color: #000000;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    }
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 16px;
      font-size: 13px;
    }
    .toolbar button {
      background: #2563eb;
      color: #ffffff;
      border: 0;
      border-radius: 8px;
      padding: 8px 14px;
      font-weight: 800;
      cursor: pointer;
      font-size: 13px;
    }
    .toolbar button.sec {
      background: #334155;
    }
    .sheets-wrap {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
      padding: 16px;
    }
    .label-sheet {
      width: ${pageDims.w};
      height: ${pageDims.h};
      background: #ffffff;
      border: 2px solid #000000;
      padding: ${compact ? '8px' : '11px'};
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      page-break-after: always;
      break-after: page;
    }
    .label-sheet.last-sheet {
      page-break-after: auto;
      break-after: auto;
    }
    .lbl-head {
      background: #000000;
      color: #ffffff;
      padding: ${compact ? '6px 8px' : '8px 10px'};
      border-radius: 6px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .store-name {
      font-size: ${compact ? '13px' : '15px'};
      font-weight: 900;
      line-height: 1.1;
    }
    .store-sub {
      font-size: 9.5px;
      font-weight: 600;
      opacity: 0.92;
      margin-top: 2px;
    }
    .folio-pill {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: ${compact ? '13px' : '15px'};
      font-weight: 900;
      border: 1.5px solid #ffffff;
      padding: 2px 6px;
      border-radius: 4px;
      white-space: nowrap;
    }
    .sec-tag {
      font-size: 8.5px;
      font-weight: 900;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #000000;
    }
    .dest-box {
      border-bottom: 2px solid #000000;
      padding: ${compact ? '4px 0' : '6px 0'};
    }
    .dest-name {
      font-size: ${compact ? '16px' : '20px'};
      font-weight: 900;
      line-height: 1.12;
      margin-top: 2px;
    }
    .dest-phone {
      font-size: ${compact ? '12px' : '14px'};
      font-weight: 800;
      margin-top: 2px;
    }
    .dest-addr {
      font-size: ${compact ? '10.5px' : '11.5px'};
      font-weight: 600;
      line-height: 1.22;
      margin-top: 3px;
      display: -webkit-box;
      -webkit-line-clamp: ${compact ? 2 : 3};
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .carrier-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
      border-bottom: 1.5px solid #000000;
      padding: ${compact ? '3px 0' : '5px 0'};
    }
    .carrier-val {
      font-size: ${compact ? '12px' : '13.5px'};
      font-weight: 900;
      margin-top: 1px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .barcode-box {
      padding: ${compact ? '3px 6px' : '5px 8px'};
      border-bottom: 1.5px solid #000000;
      text-align: center;
    }
    .barcode-svg {
      width: 100%;
      max-width: 94%;
      margin: 0 auto;
    }
    .barcode-txt {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 900;
      letter-spacing: 0.1em;
      margin-top: 2px;
    }
    .items-box {
      font-size: ${compact ? '10px' : '11px'};
      padding: 2px 0;
    }
    .items-top {
      display: flex;
      justify-content: space-between;
      gap: 6px;
    }
    .items-list {
      font-weight: 700;
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .cod-box {
      border-radius: 6px;
      padding: ${compact ? '5px 8px' : '7px 10px'};
      text-align: center;
    }
    .cod-due {
      background: #000000;
      color: #ffffff;
    }
    .cod-lbl {
      font-size: 9.5px;
      font-weight: 900;
      letter-spacing: 0.05em;
    }
    .cod-amt {
      font-size: ${compact ? '19px' : '24px'};
      font-weight: 900;
      line-height: 1.1;
      margin-top: 1px;
    }
    .cod-paid {
      border: 2.5px solid #000000;
      color: #000000;
    }
    .cod-paid-txt {
      font-size: ${compact ? '13px' : '15px'};
      font-weight: 900;
    }
    @media print {
      html, body {
        background: #ffffff;
      }
      .toolbar {
        display: none !important;
      }
      .sheets-wrap {
        padding: 0;
        gap: 0;
        display: block;
      }
      .label-sheet {
        border: 0;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div><strong>🖨️ Vista Térmica ${escHtml(paperSize.toUpperCase())}</strong> · ${expandedOrders.length} etiqueta(s) lista(s)</div>
    <div style="display:flex;gap:8px;">
      <button onclick="window.print()">🖨️ Imprimir en Térmica</button>
      <button class="sec" onclick="window.close()">Cerrar</button>
    </div>
  </div>
  <div class="sheets-wrap">
    ${cardsHtml}
  </div>
  <script>
    window.addEventListener('load', function() {
      setTimeout(function() { window.print(); }, 180);
    });
  </script>
</body>
</html>`;
}

/* ---------------- Conectores Hardware WebUSB / Serial / BLE -------------- */

interface WebUsbEndpoint {
  direction: 'in' | 'out';
  type: string;
  endpointNumber: number;
}
interface WebUsbAlternate {
  interfaceClass: number;
  endpoints: WebUsbEndpoint[];
}
interface WebUsbInterface {
  interfaceNumber: number;
  alternates: WebUsbAlternate[];
}
interface WebUsbDevice {
  productName?: string;
  manufacturerName?: string;
  vendorId: number;
  productId: number;
  opened: boolean;
  configuration: { interfaces: WebUsbInterface[] } | null;
  open(): Promise<void>;
  selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  transferOut(endpointNumber: number, data: BufferSource): Promise<unknown>;
}

interface NavigatorWithHardware extends Navigator {
  usb?: {
    getDevices(): Promise<WebUsbDevice[]>;
    requestDevice(opts: { filters: Array<{ classCode?: number }> }): Promise<WebUsbDevice>;
  };
  serial?: {
    getPorts(): Promise<WebSerialPort[]>;
    requestPort(): Promise<WebSerialPort>;
  };
  bluetooth?: {
    requestDevice(opts: {
      acceptAllDevices?: boolean;
      optionalServices?: string[];
    }): Promise<WebBluetoothDevice>;
  };
}

interface WebSerialPort {
  open(opts: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  writable?: WritableStream<Uint8Array>;
}

interface WebBluetoothCharacteristic {
  properties: { write?: boolean; writeWithoutResponse?: boolean };
  writeValueWithResponse?(val: BufferSource): Promise<void>;
  writeValueWithoutResponse?(val: BufferSource): Promise<void>;
  writeValue?(val: BufferSource): Promise<void>;
}

interface WebBluetoothDevice {
  name?: string;
  gatt?: {
    connected: boolean;
    connect(): Promise<{
      getPrimaryServices(): Promise<
        Array<{ getCharacteristics(): Promise<WebBluetoothCharacteristic[]> }>
      >;
    }>;
  };
}

let cachedBleCharacteristic: WebBluetoothCharacteristic | null = null;
let cachedBleName = '';

const COMMON_BLE_PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb', // Estándar impresoras térmicas BLE (Xprinter/Goojprt/MTP)
  '0000ff00-0000-1000-8000-00805f9b34fb', // Impresoras BLE serie FF00
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Microchip ISSC transparente UART
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', // Nordic UART Service
  '38eb4a80-c570-11e3-9507-0002a5d5c51b'  // Zebra BLE Parser Service
];

export function detectHardwarePrintSupport(): {
  webusb: boolean;
  webserial: boolean;
  bluetooth: boolean;
} {
  if (typeof navigator === 'undefined') {
    return { webusb: false, webserial: false, bluetooth: false };
  }
  const nav = navigator as NavigatorWithHardware;
  return {
    webusb: Boolean(nav.usb),
    webserial: Boolean(nav.serial),
    bluetooth: Boolean(nav.bluetooth)
  };
}

/** Solicita al usuario vincular una impresora USB o Bluetooth desde Ajustes */
export async function pairHardwareLabelPrinter(
  mode: 'webusb' | 'webserial' | 'bluetooth'
): Promise<{ deviceName: string; usbVendorId?: number; usbProductId?: number }> {
  const nav = navigator as NavigatorWithHardware;

  if (mode === 'webusb') {
    if (!nav.usb) {
      throw new Error('WebUSB requiere Google Chrome o Microsoft Edge en PC/Android con HTTPS');
    }
    const dev = await nav.usb.requestDevice({ filters: [] });
    const label = [dev.manufacturerName, dev.productName].filter(Boolean).join(' ') || `USB ${dev.vendorId.toString(16)}`;
    return {
      deviceName: label.trim(),
      usbVendorId: dev.vendorId,
      usbProductId: dev.productId
    };
  }

  if (mode === 'webserial') {
    if (!nav.serial) {
      throw new Error('WebSerial requiere Google Chrome o Microsoft Edge en escritorio');
    }
    const port = await nav.serial.requestPort();
    await port.open({ baudRate: 9600 });
    await port.close();
    return { deviceName: 'Impresora Serie / USB COM vinculada' };
  }

  if (!nav.bluetooth) {
    throw new Error('Web Bluetooth requiere Chrome en Android, Windows o macOS');
  }
  const bleDevice = await nav.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: COMMON_BLE_PRINTER_SERVICES
  });
  cachedBleCharacteristic = await resolveBleWriteCharacteristic(bleDevice);
  cachedBleName = bleDevice.name || 'Impresora Bluetooth Térmica';
  return { deviceName: cachedBleName };
}

async function resolveBleWriteCharacteristic(
  device: WebBluetoothDevice
): Promise<WebBluetoothCharacteristic> {
  if (!device.gatt) throw new Error('El dispositivo Bluetooth no soporta GATT');
  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();
  for (const svc of services) {
    const chars = await svc.getCharacteristics();
    const writable = chars.find(
      (c) => c.properties?.writeWithoutResponse || c.properties?.write
    );
    if (writable) return writable;
  }
  throw new Error('No se encontró canal de escritura en la impresora Bluetooth');
}

async function sendViaWebUsb(bytes: Uint8Array, cfg: LabelPrinterConfig): Promise<void> {
  const nav = navigator as NavigatorWithHardware;
  if (!nav.usb) throw new Error('WebUSB no disponible en este navegador');
  const devices = await nav.usb.getDevices();
  let dev =
    devices.find(
      (d) =>
        (cfg.usbVendorId && d.vendorId === cfg.usbVendorId && (!cfg.usbProductId || d.productId === cfg.usbProductId))
    ) || devices[0];

  if (!dev) {
    dev = await nav.usb.requestDevice({ filters: [] });
  }
  if (!dev.opened) await dev.open();
  if (!dev.configuration) await dev.selectConfiguration(1);

  const interfaces = dev.configuration?.interfaces || [];
  let chosenInterface = interfaces[0]?.interfaceNumber ?? 0;
  let outEndpoint = 1;

  outer: for (const iface of interfaces) {
    for (const alt of iface.alternates) {
      const ep = alt.endpoints.find((e) => e.direction === 'out');
      if (ep) {
        chosenInterface = iface.interfaceNumber;
        outEndpoint = ep.endpointNumber;
        if (alt.interfaceClass === 7) break outer; // USB Printer Class 0x07
      }
    }
  }

  await dev.claimInterface(chosenInterface);
  await dev.transferOut(outEndpoint, bytes);
}

async function sendViaWebSerial(bytes: Uint8Array): Promise<void> {
  const nav = navigator as NavigatorWithHardware;
  if (!nav.serial) throw new Error('WebSerial no disponible en este navegador');
  const ports = await nav.serial.getPorts();
  const port = ports[0] || (await nav.serial.requestPort());
  await port.open({ baudRate: 9600 });
  try {
    const writer = port.writable?.getWriter();
    if (!writer) throw new Error('No se pudo abrir escritura en el puerto serie');
    await writer.write(bytes);
    writer.releaseLock();
  } finally {
    await port.close().catch(() => {});
  }
}

async function sendViaWebBluetooth(bytes: Uint8Array): Promise<void> {
  const nav = navigator as NavigatorWithHardware;
  if (!cachedBleCharacteristic) {
    if (!nav.bluetooth) throw new Error('Web Bluetooth no disponible en este navegador');
    const dev = await nav.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: COMMON_BLE_PRINTER_SERVICES
    });
    cachedBleCharacteristic = await resolveBleWriteCharacteristic(dev);
    cachedBleName = dev.name || 'Impresora Bluetooth';
  }

  // Enviar en fragmentos de 180 bytes para respetar MTU BLE de impresoras portátiles
  const chunkSize = 180;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.slice(i, i + chunkSize);
    if (
      cachedBleCharacteristic.properties.writeWithoutResponse &&
      cachedBleCharacteristic.writeValueWithoutResponse
    ) {
      await cachedBleCharacteristic.writeValueWithoutResponse(slice);
    } else if (cachedBleCharacteristic.writeValueWithResponse) {
      await cachedBleCharacteristic.writeValueWithResponse(slice);
    } else if (cachedBleCharacteristic.writeValue) {
      await cachedBleCharacteristic.writeValue(slice);
    }
  }
}

function buildThermalPortalParts(
  orders: Order[],
  settings: Settings,
  paperSize: LabelPaperSize = '4x6',
  copies = 1
): { stylesCss: string; bodyHtml: string; pageCss: string; totalSheets: number; maxW: string } {
  const pageDims =
    paperSize === '4x4'
      ? { w: '4in', h: '4in' }
      : paperSize === '80mm'
      ? { w: '80mm', h: '120mm' }
      : { w: '4in', h: '6in' };
  const compact = paperSize !== '4x6';
  const qtyCopies = Math.max(1, Math.min(5, Math.trunc(copies || 1)));

  const expandedOrders: Order[] = [];
  for (const o of orders) {
    for (let c = 0; c < qtyCopies; c++) {
      expandedOrders.push(o);
    }
  }

  const cardsHtml = expandedOrders
    .map((o, idx) => {
      const trackingCode = sanitizeBarcodeValue(o.trackingNumber || String(o.folio).padStart(8, '0'));
      const barcodeSvg = buildCode128Svg(trackingCode, compact ? 42 : 56);
      const units = o.items.reduce((s, i) => s + i.qty, 0);
      const itemsText = o.items
        .slice(0, 3)
        .map(
          (it) =>
            `${it.qty}× ${it.colorName} (${it.size})${
              it.designCode ? ` [${it.designCode}]` : it.designName ? ` · ${it.designName}` : ''
            }`
        )
        .join(' · ');
      const isLast = idx === expandedOrders.length - 1;

      return `
      <section class="label-sheet${isLast ? ' last-sheet' : ''}">
        <header class="lbl-head">
          <div class="store-block">
            <div class="store-name">${escHtml(settings.storeName || 'Creativos Gift Shop')}</div>
            <div class="store-sub">${escHtml([settings.storeCity, settings.storePhone].filter(Boolean).join(' · '))}</div>
          </div>
          <div class="folio-pill">${escHtml(folioLabel(o.folio))}</div>
        </header>

        <div class="dest-box">
          <div class="sec-tag">DESTINATARIO</div>
          <div class="dest-name">${escHtml(o.shipTo.name || 'Cliente')}</div>
          ${o.shipTo.phone ? `<div class="dest-phone">Tel: ${escHtml(o.shipTo.phone)}</div>` : ''}
          <div class="dest-addr">${escHtml(o.shipTo.address || 'Entrega en tienda')}</div>
        </div>

        <div class="carrier-grid">
          <div>
            <div class="sec-tag">TRANSPORTISTA</div>
            <div class="carrier-val">${escHtml(o.carrier || 'Envío Directo')}</div>
          </div>
          <div>
            <div class="sec-tag">NÚMERO DE GUÍA</div>
            <div class="carrier-val mono">${escHtml(trackingCode)}</div>
          </div>
        </div>

        <div class="barcode-box">
          <div class="barcode-svg">${barcodeSvg}</div>
          <div class="barcode-txt">${escHtml(trackingCode)}</div>
        </div>

        <div class="items-box">
          <div class="items-top">
            <span><strong>Prendas: ${units}</strong> · ${escHtml(o.workType)}</span>
            <span>${escHtml(fmtDate(o.createdAt))}</span>
          </div>
          <div class="items-list">${escHtml(itemsText)}</div>
        </div>

        ${
          o.balance > 0
            ? `<div class="cod-box cod-due">
                <div class="cod-lbl">COBRAR AL ENTREGAR (COD)</div>
                <div class="cod-amt">${escHtml(money(o.balance))}</div>
               </div>`
            : `<div class="cod-box cod-paid">
                <div class="cod-paid-txt">✓ PAGADO 100% (NO COBRAR)</div>
               </div>`
        }
      </section>`;
    })
    .join('\n');

  const stylesCss = `
    #cgs-print-portal .cgs-print-sheet {
      background: transparent !important;
      box-shadow: none !important;
      padding: 0 !important;
    }
    #cgs-print-portal .sheets-wrap {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
      color: #000000;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    }
    #cgs-print-portal .label-sheet {
      width: ${pageDims.w};
      height: ${pageDims.h};
      background: #ffffff;
      border: 2px solid #000000;
      padding: ${compact ? '8px' : '11px'};
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      box-shadow: 0 8px 24px rgba(15,23,42,0.14);
      page-break-after: always;
      break-after: page;
    }
    #cgs-print-portal .label-sheet.last-sheet {
      page-break-after: auto;
      break-after: auto;
    }
    #cgs-print-portal .lbl-head {
      background: #000000;
      color: #ffffff;
      padding: ${compact ? '6px 8px' : '8px 10px'};
      border-radius: 6px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    #cgs-print-portal .store-name {
      font-size: ${compact ? '13px' : '15px'};
      font-weight: 900;
      line-height: 1.1;
    }
    #cgs-print-portal .store-sub {
      font-size: 9.5px;
      font-weight: 600;
      opacity: 0.92;
      margin-top: 2px;
    }
    #cgs-print-portal .folio-pill {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: ${compact ? '13px' : '15px'};
      font-weight: 900;
      border: 1.5px solid #ffffff;
      padding: 2px 6px;
      border-radius: 4px;
      white-space: nowrap;
    }
    #cgs-print-portal .sec-tag {
      font-size: 8.5px;
      font-weight: 900;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #000000;
    }
    #cgs-print-portal .dest-box {
      border-bottom: 2px solid #000000;
      padding: ${compact ? '4px 0' : '6px 0'};
    }
    #cgs-print-portal .dest-name {
      font-size: ${compact ? '16px' : '20px'};
      font-weight: 900;
      line-height: 1.12;
      margin-top: 2px;
    }
    #cgs-print-portal .dest-phone {
      font-size: ${compact ? '12px' : '14px'};
      font-weight: 800;
      margin-top: 2px;
    }
    #cgs-print-portal .dest-addr {
      font-size: ${compact ? '10.5px' : '11.5px'};
      font-weight: 600;
      line-height: 1.22;
      margin-top: 3px;
      display: -webkit-box;
      -webkit-line-clamp: ${compact ? 2 : 3};
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    #cgs-print-portal .carrier-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
      border-bottom: 1.5px solid #000000;
      padding: ${compact ? '3px 0' : '5px 0'};
    }
    #cgs-print-portal .carrier-val {
      font-size: ${compact ? '12px' : '13.5px'};
      font-weight: 900;
      margin-top: 1px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    #cgs-print-portal .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    #cgs-print-portal .barcode-box {
      padding: ${compact ? '3px 6px' : '5px 8px'};
      border-bottom: 1.5px solid #000000;
      text-align: center;
    }
    #cgs-print-portal .barcode-svg {
      width: 100%;
      max-width: 94%;
      margin: 0 auto;
    }
    #cgs-print-portal .barcode-txt {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 900;
      letter-spacing: 0.1em;
      margin-top: 2px;
    }
    #cgs-print-portal .items-box {
      font-size: ${compact ? '10px' : '11px'};
      padding: 2px 0;
    }
    #cgs-print-portal .items-top {
      display: flex;
      justify-content: space-between;
      gap: 6px;
    }
    #cgs-print-portal .items-list {
      font-weight: 700;
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    #cgs-print-portal .cod-box {
      border-radius: 6px;
      padding: ${compact ? '5px 8px' : '7px 10px'};
      text-align: center;
    }
    #cgs-print-portal .cod-due {
      background: #000000;
      color: #ffffff;
    }
    #cgs-print-portal .cod-lbl {
      font-size: 9.5px;
      font-weight: 900;
      letter-spacing: 0.05em;
    }
    #cgs-print-portal .cod-amt {
      font-size: ${compact ? '19px' : '24px'};
      font-weight: 900;
      line-height: 1.1;
      margin-top: 1px;
    }
    #cgs-print-portal .cod-paid {
      border: 2.5px solid #000000;
      color: #000000;
    }
    #cgs-print-portal .cod-paid-txt {
      font-size: ${compact ? '13px' : '15px'};
      font-weight: 900;
    }
    @media print {
      #cgs-print-portal .sheets-wrap {
        padding: 0 !important;
        gap: 0 !important;
        display: block !important;
      }
      #cgs-print-portal .label-sheet {
        border: 0 !important;
        box-shadow: none !important;
        margin: 0 !important;
      }
    }
  `;

  return {
    stylesCss,
    bodyHtml: `<div class="sheets-wrap">${cardsHtml}</div>`,
    pageCss: `size: ${pageDims.w} ${pageDims.h}; margin: 0;`,
    totalSheets: expandedOrders.length,
    maxW: '480px'
  };
}

async function openSystemThermalLabelsPortal(
  orders: Order[],
  settings: Settings,
  paperSize: LabelPaperSize,
  copies: number
): Promise<void> {
  const parts = buildThermalPortalParts(orders, settings, paperSize, copies);
  await openInAppPrintPortal({
    title:
      orders.length === 1
        ? `Guía ${folioLabel(orders[0].folio)} (${paperSize.toUpperCase()})`
        : `Guías Térmicas (${parts.totalSheets} etiquetas · ${paperSize.toUpperCase()})`,
    stylesCss: parts.stylesCss,
    bodyHtml: parts.bodyHtml,
    pageCss: parts.pageCss,
    previewMaxWidth: parts.maxW,
    autoTriggerPrint: true
  });
}

export interface PrintLabelsResult {
  modeUsed: PrinterConnectionMode;
  count: number;
  fallbackUsed?: boolean;
}

/**
 * Imprime una o varias guías en la impresora de etiquetas configurada.
 * Si la conexión directa USB/Red falla temporalmente, abre automáticamente el portal térmico 4x6" integrado.
 */
export async function printShippingLabels(
  orders: Order[],
  settings: Settings,
  overrideCfg?: Partial<LabelPrinterConfig>
): Promise<PrintLabelsResult> {
  if (!orders.length) {
    throw new Error('No hay pedidos seleccionados para imprimir guía');
  }
  const cfg: LabelPrinterConfig = { ...getLabelPrinterConfig(), ...overrideCfg };

  if (cfg.connection === 'system') {
    await openSystemThermalLabelsPortal(orders, settings, cfg.paperSize, cfg.copies);
    return { modeUsed: 'system', count: orders.length };
  }

  const rawCommands = buildRawThermalPayload(orders, settings, cfg);
  const bytes = new TextEncoder().encode(rawCommands);

  if (cfg.connection === 'rawbt') {
    const b64 = btoa(String.fromCharCode(...bytes));
    window.location.href = `rawbt:base64,${b64}`;
    return { modeUsed: 'rawbt', count: orders.length };
  }

  try {
    if (cfg.connection === 'webusb') {
      await sendViaWebUsb(bytes, cfg);
      return { modeUsed: 'webusb', count: orders.length };
    }
    if (cfg.connection === 'webserial') {
      await sendViaWebSerial(bytes);
      return { modeUsed: 'webserial', count: orders.length };
    }
    if (cfg.connection === 'bluetooth') {
      await sendViaWebBluetooth(bytes);
      return { modeUsed: 'bluetooth', count: orders.length };
    }
    if (cfg.connection === 'network') {
      const targetUrl = (cfg.networkUrl || 'http://localhost:9100').trim();
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: rawCommands
      });
      if (!res.ok) {
        throw new Error(`Servidor de impresión respondió HTTP ${res.status}`);
      }
      return { modeUsed: 'network', count: orders.length };
    }
  } catch (err) {
    // Fallback seguro: abrir portal térmico 4x6" integrado para no detener la operación en tienda
    console.warn('[label-printer] Fallback a portal térmico integrado:', err);
    await openSystemThermalLabelsPortal(orders, settings, cfg.paperSize, cfg.copies);
    return { modeUsed: 'system', count: orders.length, fallbackUsed: true };
  }

  await openSystemThermalLabelsPortal(orders, settings, cfg.paperSize, cfg.copies);
  return { modeUsed: 'system', count: orders.length };
}

/** Descarga el archivo .zpl o .tspl nativo para pruebas o envío a utilidades Zebra/Xprinter */
export function downloadRawLabelFile(order: Order, settings: Settings, cfg = getLabelPrinterConfig()): void {
  const payload = buildRawThermalPayload([order], settings, cfg);
  const ext = cfg.language === 'zpl' ? 'zpl' : 'tspl';
  downloadText(`guia-${String(order.folio).padStart(8, '0')}.${ext}`, payload, 'text/plain');
}

/** Construye un pedido ficticio para probar la alineación de la impresora desde Ajustes */
export function buildSampleTestOrder(settings: Settings): Order {
  const now = Date.now();
  return {
    id: 'test-printer-order',
    folio: 11001,
    status: 'enviado',
    customerId: null,
    addressId: null,
    shipTo: {
      name: 'Juan Carlos Hernández (Prueba)',
      phone: '+504 9988-7766',
      address: `Barrio El Centro, 2 cuadras al norte del parque, ${settings.storeCity || 'Honduras'}`
    },
    workType: 'DTF Espalda',
    photoId: null,
    items: [
      {
        id: 'test-item-1',
        brandId: 'b-bc',
        colorId: 'c-bc-negro',
        size: 'L',
        qty: 2,
        unitPrice: settings.priceCustom || 35000,
        manualPrice: false,
        fromStock: 2,
        brandName: 'Bella+Canvas',
        colorName: 'Negro',
        colorHex: '#1A1A1C',
        sku: 'BC-NEG-L',
        designCode: 'D-001',
        designName: 'RANCHO',
        placement: 'back'
      }
    ],
    subtotal: 70000,
    shipping: settings.shipping || 11000,
    total: 81000,
    deposit: 0,
    balance: 81000,
    paymentMethod: 'Pago Pendiente en Tienda',
    notes: 'Etiqueta de prueba térmica 4x6"',
    carrier: settings.carriers?.[0] || 'Boxful',
    trackingNumber: 'BX-TEST-11001',
    trackingUrl: '',
    whatsappSentAt: null,
    createdAt: now,
    updatedAt: now,
    history: [{ status: 'enviado', at: now }]
  };
}
