#!/usr/bin/env node
/**
 * MCP Server 2.1 Unificado (Model Context Protocol) — Creativos Gift POS & T-Shirt
 *
 * Conecta agentes IA (Claude, Cursor, Antigravity, n8n, Make, ChatGPT) de forma segura
 * a los DOS inventarios en vivo en Firestore (`creativos-t-shirt`):
 *   1. Camisas 3D / Taller (`cgs_sync/app_state`)
 *   2. Regalos, DTF y Otros Productos POS (`pos_products`, `pos_categories`, `pos_sales`, `pos_customers`)
 *   3. Generador de Guías Térmicas 4×6" (`ZPL II` para Zebra y `TSPL` para Xprinter/Munbyn/Rollo)
 *
 * Autenticación hacia Firestore (compatible con reglas de seguridad `isPosStaff()` en vivo):
 *   - Opción A (Recomendada): Service Account JSON en `GOOGLE_APPLICATION_CREDENTIALS` (ruta archivo)
 *     o en `FIREBASE_SERVICE_ACCOUNT` / `FIREBASE_SERVICE_ACCOUNT_` (contenido JSON).
 *   - Opción B: Usuario staff de Firebase Auth (`FIREBASE_STAFF_EMAIL` + `FIREBASE_STAFF_PASSWORD`).
 *
 * Uso:
 *   node mcp/server.mjs --print-token
 *   node mcp/server.mjs --rotate-token
 *   node mcp/server.mjs                  (modo stdio para Claude Desktop / Cursor)
 *   node mcp/server.mjs --http --port 8788   (modo HTTP Streamable + SSE con Bearer Token)
 */

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TOKEN_FILE = path.join(__dirname, '.mcp-token');

const PROJECT_ID = process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || 'creativos-t-shirt';
const API_KEY = process.env.VITE_FIREBASE_API_KEY || 'AIzaSyDvEMiRNipixAZboMKxUYkKu_lGq9nzkcM';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

/* ------------------------- Gestión de Token MCP ------------------------- */

export function generateMcpToken() {
  return `cgs_mcp_${crypto.randomBytes(24).toString('hex')}`;
}

export function getOrCreateMcpToken({ rotate = false } = {}) {
  const envToken = (process.env.CREATIVOS_MCP_TOKEN || process.env.MCP_TOKEN || '').trim();
  if (envToken && !rotate) return envToken;

  if (!rotate && fs.existsSync(TOKEN_FILE)) {
    const saved = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
    if (saved.length >= 16) return saved;
  }

  const fresh = generateMcpToken();
  fs.writeFileSync(TOKEN_FILE, `${fresh}\n`, { encoding: 'utf8', mode: 0o600 });
  return fresh;
}

export function verifyMcpToken(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided).trim(), 'utf8');
  const b = Buffer.from(String(expected).trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractRequestToken(req, urlObj) {
  const auth = req.headers['authorization'] || '';
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const hdr = req.headers['x-mcp-token'] || req.headers['x-api-key'];
  if (typeof hdr === 'string' && hdr.trim()) return hdr.trim();
  if (process.env.MCP_ALLOW_QUERY_TOKEN === '1') {
    const q = urlObj.searchParams.get('token');
    return q ? q.trim() : '';
  }
  return '';
}

/* --------------------- Autenticación Firestore REST --------------------- */

let cachedAuth = { token: '', exp: 0, mode: '' };

function base64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function loadServiceAccount() {
  const envCandidates = [
    process.env.FIREBASE_SERVICE_ACCOUNT || '',
    process.env.FIREBASE_SERVICE_ACCOUNT_ || ''
  ];
  for (const raw of envCandidates) {
    if (raw.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.client_email && parsed.private_key) return parsed;
      } catch {
        /* try next candidate */
      }
    }
  }
  const keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || '';
  if (keyPath && fs.existsSync(keyPath)) {
    return JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  }
  return null;
}

async function getFirestoreAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  if (cachedAuth.token && cachedAuth.exp > now + 60) {
    return cachedAuth.token;
  }

  const sa = loadServiceAccount();
  if (sa && sa.client_email && sa.private_key) {
    const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claim = base64Url(
      JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/cloud-platform',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600
      })
    );
    const unsigned = `${header}.${claim}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const signature = base64Url(signer.sign(sa.private_key));
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`
    });
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    });
    if (!res.ok) {
      throw new Error(`OAuth2 Service Account error (${res.status}): ${await res.text()}`);
    }
    const json = await res.json();
    cachedAuth = {
      token: json.access_token,
      exp: now + Number(json.expires_in || 3600),
      mode: 'service_account'
    };
    return cachedAuth.token;
  }

  const email = (process.env.FIREBASE_STAFF_EMAIL || '').trim();
  const password = process.env.FIREBASE_STAFF_PASSWORD || '';
  if (email && password) {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true })
      }
    );
    if (!res.ok) {
      throw new Error(`Firebase Auth error (${res.status}): ${await res.text()}`);
    }
    const json = await res.json();
    cachedAuth = {
      token: json.idToken,
      exp: now + Number(json.expiresIn || 3600),
      mode: 'firebase_staff'
    };
    return cachedAuth.token;
  }

  throw new Error(
    'Faltan credenciales de Firestore. Configura GOOGLE_APPLICATION_CREDENTIALS (Service Account JSON) o FIREBASE_STAFF_EMAIL + FIREBASE_STAFF_PASSWORD.'
  );
}

/* --------------------- Codec Firestore Value <-> JS --------------------- */

function fromFsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('timestampValue' in v) return String(v.timestampValue);
  if ('arrayValue' in v) {
    const vals = v.arrayValue?.values || [];
    return vals.map(fromFsValue);
  }
  if ('mapValue' in v) {
    const out = {};
    const fields = v.mapValue?.fields || {};
    for (const [k, val] of Object.entries(fields)) {
      out[k] = fromFsValue(val);
    }
    return out;
  }
  return null;
}

function toFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFsValue) } };
  }
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function docToJs(doc) {
  const out = {};
  const fields = doc?.fields || {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFsValue(v);
  }
  if (doc?.name && !out._docId) {
    out._docId = doc.name.split('/').pop();
  }
  return out;
}

async function fsGetDoc(docPath) {
  const token = await getFirestoreAccessToken();
  const res = await fetch(`${FIRESTORE_BASE}/${docPath}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Firestore GET ${docPath} (${res.status}): ${await res.text()}`);
  return docToJs(await res.json());
}

async function fsListCollection(colName, pageSize = 200) {
  const token = await getFirestoreAccessToken();
  const docs = [];
  let pageToken = '';
  for (let i = 0; i < 10; i++) {
    const qs = new URLSearchParams({ pageSize: String(pageSize) });
    if (pageToken) qs.set('pageToken', pageToken);
    const res = await fetch(`${FIRESTORE_BASE}/${colName}?${qs}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) throw new Error(`Firestore LIST ${colName} (${res.status}): ${await res.text()}`);
    const json = await res.json();
    for (const d of json.documents || []) docs.push(docToJs(d));
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return docs;
}

async function fsPatchDoc(docPath, dataObj, updateMaskFields = null) {
  const token = await getFirestoreAccessToken();
  const fields = {};
  for (const [k, v] of Object.entries(dataObj)) {
    if (v !== undefined && k !== '_docId') fields[k] = toFsValue(v);
  }
  let url = `${FIRESTORE_BASE}/${docPath}`;
  if (Array.isArray(updateMaskFields) && updateMaskFields.length > 0) {
    const qs = new URLSearchParams();
    for (const f of updateMaskFields) qs.append('updateMask.fieldPaths', f);
    url += `?${qs.toString()}`;
  }
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ fields })
  });
  if (!res.ok) throw new Error(`Firestore PATCH ${docPath} (${res.status}): ${await res.text()}`);
  return docToJs(await res.json());
}

/* ------------------------ Utilidades de Dominio ------------------------- */

function normText(s) {
  return String(s || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function toAscii(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeShirtStock(state) {
  const stock = new Map();
  if (state?.snapshotBalances && typeof state.snapshotBalances === 'object') {
    for (const [k, v] of Object.entries(state.snapshotBalances)) {
      const n = Number(v);
      if (Number.isFinite(n) && n !== 0) stock.set(k, n);
    }
  }
  for (const m of state.movements || []) {
    if (!m || m.deleted) continue;
    stock.set(m.key, (stock.get(m.key) || 0) + (Number(m.delta) || 0));
  }
  return stock;
}

function escZpl(s) {
  return toAscii(s).replace(/[\^~]/g, ' ').replace(/\s+/g, ' ').trim();
}

function escTspl(s) {
  return toAscii(s).replace(/"/g, "'").replace(/\\/g, ' ').replace(/\s+/g, ' ').trim();
}

function buildLabelZpl(d) {
  const bc = escZpl(d.trackingNumber || d.folio).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 28) || '00011001';
  const cod =
    d.balance > 0.009
      ? `^FO24,980^GB764,150,150^FS\n^FO44,1004^FR^A0N,30,30^FDCOBRAR AL ENTREGAR (COD):^FS\n^FO44,1048^FR^A0N,62,62^FDL ${d.balance.toFixed(2)}^FS`
      : `^FO24,980^GB764,125,6^FS\n^FO48,1022^A0N,48,48^FDPAGADO 100% - NO COBRAR^FS`;
  return `^XA\n^CI28\n^PW812\n^LL1218\n^FO0,0^GB812,126,126^FS\n^FO28,24^FR^A0N,42,42^FD${escZpl(d.storeName).slice(0, 26)}^FS\n^FO540,28^FR^A0N,36,36^FD${escZpl(d.folio)}^FS\n^FO24,160^A0N,44,44^FD${escZpl(d.recipientName).slice(0, 28)}^FS\n^FO24,220^A0N,30,30^FDTEL: ${escZpl(d.recipientPhone || 'N/D')}^FS\n^FO24,264^A0N,26,26^FD${escZpl(d.recipientAddress).slice(0, 44)}^FS\n^FO24,380^A0N,34,34^FD${escZpl(d.carrier)} | ${escZpl(d.trackingNumber || d.folio)}^FS\n^FO60,460^BY3,2,130^BCN,130,Y,N,N^FD${bc}^FS\n^FO24,650^A0N,28,28^FDUNIDADES: ${d.totalUnits} | TOTAL: L ${d.total.toFixed(2)}^FS\n${cod}\n^PQ1\n^XZ`;
}

function buildLabelTspl(d) {
  const esc = escTspl;
  const bc = esc(d.trackingNumber || d.folio).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 28) || '00011001';
  const lines = [
    'SIZE 100 mm, 150 mm',
    'GAP 3 mm, 0 mm',
    'DIRECTION 1',
    'CLS',
    'BAR 0,0,800,96',
    `TEXT 20,18,"3",0,1,1,"${esc(d.storeName).slice(0, 24)}"`,
    `TEXT 20,56,"2",0,1,1,"${esc(d.folio)}"`,
    'REVERSE 0,0,800,96',
    `TEXT 20,124,"4",0,1,1,"${esc(d.recipientName).slice(0, 24)}"`,
    `TEXT 20,178,"3",0,1,1,"TEL: ${esc(d.recipientPhone || 'N/D')}"`,
    `TEXT 20,224,"2",0,1,1,"${esc(d.recipientAddress).slice(0, 42)}"`,
    `TEXT 20,280,"3",0,1,1,"${esc(d.carrier)} - ${esc(d.trackingNumber || d.folio)}"`,
    `BARCODE 40,340,"128",104,1,0,2,4,"${bc}"`,
    `TEXT 20,510,"2",0,1,1,"UNIDADES: ${d.totalUnits} | TOTAL: L ${d.total.toFixed(2)}"`,
    d.balance > 0.009
      ? `TEXT 20,580,"4",0,1,1,"COD: L ${d.balance.toFixed(2)}"`
      : 'TEXT 20,580,"3",0,1,1,"PAGADO 100% - NO COBRAR"',
    'PRINT 1,1'
  ];
  return lines.join('\r\n') + '\r\n';
}

/* --------------------------- Herramientas MCP --------------------------- */

export const MCP_TOOLS = [
  {
    name: 'get_unified_summary',
    description:
      'Obtiene el resumen en tiempo real del sistema unificado: stock y pedidos de Camisas 3D + productos y ventas de Regalos/Otros Productos POS.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'search_shirt_inventory',
    description: 'Busca existencias de camisas en blanco por marca, color o talla en el módulo Camisas 3D.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Marca, color o talla (ej. negra, blanca, M, L, Gildan)' }
      }
    }
  },
  {
    name: 'list_shirt_orders',
    description: 'Lista pedidos recientes del módulo Camisas 3D con estado, cliente, total, saldo y número de guía.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Opcional: borrador, en_produccion, listo, enviado, entregado, cancelado' },
        limit: { type: 'number', description: 'Máximo de pedidos a retornar (default 20)' }
      }
    }
  },
  {
    name: 'list_pos_products',
    description:
      'Lista o busca Otros Productos / Regalos del Punto de Venta (`pos_products`) — separados del catálogo 3D de camisas.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Filtro opcional por nombre o código/SKU' },
        onlyLowStock: { type: 'boolean', description: 'Si true, retorna solo productos con stock <= minStock' }
      }
    }
  },
  {
    name: 'list_pos_categories',
    description: 'Lista todas las categorías activas del Punto de Venta (`pos_categories`).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'create_pos_product',
    description:
      'Crea un producto nuevo en el inventario de Regalos / Otros Productos (`pos_products`) sin mezclarlo con el Catálogo 3D de Camisas.',
    inputSchema: {
      type: 'object',
      required: ['name', 'price'],
      properties: {
        name: { type: 'string', description: 'Nombre del producto (ej. Taza Mágica 11oz)' },
        code: { type: 'string', description: 'Código o SKU opcional' },
        categoryId: { type: 'string', description: 'ID de categoría de pos_categories (si se omite usa la primera disponible)' },
        price: { type: 'number', description: 'Precio de venta en Lempiras (L)' },
        cost: { type: 'number', description: 'Costo unitario en Lempiras (default 0)' },
        stock: { type: 'number', description: 'Existencia inicial (default 0)' },
        minStock: { type: 'number', description: 'Alerta de stock mínimo (default 5)' },
        isTaxable: { type: 'boolean', description: 'Si grava ISV 15% (default true)' },
        description: { type: 'string', description: 'Descripción opcional' }
      }
    }
  },
  {
    name: 'adjust_pos_stock',
    description: 'Ajusta el stock de un producto POS (`pos_products`) y registra el movimiento en `pos_inventory_history`.',
    inputSchema: {
      type: 'object',
      required: ['productId', 'delta'],
      properties: {
        productId: { type: 'string', description: 'ID del producto en pos_products' },
        delta: { type: 'number', description: 'Cambio de inventario (+10 entrada, -2 salida)' },
        reason: { type: 'string', description: 'Motivo del ajuste' }
      }
    }
  },
  {
    name: 'generate_shipping_label',
    description:
      'Genera el código térmico listo para imprimir (ZPL II para Zebra o TSPL para Xprinter/Munbyn/Rollo) de una guía 4×6" para un pedido de Camisas 3D o una venta POS.',
    inputSchema: {
      type: 'object',
      required: ['folio'],
      properties: {
        folio: { type: 'string', description: 'Folio del pedido (ej. 11001, #00011001 o folio POS)' },
        format: { type: 'string', enum: ['tspl', 'zpl'], description: 'Lenguaje térmico (default tspl)' }
      }
    }
  }
];

export async function executeTool(name, args = {}) {
  if (name === 'get_unified_summary') {
    const [syncDoc, posProducts, posCategories, posSales] = await Promise.all([
      fsGetDoc('cgs_sync/app_state'),
      fsListCollection('pos_products'),
      fsListCollection('pos_categories'),
      fsListCollection('pos_sales')
    ]);
    const state = syncDoc?.payload || {};
    const stockMap = computeShirtStock(state);
    let shirtUnits = 0;
    for (const v of stockMap.values()) if (v > 0) shirtUnits += v;
    const activeShirtOrders = (state.orders || []).filter((o) => !o.deleted && o.status !== 'cancelado');
    const activePosProducts = posProducts.filter((p) => p.active !== false);
    const posUnits = activePosProducts.reduce((a, p) => a + Math.max(0, Number(p.stock) || 0), 0);
    const sarFromShirtsCount = posSales.filter(
      (s) =>
        s.status === 'active' &&
        (String(s.originalQuoteId || '').startsWith('cgs-order:') || Boolean(s.shippingDetails?.cgsOrderId))
    ).length;
    const purePosSalesCount = posSales.filter(
      (s) =>
        s.status === 'active' &&
        !String(s.originalQuoteId || '').startsWith('cgs-order:') &&
        !s.shippingDetails?.cgsOrderId
    ).length;
    return {
      projectId: PROJECT_ID,
      authMode: cachedAuth.mode,
      camisas3D: {
        marcas: (state.brands || []).filter((b) => !b.deleted).length,
        colores: (state.colors || []).filter((c) => !c.deleted).length,
        unidadesEnStock: shirtUnits,
        pedidosActivos: activeShirtOrders.length,
        facturasSarEmitidasDesdeCamisas: sarFromShirtsCount,
        diseñosCatalogo3D: (state.catalogDesigns || []).filter((d) => !d.deleted).length,
        ultimaActualizacion: syncDoc?.updated_at || null
      },
      regalosYOtroInventarioPOS: {
        categorias: posCategories.length,
        productosRegistrados: activePosProducts.length,
        unidadesTotalesPOS: posUnits,
        ventasPropiasPOS: purePosSalesCount,
        facturasSarTotalesEnLibro: posSales.filter((s) => s.status === 'active' && s.documentType === 'FACTURA').length
      }
    };
  }

  if (name === 'search_shirt_inventory') {
    const syncDoc = await fsGetDoc('cgs_sync/app_state');
    const state = syncDoc?.payload || {};
    const stockMap = computeShirtStock(state);
    const q = normText(args.query || '');
    const brands = new Map((state.brands || []).filter((b) => !b.deleted).map((b) => [b.id, b]));
    const colors = (state.colors || []).filter((c) => !c.deleted);
    const sizes = state.settings?.sizes || ['XS', 'S', 'M', 'L', 'XL', '2XL'];
    const rows = [];
    for (const col of colors) {
      const brand = brands.get(col.brandId);
      if (!brand) continue;
      for (const sz of sizes) {
        const qty = stockMap.get(`${brand.id}|${col.id}|${sz}`) || 0;
        const hay = normText(`${brand.name} ${col.name} ${col.code || ''} ${sz}`);
        if (!q || hay.includes(q)) {
          rows.push({ brand: brand.name, color: col.name, size: sz, stock: qty });
        }
      }
    }
    return { totalMatches: rows.length, items: rows.slice(0, 100) };
  }

  if (name === 'list_shirt_orders') {
    const syncDoc = await fsGetDoc('cgs_sync/app_state');
    const state = syncDoc?.payload || {};
    const status = args.status ? String(args.status).trim() : '';
    const limit = Math.max(1, Math.min(100, Number(args.limit) || 20));
    const orders = (state.orders || [])
      .filter((o) => !o.deleted && (!status || o.status === status))
      .sort((a, b) => (b.folio || 0) - (a.folio || 0))
      .slice(0, limit)
      .map((o) => ({
        id: o.id,
        folio: `#${String(o.folio || 0).padStart(8, '0')}`,
        status: o.status,
        customer: o.shipTo?.name || 'Cliente',
        phone: o.shipTo?.phone || '',
        address: o.shipTo?.address || '',
        carrier: o.carrier || '',
        trackingNumber: o.trackingNumber || '',
        totalHNL: Number(((o.total || 0) / 100).toFixed(2)),
        balanceHNL: Number(((o.balance || 0) / 100).toFixed(2)),
        units: (o.items || []).reduce((acc, it) => acc + (Number(it.qty) || 0), 0)
      }));
    return { count: orders.length, orders };
  }

  if (name === 'list_pos_products') {
    const [products, categories] = await Promise.all([
      fsListCollection('pos_products'),
      fsListCollection('pos_categories')
    ]);
    const catMap = new Map(categories.map((c) => [c.id || c._docId, c.name]));
    const q = normText(args.query || '');
    const filtered = products
      .filter((p) => p.active !== false)
      .filter((p) => {
        if (args.onlyLowStock && (Number(p.stock) || 0) > (Number(p.minStock) || 0)) return false;
        if (!q) return true;
        return normText(`${p.name} ${p.code} ${p.description || ''} ${catMap.get(p.categoryId) || ''}`).includes(q);
      })
      .map((p) => ({
        id: p.id || p._docId,
        code: p.code,
        name: p.name,
        category: catMap.get(p.categoryId) || p.categoryId,
        priceHNL: Number(p.price || 0),
        costHNL: Number(p.cost || 0),
        stock: Number(p.stock || 0),
        minStock: Number(p.minStock || 0),
        isTaxable: Boolean(p.isTaxable)
      }));
    return { count: filtered.length, products: filtered.slice(0, 150) };
  }

  if (name === 'list_pos_categories') {
    const cats = await fsListCollection('pos_categories');
    return {
      count: cats.length,
      categories: cats.map((c) => ({ id: c.id || c._docId, name: c.name, color: c.color, icon: c.icon }))
    };
  }

  if (name === 'create_pos_product') {
    const nameStr = String(args.name || '').trim();
    if (!nameStr) throw new Error('name es requerido');
    const priceNum = Number(args.price);
    if (!Number.isFinite(priceNum) || priceNum < 0) throw new Error('price debe ser un número >= 0');

    let catId = String(args.categoryId || '').trim();
    if (!catId) {
      const cats = await fsListCollection('pos_categories');
      catId = cats[0]?.id || cats[0]?._docId || 'general';
    }
    const id = `prod-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const code = String(args.code || `PRD-${String(Date.now()).slice(-6)}`).trim();
    const docData = {
      id,
      code,
      name: nameStr.slice(0, 200),
      description: String(args.description || '').slice(0, 2000),
      categoryId: catId,
      price: priceNum,
      cost: Math.max(0, Number(args.cost) || 0),
      stock: Number.isFinite(Number(args.stock)) ? Number(args.stock) : 0,
      minStock: Math.max(0, Number(args.minStock) || 5),
      enableLowStockAlert: true,
      isTaxable: args.isTaxable !== undefined ? Boolean(args.isTaxable) : true,
      active: true,
      type: 'standalone',
      showInCatalog: false,
      updatedAt: new Date().toISOString()
    };
    await fsPatchDoc(`pos_products/${id}`, docData);
    return { created: true, product: docData };
  }

  if (name === 'adjust_pos_stock') {
    const productId = String(args.productId || '').trim();
    const delta = Number(args.delta);
    if (!productId || !/^[A-Za-z0-9_-]{1,128}$/.test(productId)) {
      throw new Error('productId inválido (solo letras, números, guiones y guion bajo)');
    }
    if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 100000) {
      throw new Error('delta debe ser un número finito distinto de 0');
    }
    const prod = await fsGetDoc(`pos_products/${productId}`);
    if (!prod) throw new Error(`Producto POS no encontrado: ${productId}`);
    const prevStock = Number(prod.stock) || 0;
    const newStock = prevStock + delta;
    const nowIso = new Date().toISOString();
    await fsPatchDoc(`pos_products/${productId}`, { stock: newStock, updatedAt: nowIso }, ['stock', 'updatedAt']);

    const moveId = `mov-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    await fsPatchDoc(`pos_inventory_history/${moveId}`, {
      id: moveId,
      productId,
      date: nowIso,
      type: delta > 0 ? 'PURCHASE' : 'ADJUSTMENT',
      quantity: delta,
      previousStock: prevStock,
      newStock,
      reason: String(args.reason || 'Ajuste vía Agente MCP 2.1').slice(0, 400),
      userId: 'mcp-agent',
      updatedAt: nowIso
    });
    return { updated: true, productId, previousStock: prevStock, newStock, moveId };
  }

  if (name === 'generate_shipping_label') {
    const rawFolio = String(args.folio || '').trim();
    const numOnly = rawFolio.replace(/\D/g, '');
    const fmt = args.format === 'zpl' ? 'zpl' : 'tspl';

    const syncDoc = await fsGetDoc('cgs_sync/app_state');
    const state = syncDoc?.payload || {};
    const shirtOrder = (state.orders || []).find(
      (o) => !o.deleted && (String(o.folio) === String(Number(numOnly)) || `#${String(o.folio).padStart(8, '0')}` === rawFolio)
    );

    let labelData = null;
    if (shirtOrder) {
      labelData = {
        storeName: state.settings?.storeName || 'Creativos Gift Shop',
        folio: `#${String(shirtOrder.folio).padStart(8, '0')}`,
        recipientName: shirtOrder.shipTo?.name || 'Cliente',
        recipientPhone: shirtOrder.shipTo?.phone || '',
        recipientAddress: shirtOrder.shipTo?.address || 'Entrega en tienda',
        carrier: shirtOrder.carrier || 'Envio Directo',
        trackingNumber: shirtOrder.trackingNumber || '',
        totalUnits: (shirtOrder.items || []).reduce((a, it) => a + (Number(it.qty) || 0), 0) || 1,
        total: (Number(shirtOrder.total) || 0) / 100,
        balance: Math.max(0, (Number(shirtOrder.balance) || 0) / 100)
      };
    } else {
      const sales = await fsListCollection('pos_sales');
      const sale = sales.find(
        (s) => normText(s.folio) === normText(rawFolio) || normText(s.id) === normText(rawFolio)
      );
      if (sale) {
        labelData = {
          storeName: 'Creativos Gift Shop',
          folio: String(sale.folio || sale.id),
          recipientName: sale.customerName || 'Consumidor Final',
          recipientPhone: sale.shippingDetails?.phone || '',
          recipientAddress: sale.shippingDetails?.address || 'Entrega en tienda',
          carrier: sale.shippingDetails?.company || 'Envio',
          trackingNumber: sale.shippingDetails?.trackingNumber || '',
          totalUnits: (sale.items || []).reduce((a, it) => a + (Number(it.quantity) || 1), 0) || 1,
          total: Number(sale.total) || 0,
          balance: Math.max(0, Number(sale.balance) || 0)
        };
      }
    }

    if (!labelData) throw new Error(`No se encontró ningún pedido con folio "${rawFolio}"`);
    return {
      format: fmt,
      paperSize: '4x6 inches (100x150mm)',
      label: labelData,
      rawCommands: fmt === 'zpl' ? buildLabelZpl(labelData) : buildLabelTspl(labelData)
    };
  }

  throw new Error(`Herramienta MCP desconocida: ${name}`);
}

/* ------------------------ Protocolo JSON-RPC MCP ------------------------ */

export async function handleJsonRpc(msg) {
  const id = msg?.id ?? null;
  const method = msg?.method;
  const params = msg?.params || {};

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'creativos-unified-pos-mcp', version: '2.1.0' }
        }
      };
    }
    if (method === 'notifications/initialized' || method === 'ping') {
      return id !== null ? { jsonrpc: '2.0', id, result: {} } : null;
    }
    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
    }
    if (method === 'tools/call') {
      const data = await executeTool(params.name, params.arguments || {});
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }]
        }
      };
    }
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Método no soportado: ${method}` }
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32000, message: err?.message || String(err) }
    };
  }
}

/* --------------------- Transporte HTTP + SSE + Stdio -------------------- */

const ALLOWED_ORIGINS = new Set(
  (
    process.env.MCP_ALLOWED_ORIGINS ||
    'https://creativos-t-shirt.web.app,https://creativos-t-shirt.firebaseapp.com,http://localhost:5173,http://127.0.0.1:5173'
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);
const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB

function startHttpServer(port, expectedToken) {
  const sseClients = new Map();

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const origin = String(req.headers.origin || '').trim();
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-MCP-Token, X-API-Key');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (urlObj.pathname === '/health' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, server: 'creativos-unified-pos-mcp', version: '2.1.0', projectId: PROJECT_ID }));
      return;
    }

    const provided = extractRequestToken(req, urlObj);
    if (!verifyMcpToken(provided, expectedToken)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized: Bearer token inválido o ausente' }));
      return;
    }

    if (urlObj.pathname === '/sse' && req.method === 'GET') {
      const sessionId = crypto.randomBytes(12).toString('hex');
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      });
      sseClients.set(sessionId, res);
      res.write(`event: endpoint\ndata: /messages?sessionId=${sessionId}\n\n`);
      req.on('close', () => sseClients.delete(sessionId));
      return;
    }

    if ((urlObj.pathname === '/mcp' || urlObj.pathname === '/messages') && req.method === 'POST') {
      const chunks = [];
      let totalBytes = 0;
      for await (const chunk of req) {
        totalBytes += chunk.length;
        if (totalBytes > MAX_BODY_BYTES) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Payload too large (max 1 MiB)' }));
          return;
        }
        chunks.push(chunk);
      }
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON body' }));
        return;
      }
      const rpcResp = await handleJsonRpc(body);
      const sessionId = urlObj.searchParams.get('sessionId');
      if (urlObj.pathname === '/messages' && sessionId && sseClients.has(sessionId)) {
        if (rpcResp) {
          sseClients.get(sessionId).write(`event: message\ndata: ${JSON.stringify(rpcResp)}\n\n`);
        }
        res.writeHead(202);
        res.end();
        return;
      }
      if (!rpcResp) {
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(rpcResp));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  });

  server.listen(port, '127.0.0.1', () => {
    console.error(`[MCP 2.1] Creativos Unified POS escuchando en http://127.0.0.1:${port}/mcp (y /sse)`);
  });
}

function startStdioServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed);
      const resp = await handleJsonRpc(msg);
      if (resp) process.stdout.write(`${JSON.stringify(resp)}\n`);
    } catch (err) {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: String(err) } })}\n`
      );
    }
  });
}

/* ------------------------------- CLI Entry ------------------------------ */

const isDirectCli =
  Boolean(process.argv[1]) &&
  path.basename(process.argv[1]) === 'server.mjs' &&
  path.basename(__filename) === 'server.mjs';
if (isDirectCli) {
  const argv = process.argv.slice(2);
  if (argv.includes('--print-token')) {
    console.log(getOrCreateMcpToken({ rotate: false }));
    process.exit(0);
  }
  if (argv.includes('--rotate-token')) {
    console.log(getOrCreateMcpToken({ rotate: true }));
    process.exit(0);
  }
  if (argv.includes('--http')) {
    const portIdx = argv.indexOf('--port');
    const port = portIdx >= 0 ? Number(argv[portIdx + 1]) || 8788 : Number(process.env.PORT) || 8788;
    const token = getOrCreateMcpToken({ rotate: false });
    startHttpServer(port, token);
  } else {
    startStdioServer();
  }
}
