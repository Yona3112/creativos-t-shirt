#!/usr/bin/env node
/**
 * MCP Server 2.0 (Model Context Protocol) para Creativos T-Shirt POS
 *
 * Modos soportados:
 * 1) Local stdio (Claude Desktop, Cursor, Antigravity, Gemini CLI):
 *      node mcp/server.mjs
 * 2) Remoto HTTP / Streamable HTTP + SSE con autenticación por Token Bearer
 *    (ChatGPT/OpenAI, n8n, Make, GenSpark, bots de WhatsApp, ElevenLabs):
 *      node mcp/server.mjs --http          (puerto 8787 por defecto, o PORT=8787)
 * 3) Gestión de Token MCP:
 *      node mcp/server.mjs --print-token   (muestra tu token actual o lo crea)
 *      node mcp/server.mjs --rotate-token  (genera un nuevo token seguro)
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

const DEFAULT_FIREBASE_CONFIG = {
  apiKey: process.env.VITE_FIREBASE_API_KEY || 'AIzaSyDvEMiRNipixAZboMKxUYkKu_lGq9nzkcM',
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN || 'creativos-t-shirt.firebaseapp.com',
  projectId: process.env.VITE_FIREBASE_PROJECT_ID || 'creativos-t-shirt',
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET || 'creativos-t-shirt.firebasestorage.app',
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '1065069374241',
  appId: process.env.VITE_FIREBASE_APP_ID || '1:1065069374241:web:cc9d56b971738ba316ac60'
};

/* ------------------------- Gestión de Token MCP ------------------------- */

export function generateMcpToken() {
  return `cgs_mcp_${crypto.randomBytes(24).toString('hex')}`;
}

export function getOrCreateMcpToken({ rotate = false } = {}) {
  const envToken = (process.env.MCP_TOKEN || '').trim();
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
  const headerToken = req.headers['x-mcp-token'] || req.headers['x-api-key'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const queryToken = urlObj.searchParams.get('token');
  if (queryToken && queryToken.trim()) {
    return queryToken.trim();
  }
  return '';
}

/* ------------------------ Utilidades de Dominio POS --------------------- */

function normText(s) {
  return String(s || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function asciiClean(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function uid() {
  return `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function dayKey(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function folioLabel(n) {
  return `#${String(n || 0).padStart(8, '0')}`;
}

function vkey(brandId, colorId, size) {
  return `${brandId}|${colorId}|${String(size || '').trim().toUpperCase()}`;
}

function skuOf(brand, color, size) {
  return `${brand?.code || 'XX'}-${color?.code || 'XXX'}-${String(size || '').trim().toUpperCase()}`;
}

function computeStockMap(state) {
  const deadEntries = new Set(
    (state.stockEntries || []).filter((e) => e && e.deleted).map((e) => e.id)
  );
  const readyOrderIds = new Set(
    (state.readyMadeStock || []).filter((r) => r && r.orderId).map((r) => r.orderId)
  );
  const deadOrders = new Set(
    (state.orders || [])
      .filter((o) => o && o.deleted && !readyOrderIds.has(o.id))
      .map((o) => o.id)
  );

  const stock = new Map();
  for (const m of state.movements || []) {
    if (!m || !m.key) continue;
    if (m.entryId && deadEntries.has(m.entryId)) continue;
    if (m.orderId && deadOrders.has(m.orderId)) continue;
    stock.set(m.key, (stock.get(m.key) || 0) + (Number(m.delta) || 0));
  }
  return stock;
}

const STATUS_ALIAS = {
  all: 'all',
  todos: 'all',
  por_cobrar: 'por_cobrar',
  borrador: 'borrador',
  draft: 'borrador',
  pending: 'borrador',
  en_produccion: 'en_produccion',
  produccion: 'en_produccion',
  production: 'en_produccion',
  enviado: 'enviado',
  ready: 'enviado',
  shipped: 'enviado',
  entregado: 'entregado',
  delivered: 'entregado',
  cancelado: 'cancelado',
  cancelled: 'cancelado',
  canceled: 'cancelado'
};

function resolveStatus(raw, fallback = 'en_produccion') {
  if (!raw) return fallback;
  const k = normText(raw).replace(/\s+/g, '_');
  return STATUS_ALIAS[k] || fallback;
}

function nextEntryFolio(state, kind = 'ingreso') {
  const prefix = kind === 'ingreso' ? 'ING' : 'CUA';
  const re = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  let maxN = 0;
  for (const e of state.stockEntries || []) {
    if (!e || e.kind !== kind) continue;
    const m = re.exec(e.folio || '');
    if (m) maxN = Math.max(maxN, Number(m[1]) || 0);
  }
  const count = (state.stockEntries || []).filter((e) => e && e.kind === kind).length;
  return `${prefix}-${String(Math.max(maxN, count) + 1).padStart(4, '0')}`;
}

export function buildOrderZpl(order, settings = {}) {
  const store = asciiClean(settings.storeName || 'Creativos Gift Shop').slice(0, 34);
  const storeSub = asciiClean(
    [settings.storeCity, settings.storePhone].filter(Boolean).join(' - ')
  ).slice(0, 48);
  const folio = folioLabel(order.folio);
  const recipient = asciiClean(order.shipTo?.name || 'Cliente').slice(0, 32);
  const phone = asciiClean(order.shipTo?.phone || 'Sin telefono').slice(0, 26);
  const addr = asciiClean(order.shipTo?.address || 'Entrega en tienda').slice(0, 140);
  const carrier = asciiClean(order.carrier || 'Envio Directo').slice(0, 22);
  const tracking = asciiClean(order.trackingNumber || String(order.folio).padStart(8, '0')).slice(0, 28);
  const units = (order.items || []).reduce((s, i) => s + (Number(i.qty) || 0), 0);
  const work = asciiClean(order.workType || 'Camisa').slice(0, 24);
  const balanceLps = ((Number(order.balance) || 0) / 100).toFixed(2);
  const hasBalance = (Number(order.balance) || 0) > 0;

  return [
    '^XA',
    '^CI28',
    '^PW812',
    '^LL1218',
    '^LH0,0',
    '^FO0,0^GB812,130,130^FS',
    `^FO32,26^FR^CF0,38^FD${store}^FS`,
    `^FO32,76^FR^CF0,24^FD${storeSub}^FS`,
    `^FO550,36^FR^CF0,40^FD${folio}^FS`,
    '^FO32,158^CF0,24^FDDESTINATARIO^FS',
    `^FO32,192^CF0,44^FD${recipient}^FS`,
    `^FO32,248^CF0,32^FDTel: ${phone}^FS`,
    `^FO32,294^CF0,28^FB748,4,6,L,0^FD${addr}^FS`,
    '^FO32,430^GB748,3,3^FS',
    '^FO32,454^CF0,22^FDTRANSPORTISTA^FS',
    '^FO420,454^CF0,22^FDNUMERO DE GUIA^FS',
    `^FO32,484^CF0,34^FD${carrier}^FS`,
    `^FO420,484^CF0,34^FD${tracking}^FS`,
    '^FO60,546^BY3,2,130^BCN,130,Y,N,N',
    `^FD${tracking}^FS`,
    '^FO32,728^GB748,3,3^FS',
    `^FO32,754^CF0,28^FDPrendas: ${units}   |   Trabajo: ${work}^FS`,
    hasBalance
      ? [
          '^FO32,816^GB748,150,150^FS',
          '^FO56,842^FR^CF0,28^FDCOBRAR AL ENTREGAR (COD)^FS',
          `^FO56,886^FR^CF0,58^FDL ${balanceLps}^FS`
        ].join('\n')
      : [
          '^FO32,816^GB748,120,6^FS',
          '^FO56,856^CF0,48^FDPAGADO 100% (L 0.00)^FS'
        ].join('\n'),
    '^XZ'
  ].join('\n');
}

export function buildOrderTspl(order, settings = {}) {
  const store = asciiClean(settings.storeName || 'Creativos Gift Shop').slice(0, 32).replace(/"/g, "'");
  const folio = folioLabel(order.folio);
  const recipient = asciiClean(order.shipTo?.name || 'Cliente').slice(0, 30).replace(/"/g, "'");
  const phone = asciiClean(order.shipTo?.phone || 'Sin telefono').slice(0, 24).replace(/"/g, "'");
  const addr1 = asciiClean(order.shipTo?.address || 'Entrega en tienda').slice(0, 42).replace(/"/g, "'");
  const addr2 = asciiClean(order.shipTo?.address || '').slice(42, 84).replace(/"/g, "'");
  const carrier = asciiClean(order.carrier || 'Envio Directo').slice(0, 20).replace(/"/g, "'");
  const tracking = asciiClean(order.trackingNumber || String(order.folio).padStart(8, '0')).slice(0, 26).replace(/"/g, "'");
  const units = (order.items || []).reduce((s, i) => s + (Number(i.qty) || 0), 0);
  const balanceLps = ((Number(order.balance) || 0) / 100).toFixed(2);
  const hasBalance = (Number(order.balance) || 0) > 0;

  const lines = [
    'SIZE 100 mm, 150 mm',
    'GAP 2 mm, 0 mm',
    'DIRECTION 1',
    'CLS',
    'BAR 24, 24, 752, 96',
    `TEXT 40, 44, "3", 0, 1, 1, "${store}"`,
    `TEXT 540, 44, "4", 0, 1, 1, "${folio}"`,
    'REVERSE 24, 24, 752, 96',
    'TEXT 32, 144, "2", 0, 1, 1, "DESTINATARIO:"',
    `TEXT 32, 178, "4", 0, 1, 1, "${recipient}"`,
    `TEXT 32, 232, "3", 0, 1, 1, "Tel: ${phone}"`,
    `TEXT 32, 276, "2", 0, 1, 1, "${addr1}"`
  ];
  if (addr2) lines.push(`TEXT 32, 308, "2", 0, 1, 1, "${addr2}"`);
  lines.push(
    'BAR 32, 356, 736, 3',
    `TEXT 32, 378, "3", 0, 1, 1, "Transp: ${carrier}"`,
    `TEXT 32, 420, "3", 0, 1, 1, "Guia: ${tracking}"`,
    `BARCODE 64, 476, "128", 120, 1, 0, 3, 3, "${tracking}"`,
    'BAR 32, 650, 736, 3',
    `TEXT 32, 676, "3", 0, 1, 1, "Prendas: ${units}"`
  );
  if (hasBalance) {
    lines.push(
      'BOX 32, 736, 768, 880, 6',
      'TEXT 56, 760, "3", 0, 1, 1, "COBRAR AL ENTREGAR (COD):"',
      `TEXT 56, 806, "4", 0, 1, 1, "L ${balanceLps}"`
    );
  } else {
    lines.push(
      'BOX 32, 736, 768, 850, 4',
      'TEXT 56, 776, "4", 0, 1, 1, "PAGADO 100%"'
    );
  }
  lines.push('PRINT 1,1', '');
  return lines.join('\r\n');
}

/* -------------------------- Conexión a Firestore ------------------------ */

let cachedFirestore = null;

async function getFirestoreSdk() {
  if (cachedFirestore) return cachedFirestore;
  const [{ initializeApp, getApps, getApp }, { getFirestore, doc, getDoc, setDoc }] =
    await Promise.all([import('firebase/app'), import('firebase/firestore')]);
  const app = getApps().length > 0 ? getApp() : initializeApp(DEFAULT_FIREBASE_CONFIG);
  cachedFirestore = { fsDb: getFirestore(app), doc, getDoc, setDoc };
  return cachedFirestore;
}

async function fetchRemoteState() {
  const { fsDb, doc, getDoc } = await getFirestoreSdk();
  const snap = await getDoc(doc(fsDb, 'cgs_sync', 'app_state'));
  if (!snap.exists()) {
    throw new Error('No se encontró el documento cgs_sync/app_state en Firestore');
  }
  const data = snap.data();
  if (!data?.payload) {
    throw new Error('El documento app_state no contiene payload válido');
  }
  return data.payload;
}

async function saveRemoteState(state) {
  const { fsDb, doc, setDoc } = await getFirestoreSdk();
  const nowIso = new Date().toISOString();
  const rawPayload = {
    version: 1,
    settings: state.settings || {},
    brands: Array.isArray(state.brands) ? state.brands : [],
    colors: Array.isArray(state.colors) ? state.colors : [],
    customers: Array.isArray(state.customers) ? state.customers : [],
    orders: Array.isArray(state.orders) ? state.orders : [],
    movements: Array.isArray(state.movements) ? state.movements : [],
    ...(Array.isArray(state.catalogDesigns) ? { catalogDesigns: state.catalogDesigns } : {}),
    ...(Array.isArray(state.readyMadeStock) ? { readyMadeStock: state.readyMadeStock } : {}),
    ...(Array.isArray(state.stockEntries) ? { stockEntries: state.stockEntries } : {}),
    ...(Array.isArray(state.products) ? { products: state.products } : {}),
    _by: 'mcp-agent-server',
    _at: Date.now()
  };
  const payload = JSON.parse(JSON.stringify(rawPayload));
  await setDoc(doc(fsDb, 'cgs_sync', 'app_state'), {
    payload,
    updated_at: nowIso
  });
  return true;
}

/* --------------------- Definición de Herramientas MCP ------------------- */

export const TOOLS = [
  {
    name: 'get_inventory',
    description:
      'Consulta en tiempo real el inventario de camisas (calculado desde movimientos reales del POS), incluyendo bajo pedido en negativo, prendas ya estampadas y resumen de otros productos.',
    inputSchema: {
      type: 'object',
      properties: {
        brandName: { type: 'string', description: 'Filtrar por marca (opcional)' },
        colorName: { type: 'string', description: 'Filtrar por color (opcional, ej: Negro, Blanco)' },
        size: { type: 'string', description: 'Filtrar por talla (opcional, ej: S, M, L, XL, 2XL)' },
        onlyAvailable: { type: 'boolean', description: 'Si es true, devuelve solo variantes con stock > 0' }
      }
    }
  },
  {
    name: 'list_products',
    description:
      'Lista los Otros Productos del inventario general (gorras, tazas, termos, sudaderas, regalos) separados de las camisetas 3D.',
    inputSchema: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Filtrar por categoría (ej: Gorras, Tazas y Termos, Regalos)' },
        query: { type: 'string', description: 'Buscar por nombre, código SKU o variante' },
        onlyInStock: { type: 'boolean', description: 'Si es true, devuelve solo productos con stock > 0' }
      }
    }
  },
  {
    name: 'adjust_product_stock',
    description:
      'Ajusta el inventario de un producto general (gorra, taza, termo, regalo) sumando o restando existencias por ID, código SKU o nombre.',
    inputSchema: {
      type: 'object',
      properties: {
        productIdOrCode: { type: 'string', description: 'ID, código SKU (ej: GOR-01) o nombre del producto' },
        deltaQty: { type: 'number', description: 'Cantidad entera a sumar (positivo) o restar (negativo)' }
      },
      required: ['productIdOrCode', 'deltaQty']
    }
  },
  {
    name: 'list_designs',
    description: 'Lista los diseños activos del catálogo (código D-XXX, campaña, nombre y lado de estampado).',
    inputSchema: {
      type: 'object',
      properties: {
        campaign: { type: 'string', description: 'Filtrar por campaña (ej: Ranchero, Turístico, Cristiana)' }
      }
    }
  },
  {
    name: 'adjust_stock',
    description:
      'Registra un ingreso de mercadería (lote ING-XXXX) o un ajuste/merma de inventario compatible con la sincronización multi-dispositivo del POS.',
    inputSchema: {
      type: 'object',
      properties: {
        brandName: { type: 'string', description: 'Nombre de la marca (opcional si solo hay una activa)' },
        colorName: { type: 'string', description: 'Nombre del color (ej: Negro, Blanco, Arena)' },
        size: { type: 'string', description: 'Talla (ej: S, M, L, XL, 2XL)' },
        deltaQty: { type: 'number', description: 'Cantidad a sumar (positiva para ingreso) o restar (negativa para merma/ajuste)' },
        reason: { type: 'string', description: 'Motivo o nota del movimiento (ej: Compra lote proveedor, Merma taller)' }
      },
      required: ['colorName', 'size', 'deltaQty']
    }
  },
  {
    name: 'list_orders',
    description:
      'Lista pedidos del POS con su folio (#00011001), cliente, teléfono, saldo COD, transportista, guía y prendas.',
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          description:
            'Estado a filtrar: all, borrador, en_produccion, enviado, entregado, cancelado, por_cobrar (también acepta pending, production, shipped, delivered, cancelled)'
        },
        query: { type: 'string', description: 'Buscar por folio, nombre de cliente, teléfono o número de guía' },
        limit: { type: 'number', description: 'Límite máximo de pedidos a devolver (por defecto 20)' }
      }
    }
  },
  {
    name: 'create_order',
    description:
      'Crea un pedido oficial en el POS con folio consecutivo, descuento automático en movimientos de inventario y cálculo de saldo COD.',
    inputSchema: {
      type: 'object',
      properties: {
        customerName: { type: 'string', description: 'Nombre del cliente (o Consumidor Final)' },
        customerPhone: { type: 'string', description: 'Teléfono / WhatsApp del cliente (mín. 8 dígitos)' },
        customerAddress: { type: 'string', description: 'Dirección completa de entrega' },
        brandName: { type: 'string', description: 'Marca de camisa (opcional, usa la principal activa)' },
        colorName: { type: 'string', description: 'Color de la camisa (ej: Negro, Blanco)' },
        size: { type: 'string', description: 'Talla (ej: S, M, L, XL, 2XL)' },
        qty: { type: 'number', description: 'Cantidad de unidades' },
        isCustom: { type: 'boolean', description: 'True para camisa estampada DTF (L 350), False para camisa lisa (L 300)' },
        designCodeOrName: { type: 'string', description: 'Código (ej: D-001) o nombre del diseño del catálogo' },
        placement: { type: 'string', enum: ['back', 'center', 'pocket', 'full'], description: 'Ubicación del diseño (por defecto back)' },
        includeShipping: { type: 'boolean', description: 'True si se suma la tarifa de envío estándar configurada en la tienda' },
        paidInFull: { type: 'boolean', description: 'True si ya está pagado al 100%; False (por defecto) si queda pendiente de cobro / COD' },
        paymentMethod: { type: 'string', description: 'Método de pago (ej: Efectivo, Transferencia BAC, Pago Pendiente en Tienda)' },
        carrier: { type: 'string', description: 'Transportista asignado (ej: Boxful, Cargo Expreso)' },
        notes: { type: 'string', description: 'Notas de taller o entrega' },
        asDraft: { type: 'boolean', description: 'Si es true, lo guarda como borrador sin descontar stock todavía' }
      },
      required: ['customerName', 'colorName', 'size', 'qty']
    }
  },
  {
    name: 'update_order_status',
    description:
      'Actualiza el estado de un pedido (por ID o número de folio), registra transportista/número de guía y reconcilia stock si se cancela.',
    inputSchema: {
      type: 'object',
      properties: {
        orderIdOrFolio: { type: 'string', description: 'ID del pedido o número de folio (ej: "11005" o "#00011005")' },
        newStatus: {
          type: 'string',
          description: 'Nuevo estado: borrador, en_produccion, enviado, entregado, cancelado'
        },
        carrier: { type: 'string', description: 'Transportista (ej: Boxful, Cargo Expreso)' },
        trackingNumber: { type: 'string', description: 'Número de guía de envío (requerido antes de marcar entregado)' },
        trackingUrl: { type: 'string', description: 'URL de rastreo opcional' }
      },
      required: ['orderIdOrFolio', 'newStatus']
    }
  },
  {
    name: 'generate_shipping_label',
    description:
      'Genera el código nativo de etiqueta térmica 4x6" (ZPL II para Zebra/Munbyn o TSPL para Xprinter/TSC) listo para enviar a una impresora de guías.',
    inputSchema: {
      type: 'object',
      properties: {
        orderIdOrFolio: { type: 'string', description: 'ID del pedido o número de folio (ej: "11005" o "#00011005")' },
        format: { type: 'string', enum: ['zpl', 'tspl', 'both'], description: 'Lenguaje térmico deseado (por defecto both)' }
      },
      required: ['orderIdOrFolio']
    }
  },
  {
    name: 'update_prices',
    description: 'Actualiza los precios base (Camisa Lisa, Personalizada DTF y Envío) en toda la tienda y catálogo.',
    inputSchema: {
      type: 'object',
      properties: {
        priceNormalLempiras: { type: 'number', description: 'Precio Camisa Lisa en Lempiras (ej: 300)' },
        priceCustomLempiras: { type: 'number', description: 'Precio Camisa Personalizada en Lempiras (ej: 350)' },
        shippingLempiras: { type: 'number', description: 'Tarifa estándar de envío en Lempiras (ej: 110)' },
        priceNormal: { type: 'number', description: 'Alternativa en centavos (ej: 30000)' },
        priceCustom: { type: 'number', description: 'Alternativa en centavos (ej: 35000)' }
      }
    }
  }
];

function findOrder(state, idOrFolio) {
  const raw = String(idOrFolio || '').trim();
  if (!raw) return null;
  const cleanDigits = raw.replace(/^#0*/, '');
  const asNum = Number(cleanDigits);
  return (
    (state.orders || []).find(
      (o) =>
        !o.deleted &&
        (o.id === raw ||
          folioLabel(o.folio).toLowerCase() === raw.toLowerCase() ||
          (Number.isFinite(asNum) && asNum > 0 && o.folio === asNum))
    ) || null
  );
}

/**
 * Ejecuta una herramienta MCP sobre un objeto `state` en memoria.
 * Devuelve `{ result, mutated }` para facilitar pruebas unitarias sin red y persistencia atómica.
 */
export function executeToolOnState(state, name, args = {}) {
  const sizes =
    Array.isArray(state.settings?.sizes) && state.settings.sizes.length > 0
      ? state.settings.sizes
      : ['S', 'M', 'L', 'XL'];
  const lowThreshold = state.settings?.lowStock || 10;

  if (name === 'get_inventory') {
    const brands = (state.brands || []).filter((b) => b && !b.deleted);
    const colors = (state.colors || []).filter((c) => c && !c.deleted);
    const stockMap = computeStockMap(state);
    const rows = [];

    for (const b of brands) {
      if (args.brandName && !normText(b.name).includes(normText(args.brandName))) continue;
      const bColors = colors.filter((c) => c.brandId === b.id);
      for (const c of bColors) {
        if (args.colorName && !normText(c.name).includes(normText(args.colorName))) continue;
        for (const sz of sizes) {
          if (args.size && sz.toUpperCase() !== String(args.size).trim().toUpperCase()) continue;
          const count = stockMap.get(vkey(b.id, c.id, sz)) || 0;
          if (args.onlyAvailable && count <= 0) continue;
          rows.push({
            marca: b.name,
            color: c.name,
            hex: c.hex,
            talla: sz,
            sku: skuOf(b, c, sz),
            existencias: count,
            estado:
              count < 0
                ? `Por cubrir (${count})`
                : count === 0
                ? 'Agotado (0)'
                : count <= lowThreshold
                ? `Stock bajo (${count})`
                : 'Disponible'
          });
        }
      }
    }

    const readyMade = (state.readyMadeStock || [])
      .filter((r) => r && !r.deleted && r.qty > 0)
      .map((r) => ({
        id: r.id,
        marca: r.brandName,
        color: r.colorName,
        talla: r.size,
        diseno: r.designName,
        codigoDiseno: r.designCode || null,
        precioLempiras: (r.price || 0) / 100,
        cantidad: r.qty
      }));

    const otrosProductos = (state.products || [])
      .filter((p) => p && !p.deleted)
      .map((p) => ({
        id: p.id,
        sku: p.code,
        nombre: p.name,
        categoria: p.category,
        variante: p.variant || 'ÚNICA',
        precioLempiras: (p.price || 0) / 100,
        existencias: p.stock || 0,
        stockMinimo: p.minStock ?? 5,
        visibleEnTienda: Boolean(p.showInCatalog)
      }));

    return {
      mutated: false,
      result: {
        totalVariantes: rows.length,
        totalUnidadesDisponibles: rows.reduce((s, r) => (r.existencias > 0 ? s + r.existencias : s), 0),
        totalPorCubrirBajoPedido: rows.reduce((s, r) => (r.existencias < 0 ? s + Math.abs(r.existencias) : s), 0),
        variantes: rows,
        prendasYaEstampadas: readyMade,
        otrosProductos
      }
    };
  }

  if (name === 'list_products') {
    const q = normText(args.query || '');
    const cat = normText(args.category || '');
    const products = (state.products || [])
      .filter((p) => p && !p.deleted)
      .filter((p) => (cat ? normText(p.category || '').includes(cat) : true))
      .filter((p) => (args.onlyInStock ? (p.stock || 0) > 0 : true))
      .filter((p) =>
        q
          ? normText(p.name || '').includes(q) ||
            normText(p.code || '').includes(q) ||
            normText(p.variant || '').includes(q) ||
            normText(p.category || '').includes(q)
          : true
      )
      .map((p) => ({
        id: p.id,
        sku: p.code,
        nombre: p.name,
        categoria: p.category,
        variante: p.variant || 'ÚNICA',
        precioLempiras: (p.price || 0) / 100,
        costoLempiras: (p.cost || 0) / 100,
        existencias: p.stock || 0,
        stockMinimo: p.minStock ?? 5,
        visibleEnTienda: Boolean(p.showInCatalog)
      }));

    return {
      mutated: false,
      result: {
        totalProductos: products.length,
        totalUnidades: products.reduce((s, p) => s + Math.max(0, p.existencias), 0),
        productos: products
      }
    };
  }

  if (name === 'adjust_product_stock') {
    const delta = Math.trunc(Number(args.deltaQty) || 0);
    if (!delta) throw new Error('deltaQty debe ser un número entero distinto de 0');
    const needle = String(args.productIdOrCode || '').trim();
    if (!needle) throw new Error('Debes indicar productIdOrCode (ID, SKU o nombre del producto)');
    const nNorm = normText(needle);
    const list = Array.isArray(state.products) ? state.products : [];
    const prod =
      list.find((p) => p && !p.deleted && (p.id === needle || normText(p.code) === nNorm)) ||
      list.find((p) => p && !p.deleted && normText(p.name) === nNorm) ||
      list.find((p) => p && !p.deleted && normText(p.name).includes(nNorm));
    if (!prod) throw new Error(`Producto no encontrado: ${needle}`);

    const before = prod.stock || 0;
    const after = before + delta;
    const ts = Math.max(Date.now(), (prod.updatedAt || 0) + 1);
    prod.stock = after;
    prod.updatedAt = ts;

    return {
      mutated: true,
      result: {
        mensaje: `Stock de ${prod.name} (${prod.code}) actualizado: ${before} -> ${after} (${delta > 0 ? `+${delta}` : delta})`,
        productoId: prod.id,
        sku: prod.code,
        nombre: prod.name,
        categoria: prod.category,
        existenciaAnterior: before,
        ajuste: delta,
        existenciaActual: after
      }
    };
  }

  if (name === 'list_designs') {
    const designs = (state.catalogDesigns || [])
      .filter((d) => d && !d.deleted)
      .filter((d) =>
        args.campaign ? normText(d.campaign || '').includes(normText(args.campaign)) : true
      )
      .map((d) => ({
        id: d.id,
        codigo: d.code || null,
        nombre: d.name,
        campana: d.campaign || 'General',
        ubicacion: d.placement || 'back',
        destacado: Boolean(d.featured),
        visibleEnTienda: Boolean(d.clientVisible)
      }));

    return {
      mutated: false,
      result: {
        totalDisenos: designs.length,
        disenos: designs
      }
    };
  }

  if (name === 'adjust_stock') {
    const delta = Math.trunc(Number(args.deltaQty) || 0);
    if (!delta) throw new Error('deltaQty debe ser un número entero distinto de 0');

    const activeBrands = (state.brands || []).filter((b) => b && !b.deleted);
    const brand = args.brandName
      ? activeBrands.find((b) => normText(b.name) === normText(args.brandName)) ||
        activeBrands.find((b) => normText(b.name).includes(normText(args.brandName)))
      : activeBrands[0];
    if (!brand) throw new Error(`Marca no encontrada: ${args.brandName || '(sin marcas activas)'}`);

    const brandColors = (state.colors || []).filter((c) => c && !c.deleted && c.brandId === brand.id);
    const color =
      brandColors.find((c) => normText(c.name) === normText(args.colorName)) ||
      brandColors.find((c) => normText(c.name).includes(normText(args.colorName)));
    if (!color) {
      throw new Error(
        `Color "${args.colorName}" no encontrado en ${brand.name}. Colores disponibles: ${brandColors
          .map((c) => c.name)
          .join(', ')}`
      );
    }

    const size = String(args.size || '').trim().toUpperCase();
    if (!size) throw new Error('Debes indicar la talla (ej: S, M, L, XL)');

    const key = vkey(brand.id, color.id, size);
    const stockMap = computeStockMap(state);
    const before = stockMap.get(key) || 0;
    const after = before + delta;
    const ts = Date.now();
    const note = String(args.reason || 'Ajuste vía Agente MCP').trim();

    if (!Array.isArray(state.movements)) state.movements = [];
    if (!Array.isArray(state.stockEntries)) state.stockEntries = [];

    let entryFolio = null;
    if (delta > 0) {
      const entryId = uid();
      entryFolio = nextEntryFolio(state, 'ingreso');
      state.stockEntries.push({
        id: entryId,
        folio: entryFolio,
        kind: 'ingreso',
        createdAt: ts,
        updatedAt: ts,
        note,
        lines: [{ key, qty: delta, before, after }]
      });
      state.movements.push({
        id: `ent-${entryId}-${key}`,
        key,
        delta,
        reason: 'compra',
        entryId,
        note: `${entryFolio} · ${note}`,
        at: ts
      });
    } else {
      const today = dayKey(ts);
      const consolidatedId = `adj-${key}-${today}`;
      const existingIdx = state.movements.findIndex(
        (m) => m && !m.orderId && !m.entryId && m.id === consolidatedId
      );
      if (existingIdx >= 0) {
        state.movements[existingIdx] = {
          ...state.movements[existingIdx],
          delta: (Number(state.movements[existingIdx].delta) || 0) + delta,
          reason: 'merma',
          note,
          at: ts
        };
      } else {
        state.movements.push({
          id: consolidatedId,
          key,
          delta,
          reason: 'merma',
          note,
          at: ts
        });
      }
    }

    return {
      mutated: true,
      result: {
        mensaje: delta > 0 ? `Ingreso ${entryFolio} registrado con éxito` : 'Ajuste/merma aplicado con éxito',
        folioIngreso: entryFolio,
        variante: `${brand.name} · ${color.name} · Talla ${size}`,
        sku: skuOf(brand, color, size),
        existenciaAnterior: before,
        cambio: delta,
        existenciaActual: after,
        motivo: note
      }
    };
  }

  if (name === 'list_orders') {
    const resolvedFilter = resolveStatus(args.status || 'all', 'all');
    const q = normText(args.query || '');
    const limit = Math.max(1, Math.min(100, Number(args.limit) || 20));

    const filtered = (state.orders || [])
      .filter((o) => o && !o.deleted)
      .filter((o) => {
        if (resolvedFilter === 'all') return true;
        if (resolvedFilter === 'por_cobrar') {
          return o.status !== 'cancelado' && o.status !== 'borrador' && (o.balance || 0) > 0;
        }
        return o.status === resolvedFilter;
      })
      .filter((o) => {
        if (!q) return true;
        return (
          normText(folioLabel(o.folio)).includes(q) ||
          String(o.folio).includes(q) ||
          normText(o.shipTo?.name).includes(q) ||
          normText(o.shipTo?.phone).includes(q) ||
          normText(o.trackingNumber).includes(q) ||
          normText(o.designName).includes(q)
        );
      })
      .sort((a, b) => (b.folio || 0) - (a.folio || 0))
      .slice(0, limit);

    return {
      mutated: false,
      result: {
        total: filtered.length,
        pedidos: filtered.map((o) => ({
          id: o.id,
          folio: o.folio,
          folioEtiqueta: folioLabel(o.folio),
          fecha: new Date(o.createdAt || Date.now()).toISOString(),
          estado: o.status,
          cliente: o.shipTo?.name || 'Consumidor Final',
          telefono: o.shipTo?.phone || '',
          direccion: o.shipTo?.address || '',
          trabajo: o.workType || '',
          totalLempiras: (o.total || 0) / 100,
          pagadoLempiras: (o.deposit || 0) / 100,
          saldoPorCobrarLempiras: (o.balance || 0) / 100,
          transportista: o.carrier || '',
          numeroGuia: o.trackingNumber || '',
          items: (o.items || []).map((it) => ({
            marca: it.brandName,
            color: it.colorName,
            talla: it.size,
            sku: it.sku,
            cantidad: it.qty,
            diseno: it.designName || null,
            codigoDiseno: it.designCode || null,
            ubicacion: it.placement || null,
            precioUnitarioLempiras: (it.unitPrice || 0) / 100
          }))
        }))
      }
    };
  }

  if (name === 'create_order') {
    const qty = Math.max(1, Math.trunc(Number(args.qty) || 1));
    const activeBrands = (state.brands || []).filter((b) => b && !b.deleted);
    const brand = args.brandName
      ? activeBrands.find((b) => normText(b.name) === normText(args.brandName)) ||
        activeBrands.find((b) => normText(b.name).includes(normText(args.brandName))) ||
        activeBrands[0]
      : activeBrands.find((b) => b.id === state.settings?.storeBrandId) || activeBrands[0];
    if (!brand) throw new Error('No hay marcas activas en el sistema');

    const brandColors = (state.colors || []).filter((c) => c && !c.deleted && c.brandId === brand.id);
    const color =
      brandColors.find((c) => normText(c.name) === normText(args.colorName)) ||
      brandColors.find((c) => normText(c.name).includes(normText(args.colorName)));
    if (!color) {
      throw new Error(
        `Color "${args.colorName}" no encontrado en ${brand.name}. Disponibles: ${brandColors
          .map((c) => c.name)
          .join(', ')}`
      );
    }

    const size = String(args.size || 'M').trim().toUpperCase();
    const matchedDesign = args.designCodeOrName
      ? (state.catalogDesigns || []).find(
          (d) =>
            d &&
            !d.deleted &&
            (normText(d.code) === normText(args.designCodeOrName) ||
              normText(d.name) === normText(args.designCodeOrName) ||
              normText(d.name).includes(normText(args.designCodeOrName)))
        ) || null
      : null;

    const isCustom = Boolean(args.isCustom || matchedDesign || args.designCodeOrName);
    const placement = args.placement || matchedDesign?.placement || (isCustom ? 'back' : null);
    const unitPrice = isCustom
      ? state.settings?.priceCustom || 35000
      : brand.priceOverride ?? (state.settings?.priceNormal || 30000);
    const subtotal = qty * unitPrice;
    const shipping = args.includeShipping ? state.settings?.shipping || 0 : 0;
    const total = subtotal + shipping;
    const deposit = args.paidInFull ? total : 0;
    const balance = total - deposit;

    const customerName = String(args.customerName || 'Consumidor Final').trim();
    const customerPhone = String(args.customerPhone || '').trim();
    const customerAddress = String(args.customerAddress || '').trim();
    const rawDigits = customerPhone.replace(/\D/g, '');
    const isCF = normText(customerName).includes('consumidor final') || normText(customerName) === 'mostrador';
    const status = args.asDraft || (!isCF && rawDigits.length < 8) ? 'borrador' : 'en_produccion';

    const ts = Date.now();
    const orderId = uid();
    const itemId = uid();
    const nextFolio = (state.orders || []).reduce((m, o) => Math.max(m, Number(o?.folio) || 11000), 11000) + 1;
    const fromStock = status === 'borrador' ? 0 : qty;
    const designName = matchedDesign?.name || (args.designCodeOrName ? String(args.designCodeOrName).trim() : null);
    const designCode = matchedDesign?.code || null;
    const photoId = matchedDesign?.photoId || null;
    const workType = isCustom
      ? placement === 'back'
        ? 'DTF Espalda'
        : 'DTF Frontal'
      : 'Camisa Lisa';

    const newOrder = {
      id: orderId,
      folio: nextFolio,
      status,
      customerId: null,
      addressId: null,
      shipTo: {
        name: customerName,
        phone: customerPhone,
        address: customerAddress
      },
      workType,
      photoId,
      items: [
        {
          id: itemId,
          brandId: brand.id,
          colorId: color.id,
          size,
          qty,
          unitPrice,
          manualPrice: false,
          fromStock,
          brandName: brand.name,
          colorName: color.name,
          colorHex: color.hex,
          sku: skuOf(brand, color, size),
          designId: matchedDesign?.id || null,
          designName,
          designCode,
          photoId,
          photoUrl: null,
          placement
        }
      ],
      subtotal,
      shipping,
      total,
      deposit,
      balance,
      paymentMethod:
        args.paymentMethod ||
        (args.paidInFull ? 'Transferencia Bancaria' : 'Pago Pendiente en Tienda'),
      notes: String(args.notes || '').trim(),
      carrier: String(args.carrier || '').trim(),
      trackingNumber: '',
      trackingUrl: '',
      whatsappSentAt: null,
      createdAt: ts,
      updatedAt: ts,
      history: [{ status, at: ts }],
      designId: matchedDesign?.id || null,
      designName,
      designCode,
      placement,
      guidePhotoId: null
    };

    if (!Array.isArray(state.orders)) state.orders = [];
    if (!Array.isArray(state.movements)) state.movements = [];
    state.orders.push(newOrder);

    if (fromStock > 0) {
      state.movements.push({
        id: `venta-${orderId}-${itemId}`,
        key: vkey(brand.id, color.id, size),
        delta: -fromStock,
        reason: 'venta',
        orderId,
        at: ts
      });
    }

    return {
      mutated: true,
      result: {
        mensaje:
          status === 'borrador'
            ? `Pedido ${folioLabel(nextFolio)} guardado como borrador (agrega teléfono de 8+ dígitos para pasar a producción)`
            : `Pedido ${folioLabel(nextFolio)} creado en producción y descontado de inventario`,
        pedidoId: orderId,
        folio: nextFolio,
        folioEtiqueta: folioLabel(nextFolio),
        estado: status,
        cliente: customerName,
        totalLempiras: total / 100,
        saldoPorCobrarLempiras: balance / 100,
        detalle: `${qty}× ${brand.name} ${color.name} Talla ${size} (${workType}${designName ? ` · ${designName}` : ''})`
      }
    };
  }

  if (name === 'update_order_status') {
    const order = findOrder(state, args.orderIdOrFolio);
    if (!order) throw new Error(`Pedido no encontrado: ${args.orderIdOrFolio}`);

    const targetStatus = resolveStatus(args.newStatus, '');
    if (!['borrador', 'en_produccion', 'enviado', 'entregado', 'cancelado'].includes(targetStatus)) {
      throw new Error(`Estado inválido: ${args.newStatus}`);
    }
    if (order.status === 'cancelado' && targetStatus !== 'cancelado') {
      throw new Error('El pedido ya está cancelado');
    }

    const nextCarrier = args.carrier !== undefined ? String(args.carrier).trim() : order.carrier;
    const nextTracking =
      args.trackingNumber !== undefined ? String(args.trackingNumber).trim() : order.trackingNumber;
    const nextTrackingUrl =
      args.trackingUrl !== undefined ? String(args.trackingUrl).trim() : order.trackingUrl;

    if (targetStatus === 'entregado' && !nextTracking) {
      throw new Error('Candado POS: registra el número de guía (trackingNumber) antes de marcar como entregado');
    }

    const ts = Math.max(Date.now(), (order.updatedAt || 0) + 1);
    const prevStatus = order.status;
    if (!Array.isArray(state.movements)) state.movements = [];

    if (targetStatus === 'cancelado' && prevStatus !== 'cancelado' && prevStatus !== 'borrador') {
      for (const it of order.items || []) {
        if ((it.fromStock || 0) > 0 && !it.isReadyMade) {
          if (it.isGeneralProduct || it.productId) {
            const prod = (state.products || []).find(
              (p) => p && (p.id === it.productId || p.id === it.colorId)
            );
            if (prod) {
              prod.stock = (prod.stock || 0) + it.fromStock;
              prod.updatedAt = Math.max(ts, (prod.updatedAt || 0) + 1);
            }
          } else {
            state.movements.push({
              id: `cancel-${order.id}-${it.id}-${ts}`,
              key: vkey(it.brandId, it.colorId, it.size),
              delta: it.fromStock,
              reason: 'cancelacion',
              orderId: order.id,
              at: ts
            });
          }
          it.fromStock = 0;
        }
      }
    } else if (prevStatus === 'borrador' && targetStatus !== 'borrador' && targetStatus !== 'cancelado') {
      for (const it of order.items || []) {
        if (!it.isReadyMade && (it.fromStock || 0) === 0) {
          it.fromStock = it.qty;
          if (it.isGeneralProduct || it.productId) {
            const prod = (state.products || []).find(
              (p) => p && (p.id === it.productId || p.id === it.colorId)
            );
            if (prod) {
              prod.stock = (prod.stock || 0) - it.qty;
              prod.updatedAt = Math.max(ts, (prod.updatedAt || 0) + 1);
            }
          } else {
            state.movements.push({
              id: `react-${order.id}-${it.id}-${ts}`,
              key: vkey(it.brandId, it.colorId, it.size),
              delta: -it.qty,
              reason: 'venta',
              orderId: order.id,
              at: ts
            });
          }
        }
      }
    }

    order.status = targetStatus;
    order.carrier = nextCarrier;
    order.trackingNumber = nextTracking;
    order.trackingUrl = nextTrackingUrl;
    order.updatedAt = ts;
    order.history = [...(order.history || []), { status: targetStatus, at: ts }];

    return {
      mutated: true,
      result: {
        mensaje: `Pedido ${folioLabel(order.folio)} actualizado de "${prevStatus}" a "${targetStatus}"`,
        pedidoId: order.id,
        folioEtiqueta: folioLabel(order.folio),
        cliente: order.shipTo?.name || '',
        estadoAnterior: prevStatus,
        nuevoEstado: targetStatus,
        transportista: order.carrier,
        numeroGuia: order.trackingNumber
      }
    };
  }

  if (name === 'generate_shipping_label') {
    const order = findOrder(state, args.orderIdOrFolio);
    if (!order) throw new Error(`Pedido no encontrado: ${args.orderIdOrFolio}`);
    const fmt = args.format || 'both';
    const out = {
      folioEtiqueta: folioLabel(order.folio),
      destinatario: order.shipTo?.name || 'Cliente',
      telefono: order.shipTo?.phone || '',
      direccion: order.shipTo?.address || '',
      transportista: order.carrier || '',
      numeroGuia: order.trackingNumber || String(order.folio).padStart(8, '0'),
      cobrarContraEntregaLempiras: (order.balance || 0) / 100
    };
    if (fmt === 'zpl' || fmt === 'both') out.zpl = buildOrderZpl(order, state.settings);
    if (fmt === 'tspl' || fmt === 'both') out.tspl = buildOrderTspl(order, state.settings);
    return { mutated: false, result: out };
  }

  if (name === 'update_prices') {
    if (!state.settings) state.settings = {};
    if (args.priceNormalLempiras !== undefined) {
      state.settings.priceNormal = Math.round(Number(args.priceNormalLempiras) * 100);
    } else if (args.priceNormal !== undefined) {
      state.settings.priceNormal = Math.round(Number(args.priceNormal));
    }
    if (args.priceCustomLempiras !== undefined) {
      state.settings.priceCustom = Math.round(Number(args.priceCustomLempiras) * 100);
    } else if (args.priceCustom !== undefined) {
      state.settings.priceCustom = Math.round(Number(args.priceCustom));
    }
    if (args.shippingLempiras !== undefined) {
      state.settings.shipping = Math.round(Number(args.shippingLempiras) * 100);
    }
    state.settings.updatedAt = Math.max(Date.now(), (state.settings.updatedAt || 0) + 1);

    return {
      mutated: true,
      result: {
        mensaje: 'Precios actualizados y sincronizados en tiempo real',
        precioLisaLempiras: (state.settings.priceNormal || 30000) / 100,
        precioPersonalizadaLempiras: (state.settings.priceCustom || 35000) / 100,
        envioLempiras: (state.settings.shipping || 0) / 100
      }
    };
  }

  throw new Error(`Herramienta no implementada: ${name}`);
}

async function handleToolCall(name, args) {
  const state = await fetchRemoteState();
  const { result, mutated } = executeToolOnState(state, name, args);
  if (mutated) {
    await saveRemoteState(state);
  }
  return result;
}

/* ------------------------ Procesador JSON-RPC MCP ----------------------- */

export async function processJsonRpcMessage(request) {
  if (!request || typeof request !== 'object') {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  }

  const { id, method, params } = request;

  if (method === 'initialize') {
    const requestedVersion = params?.protocolVersion;
    const protocolVersion =
      requestedVersion === '2025-03-26' ? '2025-03-26' : '2024-11-05';
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion,
        capabilities: {
          tools: {}
        },
        serverInfo: {
          name: 'creativos-pos-mcp',
          version: '2.0.0'
        }
      }
    };
  }

  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return null;
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: TOOLS
      }
    };
  }

  if (method === 'tools/call') {
    const { name, arguments: args } = params || {};
    try {
      const output = await handleToolCall(name, args || {});
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify(output, null, 2)
            }
          ]
        }
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [
            {
              type: 'text',
              text: `Error ejecutando ${name}: ${err.message}`
            }
          ]
        }
      };
    }
  }

  if (id !== undefined) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    };
  }

  return null;
}

/* --------------------- Transporte 1: Local stdio ------------------------ */

function startStdioServer() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false
  });

  const send = (msg) => {
    if (msg) process.stdout.write(JSON.stringify(msg) + '\n');
  };

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }

    if (Array.isArray(parsed)) {
      const responses = (await Promise.all(parsed.map((item) => processJsonRpcMessage(item)))).filter(Boolean);
      if (responses.length > 0) send(responses);
    } else {
      const resp = await processJsonRpcMessage(parsed);
      if (resp) send(resp);
    }
  });
}

/* ---------- Transporte 2: Streamable HTTP + SSE con Bearer Token -------- */

export function startHttpMcpServer({ port = Number(process.env.PORT) || 8787, token } = {}) {
  const activeToken = token || getOrCreateMcpToken();
  const sseSessions = new Map();

  const setCors = (res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-MCP-Token, X-API-Key, Mcp-Session-Id'
    );
  };

  const readJsonBody = (req) =>
    new Promise((resolve, reject) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 2_000_000) {
          req.destroy();
          reject(new Error('Payload demasiado grande'));
        }
      });
      req.on('end', () => {
        try {
          resolve(body ? JSON.parse(body) : {});
        } catch {
          reject(new Error('JSON inválido'));
        }
      });
      req.on('error', reject);
    });

  const server = http.createServer(async (req, res) => {
    setCors(res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    // Endpoint público de salud (no expone el token ni datos)
    if (req.method === 'GET' && pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          ok: true,
          server: 'creativos-pos-mcp',
          version: '2.0.0',
          auth: 'Bearer token required',
          endpoints: { streamableHttp: '/mcp', sse: '/sse', messages: '/messages' }
        })
      );
      return;
    }

    // Validar Bearer Token en todos los endpoints MCP
    const providedToken = extractRequestToken(req, urlObj);
    if (!verifyMcpToken(providedToken, activeToken)) {
      res.writeHead(401, {
        'Content-Type': 'application/json; charset=utf-8',
        'WWW-Authenticate': 'Bearer realm="creativos-pos-mcp"'
      });
      res.end(
        JSON.stringify({
          error: 'Unauthorized',
          message: 'Token MCP inválido o ausente. Envía Authorization: Bearer <TU_MCP_TOKEN>'
        })
      );
      return;
    }

    // 1. Streamable HTTP MCP (POST /mcp)
    if (pathname === '/mcp' && req.method === 'POST') {
      let payload;
      try {
        payload = await readJsonBody(req);
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: err.message } }));
        return;
      }

      if (Array.isArray(payload)) {
        const responses = (await Promise.all(payload.map((item) => processJsonRpcMessage(item)))).filter(Boolean);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(responses));
      } else {
        const resp = await processJsonRpcMessage(payload);
        if (!resp) {
          res.writeHead(202);
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(resp));
      }
      return;
    }

    // 2. SSE Legacy / n8n / Make (GET /sse + POST /messages)
    if ((pathname === '/sse' || pathname === '/mcp') && req.method === 'GET') {
      const sessionId = crypto.randomUUID();
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive'
      });
      const msgEndpoint = `/messages?sessionId=${sessionId}`;
      res.write(`event: endpoint\ndata: ${msgEndpoint}\n\n`);
      sseSessions.set(sessionId, res);

      const keepAlive = setInterval(() => {
        res.write(': ping\n\n');
      }, 20000);

      req.on('close', () => {
        clearInterval(keepAlive);
        sseSessions.delete(sessionId);
      });
      return;
    }

    if (pathname === '/messages' && req.method === 'POST') {
      const sessionId = urlObj.searchParams.get('sessionId') || '';
      const sseRes = sseSessions.get(sessionId);
      if (!sseRes) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Sesión SSE no encontrada o expirada' }));
        return;
      }
      let payload;
      try {
        payload = await readJsonBody(req);
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }

      const resp = await processJsonRpcMessage(payload);
      if (resp) {
        sseRes.write(`event: message\ndata: ${JSON.stringify(resp)}\n\n`);
      }
      res.writeHead(202, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ accepted: true }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Ruta no encontrada. Usa POST /mcp o GET /sse' }));
  });

  return new Promise((resolve) => {
    server.listen(port, () => {
      const actualPort = server.address()?.port || port;
      process.stderr.write(
        [
          '',
          '====================================================================',
          ' 🤖 CREATIVOS T-SHIRT POS · SERVIDOR MCP HTTP ACTIVO',
          '====================================================================',
          ` 🔗 Endpoint Streamable HTTP : http://localhost:${actualPort}/mcp`,
          ` 📡 Endpoint SSE (n8n/Make)  : http://localhost:${actualPort}/sse`,
          ` 🔑 Token MCP (Bearer)       : ${activeToken}`,
          '--------------------------------------------------------------------',
          ` Header requerido: Authorization: Bearer ${activeToken}`,
          '====================================================================',
          ''
        ].join('\n')
      );
      resolve({ server, port: actualPort, token: activeToken });
    });
  });
}

/* ----------------------------- CLI Entrypoint --------------------------- */

const isDirectExecution =
  Boolean(process.argv[1]) &&
  path.basename(process.argv[1]) === 'server.mjs' &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  const args = new Set(process.argv.slice(2));
  if (args.has('--rotate-token')) {
    const rotated = getOrCreateMcpToken({ rotate: true });
    process.stdout.write(`${rotated}\n`);
    process.exit(0);
  } else if (args.has('--print-token')) {
    const current = getOrCreateMcpToken();
    process.stdout.write(`${current}\n`);
    process.exit(0);
  } else if (args.has('--http') || process.env.MCP_TRANSPORT === 'http') {
    await startHttpMcpServer();
  } else {
    startStdioServer();
  }
}
