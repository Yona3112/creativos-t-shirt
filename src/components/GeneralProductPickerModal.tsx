import { useMemo, useState } from 'react';
import type { CartLine, GeneralProduct } from '../lib/types';
import { useAppState } from '../lib/store';
import { activeProducts } from '../lib/inventory';
import { uid } from '../lib/ids';
import { money } from '../lib/money';
import { Empty, Modal, toast, usePhoto } from './ui';

function PickerThumb({ product }: { product: GeneralProduct }) {
  const src = usePhoto(product.photoId || null);
  if (src) {
    return (
      <img
        src={src}
        alt={product.name}
        className="h-12 w-12 shrink-0 rounded-xl border border-slate-200 object-cover"
      />
    );
  }
  return (
    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-100 text-xl">
      🎁
    </div>
  );
}

export function GeneralProductPickerModal({
  open,
  onClose,
  onAddLine
}: {
  open: boolean;
  onClose: () => void;
  onAddLine: (line: CartLine) => void;
}) {
  const state = useAppState();
  const products = useMemo(() => activeProducts(state), [state]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter(Boolean))),
    [products]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (category !== 'all' && p.category !== category) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.variant || '').toLowerCase().includes(q)
      );
    });
  }, [products, search, category]);

  const handlePick = (p: GeneralProduct) => {
    const line: CartLine = {
      id: uid(),
      brandId: '__prod__',
      colorId: p.id,
      size: p.variant || 'ÚNICA',
      qty: 1,
      unitPrice: p.price,
      manualPrice: false,
      designId: null,
      designName: p.name,
      designCode: p.code,
      photoId: p.photoId || null,
      photo: null,
      rawPhoto: null,
      placement: null,
      workType: 'Productos / Tienda',
      isGeneralProduct: true,
      productId: p.id,
      productName: p.name,
      productCategory: p.category,
      productCode: p.code,
      productVariant: p.variant || 'ÚNICA',
      unitCost: p.cost
    };
    onAddLine(line);
    toast(`🎁 ${p.name} agregado al pedido`);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="🎁 Agregar Otros Productos al Pedido"
      footer={
        <button type="button" className="btn-primary w-full" onClick={onClose}>
          Listo, ver mi pedido
        </button>
      }
    >
      <div className="space-y-3">
        <input
          className="input"
          placeholder="Buscar gorra, taza, termo, código SKU..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        {categories.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCategory('all')}
              className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                category === 'all' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              Todas
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                  category === cat ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}

        {filtered.length === 0 ? (
          <Empty
            icon="🎁"
            text={
              products.length === 0
                ? 'Agrega primero productos en Inventario → 🎁 Productos'
                : 'Sin resultados para esa búsqueda'
            }
          />
        ) : (
          <div className="space-y-2">
            {filtered.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-2.5 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-sm"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <PickerThumb product={p} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[9px] font-bold text-amber-300">
                        {p.code}
                      </span>
                      <span className="truncate text-[11px] font-semibold text-slate-500">
                        {p.category}
                        {p.variant ? ` · ${p.variant}` : ''}
                      </span>
                    </div>
                    <div className="truncate text-sm font-extrabold text-slate-900">{p.name}</div>
                    <div className="text-xs font-bold text-slate-700">
                      {money(p.price)} ·{' '}
                      <span className={p.stock > 0 ? 'text-emerald-700' : 'text-amber-700'}>
                        {p.stock > 0 ? `${p.stock} disp.` : `Bajo pedido (${p.stock})`}
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handlePick(p)}
                  className="shrink-0 rounded-xl bg-slate-900 px-3 py-2 text-xs font-extrabold text-white transition hover:bg-slate-800 active:scale-95"
                >
                  + Agregar
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
