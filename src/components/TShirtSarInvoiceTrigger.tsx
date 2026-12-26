import React, { useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db, db_engine } from '../services/storageService';
import { FirebasePosService } from '../services/firebasePosService';
import { getFirebaseAuth, getFirebaseDb } from '../services/firebaseClient';
import { PrinterService } from '../services/printerService';
import { fmtMoneyHnl } from '../services/labelPrinter';
import { round2 } from '../lib/unifiedMetrics';
import { folioLabel } from '../tshirt/lib/ids';

function mapShirtMethodToPos(raw: string): 'Efectivo' | 'Tarjeta' | 'Transferencia' {
  const s = String(raw || '').toLowerCase();
  if (s.includes('tarjeta') || s.includes('card') || s.includes('pos')) return 'Tarjeta';
  if (s.includes('transfer') || s.includes('bac') || s.includes('ficohsa') || s.includes('atlantida') || s.includes('occidente') || s.includes('banpais') || s.includes('deposito')) {
    return 'Transferencia';
  }
  return 'Efectivo';
}

function getActivePosStaff(): { uid: string; branchId: string } {
  const fbUid = (() => {
    try {
      return getFirebaseAuth().currentUser?.uid || '';
    } catch {
      return '';
    }
  })();
  try {
    const raw = localStorage.getItem('active_user') || localStorage.getItem('creativos_gift_currentUser');
    if (raw) {
      const u = JSON.parse(raw);
      return { uid: fbUid || String(u?.firebaseUid || u?.id || 'admin'), branchId: String(u?.branchId || 'main') };
    }
  } catch { /* ignore */ }
  return { uid: fbUid || 'admin', branchId: 'main' };
}

interface SarConfigCheck {
  ready: boolean;
  reason: string;
  cai: string;
  rangeStart: string;
  rangeEnd: string;
  deadline: string;
  nextPreviewFolio: string;
  settings: any;
}

async function inspectSarConfig(): Promise<SarConfigCheck> {
  const settings = await db.getSettings();
  const cai = String(settings?.cai || '').trim();
  const rangeStart = String(settings?.billingRangeStart || '').trim();
  const rangeEnd = String(settings?.billingRangeEnd || '').trim();
  const deadline = String(settings?.billingDeadline || '').trim();

  if (!cai || cai === '000-000-000-000' || !rangeStart || !rangeEnd || !deadline) {
    return {
      ready: false,
      reason: 'Aún no has configurado tu CAI real, Rango Autorizado y Fecha Límite en Ajustes → Negocio y SAR.',
      cai,
      rangeStart,
      rangeEnd,
      deadline,
      nextPreviewFolio: '',
      settings
    };
  }
  const startParts = rangeStart.split('-');
  const endParts = rangeEnd.split('-');
  if (startParts.length < 4 || endParts.length < 4) {
    return { ready: false, reason: 'El formato del Rango Autorizado SAR debe ser 000-001-01-00000001.', cai, rangeStart, rangeEnd, deadline, nextPreviewFolio: '', settings };
  }
  const startNum = parseInt(startParts[3], 10) || 1;
  const endNum = parseInt(endParts[3], 10) || 0;
  const curNum = Math.max(startNum, Number(settings?.currentInvoiceNumber) || startNum);
  if (curNum > endNum) {
    return { ready: false, reason: `El rango autorizado SAR llegó a su límite (${rangeEnd}).`, cai, rangeStart, rangeEnd, deadline, nextPreviewFolio: '', settings };
  }
  if (db.getSystemNow() > db.getSystemDate(`${deadline}T23:59:59Z`)) {
    return { ready: false, reason: `La fecha límite de emisión SAR (${deadline}) ya expiró.`, cai, rangeStart, rangeEnd, deadline, nextPreviewFolio: '', settings };
  }
  return {
    ready: true,
    reason: '',
    cai,
    rangeStart,
    rangeEnd,
    deadline,
    nextPreviewFolio: `${startParts[0]}-${startParts[1]}-${startParts[2]}-${String(curNum).padStart(8, '0')}`,
    settings
  };
}

function deterministicSarSaleId(orderId: string): string {
  return `sale-sar-cgs-${String(orderId).replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

async function findExistingSarSale(order: any): Promise<any | null> {
  const orderId = order.id;
  const detId = deterministicSarSaleId(orderId);
  try {
    // 1. Revisar Dexie local (por ID determinístico, sarSaleId o etiqueta cgs-order)
    const direct = (await db_engine.sales.get(detId)) || (order.sarSaleId ? await db_engine.sales.get(order.sarSaleId) : undefined);
    if (direct && direct.status === 'active' && direct.documentType === 'FACTURA') return direct;

    const allSales = (await db.getSales()) || [];
    const tag = `cgs-order:${orderId}`;
    const localFound = allSales.find(
      (s: any) =>
        s &&
        s.status === 'active' &&
        s.documentType === 'FACTURA' &&
        (s.originalQuoteId === tag || s.shippingDetails?.cgsOrderId === orderId || (order.sarFolio && s.folio === order.sarFolio))
    );
    if (localFound) return localFound;

    // 2. Verificar en Firestore para evitar duplicados entre dispositivos
    try {
      const fs = getFirebaseDb();
      const idsToCheck = Array.from(new Set([detId, order.sarSaleId].filter(Boolean) as string[]));
      for (const id of idsToCheck) {
        const snap = await getDoc(doc(fs, 'pos_sales', id));
        if (snap.exists()) {
          const remote = { id: snap.id, ...(snap.data() as any) };
          if (remote.status === 'active' && remote.documentType === 'FACTURA') {
            await db_engine.sales.put({ ...remote, _synced: true } as any).catch(() => {});
            return remote;
          }
        }
      }
    } catch {
      /* offline: fallback al chequeo de order.sarFolio */
    }

    if (order.sarFolio) {
      return {
        id: order.sarSaleId || detId,
        folio: order.sarFolio,
        cai: order.sarCai || '',
        documentType: 'FACTURA',
        date: new Date(order.sarIssuedAt || order.createdAt || Date.now()).toISOString(),
        total: round2(Number(order.total || 0) / 100),
        subtotal: round2(Number(order.total || 0) / 100 / 1.15),
        taxAmount: round2(Number(order.total || 0) / 100 - Number(order.total || 0) / 100 / 1.15),
        discount: 0,
        customerName: order.shipTo?.name || 'Consumidor Final',
        paymentMethod: mapShirtMethodToPos(order.balancePaymentMethod || order.paymentMethod),
        items: [],
        shippingDetails: { customerRtn: order.sarCustomerRtn || '' },
        status: 'active'
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function TShirtSarInvoiceTrigger({
  order,
  onUpdateOrder,
  toast
}: {
  order: any;
  onUpdateOrder: (orderId: string, patch: Record<string, any>) => void;
  toast: (msg: string, kind?: any) => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sarCheck, setSarCheck] = useState<SarConfigCheck | null>(null);
  const [existingSale, setExistingSale] = useState<any | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerRtn, setCustomerRtn] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'Efectivo' | 'Transferencia' | 'Tarjeta'>('Efectivo');

  const totalHnl = round2(Number(order?.total || 0) / 100);
  if (!order || order.status === 'cancelado' || order.status === 'borrador' || totalHnl <= 0) return null;

  const subtotalHnl = round2(totalHnl / 1.15);
  const taxHnl = round2(totalHnl - subtotalHnl);
  const depositHnl = round2(Math.min(totalHnl, Math.max(0, Number(order.deposit || 0) / 100)));
  const balanceHnl = round2(Math.max(0, Number(order.balance || 0) / 100));
  const hasSarFolio = Boolean(order.sarFolio);

  const printDoc = async (sale: any, name: string, rtn: string) => {
    const html = await db.generateTicketHTML(sale, {
      name: name || sale.customerName || 'Consumidor Final',
      rtn: rtn || sale.shippingDetails?.customerRtn || ''
    } as any);
    PrinterService.printHTML(html, sale.documentType === 'FACTURA' ? `Factura SAR ${sale.folio}` : `Recibo ${sale.folio}`, false);
  };

  const handleOpen = async () => {
    setOpen(true);
    setLoading(true);
    setCustomerName(order.shipTo?.name || 'Consumidor Final');
    setCustomerRtn(order.sarCustomerRtn || '');
    setPaymentMethod(mapShirtMethodToPos(order.balancePaymentMethod || order.paymentMethod));
    try {
      const [found, chk] = await Promise.all([findExistingSarSale(order), inspectSarConfig()]);
      setExistingSale(found);
      setSarCheck(chk);
      if (found && !order.sarFolio) {
        onUpdateOrder(order.id, { sarFolio: found.folio, sarCai: found.cai || chk.cai || '', sarSaleId: found.id, sarIssuedAt: Date.now() });
      }
    } catch (err: any) {
      toast(err?.message || 'Error consultando configuración SAR', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleIssue = async (docType: 'FACTURA' | 'TICKET') => {
    if (submitting) return;
    setSubmitting(true);
    try {
      if (docType === 'FACTURA') {
        const dup = await findExistingSarSale(order);
        if (dup) {
          toast(`Este pedido ya tiene Factura SAR ${dup.folio}. Abriendo copia…`, 'info');
          setExistingSale(dup);
          await printDoc(dup, dup.customerName, dup.shippingDetails?.customerRtn || '');
          setOpen(false);
          return;
        }
      }
      const chk = await inspectSarConfig();
      if (docType === 'FACTURA' && !chk.ready) {
        setSarCheck(chk);
        toast(chk.reason, 'error');
        return;
      }

      const settings = chk.settings || (await db.getSettings());
      const staff = getActivePosStaff();
      const nowIso = db.getLocalNowISO();
      let folio = '';

      if (docType === 'FACTURA') {
        const sp = chk.rangeStart.split('-');
        const ep = chk.rangeEnd.split('-');
        const startNum = parseInt(sp[3], 10) || 1;
        const endNum = parseInt(ep[3], 10) || 0;
        const prefix = `${sp[0]}-${sp[1]}-${sp[2]}-`;
        const localCur = Math.max(startNum, Number(settings.currentInvoiceNumber) || startNum);
        // Exigir asignación atómica online en Firestore para evitar correlativos SAR duplicados entre cajas
        let allocated: number;
        try {
          allocated = await FirebasePosService.allocateCounter('sar_invoice', Math.max(startNum - 1, localCur - 1), prefix);
        } catch {
          throw new Error('Se requiere conexión a internet para emitir Factura SAR y evitar correlativos duplicados.');
        }
        if (allocated > endNum) throw new Error(`Rango SAR agotado (${chk.rangeEnd})`);
        folio = `${prefix}${String(allocated).padStart(8, '0')}`;
        settings.currentInvoiceNumber = allocated + 1;
        await db.saveSettings(settings).catch(() => {});
      } else {
        let tNum = Number(settings.currentTicketNumber) || 1;
        try {
          tNum = await FirebasePosService.allocateCounter('ticket', Math.max(0, tNum - 1), 'T-');
        } catch {
          tNum = await (db as any).recalculateNextTicketNumber();
        }
        folio = `T-${String(tNum).padStart(6, '0')}`;
        settings.currentTicketNumber = tNum + 1;
        await db.saveSettings(settings).catch(() => {});
      }

      const saleItems: any[] = (order.items || []).map((it: any, idx: number) => ({
        id: `manual-cgs-${it.id || idx}`,
        code: String(it.sku || `CAM-${idx + 1}`).slice(0, 40),
        name: [`Camisa ${it.colorName || ''}`.trim(), it.size ? `T.${it.size}` : '', it.designName ? `(${it.designName})` : ''].filter(Boolean).join(' ').slice(0, 120),
        price: round2(Number(it.unitPrice || 0) / 100),
        cost: 0,
        quantity: Math.max(1, Number(it.qty) || 1),
        isTaxable: true
      }));
      if (Number(order.shipping || 0) > 0) {
        saleItems.push({ id: `manual-cgs-ship-${order.id}`, code: 'ENVIO', name: `Envío (${order.carrier || 'Domicilio'})`, price: round2(Number(order.shipping) / 100), cost: 0, quantity: 1, isTaxable: true });
      }
      if (saleItems.length === 0) {
        saleItems.push({ id: `manual-cgs-order-${order.id}`, code: 'CAM-3D', name: `Pedido Camisas 3D ${folioLabel(order.folio)}`, price: totalHnl, cost: 0, quantity: 1, isTaxable: true });
      }

      const cleanName = customerName.trim() || 'Consumidor Final';
      const cleanRtn = customerRtn.replace(/[^0-9A-Za-z-]/g, '').trim().slice(0, 30);

      const saleRecord: any = {
        id: docType === 'FACTURA' ? deterministicSarSaleId(order.id) : `sale-tkt-cgs-${order.id}-${Date.now()}`,
        folio,
        ...(docType === 'FACTURA' && chk.cai ? { cai: chk.cai } : {}),
        date: nowIso,
        items: saleItems,
        subtotal: subtotalHnl,
        taxAmount: taxHnl,
        discount: 0,
        total: totalHnl,
        cost: 0,
        paymentMethod,
        paymentDetails: paymentMethod === 'Efectivo' ? { cash: depositHnl } : paymentMethod === 'Tarjeta' ? { card: depositHnl } : { transfer: depositHnl },
        customerName: cleanName.slice(0, 120),
        userId: staff.uid,
        branchId: staff.branchId,
        status: 'active',
        documentType: docType,
        originalQuoteId: `cgs-order:${order.id}`,
        fulfillmentStatus: balanceHnl > 0 ? 'pending' : 'delivered',
        shippingDetails: { cgsOrderId: order.id, cgsFolio: folioLabel(order.folio), customerRtn: cleanRtn, notes: `Emitido desde Camisas 3D ${folioLabel(order.folio)}` },
        isOrder: balanceHnl > 0,
        deposit: depositHnl,
        balance: balanceHnl,
        fulfillmentHistory: [{ status: balanceHnl > 0 ? 'pending' : 'delivered', date: nowIso }],
        createdAt: nowIso,
        updatedAt: nowIso
      };

      const pushed = await FirebasePosService.pushRecord('sales', saleRecord);
      await db_engine.sales.put({ ...saleRecord, _synced: pushed } as any);
      if (docType === 'FACTURA' && !pushed) {
        toast(`⚠️ Factura SAR ${folio} guardada localmente pero pendiente de subir a Firebase.`, 'error');
      }

      if (docType === 'FACTURA') {
        onUpdateOrder(order.id, { sarFolio: folio, sarCai: chk.cai, sarSaleId: saleRecord.id, sarCustomerRtn: cleanRtn, sarIssuedAt: Date.now() });
        setExistingSale(saleRecord);
        if (pushed) toast(`✅ Factura SAR ${folio} emitida y registrada en Libro SAR`, 'ok');
      } else {
        onUpdateOrder(order.id, { ticketFolio: folio, ticketSaleId: saleRecord.id, ticketIssuedAt: Date.now() });
        toast(`✅ Recibo sin serie fiscal ${folio} emitido`, 'ok');
      }

      await printDoc(saleRecord, cleanName, cleanRtn);
      setOpen(false);
    } catch (err: any) {
      toast(err?.message || 'No se pudo emitir el comprobante', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleOpen()}
        className={`btn text-xs font-extrabold ${hasSarFolio ? 'border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100' : 'border border-indigo-200 bg-indigo-50 text-indigo-900 hover:bg-indigo-100'}`}
      >
        {hasSarFolio ? '🧾 Reimprimir SAR' : '🧾 Recibo / SAR'}
      </button>

      {open && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/65 p-4" onClick={() => !submitting && setOpen(false)}>
          <div className="w-full max-w-md overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl" onClick={(ev) => ev.stopPropagation()}>
            <div className="flex items-center justify-between bg-slate-900 px-5 py-4 text-white">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-sky-300">Recibo Sin Serie Fiscal · Factura Fiscal SAR</div>
                <h3 className="text-base font-black">Pedido {folioLabel(order.folio)} · {fmtMoneyHnl(totalHnl)}</h3>
              </div>
              <button type="button" disabled={submitting} onClick={() => setOpen(false)} className="rounded-xl bg-white/10 px-2.5 py-1 text-xs font-bold">✕</button>
            </div>

            <div className="space-y-4 p-5 text-sm">
              {loading ? (
                <div className="py-8 text-center text-xs font-bold text-slate-500">Verificando estado fiscal…</div>
              ) : existingSale ? (
                <div className="space-y-3">
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
                    <div className="text-xs font-extrabold uppercase text-emerald-700">✅ Factura SAR ya emitida</div>
                    <div className="mt-1 font-mono text-lg font-black">{existingSale.folio}</div>
                    {existingSale.cai && <div className="mt-1 text-[11px]">CAI: {existingSale.cai}</div>}
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" className="btn-ghost text-xs" onClick={() => setOpen(false)}>Cerrar</button>
                    <button type="button" disabled={submitting} className="btn-primary text-xs" onClick={() => void printDoc(existingSale, existingSale.customerName, existingSale.shippingDetails?.customerRtn || '')}>🖨️ Reimprimir Factura SAR</button>
                  </div>
                </div>
              ) : (
                <>
                  {sarCheck && !sarCheck.ready && (
                    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                      <div className="font-extrabold">ℹ️ Recibo Sin Serie Fiscal disponible</div>
                      <p className="mt-1">{sarCheck.reason}</p>
                    </div>
                  )}
                  {sarCheck && sarCheck.ready && (
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950">
                      <div className="flex justify-between">
                        <span className="font-extrabold">Próximo SAR:</span>
                        <span className="font-mono font-bold">{sarCheck.nextPreviewFolio}</span>
                      </div>
                      <div className="mt-1 text-[11px]">CAI: {sarCheck.cai} · Límite: {sarCheck.deadline}</div>
                    </div>
                  )}

                  <div className="space-y-3">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-slate-600">Nombre o Razón Social</label>
                      <input className="input text-xs" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="mb-1 block text-xs font-bold text-slate-600">RTN (Opcional)</label>
                        <input className="input font-mono text-xs" value={customerRtn} onChange={(e) => setCustomerRtn(e.target.value)} placeholder="08011999123456" />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-bold text-slate-600">Método de Pago</label>
                        <select className="input text-xs" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as any)}>
                          <option value="Efectivo">Efectivo</option>
                          <option value="Transferencia">Transferencia</option>
                          <option value="Tarjeta">Tarjeta</option>
                        </select>
                      </div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs">
                      <div className="flex justify-between"><span>Subtotal Gravado:</span><strong>{fmtMoneyHnl(subtotalHnl)}</strong></div>
                      <div className="mt-1 flex justify-between"><span>ISV (15% incluido):</span><strong>{fmtMoneyHnl(taxHnl)}</strong></div>
                      <div className="mt-2 flex justify-between border-t pt-2 text-sm font-black"><span>TOTAL:</span><span>{fmtMoneyHnl(totalHnl)}</span></div>
                    </div>
                  </div>

                  <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" disabled={submitting} className="btn-ghost text-xs" onClick={() => setOpen(false)}>Cancelar</button>
                    <button type="button" disabled={submitting} className="rounded-xl border border-slate-300 bg-slate-100 px-3.5 py-2 text-xs font-extrabold text-slate-900" onClick={() => void handleIssue('TICKET')}>🧾 Recibo Sin Serie Fiscal</button>
                    <button type="button" disabled={submitting || !sarCheck?.ready} className="btn-primary text-xs disabled:opacity-50" onClick={() => void handleIssue('FACTURA')}>🧾 Factura Fiscal SAR</button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
