/**
 * Utilidades para construir HTML de impresión de forma segura (anti-XSS).
 * Todo dato proveniente de usuarios, clientes, productos o configuración
 * debe pasar por estas funciones antes de interpolarse en plantillas HTML.
 */

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapa & < > " ' para uso seguro en texto y atributos HTML. */
export function escapeHtml(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] || ch);
}

const SAFE_DATA_IMG = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$/i;

/**
 * Devuelve la URL de imagen solo si es un data URI raster en base64
 * o una URL https://. En cualquier otro caso devuelve ''.
 * El resultado ya va escapado para usarse dentro de un atributo.
 */
export function safeImgSrc(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (!s) return '';
  if (SAFE_DATA_IMG.test(s)) return escapeHtml(s);
  if (/^https:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (u.protocol === 'https:') return escapeHtml(s);
    } catch {
      return '';
    }
  }
  return '';
}

/** Solo permite colores hex (#rgb … #rrggbbaa); de lo contrario un gris neutro. */
export function safeCssColor(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^#[0-9a-f]{3,8}$/i.test(s) ? s : '#94A3B8';
}

/** Serializa un valor para insertarlo dentro de un <script> inline sin romper el contexto. */
export function jsString(v: unknown): string {
  return JSON.stringify(String(v ?? ''))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
