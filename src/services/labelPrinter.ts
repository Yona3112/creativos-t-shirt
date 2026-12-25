import { openHtmlInPrintModal, downloadTextBlob, type ExtraModalAction } from './printerService';

export type PrinterConnectionMode = 'system' | 'webusb' | 'webserial' | 'bluetooth' | 'rawbt' | 'network';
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

export interface UnifiedShippingLabelData {
  folioLabel: string;
  rawFolio: string;
  dateStr: string;
  storeName: string;
  storePhone: string;
  storeAddressLine: string;
  recipientName: string;
  recipientPhone: string;
  recipientAddress: string;
  carrier: string;
  trackingNumber: string;
  totalUnits: number;
  workType: string;
  itemsSummary: string;
  notes: string;
  totalFormatted: string;
  balanceAmount: number;
  balanceFormatted: string;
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
    /* ignore */
  }
  return { ...DEFAULT_PRINTER_CONFIG };
}

export function saveLabelPrinterConfig(cfg: LabelPrinterConfig): void {
  try {
    localStorage.setItem(LS_PRINTER_CFG, JSON.stringify(cfg));
  } catch {
    /* ignore */
  }
}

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

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toAsciiClean(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeBarcodeValue(raw: string): string {
  return toAsciiClean(raw).replace(/["\\^~]/g, '').slice(0, 28) || '00011001';
}

export function buildCode128Svg(rawText: string, heightPx = 56): string {
  const value = sanitizeBarcodeValue(rawText);
  const codes: number[] = [104];
  let checksum = 104;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i) - 32;
    const safe = c >= 0 && c <= 94 ? c : 0;
    codes.push(safe);
    checksum += safe * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(106);

  const quiet = 10;
  let cursor = quiet;
  const rects: string[] = [];
  for (const c of codes) {
    const pat = CODE128_PATTERNS[c];
    for (let i = 0; i < pat.length; i++) {
      const w = Number(pat[i]);
      if (i % 2 === 0) rects.push(`<rect x="${cursor}" y="0" width="${w}" height="${heightPx}" fill="#000000" />`);
      cursor += w;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cursor + quiet} ${heightPx}" width="100%" height="${heightPx}" preserveAspectRatio="none" shape-rendering="crispEdges">${rects.join('')}</svg>`;
}

function wrapLinesAscii(text: string, maxChars: number, maxLines: number): string[] {
  const words = toAsciiClean(text).split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const out: string[] = [];
  let cur = words[0];
  for (let i = 1; i < words.length; i++) {
    if ((cur + ' ' + words[i]).length <= maxChars) cur += ' ' + words[i];
    else {
      out.push(cur);
      cur = words[i];
    }
  }
  out.push(cur);
  return out.slice(0, maxLines);
}

export function fmtMoneyHnl(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `L ${safe.toLocaleString('es-HN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function normalizeShirtOrderToLabel(order: any, settings: any): UnifiedShippingLabelData {
  const folioNum = Number(order?.folio) || 0;
  const folioLabel = `#${String(folioNum).padStart(8, '0')}`;
  const items = Array.isArray(order?.items) ? order.items : [];
  const totalUnits = items.reduce((acc: number, it: any) => acc + Math.max(0, Number(it?.qty) || 0), 0);
  const summaryParts = items.slice(0, 4).map((it: any) => `${Number(it?.qty) || 1}x ${it?.colorName || ''} (${it?.size || 'M'})`.trim());
  if (items.length > 4) summaryParts.push(`+${items.length - 4} mas`);

  const totalLemp = (Number(order?.total) || 0) / 100;
  const balanceLemp = Math.max(0, (Number(order?.balance) || 0) / 100);
  const dateStr = new Date(Number(order?.createdAt) || Date.now()).toLocaleDateString('es-HN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });

  return {
    folioLabel,
    rawFolio: String(folioNum).padStart(8, '0'),
    dateStr,
    storeName: settings?.storeName || 'Creativos Gift Shop',
    storePhone: settings?.storePhone || '',
    storeAddressLine: [settings?.storeAddress, settings?.storeCity].filter(Boolean).join(', '),
    recipientName: order?.shipTo?.name || 'Cliente',
    recipientPhone: order?.shipTo?.phone || '',
    recipientAddress: order?.shipTo?.address || 'Entrega en tienda',
    carrier: order?.carrier || 'Envio Directo',
    trackingNumber: (order?.trackingNumber || '').trim(),
    totalUnits: totalUnits || 1,
    workType: order?.workType || 'Camisas 3D / DTF',
    itemsSummary: summaryParts.join(' · ') || `${totalUnits || 1} prenda(s)`,
    notes: order?.notes || '',
    totalFormatted: fmtMoneyHnl(totalLemp),
    balanceAmount: balanceLemp,
    balanceFormatted: fmtMoneyHnl(balanceLemp)
  };
}

export function normalizePosOrderToLabel(sale: any, shippingForm: any, posSettings: any): UnifiedShippingLabelData {
  const rawFolio = String(sale?.folio || sale?.id || 'POS-0001');
  const items = Array.isArray(sale?.items) ? sale.items : [];
  const totalUnits = items.reduce((acc: number, it: any) => acc + Math.max(1, Number(it?.quantity ?? it?.qty) || 1), 0);
  const summaryParts = items.slice(0, 4).map((it: any) => `${Math.max(1, Number(it?.quantity ?? it?.qty) || 1)}x ${String(it?.name || 'Producto').slice(0, 22)}`);
  if (items.length > 4) summaryParts.push(`+${items.length - 4} mas`);
  const totalLemp = Number(sale?.total) || 0;
  const balanceLemp = Math.max(0, Number(sale?.balance) || 0);
  const ship = shippingForm || sale?.shippingDetails || {};
  const dateStr = new Date(sale?.date || Date.now()).toLocaleDateString('es-HN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });

  return {
    folioLabel: rawFolio.startsWith('#') ? rawFolio : `#${rawFolio}`,
    rawFolio: rawFolio.replace(/[^A-Za-z0-9_-]/g, ''),
    dateStr,
    storeName: posSettings?.name || 'Creativos Gift Shop',
    storePhone: posSettings?.phone || '',
    storeAddressLine: posSettings?.address || 'Honduras',
    recipientName: sale?.customerName || ship?.customerName || 'Consumidor Final',
    recipientPhone: ship?.sharePhone || ship?.phone || sale?.customerPhone || '',
    recipientAddress: ship?.isLocalDelivery
      ? 'Recoge en Tienda (Entrega Local)'
      : ship?.address || sale?.shippingDetails?.address || 'Coordinar entrega',
    carrier: ship?.isLocalDelivery ? 'Entrega Local' : ship?.shippingCompany || sale?.shippingDetails?.company || 'Envio',
    trackingNumber: String(ship?.tracking || sale?.shippingDetails?.trackingNumber || '').trim(),
    totalUnits: totalUnits || 1,
    workType: 'Pedido POS / Regalos',
    itemsSummary: summaryParts.join(' · ') || `${totalUnits || 1} articulo(s)`,
    notes: ship?.notes || sale?.notes || '',
    totalFormatted: fmtMoneyHnl(totalLemp),
    balanceAmount: balanceLemp,
    balanceFormatted: fmtMoneyHnl(balanceLemp)
  };
}

export function buildSingleLabelZpl(d: UnifiedShippingLabelData, copies = 1): string {
  const bc = sanitizeBarcodeValue(d.trackingNumber || d.rawFolio);
  const addrLines = wrapLinesAscii(d.recipientAddress, 38, 3);
  const codBanner =
    d.balanceAmount > 0.009
      ? `^FO24,980^GB764,150,150^FS\n^FO44,1004^FR^A0N,30,30^FDCOBRAR AL ENTREGAR (COD):^FS\n^FO44,1048^FR^A0N,62,62^FD${toAsciiClean(d.balanceFormatted)}^FS`
      : `^FO24,980^GB764,125,6^FS\n^FO48,1022^A0N,48,48^FDPAGADO 100% - NO COBRAR^FS`;
  return `^XA\n^CI28\n^PW812\n^LL1218\n^FO0,0^GB812,126,126^FS\n^FO28,24^FR^A0N,42,42^FD${toAsciiClean(d.storeName).slice(0, 26)}^FS\n^FO540,28^FR^A0N,36,36^FD${toAsciiClean(d.folioLabel).slice(0, 14)}^FS\n^FO24,184^A0N,46,46^FD${toAsciiClean(d.recipientName).slice(0, 28)}^FS\n^FO24,242^A0N,32,32^FDTEL: ${toAsciiClean(d.recipientPhone || 'N/D')}^FS\n${addrLines.map((ln, idx) => `^FO24,${288 + idx * 34}^A0N,28,28^FD${ln}^FS`).join('\n')}\n^FO24,456^A0N,36,36^FD${toAsciiClean(d.carrier).slice(0, 20)} | ${toAsciiClean(d.trackingNumber || d.folioLabel).slice(0, 20)}^FS\n^FO60,536^BY3,2,130^BCN,130,Y,N,N^FD${bc}^FS\n^FO24,748^A0N,28,28^FDPAQUETE: ${d.totalUnits} UD(S) | ${toAsciiClean(d.totalFormatted)}^FS\n${codBanner}\n^PQ${Math.max(1, copies)}\n^XZ`;
}

export function buildSingleLabelTspl(d: UnifiedShippingLabelData, paperSize: LabelPaperSize = '4x6', copies = 1): string {
  const esc = (s: string) => toAsciiClean(s).replace(/"/g, "'");
  const bc = sanitizeBarcodeValue(d.trackingNumber || d.rawFolio);
  const wMm = paperSize === '80mm' ? 80 : 100;
  const hMm = paperSize === '4x4' ? 100 : 150;
  const addrLines = wrapLinesAscii(d.recipientAddress, paperSize === '80mm' ? 30 : 38, 3);
  const lines = [
    `SIZE ${wMm} mm, ${hMm} mm`,
    'GAP 3 mm, 0 mm',
    'DIRECTION 1',
    'CLS',
    `BAR 0,0,${wMm * 8},96`,
    `TEXT 20,18,"3",0,1,1,"${esc(d.storeName).slice(0, 24)}"`,
    `TEXT 20,56,"2",0,1,1,"${esc(d.folioLabel)} ${esc(d.dateStr)}"`,
    `REVERSE 0,0,${wMm * 8},96`,
    `TEXT 20,146,"4",0,1,1,"${esc(d.recipientName).slice(0, 24)}"`,
    `TEXT 20,196,"3",0,1,1,"TEL: ${esc(d.recipientPhone || 'N/D')}"`,
    ...addrLines.map((ln, idx) => `TEXT 20,${236 + idx * 30},"2",0,1,1,"${esc(ln)}"`),
    `TEXT 20,356,"2",0,1,1,"TRANSP: ${esc(d.carrier).slice(0, 18)}"`,
    `TEXT 20,386,"3",0,1,1,"GUIA: ${esc(d.trackingNumber || d.folioLabel).slice(0, 20)}"`,
    `BARCODE 40,432,"128",104,1,0,2,4,"${bc}"`,
    `TEXT 20,602,"2",0,1,1,"ARTICULOS: ${d.totalUnits} | ${esc(d.totalFormatted)}"`,
    d.balanceAmount > 0.009
      ? `TEXT 20,660,"4",0,1,1,"COD: ${esc(d.balanceFormatted)}"`
      : 'TEXT 20,660,"3",0,1,1,"PAGADO 100% - NO COBRAR"',
    `PRINT ${Math.max(1, copies)},1`
  ];
  return lines.join('\r\n') + '\r\n';
}

export function buildThermalLabelsDocumentHtml(
  labels: UnifiedShippingLabelData[],
  paperSize: LabelPaperSize = '4x6',
  copies = 1
): string {
  const pageCss =
    paperSize === '4x4'
      ? '@page { size: 4in 4in; margin: 0; }'
      : paperSize === '80mm'
      ? '@page { size: 80mm auto; margin: 0; }'
      : '@page { size: 4in 6in; margin: 0; }';
  const cardW = paperSize === '80mm' ? '78mm' : '100mm';
  const cardH = paperSize === '4x4' ? '99mm' : paperSize === '80mm' ? 'auto' : '149mm';
  const expanded: UnifiedShippingLabelData[] = [];
  for (const lb of labels) for (let c = 0; c < Math.max(1, copies); c++) expanded.push(lb);

  const cardsHtml = expanded
    .map((d, idx) => {
      const bcValue = d.trackingNumber || d.rawFolio;
      const svg = buildCode128Svg(bcValue, paperSize === '4x4' ? 44 : 58);
      const codBlock =
        d.balanceAmount > 0.009
          ? `<div class="cod-box"><div class="cod-lbl">COBRAR AL ENTREGAR (COD)</div><div class="cod-val">${escapeHtml(d.balanceFormatted)}</div></div>`
          : `<div class="paid-box">✓ PAGADO 100% · NO COBRAR</div>`;
      return `<section class="thermal-sheet" style="${idx === expanded.length - 1 ? '' : 'page-break-after:always;break-after:page;'}">
        <div class="hdr"><div><div class="store">${escapeHtml(d.storeName)}</div><div class="store-sub">${escapeHtml([d.storePhone, d.storeAddressLine].filter(Boolean).join(' · '))}</div></div><div class="hdr-right"><div class="folio">${escapeHtml(d.folioLabel)}</div><div class="date">${escapeHtml(d.dateStr)}</div></div></div>
        <div class="dest-block"><div class="sec-tag">DESTINATARIO</div><div class="dest-name">${escapeHtml(d.recipientName)}</div>${d.recipientPhone ? `<div class="dest-phone">📞 Tel: ${escapeHtml(d.recipientPhone)}</div>` : ''}<div class="dest-addr">${escapeHtml(d.recipientAddress)}</div></div>
        <div class="ship-grid"><div><div class="sec-tag">TRANSPORTISTA</div><div class="ship-val">${escapeHtml(d.carrier)}</div></div><div style="border-left:2px solid #000;padding-left:8px;"><div class="sec-tag">NÚMERO DE GUÍA</div><div class="ship-val">${escapeHtml(d.trackingNumber || 'DIRECTO')}</div></div></div>
        <div class="bc-wrap"><div class="bc-svg">${svg}</div><div class="bc-txt">${escapeHtml(sanitizeBarcodeValue(bcValue))}</div></div>
        <div class="pkg-box"><div class="pkg-top"><span><strong>PAQUETE:</strong> ${d.totalUnits} ud(s)</span><span><strong>TIPO:</strong> ${escapeHtml(d.workType)}</span></div><div class="pkg-items">${escapeHtml(d.itemsSummary)}</div>${d.notes ? `<div class="pkg-note">Nota: ${escapeHtml(d.notes)}</div>` : ''}</div>
        ${codBlock}
      </section>`;
    })
    .join('\n');

  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8" /><title>Guía Térmica ${escapeHtml(paperSize.toUpperCase())}</title><style>${pageCss}*{box-sizing:border-box;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}html,body{margin:0;padding:0;font-family:"Arial Black","Segoe UI",Roboto,sans-serif;color:#000;background:#fff;}@media screen{body{background:#cbd5e1;padding:16px 0;display:flex;flex-direction:column;align-items:center;gap:16px;}.thermal-sheet{box-shadow:0 10px 30px rgba(0,0,0,0.22);}}.thermal-sheet{width:${cardW};min-height:${cardH};background:#fff;border:2.5px solid #000;display:flex;flex-direction:column;justify-content:space-between;overflow:hidden;}.hdr{background:#000;color:#fff;padding:8px 10px;display:flex;justify-content:space-between;gap:8px;}.store{font-size:14px;font-weight:900;text-transform:uppercase;}.store-sub{font-size:9.5px;font-weight:700;margin-top:2px;}.hdr-right{text-align:right;flex-shrink:0;}.folio{font-family:monospace;font-size:15px;font-weight:900;}.date{font-size:9.5px;font-weight:700;}.sec-tag{font-size:9px;font-weight:900;text-transform:uppercase;}.dest-block{padding:8px 10px;border-bottom:2px solid #000;}.dest-name{font-size:18px;font-weight:900;margin-top:2px;}.dest-phone{font-size:13px;font-weight:900;margin-top:4px;}.dest-addr{font-size:11.5px;font-weight:700;margin-top:4px;white-space:pre-line;}.ship-grid{display:grid;grid-template-columns:46% 54%;padding:6px 10px;border-bottom:2px solid #000;}.ship-val{font-size:13px;font-weight:900;margin-top:2px;}.bc-wrap{padding:8px 12px 6px;border-bottom:2px solid #000;text-align:center;}.bc-svg{width:100%;max-width:92%;margin:0 auto;}.bc-txt{font-family:monospace;font-size:11.5px;font-weight:900;letter-spacing:0.14em;margin-top:2px;}.pkg-box{padding:6px 10px;font-size:10.5px;font-weight:700;}.pkg-top{display:flex;justify-content:space-between;gap:6px;font-size:11px;}.pkg-items{margin-top:3px;}.pkg-note{margin-top:3px;border-top:1px dashed #000;padding-top:3px;font-weight:900;}.cod-box{margin:6px 10px 9px;background:#000;color:#fff;padding:8px 12px;border-radius:6px;text-align:center;}.cod-lbl{font-size:10px;font-weight:900;}.cod-val{font-size:22px;font-weight:900;}.paid-box{margin:6px 10px 9px;border:3px solid #000;padding:8px 10px;border-radius:6px;text-align:center;font-size:15px;font-weight:900;}</style></head><body>${cardsHtml}</body></html>`;
}

let cachedUsbDevice: any = null;
let cachedSerialPort: any = null;
let cachedBleChar: any = null;

export function detectHardwarePrintSupport() {
  const nav = typeof navigator !== 'undefined' ? (navigator as any) : {};
  return {
    webusb: Boolean(nav.usb && typeof nav.usb.requestDevice === 'function'),
    webserial: Boolean(nav.serial && typeof nav.serial.requestPort === 'function'),
    bluetooth: Boolean(nav.bluetooth && typeof nav.bluetooth.requestDevice === 'function'),
    isAndroid: /Android/i.test(nav.userAgent || '')
  };
}

export async function pairHardwarePrinter(mode: PrinterConnectionMode): Promise<string> {
  const nav = navigator as any;
  if (mode === 'webusb') {
    if (!nav.usb) throw new Error('WebUSB requiere Google Chrome o Microsoft Edge');
    const device = await nav.usb.requestDevice({ filters: [] });
    await device.open();
    if (!device.configuration) await device.selectConfiguration(1);
    cachedUsbDevice = device;
    const name = [device.manufacturerName, device.productName].filter(Boolean).join(' ') || 'Impresora USB';
    saveLabelPrinterConfig({ ...getLabelPrinterConfig(), connection: 'webusb', deviceName: name, usbVendorId: device.vendorId, usbProductId: device.productId });
    return name;
  }
  if (mode === 'webserial') {
    if (!nav.serial) throw new Error('WebSerial requiere Google Chrome o Microsoft Edge');
    cachedSerialPort = await nav.serial.requestPort();
    saveLabelPrinterConfig({ ...getLabelPrinterConfig(), connection: 'webserial', deviceName: 'Puerto Serie Térmico' });
    return 'Puerto Serie Térmico';
  }
  if (mode === 'bluetooth') {
    if (!nav.bluetooth) throw new Error('Web Bluetooth requiere Chrome/Edge');
    const device = await nav.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: ['000018f0-0000-1000-8000-00805f9b34fb', 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '49535343-fe7d-4ae5-8fa9-9fafd205e455']
    });
    const server = await device.gatt.connect();
    for (const svc of await server.getPrimaryServices()) {
      const ch = (await svc.getCharacteristics()).find((c: any) => c.properties.write || c.properties.writeWithoutResponse);
      if (ch) {
        cachedBleChar = ch;
        break;
      }
    }
    if (!cachedBleChar) throw new Error('No se encontró característica GATT de escritura');
    const name = device.name || 'Impresora Bluetooth BLE';
    saveLabelPrinterConfig({ ...getLabelPrinterConfig(), connection: 'bluetooth', deviceName: name });
    return name;
  }
  return 'Driver del Sistema';
}

export async function dispatchUnifiedLabels(
  labels: UnifiedShippingLabelData[],
  toastFn?: (msg: string, kind?: any) => void
): Promise<void> {
  if (labels.length === 0) return;
  const cfg = getLabelPrinterConfig();
  const buildAllZpl = () => labels.map((l) => buildSingleLabelZpl(l, cfg.copies)).join('\n');
  const buildAllTspl = () => labels.map((l) => buildSingleLabelTspl(l, cfg.paperSize, cfg.copies)).join('\n');
  const rawPayload = cfg.language === 'zpl' ? buildAllZpl() : buildAllTspl();
  const bytes = new TextEncoder().encode(rawPayload);

  const openModalFallback = () => {
    const html = buildThermalLabelsDocumentHtml(labels, cfg.paperSize, cfg.copies);
    const baseName = labels.length === 1 ? `guia-${labels[0].rawFolio}` : `guias-lote-${labels.length}`;
    const extras: ExtraModalAction[] = [
      { id: 'zpl', label: '⬇ .ZPL (Zebra)', onClick: () => { downloadTextBlob(`${baseName}.zpl`, buildAllZpl()); toastFn?.('ZPL II descargado', 'ok'); } },
      { id: 'tspl', label: '⬇ .PRN (Xprinter/TSPL)', onClick: () => { downloadTextBlob(`${baseName}.prn`, buildAllTspl()); toastFn?.('TSPL descargado', 'ok'); } }
    ];
    if (detectHardwarePrintSupport().isAndroid) {
      extras.push({
        id: 'rawbt',
        label: '📲 RawBT Bluetooth',
        bg: '#065f46',
        color: '#ecfdf5',
        onClick: () => { window.location.href = `rawbt:base64,${btoa(unescape(encodeURIComponent(rawPayload)))}`; }
      });
    }
    const title = labels.length === 1 ? `Guía Térmica ${cfg.paperSize.toUpperCase()} · ${labels[0].folioLabel}` : `Lote ${labels.length} Guías Térmicas ${cfg.paperSize.toUpperCase()}`;
    openHtmlInPrintModal(html, title, extras);
  };

  if (cfg.connection === 'system') {
    openModalFallback();
    return;
  }

  try {
    if (cfg.connection === 'rawbt') {
      window.location.href = `rawbt:base64,${btoa(unescape(encodeURIComponent(rawPayload)))}`;
      toastFn?.('📲 Enviando guía a RawBT Android', 'ok');
      return;
    }
    if (cfg.connection === 'network') {
      const targetUrl = (cfg.networkUrl || 'http://127.0.0.1:8787/api/v1/labels/print').trim();
      const isRustBridge = targetUrl.includes('/api/v1/labels/print') || targetUrl.includes(':8787');
      if (isRustBridge) {
        const endpoint = targetUrl.replace(/\/$/, '').endsWith('/api/v1/labels/print')
          ? targetUrl
          : `${targetUrl.replace(/\/$/, '')}/api/v1/labels/print`;
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        const mcpTok = (() => {
          try {
            const rawCfg = localStorage.getItem('cgs_mcp_config_v1');
            if (rawCfg) {
              const parsed = JSON.parse(rawCfg);
              if (parsed?.token) return String(parsed.token);
            }
            return localStorage.getItem('cgs_mcp_token') || '';
          } catch {
            return '';
          }
        })();
        if (mcpTok.trim()) headers.Authorization = `Bearer ${mcpTok.trim()}`;
        for (const l of labels) {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              language: cfg.language,
              paper: cfg.paperSize,
              copies: cfg.copies,
              target: { transport: 'tcp', host: '127.0.0.1', port: 9100 },
              label: {
                storeName: l.storeName,
                storePhone: l.storePhone,
                folioLabel: l.folioLabel,
                dateStr: l.dateStr,
                carrier: l.carrier,
                trackingNumber: l.trackingNumber,
                recipientName: l.recipientName,
                recipientPhone: l.recipientPhone,
                recipientAddress: l.recipientAddress,
                totalUnits: l.totalUnits,
                totalCents: Math.round((parseFloat(String(l.totalFormatted).replace(/[^0-9.]/g, '')) || 0) * 100),
                balanceCents: Math.round((l.balanceAmount || 0) * 100),
                notes: l.notes || ''
              }
            })
          });
          if (!res.ok) throw new Error(`Rust Bridge HTTP ${res.status}`);
        }
        toastFn?.('🦀 Guía enviada al puente térmico en Rust', 'ok');
        return;
      }
      const res = await fetch(targetUrl, { method: 'POST', body: rawPayload });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toastFn?.('🖨️ Guía enviada por red local', 'ok');
      return;
    }
    if (cfg.connection === 'webusb') {
      const nav = navigator as any;
      if (!cachedUsbDevice) {
        const granted: any[] = await nav.usb.getDevices();
        cachedUsbDevice = granted.find((d) => cfg.usbVendorId && d.vendorId === cfg.usbVendorId) || granted[0] || (await nav.usb.requestDevice({ filters: [] }));
      }
      if (!cachedUsbDevice.opened) await cachedUsbDevice.open();
      if (!cachedUsbDevice.configuration) await cachedUsbDevice.selectConfiguration(1);
      let ifaceNum = 0;
      let outEp = 1;
      for (const iface of cachedUsbDevice.configuration.interfaces) {
        for (const alt of iface.alternates) {
          const ep = alt.endpoints?.find((e: any) => e.direction === 'out');
          if (ep) { ifaceNum = iface.interfaceNumber; outEp = ep.endpointNumber; break; }
        }
      }
      await cachedUsbDevice.claimInterface(ifaceNum);
      await cachedUsbDevice.transferOut(outEp, bytes);
      toastFn?.('🖨️ Guía enviada por WebUSB', 'ok');
      return;
    }
    if (cfg.connection === 'webserial') {
      const nav = navigator as any;
      if (!cachedSerialPort) cachedSerialPort = (await nav.serial.getPorts())[0] || (await nav.serial.requestPort());
      if (!cachedSerialPort.writable) await cachedSerialPort.open({ baudRate: 9600 });
      const writer = cachedSerialPort.writable.getWriter();
      try { await writer.write(bytes); } finally { writer.releaseLock(); }
      toastFn?.('🖨️ Guía enviada por puerto serie', 'ok');
      return;
    }
    if (cfg.connection === 'bluetooth') {
      if (!cachedBleChar) await pairHardwarePrinter('bluetooth');
      for (let i = 0; i < bytes.length; i += 180) {
        const slice = bytes.slice(i, i + 180);
        if (cachedBleChar.properties.writeWithoutResponse) await cachedBleChar.writeValueWithoutResponse(slice);
        else await cachedBleChar.writeValue(slice);
      }
      toastFn?.('🖨️ Guía enviada por Bluetooth BLE', 'ok');
      return;
    }
  } catch (err: any) {
    toastFn?.(`Conexión directa no disponible (${err?.message || 'error'}). Abriendo vista térmica universal…`, 'info');
    openModalFallback();
  }
}

export async function printShirtShippingLabels(orders: any[], settings: any, toastFn?: (msg: string, kind?: any) => void): Promise<void> {
  const valid = (orders || []).filter((o) => o && !o.deleted && o.status !== 'cancelado');
  if (valid.length === 0) {
    toastFn?.('No hay pedidos activos para imprimir guía 4×6"', 'info');
    return;
  }
  await dispatchUnifiedLabels(valid.map((o) => normalizeShirtOrderToLabel(o, settings)), toastFn);
}

export async function maybeAutoPrintBoxfulShirtLabel(order: any, settings: any, toastFn?: (msg: string, kind?: any) => void): Promise<void> {
  if (!getLabelPrinterConfig().autoPrintOnBoxful) return;
  await printShirtShippingLabels([order], settings, toastFn);
}

export async function printPosShippingLabel(sale: any, shippingForm: any, posSettings: any, toastFn?: (msg: string, kind?: any) => void): Promise<void> {
  if (!sale) return;
  await dispatchUnifiedLabels([normalizePosOrderToLabel(sale, shippingForm, posSettings)], toastFn);
}
