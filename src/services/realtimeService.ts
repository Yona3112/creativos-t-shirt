import { collection, doc, limit, onSnapshot, orderBy, query, setDoc } from 'firebase/firestore';
import { FirebasePosService, POS_COLLECTIONS } from './firebasePosService';
import { db, db_engine } from './storageService';
import { FulfillmentStatus } from '../types';
import { logger } from './logger';

type Listener = (payload: any) => void;

let unsubs: Array<() => void> = [];
let connected = false;

const listeners: Record<string, Listener[]> = {
  sales: [],
  products: [],
  customers: [],
  inventory: [],
  inventory_history: [],
  settings: [],
  credits: [],
  expenses: [],
  quotes: [],
  cash_cuts: []
};

export function onRealtimeChange(table: string, callback: Listener): () => void {
  if (!listeners[table]) listeners[table] = [];
  listeners[table].push(callback);
  return () => {
    listeners[table] = (listeners[table] || []).filter((fn) => fn !== callback);
  };
}

function emit(table: string, payload: any): void {
  for (const fn of listeners[table] || []) {
    try {
      fn(payload);
    } catch (err) {
      logger.warn(`⚠️ [Realtime] Error en listener de ${table}:`, err);
    }
  }
}

export async function subscribeToRealtime(): Promise<void> {
  if (connected) return;
  const client = await FirebasePosService.getClient();
  if (!client) return;

  const watch = (colName: string, key: string, dexieTable: any, maxDocs = 250) => {
    let firstSnap = true;
    const q = query(collection(client.fs, colName), orderBy('updatedAt', 'desc'), limit(maxDocs));
    const u = onSnapshot(
      q,
      async (snap) => {
        if (firstSnap) {
          firstSnap = false;
          return;
        }
        for (const ch of snap.docChanges()) {
          const data = { id: ch.doc.id, ...ch.doc.data(), _synced: true };
          if (ch.type === 'removed') {
            await dexieTable.delete(ch.doc.id).catch(() => {});
            emit(key, { action: 'DELETE', id: ch.doc.id });
          } else {
            await dexieTable.put(data).catch(() => {});
            emit(key, { action: ch.type === 'added' ? 'INSERT' : 'UPDATE', data });
          }
        }
      },
      (err) => logger.warn(`⚠️ [Realtime:${colName}]`, err?.message || err)
    );
    unsubs.push(u);
  };

  watch(POS_COLLECTIONS.sales, 'sales', db_engine.sales, 250);
  watch(POS_COLLECTIONS.products, 'products', db_engine.products, 400);
  watch(POS_COLLECTIONS.customers, 'customers', db_engine.customers, 400);
  watch(POS_COLLECTIONS.credits, 'credits', db_engine.credits, 250);
  watch(POS_COLLECTIONS.expenses, 'expenses', db_engine.expenses, 250);
  watch(POS_COLLECTIONS.quotes, 'quotes', db_engine.quotes, 200);
  watch(POS_COLLECTIONS.cashCuts, 'cash_cuts', db_engine.cashCuts, 100);
  connected = true;
}

export async function unsubscribeFromRealtime(): Promise<void> {
  for (const u of unsubs) {
    try {
      u();
    } catch {
      /* ignore */
    }
  }
  unsubs = [];
  connected = false;
}

export function isRealtimeConnected(): boolean {
  return connected;
}

export async function updateOrderStatusViaRPC(
  saleId: string,
  newStatus: FulfillmentStatus,
  details?: Record<string, any>
): Promise<{ success: boolean; error?: string }> {
  try {
    const existing = await db_engine.sales.get(saleId);
    if (!existing) return { success: false, error: 'Pedido no encontrado' };
    const nowIso = db.getLocalNowISO();
    const updated = {
      ...existing,
      fulfillmentStatus: newStatus,
      shippingDetails: details ? { ...(existing.shippingDetails || {}), ...details } : existing.shippingDetails,
      fulfillmentHistory: [...(existing.fulfillmentHistory || []), { status: newStatus, date: nowIso }],
      updatedAt: nowIso
    };
    await db_engine.sales.put(updated as any);
    const client = await FirebasePosService.getClient();
    if (client) {
      const clean = FirebasePosService.sanitizeRecord(POS_COLLECTIONS.sales, updated);
      await setDoc(doc(client.fs, POS_COLLECTIONS.sales, saleId), clean, { merge: true });
    }
    emit('sales', { action: 'UPDATE', data: updated });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error actualizando estado' };
  }
}
