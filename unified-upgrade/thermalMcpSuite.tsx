import React, { useState } from 'react';

/* ============================================================================
 * 1. UNIVERSAL IN-APP PRINT ENGINE (Desktop, Mobile, Installed PWA, Popup-Safe)
 * ========================================================================== */

export interface ExtraModalAction {
  id: string;
  label: string;
  bg?: string;
  color?: string;
  onClick: () => void;
}

const MODAL_ID = 'cgs-universal-print-modal';
let activeModalCleanup: (() => void) | null = null;

export function isMobileTouchDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  if (/Macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1) {
    return true;
  }
  return false;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function downloadTextBlob(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function copyClipboardSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fallback */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return true;
  } catch {
    return false;
  }
}

async function waitForDocImages(doc: Document | null | undefined, timeoutMs = 900): Promise<void> {
  if (!doc) return;
  const imgs = Array.from(doc.querySelectorAll('img'));
  if (imgs.length === 0) return;
  const tasks = imgs.map((img) => {
    if (img.complete && img.naturalWidth > 0) {
      return typeof img.decode === 'function' ? img.decode().catch(() => {}) : Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const done = () => resolve();
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
    });
  });
  await Promise.race([
    Promise.all(tasks),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))
  ]);
}

function decorateIframeDocument(iframe: HTMLIFrameElement, onClose: () => void): void {
  try {
    const win = iframe.contentWindow as (Window & { close: () => void }) | null;
    const doc = iframe.contentDocument || win?.document;
    if (win) {
      win.close = onClose;
    }
    if (!doc || !doc.head) return;
    if (!doc.getElementById('cgs-inner-cleanup-style')) {
      const st = doc.createElement('style');
      st.id = 'cgs-inner-cleanup-style';
      st.textContent = `
        #print-toolbar, .no-print { display: none !important; }
        @media screen {
          html { background: #e2e8f0; }
          body {
            padding-top: 16px !important;
            margin-left: auto !important;
            margin-right: auto !important;
            background: #ffffff;
            box-shadow: 0 6px 24px rgba(15,23,42,0.10);
          }
        }
        @media print {
          html, body { background: #ffffff !important; box-shadow: none !important; padding-top: 0 !important; }
          #print-toolbar, .no-print { display: none !important; }
          * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        }
      `;
      doc.head.appendChild(st);
    }
  } catch {
    /* ignore cross-frame timing */
  }
}

export function closeUniversalPrintModal(): void {
  if (activeModalCleanup) {
    const fn = activeModalCleanup;
    activeModalCleanup = null;
    fn();
  }
  const existing = typeof document !== 'undefined' ? document.getElementById(MODAL_ID) : null;
  if (existing) existing.remove();
}

function createModalShell(
  title: string,
  extraActions: ExtraModalAction[] = []
): {
  overlay: HTMLDivElement;
  iframe: HTMLIFrameElement;
  triggerPrint: () => Promise<void>;
  close: () => void;
} {
  closeUniversalPrintModal();

  const overlay = document.createElement('div');
  overlay.id = MODAL_ID;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:2147483600;background:rgba(15,23,42,0.82);backdrop-filter:blur(4px);display:flex;flex-direction:column;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;';

  const topbar = document.createElement('div');
  topbar.style.cssText =
    'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:10px 16px;background:#0f172a;color:#ffffff;border-bottom:1px solid rgba(255,255,255,0.12);box-shadow:0 4px 16px rgba(0,0,0,0.25);';

  const titleBox = document.createElement('div');
  titleBox.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:13.5px;font-weight:800;min-width:0;';
  titleBox.innerHTML = `<span style="background:#2563eb;color:#fff;padding:3px 8px;border-radius:7px;font-size:11px;font-weight:900;letter-spacing:0.03em;">VISTA PREVIA</span><span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(title)}</span>`;

  const btnGroup = document.createElement('div');
  btnGroup.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;';

  const iframeWrap = document.createElement('div');
  iframeWrap.style.cssText =
    'flex:1;display:flex;justify-content:center;align-items:stretch;padding:12px;overflow:hidden;';

  const iframe = document.createElement('iframe');
  iframe.id = 'cgs-universal-print-frame';
  iframe.title = title;
  iframe.style.cssText =
    'width:100%;max-width:980px;height:100%;border:0;border-radius:14px;background:#ffffff;box-shadow:0 20px 50px rgba(0,0,0,0.38);';

  iframeWrap.appendChild(iframe);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', onKeyDown, true);
    overlay.remove();
    if (activeModalCleanup === close) activeModalCleanup = null;
  };

  const triggerPrint = async () => {
    try {
      decorateIframeDocument(iframe, close);
      const win = iframe.contentWindow;
      const doc = iframe.contentDocument || win?.document;
      await waitForDocImages(doc, 900);
      if (win) {
        win.focus();
        win.print();
        return;
      }
    } catch (err) {
      console.warn('[cgs-print] iframe print fallback:', err);
    }
    // Fallback: open Blob URL in a fresh tab and print
    try {
      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      const rawHtml = doc?.documentElement?.outerHTML || '';
      if (rawHtml) {
        const blob = new Blob([rawHtml], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
    } catch {
      /* ignore */
    }
  };

  const openInNewTab = () => {
    try {
      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      const rawHtml = doc?.documentElement?.outerHTML || '';
      if (!rawHtml) return;
      const blob = new Blob([rawHtml], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const w = window.open(url, '_blank');
      if (!w) {
        downloadTextBlob(`${title.replace(/[^a-z0-9_-]+/gi, '_')}.html`, rawHtml, 'text/html;charset=utf-8');
      }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      /* ignore */
    }
  };

  for (const act of extraActions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = act.label;
    b.style.cssText = `background:${act.bg || '#1e293b'};color:${act.color || '#e2e8f0'};border:1px solid rgba(255,255,255,0.18);padding:8px 12px;border-radius:9px;font-weight:700;font-size:12px;cursor:pointer;`;
    b.addEventListener('click', (ev) => {
      ev.preventDefault();
      act.onClick();
    });
    btnGroup.appendChild(b);
  }

  const printBtn = document.createElement('button');
  printBtn.type = 'button';
  printBtn.innerHTML = '🖨️ Imprimir / Guardar PDF';
  printBtn.style.cssText =
    'background:#2563eb;color:#ffffff;border:none;padding:9px 18px;border-radius:10px;font-weight:800;font-size:13px;cursor:pointer;box-shadow:0 2px 10px rgba(37,99,235,0.45);';
  printBtn.addEventListener('click', (ev) => {
    ev.preventDefault();
    void triggerPrint();
  });

  const tabBtn = document.createElement('button');
  tabBtn.type = 'button';
  tabBtn.innerHTML = '🗔 Pestaña';
  tabBtn.title = 'Abrir vista en una pestaña nueva del navegador';
  tabBtn.style.cssText =
    'background:rgba(255,255,255,0.10);color:#f8fafc;border:1px solid rgba(255,255,255,0.18);padding:8px 12px;border-radius:10px;font-weight:700;font-size:12px;cursor:pointer;';
  tabBtn.addEventListener('click', (ev) => {
    ev.preventDefault();
    openInNewTab();
  });

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '✕ Cerrar';
  closeBtn.style.cssText =
    'background:rgba(244,63,94,0.18);color:#fecdd3;border:1px solid rgba(244,63,94,0.35);padding:8px 14px;border-radius:10px;font-weight:800;font-size:12.5px;cursor:pointer;';
  closeBtn.addEventListener('click', (ev) => {
    ev.preventDefault();
    close();
  });

  btnGroup.appendChild(printBtn);
  btnGroup.appendChild(tabBtn);
  btnGroup.appendChild(closeBtn);
  topbar.appendChild(titleBox);
  topbar.appendChild(btnGroup);
  overlay.appendChild(topbar);
  overlay.appendChild(iframeWrap);

  iframeWrap.addEventListener('click', (ev) => {
    if (ev.target === iframeWrap) close();
  });

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      close();
    } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'p') {
      ev.preventDefault();
      void triggerPrint();
    }
  };
  window.addEventListener('keydown', onKeyDown, true);
  activeModalCleanup = close;

  document.body.appendChild(overlay);
  iframe.addEventListener('load', () => decorateIframeDocument(iframe, close));

  return { overlay, iframe, triggerPrint, close };
}

function stripAutoPrintScripts(rawHtml: string): string {
  // Evita que scripts internos llamen window.print() dos veces antes de tiempo dentro del iframe de vista previa
  return rawHtml.replace(
    /function\s+triggerPrint\s*\(\)\s*\{\s*setTimeout\(function\(\)\s*\{\s*window\.print\(\);\s*\},\s*\d+\);\s*\}/g,
    'function triggerPrint() {}'
  );
}

function ensureFullHtmlDocument(html: string, title: string): string {
  const cleaned = stripAutoPrintScripts(html);
  if (/<html[\s>]/i.test(cleaned)) {
    return cleaned;
  }
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8" /><title>${escapeHtml(title)}</title></head><body>${cleaned}</body></html>`;
}

export function openHtmlInPrintModal(
  html: string,
  title = 'Documento',
  extraActions: ExtraModalAction[] = []
): void {
  const { iframe, close } = createModalShell(title, extraActions);
  const fullHtml = ensureFullHtmlDocument(html, title);
  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(fullHtml);
    doc.close();
    decorateIframeDocument(iframe, close);
    setTimeout(() => decorateIframeDocument(iframe, close), 40);
  } else {
    iframe.srcdoc = fullHtml;
  }
}

export function openAsyncHtmlInPrintModal(
  title: string,
  buildHtmlFn: () => Promise<string>
): void {
  const { iframe, close } = createModalShell(title);
  const loadingDoc = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:flex;align-items:center;justify-content:center;min-height:85vh;color:#334155;background:#f8fafc;margin:0;}.box{background:#fff;padding:26px 34px;border-radius:16px;border:1px solid #e2e8f0;text-align:center;box-shadow:0 4px 20px rgba(15,23,42,0.06);}</style></head><body><div class="box"><div style="font-size:15px;font-weight:800;color:#0f172a;">⏳ Preparando documento e imágenes de diseño...</div><div style="font-size:12px;color:#64748b;margin-top:6px;">Un momento por favor</div></div></body></html>`;
  const doc0 = iframe.contentDocument || iframe.contentWindow?.document;
  if (doc0) {
    doc0.open();
    doc0.write(loadingDoc);
    doc0.close();
  }
  buildHtmlFn()
    .then((finalHtml) => {
      if (!document.body.contains(iframe)) return;
      const full = ensureFullHtmlDocument(finalHtml, title);
      const d = iframe.contentDocument || iframe.contentWindow?.document;
      if (d) {
        d.open();
        d.write(full);
        d.close();
        decorateIframeDocument(iframe, close);
        setTimeout(() => decorateIframeDocument(iframe, close), 50);
      } else {
        iframe.srcdoc = full;
      }
    })
    .catch((err) => {
      if (!document.body.contains(iframe)) return;
      const d = iframe.contentDocument || iframe.contentWindow?.document;
      if (d) {
        d.open();
        d.write(
          `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:24px;color:#b91c1c;"><h3>Error al generar vista previa</h3><p>${escapeHtml(err?.message || err)}</p></body></html>`
        );
        d.close();
      }
    });
}

/* Cola secuencial para impresión silenciosa de tickets POS (evita colisión Cliente + Emisor) */
interface SilentJob {
  html: string;
  title: string;
}
const silentQueue: SilentJob[] = [];
let silentRunning = false;

async function runNextSilentJob(): Promise<void> {
  if (silentRunning || silentQueue.length === 0) return;
  const job = silentQueue.shift()!;
  silentRunning = true;

  // En móviles/tablets la impresión de iframes ocultos tras promesas await suele ser bloqueada por iOS/Android:
  // abrimos la vista previa directa a 1 toque para que el cajero nunca pierda el ticket.
  if (isMobileTouchDevice()) {
    openHtmlInPrintModal(job.html, job.title);
    silentRunning = false;
    // Si viene una segunda copia (Emisor), dejamos 1.8s o no sobreescribimos de golpe
    if (silentQueue.length > 0) {
      const next = silentQueue.shift()!;
      // Combinar ambos tickets en una sola vista con salto de página para imprimir Cliente + Emisor juntos en móvil
      const combined = `${job.html}<div style="page-break-before:always;break-before:page;border-top:2px dashed #000;margin:16px 0;"></div>${next.html}`;
      openHtmlInPrintModal(combined, `${job.title} + ${next.title}`);
    }
    return;
  }

  try {
    const iframe = document.createElement('iframe');
    iframe.style.cssText =
      'position:fixed;right:-9999px;bottom:0;width:340px;height:500px;border:0;opacity:0;pointer-events:none;';
    document.body.appendChild(iframe);

    const win = iframe.contentWindow;
    const doc = iframe.contentDocument || win?.document;
    if (!win || !doc) {
      iframe.remove();
      openHtmlInPrintModal(job.html, job.title);
      silentRunning = false;
      void runNextSilentJob();
      return;
    }

    const boldPrintStyle = `<style>
      @media print {
        #print-toolbar, .no-print { display: none !important; }
        * { -webkit-text-stroke: 0.35px #000 !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        body, p, span, td, th, div, strong, b, h1, h2, h3, h4 { color: #000 !important; font-weight: 800 !important; }
      }
    </style>`;
    const enriched = job.html.includes('</head>')
      ? job.html.replace('</head>', `${boldPrintStyle}</head>`)
      : `${boldPrintStyle}${job.html}`;

    doc.open();
    doc.write(enriched);
    doc.close();

    await waitForDocImages(doc, 700);

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        win.removeEventListener('afterprint', finish);
        resolve();
      };
      win.addEventListener('afterprint', finish, { once: true });
      setTimeout(finish, 1600);
      try {
        win.focus();
        win.print();
      } catch (err) {
        console.warn('[cgs-print] silent print fallback to modal:', err);
        openHtmlInPrintModal(job.html, job.title);
        finish();
      }
    });

    setTimeout(() => {
      if (document.body.contains(iframe)) iframe.remove();
    }, 45000);
  } catch {
    openHtmlInPrintModal(job.html, job.title);
  } finally {
    silentRunning = false;
    if (silentQueue.length > 0) {
      setTimeout(() => void runNextSilentJob(), 350);
    }
  }
}

export const PrinterService = {
  printHTML(html: string, title = 'Ticket', silent = false): void {
    if (silent) {
      silentQueue.push({ html, title });
      void runNextSilentJob();
      return;
    }
    openHtmlInPrintModal(html, title);
  },

  /**
   * Reemplazo universal libre de bloqueadores de popups para `window.open('', '_blank', ...)`
   * usado por Corte de Caja, Cotizaciones Formales y Etiquetas de Código de Barras de Productos.
   */
  openPrintWindow(title = 'Vista Previa de Impresión'): Window | null {
    const { iframe, close } = createModalShell(title);
    const win = iframe.contentWindow as (Window & { close: () => void }) | null;
    if (!win) return null;
    win.close = close;
    const origClose = win.document.close.bind(win.document);
    win.document.close = () => {
      origClose();
      decorateIframeDocument(iframe, close);
      setTimeout(() => decorateIframeDocument(iframe, close), 30);
      setTimeout(() => decorateIframeDocument(iframe, close), 150);
    };
    return win;
  }
};

/* ============================================================================
 * 2. 4x6" THERMAL SHIPPING LABEL ENGINE (ZPL II, TSPL, Code 128-B, WebUSB/Serial/BLE/RawBT)
 * ========================================================================== */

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

/* ISO/IEC 15417 Code 128-B Native Vector Barcode */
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

function toAsciiClean(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeBarcodeValue(raw: string): string {
  const clean = toAsciiClean(raw).replace(/["\\^~]/g, '');
  return clean.slice(0, 28) || '00011001';
}

function buildCode128Svg(rawText: string, heightPx = 56): string {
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
      if (i % 2 === 0) {
        rects.push(`<rect x="${cursor}" y="0" width="${w}" height="${heightPx}" fill="#000000" />`);
      }
      cursor += w;
    }
  }
  const total = cursor + quiet;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${heightPx}" width="100%" height="${heightPx}" preserveAspectRatio="none" shape-rendering="crispEdges" role="img" aria-label="Barcode">${rects.join('')}</svg>`;
}

function wrapLinesAscii(text: string, maxChars: number, maxLines: number): string[] {
  const words = toAsciiClean(text).split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const out: string[] = [];
  let cur = words[0];
  for (let i = 1; i < words.length; i++) {
    if ((cur + ' ' + words[i]).length <= maxChars) {
      cur += ' ' + words[i];
    } else {
      out.push(cur);
      cur = words[i];
    }
  }
  out.push(cur);
  return out.slice(0, maxLines);
}

function fmtMoneyHnl(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `L ${safe.toLocaleString('es-HN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function normalizeShirtOrderToLabel(order: any, settings: any): UnifiedShippingLabelData {
  const folioNum = Number(order?.folio) || 0;
  const folioLabel = `#${String(folioNum).padStart(8, '0')}`;
  const items = Array.isArray(order?.items) ? order.items : [];
  const totalUnits = items.reduce((acc: number, it: any) => acc + Math.max(0, Number(it?.qty) || 0), 0);
  const summaryParts = items.slice(0, 4).map((it: any) => {
    const qty = Number(it?.qty) || 1;
    const sz = it?.size || 'M';
    const col = it?.colorName || '';
    return `${qty}x ${col} (${sz})`.trim();
  });
  if (items.length > 4) summaryParts.push(`+${items.length - 4} mas`);

  const totalLemp = (Number(order?.total) || 0) / 100;
  const balanceLemp = Math.max(0, (Number(order?.balance) || 0) / 100);
  const createdMs = Number(order?.createdAt) || Date.now();
  const dateStr = new Date(createdMs).toLocaleDateString('es-HN', {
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
  const totalUnits = items.reduce(
    (acc: number, it: any) => acc + Math.max(1, Number(it?.quantity ?? it?.qty) || 1),
    0
  );
  const summaryParts = items.slice(0, 4).map((it: any) => {
    const qty = Math.max(1, Number(it?.quantity ?? it?.qty) || 1);
    const nm = String(it?.name || 'Producto').slice(0, 22);
    return `${qty}x ${nm}`;
  });
  if (items.length > 4) summaryParts.push(`+${items.length - 4} mas`);

  const totalLemp = Number(sale?.total) || 0;
  const balanceLemp = Math.max(0, Number(sale?.balance) || 0);
  const ship = shippingForm || sale?.shippingDetails || {};
  const dateStr = sale?.date
    ? new Date(sale.date).toLocaleDateString('es-HN', { day: '2-digit', month: 'short', year: 'numeric' })
    : new Date().toLocaleDateString('es-HN', { day: '2-digit', month: 'short', year: 'numeric' });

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
    carrier: ship?.isLocalDelivery
      ? 'Entrega Local'
      : ship?.shippingCompany || sale?.shippingDetails?.company || 'Envio',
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
  const itemLines = wrapLinesAscii(d.itemsSummary, 42, 2);
  const codBanner =
    d.balanceAmount > 0.009
      ? `^FO24,980^GB764,150,150^FS
^FO44,1004^FR^A0N,30,30^FDCOBRAR AL ENTREGAR (COD):^FS
^FO44,1048^FR^A0N,62,62^FD${toAsciiClean(d.balanceFormatted)}^FS`
      : `^FO24,980^GB764,125,6^FS
^FO48,1022^A0N,48,48^FDPAGADO 100% - NO COBRAR^FS`;

  return `^XA
^CI28
^PW812
^LL1218
^FO0,0^GB812,126,126^FS
^FO28,24^FR^A0N,42,42^FD${toAsciiClean(d.storeName).slice(0, 26)}^FS
^FO28,76^FR^A0N,24,24^FD${toAsciiClean([d.storePhone, d.storeAddressLine].filter(Boolean).join(' - ')).slice(0, 48)}^FS
^FO540,28^FR^A0N,36,36^FD${toAsciiClean(d.folioLabel).slice(0, 14)}^FS
^FO540,74^FR^A0N,24,24^FD${toAsciiClean(d.dateStr)}^FS
^FO24,150^A0N,24,24^FDDESTINATARIO:^FS
^FO24,184^A0N,46,46^FD${toAsciiClean(d.recipientName).slice(0, 28)}^FS
^FO24,242^A0N,32,32^FDTEL: ${toAsciiClean(d.recipientPhone || 'N/D')}^FS
${addrLines.map((ln, idx) => `^FO24,${288 + idx * 34}^A0N,28,28^FD${ln}^FS`).join('\n')}
^FO24,406^GB764,3,3^FS
^FO24,424^A0N,24,24^FDTRANSPORTISTA^FS
^FO410,424^A0N,24,24^FDNUMERO DE GUIA^FS
^FO24,456^A0N,36,36^FD${toAsciiClean(d.carrier).slice(0, 20)}^FS
^FO410,456^A0N,36,36^FD${toAsciiClean(d.trackingNumber || d.folioLabel).slice(0, 20)}^FS
^FO24,510^GB764,3,3^FS
^FO60,536^BY3,2,130^BCN,130,Y,N,N^FD${bc}^FS
^FO24,724^GB764,3,3^FS
^FO24,748^A0N,28,28^FDPAQUETE: ${d.totalUnits} UD(S)  |  ${toAsciiClean(d.workType).slice(0, 24)}^FS
^FO24,786^A0N,25,25^FDTOTAL PEDIDO: ${toAsciiClean(d.totalFormatted)}^FS
${itemLines.map((ln, idx) => `^FO24,${826 + idx * 30}^A0N,24,24^FD${ln}^FS`).join('\n')}
${d.notes ? `^FO24,904^A0N,24,24^FDNOTA: ${toAsciiClean(d.notes).slice(0, 44)}^FS` : ''}
${codBanner}
^PQ${Math.max(1, copies)}
^XZ`;
}

export function buildSingleLabelTspl(
  d: UnifiedShippingLabelData,
  paperSize: LabelPaperSize = '4x6',
  copies = 1
): string {
  const esc = (s: string) => toAsciiClean(s).replace(/"/g, "'");
  const bc = sanitizeBarcodeValue(d.trackingNumber || d.rawFolio);
  const wMm = paperSize === '80mm' ? 80 : 100;
  const hMm = paperSize === '4x4' ? 100 : 150;
  const addrLines = wrapLinesAscii(d.recipientAddress, paperSize === '80mm' ? 30 : 38, 3);
  const lines: string[] = [
    `SIZE ${wMm} mm, ${hMm} mm`,
    'GAP 3 mm, 0 mm',
    'DIRECTION 1',
    'CLS',
    `BAR 0,0,${wMm * 8},96`,
    `TEXT 20,18,"3",0,1,1,"${esc(d.storeName).slice(0, 24)}"`,
    `TEXT 20,56,"2",0,1,1,"${esc(d.folioLabel)}  ${esc(d.dateStr)}"`,
    `REVERSE 0,0,${wMm * 8},96`,
    `TEXT 20,116,"2",0,1,1,"DESTINATARIO:"`,
    `TEXT 20,146,"4",0,1,1,"${esc(d.recipientName).slice(0, 24)}"`,
    `TEXT 20,196,"3",0,1,1,"TEL: ${esc(d.recipientPhone || 'N/D')}"`
  ];
  addrLines.forEach((ln, idx) => {
    lines.push(`TEXT 20,${236 + idx * 30},"2",0,1,1,"${esc(ln)}"`);
  });
  lines.push(`BAR 20,340,${wMm * 8 - 40},3`);
  lines.push(`TEXT 20,356,"2",0,1,1,"TRANSP: ${esc(d.carrier).slice(0, 16)}"`);
  lines.push(`TEXT 20,386,"3",0,1,1,"GUIA: ${esc(d.trackingNumber || d.folioLabel).slice(0, 20)}"`);
  lines.push(`BARCODE 40,432,"128",104,1,0,2,4,"${bc}"`);
  lines.push(`BAR 20,584,${wMm * 8 - 40},3`);
  lines.push(`TEXT 20,602,"2",0,1,1,"ARTICULOS: ${d.totalUnits}  |  ${esc(d.workType).slice(0, 20)}"`);
  lines.push(`TEXT 20,634,"2",0,1,1,"${esc(d.itemsSummary).slice(0, 38)}"`);

  const boxY = paperSize === '4x4' ? 680 : 940;
  if (d.balanceAmount > 0.009) {
    lines.push(`BAR 20,${boxY},${wMm * 8 - 40},110`);
    lines.push(`TEXT 36,${boxY + 18},"2",0,1,1,"COBRAR AL ENTREGAR (COD):"`);
    lines.push(`TEXT 36,${boxY + 52},"4",0,1,1,"${esc(d.balanceFormatted)}"`);
    lines.push(`REVERSE 20,${boxY},${wMm * 8 - 40},110`);
  } else {
    lines.push(`BOX 20,${boxY},${wMm * 8 - 20},${boxY + 90},5`);
    lines.push(`TEXT 40,${boxY + 28},"3",0,1,1,"PAGADO 100% - NO COBRAR"`);
  }
  lines.push(`PRINT ${Math.max(1, copies)},1`);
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
  for (const lb of labels) {
    for (let c = 0; c < Math.max(1, copies); c++) expanded.push(lb);
  }

  const cardsHtml = expanded
    .map((d, idx) => {
      const bcValue = d.trackingNumber || d.rawFolio;
      const svg = buildCode128Svg(bcValue, paperSize === '4x4' ? 44 : 58);
      const isLast = idx === expanded.length - 1;
      const codBlock =
        d.balanceAmount > 0.009
          ? `<div class="cod-box">
               <div class="cod-lbl">COBRAR AL ENTREGAR (COD)</div>
               <div class="cod-val">${escapeHtml(d.balanceFormatted)}</div>
             </div>`
          : `<div class="paid-box">✓ PAGADO 100% · NO COBRAR</div>`;

      return `<section class="thermal-sheet" style="${isLast ? '' : 'page-break-after:always;break-after:page;'}">
        <div class="hdr">
          <div class="hdr-left">
            <div class="store">${escapeHtml(d.storeName)}</div>
            <div class="store-sub">${escapeHtml([d.storePhone, d.storeAddressLine].filter(Boolean).join(' · '))}</div>
          </div>
          <div class="hdr-right">
            <div class="folio">${escapeHtml(d.folioLabel)}</div>
            <div class="date">${escapeHtml(d.dateStr)}</div>
          </div>
        </div>

        <div class="dest-block">
          <div class="sec-tag">DESTINATARIO</div>
          <div class="dest-name">${escapeHtml(d.recipientName)}</div>
          ${d.recipientPhone ? `<div class="dest-phone">📞 Tel: ${escapeHtml(d.recipientPhone)}</div>` : ''}
          <div class="dest-addr">${escapeHtml(d.recipientAddress)}</div>
        </div>

        <div class="ship-grid">
          <div>
            <div class="sec-tag">TRANSPORTISTA</div>
            <div class="ship-val">${escapeHtml(d.carrier)}</div>
          </div>
          <div style="border-left:2px solid #000;padding-left:8px;">
            <div class="sec-tag">NÚMERO DE GUÍA</div>
            <div class="ship-val">${escapeHtml(d.trackingNumber || 'DIRECTO')}</div>
          </div>
        </div>

        <div class="bc-wrap">
          <div class="bc-svg">${svg}</div>
          <div class="bc-txt">${escapeHtml(sanitizeBarcodeValue(bcValue))}</div>
        </div>

        <div class="pkg-box">
          <div class="pkg-top">
            <span><strong>PAQUETE:</strong> ${d.totalUnits} ud(s)</span>
            <span><strong>TIPO:</strong> ${escapeHtml(d.workType)}</span>
          </div>
          <div class="pkg-items">${escapeHtml(d.itemsSummary)}</div>
          ${d.notes ? `<div class="pkg-note">Nota: ${escapeHtml(d.notes)}</div>` : ''}
        </div>

        ${codBlock}
      </section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Guía Térmica ${escapeHtml(paperSize.toUpperCase())}</title>
  <style>
    ${pageCss}
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    html, body {
      margin: 0;
      padding: 0;
      font-family: "Arial Black", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #000000;
      background: #ffffff;
    }
    @media screen {
      body { background: #cbd5e1; padding: 16px 0; display: flex; flex-direction: column; align-items: center; gap: 16px; }
      .thermal-sheet { box-shadow: 0 10px 30px rgba(0,0,0,0.22); }
    }
    .thermal-sheet {
      width: ${cardW};
      min-height: ${cardH};
      background: #ffffff;
      border: 2.5px solid #000000;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
    }
    .hdr {
      background: #000000;
      color: #ffffff;
      padding: 8px 10px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 8px;
    }
    .store { font-size: 14px; font-weight: 900; line-height: 1.15; text-transform: uppercase; }
    .store-sub { font-size: 9.5px; font-weight: 700; opacity: 0.92; margin-top: 2px; }
    .hdr-right { text-align: right; flex-shrink: 0; }
    .folio { font-family: monospace; font-size: 15px; font-weight: 900; }
    .date { font-size: 9.5px; font-weight: 700; margin-top: 2px; }
    .sec-tag { font-size: 9px; font-weight: 900; letter-spacing: 0.06em; text-transform: uppercase; color: #000; }
    .dest-block { padding: 8px 10px; border-bottom: 2px solid #000; }
    .dest-name { font-size: 18px; font-weight: 900; line-height: 1.12; margin-top: 2px; word-break: break-word; }
    .dest-phone { font-size: 13px; font-weight: 900; margin-top: 4px; }
    .dest-addr { font-size: 11.5px; font-weight: 700; line-height: 1.25; margin-top: 4px; white-space: pre-line; }
    .ship-grid {
      display: grid;
      grid-template-columns: 46% 54%;
      padding: 6px 10px;
      border-bottom: 2px solid #000;
    }
    .ship-val { font-size: 13px; font-weight: 900; margin-top: 2px; word-break: break-all; }
    .bc-wrap { padding: 8px 12px 6px; border-bottom: 2px solid #000; text-align: center; }
    .bc-svg { width: 100%; max-width: 92%; margin: 0 auto; }
    .bc-txt { font-family: monospace; font-size: 11.5px; font-weight: 900; letter-spacing: 0.14em; margin-top: 2px; }
    .pkg-box { padding: 6px 10px; font-size: 10.5px; font-weight: 700; }
    .pkg-top { display: flex; justify-content: space-between; gap: 6px; font-size: 11px; }
    .pkg-items { margin-top: 3px; line-height: 1.25; }
    .pkg-note { margin-top: 3px; border-top: 1px dashed #000; padding-top: 3px; font-weight: 900; }
    .cod-box {
      margin: 6px 10px 9px;
      background: #000000;
      color: #ffffff;
      padding: 8px 12px;
      border-radius: 6px;
      text-align: center;
    }
    .cod-lbl { font-size: 10px; font-weight: 900; letter-spacing: 0.06em; }
    .cod-val { font-size: 22px; font-weight: 900; line-height: 1.15; margin-top: 2px; }
    .paid-box {
      margin: 6px 10px 9px;
      border: 3px solid #000000;
      padding: 8px 10px;
      border-radius: 6px;
      text-align: center;
      font-size: 15px;
      font-weight: 900;
    }
  </style>
</head>
<body>
  ${cardsHtml}
</body>
</html>`;
}

/* Hardware Connectors (WebUSB, WebSerial, Web Bluetooth BLE, RawBT, Local HTTP) */
let cachedUsbDevice: any = null;
let cachedSerialPort: any = null;
let cachedBleChar: any = null;

export function detectHardwarePrintSupport() {
  const nav = typeof navigator !== 'undefined' ? (navigator as any) : {};
  const ua = nav.userAgent || '';
  return {
    webusb: Boolean(nav.usb && typeof nav.usb.requestDevice === 'function'),
    webserial: Boolean(nav.serial && typeof nav.serial.requestPort === 'function'),
    bluetooth: Boolean(nav.bluetooth && typeof nav.bluetooth.requestDevice === 'function'),
    isAndroid: /Android/i.test(ua)
  };
}

export async function pairHardwarePrinter(mode: PrinterConnectionMode): Promise<string> {
  const nav = navigator as any;
  if (mode === 'webusb') {
    if (!nav.usb) throw new Error('WebUSB requiere Google Chrome o Microsoft Edge en PC/Mac/Android');
    const device = await nav.usb.requestDevice({ filters: [] });
    await device.open();
    if (!device.configuration) await device.selectConfiguration(1);
    cachedUsbDevice = device;
    const name = [device.manufacturerName, device.productName].filter(Boolean).join(' ') || 'Impresora USB';
    const cur = getLabelPrinterConfig();
    saveLabelPrinterConfig({
      ...cur,
      connection: 'webusb',
      deviceName: name,
      usbVendorId: device.vendorId,
      usbProductId: device.productId
    });
    return name;
  }
  if (mode === 'webserial') {
    if (!nav.serial) throw new Error('WebSerial requiere Google Chrome o Microsoft Edge en PC/Mac');
    const port = await nav.serial.requestPort();
    cachedSerialPort = port;
    const cur = getLabelPrinterConfig();
    saveLabelPrinterConfig({ ...cur, connection: 'webserial', deviceName: 'Puerto Serie Térmico (COM/USB)' });
    return 'Puerto Serie Térmico (COM/USB)';
  }
  if (mode === 'bluetooth') {
    if (!nav.bluetooth) throw new Error('Web Bluetooth requiere Chrome/Edge');
    const device = await nav.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: [
        '000018f0-0000-1000-8000-00805f9b34fb',
        'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
        '49535343-fe7d-4ae5-8fa9-9fafd205e455'
      ]
    });
    const server = await device.gatt.connect();
    const services = await server.getPrimaryServices();
    for (const svc of services) {
      const chars = await svc.getCharacteristics();
      const writable = chars.find((c: any) => c.properties.write || c.properties.writeWithoutResponse);
      if (writable) {
        cachedBleChar = writable;
        break;
      }
    }
    if (!cachedBleChar) throw new Error('No se encontró canal de escritura GATT en la impresora Bluetooth');
    const name = device.name || 'Impresora Bluetooth BLE';
    const cur = getLabelPrinterConfig();
    saveLabelPrinterConfig({ ...cur, connection: 'bluetooth', deviceName: name });
    return name;
  }
  return 'Driver del Sistema';
}

async function sendRawBytesToUsb(bytes: Uint8Array, cfg: LabelPrinterConfig): Promise<void> {
  const nav = navigator as any;
  if (!nav.usb) throw new Error('WebUSB no soportado en este navegador');
  let dev = cachedUsbDevice;
  if (!dev) {
    const granted: any[] = await nav.usb.getDevices();
    dev =
      granted.find((d) => cfg.usbVendorId && d.vendorId === cfg.usbVendorId) ||
      granted[0] ||
      (await nav.usb.requestDevice({ filters: [] }));
    cachedUsbDevice = dev;
  }
  if (!dev.opened) await dev.open();
  if (!dev.configuration) await dev.selectConfiguration(1);
  let ifaceNum = 0;
  let outEndpoint = 1;
  for (const iface of dev.configuration.interfaces) {
    for (const alt of iface.alternates) {
      const ep = alt.endpoints?.find((e: any) => e.direction === 'out');
      if (ep) {
        ifaceNum = iface.interfaceNumber;
        outEndpoint = ep.endpointNumber;
        break;
      }
    }
  }
  await dev.claimInterface(ifaceNum);
  await dev.transferOut(outEndpoint, bytes);
}

async function sendRawBytesToSerial(bytes: Uint8Array): Promise<void> {
  const nav = navigator as any;
  if (!nav.serial) throw new Error('WebSerial no soportado en este navegador');
  let port = cachedSerialPort;
  if (!port) {
    const ports: any[] = await nav.serial.getPorts();
    port = ports[0] || (await nav.serial.requestPort());
    cachedSerialPort = port;
  }
  if (!port.writable) {
    await port.open({ baudRate: 9600 });
  }
  const writer = port.writable.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}

async function sendRawBytesToBle(bytes: Uint8Array): Promise<void> {
  if (!cachedBleChar) {
    await pairHardwarePrinter('bluetooth');
  }
  const chunk = 180;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.slice(i, i + chunk);
    if (cachedBleChar.properties.writeWithoutResponse) {
      await cachedBleChar.writeValueWithoutResponse(slice);
    } else {
      await cachedBleChar.writeValue(slice);
    }
  }
}

function sendViaRawBtAndroid(rawPayload: string): void {
  const b64 = btoa(unescape(encodeURIComponent(rawPayload)));
  window.location.href = `rawbt:base64,${b64}`;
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

  const openSystemModalFallback = () => {
    const html = buildThermalLabelsDocumentHtml(labels, cfg.paperSize, cfg.copies);
    const baseName = labels.length === 1 ? `guia-${labels[0].rawFolio}` : `guias-lote-${labels.length}`;
    const extras: ExtraModalAction[] = [
      {
        id: 'dl-zpl',
        label: '⬇ .ZPL (Zebra)',
        onClick: () => {
          downloadTextBlob(`${baseName}.zpl`, buildAllZpl());
          toastFn?.('Archivo ZPL II descargado para Zebra', 'ok');
        }
      },
      {
        id: 'dl-tspl',
        label: '⬇ .PRN (Xprinter/TSPL)',
        onClick: () => {
          downloadTextBlob(`${baseName}.prn`, buildAllTspl());
          toastFn?.('Archivo TSPL descargado para Xprinter / Munbyn / Rollo', 'ok');
        }
      }
    ];
    if (detectHardwarePrintSupport().isAndroid) {
      extras.push({
        id: 'rawbt',
        label: '📲 RawBT Bluetooth',
        bg: '#065f46',
        color: '#ecfdf5',
        onClick: () => sendViaRawBtAndroid(rawPayload)
      });
    }
    const title =
      labels.length === 1
        ? `Guía Térmica ${cfg.paperSize.toUpperCase()} · ${labels[0].folioLabel}`
        : `Lote ${labels.length} Guías Térmicas ${cfg.paperSize.toUpperCase()}`;
    openHtmlInPrintModal(html, title, extras);
  };

  if (cfg.connection === 'system') {
    openSystemModalFallback();
    return;
  }

  try {
    if (cfg.connection === 'webusb') {
      await sendRawBytesToUsb(bytes, cfg);
      toastFn?.(`🖨️ ${labels.length} guía(s) enviada(s) directo por USB (${cfg.language.toUpperCase()})`, 'ok');
      return;
    }
    if (cfg.connection === 'webserial') {
      await sendRawBytesToSerial(bytes);
      toastFn?.(`🖨️ ${labels.length} guía(s) enviada(s) por puerto serie`, 'ok');
      return;
    }
    if (cfg.connection === 'bluetooth') {
      await sendRawBytesToBle(bytes);
      toastFn?.(`🖨️ ${labels.length} guía(s) enviada(s) por Bluetooth BLE`, 'ok');
      return;
    }
    if (cfg.connection === 'rawbt') {
      sendViaRawBtAndroid(rawPayload);
      toastFn?.('📲 Enviando guía a impresora Bluetooth vía RawBT', 'ok');
      return;
    }
    if (cfg.connection === 'network') {
      const res = await fetch(cfg.networkUrl || 'http://localhost:9100', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: rawPayload
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toastFn?.(`🖨️ Guía enviada al servidor de impresión (${cfg.networkUrl})`, 'ok');
      return;
    }
  } catch (err: any) {
    toastFn?.(
      `Conexión directa no disponible (${err?.message || 'error'}). Abriendo vista térmica 4×6" universal…`,
      'info'
    );
    openSystemModalFallback();
  }
}

export async function printShirtShippingLabels(
  orders: any[],
  settings: any,
  toastFn?: (msg: string, kind?: any) => void
): Promise<void> {
  const valid = (orders || []).filter((o) => o && !o.deleted && o.status !== 'cancelado');
  if (valid.length === 0) {
    toastFn?.('No hay pedidos activos para imprimir guía 4×6"', 'info');
    return;
  }
  const normalized = valid.map((o) => normalizeShirtOrderToLabel(o, settings));
  await dispatchUnifiedLabels(normalized, toastFn);
}

export async function maybeAutoPrintBoxfulShirtLabel(
  order: any,
  settings: any,
  toastFn?: (msg: string, kind?: any) => void
): Promise<void> {
  const cfg = getLabelPrinterConfig();
  if (!cfg.autoPrintOnBoxful) return;
  await printShirtShippingLabels([order], settings, toastFn);
}

export async function printPosShippingLabel(
  sale: any,
  shippingForm: any,
  posSettings: any,
  toastFn?: (msg: string, kind?: any) => void
): Promise<void> {
  if (!sale) return;
  const normalized = normalizePosOrderToLabel(sale, shippingForm, posSettings);
  await dispatchUnifiedLabels([normalized], toastFn);
}

/* ============================================================================
 * 3. MCP 2.1 CLIENT CONFIGURATION HELPERS + UNIFIED SETTINGS REACT PANELS
 * ========================================================================== */

interface McpClientSettings {
  token: string;
  serverUrl: string;
  createdAt: number;
}

const LS_MCP_CFG = 'cgs_mcp_config_v1';

function generateBrowserMcpToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `cgs_mcp_${hex}`;
}

function getMcpClientSettings(): McpClientSettings {
  try {
    const raw = localStorage.getItem(LS_MCP_CFG);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<McpClientSettings>;
      if (parsed && typeof parsed.token === 'string' && parsed.token.trim().length >= 12) {
        return {
          token: parsed.token.trim(),
          serverUrl: (parsed.serverUrl || 'http://127.0.0.1:8788').trim().replace(/\/+$/, ''),
          createdAt: Number(parsed.createdAt) || Date.now()
        };
      }
    }
  } catch {
    /* ignore */
  }
  const fresh: McpClientSettings = {
    token: generateBrowserMcpToken(),
    serverUrl: 'http://127.0.0.1:8788',
    createdAt: Date.now()
  };
  saveMcpClientSettings(fresh);
  return fresh;
}

function saveMcpClientSettings(cfg: McpClientSettings): void {
  try {
    localStorage.setItem(LS_MCP_CFG, JSON.stringify(cfg));
  } catch {
    /* ignore */
  }
}

export function ThermalPrinterAndMcpPanels({
  toast,
  storeSettings
}: {
  toast: (msg: string, kind?: any) => void;
  storeSettings: any;
}) {
  const [printerCfg, setPrinterCfg] = useState<LabelPrinterConfig>(() => getLabelPrinterConfig());
  const [pairing, setPairing] = useState(false);
  const [mcpCfg, setMcpCfg] = useState<McpClientSettings>(() => getMcpClientSettings());
  const [showToken, setShowToken] = useState(false);

  const hwSupport = detectHardwarePrintSupport();

  const updatePrinter = (patch: Partial<LabelPrinterConfig>) => {
    setPrinterCfg((prev) => {
      const next = { ...prev, ...patch };
      saveLabelPrinterConfig(next);
      return next;
    });
  };

  const updateMcp = (patch: Partial<McpClientSettings>) => {
    setMcpCfg((prev) => {
      const next = { ...prev, ...patch };
      saveMcpClientSettings(next);
      return next;
    });
  };

  const handleTestLabel = () => {
    const sample: UnifiedShippingLabelData = {
      folioLabel: '#00011099',
      rawFolio: '00011099',
      dateStr: new Date().toLocaleDateString('es-HN', { day: '2-digit', month: 'short', year: 'numeric' }),
      storeName: storeSettings?.storeName || 'Creativos Gift Shop',
      storePhone: storeSettings?.storePhone || '+504 9999-9999',
      storeAddressLine: [storeSettings?.storeAddress, storeSettings?.storeCity].filter(Boolean).join(', ') || 'Honduras',
      recipientName: 'Juan Pérez (Etiqueta de Prueba)',
      recipientPhone: '+504 9876-5432',
      recipientAddress: 'Col. Palmira, Ave. República de Chile, Casa #14, Tegucigalpa',
      carrier: 'Boxful / Cargo Expreso',
      trackingNumber: 'BX-HN-202699',
      totalUnits: 3,
      workType: 'DTF Completo + Regalos POS',
      itemsSummary: '2x Negra (L) · 1x Blanca (M)',
      notes: 'Etiqueta de calibración 4x6 pulgadas',
      totalFormatted: 'L 1,050.00',
      balanceAmount: 450,
      balanceFormatted: 'L 450.00'
    };
    void dispatchUnifiedLabels([sample], toast);
  };

  const handlePair = async () => {
    setPairing(true);
    try {
      const name = await pairHardwarePrinter(printerCfg.connection);
      setPrinterCfg(getLabelPrinterConfig());
      toast(`🖨️ Impresora vinculada: ${name}`, 'ok');
    } catch (err: any) {
      toast(err?.message || 'No se pudo vincular la impresora', 'error');
    } finally {
      setPairing(false);
    }
  };

  const mcpJsonSnippet = JSON.stringify(
    {
      mcpServers: {
        'creativos-unified-pos': {
          url: `${mcpCfg.serverUrl.replace(/\/+$/, '')}/mcp`,
          headers: {
            Authorization: `Bearer ${mcpCfg.token}`
          }
        }
      }
    },
    null,
    2
  );

  const mcpCmdSnippet = `CREATIVOS_MCP_TOKEN="${mcpCfg.token}" node mcp/server.mjs --http --port 8788`;

  return (
    <>
      {/* PANEL IMPRESORA TÉRMICA DE GUÍAS 4x6" */}
      <section className="space-y-3 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold tracking-tight text-slate-900">
              🖨️ Impresora Térmica de Guías de Envío (4×6&quot; / ZPL / TSPL)
            </h2>
            <p className="text-xs text-slate-500">
              Compatible con Zebra, Xprinter, Munbyn, Rollo, TSC, 4BARCODE y Bluetooth Android (RawBT) para Pedidos de Camisas y Regalos POS
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            {printerCfg.deviceName || (printerCfg.connection === 'system' ? 'Driver 4×6" Activo' : printerCfg.connection.toUpperCase())}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Modo de Conexión</label>
            <select
              className="input text-xs"
              value={printerCfg.connection}
              onChange={(e) => updatePrinter({ connection: e.target.value as PrinterConnectionMode })}
            >
              <option value="system">Driver del Sistema / Navegador (USB / Wi-Fi / AirPrint)</option>
              <option value="webusb">USB Directo Silencioso (WebUSB Chrome/Edge)</option>
              <option value="webserial">Puerto Serie / Bluetooth COM (WebSerial)</option>
              <option value="rawbt">Bluetooth Android (App RawBT 1-toque)</option>
              <option value="bluetooth">Bluetooth Portátil BLE (GATT)</option>
              <option value="network">Puente HTTP en Red Local (localhost:9100)</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Tamaño de Etiqueta</label>
            <select
              className="input text-xs"
              value={printerCfg.paperSize}
              onChange={(e) => updatePrinter({ paperSize: e.target.value as LabelPaperSize })}
            >
              <option value="4x6">4×6&quot; Estándar Envío (100 × 150 mm)</option>
              <option value="4x4">4×4&quot; Cuadrada (100 × 100 mm)</option>
              <option value="80mm">80 mm Rollo Térmico</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Lenguaje Térmico (RAW)</label>
            <select
              className="input text-xs"
              value={printerCfg.language}
              onChange={(e) => updatePrinter({ language: e.target.value as PrinterLanguage })}
            >
              <option value="tspl">TSPL (Xprinter / Munbyn / Rollo / TSC)</option>
              <option value="zpl">ZPL II (Zebra ZD220 / ZD420 / GK420d)</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Copias por Guía</label>
            <input
              type="number"
              min={1}
              max={5}
              className="input text-xs"
              value={printerCfg.copies}
              onChange={(e) =>
                updatePrinter({ copies: Math.max(1, Math.min(5, Math.trunc(Number(e.target.value) || 1))) })
              }
            />
          </div>
        </div>

        {printerCfg.connection === 'network' && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">URL Puente de Impresión Local</label>
            <input
              className="input font-mono text-xs"
              value={printerCfg.networkUrl}
              onChange={(e) => updatePrinter({ networkUrl: e.target.value })}
              placeholder="http://localhost:9100"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-slate-50 p-3">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-slate-900"
              checked={printerCfg.autoPrintOnBoxful}
              onChange={(e) => updatePrinter({ autoPrintOnBoxful: e.target.checked })}
            />
            Imprimir guía 4×6&quot; automáticamente al generar envío con Boxful
          </label>

          <div className="flex flex-wrap items-center gap-2">
            {(printerCfg.connection === 'webusb' ||
              printerCfg.connection === 'webserial' ||
              printerCfg.connection === 'bluetooth') && (
              <button
                type="button"
                disabled={pairing}
                onClick={() => void handlePair()}
                className="rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
              >
                🔗 {pairing ? 'Vinculando…' : 'Vincular Impresora'}
              </button>
            )}
            <button
              type="button"
              onClick={handleTestLabel}
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              🖨️ Imprimir Guía 4×6&quot; de Prueba
            </button>
          </div>
        </div>

        <p className="text-[11px] text-slate-500">
          💡 En cualquier pedido de <strong>Camisas 3D</strong> o de <strong>Regalos / Otros Productos (POS)</strong> verás el botón{' '}
          <strong>🏷️ Guía 4×6&quot;</strong> con código de barras Code 128-B, monto COD y descarga directa <code>.ZPL</code> / <code>.PRN</code>.
          {!hwSupport.webusb && ' (Para conexión USB directa silenciosa usa Chrome o Edge; el modo Driver del Sistema funciona en todos los navegadores).'}
        </p>
      </section>

      {/* PANEL MCP 2.1 PARA AGENTES IA */}
      <section className="space-y-3 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold tracking-tight text-slate-900">
              🤖 Conexión MCP 2.1 para Agentes IA (Token Bearer Unificado)
            </h2>
            <p className="text-xs text-slate-500">
              Conecta Claude, Cursor, n8n o agentes externos al inventario unificado (Camisas 3D + Otros Productos POS + Guías 4×6&quot;)
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200">
            MCP 2.1 · Auth Bearer
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-600">Tu Token Secreto MCP (Bearer)</label>
            <div className="flex gap-2">
              <input
                type={showToken ? 'text' : 'password'}
                readOnly
                className="input flex-1 font-mono text-xs"
                value={mcpCfg.token}
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                {showToken ? '🙈 Ocultar' : '👁️ Mostrar'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await copyClipboardSafe(mcpCfg.token);
                  toast('🔑 Token MCP copiado al portapapeles', 'ok');
                }}
                className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                📋 Copiar Token
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">URL Servidor MCP HTTP</label>
            <input
              className="input font-mono text-xs"
              value={mcpCfg.serverUrl}
              onChange={(e) => updateMcp({ serverUrl: e.target.value })}
              placeholder="http://127.0.0.1:8788"
            />
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-slate-50 p-3 text-xs text-slate-600">
          <strong>Endpoint Streamable HTTP:</strong>{' '}
          <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-800">
            {mcpCfg.serverUrl.replace(/\/+$/, '')}/mcp
          </code>{' '}
          · <strong>SSE (n8n / Make):</strong>{' '}
          <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-800">
            {mcpCfg.serverUrl.replace(/\/+$/, '')}/sse
          </code>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              await copyClipboardSafe(mcpJsonSnippet);
              toast('📋 Configuración JSON MCP copiada para tu agente', 'ok');
            }}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            📋 Copiar JSON para Agente (URL + Token)
          </button>
          <button
            type="button"
            onClick={async () => {
              await copyClipboardSafe(mcpCmdSnippet);
              toast('💻 Comando de inicio del servidor MCP copiado', 'ok');
            }}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            💻 Copiar Comando Servidor HTTP
          </button>
          <button
            type="button"
            onClick={() => {
              const fresh: McpClientSettings = {
                token: generateBrowserMcpToken(),
                serverUrl: mcpCfg.serverUrl,
                createdAt: Date.now()
              };
              saveMcpClientSettings(fresh);
              setMcpCfg(fresh);
              setShowToken(true);
              toast('🔄 Nuevo Token MCP generado', 'ok');
            }}
            className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100"
          >
            🔄 Regenerar Token
          </button>
        </div>
      </section>
    </>
  );
}
