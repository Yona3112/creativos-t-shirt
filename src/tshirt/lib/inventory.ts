import type { AppState, Brand, CartLine, Cents, Color, Order, Settings } from './types';

export const vkey = (brandId: string, colorId: string, size: string) => `${brandId}|${colorId}|${size}`;

export const parseVKey = (key: string): { brandId: string; colorId: string; size: string } => {
  const [brandId = '', colorId = '', size = ''] = key.split('|');
  return { brandId, colorId, size };
};

export interface StockInfo {
  stock: Map<string, number>;
  /** variantes que alguna vez recibieron stock (compra / ajuste positivo) */
  everStocked: Set<string>;
}

export function computeStock(state: AppState): StockInfo {
  const stock = new Map<string, number>();
  const everStocked = new Set<string>();
  if (state.snapshotBalances && typeof state.snapshotBalances === 'object') {
    for (const [key, qty] of Object.entries(state.snapshotBalances)) {
      const n = Number(qty) || 0;
      if (n !== 0) {
        stock.set(key, (stock.get(key) || 0) + n);
        if (n > 0) everStocked.add(key);
      }
    }
  }
  for (const m of state.movements) {
    stock.set(m.key, (stock.get(m.key) || 0) + m.delta);
    if (m.delta > 0 && (m.reason === 'compra' || m.reason === 'ajuste')) everStocked.add(m.key);
  }
  return { stock, everStocked };
}

export function activeBrands(state: AppState): Brand[] {
  const seen = new Set<string>();
  const out: Brand[] = [];
  for (const b of state.brands.filter((x) => !x.deleted).toSorted((a, b) => a.order - b.order)) {
    const key = (b.name || '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(b);
  }
  return out;
}

export function brandColors(state: AppState, brandId: string): Color[] {
  const seen = new Set<string>();
  const out: Color[] = [];
  for (const c of state.colors
    .filter((x) => x.brandId === brandId && !x.deleted)
    .toSorted((a, b) => a.order - b.order)) {
    const key = (c.name || '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

export function skuOf(brand: Brand | undefined, color: Color | undefined, size: string): string {
  return `${brand?.code || 'XX'}-${color?.code || 'XXX'}-${size}`;
}

export function normalPrice(settings: Settings, brand?: Brand): Cents {
  return brand && brand.priceOverride !== null && brand.priceOverride !== undefined
    ? brand.priceOverride
    : (settings.priceNormal || 30000);
}

export function customPrice(settings: Settings): Cents {
  return settings.priceCustom || 35000;
}

export function isWholesale(_settings: Settings, _totalQty: number): boolean {
  // Desactivado descuento automático por volumen a petición del usuario
  return false;
}

export function tierPrice(settings: Settings, brand: Brand | undefined, _totalQty: number): Cents {
  return normalPrice(settings, brand);
}

export function isCustomOrderSpec(spec: {
  workType?: string | null;
  photo?: string | null;
  photoId?: string | null;
  designId?: string | null;
  designName?: string | null;
}): boolean {
  const isPlain = typeof spec.workType === 'string' && spec.workType.toLowerCase().includes('lisa');
  if (isPlain) return false;
  return Boolean(spec.photo || spec.photoId || spec.designId || spec.designName || spec.workType);
}

/** Precios del carrito respetan precio unitario según tipo de prenda (Lisa vs Personalizada). */
export function repriceCart(lines: CartLine[], settings: Settings, brands: Brand[]): CartLine[] {
  return lines.map((l) => {
    if (l.manualPrice) return l;
    const isCustomLine = isCustomOrderSpec(l);
    const p = isCustomLine
      ? customPrice(settings)
      : tierPrice(settings, brands.find((b) => b.id === l.brandId), l.qty);
    return p === l.unitPrice ? l : { ...l, unitPrice: p };
  });
}

export function orderUnits(o: Order): number {
  return o.items.reduce((s, i) => s + i.qty, 0);
}

export interface LowVariant {
  key: string;
  brand: Brand;
  color: Color;
  size: string;
  stock: number;
}

export interface LowColorStock {
  key: string;
  brand: Brand;
  color: Color;
  totalStock: number;
  sizesBreakdown: { size: string; qty: number }[];
}

/**
 * Devuelve los colores cuyo total de unidades está entre 1 y 10 (o settings.lowStock).
 * Los colores en 0 unidades NO se incluyen (solo de 1 a 10 unidades).
 */
export function lowColorStockList(state: AppState, info: StockInfo): LowColorStock[] {
  const threshold = state.settings.lowStock || 10;
  const out: LowColorStock[] = [];
  for (const brand of activeBrands(state)) {
    for (const color of brandColors(state, brand.id)) {
      let totalStock = 0;
      const sizesBreakdown: { size: string; qty: number }[] = [];
      for (const size of state.settings.sizes) {
        const key = vkey(brand.id, color.id, size);
        const qty = info.stock.get(key) || 0;
        if (qty > 0) {
          totalStock += qty;
          sizesBreakdown.push({ size, qty });
        }
      }
      if (totalStock >= 1 && totalStock <= threshold) {
        out.push({
          key: `${brand.id}|${color.id}`,
          brand,
          color,
          totalStock,
          sizesBreakdown
        });
      }
    }
  }
  return out.sort((a, b) => a.totalStock - b.totalStock);
}

export interface NegativeVariant {
  key: string;
  brand: Brand;
  color: Color;
  size: string;
  /** Saldo en negativo (ej. -2) */
  stock: number;
  /** Cantidad de camisas por cubrir de pedidos ya facturados (ej. 2) */
  needed: number;
}

/**
 * Variantes con saldo en negativo por pedidos facturados "bajo pedido / encargo"
 * que aún están pendientes de cubrir con un próximo ingreso de inventario.
 */
export function negativeStockList(state: AppState, info: StockInfo): NegativeVariant[] {
  const out: NegativeVariant[] = [];
  for (const brand of activeBrands(state)) {
    for (const color of brandColors(state, brand.id)) {
      for (const size of state.settings.sizes) {
        const key = vkey(brand.id, color.id, size);
        const stock = info.stock.get(key) || 0;
        if (stock < 0) {
          out.push({ key, brand, color, size, stock, needed: Math.abs(stock) });
        }
      }
    }
  }
  return out.sort((a, b) => a.stock - b.stock);
}

/**
 * Variantes con existencias bajas entre 1 y el umbral (excluye las que están en 0).
 */
export function lowStockList(state: AppState, info: StockInfo): LowVariant[] {
  const threshold = state.settings.lowStock || 10;
  const out: LowVariant[] = [];
  for (const brand of activeBrands(state)) {
    for (const color of brandColors(state, brand.id)) {
      for (const size of state.settings.sizes) {
        const key = vkey(brand.id, color.id, size);
        const stock = info.stock.get(key) || 0;
        if (stock >= 1 && stock <= threshold) {
          out.push({ key, brand, color, size, stock });
        }
      }
    }
  }
  return out.sort((a, b) => a.stock - b.stock);
}

/** Texto legible (negro/blanco) sobre un color de fondo. */
export function contrastText(hex: string): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#111827' : '#ffffff';
}
