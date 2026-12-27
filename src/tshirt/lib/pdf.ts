import type { Order, Settings } from './types';
import { money } from './money';
import { folioLabel } from './ids';
import { dayKey, fmtDate, fmtDateTime } from './time';
import { downloadBlob } from './csv';
import { STATUS_LABEL } from './actions';
import { getState } from './store';
import {
  compareShirtSize,
  groupOrderItemsForWorkshop,
  lookupOrderDesignThumb,
  resolveOrderPhotosMap
} from './printReports';

const WIN_ANSI_MAP: Record<number, number> = {
  0x2013: 0x96, // –
  0x2014: 0x97, // —
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95, // •
  0x2026: 0x85  // …
};

function pdfHex(text: string): string {
  let hex = '<';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    let byte = 0x3f;
    if (code >= 0x20 && code <= 0xff) {
      byte = code;
    } else if (WIN_ANSI_MAP[code] !== undefined) {
      byte = WIN_ANSI_MAP[code];
    }
    hex += byte.toString(16).padStart(2, '0').toUpperCase();
  }
  return hex + '>';
}

function wrapText(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  for (const rawLine of (text || '').split(/\r?\n/)) {
    const words = rawLine.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      if ((cur + ' ' + words[i]).length <= maxChars) {
        cur += ' ' + words[i];
      } else {
        lines.push(cur);
        cur = words[i];
      }
    }
    lines.push(cur);
  }
  return lines;
}

/** Genera la etiqueta de envío 4x6" (guia-00011001.pdf) en PDF 1.4 nativo sin dependencias externas. */
export async function buildLabel(o: Order, settings: Settings): Promise<File> {
  const W = 288; // 4 in * 72 pt
  const H = 432; // 6 in * 72 pt
  const M = 16;
  const ops: string[] = [];

  const rectFill = (x: number, yTop: number, w: number, h: number, r: number, g: number, b: number) => {
    const y = H - yTop - h;
    ops.push(`${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} rg`);
    ops.push(`${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f`);
  };

  const rectStroke = (x: number, yTop: number, w: number, h: number, r: number, g: number, b: number, lw = 1.2) => {
    const y = H - yTop - h;
    ops.push(`${lw.toFixed(1)} w`);
    ops.push(`${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} RG`);
    ops.push(`${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re S`);
  };

  const hLine = (yTop: number) => {
    const y = H - yTop;
    ops.push('0.8 w 0.82 0.84 0.88 RG');
    ops.push(`${M} ${y.toFixed(1)} m ${W - M} ${y.toFixed(1)} l S`);
  };

  const drawText = (
    txt: string,
    x: number,
    yTop: number,
    size: number,
    bold = false,
    rgb: [number, number, number] = [17, 24, 39]
  ) => {
    const y = H - yTop;
    const font = bold ? '/F2' : '/F1';
    ops.push('BT');
    ops.push(`${(rgb[0] / 255).toFixed(3)} ${(rgb[1] / 255).toFixed(3)} ${(rgb[2] / 255).toFixed(3)} rg`);
    ops.push(`${font} ${size} Tf`);
    ops.push(`1 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)} Tm`);
    ops.push(`${pdfHex(txt)} Tj`);
    ops.push('ET');
  };

  // Encabezado ejecutivo Slate Navy
  rectFill(0, 0, W, 52, 15, 23, 42);
  drawText(settings.storeName, M, 24, 14, true, [255, 255, 255]);
  const sub = [settings.storeAddress, settings.storeCity, settings.storePhone].filter(Boolean).join(' · ');
  drawText(sub, M, 40, 8, false, [186, 230, 253]);
  drawText(folioLabel(o.folio), W - M - 72, 24, 13, true, [255, 255, 255]);

  let y = 72;
  drawText('DESTINATARIO', M, y, 8, true, [100, 116, 139]);
  y += 18;

  for (const line of wrapText(o.shipTo.name || 'Cliente', 26).slice(0, 2)) {
    drawText(line, M, y, 16, true);
    y += 19;
  }

  if (o.shipTo.phone) {
    drawText(`Tel: ${o.shipTo.phone}`, M, y, 12, true, [51, 65, 85]);
    y += 16;
  }

  for (const line of wrapText(o.shipTo.address || 'Entrega en tienda', 36).slice(0, 5)) {
    drawText(line, M, y, 10, false, [51, 65, 85]);
    y += 13;
  }

  y += 6;
  hLine(y);
  y += 16;

  drawText('TRANSPORTISTA', M, y, 8, true, [100, 116, 139]);
  drawText('NÚMERO DE GUÍA', W / 2, y, 8, true, [100, 116, 139]);
  y += 16;

  drawText((o.carrier || '—').slice(0, 22), M, y, 12, true);
  drawText((o.trackingNumber || '—').slice(0, 22), W / 2, y, 12, true);
  y += 16;

  hLine(y);
  y += 16;

  const units = o.items.reduce((s, i) => s + i.qty, 0);
  drawText(`Prendas: ${units}   ·   Trabajo: ${o.workType}`, M, y, 10, true);
  y += 14;
  drawText(`Fecha: ${fmtDate(o.createdAt)}   ·   Total: ${money(o.total)}`, M, y, 9, false, [71, 85, 105]);
  y += 18;

  if (o.balance > 0) {
    rectFill(M, y, W - 2 * M, 50, 220, 38, 38);
    drawText('COBRAR AL ENTREGAR', M + 12, y + 18, 9, true, [255, 255, 255]);
    drawText(money(o.balance), M + 12, y + 40, 18, true, [255, 255, 255]);
  } else {
    rectStroke(M, y, W - 2 * M, 38, 5, 150, 105, 1.5);
    drawText('PAGADO 100%', M + 12, y + 24, 14, true, [5, 150, 105]);
  }

  const stream = ops.join('\n');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj`,
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj',
    `6 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj`
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj + '\n';
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

  const bytes = new TextEncoder().encode(pdf);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  return new File([blob], `guia-${String(o.folio).padStart(8, '0')}.pdf`, { type: 'application/pdf' });
}

/** Carga una imagen de diseño de forma segura (sin ensuciar el canvas por CORS). */
async function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  if (!src) return null;
  let objectUrl: string | null = null;
  try {
    let resolvedSrc = src;
    if (src.startsWith('http://') || src.startsWith('https://')) {
      const resp = await fetch(src, { mode: 'cors' });
      if (!resp.ok) return null;
      const blob = await resp.blob();
      objectUrl = URL.createObjectURL(blob);
      resolvedSrc = objectUrl;
    }
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('image_load_error'));
      i.src = resolvedSrc;
    });
  } catch {
    return null;
  } finally {
    if (objectUrl) {
      setTimeout(() => URL.revokeObjectURL(objectUrl!), 3000);
    }
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

import { isMobileTouchDevice } from '../../services/printerService';

export async function sharePdfFileNative(
  file: File,
  opts: { title: string; text?: string }
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (isMobileTouchDevice() && typeof nav.share === 'function') {
    const canFiles = typeof nav.canShare === 'function' ? nav.canShare({ files: [file] }) : true;
    if (canFiles) {
      try {
        await nav.share({ files: [file], title: opts.title, text: opts.text || opts.title });
        return 'shared';
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') return 'cancelled';
      }
    }
  }
  downloadBlob(file.name, file);
  return 'downloaded';
}

export async function shareLabel(o: Order, settings: Settings): Promise<'shared' | 'downloaded'> {
  const file = await buildLabel(o, settings);
  const res = await sharePdfFileNative(file, {
    title: file.name,
    text: `Guía ${folioLabel(o.folio)}`
  });
  return res === 'downloaded' ? 'downloaded' : 'shared';
}

export interface CatalogOrderCardItem {
  brandName: string;
  colorName: string;
  colorHex: string;
  size: string;
  qty: number;
  unitPrice: number;
  designName?: string | null;
  designCode?: string | null;
  designUrl?: string | null;
  placement?: string;
}

export interface CatalogOrderCardInput {
  orderId: string;
  storeName: string;
  brandName: string;
  colorName: string;
  colorHex: string;
  size: string;
  qty: number;
  unitPrice: number;
  total: number;
  designName?: string | null;
  designCode?: string | null;
  designUrl?: string | null;
  placement?: string;
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  stockNote?: string;
  paymentLabel?: string;
  items?: CatalogOrderCardItem[];
}

/**
 * Dibuja la Ficha Visual del Pedido (estilo Orden de Taller) con la fotito del diseño,
 * el color de la camisa, talla, cantidad, datos del cliente y precio total.
 * Si incluye múltiples prendas en `items`, dibuja cada prenda con su propia miniatura.
 */
export async function renderCatalogOrderCardCanvas(
  input: CatalogOrderCardInput
): Promise<HTMLCanvasElement> {
  const multiItems = input.items && input.items.length > 1 ? input.items : null;
  const visibleRows = multiItems ? multiItems.slice(0, 10) : [];
  const extraRows = multiItems && multiItems.length > 10 ? multiItems.length - 10 : 0;
  const rowH = 144;
  const multiBlockH = multiItems
    ? visibleRows.length * rowH + (extraRows > 0 ? 34 : 0) + 18
    : 296;

  const W = 720;
  const PX = 2.5;
  const custY = 160 + multiBlockH + 14;
  const custH = 210;
  const totY = custY + custH + 26;
  const H = totY + 136 + 56;
  const canvas = document.createElement('canvas');
  canvas.width = W * PX;
  canvas.height = H * PX;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(PX, PX);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Fondo general estilo Apple
  ctx.fillStyle = '#F5F5F7';
  ctx.fillRect(0, 0, W, H);

  // Tarjeta blanca principal
  const roundRect = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };

  ctx.fillStyle = '#FFFFFF';
  roundRect(28, 28, W - 56, H - 56, 28);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#E2E8F0';
  ctx.stroke();

  // Cabecera oscura
  ctx.save();
  roundRect(28, 28, W - 56, 108, 28);
  ctx.clip();
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(28, 28, W - 56, 108);
  ctx.restore();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 28px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(input.storeName || 'Creativos Gift Shop', 56, 76);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 16px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(`FICHA DE PEDIDO · #${input.orderId.slice(0, 8).toUpperCase()}`, 56, 106);

  ctx.fillStyle = '#38BDF8';
  ctx.font = 'bold 16px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(fmtDate(Date.now()), W - 56, 76);
  ctx.fillStyle = '#E2E8F0';
  ctx.fillText(
    multiItems ? `${input.qty} prendas` : money(input.unitPrice),
    W - 56,
    106
  );
  ctx.textAlign = 'left';

  if (multiItems) {
    let rowY = 160;
    for (let idx = 0; idx < visibleRows.length; idx++) {
      const it = visibleRows[idx];
      ctx.fillStyle = '#F8FAFC';
      roundRect(56, rowY, W - 112, 136, 18);
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#E2E8F0';
      ctx.stroke();

      // Miniatura de diseño grande y nítida sobre color de tela
      const tx = 66;
      const ty = rowY + 8;
      const ts = 120;
      ctx.fillStyle = it.colorHex || '#1A1A1C';
      roundRect(tx, ty, ts, ts, 14);
      ctx.fill();
      ctx.strokeStyle = '#CBD5E1';
      ctx.stroke();

      if (it.designUrl) {
        const img = await loadImageSafe(it.designUrl);
        if (img) {
          const pad = 8;
          const sc = Math.min((ts - pad * 2) / (img.naturalWidth || 1), (ts - pad * 2) / (img.naturalHeight || 1));
          const dw = (img.naturalWidth || 1) * sc;
          const dh = (img.naturalHeight || 1) * sc;
          ctx.drawImage(img, tx + (ts - dw) / 2, ty + (ts - dh) / 2, dw, dh);
        }
      } else {
        ctx.fillStyle = '#94A3B8';
        ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('LISA', tx + ts / 2, ty + ts / 2 + 4);
        ctx.textAlign = 'left';
      }

      const sideText = it.designUrl ? (it.placement === 'back' ? 'ESPALDA' : 'FRENTE') : 'LISA';
      const titleLine = it.designName
        ? `${it.designCode ? `[${it.designCode}] ` : ''}${it.designName}`
        : 'Camisa Lisa';
      const mx = 202;
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 17px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillText(titleLine.slice(0, 32), mx, rowY + 34);

      ctx.fillStyle = '#475569';
      ctx.font = '600 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillText(`${it.colorName} · Talla ${it.size}`, mx, rowY + 60);

      // Píldora clara de ubicación para Taller
      ctx.fillStyle = it.designUrl ? (it.placement === 'back' ? '#1D4ED8' : '#B45309') : '#E2E8F0';
      roundRect(mx, rowY + 76, 134, 30, 9);
      ctx.fill();
      ctx.fillStyle = it.designUrl ? '#FFFFFF' : '#475569';
      ctx.font = 'bold 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(it.designUrl ? `📍 ${sideText}` : 'SIN DISEÑO', mx + 67, rowY + 96);
      ctx.textAlign = 'left';

      // Píldora cantidad + subtotal derecha
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 18px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`${it.qty} × ${money(it.unitPrice)}`, W - 76, rowY + 42);
      ctx.fillStyle = '#059669';
      ctx.font = 'bold 16px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillText(money(it.qty * it.unitPrice), W - 76, rowY + 72);
      ctx.textAlign = 'left';

      rowY += rowH;
    }

    if (extraRows > 0) {
      ctx.fillStyle = '#475569';
      ctx.font = 'bold 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`+ ${extraRows} prenda(s) adicional(es) en el detalle de WhatsApp`, W / 2, rowY + 14);
      ctx.textAlign = 'left';
    }
  } else {
    // Sección de Vista Previa única (Fotito del Diseño sobre el color de camisa)
    const boxX = 56;
    const boxY = 160;
    const boxW = 280;
    const boxH = 280;

    ctx.fillStyle = input.colorHex || '#1A1A1C';
    roundRect(boxX, boxY, boxW, boxH, 24);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#CBD5E1';
    ctx.stroke();

    if (input.designUrl) {
      const img = await loadImageSafe(input.designUrl);
      if (img) {
        const pad = 28;
        const availW = boxW - pad * 2;
        const availH = boxH - pad * 2;
        const scale = Math.min(availW / (img.naturalWidth || 1), availH / (img.naturalHeight || 1));
        const dw = (img.naturalWidth || 1) * scale;
        const dh = (img.naturalHeight || 1) * scale;
        const dx = boxX + (boxW - dw) / 2;
        const dy = boxY + (boxH - dh) / 2;
        ctx.drawImage(img, dx, dy, dw, dh);
      }
    } else {
      ctx.fillStyle = '#94A3B8';
      ctx.font = 'bold 20px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('CAMISA LISA', boxX + boxW / 2, boxY + boxH / 2 + 6);
      ctx.textAlign = 'left';
    }

    // Etiqueta sobre la fotito indicando el lado
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    roundRect(boxX + 14, boxY + boxH - 42, boxW - 28, 30, 10);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    const sideText = input.designUrl
      ? input.placement === 'back'
        ? 'ESPALDA'
        : 'FRENTE'
      : 'SIN DISEÑO';
    ctx.fillText(sideText, boxX + boxW / 2, boxY + boxH - 22);
    ctx.textAlign = 'left';

    // Columna derecha: Especificaciones de Taller (Talla, Color, Cantidad, Diseño)
    const rightX = 364;
    let ry = 182;

    // Píldora gigante de TALLA y CANTIDAD
    ctx.fillStyle = '#0F172A';
    roundRect(rightX, ry - 22, 140, 56, 14);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`TALLA ${input.size}`, rightX + 70, ry + 14);

    ctx.fillStyle = '#EFF6FF';
    roundRect(rightX + 152, ry - 22, 148, 56, 14);
    ctx.fill();
    ctx.fillStyle = '#1E3A8A';
    ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(`CANT: ${input.qty}`, rightX + 226, ry + 14);
    ctx.textAlign = 'left';

    ry += 66;
    ctx.fillStyle = '#64748B';
    ctx.font = 'bold 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText('COLOR Y MARCA', rightX, ry);

    ry += 26;
    ctx.beginPath();
    ctx.arc(rightX + 12, ry - 7, 11, 0, Math.PI * 2);
    ctx.fillStyle = input.colorHex || '#1A1A1C';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#94A3B8';
    ctx.stroke();

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 20px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(`${input.colorName}`, rightX + 32, ry);

    ry += 24;
    ctx.fillStyle = '#475569';
    ctx.font = '600 15px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(input.brandName, rightX, ry);

    ry += 38;
    ctx.fillStyle = '#64748B';
    ctx.font = 'bold 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText('DISEÑO SOLICITADO', rightX, ry);

    ry += 24;
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 18px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const designTitle = input.designUrl
      ? `${input.designCode ? `[${input.designCode}] ` : ''}${input.designName || 'Diseño'}`
      : 'Camisa Lisa (Sin diseño)';
    for (const ln of wrapText(designTitle, 26).slice(0, 2)) {
      ctx.fillText(ln, rightX, ry);
      ry += 22;
    }

    if (input.stockNote) {
      ry += 8;
      ctx.fillStyle = '#059669';
      ctx.font = 'bold 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillText(input.stockNote.slice(0, 36), rightX, ry);
    }
  }

  // Bloque de Datos del Cliente
  ctx.fillStyle = '#F8FAFC';
  roundRect(56, custY, W - 112, custH, 20);
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#E2E8F0';
  ctx.stroke();

  let cy = custY + 36;
  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('DATOS DEL CLIENTE Y ENTREGA', 80, cy);

  cy += 34;
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 22px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(`Cliente: ${input.customerName || 'Mostrador / WhatsApp'}`, 80, cy);

  cy += 32;
  ctx.fillStyle = '#334155';
  ctx.font = '600 18px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(`Teléfono: ${input.customerPhone || '—'}`, 80, cy);

  cy += 30;
  ctx.font = '500 16px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  for (const ln of wrapText(`Dirección: ${input.customerAddress || 'Coordinar por WhatsApp'}`, 52).slice(0, 2)) {
    ctx.fillText(ln, 80, cy);
    cy += 22;
  }

  if (input.paymentLabel) {
    cy += 4;
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 15px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(`Pago: ${input.paymentLabel}`, 80, cy);
  }

  // Barra inferior de Total
  ctx.fillStyle = '#0F172A';
  roundRect(56, totY, W - 112, 136, 22);
  ctx.fill();

  ctx.fillStyle = '#94A3B8';
  ctx.font = 'bold 15px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('RESUMEN DE PAGO', 84, totY + 46);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '600 19px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(
    multiItems ? `${input.qty} prendas variadas` : `${input.qty} × ${money(input.unitPrice)}`,
    84,
    totY + 84
  );

  ctx.fillStyle = '#38BDF8';
  ctx.font = 'bold 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('TOTAL DEL PEDIDO', W - 84, totY + 46);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 38px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(money(input.total), W - 84, totY + 94);
  ctx.textAlign = 'left';

  return canvas;
}

/** Empaqueta uno o varios lienzos HTMLCanvasElement dentro de un archivo PDF 1.4 multipágina real. */
export function packCanvasesToPdfFile(
  canvases: HTMLCanvasElement[],
  filename: string,
  pageW = 595,
  pageH = 842
): File {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let pos = 0;

  const pushStr = (s: string) => {
    const b = enc.encode(s);
    chunks.push(b);
    pos += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    pos += b.length;
  };

  pushStr('%PDF-1.4\n');

  const n = Math.max(1, canvases.length);
  const pageObjNums: number[] = [];
  for (let i = 0; i < n; i++) {
    pageObjNums.push(3 + i * 3);
  }

  // Obj 1: Catalog
  offsets.push(pos);
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Obj 2: Pages
  offsets.push(pos);
  pushStr(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((id) => `${id} 0 R`).join(' ')}] /Count ${n} >>\nendobj\n`
  );

  for (let i = 0; i < n; i++) {
    const canvas = canvases[i];
    const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.95);
    const b64 = jpegDataUrl.split(',')[1] || '';
    const binStr = atob(b64);
    const imgBytes = new Uint8Array(binStr.length);
    for (let j = 0; j < binStr.length; j++) {
      imgBytes[j] = binStr.charCodeAt(j);
    }

    const pageObj = 3 + i * 3;
    const imgObj = pageObj + 1;
    const contObj = pageObj + 2;
    const contentStream = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im1 Do\nQ`;

    // Page object
    offsets.push(pos);
    pushStr(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im1 ${imgObj} 0 R >> >> /Contents ${contObj} 0 R >>\nendobj\n`
    );

    // Image XObject (JPEG DCTDecode)
    offsets.push(pos);
    pushStr(
      `${imgObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imgBytes.length} >>\nstream\n`
    );
    pushBytes(imgBytes);
    pushStr('\nendstream\nendobj\n');

    // Content stream
    offsets.push(pos);
    pushStr(
      `${contObj} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream\nendobj\n`
    );
  }

  const totalObjs = 2 + n * 3;
  const xrefPos = pos;
  pushStr(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= totalObjs; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);

  const blob = new Blob(chunks, { type: 'application/pdf' });
  return new File([blob], filename, { type: 'application/pdf' });
}

/**
 * Empaqueta el lienzo visual (con la fotito del diseño, color, talla y cliente)
 * dentro de un archivo PDF 1.4 real listo para enviar por WhatsApp o descargar.
 */
export async function buildCatalogOrderPdfFile(input: CatalogOrderCardInput): Promise<File> {
  const canvas = await renderCatalogOrderCardCanvas(input);
  const shortId = input.orderId.slice(0, 6).toUpperCase();
  const pageH = Math.round(360 * (canvas.height / canvas.width));
  return packCanvasesToPdfFile([canvas], `Pedido-${shortId}.pdf`, 360, pageH);
}

function wrapCanvasTextByWidth(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of (text || '').split(/\r?\n/)) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${cur} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        cur = candidate;
      } else {
        lines.push(cur);
        cur = words[i];
      }
    }
    lines.push(cur);
  }
  return lines;
}

/**
 * Genera el PDF multipágina de Orden de Taller / Pedidos del Día en formato compacto y claro:
 * - Agrupa tallas del mismo color + diseño + ubicación con 1 sola miniatura nítida y chips de talla (XS → 3XL).
 * - Usa rejilla de 2 columnas cuando un pedido tiene 2+ diseños/colores para aprovechar la hoja sin desperdicio.
 * - Incluye barra compacta "Sacar de Estante" arriba cuando hay 2+ pedidos.
 * - Funciona 100% offline/PWA y libera memoria canvas al terminar (seguro en iPhone).
 */
export async function buildWorkshopOrdersPdfFile(
  rawOrders: Order[],
  settings: Settings,
  title = 'Orden de Taller'
): Promise<{ file: File; previewUrls: string[] }> {
  const orders = rawOrders.filter((o) => !o.deleted && o.status !== 'cancelado');
  const targetOrders = orders.length > 0 ? orders : rawOrders.filter((o) => !o.deleted);
  const photoMap = await resolveOrderPhotosMap(targetOrders);
  const catalogDesigns = getState().catalogDesigns || [];

  // Precargar HTMLImageElements únicos por src para no decodificar repetido
  const decodedCache = new Map<string, HTMLImageElement | null>();
  const getDecoded = async (src: string | null): Promise<HTMLImageElement | null> => {
    if (!src) return null;
    if (decodedCache.has(src)) return decodedCache.get(src) || null;
    const img = await loadImageSafe(src);
    decodedCache.set(src, img);
    return img;
  };

  const W = 900;
  const H = 1272;
  const M = 24;
  const BOTTOM_LIMIT = H - 30;
  const cardW = W - M * 2;
  // Escala adaptativa para evitar que PDFs con muchos pedidos superen el límite de memoria canvas en iPhone PWA
  const PX = targetOrders.length > 8 ? 1.6 : targetOrders.length > 4 ? 1.9 : 2.1;
  const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif';

  const pages: HTMLCanvasElement[] = [];

  const createPage = (pageNum: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; y: number } => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(W * PX);
    canvas.height = Math.round(H * PX);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(PX, PX);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    ctx.fillStyle = '#F5F6FA';
    ctx.fillRect(0, 0, W, H);

    // Cabecera superior compacta (54px pág 1, 38px siguientes) para maximizar espacio útil
    const barH = pageNum === 1 ? 54 : 38;
    ctx.fillStyle = '#0F172A';
    drawRoundedRect(ctx, M, M, cardW, barH, 14);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 ${pageNum === 1 ? 18 : 14}px ${FONT}`;
    ctx.fillText(settings.storeName || 'Creativos Gift Shop', M + 16, M + (pageNum === 1 ? 24 : 24));

    if (pageNum === 1) {
      ctx.fillStyle = '#94A3B8';
      ctx.font = `600 12px ${FONT}`;
      ctx.fillText(title, M + 16, M + 43);
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = '#38BDF8';
    ctx.font = `700 12px ${FONT}`;
    ctx.fillText(fmtDateTime(Date.now()), W - M - 16, M + (pageNum === 1 ? 24 : 24));
    if (pageNum === 1) {
      ctx.fillStyle = '#E2E8F0';
      const units = targetOrders.reduce((s, o) => s + o.items.reduce((a, b) => a + b.qty, 0), 0);
      ctx.fillText(`${targetOrders.length} pedido(s) · ${units} prenda(s)`, W - M - 16, M + 43);
    }
    ctx.textAlign = 'left';

    pages.push(canvas);
    return { canvas, ctx, y: M + barH + 10 };
  };

  let cur = createPage(1);

  if (targetOrders.length === 0) {
    cur.ctx.fillStyle = '#FFFFFF';
    drawRoundedRect(cur.ctx, M, cur.y, cardW, 110, 16);
    cur.ctx.fill();
    cur.ctx.fillStyle = '#64748B';
    cur.ctx.font = `700 15px ${FONT}`;
    cur.ctx.textAlign = 'center';
    cur.ctx.fillText('No hay pedidos activos para exportar', W / 2, cur.y + 60);
    cur.ctx.textAlign = 'left';
  }

  // Barra compacta "SACAR DE ESTANTE" solo cuando hay 2+ pedidos (ayuda a preparar todas las camisas de un viaje)
  if (targetOrders.length > 1) {
    const shelfMap = new Map<
      string,
      { brandName: string; colorName: string; colorHex: string; size: string; qty: number }
    >();
    let totalAllUnits = 0;
    for (const o of targetOrders) {
      for (const it of o.items) {
        totalAllUnits += it.qty;
        const sk = `${it.brandName}|${it.colorName}|${it.size}`;
        const prev = shelfMap.get(sk);
        if (prev) prev.qty += it.qty;
        else {
          shelfMap.set(sk, {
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

    if (shelfList.length > 0) {
      const ctx = cur.ctx;
      ctx.font = `700 11px ${FONT}`;
      // Calcular distribución de chips en filas
      const padX = 12;
      const chipH = 22;
      const chipGap = 6;
      const maxX = M + cardW - padX;
      let cx = M + padX;
      let rows = 1;
      const placed: { item: (typeof shelfList)[number]; x: number; row: number; w: number; sizeW: number }[] = [];
      for (const p of shelfList) {
        const labelTxt = `${p.qty}× ${p.colorName}`;
        const labelW = ctx.measureText(labelTxt).width;
        const sizeW = Math.max(22, ctx.measureText(p.size).width + 10);
        const w = 18 + labelW + 6 + sizeW + 6;
        if (cx + w > maxX && cx > M + padX) {
          cx = M + padX;
          rows += 1;
        }
        placed.push({ item: p, x: cx, row: rows - 1, w, sizeW });
        cx += w + chipGap;
      }

      const boxH = 26 + rows * (chipH + 5) + 6;
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRect(ctx, M, cur.y, cardW, boxH, 12);
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#CBD5E1';
      ctx.stroke();

      ctx.fillStyle = '#334155';
      ctx.font = `800 10.5px ${FONT}`;
      ctx.fillText(`SACAR DE ESTANTE (${totalAllUnits} camisas en ${targetOrders.length} pedidos)`, M + 12, cur.y + 17);

      const chipsTop = cur.y + 25;
      for (const c of placed) {
        const cy = chipsTop + c.row * (chipH + 5);
        ctx.fillStyle = '#F8FAFC';
        drawRoundedRect(ctx, c.x, cy, c.w, chipH, 7);
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = '#CBD5E1';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(c.x + 10, cy + chipH / 2, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = c.item.colorHex;
        ctx.fill();
        ctx.strokeStyle = 'rgba(15,23,42,0.25)';
        ctx.stroke();

        ctx.fillStyle = '#0F172A';
        ctx.font = `700 11px ${FONT}`;
        ctx.fillText(`${c.item.qty}× ${c.item.colorName}`, c.x + 18, cy + 15);

        const sx = c.x + c.w - c.sizeW - 4;
        ctx.fillStyle = '#0F172A';
        drawRoundedRect(ctx, sx, cy + 3, c.sizeW, chipH - 6, 4);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `800 10px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText(c.item.size, sx + c.sizeW / 2, cy + 14.5);
        ctx.textAlign = 'left';
      }

      cur.y += boxH + 10;
    }
  }

  for (const o of targetOrders) {
    const groups = groupOrderItemsForWorkshop(o);
    const useGrid = groups.length >= 2;
    const gridRowsCount = useGrid ? Math.ceil(groups.length / 2) : Math.max(1, groups.length);

    const measureCtx = cur.ctx;
    measureCtx.font = `600 11.5px ${FONT}`;
    const clientSummaryParts = [
      o.shipTo.name || 'Consumidor Final',
      o.shipTo.phone ? `Tel: ${o.shipTo.phone}` : '',
      o.shipTo.address?.trim() ? o.shipTo.address.trim() : 'Recoge en tienda',
      o.carrier || o.trackingNumber
        ? `${o.carrier || 'Envío'}${o.trackingNumber ? ` (${o.trackingNumber})` : ''}`
        : ''
    ].filter(Boolean);
    const clientLines = wrapCanvasTextByWidth(measureCtx, clientSummaryParts.join('  ·  '), cardW - 28).slice(0, 2);

    measureCtx.font = `700 11.5px ${FONT}`;
    const noteLines = o.notes
      ? wrapCanvasTextByWidth(measureCtx, `Nota taller: ${o.notes}`, cardW - 36).slice(0, 3)
      : [];

    const headH = 38;
    const clientH = 10 + clientLines.length * 16 + (noteLines.length > 0 ? 12 + noteLines.length * 16 + 6 : 4);
    const cellH = useGrid ? 124 : 118;
    const rowGap = 8;
    const itemsBlockH = gridRowsCount * cellH + Math.max(0, gridRowsCount - 1) * rowGap + 14;
    const orderFullH = headH + clientH + itemsBlockH;

    // Salto de página inteligente: si el pedido completo cabe en una hoja nueva pero no en lo que resta, pasar entero
    const usableFreshPageH = BOTTOM_LIMIT - (M + 38 + 10);
    if (orderFullH <= usableFreshPageH && cur.y + orderFullH > BOTTOM_LIMIT) {
      cur = createPage(pages.length + 1);
    } else if (cur.y + headH + clientH + cellH + 14 > BOTTOM_LIMIT) {
      cur = createPage(pages.length + 1);
    }

    const drawOrderHeaderAndClient = (ctx: CanvasRenderingContext2D, startY: number, isCont = false): number => {
      const topH = headH + (isCont ? 0 : clientH);
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRect(ctx, M, startY, cardW, topH, 12);
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#CBD5E1';
      ctx.stroke();

      ctx.save();
      drawRoundedRect(ctx, M, startY, cardW, headH, 12);
      ctx.clip();
      ctx.fillStyle = '#F1F5F9';
      ctx.fillRect(M, startY, cardW, headH);
      ctx.restore();

      ctx.beginPath();
      ctx.moveTo(M, startY + headH);
      ctx.lineTo(M + cardW, startY + headH);
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Folio + Trabajo + Estado + Prendas
      ctx.fillStyle = '#0F172A';
      ctx.font = `900 15.5px ${FONT}`;
      const folioTxt = folioLabel(o.folio) + (isCont ? ' (cont.)' : '');
      ctx.fillText(folioTxt, M + 12, startY + 24);
      const folioW = ctx.measureText(folioTxt).width;

      const workTxt = o.workType || 'DTF';
      ctx.font = `800 10.5px ${FONT}`;
      const workW = Math.min(180, ctx.measureText(workTxt).width + 18);
      const workX = M + 20 + folioW;
      ctx.fillStyle = '#0F172A';
      drawRoundedRect(ctx, workX, startY + 9, workW, 20, 10);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(workTxt, workX + 9, startY + 23);

      const orderUnits = o.items.reduce((s, it) => s + it.qty, 0);
      ctx.fillStyle = '#475569';
      ctx.font = `700 11px ${FONT}`;
      ctx.fillText(
        `${STATUS_LABEL[o.status] || o.status} · ${orderUnits} ${orderUnits === 1 ? 'prenda' : 'prendas'}`,
        workX + workW + 10,
        startY + 23
      );

      // Estado de pago derecha
      const isPaid = o.balance <= 0;
      const isPendingStore = o.balance > 0 && o.deposit <= 0;
      const payLabel = isPaid
        ? `PAGADO 100% · ${money(o.total)}`
        : isPendingStore
        ? `COBRAR TIENDA · ${money(o.balance)}`
        : `SALDO · ${money(o.balance)}`;
      ctx.font = `800 11px ${FONT}`;
      const payW = ctx.measureText(payLabel).width + 18;
      ctx.fillStyle = isPaid ? '#DCFCE7' : isPendingStore ? '#FEF3C7' : '#FEE2E2';
      drawRoundedRect(ctx, M + cardW - payW - 10, startY + 8, payW, 22, 8);
      ctx.fill();
      ctx.fillStyle = isPaid ? '#166534' : isPendingStore ? '#92400E' : '#991B1B';
      ctx.textAlign = 'right';
      ctx.fillText(payLabel, M + cardW - 19, startY + 23);
      ctx.textAlign = 'left';

      if (isCont) return startY + headH + 6;

      let cy = startY + headH + 17;
      ctx.fillStyle = '#1E293B';
      ctx.font = `600 11.5px ${FONT}`;
      for (const ln of clientLines) {
        ctx.fillText(ln, M + 12, cy);
        cy += 16;
      }

      if (noteLines.length > 0) {
        cy += 2;
        const nBoxH = noteLines.length * 16 + 10;
        ctx.fillStyle = '#FEF3C7';
        drawRoundedRect(ctx, M + 10, cy - 11, cardW - 20, nBoxH, 8);
        ctx.fill();
        ctx.fillStyle = '#92400E';
        ctx.font = `700 11.5px ${FONT}`;
        for (const nln of noteLines) {
          ctx.fillText(nln, M + 18, cy + 3);
          cy += 16;
        }
      }

      return startY + topH + 6;
    };

    let y = drawOrderHeaderAndClient(cur.ctx, cur.y, false);

    // Pre-decodificar imágenes de los grupos de este pedido
    const groupImgs = await Promise.all(
      groups.map(async (g) => {
        if (!g.resolved.hasPrint) return null;
        const src = lookupOrderDesignThumb(
          {
            photoId: g.resolved.photoId,
            photoUrl: g.resolved.photoUrl,
            designId: g.resolved.designId,
            designCode: g.resolved.designCode,
            designName: g.resolved.designName,
            orderPhotoId: g.resolved.orderPhotoId
          },
          photoMap,
          catalogDesigns
        );
        return getDecoded(src);
      })
    );

    const drawItemTile = (
      ctx: CanvasRenderingContext2D,
      g: (typeof groups)[number],
      img: HTMLImageElement | null,
      x: number,
      tileY: number,
      tileW: number,
      tileH: number,
      isFullWidth: boolean
    ) => {
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRect(ctx, x, tileY, tileW, tileH, 11);
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#CBD5E1';
      ctx.stroke();

      // Miniatura nítida del diseño sobre el color de tela
      const thumbSize = tileH - 14;
      const tx = x + 7;
      const ty = tileY + 7;
      ctx.fillStyle = g.colorHex || '#1A1A1C';
      drawRoundedRect(ctx, tx, ty, thumbSize, thumbSize, 10);
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(15,23,42,0.18)';
      ctx.stroke();

      const hasPrint = g.resolved.hasPrint;
      if (img) {
        const pad = 7;
        const avail = thumbSize - pad * 2;
        const sc = Math.min(avail / (img.naturalWidth || 1), avail / (img.naturalHeight || 1));
        const dw = (img.naturalWidth || 1) * sc;
        const dh = (img.naturalHeight || 1) * sc;
        ctx.drawImage(img, tx + (thumbSize - dw) / 2, ty + (thumbSize - dh) / 2, dw, dh);
      } else {
        ctx.fillStyle = '#94A3B8';
        ctx.font = `800 11px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText(hasPrint ? 'DISEÑO' : 'LISA', tx + thumbSize / 2, ty + thumbSize / 2 + 4);
        ctx.textAlign = 'left';
      }

      const mx = tx + thumbSize + 12;
      const rightReserve = isFullWidth ? 230 : 8;
      const textMaxW = Math.max(120, tileW - (mx - x) - rightReserve);

      // Fila 1: Color + Marca
      ctx.beginPath();
      ctx.arc(mx + 6, tileY + 21, 6, 0, Math.PI * 2);
      ctx.fillStyle = g.colorHex || '#111827';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#64748B';
      ctx.stroke();

      ctx.fillStyle = '#0F172A';
      ctx.font = `800 ${isFullWidth ? 15 : 13}px ${FONT}`;
      const colorBrand = `${g.colorName} · ${g.brandName}`;
      ctx.fillText(colorBrand.slice(0, isFullWidth ? 46 : 30), mx + 17, tileY + 25);

      // Fila 2: Nombre del diseño (hasta 2 líneas compactas)
      ctx.fillStyle = '#334155';
      ctx.font = `700 ${isFullWidth ? 14 : 12.5}px ${FONT}`;
      const designLines = wrapCanvasTextByWidth(ctx, g.resolved.designLabel, textMaxW).slice(0, 2);
      let dy = tileY + (isFullWidth ? 48 : 44);
      for (const dln of designLines) {
        ctx.fillText(dln, mx, dy);
        dy += isFullWidth ? 18 : 15;
      }

      // Fila 3: Píldora de ubicación de alto contraste
      const rawPlace = g.resolved.placement;
      const sideLabel = hasPrint
        ? rawPlace === 'back'
          ? 'ESPALDA (ATRÁS)'
          : rawPlace === 'pocket'
          ? 'BOLSILLO'
          : 'FRENTE (PECHO)'
        : 'SIN ESTAMPADO (LISA)';
      const sideBg = hasPrint
        ? rawPlace === 'back'
          ? '#1D4ED8'
          : rawPlace === 'pocket'
          ? '#0F766E'
          : '#B45309'
        : '#E2E8F0';
      const manySizesInCol = !isFullWidth && g.sizes.length > 4;
      const pillY = isFullWidth ? tileY + tileH - 34 : manySizesInCol ? tileY + 55 : tileY + 66;
      ctx.font = `900 ${isFullWidth ? 12 : 10}px ${FONT}`;
      const pillW = Math.min(textMaxW, ctx.measureText(sideLabel).width + 16);
      ctx.fillStyle = sideBg;
      drawRoundedRect(ctx, mx, pillY, pillW, isFullWidth ? 24 : 19, 6);
      ctx.fill();
      ctx.fillStyle = hasPrint ? '#FFFFFF' : '#475569';
      ctx.textAlign = 'center';
      ctx.fillText(sideLabel, mx + pillW / 2, pillY + (isFullWidth ? 16 : 13.5));
      ctx.textAlign = 'left';

      // Tallas y Cantidades ordenadas (XS → 3XL)
      if (isFullWidth) {
        // Bloque derecho grande y muy claro
        const areaX = x + tileW - 224;
        const areaW = 214;
        if (g.sizes.length === 1) {
          const sz = g.sizes[0];
          const bw = 152;
          const bh = 74;
          const bx = x + tileW - bw - 12;
          const by = tileY + (tileH - bh) / 2;
          ctx.fillStyle = '#0F172A';
          drawRoundedRect(ctx, bx, by, bw, bh, 12);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = `900 19px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.fillText(`TALLA ${sz.size}`, bx + bw / 2, by + 31);
          ctx.fillStyle = '#38BDF8';
          ctx.font = `900 14px ${FONT}`;
          ctx.fillText(`CANT: ${sz.qty} ${sz.qty === 1 ? 'UD' : 'UDS'}`, bx + bw / 2, by + 56);
          ctx.textAlign = 'left';
        } else {
          ctx.fillStyle = '#475569';
          ctx.font = `800 10.5px ${FONT}`;
          ctx.fillText(`TALLAS (${g.totalQty} uds):`, areaX, tileY + 24);
          let sx = areaX;
          let sy = tileY + 34;
          ctx.font = `900 13px ${FONT}`;
          for (const sz of g.sizes) {
            const txt = `${sz.size} × ${sz.qty}`;
            const sw = Math.max(54, ctx.measureText(txt).width + 16);
            if (sx + sw > areaX + areaW && sx > areaX) {
              sx = areaX;
              sy += 30;
            }
            ctx.fillStyle = '#0F172A';
            drawRoundedRect(ctx, sx, sy, sw, 25, 7);
            ctx.fill();
            ctx.fillStyle = '#FFFFFF';
            ctx.textAlign = 'center';
            ctx.fillText(txt, sx + sw / 2, sy + 17);
            ctx.textAlign = 'left';
            sx += sw + 6;
          }
        }
      } else {
        // Modo 2 columnas: chips de talla oscuros nítidos (envuelve a 2 filas si hay 5+ tallas, nunca omite ninguna)
        let sx = mx;
        const maxChipX = x + tileW - 8;
        const chipH = manySizesInCol ? 19 : 22;
        let sy = manySizesInCol ? tileY + tileH - 44 : tileY + tileH - 29;
        ctx.font = `900 ${manySizesInCol ? 10 : 11.5}px ${FONT}`;
        for (const sz of g.sizes) {
          const txt = `${sz.size}×${sz.qty}`;
          const sw = Math.max(manySizesInCol ? 38 : 44, ctx.measureText(txt).width + 11);
          if (sx + sw > maxChipX && sx > mx) {
            sx = mx;
            sy += chipH + 3;
          }
          ctx.fillStyle = '#0F172A';
          drawRoundedRect(ctx, sx, sy, sw, chipH, 5);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.textAlign = 'center';
          ctx.fillText(txt, sx + sw / 2, sy + (manySizesInCol ? 13 : 15));
          ctx.textAlign = 'left';
          sx += sw + 4;
        }
      }
    };

    if (!useGrid) {
      for (let i = 0; i < groups.length; i++) {
        if (y + cellH > BOTTOM_LIMIT) {
          cur = createPage(pages.length + 1);
          y = drawOrderHeaderAndClient(cur.ctx, cur.y, true);
        }
        drawItemTile(cur.ctx, groups[i], groupImgs[i], M, y, cardW, cellH, true);
        y += cellH + rowGap;
      }
    } else {
      const colGap = 10;
      const colW = (cardW - colGap) / 2;
      for (let rowIdx = 0; rowIdx < gridRowsCount; rowIdx++) {
        if (y + cellH > BOTTOM_LIMIT) {
          cur = createPage(pages.length + 1);
          y = drawOrderHeaderAndClient(cur.ctx, cur.y, true);
        }
        const leftIdx = rowIdx * 2;
        const rightIdx = leftIdx + 1;
        drawItemTile(cur.ctx, groups[leftIdx], groupImgs[leftIdx], M, y, colW, cellH, false);
        if (rightIdx < groups.length) {
          drawItemTile(
            cur.ctx,
            groups[rightIdx],
            groupImgs[rightIdx],
            M + colW + colGap,
            y,
            colW,
            cellH,
            false
          );
        }
        y += cellH + rowGap;
      }
    }

    cur.y = y + 8;
  }

  // Numeración de pie de página
  pages.forEach((canvas, idx) => {
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#64748B';
    ctx.font = `600 10.5px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(`Página ${idx + 1} de ${pages.length} · ${settings.storeName}`, W / 2, H - 10);
    ctx.textAlign = 'left';
  });

  const filename =
    targetOrders.length === 1
      ? `Taller-${String(targetOrders[0].folio).padStart(8, '0')}.pdf`
      : `Cola-Taller-${dayKey()}.pdf`;
  const file = packCanvasesToPdfFile(pages, filename, 595, 842);
  const previewUrls = pages.map((c) => c.toDataURL('image/jpeg', 0.85));
  // Liberar buffers de canvas en memoria (crítico en iPhone PWA)
  for (const c of pages) {
    c.width = 0;
    c.height = 0;
  }
  return { file, previewUrls };
}

