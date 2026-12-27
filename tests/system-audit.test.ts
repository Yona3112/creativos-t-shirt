import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, safeImgSrc, safeCssColor, jsString } from '../src/lib/html';
import { canAccessPage, getDefaultPageForRole, getVisibleMenuGroups, MENU_GROUPS } from '../src/lib/permissions';
import { UserRole } from '../src/types';

import {
  addCatalogDesign,
  createOrder,
  createStockCount,
  createStockEntry,
  deleteOrder,
  markPaid,
  orderStockReturnCount,
  purgeGarbageData,
  reconcileBackorderStock,
  sellReadyMadeShirt,
  setOrderStatus,
  setStockAbsolute,
  updateOrderDetails,
  voidStockEntry
} from '../src/tshirt/lib/actions';
import {
  computeStock,
  lowColorStockList,
  negativeStockList,
  vkey
} from '../src/tshirt/lib/inventory';
import { compactMovements, mergeStates, normalize } from '../src/tshirt/lib/merge';
import {
  buildPublicCatalog,
  buildThemeShareUrl,
  campaignsMatch,
  DEFAULT_CAMPAIGNS,
  parseStorefrontHash,
  resolveCampaignName,
  resolveMockupScene
} from '../src/tshirt/lib/publicCatalog';
import {
  isWebPreviewPhotoId,
  WEB_PREVIEW_SUFFIX,
  webPreviewPhotoId
} from '../src/tshirt/lib/image';
import { createInitialState } from '../src/tshirt/lib/seed';
import { getState, replaceState, update } from '../src/tshirt/lib/store';
import { compareShirtSize, resolveOrderItemDesign } from '../src/tshirt/lib/printReports';
import { dayKey } from '../src/tshirt/lib/time';
import type { CartLine } from '../src/tshirt/lib/types';
import {
  classifyPaymentMethod,
  computeTShirtPeriodMetrics,
  isCgsSarMirrorSale,
  toHondurasDateKey
} from '../src/lib/unifiedMetrics';
import { escapeCsvCell, toCSV } from '../src/tshirt/lib/csv';
import {
  ART_35B_GRAPHIC_LEGEND,
  buildSarDfeCancellationJson,
  buildSarDfeDocumentJson,
  DEFAULT_SAR_DFE_CONFIG,
  evaluateArt54ACompliance,
  findLinkedActiveSarSale,
  getCaeeWarningBanner,
  getSarDfeConfig,
  isSimulatedCaee,
  isWithinSar24hCancellationWindow
} from '../src/lib/sarDfe';
import { buildSingleLabelZpl, buildSingleLabelTspl } from '../src/services/labelPrinter';

const BRAND_ID = 'b-bc';
const COLOR_BLACK = 'c-bc-negro';
const COLOR_WHITE = 'c-bc-blanco';
const KEY_M = vkey(BRAND_ID, COLOR_BLACK, 'M');
const KEY_L = vkey(BRAND_ID, COLOR_BLACK, 'L');
const KEY_WHITE_M = vkey(BRAND_ID, COLOR_WHITE, 'M');

function makeCartLine(overrides: Partial<CartLine> = {}): CartLine {
  return {
    id: `line-${Math.random().toString(36).slice(2, 8)}`,
    brandId: BRAND_ID,
    colorId: COLOR_BLACK,
    size: 'M',
    qty: 1,
    unitPrice: 35000,
    manualPrice: false,
    designId: null,
    designName: 'RANCHO',
    designCode: 'D-001',
    photo: null,
    rawPhoto: null,
    placement: 'back',
    scale: 2.0,
    offsetX: 0,
    offsetY: 0,
    workType: 'DTF Espalda',
    ...overrides
  };
}

function stockOf(key: string): number {
  return computeStock(getState()).stock.get(key) || 0;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  replaceState(createInitialState());
});

test('1. Venta con stock suficiente descuenta exacto y conserva existencias', () => {
  setStockAbsolute(KEY_M, 10);
  const o = createOrder({
    lines: [makeCartLine({ qty: 3 })],
    customer: null,
    addressId: null,
    walkIn: { name: 'Consumidor Final', phone: 'Consumidor Final' },
    shipping: 11000,
    deposit: 116000,
    paymentMethod: 'Efectivo',
    workType: 'DTF Espalda',
    notes: '',
    photoId: null,
    status: 'en_produccion'
  });

  assert.equal(o.items[0].fromStock, 3);
  assert.equal(stockOf(KEY_M), 7);
});

test('2. Venta con stock parcial entra en negativo y no contamina alertas positivas', () => {
  setStockAbsolute(KEY_M, 2);
  createOrder({
    lines: [makeCartLine({ qty: 5 })],
    customer: null,
    addressId: null,
    walkIn: { name: 'Juan Pérez', phone: '+504 9999-1111' },
    shipping: 0,
    deposit: 175000,
    paymentMethod: 'Efectivo',
    workType: 'DTF Espalda',
    notes: '',
    photoId: null,
    status: 'en_produccion'
  });

  assert.equal(stockOf(KEY_M), -3);
  const info = computeStock(getState());
  const negs = negativeStockList(getState(), info);
  assert.equal(negs.length, 1);
  assert.equal(negs[0].stock, -3);
  assert.equal(negs[0].needed, 3);

  const lows = lowColorStockList(getState(), info);
  assert.equal(lows.length, 0);
});

test('3. Venta bajo pedido desde 0 (-2) cuadra exactamente tras ingreso posterior (+10 => 8)', () => {
  createOrder({
    lines: [makeCartLine({ qty: 2 })],
    customer: null,
    addressId: null,
    walkIn: { name: 'Cliente Encargo', phone: '+504 8888-7777' },
    shipping: 0,
    deposit: 70000,
    paymentMethod: 'Efectivo',
    workType: 'DTF Espalda',
    notes: '',
    photoId: null,
    status: 'en_produccion'
  });

  assert.equal(stockOf(KEY_M), -2);
  const entry = createStockEntry([{ key: KEY_M, qty: 10 }], 'Lote proveedor');
  assert.ok(entry);
  assert.equal(entry.folio, 'ING-0001');
  assert.equal(entry.lines[0].before, -2);
  assert.equal(entry.lines[0].qty, 10);
  assert.equal(entry.lines[0].after, 8);
  assert.equal(stockOf(KEY_M), 8);
});

test('4. Ingreso con fecha personalizada se sella en el día seleccionado para Había (Antes)', () => {
  const yesterday = Date.now() - 86400000;
  const entry = createStockEntry([{ key: KEY_M, qty: 12 }], 'Ingreso ayer', yesterday);
  assert.ok(entry);
  assert.equal(dayKey(entry.createdAt), dayKey(yesterday));
  const mov = getState().movements.find((m) => m.entryId === entry.id);
  assert.ok(mov);
  assert.equal(dayKey(mov.at), dayKey(yesterday));
  assert.ok(entry.updatedAt >= yesterday);
});

test('5. Cuadre Físico preserva pedidos en negativo (-2) cuando conteo físico es 0 y suma hallazgos reales', () => {
  createOrder({
    lines: [makeCartLine({ qty: 2 })],
    customer: null,
    addressId: null,
    walkIn: { name: 'Pedido Backorder', phone: '+504 9999-2222' },
    shipping: 0,
    deposit: 70000,
    paymentMethod: 'Efectivo',
    workType: 'DTF Espalda',
    notes: '',
    photoId: null,
    status: 'en_produccion'
  });

  // 0 en estante con -2 pedidos => cuadra exacto, no borra deuda de pedidos
  const noop = createStockCount([{ key: KEY_M, counted: 0 }], 'Conteo en estante');
  assert.equal(noop, null);
  assert.equal(stockOf(KEY_M), -2);

  // Llegan 10 camisas luego -> deben quedar 8 disponibles
  createStockEntry([{ key: KEY_M, qty: 10 }], 'Compra proveedor');
  assert.equal(stockOf(KEY_M), 8);

  // Nuevo escenario: si había -2 y sí encuentran 5 camisas físicas en estante -> -2 + 5 = 3
  setStockAbsolute(KEY_L, 0);
  createOrder({
    lines: [makeCartLine({ size: 'L', qty: 2 })],
    customer: null,
    addressId: null,
    walkIn: { name: 'Pedido L', phone: '+504 9999-3333' },
    shipping: 0,
    deposit: 70000,
    paymentMethod: 'Efectivo',
    workType: 'DTF Espalda',
    notes: '',
    photoId: null,
    status: 'en_produccion'
  });
  assert.equal(stockOf(KEY_L), -2);
  const found = createStockCount([{ key: KEY_L, counted: 5 }], 'Aparecieron 5 en estante');
  assert.ok(found);
  assert.equal(found.lines[0].qty, 5);
  assert.equal(found.lines[0].before, -2);
  assert.equal(found.lines[0].after, 3);
  assert.equal(stockOf(KEY_L), 3);
});

test('6. Cuadre Físico con faltante o sobrante registra CUA-XXXX y ajusta stock', () => {
  createStockEntry([{ key: KEY_M, qty: 10 }], 'Ingreso inicial');
  const count = createStockCount([{ key: KEY_M, counted: 8 }], 'Faltaron 2');
  assert.ok(count);
  assert.equal(count.folio, 'CUA-0001');
  assert.equal(count.lines[0].before, 10);
  assert.equal(count.lines[0].qty, -2);
  assert.equal(count.lines[0].after, 8);
  assert.equal(stockOf(KEY_M), 8);

  const exact = createStockCount([{ key: KEY_M, counted: 8 }], 'Sin diferencias');
  assert.equal(exact, null);
});

test('7. Anular ingreso o cuadre revierte unidades en local y al sincronizar con otro dispositivo', () => {
  const ing = createStockEntry([{ key: KEY_M, qty: 10 }], 'Lote 1')!;
  const cua = createStockCount([{ key: KEY_M, counted: 8 }], 'Cuadre 1')!;
  const remoteCopyBeforeVoid = structuredClone(getState());

  voidStockEntry(cua.id);
  assert.equal(stockOf(KEY_M), 10);
  voidStockEntry(ing.id);
  assert.equal(stockOf(KEY_M), 0);

  // Al sincronizar con el dispositivo remoto viejo, los lotes anulados NO deben resucitar
  const mergedA = mergeStates(getState(), remoteCopyBeforeVoid);
  const mergedB = mergeStates(remoteCopyBeforeVoid, getState());
  assert.equal(computeStock(mergedA).stock.get(KEY_M) || 0, 0);
  assert.equal(computeStock(mergedB).stock.get(KEY_M) || 0, 0);
});

test('8. Folios ING-XXXX y CUA-XXXX son monotónicos y nunca colisionan tras anulaciones', () => {
  const i1 = createStockEntry([{ key: KEY_M, qty: 2 }])!;
  const i2 = createStockEntry([{ key: KEY_M, qty: 2 }])!;
  // Simular eliminación directa del primer entry manteniendo solo i2 (ING-0002)
  const st = getState();
  replaceState({ ...st, stockEntries: (st.stockEntries || []).filter((e) => e.id === i2.id) });
  const i3 = createStockEntry([{ key: KEY_M, qty: 2 }])!;
  assert.equal(i1.folio, 'ING-0001');
  assert.equal(i2.folio, 'ING-0002');
  assert.equal(i3.folio, 'ING-0003');
});

test('9. setStockAbsolute conserva lápida en 0 para que sync multi-dispositivo no resucite stock viejo', () => {
  setStockAbsolute(KEY_M, 5);
  assert.equal(stockOf(KEY_M), 5);
  const remoteOldState = structuredClone(getState());

  // Esperar un tick temporal distinto modificando el at del remoto un poco antes
  remoteOldState.movements = remoteOldState.movements.map((m) => ({ ...m, at: Date.now() - 5000 }));

  setStockAbsolute(KEY_M, 0);
  assert.equal(stockOf(KEY_M), 0);

  const mergedLocalFirst = mergeStates(getState(), remoteOldState);
  const mergedRemoteFirst = mergeStates(remoteOldState, getState());
  assert.equal(computeStock(mergedLocalFirst).stock.get(KEY_M) || 0, 0);
  assert.equal(computeStock(mergedRemoteFirst).stock.get(KEY_M) || 0, 0);
});

test('10. compactMovements preserva Había (Antes) histórico por día y suma fragmentos desordenados', () => {
  const yesterday = Date.now() - 86400000;
  const nowTs = Date.now();
  const s = getState();
  replaceState({
    ...s,
    movements: [
      { id: 'raw-y-1', key: KEY_M, delta: 4, reason: 'ajuste', at: yesterday },
      { id: 'raw-y-2', key: KEY_M, delta: 2, reason: 'ajuste', at: yesterday - 1000 }
    ]
  });
  // Saldo de ayer = +6; ajustamos hoy a 4 => debe crear ajuste hoy = -2 y mantener ayer = +6
  setStockAbsolute(KEY_M, 4);
  const movs = compactMovements(getState().movements);
  const yDay = dayKey(yesterday);
  const tDay = dayKey(nowTs);
  const mYesterday = movs.find((m) => dayKey(m.at) === yDay);
  const mToday = movs.find((m) => dayKey(m.at) === tDay);

  assert.equal(mYesterday?.delta, 6);
  assert.equal(mToday?.delta, -2);
  assert.equal(stockOf(KEY_M), 4);
});

test('11. Edición de pedido activo reconcilia aumentos, reducciones, cambios de talla y prendas quitadas', () => {
  setStockAbsolute(KEY_M, 10);
  setStockAbsolute(KEY_L, 5);

  const o = createOrder({
    lines: [
      makeCartLine({ size: 'M', qty: 3 }),
      makeCartLine({ size: 'L', qty: 2 })
    ],
    customer: null,
    addressId: null,
    walkIn: { name: 'Cliente Edición', phone: '+504 9999-4444' },
    shipping: 0,
    deposit: 175000,
    paymentMethod: 'Efectivo',
    workType: 'DTF Espalda',
    notes: '',
    photoId: null,
    status: 'en_produccion'
  });

  assert.equal(stockOf(KEY_M), 7);
  assert.equal(stockOf(KEY_L), 3);

  // Aumentar M de 3->5, cambiar L por Blanco M (qty 1)
  const itemM = { ...o.items[0], qty: 5 };
  const itemSwapped = {
    ...o.items[1],
    colorId: COLOR_WHITE,
    colorName: 'Blanco',
    size: 'M',
    qty: 1
  };
  updateOrderDetails(o.id, { items: [itemM, itemSwapped] });
  assert.equal(stockOf(KEY_M), 5); // tomó 2 adicionales
  assert.equal(stockOf(KEY_L), 5); // devolvió las 2 de talla L
  assert.equal(stockOf(KEY_WHITE_M), -1); // descontó 1 de Blanco M

  // Quitar la segunda prenda y reducir M de 5->2
  updateOrderDetails(o.id, { items: [{ ...itemM, qty: 2 }] });
  assert.equal(stockOf(KEY_M), 8);
  assert.equal(stockOf(KEY_WHITE_M), 0);
});

test('12. Pasar de producción a borrador devuelve stock y reactivar vuelve a descontar', () => {
  setStockAbsolute(KEY_M, 6);
  const o = createOrder({
    lines: [makeCartLine({ qty: 4 })],
    customer: null,
    addressId: null,
    walkIn: { name: 'Consumidor Final' },
    shipping: 0,
    deposit: 140000,
    paymentMethod: 'Efectivo',
    workType: 'DTF Espalda',
    notes: '',
    photoId: null,
    status: 'en_produccion'
  });

  assert.equal(stockOf(KEY_M), 2);
  setOrderStatus(o.id, 'borrador');
  assert.equal(stockOf(KEY_M), 6);
  assert.equal(getState().orders.find((x) => x.id === o.id)?.items[0].fromStock, 0);

  const err = setOrderStatus(o.id, 'en_produccion');
  assert.equal(err, null);
  assert.equal(stockOf(KEY_M), 2);
});

test('13. Cancelación normal devuelve a camisas en blanco vs Devolución estampada conserva descuento sin fantasmas tras vender/borrar', () => {
  setStockAbsolute(KEY_M, 5);
  const o1 = createOrder({
    lines: [makeCartLine({ qty: 2 })],
    customer: null,
    addressId: null,
    walkIn: { name: 'Cancel Normal', phone: '+504 9999-5555' },
    shipping: 0,
    deposit: 70000,
    paymentMethod: 'Efectivo',
    workType: 'DTF Espalda',
    notes: '',
    photoId: null,
    status: 'en_produccion'
  });
  assert.equal(stockOf(KEY_M), 3);
  setOrderStatus(o1.id, 'cancelado', { returnAsReadyMade: false });
  assert.equal(stockOf(KEY_M), 5);

  const o2 = createOrder({
    lines: [makeCartLine({ qty: 1 })],
    customer: null,
    addressId: null,
    walkIn: { name: 'Devolución Estampada', phone: '+504 9999-6666' },
    shipping: 0,
    deposit: 35000,
    paymentMethod: 'Contra Entrega',
    workType: 'DTF Espalda',
    notes: '',
    photoId: null,
    status: 'en_produccion'
  });
  assert.equal(stockOf(KEY_M), 4);
  setOrderStatus(o2.id, 'cancelado', { returnAsReadyMade: true });
  assert.equal(stockOf(KEY_M), 4); // sigue descontada de camisas en blanco

  const rms = (getState().readyMadeStock || []).find((r) => r.orderId === o2.id)!;
  assert.ok(rms);
  assert.equal(rms.qty, 1);

  // Vender la prenda ya estampada (llegando a qty: 0, deleted: true)
  const sale = sellReadyMadeShirt({
    readyMadeId: rms.id,
    qty: 1,
    unitPrice: 35000,
    customerName: 'Consumidor Final',
    paymentMethod: 'Efectivo'
  })!;
  assert.ok(sale);
  assert.equal(stockOf(KEY_M), 4); // no toca camisas en blanco

  // Eliminar el pedido cancelado original NO debe regenerar +1 camisa en blanco fantasma
  deleteOrder(o2.id);
  const synced = mergeStates(getState(), getState());
  assert.equal(computeStock(synced).stock.get(KEY_M) || 0, 4);
});

test('14. Cancelar un borrador con returnAsReadyMade ignorado: nunca crea prendas fantasma', () => {
  setStockAbsolute(KEY_M, 5);
  const draftOrder = createOrder({
    lines: [makeCartLine({ qty: 2 })],
    customer: null,
    addressId: null,
    walkIn: { name: 'Borrador' },
    shipping: 0,
    deposit: 70000,
    paymentMethod: 'Efectivo',
    workType: 'DTF Espalda',
    notes: '',
    photoId: null,
    status: 'borrador'
  });

  setOrderStatus(draftOrder.id, 'cancelado', { returnAsReadyMade: true });
  assert.equal(stockOf(KEY_M), 5);
  assert.equal((getState().readyMadeStock || []).filter((r) => !r.deleted).length, 0);
});

test('15. Prendas Ya Estampadas: editar, pasar estado o reconciliar nunca descuenta camisas en blanco y cancelar devuelve a readyMadeStock', () => {
  setStockAbsolute(KEY_M, 6);
  const oOrig = createOrder({
    lines: [makeCartLine({ qty: 1 })],
    customer: null,
    addressId: null,
    walkIn: { name: 'Original', phone: '+504 9999-7777' },
    shipping: 0,
    deposit: 35000,
    paymentMethod: 'Efectivo',
    workType: 'DTF Espalda',
    notes: '',
    photoId: null,
    status: 'en_produccion'
  });
  setOrderStatus(oOrig.id, 'cancelado', { returnAsReadyMade: true });
  assert.equal(stockOf(KEY_M), 5);

  const rms = (getState().readyMadeStock || []).find((r) => r.orderId === oOrig.id)!;
  const sold = sellReadyMadeShirt({
    readyMadeId: rms.id,
    qty: 1,
    unitPrice: 35000,
    customerName: 'Cliente Estampada',
    paymentMethod: 'Efectivo'
  })!;
  assert.equal(sold.items[0].isReadyMade, true);
  assert.equal(sold.items[0].readyMadeId, rms.id);
  assert.equal(stockOf(KEY_M), 5);

  // Editar pedido vendido, correr reconcileBackorderStock y cambiar estado NO deben tocar stock de camisas en blanco
  updateOrderDetails(sold.id, { items: [...sold.items] });
  const fixed = reconcileBackorderStock();
  assert.equal(fixed, 0);
  assert.equal(stockOf(KEY_M), 5);

  // Cancelar la venta de Prenda Estampada reintegra la prenda a readyMadeStock (qty: 1, deleted: false)
  setOrderStatus(sold.id, 'cancelado');
  const restored = (getState().readyMadeStock || []).find((r) => r.id === rms.id)!;
  assert.equal(restored.deleted, false);
  assert.equal(restored.qty, 1);
  assert.equal(stockOf(KEY_M), 5);
});

test('16. reconcileBackorderStock descuenta unidades bajo pedido pendientes de forma idempotente', () => {
  const s = getState();
  replaceState({
    ...s,
    orders: [
      {
        id: 'legacy-bo-1',
        folio: 11099,
        status: 'en_produccion',
        customerId: null,
        addressId: null,
        shipTo: { name: 'Legacy', phone: '+504 9999-0000', address: '' },
        workType: 'DTF Espalda',
        photoId: null,
        items: [
          {
            id: 'it-legacy-1',
            brandId: BRAND_ID,
            colorId: COLOR_BLACK,
            size: 'M',
            qty: 4,
            unitPrice: 35000,
            manualPrice: false,
            fromStock: 1,
            brandName: 'Bella+Canvas',
            colorName: 'Negro',
            colorHex: '#1A1A1C',
            sku: 'BC-NEG-M'
          }
        ],
        subtotal: 140000,
        shipping: 0,
        total: 140000,
        deposit: 140000,
        balance: 0,
        paymentMethod: 'Efectivo',
        notes: '',
        carrier: '',
        trackingNumber: '',
        trackingUrl: '',
        whatsappSentAt: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        history: [{ status: 'en_produccion', at: Date.now() }]
      }
    ],
    movements: [{ id: 'venta-init', key: KEY_M, delta: -1, reason: 'venta', orderId: 'legacy-bo-1', at: Date.now() }]
  });

  const fixed1 = reconcileBackorderStock();
  assert.equal(fixed1, 3);
  assert.equal(stockOf(KEY_M), -4);
  assert.equal(getState().orders[0].items[0].fromStock, 4);

  const fixed2 = reconcileBackorderStock();
  assert.equal(fixed2, 0);
  assert.equal(stockOf(KEY_M), -4);
});

test('17. Cuadre financiero: Vendido = Cobrado + Por cobrar y markPaid cambia Pago Pendiente en Tienda al método real', () => {
  const oPending = createOrder({
    lines: [makeCartLine({ qty: 2, unitPrice: 35000 })],
    customer: null,
    addressId: null,
    walkIn: { name: 'Cliente Pendiente', phone: '+504 9999-8888' },
    shipping: 11000,
    deposit: 0,
    paymentPending: true,
    paymentMethod: 'Pago Pendiente en Tienda',
    workType: 'DTF Espalda',
    notes: '',
    photoId: null,
    status: 'en_produccion'
  });

  const oPartial = createOrder({
    lines: [makeCartLine({ qty: 1, unitPrice: 35000 })],
    customer: null,
    addressId: null,
    walkIn: { name: 'Cliente Anticipo', phone: '+504 8888-1234' },
    shipping: 0,
    deposit: 15000,
    paymentMethod: 'Efectivo',
    workType: 'DTF Espalda',
    notes: '',
    photoId: null,
    status: 'en_produccion'
  });

  assert.equal(oPending.total, 81000);
  assert.equal(oPending.deposit, 0);
  assert.equal(oPending.balance, 81000);
  assert.equal(oPartial.balance, 20000);

  const allOrders = getState().orders.filter((o) => !o.deleted && o.status !== 'cancelado');
  const sumTotal = allOrders.reduce((s, o) => s + o.total, 0);
  const sumCollected = allOrders.reduce((s, o) => s + o.deposit, 0);
  const sumPending = allOrders.reduce((s, o) => s + o.balance, 0);
  assert.equal(sumCollected + sumPending, sumTotal);

  // Liquidar el pedido pendiente indicando el método real
  markPaid(oPending.id, 'Transferencia BAC');
  const settled = getState().orders.find((o) => o.id === oPending.id)!;
  assert.equal(settled.deposit, settled.total);
  assert.equal(settled.balance, 0);
  assert.equal(settled.paymentMethod, 'Transferencia BAC');
});

test('18. deleteOrder devuelve camisas en blanco descontadas en local y tras sync', () => {
  setStockAbsolute(KEY_M, 5);
  const o = createOrder({
    lines: [makeCartLine({ qty: 3 })],
    customer: null,
    addressId: null,
    walkIn: { name: 'Error', phone: '+504 9999-1212' },
    shipping: 0,
    deposit: 105000,
    paymentMethod: 'Efectivo',
    workType: 'DTF Espalda',
    notes: '',
    photoId: null,
    status: 'en_produccion'
  });
  assert.equal(orderStockReturnCount(o), 3);
  assert.equal(stockOf(KEY_M), 2);

  deleteOrder(o.id);
  assert.equal(stockOf(KEY_M), 5);
  assert.equal(computeStock(mergeStates(getState(), getState())).stock.get(KEY_M) || 0, 5);
});

test('19. purgeGarbageData y normalize deduplican marcas/colores/tallas/diseños/clientes y conservan existencias remapeadas', () => {
  const s = getState();
  const dupBrandId = 'b-bc-dup';
  const dupColorId = 'c-bc-dup-negro';
  const dirty = {
    ...s,
    settings: {
      ...s.settings,
      sizes: ['m', 'M', 'XL', 'xl'],
      storeColorIds: [COLOR_BLACK, dupColorId]
    },
    brands: [
      ...s.brands,
      { id: dupBrandId, code: 'BC', name: 'Bella+Canvas ', priceOverride: null, cost: 15000, order: 1, updatedAt: Date.now() - 1000 }
    ],
    colors: [
      ...s.colors,
      { id: dupColorId, brandId: dupBrandId, name: 'negro', hex: '#1A1A1C', code: 'NEG', order: 0, updatedAt: Date.now() - 1000 }
    ],
    customers: [
      {
        id: 'cust-1',
        name: 'María López',
        phone: '+504 9988-7766',
        notes: '',
        addresses: [{ id: 'a1', label: 'Casa', recipient: 'María', line1: 'Col. Centro', city: 'La Entrada', department: 'Copán', reference: '', isDefault: true }],
        createdAt: 100,
        updatedAt: 100
      },
      {
        id: 'cust-2',
        name: 'Maria Lopez Dup',
        phone: '99887766',
        notes: '',
        addresses: [{ id: 'a2', label: 'Trabajo', recipient: 'María', line1: 'Barrio El Dorado', city: 'La Entrada', department: 'Copán', reference: '', isDefault: true }],
        createdAt: 200,
        updatedAt: 200
      }
    ],
    movements: [
      { id: 'ent-1', key: `${BRAND_ID}|${COLOR_BLACK}|m`, delta: 4, reason: 'compra' as const, entryId: 'e1', at: Date.now() },
      { id: 'ent-2', key: `${dupBrandId}|${dupColorId}|M`, delta: 3, reason: 'compra' as const, entryId: 'e2', at: Date.now() }
    ],
    catalogDesigns: [
      { id: 'd-1', name: 'RANCHO', code: 'D-001', photoId: 'p-1', clientVisible: true, placement: 'back' as const, createdAt: 100, updatedAt: 100 },
      { id: 'd-2', name: 'rancho', code: 'D-001', photoId: 'p-1', clientVisible: true, placement: 'back' as const, createdAt: 200, updatedAt: 200 }
    ]
  };

  // Verificar normalize directamente
  const normDirect = normalize(dirty);
  const normBrand = normDirect.brands[0];
  const normBlack = normDirect.colors.find(
    (c) => !c.deleted && c.brandId === normBrand.id && c.name.toLowerCase() === 'negro'
  )!;
  assert.equal(normDirect.brands.length, 1);
  assert.equal(computeStock(normDirect).stock.get(vkey(normBrand.id, normBlack.id, 'M')) || 0, 7);

  // Inyectar estado sucio directo para probar purgeGarbageData end-to-end
  update(() => dirty);
  const stats = purgeGarbageData();
  const clean = getState();
  const cleanBrand = clean.brands[0];
  const cleanBlack = clean.colors.find(
    (c) => !c.deleted && c.brandId === cleanBrand.id && c.name.toLowerCase() === 'negro'
  )!;
  assert.equal(stats.removedBrands, 1);
  assert.equal(clean.brands.length, 1);
  assert.deepEqual(clean.settings.sizes, ['M', 'XL']);
  // Ambos movimientos (4 y 3) debieron sumarse bajo la clave canónica
  assert.equal(stockOf(vkey(cleanBrand.id, cleanBlack.id, 'M')), 7);
  // Sólo queda 1 diseño activo 'RANCHO' y 1 cliente fusionado con 2 direcciones
  assert.equal((clean.catalogDesigns || []).filter((d) => !d.deleted).length, 1);
  assert.equal(clean.customers.length, 1);
  assert.equal(clean.customers[0].addresses.length, 2);
});

test('20. buildPublicCatalog excluye negativos, protege datos privados y refleja diseño + ventas reales', () => {
  setStockAbsolute(KEY_M, -3);
  setStockAbsolute(KEY_L, 9);
  const design = addCatalogDesign({ name: 'Toro Dorado', photoId: 'photo-toro', clientVisible: true, placement: 'back' });
  createOrder({
    lines: [makeCartLine({ size: 'L', qty: 2, designId: design.id, designName: design.name, designCode: design.code })],
    customer: null,
    addressId: null,
    walkIn: { name: 'Privado', phone: '+504 9999-9999', address: 'Casa Privada' },
    shipping: 0,
    deposit: 70000,
    paymentMethod: 'Efectivo',
    workType: 'DTF Espalda',
    notes: '',
    photoId: design.photoId,
    status: 'en_produccion',
    designId: design.id,
    designName: design.name,
    designCode: design.code
  });

  const pub = buildPublicCatalog(getState());
  assert.equal(pub.stock?.[`${COLOR_BLACK}|M`], undefined); // negativos no aparecen disponibles
  assert.equal(pub.stock?.[`${COLOR_BLACK}|L`], 7);
  assert.equal(pub.designs?.length, 1);
  assert.equal(pub.designs?.[0].soldCount, 2);
  assert.equal('customers' in pub, false);
  assert.equal('orders' in pub, false);
  assert.equal(pub.activeCampaign, 'all');
  assert.deepEqual(pub.campaigns, [...DEFAULT_CAMPAIGNS]);
});

test('21. parseStorefrontHash aísla enlaces públicos por temática y rechaza hashes internos/admin', () => {
  assert.deepEqual(parseStorefrontHash('#tienda'), { isPublic: true, campaign: null, legacyToken: null });
  assert.deepEqual(parseStorefrontHash('#tienda/ranchero'), { isPublic: true, campaign: 'ranchero', legacyToken: null });
  assert.deepEqual(parseStorefrontHash('#tienda/turistico'), { isPublic: true, campaign: 'turistico', legacyToken: null });
  assert.deepEqual(parseStorefrontHash('#tienda/cristiana'), { isPublic: true, campaign: 'cristiana', legacyToken: null });
  assert.deepEqual(parseStorefrontHash('#tienda?camp=Cristiana'), { isPublic: true, campaign: 'Cristiana', legacyToken: null });
  assert.deepEqual(parseStorefrontHash('#catalogo/ranchero'), { isPublic: true, campaign: 'ranchero', legacyToken: null });
  assert.deepEqual(parseStorefrontHash('#catalogo=eyJhIjoxfQ'), { isPublic: true, campaign: null, legacyToken: 'eyJhIjoxfQ' });
  assert.deepEqual(parseStorefrontHash('#tienda/todas'), { isPublic: true, campaign: null, legacyToken: null });

  assert.equal(parseStorefrontHash('').isPublic, false);
  assert.equal(parseStorefrontHash('#pedido=abc123').isPublic, false);
  assert.equal(parseStorefrontHash('#inventario').isPublic, false);
});

test('22. buildThemeShareUrl, campaignsMatch, resolveCampaignName y resolveMockupScene funcionan con o sin tildes', () => {
  const origin = 'https://creativos-t-shirt.web.app/';
  assert.equal(buildThemeShareUrl(origin, 'all'), 'https://creativos-t-shirt.web.app/#tienda');
  assert.equal(buildThemeShareUrl(origin, 'Ranchero'), 'https://creativos-t-shirt.web.app/#tienda/ranchero');
  assert.equal(buildThemeShareUrl(origin, 'Turístico'), 'https://creativos-t-shirt.web.app/#tienda/turistico');
  assert.equal(buildThemeShareUrl(origin, 'Cristiana'), 'https://creativos-t-shirt.web.app/#tienda/cristiana');
  assert.equal(buildThemeShareUrl(origin, 'Día del Padre'), 'https://creativos-t-shirt.web.app/#tienda/dia-del-padre');

  assert.equal(campaignsMatch('turistico', 'Turístico'), true);
  assert.equal(campaignsMatch('CRISTIANA', 'Cristiana'), true);
  assert.equal(campaignsMatch('ranchero', 'Cristiana'), false);

  assert.equal(resolveCampaignName('turistico', DEFAULT_CAMPAIGNS), 'Turístico');
  assert.equal(resolveCampaignName('cristiana', DEFAULT_CAMPAIGNS), 'Cristiana');
  assert.equal(resolveCampaignName('dia-del-padre', DEFAULT_CAMPAIGNS), 'Dia Del Padre');

  assert.equal(resolveMockupScene('Ranchero', null), 'ranchero');
  assert.equal(resolveMockupScene('Cristiana', null), 'cristiana');
  assert.equal(resolveMockupScene('Turístico', null), 'turistico');
  assert.equal(resolveMockupScene('Honduras', null), 'turistico');
  assert.equal(resolveMockupScene('all', 'Cristiana'), 'cristiana');
  assert.equal(resolveMockupScene('all', 'Turístico'), 'turistico');
  assert.equal(resolveMockupScene('all', null, 'ranchero'), 'ranchero');
});

test('23. webPreviewPhotoId es idempotente, no colisiona con maestros y buildPublicCatalog conserva photoId maestro para DTF', () => {
  const masterId = 'photo_rodeo_hd_01';
  const webId = webPreviewPhotoId(masterId);

  assert.equal(webId, `${masterId}${WEB_PREVIEW_SUFFIX}`);
  assert.notEqual(webId, masterId);
  assert.equal(isWebPreviewPhotoId(masterId), false);
  assert.equal(isWebPreviewPhotoId(webId), true);
  // Idempotencia: aplicar webPreviewPhotoId dos veces nunca agrega doble sufijo
  assert.equal(webPreviewPhotoId(webId), webId);
  assert.equal(webPreviewPhotoId(''), '');

  const d = addCatalogDesign({
    name: 'Rodeo HD',
    photoId: masterId,
    clientVisible: true,
    placement: 'back',
    campaign: 'Ranchero'
  });
  const pub = buildPublicCatalog(getState());
  const entry = pub.designs?.find((x) => x.id === d.id);
  assert.ok(entry);
  assert.equal(entry!.photoId, masterId);
  assert.equal(isWebPreviewPhotoId(entry!.photoId), false);
});

test('24. Caja Única: abono inicial + liquidación posterior en balancePaidAt se acreditan al corte correcto sin doble conteo SAR', () => {
  const t0 = 1700000000000;
  const tCut = t0 + 86400000; // corte al día siguiente
  const tPay = tCut + 3600000; // liquidación después del corte
  const state = createInitialState();
  state.orders = [
    {
      id: 'ord-cgs-1',
      folio: 101,
      createdAt: t0,
      updatedAt: tPay,
      customerName: 'María López',
      customerPhone: '99887766',
      status: 'entregado',
      items: [],
      subtotal: 100000,
      discount: 0,
      shippingCost: 0,
      total: 100000, // L 1,000.00
      deposit: 100000, // ya liquidado
      initialPaymentMethod: 'Efectivo',
      paymentMethod: 'Transferencia',
      balancePaidAt: tPay,
      balancePaidAmount: 60000, // L 600 liquidados después del corte
      balancePaymentMethod: 'Transferencia',
      notes: ''
    } as any
  ];

  // Corte 1 (antes de tCut): solo debe contar el anticipo inicial de L 400 en Efectivo
  const beforeCut = computeTShirtPeriodMetrics(state, { startMs: t0 - 1000, endMs: tCut });
  assert.equal(beforeCut.periodCash, 400);
  assert.equal(beforeCut.periodTransfer, 0);
  assert.equal(beforeCut.periodTotalCollected, 400);

  // Corte 2 (después de tCut): solo debe contar la liquidación de L 600 en Transferencia
  const afterCut = computeTShirtPeriodMetrics(state, { startMs: tCut });
  assert.equal(afterCut.periodCash, 0);
  assert.equal(afterCut.periodTransfer, 600);
  assert.equal(afterCut.periodTotalCollected, 600);

  // Espejo SAR emitido desde Camisas 3D se detecta para excluirlo de Caja/Dashboard
  assert.equal(isCgsSarMirrorSale({ originalQuoteId: 'cgs-order:ord-cgs-1' }), true);
  assert.equal(isCgsSarMirrorSale({ originalQuoteId: 'quote-123' }), false);
  assert.equal(isCgsSarMirrorSale({}), false);
});

test('25. snapshotBalances preserva el stock exacto tras archivar movimientos históricos en cgs_archive', () => {
  const base = createInitialState();
  base.snapshotBalances = { [KEY_M]: 15 };
  base.lastArchivedAt = 1700000005000;
  base.movements = [{ id: 'm-new', key: KEY_M, delta: -3, reason: 'venta', at: 1700000010000 }];

  const { stock, everStocked } = computeStock(base);
  assert.equal(stock.get(KEY_M), 12);
  assert.equal(everStocked.has(KEY_M), true);

  const normalized = normalize(base);
  assert.equal(normalized.snapshotBalances?.[KEY_M], 15);
  assert.equal(normalized.lastArchivedAt, 1700000005000);
});

test('26. Motor térmico 4x6 genera comandos ZPL II y TSPL válidos con código de barras y datos de envío', () => {
  const label = {
    source: 'tshirt' as const,
    storeName: 'Creativos Gift Shop',
    storePhone: '9999-0000',
    folioLabel: 'CGS-0099',
    rawFolio: 'CGS-0099',
    dateStr: '23/12/2026',
    carrier: 'Boxful',
    trackingNumber: 'BXF-998877',
    recipientName: 'Carlos Mejía',
    recipientPhone: '8877-6655',
    recipientAddress: 'Col. Kennedy, Bloque 4, Tegucigalpa',
    totalUnits: 2,
    itemsSummary: ['2x Camisa DTF M Negra'],
    totalFormatted: 'L 700.00',
    balanceAmount: 0,
    balanceFormatted: 'L 0.00',
    paymentStatus: 'PAGADO 100%',
    notes: 'Entregar por la tarde'
  };

  const zpl = buildSingleLabelZpl(label, 1);
  assert.ok(zpl.startsWith('^XA') && zpl.includes('^XZ'));
  assert.ok(zpl.includes('BXF-998877'));
  assert.ok(zpl.includes('CARLOS') || zpl.includes('Carlos'));

  const tspl = buildSingleLabelTspl(label, '4x6', 2);
  assert.ok(tspl.includes('SIZE 100 mm, 150 mm'));
  assert.ok(tspl.includes('BARCODE'));
  assert.ok(tspl.includes('PRINT 2,1'));
});

test('27. WebAssembly Rust (public/creativos_core.wasm) ejecuta cálculo fiscal SAR, Recibo Sin Serie y ZPL exacto en centavos', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const wasmBytes = fs.readFileSync(path.resolve(process.cwd(), 'public', 'creativos_core.wasm'));
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const exp = instance.exports as any;

  const callWasm = (fn: string, payload: unknown) => {
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const input = enc.encode(JSON.stringify(payload));
    const ptr = exp.wasm_alloc(input.length);
    try {
      new Uint8Array(exp.memory.buffer, ptr, input.length).set(input);
      const rc = exp[fn](ptr, input.length);
      assert.equal(rc, 0, `WASM ${fn} devolvió rc=${rc}`);
      const outPtr = exp.wasm_last_ptr();
      const outLen = exp.wasm_last_len();
      return JSON.parse(dec.decode(new Uint8Array(exp.memory.buffer, outPtr, outLen)));
    } finally {
      exp.wasm_dealloc(ptr, input.length);
    }
  };

  const sar = callWasm('wasm_compute_fiscal', {
    documentKind: 'FACTURA_SAR',
    lines: [{ description: 'Camisa 3D DTF', quantity: 2, unitPriceCents: 35000, isTaxable: true }]
  });
  assert.equal(sar.breakdown.isFiscal, true);
  assert.equal(sar.breakdown.total, 70000);
  assert.equal(sar.breakdown.taxableBase15 + sar.breakdown.isv15, 70000);
  assert.equal(sar.formatted.total, 'L 700.00');

  const recibo = callWasm('wasm_compute_fiscal', {
    documentKind: 'RECIBO_SIN_SERIE',
    lines: [{ description: 'Camisa 3D DTF', quantity: 1, unitPriceCents: 35000, isTaxable: true }]
  });
  assert.equal(recibo.breakdown.isFiscal, false);
  assert.equal(recibo.breakdown.legalFooter, 'ESTE NO ES UN DOCUMENTO FISCAL');

  const zplRes = callWasm('wasm_render_thermal_label', {
    language: 'zpl',
    paper: '4x6',
    copies: 1,
    label: {
      storeName: 'Creativos Gift Shop',
      folioLabel: 'CGS-0777',
      dateStr: '24/12/2026',
      carrier: 'Boxful',
      trackingNumber: 'BXF-WASM-77',
      recipientName: 'Sofía Hernández',
      totalUnits: 1,
      totalCents: 35000,
      balanceCents: 0
    }
  });
  assert.ok(zplRes.payload.startsWith('^XA') && zplRes.payload.includes('BXF-WASM-77'));
});

test('28. Catálogo público publica precio normal tachado (oferta) y descuento automático por volumen desde Ajustes', () => {
  const s = getState();
  s.settings.priceNormal = 30000;
  s.settings.priceCustom = 35000;
  s.settings.priceCompareAt = 42000;
  s.settings.enableWholesale = true;
  s.settings.wholesaleMin = 3;
  s.settings.priceWholesale = 30000;

  const pubOn = buildPublicCatalog(s);
  assert.equal(pubOn.priceNormal, 30000);
  assert.equal(pubOn.priceCustom, 35000);
  assert.equal(pubOn.priceCompareAt, 42000);
  assert.equal(pubOn.enableWholesale, true);
  assert.equal(pubOn.wholesaleMin, 3);
  assert.equal(pubOn.priceWholesale, 30000);

  // Al apagar oferta (compareAt <= priceCustom) y apagar mayoreo, el catálogo los desactiva limpiamente
  s.settings.priceCompareAt = 0;
  s.settings.enableWholesale = false;
  const pubOff = buildPublicCatalog(s);
  assert.equal(pubOff.priceCompareAt, 0);
  assert.equal(pubOff.enableWholesale, false);
});

test('29. SAR Acuerdo 739-2026 genera JSON DFE (CAEE, moneda Lempira, leyenda Art. 35-B), evento de anulación <=24h (Art. 41) y diagnóstico Art. 54-A', () => {
  const company: any = {
    name: 'Creativos Gift Shop',
    rtn: '0801-1990-123456',
    address: 'Tegucigalpa, Honduras',
    phone: '+504 9999-9999',
    email: 'hola@creativosgift.com',
    cai: 'A1B2C3-D4E5F6-112233-445566-778899-0A',
    billingRangeStart: '000-001-01-00000001',
    billingRangeEnd: '000-001-01-00001000',
    billingDeadline: '2027-06-30',
    currentInvoiceNumber: 42
  };
  const sale: any = {
    id: 'sale-739-1',
    folio: '000-001-01-00000042',
    cai: company.cai,
    date: '2027-01-10T10:00:00.000Z',
    items: [
      { id: 'p1', code: 'CGS-01', name: 'Camisa 3D DTF', price: 350, quantity: 2, isTaxable: true }
    ],
    subtotal: 608.7,
    taxAmount: 91.3,
    discount: 0,
    total: 700,
    paymentMethod: 'Transferencia',
    customerName: 'María López',
    documentType: 'FACTURA',
    status: 'active'
  };

  const dfe = buildSarDfeDocumentJson(sale, company, { ...DEFAULT_SAR_DFE_CONFIG, mode: 'DFE_PRUEBAS' });
  assert.equal(dfe.normativa, 'ACUERDO-739-2026');
  assert.equal(dfe.documento.moneda, 'HNL');
  assert.equal(dfe.documento.etiquetaMoneda, 'Lempira');
  assert.ok(dfe.documento.caee.startsWith('CAEE-SIM-'));
  assert.equal(dfe.documento.leyendaArt35B, ART_35B_GRAPHIC_LEGEND);
  assert.equal(dfe.documento.limiteTransmisionISO, '2027-01-11T10:00:00.000Z');
  assert.equal(dfe.totales.total, 700);
  assert.equal(dfe.pago.esElectronico, true);

  const cancelInTime = buildSarDfeCancellationJson(
    sale,
    company,
    DEFAULT_SAR_DFE_CONFIG,
    'Error de digitación',
    'admin',
    '2027-01-10T18:00:00.000Z'
  );
  assert.equal(cancelInTime.dentroPlazo24Horas, true);

  const cancelLate = buildSarDfeCancellationJson(
    sale,
    company,
    DEFAULT_SAR_DFE_CONFIG,
    'Fuera de plazo',
    'admin',
    '2027-01-11T12:00:00.000Z'
  );
  assert.equal(cancelLate.dentroPlazo24Horas, false);

  const diag = evaluateArt54ACompliance(company, DEFAULT_SAR_DFE_CONFIG);
  assert.equal(diag.systemReadyCount, 4);
  assert.equal(diag.systemTotalCount, 4);
  assert.equal(diag.businessReadyCount, 3); // falta solo Firma Electrónica Avanzada
});

test('30. Ola 1 Seguridad y Dinero: escapeHtml/safeImgSrc bloquean XSS, RBAC restringe Vendedor a POS y borradores no inflan Caja Única', () => {
  // 1. Escapado HTML y validación de URLs/colores
  assert.equal(escapeHtml(`<img src=x onerror="alert('xss')">`), '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;');
  assert.equal(safeImgSrc('javascript:alert(1)'), '');
  assert.equal(safeImgSrc('data:image/svg+xml;base64,PHN2Zz4='), '');
  assert.equal(safeImgSrc('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(safeCssColor('red; background:url(javascript:alert(1))'), '#94A3B8');
  assert.equal(safeCssColor('#0f172a'), '#0f172a');
  assert.ok(!jsString('</script><script>').includes('<'));

  // 2. RBAC por rol
  assert.equal(getDefaultPageForRole(UserRole.ADMIN), 'dashboard');
  assert.equal(getDefaultPageForRole(UserRole.VENDEDOR), 'pos');
  assert.equal(canAccessPage(UserRole.VENDEDOR, 'dashboard'), false);
  assert.equal(canAccessPage(UserRole.VENDEDOR, 'settings'), false);
  assert.equal(canAccessPage(UserRole.VENDEDOR, 'expenses'), false);
  assert.equal(canAccessPage(UserRole.VENDEDOR, 'reports'), false);
  assert.equal(canAccessPage(UserRole.VENDEDOR, 'sarBooks'), false);
  assert.equal(canAccessPage(UserRole.VENDEDOR, 'pos'), true);
  assert.equal(canAccessPage(UserRole.VENDEDOR, 'orders'), true);
  assert.equal(canAccessPage(UserRole.ADMIN, 'settings'), true);

  // 3. Borradores nunca suman efectivo/ventas en Caja Única
  const st = createInitialState();
  const now = Date.now();
  st.orders = [
    {
      id: 'ord-draft-1',
      folio: 501,
      createdAt: now,
      updatedAt: now,
      status: 'borrador',
      items: [],
      subtotal: 50000,
      discount: 0,
      shipping: 0,
      total: 50000,
      deposit: 50000,
      balance: 0,
      paymentMethod: 'Efectivo',
      notes: ''
    } as any
  ];
  const m = computeTShirtPeriodMetrics(st, { startMs: now - 60_000 });
  assert.equal(m.draftCount, 1);
  assert.equal(m.periodCash, 0);
  assert.equal(m.periodTotalCollected, 0);
  assert.equal(m.todaySold, 0);
});

test('31. Ola 2 Integridad: setStockAbsolute con snapshotBalances sin stock fantasma, remapeo en normalize, fechas HN y protección CSV', () => {
  // 1. setStockAbsolute NO debe duplicar stock archivado (snapshotBalances)
  const base = createInitialState();
  base.snapshotBalances = { [KEY_M]: 20 };
  base.movements = [];
  replaceState(base);

  assert.equal(computeStock(getState()).stock.get(KEY_M), 20);
  setStockAbsolute(KEY_M, 18);
  assert.equal(computeStock(getState()).stock.get(KEY_M), 18);
  setStockAbsolute(KEY_M, 25);
  assert.equal(computeStock(getState()).stock.get(KEY_M), 25);

  // 2. normalize() remapea llaves de snapshotBalances cuando se deduplican colores con el mismo nombre
  const dup = createInitialState();
  const dupColorId = 'c-bc-negro-dup';
  dup.colors.push({
    id: dupColorId,
    brandId: BRAND_ID,
    name: 'Negro',
    hex: '#1A1A1C',
    code: 'NEG',
    updatedAt: 0
  });
  dup.snapshotBalances = {
    [KEY_M]: 10,
    [vkey(BRAND_ID, dupColorId, 'm')]: 7
  };
  const normalized = normalize(dup);
  assert.equal(normalized.snapshotBalances?.[KEY_M], 17);
  assert.equal(normalized.snapshotBalances?.[vkey(BRAND_ID, dupColorId, 'M')], undefined);

  // 3. Fechas Honduras (UTC-6): conserva YYYY-MM-DD puro (gastos) y evita saltar ventas nocturnas al día siguiente
  assert.equal(toHondurasDateKey('2026-12-26'), '2026-12-26');
  // 8:30 PM hora Honduras del 26 dic 2026 = 02:30 UTC del 27 dic 2026
  assert.equal(toHondurasDateKey('2026-12-27T02:30:00.000Z'), '2026-12-26');

  // 4. Clasificación de pagos: "Deposito" es Transferencia y "POS BAC" es Tarjeta
  assert.equal(classifyPaymentMethod('Deposito'), 'transfer');
  assert.equal(classifyPaymentMethod('Depósito BAC'), 'transfer');
  assert.equal(classifyPaymentMethod('POS BAC'), 'card');
  assert.equal(classifyPaymentMethod('Tarjeta Visa'), 'card');

  // 5. Protección contra CSV Formula Injection
  assert.equal(escapeCsvCell('=CMD|\' /C calc\'!A0'), `"'=CMD|' /C calc'!A0"`.replace(/"/g, '') ? `'=CMD|' /C calc'!A0` : '');
  assert.equal(escapeCsvCell('+SUM(A1:A5)'), `'+SUM(A1:A5)`);
  assert.equal(escapeCsvCell('-10+20'), `'-10+20`);
  assert.equal(escapeCsvCell('@IMPORTXML("http://evil")'), `"'@IMPORTXML(""http://evil"")"` );
  assert.equal(escapeCsvCell(125.5), '125.5');
  const csvOut = toCSV([['Cliente', 'Monto'], ['=HYPERLINK("http://evil")', 350]]);
  assert.ok(csvOut.includes(`"'=HYPERLINK(""http://evil"")",350`));
});

test('32. Ola 2 Rust WASM recompilado: Deposito clasifica como transfer (no card) y sarConfig exige todayIso válido', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const wasmBytes = fs.readFileSync(path.resolve(process.cwd(), 'public', 'creativos_core.wasm'));
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const exp = instance.exports as any;

  const callWasmRaw = (fn: string, payload: unknown) => {
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const input = enc.encode(JSON.stringify(payload));
    const ptr = exp.wasm_alloc(input.length);
    try {
      new Uint8Array(exp.memory.buffer, ptr, input.length).set(input);
      const rc = exp[fn](ptr, input.length);
      const outPtr = exp.wasm_last_ptr();
      const outLen = exp.wasm_last_len();
      return { rc, data: JSON.parse(dec.decode(new Uint8Array(exp.memory.buffer, outPtr, outLen))) };
    } finally {
      exp.wasm_dealloc(ptr, input.length);
    }
  };

  // Caja Única: Deposito -> transfer, POS BAC -> card
  const t = 1700000100000;
  const caja = callWasmRaw('wasm_compute_caja_unica', {
    posSales: [],
    shirtOrders: [
      { id: 'o1', createdAtMs: t, status: 'entregado', deleted: false, total: 50000, deposit: 50000, paymentMethod: 'Deposito' },
      { id: 'o2', createdAtMs: t, status: 'entregado', deleted: false, total: 35000, deposit: 35000, paymentMethod: 'POS BAC' }
    ],
    window: { startMs: t - 1000 },
    openingCash: 0,
    cashExpenses: 0,
    cashRefunds: 0
  });
  assert.equal(caja.rc, 0);
  assert.equal(caja.data.tshirt.transfer, 50000);
  assert.equal(caja.data.tshirt.card, 35000);

  // sarConfig sin todayIso debe devolver error explícito (sin fecha hardcoded 2026-12-24)
  const missingDate = callWasmRaw('wasm_compute_fiscal', {
    documentKind: 'FACTURA_SAR',
    lines: [],
    sarConfig: {
      cai: 'A1B2C3-D4E5F6-112233-445566-778899-0A',
      billingRangeStart: '000-001-01-00000001',
      billingRangeEnd: '000-001-01-00001000',
      billingDeadline: '2027-06-30',
      currentInvoiceNumber: 1
    }
  });
  assert.equal(missingDate.rc, 1);
  assert.ok(String(missingDate.data.error || '').includes('todayIso'));
});

test('33. Ola 3 Menú Simplificado: 4 grupos claros, Admin ve 12 ítems y Vendedor ve 9 ítems sin módulos restringidos', () => {
  assert.equal(MENU_GROUPS.length, 4);
  const adminGroups = getVisibleMenuGroups(UserRole.ADMIN);
  const adminIds = adminGroups.flatMap((g) => g.items.map((i) => i.id));
  assert.equal(adminGroups.length, 4);
  assert.equal(adminIds.length, 12);
  assert.equal(new Set(adminIds).size, adminIds.length); // sin duplicados

  const vendorGroups = getVisibleMenuGroups(UserRole.VENDEDOR);
  const vendorIds = vendorGroups.flatMap((g) => g.items.map((i) => i.id));
  assert.equal(vendorGroups.length, 3); // no ve el grupo Administración
  assert.ok(!vendorIds.includes('dashboard'));
  assert.ok(!vendorIds.includes('reports'));
  assert.ok(!vendorIds.includes('settings'));
  assert.ok(!vendorIds.includes('expenses'));
  assert.ok(!vendorIds.includes('sarBooks'));
  assert.ok(vendorIds.includes('pos'));
  assert.ok(vendorIds.includes('orders'));
  assert.ok(vendorIds.includes('workshop'));
  assert.ok(vendorIds.includes('cashCut'));
});

test('34. Ola 4 Taller pedidos mixtos: camisa lisa NO hereda diseño ni foto de otra prenda del mismo pedido; orden estándar de tallas', () => {
  const printedItem: any = {
    id: 'it-1',
    brandId: 'b1',
    brandName: 'Bella+Canvas',
    colorId: 'c1',
    colorName: 'Negro',
    colorHex: '#111111',
    size: 'L',
    qty: 1,
    unitPrice: 35000,
    designId: 'd-gallo',
    designCode: 'D-01',
    designName: 'Gallo Ranchero',
    photoId: 'photo-gallo',
    placement: 'back'
  };
  const plainItem: any = {
    id: 'it-2',
    brandId: 'b1',
    brandName: 'Bella+Canvas',
    colorId: 'c2',
    colorName: 'Blanco',
    colorHex: '#FFFFFF',
    size: 'M',
    qty: 2,
    unitPrice: 30000
  };
  const mixedOrder: any = {
    items: [printedItem, plainItem],
    photoId: 'photo-gallo',
    designId: 'd-gallo',
    designCode: 'D-01',
    designName: 'Gallo Ranchero',
    placement: 'back',
    workType: 'DTF'
  };

  const resPrinted = resolveOrderItemDesign(mixedOrder, printedItem);
  assert.equal(resPrinted.hasPrint, true);
  assert.equal(resPrinted.photoId, 'photo-gallo');
  assert.equal(resPrinted.placement, 'back');
  assert.ok(resPrinted.designLabel.includes('Gallo Ranchero'));

  const resPlain = resolveOrderItemDesign(mixedOrder, plainItem);
  assert.equal(resPlain.hasPrint, false);
  assert.equal(resPlain.photoId, null);
  assert.equal(resPlain.orderPhotoId, null);
  assert.equal(resPlain.designName, null);
  assert.equal(resPlain.placement, null);
  assert.ok(resPlain.designLabel.toLowerCase().includes('lisa'));

  // Pedido uniforme legacy (ningún item tiene metadata propia, solo el pedido) SÍ hereda
  const legacyOrder: any = {
    items: [plainItem],
    photoId: 'photo-legacy',
    designId: null,
    designCode: null,
    designName: 'Logo Viejo',
    placement: 'center',
    workType: 'DTF'
  };
  const resLegacy = resolveOrderItemDesign(legacyOrder, plainItem);
  assert.equal(resLegacy.hasPrint, true);
  assert.equal(resLegacy.photoId, 'photo-legacy');

  // Orden estándar de tallas
  const sorted = ['XL', 'S', '3XL', 'M', 'XS', '2XL', 'L'].sort(compareShirtSize);
  assert.deepEqual(sorted, ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL']);
});

test('35. Ola 4 Seguridad MCP: adjust_pos_stock bloquea path traversal en productId', async () => {
  const mcpMod = await import('../mcp/server.mjs');
  const res = await mcpMod.handleJsonRpc({
    jsonrpc: '2.0',
    id: 99,
    method: 'tools/call',
    params: {
      name: 'adjust_pos_stock',
      arguments: { productId: '../pos_users/admin', delta: 5 }
    }
  });
  assert.ok(res?.error, 'Debe rechazar productId con path traversal');
  assert.ok(String(res.error.message).toLowerCase().includes('productid inválido'));
});

test('36. PDF Taller compacto: agrupa tallas del mismo color+diseño+ubicación y separa camisas lisas u otros diseños', async () => {
  const { groupOrderItemsForWorkshop } = await import('../src/tshirt/lib/printReports');
  const order: any = {
    workType: 'DTF',
    placement: 'back',
    photoId: 'p-gallo',
    designId: 'd1',
    designCode: 'D-01',
    designName: 'Gallo',
    items: [
      { id: '1', brandName: 'Bella+Canvas', colorName: 'Negro', colorHex: '#111111', size: 'XL', qty: 1, designId: 'd1', designCode: 'D-01', designName: 'Gallo', photoId: 'p-gallo', placement: 'back' },
      { id: '2', brandName: 'Bella+Canvas', colorName: 'Negro', colorHex: '#111111', size: 'S', qty: 2, designId: 'd1', designCode: 'D-01', designName: 'Gallo', photoId: 'p-gallo', placement: 'back' },
      { id: '3', brandName: 'Bella+Canvas', colorName: 'Negro', colorHex: '#111111', size: 'M', qty: 3, designId: 'd1', designCode: 'D-01', designName: 'Gallo', photoId: 'p-gallo', placement: 'back' },
      { id: '4', brandName: 'Bella+Canvas', colorName: 'Blanco', colorHex: '#FFFFFF', size: 'M', qty: 1 } // Camisa lisa en pedido mixto
    ]
  };
  const groups = groupOrderItemsForWorkshop(order);
  assert.equal(groups.length, 2, 'Debe consolidar las 3 tallas del mismo diseño en 1 tarjeta y dejar la camisa lisa aparte');
  assert.equal(groups[0].totalQty, 6);
  assert.deepEqual(
    groups[0].sizes.map((s) => `${s.size}x${s.qty}`),
    ['Sx2', 'Mx3', 'XLx1']
  );
  assert.equal(groups[1].resolved.hasPrint, false);
  assert.equal(groups[1].colorName, 'Blanco');
});

test('37. Ola 5 SAR DFE: sincroniza configuración desde Firestore (nube más reciente gana) y advierte CAEE-SIM', () => {
  // 1. Nube más reciente prevalece sobre localStorage vacío o viejo
  const merged = getSarDfeConfig({
    mode: 'DFE_PRUEBAS',
    hasElectronicSignature: true,
    signatureCertSerial: 'SAR-FEA-2027-99',
    updatedAt: Date.now() + 60_000
  });
  assert.equal(merged.mode, 'DFE_PRUEBAS');
  assert.equal(merged.hasElectronicSignature, true);
  assert.equal(merged.signatureCertSerial, 'SAR-FEA-2027-99');

  // 2. Detección de CAEE-SIM y niveles de advertencia (warning en pruebas, danger en producción)
  assert.equal(isSimulatedCaee('CAEE-SIM-1234-ABCD'), true);
  assert.equal(isSimulatedCaee('CAEE-REAL-9999-8888'), false);

  const warnSim = getCaeeWarningBanner('CAEE-SIM-1234', { ...DEFAULT_SAR_DFE_CONFIG, mode: 'DFE_PRUEBAS' });
  assert.equal(warnSim?.level, 'warning');

  const warnProdSim = getCaeeWarningBanner('CAEE-SIM-1234', { ...DEFAULT_SAR_DFE_CONFIG, mode: 'DFE_PRODUCCION' });
  assert.equal(warnProdSim?.level, 'danger');

  const warnProdIncomplete = getCaeeWarningBanner(undefined, {
    ...DEFAULT_SAR_DFE_CONFIG,
    mode: 'DFE_PRODUCCION',
    hasElectronicSignature: false,
    sarApiBaseUrl: ''
  });
  assert.equal(warnProdIncomplete?.level, 'danger');

  const warnProdCertified = getCaeeWarningBanner('CAEE-SAR-OFFICIAL-01', {
    ...DEFAULT_SAR_DFE_CONFIG,
    mode: 'DFE_PRODUCCION',
    hasElectronicSignature: true,
    sarApiBaseUrl: 'https://api.sar.gob.hn/dfe/v1'
  });
  assert.equal(warnProdCertified, null);
});

test('38. Ola 5 Cancelación 3D vinculada a SAR: detecta factura SAR activa y valida plazo 24h (Art. 41)', () => {
  const sales: any[] = [
    {
      id: 'sale-cancelled',
      folio: '000-001-01-00000010',
      documentType: 'FACTURA',
      status: 'cancelled',
      originalQuoteId: 'cgs-order:ord-100'
    },
    {
      id: 'sale-ticket',
      folio: 'TKT-001',
      documentType: 'TICKET',
      status: 'active',
      originalQuoteId: 'cgs-order:ord-100'
    },
    {
      id: 'sale-sar-cgs-ord-100',
      folio: '000-001-01-00000011',
      documentType: 'FACTURA',
      status: 'active',
      originalQuoteId: 'cgs-order:ord-100',
      date: '2027-02-01T10:00:00.000Z'
    }
  ];

  const found = findLinkedActiveSarSale({ id: 'ord-100' }, sales);
  assert.ok(found, 'Debe encontrar la factura SAR activa vinculada al pedido 3D');
  assert.equal(found?.folio, '000-001-01-00000011');

  const none = findLinkedActiveSarSale({ id: 'ord-sin-factura' }, sales);
  assert.equal(none, null);

  // Ventana de 24 horas Art. 41
  const now20h = Date.parse('2027-02-02T06:00:00.000Z');
  const now26h = Date.parse('2027-02-02T12:00:00.000Z');
  assert.equal(isWithinSar24hCancellationWindow('2027-02-01T10:00:00.000Z', now20h), true);
  assert.equal(isWithinSar24hCancellationWindow('2027-02-01T10:00:00.000Z', now26h), false);
});









