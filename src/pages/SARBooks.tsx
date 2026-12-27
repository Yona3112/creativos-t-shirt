
import React, { useState, useEffect, useMemo } from 'react';
import { Sale, Expense, CompanySettings } from '../types';
import { Card, Button, Input, Badge } from '../components/UIComponents';
import { db } from '../services/storageService';
import { isCgsSarMirrorSale, todayIsoHonduras, toHondurasDateKey } from '../lib/unifiedMetrics';
import { computeFiscalWithRust } from '../lib/rustCoreBridge';
import { escapeCsvCell } from '../tshirt/lib/csv';
import {
    ACUERDO_739_2026_INFO,
    ART_35B_GRAPHIC_LEGEND,
    buildSarDfeCancellationJson,
    buildSarDfeDocumentJson,
    evaluateArt54ACompliance,
    getCaeeWarningBanner,
    getSarDfeConfig,
    isSimulatedCaee
} from '../lib/sarDfe';
import { downloadTextBlob, openHtmlInPrintModal } from '../services/printerService';

type TabType = 'ingresos' | 'gastos' | 'impuestos' | 'dfe739';

interface SarHealthBanner {
    isReady: boolean;
    remainingFolios: number;
    nextFolioPreview?: string | null;
    warnings: string[];
    engine: 'rust-wasm' | 'ts';
}

export const SARBooks: React.FC = () => {
    const [activeTab, setActiveTab] = useState<TabType>('ingresos');
    const [allSales, setAllSales] = useState<Sale[]>([]);
    const [expenses, setExpenses] = useState<Expense[]>([]);
    const [settings, setSettings] = useState<CompanySettings | null>(null);
    const [sarHealth, setSarHealth] = useState<SarHealthBanner | null>(null);
    const [dateFrom, setDateFrom] = useState(() => `${todayIsoHonduras().slice(0, 8)}01`);
    const [dateTo, setDateTo] = useState(() => todayIsoHonduras());

    useEffect(() => {
        const load = async () => {
            const [s, e, st] = await Promise.all([db.getSales(), db.getExpenses(), db.getSettings()]);
            setAllSales(s);
            setExpenses(e);
            setSettings(st);

            const todayIso = todayIsoHonduras();
            const sarConfig = {
                cai: st.cai || '',
                billingRangeStart: st.billingRangeStart || '',
                billingRangeEnd: st.billingRangeEnd || '',
                billingDeadline: st.billingDeadline || '',
                currentInvoiceNumber: Number(st.currentInvoiceNumber) || 1
            };

            const wasmRes = await computeFiscalWithRust({
                documentKind: 'FACTURA_SAR',
                lines: [],
                sarConfig,
                todayIso
            }).catch(() => null);

            if (wasmRes?.sarStatus) {
                setSarHealth({
                    isReady: wasmRes.sarStatus.isReady,
                    remainingFolios: wasmRes.sarStatus.remainingFolios,
                    nextFolioPreview: wasmRes.sarStatus.nextFolioPreview,
                    warnings: wasmRes.sarStatus.warnings || [],
                    engine: 'rust-wasm'
                });
            } else {
                const placeholder = !st.cai || st.cai.trim().length < 12 || /^[0-]+$/.test(st.cai.trim());
                const expired = !st.billingDeadline || todayIso > st.billingDeadline;
                const warnings: string[] = [];
                if (placeholder) warnings.push('CAI no configurado o de prueba.');
                if (expired) warnings.push(`Fecha límite SAR vencida o vacía (${st.billingDeadline || 'N/D'}).`);
                setSarHealth({
                    isReady: !placeholder && !expired,
                    remainingFolios: 0,
                    nextFolioPreview: null,
                    warnings,
                    engine: 'ts'
                });
            }
        };
        void load();
    }, []);

    // Helper para fechas locales Honduras (UTC-6, preserva YYYY-MM-DD y evita saltos nocturnos)
    const getLocalDate = (dateStr: string) => {
        if (!dateStr) return '';
        return toHondurasDateKey(dateStr);
    };

    // Facturas fiscales SAR (incluyendo ANULADAS para que no existan saltos de correlativo ante auditoría SAR)
    const filteredSales = useMemo(() => {
        return allSales
            .filter(s => {
                if (s.documentType !== 'FACTURA') return false;
                const saleDate = getLocalDate(s.date);
                return saleDate >= dateFrom && saleDate <= dateTo;
            })
            .sort((a, b) => a.date.localeCompare(b.date));
    }, [allSales, dateFrom, dateTo]);

    const excludedNonFiscalCount = useMemo(() => {
        return allSales.filter(s => {
            if (s.documentType === 'FACTURA' || s.status === 'cancelled') return false;
            const saleDate = getLocalDate(s.date);
            return saleDate >= dateFrom && saleDate <= dateTo;
        }).length;
    }, [allSales, dateFrom, dateTo]);

    const filteredExpenses = useMemo(() => {
        return expenses.filter(e => {
            const expDate = getLocalDate(e.date);
            return expDate >= dateFrom && expDate <= dateTo;
        }).sort((a, b) => a.date.localeCompare(b.date));
    }, [expenses, dateFrom, dateTo]);

    // Calculate totals (solo facturas activas suman montos; las ANULADAS conservan folio en L 0.00)
    const totals = useMemo(() => {
        const activeFiscal = filteredSales.filter(s => s.status === 'active');
        const cancelledFiscalCount = filteredSales.length - activeFiscal.length;
        const totalVentas = activeFiscal.reduce((acc, s) => acc + (s.total || 0), 0);
        const totalISV = activeFiscal.reduce((acc, s) => acc + (s.taxAmount ?? 0), 0);
        const totalGastos = filteredExpenses.reduce((acc, e) => acc + (e.amount || 0), 0);

        const ventasNetas = Number((totalVentas - totalISV).toFixed(2));
        const utilidadBruta = Number((ventasNetas - totalGastos).toFixed(2));

        return {
            activeCount: activeFiscal.length,
            cancelledFiscalCount,
            totalVentas: Number(totalVentas.toFixed(2)),
            totalISV: Number(totalISV.toFixed(2)),
            totalGastos: Number(totalGastos.toFixed(2)),
            ventasNetas,
            utilidadBruta
        };
    }, [filteredSales, filteredExpenses]);

    const exportToCSV = async (type: 'ingresos' | 'gastos') => {
        const sCfg = settings || (await db.getSettings());
        const row = (cells: (string | number | null | undefined)[]) => cells.map(escapeCsvCell).join(',') + '\r\n';
        let csv = '';
        let filename = '';

        // Add company header for SAR compliance
        csv += row(['EMPRESA:', sCfg.name || 'Mi Empresa']);
        csv += row(['RTN:', sCfg.rtn || '']);
        csv += row(['DIRECCIÓN:', sCfg.address || '']);
        csv += row(['PERÍODO:', `${dateFrom} al ${dateTo}`]);
        csv += row(['GENERADO:', new Date().toLocaleString('es-HN', { timeZone: 'America/Tegucigalpa' })]);
        csv += '\r\n';

        if (type === 'ingresos') {
            csv += row(['LIBRO DIARIO DE INGRESOS - FORMATO SAR']) + '\r\n';
            csv += row(['Fecha', 'N° Factura', 'Estado', 'Origen', 'CAI', 'CAEE (DFE)', 'Cliente', 'Subtotal (sin ISV)', 'ISV 15%', 'Total']);

            filteredSales.forEach(s => {
                const isCancelled = s.status === 'cancelled';
                const totalVal = isCancelled ? 0 : (s.total ?? 0);
                const subtotal = isCancelled
                    ? 0
                    : (typeof s.subtotal === 'number' ? s.subtotal : Number((totalVal / 1.15).toFixed(2)));
                const isv = isCancelled
                    ? 0
                    : (typeof s.taxAmount === 'number' ? s.taxAmount : Number((totalVal - subtotal).toFixed(2)));
                const origin = isCgsSarMirrorSale(s) ? 'Camisas 3D' : 'Gift POS';
                csv += row([
                    getLocalDate(s.date),
                    s.folio || s.invoiceNumber || s.id.slice(-8),
                    isCancelled ? 'ANULADA' : 'VIGENTE',
                    origin,
                    s.cai || sCfg.cai || '',
                    s.caee || '',
                    isCancelled ? 'ANULADA' : (s.customerName || 'Consumidor Final'),
                    subtotal.toFixed(2),
                    isv.toFixed(2),
                    totalVal.toFixed(2)
                ]);
            });

            // Add totals row
            csv += '\r\n';
            csv += row(['', '', '', '', '', '', 'TOTALES VIGENTES:', totals.ventasNetas.toFixed(2), totals.totalISV.toFixed(2), totals.totalVentas.toFixed(2)]);
            csv += '\r\n';
            csv += row(['Facturas Vigentes:', totals.activeCount]);
            csv += row(['Facturas Anuladas:', totals.cancelledFiscalCount]);

            filename = `Libro_Ingresos_SAR_${dateFrom}_${dateTo}.csv`;
        } else {
            csv += row(['LIBRO DIARIO DE GASTOS Y EGRESOS']) + '\r\n';
            csv += row(['Fecha', 'Categoría', 'Descripción', 'Método de Pago', 'Monto']);

            filteredExpenses.forEach(e => {
                csv += row([getLocalDate(e.date), e.categoryId, e.description, e.paymentMethod, e.amount.toFixed(2)]);
            });

            csv += '\r\n';
            csv += row(['', '', '', 'TOTAL GASTOS:', totals.totalGastos.toFixed(2)]);
            csv += row(['Total Registros:', filteredExpenses.length]);

            filename = `Libro_Gastos_SAR_${dateFrom}_${dateTo}.csv`;
        }

        // Add BOM for Excel to recognize UTF-8
        const BOM = '\uFEFF';
        const blob = new Blob([BOM + csv], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = filename;
        link.click();
    };

    return (
        <div className="space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div>
                    <h1 className="text-2xl font-black text-gray-800 flex items-center gap-2">
                        <i className="fas fa-book text-primary"></i>
                        Libros Contables SAR
                    </h1>
                    <p className="text-sm text-gray-500">Registros fiscales SAR Honduras (Gift POS + Camisas 3D), correlativos anulados e ISV 15%</p>
                </div>
                <div className="flex gap-2 items-end">
                    <Input label="Desde" type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="w-40" />
                    <Input label="Hasta" type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="w-40" />
                </div>
            </div>

            {sarHealth && (
                <div className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${sarHealth.isReady ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
                    <div>
                        <div className="flex items-center gap-2 font-extrabold text-sm">
                            <span>{sarHealth.isReady ? '✅ CAI SAR Honduras Activo' : '⚠️ CAI SAR Pendiente o Vencido'}</span>
                            <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-white/80 border">
                                {sarHealth.engine === 'rust-wasm' ? '🦀 Rust WASM' : 'TS'}
                            </span>
                        </div>
                        {sarHealth.isReady ? (
                            <p className="text-xs mt-1">
                                Próximo folio: <strong className="font-mono">{sarHealth.nextFolioPreview || '—'}</strong> · Folios disponibles: <strong>{sarHealth.remainingFolios}</strong>
                            </p>
                        ) : (
                            <p className="text-xs mt-1">
                                {sarHealth.warnings.join(' · ')} (Mientras tanto puedes seguir emitiendo <strong>Recibos Sin Serie Fiscal</strong>.)
                            </p>
                        )}
                    </div>
                    {excludedNonFiscalCount > 0 && (
                        <div className="text-xs font-semibold bg-white/80 px-3 py-1.5 rounded-xl border shrink-0">
                            🧾 {excludedNonFiscalCount} recibo(s) sin serie excluidos del libro fiscal
                        </div>
                    )}
                </div>
            )}

            {/* Tabs */}
            <div className="grid grid-cols-2 sm:flex bg-white p-1 rounded-xl border shadow-sm gap-1">
                {[
                    { id: 'ingresos', label: 'Libro de Ingresos', icon: 'arrow-up', color: 'text-green-600' },
                    { id: 'gastos', label: 'Libro de Gastos', icon: 'arrow-down', color: 'text-red-600' },
                    { id: 'impuestos', label: 'Resumen ISV', icon: 'percentage', color: 'text-blue-600' },
                    { id: 'dfe739', label: 'Factura Electrónica (739-2026)', icon: 'bolt', color: 'text-indigo-600' },
                ].map(tab => (
                    <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveTab(tab.id as TabType)}
                        className={`flex-1 px-3 py-2.5 rounded-lg text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all ${activeTab === tab.id ? 'bg-primary text-white shadow-sm' : 'text-gray-500 hover:bg-gray-50'}`}
                    >
                        <i className={`fas fa-${tab.icon}`}></i>
                        <span className="truncate">{tab.label}</span>
                    </button>
                ))}
            </div>

            {/* Libro de Ingresos */}
            {activeTab === 'ingresos' && (
                <Card noPadding>
                    <div className="p-4 border-b flex justify-between items-center bg-green-50">
                        <div>
                            <h2 className="font-bold text-green-800">Libro Diario de Ingresos (Facturas SAR)</h2>
                            <p className="text-xs text-green-600">
                                {totals.activeCount} vigentes{totals.cancelledFiscalCount > 0 ? ` · ${totals.cancelledFiscalCount} anuladas (correlativo preservado)` : ''} · desglose ISV 15%
                            </p>
                        </div>
                        <Button onClick={() => exportToCSV('ingresos')} variant="secondary" icon="download">Exportar CSV</Button>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                                <tr>
                                    <th className="p-3 text-left">Fecha</th>
                                    <th className="p-3 text-left">N° Factura SAR</th>
                                    <th className="p-3 text-left">Origen</th>
                                    <th className="p-3 text-left">Cliente</th>
                                    <th className="p-3 text-right">Subtotal</th>
                                    <th className="p-3 text-right">ISV 15%</th>
                                    <th className="p-3 text-right">Total</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y">
                                {filteredSales.map(s => {
                                    const isCancelled = s.status === 'cancelled';
                                    const fromShirts = isCgsSarMirrorSale(s);
                                    return (
                                        <tr key={s.id} className={isCancelled ? 'bg-red-50/50 text-gray-400 line-through' : 'hover:bg-gray-50'}>
                                            <td className="p-3 font-mono text-xs">{getLocalDate(s.date)}</td>
                                            <td className="p-3 font-mono font-bold text-xs">
                                                {s.folio || s.invoiceNumber || s.id.slice(-6)}
                                                {isCancelled && <Badge variant="danger" className="ml-2 no-underline inline-block">ANULADA</Badge>}
                                            </td>
                                            <td className="p-3 text-xs font-semibold">
                                                {fromShirts ? '👕 Camisas 3D' : '🎁 Gift POS'}
                                            </td>
                                            <td className="p-3">{isCancelled ? 'ANULADA' : (s.customerName || 'Consumidor Final')}</td>
                                            <td className="p-3 text-right">L {(isCancelled ? 0 : (s.subtotal || 0)).toFixed(2)}</td>
                                            <td className="p-3 text-right text-blue-600">L {(isCancelled ? 0 : (s.taxAmount || 0)).toFixed(2)}</td>
                                            <td className="p-3 text-right font-bold">L {(isCancelled ? 0 : (s.total || 0)).toFixed(2)}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                            <tfoot className="bg-green-100 font-bold">
                                <tr>
                                    <td colSpan={4} className="p-3">TOTALES VIGENTES</td>
                                    <td className="p-3 text-right">L {totals.ventasNetas.toFixed(2)}</td>
                                    <td className="p-3 text-right text-blue-600">L {totals.totalISV.toFixed(2)}</td>
                                    <td className="p-3 text-right">L {totals.totalVentas.toFixed(2)}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </Card>
            )}

            {/* Libro de Gastos */}
            {activeTab === 'gastos' && (
                <Card noPadding>
                    <div className="p-4 border-b flex justify-between items-center bg-red-50">
                        <div>
                            <h2 className="font-bold text-red-800">Libro Diario de Gastos</h2>
                            <p className="text-xs text-red-600">Registro de egresos y gastos operativos</p>
                        </div>
                        <Button onClick={() => exportToCSV('gastos')} variant="secondary" icon="download">Exportar CSV</Button>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                                <tr>
                                    <th className="p-3 text-left">Fecha</th>
                                    <th className="p-3 text-left">Categoría</th>
                                    <th className="p-3 text-left">Descripción</th>
                                    <th className="p-3 text-left">Método Pago</th>
                                    <th className="p-3 text-right">Monto</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y">
                                {filteredExpenses.map(e => (
                                    <tr key={e.id} className="hover:bg-gray-50">
                                        <td className="p-3 font-mono text-xs">{e.date}</td>
                                        <td className="p-3"><Badge>{e.categoryId}</Badge></td>
                                        <td className="p-3">{e.description}</td>
                                        <td className="p-3 text-xs">{e.paymentMethod}</td>
                                        <td className="p-3 text-right font-bold text-red-600">L {e.amount.toFixed(2)}</td>
                                    </tr>
                                ))}
                            </tbody>
                            <tfoot className="bg-red-100 font-bold">
                                <tr>
                                    <td colSpan={4} className="p-3">TOTAL GASTOS</td>
                                    <td className="p-3 text-right text-red-700">L {totals.totalGastos.toFixed(2)}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </Card>
            )}

            {/* Resumen ISV */}
            {activeTab === 'impuestos' && (
                <div className="space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                        <Card className="bg-green-50 border-green-200">
                            <p className="text-xs font-bold text-green-600 uppercase">Ventas Brutas</p>
                            <p className="text-3xl font-black text-green-800">L {totals.totalVentas.toLocaleString()}</p>
                            <p className="text-xs text-green-600 mt-1">{filteredSales.length} transacciones</p>
                        </Card>
                        <Card className="bg-blue-50 border-blue-200">
                            <p className="text-xs font-bold text-blue-600 uppercase">ISV Cobrado (15%)</p>
                            <p className="text-3xl font-black text-blue-800">L {totals.totalISV.toLocaleString()}</p>
                            <p className="text-xs text-blue-600 mt-1">A declarar a la SAR</p>
                        </Card>
                        <Card className="bg-red-50 border-red-200">
                            <p className="text-xs font-bold text-red-600 uppercase">Total Gastos</p>
                            <p className="text-3xl font-black text-red-800">L {totals.totalGastos.toLocaleString()}</p>
                            <p className="text-xs text-red-600 mt-1">{filteredExpenses.length} registros</p>
                        </Card>
                    </div>

                    <Card className="bg-gradient-to-r from-primary to-accent text-white">
                        <div className="flex justify-between items-center">
                            <div>
                                <p className="text-sm opacity-80">Utilidad Bruta (Ingresos - ISV - Gastos)</p>
                                <p className="text-4xl font-black">L {totals.utilidadBruta.toLocaleString()}</p>
                            </div>
                            <i className="fas fa-chart-line text-6xl opacity-20"></i>
                        </div>
                    </Card>

                    <Card>
                        <h3 className="font-bold text-gray-800 mb-4 flex items-center gap-2">
                            <i className="fas fa-info-circle text-blue-500"></i>
                            Información SAR Honduras
                        </h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-gray-600">
                            <div className="p-3 bg-gray-50 rounded-lg">
                                <p className="font-bold text-gray-800">Declaración ISV</p>
                                <p>Dentro de los primeros 10 días del mes siguiente</p>
                            </div>
                            <div className="p-3 bg-gray-50 rounded-lg">
                                <p className="font-bold text-gray-800">Conservación</p>
                                <p>Mantener registros por 5 años mínimo</p>
                            </div>
                            <div className="p-3 bg-gray-50 rounded-lg">
                                <p className="font-bold text-gray-800">Tasa ISV</p>
                                <p>15% general, 18% para licores/cigarrillos</p>
                            </div>
                            <div className="p-3 bg-gray-50 rounded-lg">
                                <p className="font-bold text-gray-800">Facturación</p>
                                <p>Entregar factura con desglose ISV al cliente</p>
                            </div>
                        </div>
                    </Card>
                </div>
            )}

            {/* Factura Electrónica SAR — Acuerdo 739-2026 */}
            {activeTab === 'dfe739' && (() => {
                const dfeCfg = getSarDfeConfig(settings?.sarDfeConfig);
                const report = evaluateArt54ACompliance(settings, dfeCfg);
                const simulatedCount = filteredSales.filter((s) => isSimulatedCaee(s.caee)).length;
                const caeeBanner = getCaeeWarningBanner(
                    simulatedCount > 0 ? 'CAEE-SIM-ACTIVE' : undefined,
                    dfeCfg
                );
                const sampleSale: Sale = filteredSales[0] || {
                    id: 'sample-dfe-739',
                    folio: sarHealth?.nextFolioPreview || settings?.billingRangeStart || '000-001-01-00000001',
                    cai: settings?.cai || 'CAI-VIGENTE',
                    date: new Date().toISOString(),
                    items: [{
                        id: 'sample-1',
                        code: 'CGS-DTF-01',
                        name: 'Camisa 3D Personalizada DTF',
                        categoryId: 'camisas',
                        price: 350,
                        cost: 180,
                        stock: 10,
                        minStock: 2,
                        isTaxable: true,
                        quantity: 2
                    }],
                    subtotal: 608.7,
                    taxAmount: 91.3,
                    discount: 0,
                    total: 700,
                    paymentMethod: 'Transferencia',
                    customerName: 'Consumidor Final',
                    userId: 'admin',
                    branchId: 'main-branch',
                    status: 'active',
                    documentType: 'FACTURA'
                };
                const safeCfg: CompanySettings = settings || ({
                    name: 'Creativos Gift Shop',
                    rtn: '',
                    address: '',
                    phone: '',
                    email: '',
                    cai: '',
                    billingRangeStart: '000-001-01-00000001',
                    billingRangeEnd: '000-001-01-00001000',
                    billingDeadline: '',
                    currentInvoiceNumber: 1,
                    printerSize: '80mm',
                    moneyPerPoint: 100,
                    pointValue: 1,
                    defaultCreditRate: 0,
                    defaultCreditTerm: 1
                } as CompanySettings);

                return (
                    <div className="space-y-4">
                        {caeeBanner && (
                            <div
                                className={`rounded-2xl border p-4 shadow-sm ${
                                    caeeBanner.level === 'danger'
                                        ? 'border-rose-300 bg-rose-50 text-rose-900'
                                        : 'border-amber-300 bg-amber-50 text-amber-950'
                                }`}
                            >
                                <div className="flex items-start gap-3">
                                    <div
                                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-black ${
                                            caeeBanner.level === 'danger'
                                                ? 'bg-rose-200 text-rose-800'
                                                : 'bg-amber-200 text-amber-900'
                                        }`}
                                    >
                                        <i className="fas fa-triangle-exclamation"></i>
                                    </div>
                                    <div className="min-w-0">
                                        <p className="text-xs font-black uppercase tracking-wider">{caeeBanner.title}</p>
                                        <p className="mt-0.5 text-xs leading-relaxed opacity-90">{caeeBanner.detail}</p>
                                        {simulatedCount > 0 && (
                                            <p className="mt-1 text-[11px] font-extrabold">
                                                Detectadas {simulatedCount} factura(s) con código CAEE-SIM en el período seleccionado.
                                            </p>
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}
                        <div className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-950 via-slate-900 to-indigo-900 p-5 text-white shadow-md">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="space-y-1">
                                    <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/30 px-3 py-1 text-[11px] font-extrabold text-indigo-200 ring-1 ring-indigo-400/40">
                                        ⚡ {ACUERDO_739_2026_INFO.acuerdo} · {ACUERDO_739_2026_INFO.publicacionGaceta}
                                    </span>
                                    <h2 className="text-lg font-black tracking-tight">
                                        Sistema Listo para Factura Electrónica (DFE / CAEE)
                                    </h2>
                                    <p className="max-w-2xl text-xs text-indigo-100/85">
                                        La reforma entra en vigor el <strong>6 de enero de 2027</strong>. Hoy sigues facturando
                                        normalmente con tu <strong>CAI vigente</strong> (Art. 61) hasta que el SAR publique el
                                        calendario obligatorio (Art. 57) y los protocolos técnicos JSON (Art. 58).
                                    </p>
                                </div>
                                <div className="rounded-2xl bg-white/10 px-4 py-3 text-right backdrop-blur-sm">
                                    <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-200">
                                        Preparación Sistema
                                    </div>
                                    <div className="text-2xl font-black text-emerald-300">
                                        {report.systemReadyCount}/{report.systemTotalCount} ✓
                                    </div>
                                    <div className="text-[11px] text-indigo-200">
                                        Global: {report.overallPercent}%
                                    </div>
                                </div>
                            </div>

                            <div className="mt-4 flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    onClick={() => {
                                        const doc = buildSarDfeDocumentJson(sampleSale, safeCfg, { ...dfeCfg, mode: 'DFE_PRUEBAS' });
                                        downloadTextBlob(
                                            `DFE_Prueba_${doc.documento.numero}.json`,
                                            JSON.stringify(doc, null, 2),
                                            'application/json;charset=utf-8'
                                        );
                                    }}
                                    className="rounded-xl bg-white px-3.5 py-2 text-xs font-extrabold text-slate-900 shadow hover:bg-indigo-50"
                                >
                                    📄 Descargar JSON DFE (Prueba)
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const ev = buildSarDfeCancellationJson(
                                            sampleSale,
                                            safeCfg,
                                            { ...dfeCfg, mode: 'DFE_PRUEBAS' },
                                            'Anulación de prueba conforme al Art. 41 (<=24h)',
                                            'admin'
                                        );
                                        downloadTextBlob(
                                            `Anulacion_DFE_${ev.documentoOriginal.numero}.json`,
                                            JSON.stringify(ev, null, 2),
                                            'application/json;charset=utf-8'
                                        );
                                    }}
                                    className="rounded-xl border border-white/25 bg-white/10 px-3.5 py-2 text-xs font-bold text-white hover:bg-white/20"
                                >
                                    🚫 Descargar JSON Anulación (Art. 41)
                                </button>
                                <button
                                    type="button"
                                    onClick={async () => {
                                        const previewSale: Sale = {
                                            ...sampleSale,
                                            documentType: 'FACTURA',
                                            caee: buildSarDfeDocumentJson(sampleSale, safeCfg, { ...dfeCfg, mode: 'DFE_PRUEBAS' }).documento.caee
                                        };
                                        const html = await db.generateTicketHTML(previewSale);
                                        openHtmlInPrintModal(html, 'Vista Previa Representación Gráfica DFE (Art. 35-B)');
                                    }}
                                    className="rounded-xl bg-emerald-400 px-3.5 py-2 text-xs font-extrabold text-slate-950 shadow hover:bg-emerald-300"
                                >
                                    🖨️ Ver Representación Gráfica (Art. 35-B)
                                </button>
                            </div>
                        </div>

                        <Card>
                            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <h3 className="text-base font-extrabold text-slate-900">
                                        Diagnóstico de Cumplimiento — Artículo 54-A (Acuerdo 739-2026)
                                    </h3>
                                    <p className="text-xs text-slate-500">
                                        Requisitos legales del sistema informático y del contribuyente ante el SAR
                                    </p>
                                </div>
                                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-700">
                                    Modalidad actual: {dfeCfg.mode === 'CAI_VIGENTE' ? 'CAI Vigente' : dfeCfg.mode}
                                </span>
                            </div>

                            <div className="divide-y divide-slate-100">
                                {report.checks.map((item) => (
                                    <div key={item.id} className="flex items-start justify-between gap-3 py-3">
                                        <div className="min-w-0">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="text-sm font-bold text-slate-900">{item.label}</span>
                                                <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600">
                                                    {item.article}
                                                </span>
                                            </div>
                                            <p className="mt-0.5 text-xs text-slate-500">{item.detail}</p>
                                        </div>
                                        <span
                                            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-extrabold ${
                                                item.status === 'ok'
                                                    ? 'bg-emerald-100 text-emerald-800'
                                                    : item.status === 'pending_sar'
                                                    ? 'bg-indigo-100 text-indigo-800'
                                                    : 'bg-amber-100 text-amber-800'
                                            }`}
                                        >
                                            {item.status === 'ok'
                                                ? '✓ Listo'
                                                : item.status === 'pending_sar'
                                                ? '⏳ Espera SAR'
                                                : '⚠️ Pendiente'}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </Card>

                        <Card>
                            <h3 className="text-sm font-extrabold text-slate-900">
                                Leyenda Obligatoria en Ticket / PDF (Art. 35-B — Texto Literal)
                            </h3>
                            <p className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs italic leading-relaxed text-slate-700">
                                “{ART_35B_GRAPHIC_LEGEND}”
                            </p>
                            <p className="mt-2 text-[11px] text-slate-500">
                                Puedes activar el modo de pruebas o registrar tu Firma Electrónica Avanzada en{' '}
                                <strong>Ajustes → Negocio y SAR → Preparación Factura Electrónica SAR</strong>.
                            </p>
                        </Card>
                    </div>
                );
            })()}

            {filteredSales.length === 0 && activeTab === 'ingresos' && (
                <div className="text-center py-12 bg-white rounded-2xl border border-dashed">
                    <i className="fas fa-inbox text-4xl text-gray-200 mb-3"></i>
                    <p className="text-gray-400">No hay ventas en el período seleccionado</p>
                </div>
            )}

            {filteredExpenses.length === 0 && activeTab === 'gastos' && (
                <div className="text-center py-12 bg-white rounded-2xl border border-dashed">
                    <i className="fas fa-inbox text-4xl text-gray-200 mb-3"></i>
                    <p className="text-gray-400">No hay gastos en el período seleccionado</p>
                </div>
            )}
        </div>
    );
};
