import { computeStock } from '../tshirt/lib/inventory';
import type { AppState as TShirtState, Customer as TShirtCustomer, Order as TShirtOrder } from '../tshirt/lib/types';
import type { Customer as PosCustomer } from '../types';

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function centsToHnl(cents: number | undefined | null): number {
  return round2(Number(cents || 0) / 100);
}

export function todayIsoHonduras(ms = Date.now()): string {
  const safe = Number.isFinite(ms) ? ms : Date.now();
  return new Date(safe - 6 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Normaliza fechas (ISO completo, timestamp, Date o YYYY-MM-DD puro) a clave diaria Honduras (UTC-6).
 * Preserva cadenas `YYYY-MM-DD` (como gastos) sin desplazarlas un día hacia atrás por medianoche UTC.
 */
export function toHondurasDateKey(input?: string | Date | number | null): string {
  if (input === undefined || input === null || input === '') return todayIsoHonduras();
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms)) return todayIsoHonduras(ms);
    return trimmed.slice(0, 10);
  }
  if (input instanceof Date) {
    const ms = input.getTime();
    return Number.isFinite(ms) ? todayIsoHonduras(ms) : todayIsoHonduras();
  }
  return todayIsoHonduras(input);
}

export function normalizePhone8(raw: string | undefined | null): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length > 8 && digits.startsWith('504')) return digits.slice(3, 11);
  return digits.length >= 8 ? digits.slice(-8) : digits;
}

export function classifyPaymentMethod(raw: string | undefined | null): 'pendingStore' | 'cash' | 'card' | 'transfer' {
  const s = String(raw || '').trim().toLowerCase();
  if (s.includes('pendiente')) return 'pendingStore';
  if (s.includes('efectivo') || s === 'cash') return 'cash';
  const hasPosToken = /(^|[^a-z0-9])pos([^a-z0-9]|$)/.test(s);
  if (s.includes('tarj') || s.includes('card') || hasPosToken || s.includes('visa') || s.includes('master')) {
    return 'card';
  }
  if (
    s.includes('transf') ||
    s.includes('dep') ||
    s.includes('bac') ||
    s.includes('ficohsa') ||
    s.includes('atlant') ||
    s.includes('banpais') ||
    s.includes('occidente') ||
    s.includes('tigo')
  ) {
    return 'transfer';
  }
  return 'transfer';
}

export function collectedCentsForOrder(o: Partial<TShirtOrder>): number {
  const total = Math.max(0, Number(o.total || 0));
  return Math.max(0, Number(o.balance || 0)) === 0 ? total : Math.min(total, Math.max(0, Number(o.deposit || 0)));
}

/**
 * Identifica facturas SAR / Recibos emitidos desde Camisas 3D en `pos_sales`
 * para excluirlos de sumas duplicadas en Caja Única, Dashboard y Reportes Consolidados
 * (manteniéndolos siempre en Libros SAR y en Historial de Ventas).
 */
export function isCgsSarMirrorSale(sale: any): boolean {
  if (!sale || typeof sale !== 'object') return false;
  if (typeof sale.originalQuoteId === 'string' && sale.originalQuoteId.startsWith('cgs-order:')) {
    return true;
  }
  if (sale.shippingDetails && typeof sale.shippingDetails === 'object' && sale.shippingDetails.cgsOrderId) {
    return true;
  }
  return false;
}

export interface TShirtPeriodMetrics {
  todaySold: number;
  todayCollected: number;
  todayPending: number;
  todayOrdersCount: number;
  periodCash: number;
  periodCard: number;
  periodTransfer: number;
  periodPendingStore: number;
  periodTotalCollected: number;
  periodOrdersCount: number;
  activeProductionCount: number;
  draftCount: number;
  totalOrdersCount: number;
  totalBlankShirtUnits: number;
  readyMadeUnits: number;
  catalogDesignsCount: number;
}

export function computeTShirtPeriodMetrics(
  state: TShirtState,
  opts?: { startMs?: number; endMs?: number; todayIso?: string }
): TShirtPeriodMetrics {
  const startMs = opts?.startMs ?? 0;
  const endMs = opts?.endMs ?? Number.MAX_SAFE_INTEGER;
  const todayIso = opts?.todayIso || todayIsoHonduras(Date.now());

  const inv = computeStock(state);
  let totalBlankShirtUnits = 0;
  inv.stock.forEach((v) => {
    if (v > 0) totalBlankShirtUnits += v;
  });

  const readyMadeUnits = (state.readyMadeStock || [])
    .filter((r) => !r.deleted && (r.qty || 0) > 0)
    .reduce((acc, r) => acc + Number(r.qty || 0), 0);
  const catalogDesignsCount = (state.catalogDesigns || []).filter((d) => !d.deleted).length;

  let todaySold = 0;
  let todayCollected = 0;
  let todayPending = 0;
  let todayOrdersCount = 0;
  let periodCash = 0;
  let periodCard = 0;
  let periodTransfer = 0;
  let periodPendingStore = 0;
  let periodTotalCollected = 0;
  let periodOrdersCount = 0;
  let activeProductionCount = 0;
  let draftCount = 0;
  let totalOrdersCount = 0;

  for (const o of state.orders || []) {
    if (!o || o.deleted || o.status === 'cancelado') continue;
    if (o.status === 'borrador') {
      draftCount += 1;
      continue;
    }
    totalOrdersCount += 1;
    if (o.status === 'en_produccion') activeProductionCount += 1;

    const totalHnl = centsToHnl(o.total);
    const totalPaidCents = collectedCentsForOrder(o);
    const anyOrder = o as any;
    const balPaidAt = Number(anyOrder.balancePaidAt || 0);
    const balPaidCents =
      balPaidAt > 0 ? Math.min(totalPaidCents, Math.max(0, Number(anyOrder.balancePaidAmount || 0))) : 0;
    const initPaidCents = Math.max(0, totalPaidCents - balPaidCents);

    const initPaidHnl = centsToHnl(initPaidCents);
    const balPaidHnl = centsToHnl(balPaidCents);
    const remainingHnl = centsToHnl(Math.max(0, Number(o.balance || 0)));
    const createdAt = Number(o.createdAt || o.updatedAt || 0);

    if (todayIsoHonduras(createdAt) === todayIso) {
      todayOrdersCount += 1;
      todaySold = round2(todaySold + totalHnl);
      todayCollected = round2(todayCollected + initPaidHnl);
      todayPending = round2(todayPending + remainingHnl);
    }
    if (balPaidAt > 0 && balPaidHnl > 0 && todayIsoHonduras(balPaidAt) === todayIso) {
      todayCollected = round2(todayCollected + balPaidHnl);
    }

    const createdInPeriod = createdAt > startMs && createdAt <= endMs;
    if (createdInPeriod) {
      periodOrdersCount += 1;
      const mKind = classifyPaymentMethod(anyOrder.initialPaymentMethod || o.paymentMethod);
      if (mKind === 'pendingStore') {
        if (initPaidHnl > 0) {
          periodCash = round2(periodCash + initPaidHnl);
          periodTotalCollected = round2(periodTotalCollected + initPaidHnl);
        }
        if (remainingHnl > 0) {
          periodPendingStore = round2(periodPendingStore + remainingHnl);
        }
      } else if (initPaidHnl > 0) {
        if (mKind === 'cash') periodCash = round2(periodCash + initPaidHnl);
        else if (mKind === 'card') periodCard = round2(periodCard + initPaidHnl);
        else periodTransfer = round2(periodTransfer + initPaidHnl);
        periodTotalCollected = round2(periodTotalCollected + initPaidHnl);
      }
    }

    if (balPaidAt > 0 && balPaidHnl > 0 && balPaidAt > startMs && balPaidAt <= endMs) {
      if (!createdInPeriod) periodOrdersCount += 1;
      const bKind = classifyPaymentMethod(anyOrder.balancePaymentMethod || o.paymentMethod);
      if (bKind === 'cash' || bKind === 'pendingStore') periodCash = round2(periodCash + balPaidHnl);
      else if (bKind === 'card') periodCard = round2(periodCard + balPaidHnl);
      else periodTransfer = round2(periodTransfer + balPaidHnl);
      periodTotalCollected = round2(periodTotalCollected + balPaidHnl);
    }
  }

  return {
    todaySold,
    todayCollected,
    todayPending,
    todayOrdersCount,
    periodCash,
    periodCard,
    periodTransfer,
    periodPendingStore,
    periodTotalCollected,
    periodOrdersCount,
    activeProductionCount,
    draftCount,
    totalOrdersCount,
    totalBlankShirtUnits,
    readyMadeUnits,
    catalogDesignsCount
  };
}

export interface UnifiedCustomerRow {
  key: string;
  name: string;
  phone: string;
  normalizedPhone: string;
  email?: string;
  city?: string;
  source: 'tshirt' | 'pos' | 'both';
  tshirtCustomerId?: string;
  posCustomerId?: string;
  tshirtOrdersCount: number;
  tshirtTotalSpent: number;
  posTotalSpent: number;
  totalSpent: number;
  points: number;
  notes?: string;
}

export function mergeUnifiedCustomers(
  posCustomers: PosCustomer[] = [],
  tshirtCustomers: TShirtCustomer[] = [],
  tshirtOrders: TShirtOrder[] = []
): UnifiedCustomerRow[] {
  const map = new Map<string, UnifiedCustomerRow>();
  const activeOrders = (tshirtOrders || []).filter(
    (o) => !o.deleted && o.status !== 'cancelado' && o.status !== 'borrador'
  );

  const keyFor = (phone: string | undefined, name: string | undefined, id: string | undefined) => {
    const p = normalizePhone8(phone);
    if (p.length >= 6) return `ph:${p}`;
    const n = String(name || '').trim().toLowerCase();
    return n ? `nm:${n}` : `id:${id || Math.random().toString(36).slice(2, 8)}`;
  };

  for (const c of tshirtCustomers || []) {
    if (c.deleted) continue;
    const p = normalizePhone8(c.phone);
    const k = keyFor(c.phone, c.name, c.id);
    const orders = activeOrders.filter((o) => o.customerId === c.id || (p && normalizePhone8(o.shipTo?.phone) === p));
    const spent = round2(orders.reduce((acc, o) => acc + centsToHnl(o.total), 0));
    const defAddr = c.addresses?.find((a) => a.isDefault) || c.addresses?.[0];
    map.set(k, {
      key: k,
      name: c.name,
      phone: c.phone || '',
      normalizedPhone: p,
      city: defAddr?.city || defAddr?.department || undefined,
      source: 'tshirt',
      tshirtCustomerId: c.id,
      tshirtOrdersCount: orders.length,
      tshirtTotalSpent: spent,
      posTotalSpent: 0,
      totalSpent: spent,
      points: 0,
      notes: c.notes || undefined
    });
  }

  for (const c of posCustomers || []) {
    if (c.active === false) continue;
    const p = normalizePhone8(c.phone);
    const k = keyFor(c.phone, c.name, c.id);
    const spent = round2(Number(c.totalSpent || 0));
    const existing = map.get(k);
    if (existing) {
      existing.source = 'both';
      existing.posCustomerId = c.id;
      existing.posTotalSpent = spent;
      existing.totalSpent = round2(existing.tshirtTotalSpent + spent);
      existing.points = Number(c.points || 0);
      if (!existing.email && c.email) existing.email = c.email;
      if (!existing.city && c.address) existing.city = c.address;
    } else {
      map.set(k, {
        key: k,
        name: c.name,
        phone: c.phone || '',
        normalizedPhone: p,
        email: c.email || undefined,
        city: c.address || undefined,
        source: 'pos',
        posCustomerId: c.id,
        tshirtOrdersCount: 0,
        tshirtTotalSpent: 0,
        posTotalSpent: spent,
        totalSpent: spent,
        points: Number(c.points || 0)
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => b.totalSpent - a.totalSpent || a.name.localeCompare(b.name, 'es'));
}
