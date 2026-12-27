import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  where,
  writeBatch,
  type Firestore
} from 'firebase/firestore';
import { getFirebaseAuth, getFirebaseDb } from './firebaseClient';
import { db, db_engine } from './storageService';
import { logger } from './logger';

export const POS_COLLECTIONS = {
  products: 'pos_products',
  categories: 'pos_categories',
  customers: 'pos_customers',
  sales: 'pos_sales',
  quotes: 'pos_quotes',
  credits: 'pos_credits',
  creditNotes: 'pos_credit_notes',
  expenses: 'pos_expenses',
  cashCuts: 'pos_cash_cuts',
  consumables: 'pos_consumables',
  suppliers: 'pos_suppliers',
  promotions: 'pos_promotions',
  branches: 'pos_branches',
  inventoryHistory: 'pos_inventory_history',
  priceHistory: 'pos_price_history',
  orderTracking: 'pos_order_tracking',
  saleAttachments: 'pos_sale_attachments',
  auditLogs: 'pos_audit_logs',
  users: 'pos_users',
  staffDirectory: 'pos_staff_directory',
  settings: 'pos_settings',
  settingsPrivate: 'pos_settings_private',
  counters: 'pos_counters',
  cgsSync: 'cgs_sync',
  cgsPhotos: 'cgs_photos'
} as const;

export const SETTINGS_MAIN_DOC_ID = 'main';
export const SETTINGS_PRIVATE_DOC_ID = 'secrets';

export const COUNTER_IDS = {
  sarInvoice: 'sar_invoice',
  ticket: 'ticket',
  quote: 'quote',
  productCode: 'product_code'
} as const;

const PRIVATE_SETTINGS_FIELDS = [
  'id',
  'geminiApiKey',
  'boxfulApiKey',
  'boxfulSandbox',
  'masterPassword',
  'masterPasswordHash',
  'supabaseUrl',
  'supabaseKey',
  'updatedAt'
];

const ALLOWED_FIELDS: Record<string, string[]> = {
  pos_sales: [
    'id', 'folio', 'cai', 'date', 'items', 'subtotal', 'taxAmount', 'discount',
    'total', 'cost', 'paymentMethod', 'paymentDetails', 'customerId', 'customerName',
    'userId', 'branchId', 'status', 'pointsUsed', 'pointsMonetaryValue', 'documentType',
    'originalQuoteId', 'fulfillmentStatus', 'shippingDetails', 'isOrder', 'deliveryDate',
    'deposit', 'balance', 'balancePaymentDate', 'balancePaymentMethod', 'balancePaid',
    'eventOccasion', 'eventDate', 'dedication', 'fulfillmentHistory', 'designAssets',
    'caee', 'dfeStatus', 'dfeConsultUrl', 'dfeTransmittedAt', 'dfeTransmissionDeadline',
    'dfeCancellationEventId', 'updatedAt', 'createdAt'
  ],
  pos_products: [
    'id', 'code', 'name', 'description', 'categoryId', 'price', 'cost', 'stock',
    'minStock', 'enableLowStockAlert', 'image', 'isTaxable', 'providerId', 'active',
    'updatedAt', 'type', 'comboItems', 'showInCatalog'
  ],
  pos_categories: ['id', 'name', 'color', 'icon', 'defaultMinStock', 'active', 'updatedAt'],
  pos_customers: [
    'id', 'code', 'type', 'name', 'legalRepresentative', 'email', 'phone',
    'dni', 'rtn', 'address', 'birthDate', 'points', 'level', 'giftCoins',
    'totalSpent', 'active', 'updatedAt'
  ],
  pos_quotes: [
    'id', 'folio', 'date', 'items', 'subtotal', 'taxAmount', 'discount', 'total',
    'cost', 'customerId', 'customerName', 'userId', 'branchId', 'expirationDate',
    'status', 'paymentDetails', 'pointsUsed', 'pointsMonetaryValue', 'documentType',
    'originalQuoteId', 'fulfillmentStatus', 'shippingDetails', 'isOrder',
    'deliveryDate', 'deposit', 'balance', 'eventOccasion', 'eventDate', 'dedication',
    'createdAt', 'updatedAt'
  ],
  pos_credits: [
    'id', 'customerId', 'saleId', 'principal', 'totalAmount', 'paidAmount', 'status',
    'dueDate', 'createdAt', 'payments', 'interestRate', 'termMonths', 'monthlyPayment',
    'updatedAt'
  ],
  pos_credit_notes: [
    'id', 'folio', 'saleId', 'customerId', 'originalTotal', 'remainingAmount',
    'reason', 'date', 'status', 'refundMethod', 'updatedAt'
  ],
  pos_expenses: [
    'id', 'date', 'description', 'amount', 'categoryId',
    'paymentMethod', 'userId', 'branchId', 'active', 'created_at', 'updatedAt'
  ],
  pos_cash_cuts: [
    'id', 'date', 'userId', 'branchId', 'totalSales', 'cashExpected', 'cashCounted',
    'difference', 'details', 'openingCash', 'cardTotal', 'transferTotal', 'creditTotal',
    'creditPayments', 'orderPayments', 'cashExpenses', 'cashRefunds', 'updatedAt'
  ],
  pos_consumables: ['id', 'name', 'category', 'stock', 'minStock', 'cost', 'unit', 'active', 'updatedAt'],
  pos_suppliers: ['id', 'companyName', 'contactName', 'email', 'phone', 'rtn', 'address', 'active', 'updatedAt'],
  pos_promotions: [
    'id', 'name', 'type', 'value', 'startDate', 'endDate', 'active',
    'productIds', 'categoryIds', 'updatedAt'
  ],
  pos_branches: ['id', 'name', 'address', 'phone', 'manager', 'active', 'updatedAt'],
  pos_inventory_history: [
    'id', 'productId', 'date', 'type', 'quantity', 'previousStock', 'newStock',
    'reason', 'userId', 'referenceId', 'updatedAt'
  ],
  pos_price_history: ['id', 'productId', 'date', 'oldPrice', 'newPrice', 'oldCost', 'newCost', 'userId', 'updatedAt'],
  pos_order_tracking: ['id', 'sale_id', 'status', 'user_id', 'details', 'created_at', 'updatedAt'],
  pos_sale_attachments: [
    'id', 'sale_id', 'file_type', 'file_name', 'file_data', 'category',
    'created_at', 'updatedAt', 'chunks', 'totalChunks', 'totalBytes', 'size',
    'parentId', 'chunkIndex', 'data'
  ],
  pos_audit_logs: ['id', 'date', 'userId', 'branchId', 'module', 'action', 'details', 'updatedAt'],
  pos_users: ['id', 'firebaseUid', 'legacyId', 'name', 'email', 'role', 'branchId', 'active', 'createdAt', 'updatedAt'],
  pos_staff_directory: ['id', 'name', 'role', 'branchId', 'active', 'updatedAt'],
  pos_settings: [
    'id', 'name', 'rtn', 'address', 'phone', 'email', 'whatsappNumber',
    'showFloatingWhatsapp', 'whatsappTemplate', 'cai', 'billingRangeStart',
    'billingRangeEnd', 'billingDeadline', 'currentInvoiceNumber', 'currentTicketNumber',
    'currentProductCode', 'currentQuoteNumber', 'printerSize', 'logo',
    'moneyPerPoint', 'pointValue', 'defaultCreditRate', 'defaultCreditTerm',
    'creditDueDateAlertDays', 'enableCreditAlerts', 'themeColor', 'autoSync',
    'lastBackupDate', 'lastCloudSync', 'lastCloudPush', 'logoObjectFit',
    'thanksMessage', 'warrantyPolicy', 'returnPolicy', 'barcodeWidth',
    'barcodeHeight', 'showLogoOnBarcode', 'barcodeLogoSize', 'legalOwnerName',
    'legalCity', 'darkMode', 'enableBeep', 'currentSeason', 'deviceId',
    'boxfulSandbox', 'sarDfeConfig', 'updatedAt'
  ],
  pos_settings_private: PRIVATE_SETTINGS_FIELDS,
  pos_counters: ['id', 'value', 'prefix', 'updatedAt', 'updatedBy']
};

const TABLE_MAP: Record<string, string> = {
  products: POS_COLLECTIONS.products,
  pos_products: POS_COLLECTIONS.products,
  categories: POS_COLLECTIONS.categories,
  pos_categories: POS_COLLECTIONS.categories,
  customers: POS_COLLECTIONS.customers,
  pos_customers: POS_COLLECTIONS.customers,
  sales: POS_COLLECTIONS.sales,
  pos_sales: POS_COLLECTIONS.sales,
  quotes: POS_COLLECTIONS.quotes,
  pos_quotes: POS_COLLECTIONS.quotes,
  credits: POS_COLLECTIONS.credits,
  pos_credits: POS_COLLECTIONS.credits,
  creditNotes: POS_COLLECTIONS.creditNotes,
  credit_notes: POS_COLLECTIONS.creditNotes,
  pos_credit_notes: POS_COLLECTIONS.creditNotes,
  expenses: POS_COLLECTIONS.expenses,
  pos_expenses: POS_COLLECTIONS.expenses,
  cashCuts: POS_COLLECTIONS.cashCuts,
  cash_cuts: POS_COLLECTIONS.cashCuts,
  pos_cash_cuts: POS_COLLECTIONS.cashCuts,
  consumables: POS_COLLECTIONS.consumables,
  pos_consumables: POS_COLLECTIONS.consumables,
  suppliers: POS_COLLECTIONS.suppliers,
  pos_suppliers: POS_COLLECTIONS.suppliers,
  promotions: POS_COLLECTIONS.promotions,
  pos_promotions: POS_COLLECTIONS.promotions,
  branches: POS_COLLECTIONS.branches,
  pos_branches: POS_COLLECTIONS.branches,
  inventoryHistory: POS_COLLECTIONS.inventoryHistory,
  inventory_history: POS_COLLECTIONS.inventoryHistory,
  pos_inventory_history: POS_COLLECTIONS.inventoryHistory,
  priceHistory: POS_COLLECTIONS.priceHistory,
  price_history: POS_COLLECTIONS.priceHistory,
  pos_price_history: POS_COLLECTIONS.priceHistory,
  orderTracking: POS_COLLECTIONS.orderTracking,
  order_tracking: POS_COLLECTIONS.orderTracking,
  pos_order_tracking: POS_COLLECTIONS.orderTracking,
  saleAttachments: POS_COLLECTIONS.saleAttachments,
  sale_attachments: POS_COLLECTIONS.saleAttachments,
  pos_sale_attachments: POS_COLLECTIONS.saleAttachments,
  auditLogs: POS_COLLECTIONS.auditLogs,
  audit_logs: POS_COLLECTIONS.auditLogs,
  pos_audit_logs: POS_COLLECTIONS.auditLogs,
  users: POS_COLLECTIONS.users,
  pos_users: POS_COLLECTIONS.users,
  staffDirectory: POS_COLLECTIONS.staffDirectory,
  pos_staff_directory: POS_COLLECTIONS.staffDirectory,
  settings: POS_COLLECTIONS.settings,
  pos_settings: POS_COLLECTIONS.settings,
  settings_private: POS_COLLECTIONS.settingsPrivate,
  pos_settings_private: POS_COLLECTIONS.settingsPrivate,
  counters: POS_COLLECTIONS.counters,
  pos_counters: POS_COLLECTIONS.counters
};

function stripUndefinedDeep<T>(obj: T): T {
  if (obj === null || obj === undefined || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(stripUndefinedDeep) as unknown as T;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj as Record<string, any>)) {
    if (v !== undefined) out[k] = stripUndefinedDeep(v);
  }
  return out as T;
}

export class FirebasePosService {
  static async getClient(): Promise<{ fs: Firestore } | null> {
    try {
      const auth = getFirebaseAuth();
      if (!auth.currentUser) return null;
      return { fs: getFirebaseDb() };
    } catch (err) {
      logger.warn('⚠️ [Firestore] No se pudo obtener cliente Firestore:', err);
      return null;
    }
  }

  static getDirectDb(): Firestore {
    return getFirebaseDb();
  }

  static getCloudTableName(tableName: string): string {
    return TABLE_MAP[tableName] || tableName;
  }

  static getAllowedFields(tableName: string): string[] {
    const col = this.getCloudTableName(tableName);
    return ALLOWED_FIELDS[col] || [];
  }

  static getCounterIds() {
    return COUNTER_IDS;
  }

  static sanitizeRecord(tableName: string, record: any): Record<string, any> {
    const col = this.getCloudTableName(tableName);
    const allowed = ALLOWED_FIELDS[col];
    const clean: Record<string, any> = {};
    if (allowed && allowed.length > 0) {
      for (const k of allowed) {
        if (record && record[k] !== undefined) clean[k] = record[k];
      }
    } else if (record && typeof record === 'object') {
      for (const [k, v] of Object.entries(record)) {
        if (k !== '_synced' && v !== undefined) clean[k] = v;
      }
    }
    if (!clean.updatedAt) clean.updatedAt = db.getLocalNowISO();
    if (col === POS_COLLECTIONS.customers) {
      if (clean.type !== 'Natural' && clean.type !== 'Juridico') clean.type = 'Natural';
      if (!clean.level || typeof clean.level !== 'string') clean.level = 'Bronce';
      if (typeof clean.points !== 'number' || !Number.isFinite(clean.points) || clean.points < 0) {
        clean.points = 0;
      }
    }
    if (col === POS_COLLECTIONS.settings) {
      clean.id = SETTINGS_MAIN_DOC_ID;
      delete clean.geminiApiKey;
      delete clean.boxfulApiKey;
      delete clean.masterPassword;
      delete clean.masterPasswordHash;
      delete clean.supabaseUrl;
      delete clean.supabaseKey;
    }
    return stripUndefinedDeep(clean);
  }

  static async allocateCounter(
    counterId: string,
    floor = 0,
    prefix = '',
    fsOverride?: Firestore
  ): Promise<number> {
    const fs = fsOverride || (await this.getClient())?.fs || getFirebaseDb();
    const ref = doc(fs, POS_COLLECTIONS.counters, counterId);
    const uid = getFirebaseAuth().currentUser?.uid || 'system';
    return await runTransaction(fs, async (tx) => {
      const snap = await tx.get(ref);
      const current = snap.exists() ? Number(snap.data().value || 0) : 0;
      const next = Math.max(current, floor) + 1;
      const payload = stripUndefinedDeep({
        id: counterId,
        value: next,
        prefix: prefix || (snap.exists() ? snap.data().prefix : undefined),
        updatedAt: db.getLocalNowISO(),
        updatedBy: uid
      });
      tx.set(ref, payload, { merge: true });
      return next;
    });
  }

  static async pushRecord(tableName: string, record: any): Promise<boolean> {
    const client = await this.getClient();
    if (!client) return false;
    const col = this.getCloudTableName(tableName);
    try {
      if (col === POS_COLLECTIONS.settings) {
        const mainData = this.sanitizeRecord(POS_COLLECTIONS.settings, record);
        await setDoc(doc(client.fs, POS_COLLECTIONS.settings, SETTINGS_MAIN_DOC_ID), mainData, { merge: true });
        if (
          record.geminiApiKey ||
          record.boxfulApiKey ||
          record.masterPassword ||
          record.masterPasswordHash
        ) {
          const privData = this.sanitizeRecord(POS_COLLECTIONS.settingsPrivate, {
            id: SETTINGS_PRIVATE_DOC_ID,
            geminiApiKey: record.geminiApiKey,
            boxfulApiKey: record.boxfulApiKey,
            boxfulSandbox: record.boxfulSandbox,
            masterPassword: record.masterPassword,
            masterPasswordHash: record.masterPasswordHash,
            updatedAt: db.getLocalNowISO()
          });
          await setDoc(doc(client.fs, POS_COLLECTIONS.settingsPrivate, SETTINGS_PRIVATE_DOC_ID), privData, {
            merge: true
          }).catch(() => {});
        }
        return true;
      }

      const clean = this.sanitizeRecord(col, record);
      const docId = String(clean.id || record.id || '');
      if (!docId) return false;
      await setDoc(doc(client.fs, col, docId), clean, { merge: true });
      return true;
    } catch (err) {
      logger.warn(`⚠️ [Firestore] pushRecord ${col} falló:`, err);
      return false;
    }
  }

  static async deleteFromTable(tableName: string, id: string): Promise<boolean> {
    const client = await this.getClient();
    if (!client || !id) return false;
    const col = this.getCloudTableName(tableName);
    try {
      await deleteDoc(doc(client.fs, col, id));
      return true;
    } catch (err) {
      logger.warn(`⚠️ [Firestore] deleteFromTable ${col}/${id}:`, err);
      return false;
    }
  }

  static async clearCloudTable(tableName: string): Promise<{ success: boolean; count: number }> {
    const client = await this.getClient();
    if (!client) return { success: false, count: 0 };
    const col = this.getCloudTableName(tableName);
    const snap = await getDocs(collection(client.fs, col));
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 400) {
      const batch = writeBatch(client.fs);
      for (const d of docs.slice(i, i + 400)) batch.delete(d.ref);
      await batch.commit();
    }
    return { success: true, count: docs.length };
  }

  static async testConnection(): Promise<{ success: boolean; message: string }> {
    const client = await this.getClient();
    if (!client) return { success: false, message: 'Inicia sesión con Firebase Auth para conectar con la nube.' };
    try {
      await getDoc(doc(client.fs, POS_COLLECTIONS.settings, SETTINGS_MAIN_DOC_ID));
      return { success: true, message: 'Conectado a Firestore (creativos-t-shirt)' };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Error conectando a Firestore' };
    }
  }

  static async getRemoteCounts(): Promise<Record<string, number>> {
    const client = await this.getClient();
    if (!client) return {};
    const cols = ['products', 'categories', 'customers', 'sales', 'credits', 'expenses', 'cashCuts'];
    const counts: Record<string, number> = {};
    await Promise.all(
      cols.map(async (k) => {
        try {
          const snap = await getDocs(collection(client.fs, this.getCloudTableName(k)));
          counts[k] = snap.size;
        } catch {
          counts[k] = 0;
        }
      })
    );
    return counts;
  }

  static async pullSettingsMain(fsOverride?: Firestore): Promise<Record<string, any> | null> {
    const fs = fsOverride || (await this.getClient())?.fs;
    if (!fs) return null;
    try {
      const mainSnap = await getDoc(doc(fs, POS_COLLECTIONS.settings, SETTINGS_MAIN_DOC_ID));
      if (!mainSnap.exists()) return null;
      const merged: Record<string, any> = { id: SETTINGS_MAIN_DOC_ID, ...mainSnap.data() };
      try {
        const privSnap = await getDoc(doc(fs, POS_COLLECTIONS.settingsPrivate, SETTINGS_PRIVATE_DOC_ID));
        if (privSnap.exists()) Object.assign(merged, privSnap.data());
      } catch {
        /* non-admin staff cannot read pos_settings_private */
      }
      return merged;
    } catch {
      return null;
    }
  }

  static async pullAll(): Promise<boolean> {
    const client = await this.getClient();
    if (!client) return false;
    const pairs: Array<[string, any]> = [
      [POS_COLLECTIONS.products, db_engine.products],
      [POS_COLLECTIONS.categories, db_engine.categories],
      [POS_COLLECTIONS.customers, db_engine.customers],
      [POS_COLLECTIONS.sales, db_engine.sales],
      [POS_COLLECTIONS.quotes, db_engine.quotes],
      [POS_COLLECTIONS.credits, db_engine.credits],
      [POS_COLLECTIONS.creditNotes, db_engine.creditNotes],
      [POS_COLLECTIONS.expenses, db_engine.expenses],
      [POS_COLLECTIONS.cashCuts, db_engine.cashCuts],
      [POS_COLLECTIONS.consumables, db_engine.consumables],
      [POS_COLLECTIONS.suppliers, db_engine.suppliers],
      [POS_COLLECTIONS.promotions, db_engine.promotions],
      [POS_COLLECTIONS.branches, db_engine.branches],
      [POS_COLLECTIONS.inventoryHistory, db_engine.inventoryHistory]
    ];

    await Promise.all(
      pairs.map(async ([colName, table]) => {
        try {
          const snap = await getDocs(collection(client.fs, colName));
          const rows = snap.docs.map((d) => ({ id: d.id, ...d.data(), _synced: true }));
          if (rows.length > 0) await table.bulkPut(rows);
        } catch (err) {
          logger.warn(`⚠️ [Firestore] pullAll ${colName}:`, err);
        }
      })
    );

    const remoteSettings = await this.pullSettingsMain(client.fs);
    if (remoteSettings) {
      await db_engine.settings.put({ ...remoteSettings, id: SETTINGS_MAIN_DOC_ID });
    }
    return true;
  }

  static async pullDelta(): Promise<boolean> {
    const client = await this.getClient();
    if (!client) return false;
    const settings = await db.getSettings();
    const lastSync = settings.lastCloudSync || '';
    if (!lastSync) return await this.pullAll();

    const pairs: Array<[string, any]> = [
      [POS_COLLECTIONS.products, db_engine.products],
      [POS_COLLECTIONS.categories, db_engine.categories],
      [POS_COLLECTIONS.customers, db_engine.customers],
      [POS_COLLECTIONS.sales, db_engine.sales],
      [POS_COLLECTIONS.quotes, db_engine.quotes],
      [POS_COLLECTIONS.credits, db_engine.credits],
      [POS_COLLECTIONS.expenses, db_engine.expenses],
      [POS_COLLECTIONS.cashCuts, db_engine.cashCuts]
    ];

    await Promise.all(
      pairs.map(async ([colName, table]) => {
        try {
          const q = query(collection(client.fs, colName), where('updatedAt', '>=', lastSync));
          const snap = await getDocs(q);
          const rows = snap.docs.map((d) => ({ id: d.id, ...d.data(), _synced: true }));
          if (rows.length > 0) await table.bulkPut(rows);
        } catch {
          /* ignore */
        }
      })
    );
    return true;
  }

  static async syncAll(forceFull = false): Promise<{ success: boolean; message?: string }> {
    try {
      const ok = forceFull ? await this.pullAll() : await this.pullDelta();
      if (!ok) return { success: false, message: 'Sin sesión Firebase Auth activa' };
      const settings = await db.getSettings();
      settings.lastCloudSync = db.getLocalNowISO();
      await db_engine.settings.put({ ...settings, id: SETTINGS_MAIN_DOC_ID });
      return { success: true };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Error de sincronización' };
    }
  }

  static async checkSyncHealth(): Promise<{
    status: 'healthy' | 'warning' | 'critical';
    lastSync: string | null;
    minutesAgo: number;
  }> {
    const settings = await db.getSettings();
    const last = settings.lastCloudSync || null;
    if (!last) return { status: 'warning', lastSync: null, minutesAgo: 999 };
    const mins = Math.max(0, Math.round((Date.now() - new Date(last).getTime()) / 60000));
    return {
      status: mins <= 15 ? 'healthy' : mins <= 60 ? 'warning' : 'critical',
      lastSync: last,
      minutesAgo: mins
    };
  }

  static async fixConsistencyIssues(): Promise<{ fixed: number }> {
    return { fixed: 0 };
  }
}
