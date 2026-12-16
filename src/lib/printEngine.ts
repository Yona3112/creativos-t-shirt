/**
 * Motor Universal de Impresión en Página (`#cgs-print-portal`)
 *
 * Resuelve los bloqueos silenciosos de `window.open` e `iframe.contentWindow.print()` en:
 * - PWAs instaladas (iOS Home Screen, Android WebAPK, Windows/macOS Chrome PWA)
 * - Navegadores móviles (Chrome Android ignora `iframe.print()`, Safari iOS bloquea `print()` tras `await`)
 * - Bloqueadores de ventanas emergentes y cabeceras `X-Frame-Options: DENY`
 * - Modales con `body { overflow: hidden }` que recortaban documentos multipágina a 1 sola hoja
 *
 * Muestra una vista previa limpia integrada con botón síncrono "🖨️ Imprimir ahora",
 * espera a que todas las imágenes decodifiquen y dispara `window.print()` sobre la ventana principal.
 */

export interface InAppPrintOptions {
  title: string;
  /** CSS completo para inyectar dentro del portal (se aisla bajo `#cgs-print-portal .cgs-print-sheet`) */
  stylesCss: string;
  /** HTML interno del documento a imprimir */
  bodyHtml: string;
  /** Regla `@page` exacta (ej. `size: 4in 6in; margin: 0;` o `size: auto; margin: 10mm;`) */
  pageCss?: string;
  /** Ancho máximo visual en la vista previa en pantalla (ej. `'4.2in'` para guías o `'920px'` para reportes A4) */
  previewMaxWidth?: string;
  /** Dispara `window.print()` automáticamente apenas cargan las imágenes (por defecto `true`) */
  autoTriggerPrint?: boolean;
}

const PORTAL_ID = 'cgs-print-portal';
const PAGE_STYLE_ID = 'cgs-print-page-style';
const BODY_PRINT_CLASS = 'cgs-printing-active';

let activeCleanup: (() => void) | null = null;

export function closePrintPortal(): void {
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
}

/** Muestra un estado inmediato de "Preparando impresión..." para operaciones asíncronas (ej. carga de fotos HD) */
export function showPrintLoadingPortal(title: string): void {
  if (typeof document === 'undefined') return;
  closePrintPortal();

  const portal = document.createElement('div');
  portal.id = PORTAL_ID;
  portal.className = 'cgs-print-overlay';
  portal.innerHTML = `
    <div class="cgs-print-toolbar no-print">
      <div class="cgs-print-toolbar-title">🖨️ Preparando: <strong>${escapeHtml(title)}</strong></div>
      <div class="cgs-print-toolbar-actions">
        <button type="button" class="cgs-print-btn-close" data-cgs-close="1">✕ Cancelar</button>
      </div>
    </div>
    <div class="cgs-print-loading no-print">
      <div class="cgs-print-spinner"></div>
      <div style="font-size:15px;font-weight:800;color:#0f172a;margin-top:12px;">Preparando documento e imágenes de alta resolución…</div>
      <div style="font-size:12px;color:#64748b;margin-top:4px;">El diálogo de impresión se abrirá en un instante</div>
    </div>
  `;

  const onClick = (e: Event) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-cgs-close]')) {
      closePrintPortal();
    }
  };
  portal.addEventListener('click', onClick);
  document.body.appendChild(portal);

  activeCleanup = () => {
    portal.removeEventListener('click', onClick);
    portal.remove();
    document.getElementById(PAGE_STYLE_ID)?.remove();
    document.body.classList.remove(BODY_PRINT_CLASS);
  };
}

export async function openInAppPrintPortal(opts: InAppPrintOptions): Promise<void> {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  closePrintPortal();

  const pageRule = opts.pageCss || 'size: auto; margin: 10mm;';
  const pageStyle = document.createElement('style');
  pageStyle.id = PAGE_STYLE_ID;
  pageStyle.textContent = `@media print { @page { ${pageRule} } }`;
  document.head.appendChild(pageStyle);

  const portal = document.createElement('div');
  portal.id = PORTAL_ID;
  portal.className = 'cgs-print-overlay';

  const maxW = opts.previewMaxWidth || '940px';

  portal.innerHTML = `
    <style>${opts.stylesCss}</style>
    <div class="cgs-print-toolbar no-print">
      <div class="cgs-print-toolbar-title">
        <span>🖨️ Vista de Impresión · <strong>${escapeHtml(opts.title)}</strong></span>
      </div>
      <div class="cgs-print-toolbar-actions">
        <button type="button" class="cgs-print-btn-primary" data-cgs-print="1">🖨️ Imprimir ahora / Guardar PDF</button>
        <button type="button" class="cgs-print-btn-close" data-cgs-close="1">✕ Volver</button>
      </div>
    </div>
    <div class="cgs-print-scroll">
      <div class="cgs-print-sheet" style="max-width:${escapeHtml(maxW)};">
        ${opts.bodyHtml}
      </div>
    </div>
  `;

  const prevTitle = document.title;
  document.title = opts.title;
  document.body.classList.add(BODY_PRINT_CLASS);
  document.body.appendChild(portal);

  const triggerNativePrint = () => {
    try {
      window.focus();
      window.print();
    } catch (err) {
      console.warn('[print-engine] window.print error:', err);
    }
  };

  const onClick = (e: Event) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-cgs-print]')) {
      e.preventDefault();
      triggerNativePrint();
    } else if (target?.closest('[data-cgs-close]')) {
      e.preventDefault();
      closePrintPortal();
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePrintPortal();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      triggerNativePrint();
    }
  };

  portal.addEventListener('click', onClick);
  window.addEventListener('keydown', onKeyDown, true);

  let closed = false;
  activeCleanup = () => {
    if (closed) return;
    closed = true;
    portal.removeEventListener('click', onClick);
    window.removeEventListener('keydown', onKeyDown, true);
    portal.remove();
    pageStyle.remove();
    document.body.classList.remove(BODY_PRINT_CLASS);
    document.title = prevTitle;
  };

  // Esperar a que todas las imágenes dentro del portal terminen de cargar/decodificar antes de lanzar window.print()
  await waitForPortalImages(portal, 1200);

  if (!closed && opts.autoTriggerPrint !== false) {
    // Pequeño frame de pintura para asegurar que el navegador renderizó el layout completo
    requestAnimationFrame(() => {
      setTimeout(() => {
        if (!closed) triggerNativePrint();
      }, 80);
    });
  }
}

async function waitForPortalImages(container: HTMLElement, timeoutMs = 1200): Promise<void> {
  const imgs = Array.from(container.querySelectorAll('img'));
  if (imgs.length === 0) return;

  const decodePromises = imgs.map((img) => {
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
    Promise.all(decodePromises),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))
  ]);
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Detecta si el dispositivo actual es un teléfono o tablet táctil (donde Web Share sí es preferible a descarga directa) */
export function isMobileTouchDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  // iPadOS 13+ se reporta como Macintosh pero con múltiples puntos táctiles
  if (/Macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1) {
    return true;
  }
  return false;
}

/** Abre una URL externa (ej. WhatsApp o Boxful) de forma resistente a bloqueadores tras promesas `await` */
export function openExternalUrlSafe(href: string): void {
  if (typeof window === 'undefined' || !href) return;
  const win = window.open(href, '_blank', 'noopener,noreferrer');
  if (win) return;

  // Fallback con elemento <a> temporal o redirección directa para esquemas profundos / móvil
  try {
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch {
    window.location.href = href;
  }
}
