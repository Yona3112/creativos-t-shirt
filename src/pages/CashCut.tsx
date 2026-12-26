
import React, { useState, useEffect, useMemo } from 'react';
import { db } from '../services/storageService';
import { PrinterService } from '../services/printerService';
import { CashCut as ICashCut, Sale, CompanySettings, User } from '../types';
import { Button, Input, Card, ConfirmDialog, Modal, Badge, showToast } from '../components/UIComponents';
import { useAppState } from '../tshirt/lib/store';
import { computeTShirtPeriodMetrics, isCgsSarMirrorSale, round2, todayIsoHonduras } from '../lib/unifiedMetrics';
import { escapeHtml, safeImgSrc } from '../lib/html';
import type { PosStaffUser } from '../services/firebaseAuthService';

// Extended CashCut type for detailed printing
interface CashCutPrintData extends ICashCut {
  cardTotal?: number;
  transferTotal?: number;
  creditTotal?: number;
  creditPayments?: number;
  orderPayments?: number;
  cashExpenses?: number;
  cashRefunds?: number;
}

interface CashCutProps {
  user?: (User & Partial<PosStaffUser>) | null;
  branchId?: string;
}

export const CashCut: React.FC<CashCutProps> = ({ user, branchId }) => {
  const tshirtState = useAppState();
  const [todaySales, setTodaySales] = useState<Sale[]>([]);
  const [lastCutTimeMs, setLastCutTimeMs] = useState<number>(0);
  const [posTotals, setPosTotals] = useState({
    cash: 0, card: 0, transfer: 0, credit: 0, total: 0,
    creditPayments: 0, orderPayments: 0, cashExpenses: 0, cashRefunds: 0
  });

  const [denominations, setDenominations] = useState({
    bill500: 0, bill200: 0, bill100: 0, bill50: 0, bill20: 0, bill10: 0, bill5: 0, bill2: 0, bill1: 0, coins: 0
  });
  const [openingCash, setOpeningCash] = useState<number>(0);
  const [cashCutConfirm, setCashCutConfirm] = useState(false);

  // Reversal State
  const [history, setHistory] = useState<ICashCut[]>([]);
  const [settings, setSettings] = useState<CompanySettings | null>(null);
  const [todayCutExists, setTodayCutExists] = useState(false);
  const [todayCutData, setTodayCutData] = useState<ICashCut | null>(null);
  const [revertModalOpen, setRevertModalOpen] = useState(false);
  const [revertCutId, setRevertCutId] = useState<string | null>(null);
  const [adminPassword, setAdminPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');

  // Multiple Cut State
  const [forceNewCut, setForceNewCut] = useState(false);
  const [lastCutDate, setLastCutDate] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const uncutData = await db.getUncutData();
      const { sales, creditPayments, cashExpenses, cashRefunds, lastCutDate: lastDate } = uncutData;

      setTodaySales(sales);
      setLastCutDate(lastDate);
      setLastCutTimeMs(uncutData.lastCutTime || 0);

      // Excluir facturas SAR espejo emitidas desde Camisas 3D para evitar doble conteo en Caja Única
      const t = sales.filter((s) => !isCgsSarMirrorSale(s)).reduce((acc, s) => {
        const saleInPeriod = new Date(s.date).getTime() > uncutData.lastCutTime;
        const balPaidInPeriod = Boolean(s.balancePaymentDate && new Date(s.balancePaymentDate).getTime() > uncutData.lastCutTime);

        if (saleInPeriod) {
          if (s.paymentMethod === 'Crédito') {
            // La prima de crédito ya viene contada en creditPayments (credit.payments[0]); aquí solo sumamos cartera CxC
            acc.credit += Math.max(0, Number(s.total || 0) - Number(s.deposit || 0));
          } else {
            // Para evitar doble conteo si el pedido se creó Y liquidó en el mismo turno,
            // descontamos s.balancePaid del pago inicial y el saldo se suma abajo en balPaidInPeriod.
            const creditNoteUsed = Math.max(0, Number(s.paymentDetails?.creditNote || 0));
            const rawInitial = s.balancePaid
              ? Math.max(0, Number(s.deposit ?? s.total) - Number(s.balancePaid))
              : s.isOrder
                ? Number(s.deposit || 0)
                : Number(s.total || 0);
            const netCollectedInitial = Math.max(0, rawInitial - creditNoteUsed);

            if (s.paymentMethod === 'Mixto' && s.paymentDetails) {
              const mCash = Math.max(0, Number(s.paymentDetails.cash || 0));
              const mCard = Math.max(0, Number(s.paymentDetails.card || 0));
              const mTrans = Math.max(0, Number(s.paymentDetails.transfer || 0));
              acc.cash += mCash;
              acc.card += mCard;
              acc.transfer += mTrans;
              acc.total += mCash + mCard + mTrans;
            } else if (s.paymentMethod === 'Efectivo') {
              acc.cash += netCollectedInitial;
              acc.total += netCollectedInitial;
            } else if (s.paymentMethod === 'Tarjeta') {
              acc.card += netCollectedInitial;
              acc.total += netCollectedInitial;
            } else if (s.paymentMethod === 'Transferencia') {
              acc.transfer += netCollectedInitial;
              acc.total += netCollectedInitial;
            }
          }
        }

        if (balPaidInPeriod) {
          const amount = Math.max(0, Number(s.balancePaid || 0));
          const method = s.balancePaymentMethod || 'Efectivo';
          if (method === 'Efectivo') acc.cash += amount;
          else if (method === 'Tarjeta') acc.card += amount;
          else if (method === 'Transferencia') acc.transfer += amount;
          acc.orderPayments += amount;
          acc.total += amount;
        }

        return acc;
      }, { cash: 0, card: 0, transfer: 0, credit: 0, total: 0, creditPayments: 0, orderPayments: 0, cashExpenses: 0, cashRefunds: 0 });

      t.cash += creditPayments.cash;
      t.card += creditPayments.card;
      t.transfer += creditPayments.transfer;
      t.creditPayments = creditPayments.cash + creditPayments.card + creditPayments.transfer;
      t.total = round2(t.total + t.creditPayments);
      t.cashExpenses = cashExpenses;
      t.cashRefunds = cashRefunds;

      setPosTotals(t);

      const cuts = await db.getCashCuts();
      setHistory(cuts.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()));
      const s = await db.getSettings();
      setSettings(s);

      const todayHn = todayIsoHonduras();
      const cutToday = cuts.find((c) => todayIsoHonduras(new Date(c.date).getTime()) === todayHn);
      setTodayCutExists(!!cutToday);
      setTodayCutData(cutToday || null);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const shirtPeriod = useMemo(
    () => computeTShirtPeriodMetrics(tshirtState, { startMs: lastCutTimeMs }),
    [tshirtState, lastCutTimeMs]
  );

  const totals = useMemo(
    () => ({
      cash: round2(posTotals.cash + shirtPeriod.periodCash),
      card: round2(posTotals.card + shirtPeriod.periodCard),
      transfer: round2(posTotals.transfer + shirtPeriod.periodTransfer),
      credit: posTotals.credit,
      total: round2(posTotals.total + shirtPeriod.periodTotalCollected),
      creditPayments: posTotals.creditPayments,
      orderPayments: round2(posTotals.orderPayments + shirtPeriod.periodTotalCollected),
      cashExpenses: posTotals.cashExpenses,
      cashRefunds: posTotals.cashRefunds
    }),
    [posTotals, shirtPeriod]
  );

  const calculateCounted = () => {
    return (Math.max(0, denominations.bill500) * 500) + (Math.max(0, denominations.bill200) * 200) +
      (Math.max(0, denominations.bill100) * 100) + (Math.max(0, denominations.bill50) * 50) +
      (Math.max(0, denominations.bill20) * 20) + (Math.max(0, denominations.bill10) * 10) +
      (Math.max(0, denominations.bill5) * 5) + (Math.max(0, denominations.bill2) * 2) +
      (Math.max(0, denominations.bill1) * 1) + Math.max(0, denominations.coins);
  };

  const safeOpeningCash = Math.max(0, Number(openingCash) || 0);
  const countedTotal = calculateCounted();
  const netCashExpected = round2((totals.cash + safeOpeningCash) - totals.cashExpenses - totals.cashRefunds);
  const difference = round2(countedTotal - netCashExpected);

  const handleSave = async () => {
    setCashCutConfirm(true);
  };

  const sendWhatsAppNotification = (cut: ICashCut, s: CompanySettings) => {
    if (!s.phone) return;
    let destPhone = s.phone.replace(/\D/g, '');
    if (destPhone.length === 8) destPhone = '504' + destPhone;

    const dateFormatted = new Date(cut.date).toLocaleDateString('es-HN', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const difStr = cut.difference === 0 ? 'Exacto ✅' : cut.difference > 0 ? `Sobrante (+L ${cut.difference.toFixed(2)}) 🔵` : `Faltante (L ${cut.difference.toFixed(2)}) 🔴`;

    const message = `
*Corte de Caja Única Creado* 🔒
${dateFormatted}
-----------------------------
*Ventas Totales:* L ${cut.totalSales.toFixed(2)}
• 🎁 Gift POS: L ${posTotals.total.toFixed(2)}
• 👕 Camisas 3D: L ${shirtPeriod.periodTotalCollected.toFixed(2)} (${shirtPeriod.periodOrdersCount} mov.)
*Fondo de Caja:* L ${(cut.openingCash || 0).toFixed(2)}
*Gastos / Reembolsos:* L ${((cut.cashExpenses || 0) + (cut.cashRefunds || 0)).toFixed(2)}

*Efectivo Sistema:* L ${cut.cashExpected.toFixed(2)}
*Efectivo Contado:* L ${cut.cashCounted.toFixed(2)}
*Diferencia:* ${difStr}
-----------------------------
_Cierre automático de sistema unificado POS_
`.trim();

    const link = `https://wa.me/${destPhone}?text=${encodeURIComponent(message)}`;
    window.open(link, '_blank', 'noopener,noreferrer');
  };

  const confirmCashCut = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      const cut: ICashCut = {
        id: `cut-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        date: new Date().toISOString(),
        userId: user?.firebaseUid || user?.id || 'current',
        branchId: branchId || 'main',
        totalSales: totals.total,
        cashExpected: netCashExpected,
        cashCounted: countedTotal,
        difference,
        details: denominations,
        openingCash: safeOpeningCash,
        cardTotal: totals.card,
        transferTotal: totals.transfer,
        creditTotal: totals.credit,
        creditPayments: totals.creditPayments,
        orderPayments: totals.orderPayments,
        cashExpenses: totals.cashExpenses,
        cashRefunds: totals.cashRefunds
      };
      await db.saveCashCut(cut);
      if (settings && settings.phone) {
        if (window.confirm('Corte guardado. ¿Deseas enviar el resumen por WhatsApp al administrador?')) {
          sendWhatsAppNotification(cut, settings);
        }
      } else {
        showToast('Corte de caja guardado exitosamente', 'success');
      }
      setDenominations({ bill500: 0, bill200: 0, bill100: 0, bill50: 0, bill20: 0, bill10: 0, bill5: 0, bill2: 0, bill1: 0, coins: 0 });
      setOpeningCash(0);
      setCashCutConfirm(false);
      setForceNewCut(false);
      await loadData();
    } finally {
      setIsSaving(false);
    }
  };

  const handleRevertClick = (id: string) => {
    setRevertCutId(id);
    setAdminPassword('');
    setPasswordError('');
    setRevertModalOpen(true);
  };

  const confirmReversal = async () => {
    const correctPassword = (settings?.masterPassword || '').trim();
    if (!correctPassword) {
      setPasswordError('Un administrador debe configurar la contraseña maestra en Ajustes.');
      return;
    }
    if (adminPassword !== correctPassword) {
      setPasswordError('Contraseña incorrecta');
      return;
    }

    if (revertCutId) {
      await db.deleteCashCut(revertCutId);
      showToast('Corte de caja revertido exitosamente', 'success');
      setRevertModalOpen(false);
      loadData();
    }
  };

  // Print Cash Cut Receipt
  const printCashCut = (cut: ICashCut) => {
    const s = settings;
    if (!s) return;

    const d = cut.details;
    const dateFormatted = new Date(cut.date).toLocaleString('es-HN', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
    const logoSrc = safeImgSrc(s.logo);

    // Calculate denominations total for verification
    const denomTotal = (d.bill500 * 500) + (d.bill200 * 200) + (d.bill100 * 100) + (d.bill50 * 50) +
      (d.bill20 * 20) + (d.bill10 * 10) + (d.bill5 * 5) + (d.bill2 * 2) + (d.bill1 * 1) + d.coins;

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <style>
          @page { margin: 5mm; }
          body { 
            font-family: 'Courier New', monospace; 
            font-size: 12px; 
            font-weight: bold;
            -webkit-text-stroke: 0.3px #000;
            width: ${s.printerSize === '58mm' ? '48mm' : '72mm'}; 
            margin: 0 auto; 
            padding: 5px; 
          }
          .center { text-align: center; }
          .bold { font-weight: 900; -webkit-text-stroke: 0.5px #000; }
          .hr { border-top: 1.5px dashed #000; margin: 8px 0; }
          .row { display: flex; justify-content: space-between; margin: 2px 0; font-weight: bold; }
          .section { margin: 8px 0; }
          .section-title { font-weight: 900; background: #f0f0f0; padding: 3px 5px; margin-bottom: 5px; -webkit-text-stroke: 0.4px #000; }
          .big { font-size: 14px; font-weight: 900; -webkit-text-stroke: 0.5px #000; }
          .diff-ok { color: green; }
          .diff-over { color: blue; }
          .diff-short { color: red; }
          span, div, p { font-weight: bold; }
          strong { font-weight: 900; -webkit-text-stroke: 0.4px #000; }
          @media print {
            * { -webkit-text-stroke: 0.4px #000 !important; color: #000 !important; }
            body, p, td, span, div { font-weight: 900 !important; }
            .diff-ok { color: green !important; }
            .diff-over { color: blue !important; }
            .diff-short { color: red !important; }
          }
        </style>
      </head>
      <body>
        <div class="center">
          ${logoSrc ? `<img src="${escapeHtml(logoSrc)}" style="max-height: 40px; margin-bottom: 5px;">` : ''}
          <div class="bold" style="font-size: 13px;">${escapeHtml(s.name)}</div>
          <div style="font-size: 10px;">RTN: ${escapeHtml(s.rtn)}</div>
          <div style="font-size: 10px;">${escapeHtml(s.address)}</div>
        </div>

        <div class="hr"></div>
        <div class="center bold big">CORTE DE CAJA</div>
        <div class="center" style="font-size: 10px;">${escapeHtml(dateFormatted)}</div>
        <div class="hr"></div>

        <div class="section">
          <div class="section-title">📊 CAJA ÚNICA — RESUMEN</div>
          <div class="row"><span>Total Ventas / Cobros:</span><span class="bold">L ${Number(cut.totalSales || 0).toFixed(2)}</span></div>
          ${cut.openingCash ? `<div class="row"><span>Fondo Inicial:</span><span>L ${Number(cut.openingCash).toFixed(2)}</span></div>` : ''}
        </div>

        <div class="section">
          <div class="section-title">💳 DESGLOSE POR MÉTODO</div>
          <div class="row"><span>💵 Efectivo Neto Caja:</span><span>L ${Number(cut.cashExpected || 0).toFixed(2)}</span></div>
          ${cut.cardTotal ? `<div class="row"><span>💳 Tarjetas:</span><span>L ${Number(cut.cardTotal).toFixed(2)}</span></div>` : ''}
          ${cut.transferTotal ? `<div class="row"><span>📲 Transferencias:</span><span>L ${Number(cut.transferTotal).toFixed(2)}</span></div>` : ''}
          ${cut.creditTotal ? `<div class="row"><span>📋 Créditos (CxC):</span><span>L ${Number(cut.creditTotal).toFixed(2)}</span></div>` : ''}
          ${cut.creditPayments ? `<div class="row"><span>💰 Abonos Créditos:</span><span>L ${Number(cut.creditPayments).toFixed(2)}</span></div>` : ''}
          ${cut.orderPayments ? `<div class="row"><span>📦 Pagos Pedidos / 3D:</span><span>L ${Number(cut.orderPayments).toFixed(2)}</span></div>` : ''}
          ${cut.cashExpenses ? `<div class="row" style="color: #c00;"><span>📤 Gastos Efectivo:</span><span>-L ${Number(cut.cashExpenses).toFixed(2)}</span></div>` : ''}
          ${cut.cashRefunds ? `<div class="row" style="color: #c00;"><span>↩️ Reembolsos:</span><span>-L ${Number(cut.cashRefunds).toFixed(2)}</span></div>` : ''}
        </div>

        <div class="section">
          <div class="section-title">💵 EFECTIVO EN CAJA</div>
          <div class="row"><span>Esperado (Sistema):</span><span>L ${Number(cut.cashExpected || 0).toFixed(2)}</span></div>
          <div class="row"><span>Contado (Físico):</span><span>L ${Number(cut.cashCounted || 0).toFixed(2)}</span></div>
          <div class="hr"></div>
          <div class="row big ${Math.abs(cut.difference) < 1 ? 'diff-ok' : cut.difference > 0 ? 'diff-over' : 'diff-short'}">
            <span>DIFERENCIA:</span>
            <span>${cut.difference > 0 ? '+' : ''}L ${Number(cut.difference || 0).toFixed(2)}</span>
          </div>
        </div>

        <div class="section">
          <div class="section-title">🧾 DENOMINACIONES CONTADAS</div>
          ${d.bill500 > 0 ? `<div class="row"><span>L 500 x ${d.bill500}</span><span>L ${(d.bill500 * 500).toFixed(2)}</span></div>` : ''}
          ${d.bill200 > 0 ? `<div class="row"><span>L 200 x ${d.bill200}</span><span>L ${(d.bill200 * 200).toFixed(2)}</span></div>` : ''}
          ${d.bill100 > 0 ? `<div class="row"><span>L 100 x ${d.bill100}</span><span>L ${(d.bill100 * 100).toFixed(2)}</span></div>` : ''}
          ${d.bill50 > 0 ? `<div class="row"><span>L 50 x ${d.bill50}</span><span>L ${(d.bill50 * 50).toFixed(2)}</span></div>` : ''}
          ${d.bill20 > 0 ? `<div class="row"><span>L 20 x ${d.bill20}</span><span>L ${(d.bill20 * 20).toFixed(2)}</span></div>` : ''}
          ${d.bill10 > 0 ? `<div class="row"><span>L 10 x ${d.bill10}</span><span>L ${(d.bill10 * 10).toFixed(2)}</span></div>` : ''}
          ${d.bill5 > 0 ? `<div class="row"><span>L 5 x ${d.bill5}</span><span>L ${(d.bill5 * 5).toFixed(2)}</span></div>` : ''}
          ${d.bill2 > 0 ? `<div class="row"><span>L 2 x ${d.bill2}</span><span>L ${(d.bill2 * 2).toFixed(2)}</span></div>` : ''}
          ${d.bill1 > 0 ? `<div class="row"><span>L 1 x ${d.bill1}</span><span>L ${(d.bill1 * 1).toFixed(2)}</span></div>` : ''}
          ${d.coins > 0 ? `<div class="row"><span>Monedas</span><span>L ${Number(d.coins).toFixed(2)}</span></div>` : ''}
          <div class="hr"></div>
          <div class="row bold"><span>TOTAL CONTADO:</span><span>L ${denomTotal.toFixed(2)}</span></div>
        </div>

        <div class="hr"></div>
        <div class="center" style="font-size: 9px; margin-top: 10px;">
          <p>Documento generado automáticamente</p>
          <p>${escapeHtml(new Date().toLocaleString('es-HN'))}</p>
        </div>
      </body>
      </html>
    `;

    PrinterService.printHTML(html, 'Corte de Caja');
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-10">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-800">Corte de Caja</h1>
        {isLoading && <span className="text-sm text-gray-400 animate-pulse"><i className="fas fa-spinner fa-spin mr-1"></i>Cargando datos...</span>}
        <div className="text-right">
          <p className="text-xs text-gray-500 font-bold uppercase">Período del Corte</p>
          <p className="text-[10px] text-primary font-bold">
            {lastCutDate ? new Date(lastCutDate).toLocaleString() : 'Inicio'} → Ahora
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* System Totals */}
        <div className="space-y-6">
          <Card title="Flujo de Caja Diario" className="shadow-md">
            <div className="space-y-4">
              <div className="bg-blue-50 p-3 rounded-lg text-sm text-blue-800 border border-blue-100 flex justify-between items-center gap-2">
                <span><i className="fas fa-info-circle mr-2"></i> Caja Única: incluye Gift POS, Camisas 3D y abonos (sin doble conteo SAR)</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-100">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold uppercase text-indigo-800">🎁 Gift POS</span>
                    <span className="text-sm font-black text-indigo-900">L {posTotals.total.toFixed(2)}</span>
                  </div>
                  <p className="text-[11px] text-indigo-700 mt-1 font-semibold">
                    Efec: L {posTotals.cash.toFixed(2)} · Tarj: L {posTotals.card.toFixed(2)} · Transf: L {posTotals.transfer.toFixed(2)}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-100">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold uppercase text-teal-800">👕 Camisas 3D ({shirtPeriod.periodOrdersCount})</span>
                    <span className="text-sm font-black text-teal-900">L {shirtPeriod.periodTotalCollected.toFixed(2)}</span>
                  </div>
                  <p className="text-[11px] text-teal-700 mt-1 font-semibold">
                    Efec: L {shirtPeriod.periodCash.toFixed(2)} · Tarj: L {shirtPeriod.periodCard.toFixed(2)} · Transf: L {shirtPeriod.periodTransfer.toFixed(2)}
                  </p>
                </div>
              </div>

              <div className="flex justify-between items-center p-3 bg-green-50 rounded-xl border border-green-100">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-full bg-green-200 flex items-center justify-center text-green-700 text-xs"><i className="fas fa-money-bill-wave"></i></div>
                  <div>
                    <span className="text-green-900 font-bold text-xs block uppercase">Efectivo Esperado</span>
                  </div>
                </div>
                <span className="text-lg font-black text-green-700">L {totals.cash.toFixed(2)}</span>
              </div>

              <div className="flex justify-between items-center p-3 bg-blue-50 rounded-xl border border-blue-100">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-full bg-blue-200 flex items-center justify-center text-blue-700 text-xs"><i className="fas fa-credit-card"></i></div>
                  <span className="text-blue-900 font-bold text-xs uppercase">Tarjetas</span>
                </div>
                <span className="text-lg font-black text-blue-700">L {totals.card.toFixed(2)}</span>
              </div>

              <div className="flex justify-between items-center p-3 bg-purple-50 rounded-xl border border-purple-100">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-full bg-purple-200 flex items-center justify-center text-purple-700 text-xs"><i className="fas fa-wifi"></i></div>
                  <span className="text-purple-900 font-bold text-xs uppercase">Transferencias</span>
                </div>
                <span className="text-lg font-black text-purple-700">L {totals.transfer.toFixed(2)}</span>
              </div>

              <div className="flex justify-between items-center p-3 bg-orange-50 rounded-xl border border-orange-100">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-full bg-orange-200 flex items-center justify-center text-orange-700 text-xs"><i className="fas fa-hand-holding-usd"></i></div>
                  <span className="text-orange-900 font-bold text-xs uppercase">Créditos (CxC)</span>
                </div>
                <span className="text-lg font-black text-orange-700">L {totals.credit.toFixed(2)}</span>
              </div>

              <div className="flex justify-between items-center p-3 bg-red-50 rounded-xl border border-red-100">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-full bg-red-200 flex items-center justify-center text-red-700 text-xs"><i className="fas fa-arrow-down"></i></div>
                  <span className="text-red-900 font-bold text-xs uppercase">Gastos en Efectivo</span>
                </div>
                <span className="text-lg font-black text-red-700">-L {totals.cashExpenses.toFixed(2)}</span>
              </div>

              {totals.cashRefunds > 0 && (
                <div className="flex justify-between items-center p-3 bg-red-50 rounded-xl border border-red-100 mt-2">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-full bg-red-200 flex items-center justify-center text-red-700 text-xs"><i className="fas fa-undo"></i></div>
                    <span className="text-red-900 font-bold text-xs uppercase">Reembolsos Efectivo</span>
                  </div>
                  <span className="text-lg font-black text-red-700">-L {totals.cashRefunds.toFixed(2)}</span>
                </div>
              )}

              <div className="border-t border-dashed border-gray-300 pt-4 mt-2">
                <div className="flex justify-between items-center mb-1">
                  <span className="text-gray-500 text-xs uppercase font-bold">Resumen de Caja</span>
                </div>
                {openingCash > 0 && (
                  <div className="flex justify-between items-center mb-1 text-xs">
                    <span className="text-teal-600 font-bold uppercase"><i className="fas fa-box-open mr-1"></i> Fondo de Caja</span>
                    <span className="font-bold text-teal-700">L {openingCash.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between items-center mb-1">
                  <span className="text-gray-500 text-xs">Abonos a Créditos</span>
                  <span className="font-bold text-gray-700 text-xs">L {totals.creditPayments.toFixed(2)}</span>
                </div>
                {totals.orderPayments > 0 && (
                  <div className="flex justify-between items-center mb-1 text-xs">
                    <span className="text-gray-500 flex items-center gap-1">
                      <i className="fas fa-box text-pink-500"></i>
                      Pagos de Pedidos
                    </span>
                    <span className="font-bold text-pink-600">L {totals.orderPayments.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between items-center mt-2 pt-2 border-t">
                  <span className="text-green-900 font-black text-base uppercase tracking-wider">Efectivo NETO Esperado</span>
                  <span className="text-2xl font-black text-green-700 tracking-tight">L {netCashExpected.toFixed(2)}</span>
                </div>
                <div className="flex justify-between items-center mt-1">
                  <span className="text-gray-600 font-bold text-sm uppercase">Total Otros Medios</span>
                  <span className="text-lg font-bold text-slate-700">L {(totals.card + totals.transfer).toFixed(2)}</span>
                </div>
              </div>
            </div>
          </Card>
        </div>

        {/* Money Counting or Cut Summary */}
        <Card title={(todayCutExists && !forceNewCut) ? "Resumen del Corte de Hoy" : "Arqueo de Efectivo"} className="shadow-md h-fit">
          {todayCutExists && todayCutData && !forceNewCut ? (
            <div className="space-y-4">
              <div className="bg-green-50 p-4 rounded-xl border border-green-200 text-center">
                <i className="fas fa-check-circle text-green-600 text-3xl mb-2"></i>
                <p className="text-green-800 font-bold text-lg">Corte de caja realizado</p>
                <p className="text-green-600 text-sm">{new Date(todayCutData.date).toLocaleString()}</p>
              </div>

              <div className="bg-slate-50 p-5 rounded-xl border border-slate-100 space-y-3">
                <div className="flex justify-between text-sm text-gray-600">
                  <span>Ventas Totales:</span>
                  <span className="font-mono font-bold">L {todayCutData.totalSales.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-sm text-gray-600">
                  <span>Efectivo Sistema:</span>
                  <span className="font-mono font-bold">L {todayCutData.cashExpected.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-sm text-gray-600">
                  <span>Efectivo Contado:</span>
                  <span className="font-mono font-bold">L {todayCutData.cashCounted.toFixed(2)}</span>
                </div>
                <div className="h-px bg-gray-200 my-1"></div>
                <div className={`flex justify-between text-xl font-bold ${todayCutData.difference < -0.99 ? 'text-red-500' : todayCutData.difference > 0.99 ? 'text-blue-500' : 'text-green-600'}`}>
                  <span>Diferencia:</span>
                  <span>{todayCutData.difference > 0 ? '+' : ''}L {todayCutData.difference.toFixed(2)}</span>
                </div>
              </div>

              <div className="space-y-3">
                <Button variant="secondary" className="w-full" onClick={() => setForceNewCut(true)} icon="plus">
                  Realizar otro corte hoy
                </Button>
                <div className="bg-amber-50 p-4 rounded-xl border border-amber-200 flex items-start gap-2 text-sm">
                  <i className="fas fa-info-circle text-amber-600 mt-0.5"></i>
                  <p className="text-amber-800">
                    Si el corte anterior fue de un turno previo (ej. medianoche), puedes iniciar uno nuevo sin revertir el anterior.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <>
              {forceNewCut && (
                <div className="mb-4 flex justify-between items-center bg-blue-50 p-3 rounded-xl border border-blue-100">
                  <span className="text-sm font-bold text-blue-800">Corte Adicional</span>
                  <button onClick={() => setForceNewCut(false)} className="text-blue-500 hover:text-blue-700 text-xs font-bold underline">Cancelar</button>
                </div>
              )}
              <div className="bg-teal-50 border border-teal-100 p-3 rounded-xl mb-4 flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-teal-200 text-teal-700 flex items-center justify-center flex-shrink-0 text-xl">
                  <i className="fas fa-piggy-bank"></i>
                </div>
                <div className="flex-1">
                  <label className="block text-xs font-bold text-teal-800 uppercase mb-1">Fondo Inicial de Caja (Monto base)</label>
                  <Input type="number" min="0" value={openingCash || ''} onChange={e => setOpeningCash(parseFloat(e.target.value) || 0)} className="!py-2 !text-lg font-bold" placeholder="0.00" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-2 mb-4">
                <Input label="L 500" type="number" min="0" value={denominations.bill500 || ''} onChange={e => setDenominations({ ...denominations, bill500: parseInt(e.target.value) || 0 })} className="!py-1 text-xs" />
                <Input label="L 200" type="number" min="0" value={denominations.bill200 || ''} onChange={e => setDenominations({ ...denominations, bill200: parseInt(e.target.value) || 0 })} className="!py-1 text-xs" />
                <Input label="L 100" type="number" min="0" value={denominations.bill100 || ''} onChange={e => setDenominations({ ...denominations, bill100: parseInt(e.target.value) || 0 })} className="!py-1 text-xs" />
                <Input label="L 50" type="number" min="0" value={denominations.bill50 || ''} onChange={e => setDenominations({ ...denominations, bill50: parseInt(e.target.value) || 0 })} className="!py-1 text-xs" />
                <Input label="L 20" type="number" min="0" value={denominations.bill20 || ''} onChange={e => setDenominations({ ...denominations, bill20: parseInt(e.target.value) || 0 })} className="!py-1 text-xs" />
                <Input label="L 10" type="number" min="0" value={denominations.bill10 || ''} onChange={e => setDenominations({ ...denominations, bill10: parseInt(e.target.value) || 0 })} className="!py-1 text-xs" />
                <Input label="L 5" type="number" min="0" value={denominations.bill5 || ''} onChange={e => setDenominations({ ...denominations, bill5: parseInt(e.target.value) || 0 })} className="!py-1 text-xs" />
                <Input label="L 2" type="number" min="0" value={denominations.bill2 || ''} onChange={e => setDenominations({ ...denominations, bill2: parseInt(e.target.value) || 0 })} className="!py-1 text-xs" />
                <Input label="L 1" type="number" min="0" value={denominations.bill1 || ''} onChange={e => setDenominations({ ...denominations, bill1: parseInt(e.target.value) || 0 })} className="!py-1 text-xs" />
                <Input label="Monedas" type="number" min="0" step="0.01" value={denominations.coins || ''} onChange={e => setDenominations({ ...denominations, coins: parseFloat(e.target.value) || 0 })} className="!py-1 text-xs" />
              </div>

              <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 space-y-2">
                <div className="flex justify-between text-xs text-gray-500 font-bold uppercase">
                  <span>Efectivo Contado</span>
                  <span className="font-mono">L {countedTotal.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-xs text-gray-500 font-bold uppercase">
                  <span>Efectivo Sistema (NETO)</span>
                  <span className="font-mono">L {netCashExpected.toFixed(2)}</span>
                </div>
                <div className="h-px bg-gray-200 my-0.5"></div>
                <div className={`flex justify-between text-lg font-black ${difference < -0.99 ? 'text-red-500' : difference > 0.99 ? 'text-blue-500' : 'text-green-600'}`}>
                  <span>DIFERENCIA</span>
                  <span>{difference > 0 ? '+' : ''}L {difference.toFixed(2)}</span>
                </div>
              </div>

              <Button
                className="w-full mt-6 py-3 shadow-lg shadow-primary/20"
                onClick={handleSave}
                disabled={countedTotal === 0 && totals.cash > 0}
                icon="lock"
              >
                Finalizar Turno y Cerrar Caja
              </Button>
            </>
          )}
        </Card>
      </div>

      <Card title="Historial de Cortes Recientes" className="shadow-md">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-gray-50 text-gray-500 font-semibold border-b">
              <tr>
                <th className="px-4 py-3">Fecha / Hora</th>
                <th className="px-4 py-3">Ventas Totales</th>
                <th className="px-4 py-3">Efectivo Sistema</th>
                <th className="px-4 py-3">Efectivo Contado</th>
                <th className="px-4 py-3">Diferencia</th>
                <th className="px-4 py-3 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {history.slice(0, 10).map(cut => (
                <tr key={cut.id} className="hover:bg-gray-50/50">
                  <td className="px-4 py-3 text-gray-600">
                    {new Date(cut.date).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 font-medium">L {cut.totalSales.toFixed(2)}</td>
                  <td className="px-4 py-3 text-gray-600">L {cut.cashExpected.toFixed(2)}</td>
                  <td className="px-4 py-3 text-gray-600">L {cut.cashCounted.toFixed(2)}</td>
                  <td className="px-4 py-3">
                    <Badge variant={Math.abs(cut.difference) < 1 ? 'success' : 'danger'}>
                      L {cut.difference.toFixed(2)}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-right flex gap-2 justify-end">
                    <Button size="sm" variant="secondary" onClick={() => printCashCut(cut)} icon="print" title="Imprimir Corte">
                      Imprimir
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => handleRevertClick(cut.id)} icon="undo" title="Revertir Corte">
                      Revertir
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <ConfirmDialog
        isOpen={cashCutConfirm}
        title="Cerrar Caja"
        message="¿Estás seguro de cerrar la caja? Esta acción no se puede deshacer."
        confirmText="Cerrar Caja"
        cancelText="Cancelar"
        variant="warning"
        onConfirm={confirmCashCut}
        onCancel={() => { setCashCutConfirm(false); setIsSaving(false); }}
      />

      <Modal isOpen={revertModalOpen} onClose={() => setRevertModalOpen(false)} title="Revertir Corte de Caja" size="sm">
        <div className="space-y-4">
          <div className="bg-red-50 p-4 rounded-xl border border-red-100 flex items-start gap-3">
            <i className="fas fa-exclamation-triangle text-red-500 mt-1"></i>
            <p className="text-sm text-red-800">
              Esta acción eliminará el registro del corte. Requiere permiso administrativo.
            </p>
          </div>
          <Input
            type="password"
            label="Contraseña Administrativa"
            value={adminPassword}
            onChange={e => { setAdminPassword(e.target.value); setPasswordError(''); }}
            error={passwordError}
            autoFocus
          />
          <div className="flex gap-3">
            <Button variant="secondary" className="flex-1" onClick={() => setRevertModalOpen(false)}>Cancelar</Button>
            <Button variant="danger" className="flex-1" onClick={confirmReversal} disabled={!adminPassword}>Confirmar</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
