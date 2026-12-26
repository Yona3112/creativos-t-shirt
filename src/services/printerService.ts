/**
 * Motor Universal de Impresión en Pantalla (Desktop, Móvil y PWA instalada).
 * Elimina bloqueos de popups (`window.open`) y fallos de `iframe.onload` tras `document.close()`.
 */

import { escapeHtml } from '../lib/html';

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

/** Scripts externos permitidos en documentos de impresión (solo JsBarcode para etiquetas). */
const ALLOWED_SCRIPT_SRCS = new Set<string>([
  'https://cdn.jsdelivr.net/npm/jsbarcode@3/dist/JsBarcode.all.min.js',
  'https://cdn.jsdelivr.net/npm/jsbarcode@3.11.5/dist/JsBarcode.all.min.js',
]);

const DANGEROUS_URL = /^(javascript:|vbscript:|data:text\/html|data:image\/svg\+xml)/i;
const URL_ATTRS = ['href', 'src', 'xlink:href', 'action', 'formaction', 'srcset', 'poster', 'background'];

function normalizeUrlForCheck(v: string): string {
  // Elimina espacios/controles que los navegadores ignoran (p. ej. "java\tscript:")
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u0020\u007f-\u009f]+/g, '').toLowerCase();
}

/**
 * Sanitizador defensivo para HTML de impresión. Aunque las plantillas escapan
 * los datos, esto evita que un dato malicioso almacenado ejecute código en el
 * iframe (mismo origen) de la vista previa.
 */
export function sanitizePrintHtml(html: string): string {
  if (typeof DOMParser === 'undefined') return html;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  } catch {
    return '';
  }

  // Elementos peligrosos
  doc
    .querySelectorAll('iframe, frame, frameset, object, embed, applet, base, form, portal')
    .forEach((el) => el.remove());
  doc.querySelectorAll('meta[http-equiv]').forEach((el) => {
    const he = (el.getAttribute('http-equiv') || '').toLowerCase();
    if (he === 'refresh' || he === 'content-security-policy' || he === 'set-cookie') el.remove();
  });
  doc.querySelectorAll('link').forEach((el) => {
    const rel = (el.getAttribute('rel') || '').trim().toLowerCase();
    if (rel !== 'stylesheet') el.remove();
  });

  // Scripts: solo JsBarcode desde jsDelivr + scripts inline que lo invocan
  const scripts = Array.from(doc.querySelectorAll('script'));
  const hasBarcodeLib = scripts.some((s) => ALLOWED_SCRIPT_SRCS.has((s.getAttribute('src') || '').trim()));
  let allowedScripts = 0;
  for (const s of scripts) {
    const src = s.getAttribute('src');
    const type = (s.getAttribute('type') || '').trim().toLowerCase();
    const okType = !type || type === 'text/javascript' || type === 'application/javascript';
    let keep = false;
    if (src !== null) {
      keep = okType && ALLOWED_SCRIPT_SRCS.has(src.trim());
    } else {
      keep = okType && hasBarcodeLib && (s.textContent || '').includes('JsBarcode(');
    }
    if (keep) {
      allowedScripts++;
    } else {
      s.remove();
    }
  }

  // Atributos peligrosos en todos los elementos (incluye SVG)
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (URL_ATTRS.includes(name) || name.endsWith(':href')) {
        if (DANGEROUS_URL.test(normalizeUrlForCheck(attr.value))) {
          el.removeAttribute(attr.name);
        }
      }
      if (name === 'style' && /expression\s*\(|javascript:/i.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
  });

  // CSP estricta dentro del documento de impresión
  const head = doc.head || doc.documentElement.insertBefore(doc.createElement('head'), doc.body);
  const csp = doc.createElement('meta');
  csp.setAttribute('http-equiv', 'Content-Security-Policy');
  csp.setAttribute(
    'content',
    [
      "default-src 'none'",
      'img-src data: blob: https:',
      "style-src 'unsafe-inline' https:",
      'font-src data: https:',
      allowedScripts > 0 ? "script-src 'unsafe-inline' https://cdn.jsdelivr.net" : "script-src 'none'",
    ].join('; ')
  );
  head.insertBefore(csp, head.firstChild);
  if (!head.querySelector('meta[charset]')) {
    const cs = doc.createElement('meta');
    cs.setAttribute('charset', 'utf-8');
    head.insertBefore(cs, head.firstChild);
  }

  return `<!DOCTYPE html>${doc.documentElement.outerHTML}`;
}

function openSanitizedBlob(rawHtml: string): Window | null {
  const safe = sanitizePrintHtml(rawHtml);
  const blob = new Blob([safe], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const w = window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return w;
}

export function downloadTextBlob(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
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
  await Promise.race([Promise.all(tasks), new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))]);
}

function decorateIframeDocument(iframe: HTMLIFrameElement, onClose: () => void): void {
  try {
    const win = iframe.contentWindow as (Window & { close: () => void }) | null;
    const doc = iframe.contentDocument || win?.document;
    if (win) win.close = onClose;
    if (!doc || !doc.head) return;
    if (!doc.getElementById('cgs-inner-cleanup-style')) {
      const st = doc.createElement('style');
      st.id = 'cgs-inner-cleanup-style';
      st.textContent = `
        #print-toolbar, .no-print { display: none !important; }
        @media screen {
          html { background: #e2e8f0; }
          body { padding-top: 16px !important; margin-left: auto !important; margin-right: auto !important; background: #ffffff; box-shadow: 0 6px 24px rgba(15,23,42,0.10); }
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
    /* ignore */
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

function createModalShell(title: string, extraActions: ExtraModalAction[] = []) {
  closeUniversalPrintModal();

  const overlay = document.createElement('div');
  overlay.id = MODAL_ID;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:2147483600;background:rgba(15,23,42,0.82);backdrop-filter:blur(4px);display:flex;flex-direction:column;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;';

  const topbar = document.createElement('div');
  topbar.style.cssText =
    'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:10px 16px;background:#0f172a;color:#ffffff;border-bottom:1px solid rgba(255,255,255,0.12);';

  const titleBox = document.createElement('div');
  titleBox.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:13.5px;font-weight:800;min-width:0;';
  titleBox.innerHTML = `<span style="background:#2563eb;color:#fff;padding:3px 8px;border-radius:7px;font-size:11px;font-weight:900;">VISTA PREVIA</span><span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(title)}</span>`;

  const btnGroup = document.createElement('div');
  btnGroup.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;';

  const iframeWrap = document.createElement('div');
  iframeWrap.style.cssText = 'flex:1;display:flex;justify-content:center;align-items:stretch;padding:12px;overflow:hidden;';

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
    } catch {
      /* fallback below */
    }
    try {
      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      const rawHtml = doc?.documentElement?.outerHTML || '';
      if (rawHtml) {
        openSanitizedBlob(rawHtml);
      }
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
    'background:#2563eb;color:#ffffff;border:none;padding:9px 18px;border-radius:10px;font-weight:800;font-size:13px;cursor:pointer;';
  printBtn.addEventListener('click', (ev) => {
    ev.preventDefault();
    void triggerPrint();
  });

  const tabBtn = document.createElement('button');
  tabBtn.type = 'button';
  tabBtn.innerHTML = '🗔 Pestaña';
  tabBtn.style.cssText =
    'background:rgba(255,255,255,0.10);color:#f8fafc;border:1px solid rgba(255,255,255,0.18);padding:8px 12px;border-radius:10px;font-weight:700;font-size:12px;cursor:pointer;';
  tabBtn.addEventListener('click', (ev) => {
    ev.preventDefault();
    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    const rawHtml = doc?.documentElement?.outerHTML || '';
    if (!rawHtml) return;
    const safeHtml = sanitizePrintHtml(rawHtml);
    const w = openSanitizedBlob(safeHtml);
    if (!w) downloadTextBlob(`${title.replace(/[^a-z0-9_-]+/gi, '_')}.html`, safeHtml, 'text/html;charset=utf-8');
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

function ensureFullHtmlDocument(html: string, title: string): string {
  const cleaned = String(html ?? '').replace(
    /function\s+triggerPrint\s*\(\)\s*\{\s*setTimeout\(function\(\)\s*\{\s*window\.print\(\);\s*\},\s*\d+\);\s*\}/g,
    'function triggerPrint() {}'
  );
  const full = /<html[\s>]/i.test(cleaned)
    ? cleaned
    : `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8" /><title>${escapeHtml(title)}</title></head><body>${cleaned}</body></html>`;
  return sanitizePrintHtml(full);
}

function applySandboxIfNoScripts(iframe: HTMLIFrameElement, sanitizedHtml: string): void {
  if (!sanitizedHtml.includes("script-src 'unsafe-inline'")) {
    iframe.setAttribute('sandbox', 'allow-modals allow-same-origin');
  } else {
    iframe.removeAttribute('sandbox');
  }
}

export function openHtmlInPrintModal(html: string, title = 'Documento', extraActions: ExtraModalAction[] = []): void {
  const { iframe, close } = createModalShell(title, extraActions);
  const fullHtml = ensureFullHtmlDocument(html, title);
  applySandboxIfNoScripts(iframe, fullHtml);
  iframe.srcdoc = fullHtml;
  setTimeout(() => decorateIframeDocument(iframe, close), 60);
}

export function openAsyncHtmlInPrintModal(title: string, buildHtmlFn: () => Promise<string>): void {
  const { iframe, close } = createModalShell(title);
  const loadingDoc = sanitizePrintHtml(
    `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:85vh;color:#334155;background:#f8fafc;margin:0;}.box{background:#fff;padding:24px 32px;border-radius:16px;border:1px solid #e2e8f0;text-align:center;}</style></head><body><div class="box"><div style="font-size:15px;font-weight:800;color:#0f172a;">⏳ Preparando documento e imágenes…</div></div></body></html>`
  );
  applySandboxIfNoScripts(iframe, loadingDoc);
  iframe.srcdoc = loadingDoc;
  buildHtmlFn()
    .then((finalHtml) => {
      if (!document.body.contains(iframe)) return;
      const full = ensureFullHtmlDocument(finalHtml, title);
      applySandboxIfNoScripts(iframe, full);
      iframe.srcdoc = full;
      setTimeout(() => decorateIframeDocument(iframe, close), 80);
    })
    .catch((err) => {
      if (!document.body.contains(iframe)) return;
      const errDoc = sanitizePrintHtml(
        `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:24px;color:#b91c1c;"><h3>Error al generar vista previa</h3><p>${escapeHtml(err?.message || err)}</p></body></html>`
      );
      applySandboxIfNoScripts(iframe, errDoc);
      iframe.srcdoc = errDoc;
    });
}

const silentQueue: Array<{ html: string; title: string }> = [];
let silentRunning = false;

async function runNextSilentJob(): Promise<void> {
  if (silentRunning || silentQueue.length === 0) return;
  const job = silentQueue.shift()!;
  silentRunning = true;

  if (isMobileTouchDevice()) {
    if (silentQueue.length > 0) {
      const next = silentQueue.shift()!;
      const combined = `${job.html}<div style="page-break-before:always;break-before:page;border-top:2px dashed #000;margin:16px 0;"></div>${next.html}`;
      openHtmlInPrintModal(combined, `${job.title} + ${next.title}`);
    } else {
      openHtmlInPrintModal(job.html, job.title);
    }
    silentRunning = false;
    return;
  }

  try {
    const safeHtml = ensureFullHtmlDocument(job.html, job.title);
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;right:-9999px;bottom:0;width:340px;height:500px;border:0;opacity:0;pointer-events:none;';
    applySandboxIfNoScripts(iframe, safeHtml);
    document.body.appendChild(iframe);
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      iframe.addEventListener('load', done, { once: true });
      setTimeout(done, 500);
      iframe.srcdoc = safeHtml;
    });
    const win = iframe.contentWindow;
    const doc = iframe.contentDocument || win?.document;
    if (!win || !doc) {
      iframe.remove();
      openHtmlInPrintModal(job.html, job.title);
      return;
    }
    await waitForDocImages(doc, 700);
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        win.removeEventListener('afterprint', finish);
        resolve();
      };
      win.addEventListener('afterprint', finish, { once: true });
      setTimeout(finish, 1600);
      try {
        win.focus();
        win.print();
      } catch {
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
    if (silentQueue.length > 0) setTimeout(() => void runNextSilentJob(), 350);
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

  openPrintWindow(title = 'Vista Previa de Impresión'): Window | null {
    const { iframe, close } = createModalShell(title);
    const win = iframe.contentWindow as (Window & { close: () => void }) | null;
    if (!win) return null;
    win.close = close;
    let buffer = '';
    const origOpen = win.document.open.bind(win.document);
    win.document.open = (() => {
      buffer = '';
      return origOpen();
    }) as typeof win.document.open;
    win.document.write = (...args: string[]) => {
      buffer += args.join('');
    };
    win.document.writeln = (...args: string[]) => {
      buffer += args.join('') + '\n';
    };
    win.document.close = () => {
      const fullHtml = ensureFullHtmlDocument(buffer, title);
      applySandboxIfNoScripts(iframe, fullHtml);
      iframe.srcdoc = fullHtml;
      setTimeout(() => decorateIframeDocument(iframe, close), 60);
    };
    return win;
  }
};
