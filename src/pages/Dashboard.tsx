
import React, { useMemo, useState, useEffect } from 'react';
import { Product, Sale, CreditAccount, Customer, Consumable, CompanySettings } from '../types';
import { Card, Button, Badge, showToast, Modal, Input } from '../components/UIComponents';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { NotificationService, SystemNotification } from '../services/NotificationService';
import { PrinterService } from '../services/printerService';
import { db } from '../services/storageService';
import { escapeHtml } from '../lib/html';

interface DashboardProps {
    products: Product[];
    sales: Sale[];
    credits: CreditAccount[];
    customers: Customer[];
    consumables: Consumable[];
    expenses: any[]; // Feature 5
    onNavigate?: (page: string, params?: any) => void;
}

const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
        const data = payload[0].payload;
        return (
            <div className="bg-white p-3 rounded-xl shadow-xl border border-gray-100 text-xs z-50">
                <p className="font-bold text-gray-900 mb-2 pb-1 border-b border-gray-100">{label}</p>
                <div className="space-y-1.5">
                    <div className="flex justify-between items-center gap-6">
                        <div className="flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-indigo-500"></span>
                            <span className="text-gray-500">Venta Total</span>
                        </div>
                        <span className="font-bold text-indigo-600">L {data.total.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between items-center gap-6">
                        <div className="flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-blue-400"></span>
                            <span className="text-gray-500">Ingreso Neto</span>
                        </div>
                        <span className="font-bold text-blue-600">L {data.netRevenue.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between items-center gap-6">
                        <div className="flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-green-500"></span>
                            <span className="text-gray-500">Utilidad Bruta</span>
                        </div>
                        <span className="font-bold text-green-600">L {data.profit.toFixed(2)}</span>
                    </div>
                </div>
            </div>
        );
    }
    return null;
};

import { isCgsSarMirrorSale, todayIsoHonduras, toHondurasDateKey } from '../lib/unifiedMetrics';

export const Dashboard: React.FC<DashboardProps> = ({ products, sales: rawSales, credits, customers, consumables, expenses, onNavigate }) => {
  const sales = React.useMemo(() => (rawSales || []).filter((s) => !isCgsSarMirrorSale(s)), [rawSales]);
    const getLocalDate = (d?: string | Date | number | null) => toHondurasDateKey(d);

    const today = todayIsoHonduras();
    const currentMonthPrefix = today.substring(0, 7);

    // Print Modal State
    const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
    const [printStartDate, setPrintStartDate] = useState(today);
    const [printEndDate, setPrintEndDate] = useState(today);

    // Notification state
    const [notifications, setNotifications] = useState<SystemNotification[]>([]);
    const [reorderSuggestions, setReorderSuggestions] = useState<Awaited<ReturnType<typeof NotificationService.getReorderSuggestions>>>([]);
    const [settings, setSettings] = useState<CompanySettings | null>(null);

    // Load notifications and reorder suggestions on mount
    useEffect(() => {
        const loadNotifications = async () => {
            const notifs = await NotificationService.getAllNotifications();
            setNotifications(notifs);
            const reorder = await NotificationService.getReorderSuggestions();
            setReorderSuggestions(reorder);
            const s = await db.getSettings();
            setSettings(s);
        };
        loadNotifications();
    }, [products, credits]); // Reload when data changes

    const stats = useMemo(() => {
        // --- NEW REVENUE-BASED LOGIC ---
        // 1. Initial deposits from sales created today
        const initialDepositsToday = (sales || [])
            .filter(s => getLocalDate(s.date) === today && s.status === 'active')
            .reduce((acc, s) => acc + (s.deposit || 0), 0);

        // 2. Balance payments for orders completed today
        const balancePaymentsToday = (sales || [])
            .filter(s => s.balancePaymentDate && getLocalDate(s.balancePaymentDate) === today && s.status === 'active')
            .reduce((acc, s) => acc + (s.balancePaid || 0), 0);

        // 3. Payments on credit accounts received today
        const creditPaymentsToday = (credits || []).reduce((acc, credit) => {
            const paymentsToday = (credit.payments || [])
                .filter(p => getLocalDate(p.date) === today)
                .reduce((pAcc, p) => pAcc + p.amount, 0);
            return acc + paymentsToday;
        }, 0);

        const totalSalesToday = initialDepositsToday + balancePaymentsToday + creditPaymentsToday;

        // Inventory Logic
        const lowStock = products.filter(p => (p.enableLowStockAlert !== false) && (p.stock || 0) <= (p.minStock || 0)).length;
        const inventoryValue = products.reduce((acc, p) => acc + ((p.cost || 0) * (p.stock || 0)), 0);

        // Consumables Logic
        const lowStockConsumables = (consumables || []).filter(c => (c.stock || 0) <= (c.minStock || 0));

        // Orders Logic
        const pendingOrders = (sales || []).filter(s => s.fulfillmentStatus === 'pending' && s.status === 'active').length;
        const designOrders = (sales || []).filter(s => s.fulfillmentStatus === 'design' && s.status === 'active').length;
        const printingOrders = (sales || []).filter(s => s.fulfillmentStatus === 'printing' && s.status === 'active').length;
        const productionOrders = (sales || []).filter(s => s.fulfillmentStatus === 'production' && s.status === 'active').length;
        const readyOrders = (sales || []).filter(s => s.fulfillmentStatus === 'ready' && s.status === 'active').length;

        // Credits Logic
        const totalReceivable = (credits || []).filter(c => c.status !== 'cancelled' && c.status !== 'paid').reduce((acc, c) => acc + ((c.totalAmount || 0) - (c.paidAmount || 0)), 0);

        // Feature 5: Real Profit Today (preserva YYYY-MM-DD en hora de Honduras sin desplazar -1 día)
        const expensesToday = (expenses || [])
            .filter(e => getLocalDate(e.date) === today)
            .reduce((acc, e) => acc + (e.amount || 0), 0);

        // Bruta profit today (Sale Revenue - Item Cost)
        const profitBrutaToday = (sales || [])
            .filter(s => getLocalDate(s.date) === today && s.status === 'active')
            .reduce((acc, s) => {
                const saleCost =
                    typeof s.cost === 'number'
                        ? s.cost
                        : (s.items || []).reduce((sum, item) => sum + ((item.cost || 0) * (item.quantity || 0)), 0);
                return acc + ((s.total || 0) - saleCost);
            }, 0);

        return {
            totalSalesToday,
            netProfitToday: profitBrutaToday - expensesToday,
            expensesToday,
            lowStock,
            inventoryValue,
            totalReceivable,
            activeProducts: products.length,
            lowStockConsumables,
            pendingOrders,
            designOrders,
            printingOrders,
            productionOrders,
            readyOrders
        };
    }, [products, sales, credits, consumables, expenses, today]);

    // Chart Data: Last 7 Days Sales Trend
    const salesData = useMemo(() => {
        const nowMs = Date.now();
        const last7Days = Array.from({ length: 7 }, (_, i) => todayIsoHonduras(nowMs - i * 86400000)).reverse();

        return last7Days.map(dateStr => {
            // Revenue breakdown for this specific day
            const initialDeposits = (sales || [])
                .filter(s => getLocalDate(s.date) === dateStr && s.status === 'active')
                .reduce((acc, s) => acc + (s.deposit || 0), 0);

            const balancePayments = (sales || [])
                .filter(s => s.balancePaymentDate && getLocalDate(s.balancePaymentDate) === dateStr && s.status === 'active')
                .reduce((acc, s) => acc + (s.balancePaid || 0), 0);

            const creditPayments = (credits || []).reduce((acc, credit) => {
                const dayPayments = (credit.payments || [])
                    .filter(p => getLocalDate(p.date) === dateStr)
                    .reduce((pAcc, p) => pAcc + p.amount, 0);
                return acc + dayPayments;
            }, 0);

            const totalRevenue = initialDeposits + balancePayments + creditPayments;

            // --- PROPORTIONAL PROFIT CALCULATION ---
            // To calculate profit accurately on partial payments, we find the "Cost of Goods" 
            // proportional to the amount collected today.

            // 1. Cost from newly created sales today (proportional to deposit/total)
            const salesCreatedToday = (sales || []).filter(s => getLocalDate(s.date) === dateStr && s.status === 'active');
            const proportionalCostNewSales = salesCreatedToday.reduce((acc, s) => {
                const totalOrderCost = (s.items || []).reduce((sum, item) => sum + ((item.cost || 0) * item.quantity), 0);
                const paymentRatio = s.total > 0 ? (s.deposit || 0) / s.total : 1;
                return acc + (totalOrderCost * paymentRatio);
            }, 0);

            // 2. Cost from balances paid today
            const salesBalancedToday = (sales || []).filter(s => s.balancePaymentDate && getLocalDate(s.balancePaymentDate) === dateStr && s.status === 'active');
            const proportionalCostBalances = salesBalancedToday.reduce((acc, s) => {
                const totalOrderCost = (s.items || []).reduce((sum, item) => sum + ((item.cost || 0) * item.quantity), 0);
                const paymentRatio = s.total > 0 ? (s.balancePaid || 0) / s.total : 0;
                return acc + (totalOrderCost * paymentRatio);
            }, 0);

            // 3. Cost from credit payments (proportional to payment/totalAmount)
            // Note: We need to find the original sale to get the cost
            const creditPaymentsCost = (credits || []).reduce((acc, credit) => {
                const dayAmount = (credit.payments || [])
                    .filter(p => getLocalDate(p.date) === dateStr)
                    .reduce((pAcc, p) => pAcc + p.amount, 0);

                if (dayAmount <= 0) return acc;

                // Find the original sale associated with this credit
                const originalSale = sales.find(s => s.id === credit.saleId || s.folio === credit.saleId);
                if (!originalSale) return acc;
                const totalOrderCost = (originalSale.items || []).reduce((sum, item) => sum + ((item.cost || 0) * item.quantity), 0);
                const paymentRatio = credit.totalAmount > 0 ? dayAmount / credit.totalAmount : 0;
                return acc + (totalOrderCost * paymentRatio);
            }, 0);

            const totalCost = proportionalCostNewSales + proportionalCostBalances + creditPaymentsCost;
            const dayExpenses = (expenses || [])
                .filter(e => getLocalDate(e.date) === dateStr)
                .reduce((acc, e) => acc + (e.amount || 0), 0);

            return {
                name: dateStr.split('-').slice(1).reverse().join('/'),
                total: totalRevenue,
                netRevenue: totalRevenue * 0.85,
                profit: totalRevenue - totalCost - dayExpenses,
                cost: totalCost,
                expenses: dayExpenses
            };
        });
    }, [sales, credits, expenses, today]);

    // CRM Intelligence: Find upcoming special occasions based on anniversaries/birthdays from any year
    const crmInsights = useMemo(() => {
        const todayObj = new Date();
        const currentMonth = todayObj.getMonth();
        const currentDay = todayObj.getDate();

        return (sales || [])
            .filter(s => s.eventDate && s.eventOccasion && s.status === 'active')
            .map(s => {
                const eventDate = new Date(s.eventDate);
                // Compare only month and day to find recurrences
                const isSameMonth = eventDate.getMonth() === currentMonth;
                const isUpcoming = isSameMonth && eventDate.getDate() >= currentDay && eventDate.getDate() <= currentDay + 15;

                if (isUpcoming || (isSameMonth && eventDate.getDate() === currentDay)) {
                    return {
                        sale: s,
                        customerName: s.customerName || 'Cliente',
                        occasion: s.eventOccasion,
                        date: s.eventDate,
                        day: eventDate.getDate(),
                        daysLeft: eventDate.getDate() - currentDay,
                        isToday: eventDate.getDate() === currentDay
                    };
                }
                return null;
            })
            .filter((item): item is NonNullable<typeof item> => item !== null)
            .sort((a, b) => a.day - b.day)
            .slice(0, 10); // Top 10 upcoming
    }, [sales]);

    // Top Products Data (Grouped by ID for consistency)
    const topProducts = useMemo(() => {
        const counts: Record<string, { name: string, qty: number }> = {};
        sales.filter(s => s.status === 'active' && getLocalDate(new Date(s.date)).startsWith(currentMonthPrefix)).forEach(s => {
            (s.items || []).forEach(i => {
                const id = i.id;
                if (counts[id]) {
                    counts[id].qty += i.quantity;
                } else {
                    // Try to find the current live product name to handle renames
                    const liveProduct = products.find(p => p.id === id);
                    counts[id] = { name: liveProduct ? liveProduct.name : i.name, qty: i.quantity };
                }
            });
        });
        return Object.values(counts).sort((a, b) => b.qty - a.qty).slice(0, 5);
    }, [sales, currentMonthPrefix, products]);

    // Recent Activity Feed
    const recentActivity = useMemo(() => {
        return sales.filter(s => s.status === 'active')
            .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
            .slice(0, 5);
    }, [sales]);

    const printProductionRange = (startDate: string, endDate: string) => {
        const s = settings;
        if (!s) return;

        const start = new Date(startDate + 'T00:00:00');
        const end = new Date(endDate + 'T23:59:59');

        const filtered = sales.filter(sale => {
            const dDateStr = sale.deliveryDate || getLocalDate(new Date(sale.date));
            const dDate = new Date(dDateStr + 'T12:00:00');
            return dDate >= start && dDate <= end && sale.fulfillmentStatus !== 'delivered' && sale.status === 'active';
        });

        if (filtered.length === 0) {
            showToast("No hay pedidos programados para el rango seleccionado", 'info');
            return;
        }

        const grouped: Record<string, Sale[]> = {};
        filtered.forEach(sale => {
            const dDate = sale.deliveryDate || getLocalDate(new Date(sale.date));
            if (!grouped[dDate]) grouped[dDate] = [];
            grouped[dDate].push(sale);
        });

        const sortedDates = Object.keys(grouped).sort();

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
                .date-header { 
                    background: #333; 
                    color: white; 
                    text-align: center; 
                    padding: 4px; 
                    margin: 15px 0 5px 0;
                    font-size: 12px;
                    font-weight: 900;
                    border-radius: 2px;
                    -webkit-text-stroke: 0.3px white;
                }
                .order-section { margin: 8px 0; border: 1.5px solid #000; padding: 5px; border-radius: 4px; }
                .order-header { font-weight: 900; font-size: 13px; margin-bottom: 2px; border-bottom: 1.5px dotted #000; -webkit-text-stroke: 0.4px #000; }
                .customer-info { font-size: 10px; color: #000; margin-bottom: 4px; font-weight: bold; }
                .item-row { margin: 2px 0; display: flex; align-items: flex-start; font-weight: bold; }
                .item-qty { font-weight: 900; margin-right: 5px; min-width: 15px; -webkit-text-stroke: 0.4px #000; }
                .item-notes { font-style: italic; font-size: 9px; color: #000; margin-left: 20px; margin-bottom: 2px; font-weight: bold; }
                .balance-box { margin-top: 3px; font-weight: 900; text-align: right; font-size: 10px; -webkit-text-stroke: 0.4px #000; }
                span, div, p { font-weight: bold; }
                @media print {
                    * { -webkit-text-stroke: 0.4px #000 !important; color: #000 !important; }
                    body, p, td, span, div { font-weight: 900 !important; }
                    .date-header { color: white !important; -webkit-text-stroke: 0.3px white !important; }
                }
            </style>
        </head>
        <body>
            <div class="center">
                <div class="bold" style="font-size: 16px;">${escapeHtml(s.name)}</div>
                <div class="bold">PLAN DE PRODUCCIÓN</div>
                <div style="font-size: 10px;">${escapeHtml(new Date(startDate + 'T12:00:00').toLocaleDateString('es-HN'))} al ${escapeHtml(new Date(endDate + 'T12:00:00').toLocaleDateString('es-HN'))}</div>
            </div>

            ${sortedDates.map(dateStr => {
            const dateFormatted = new Date(dateStr + 'T12:00:00').toLocaleDateString('es-HN', {
                weekday: 'long',
                month: 'long',
                day: 'numeric'
            });
            const daySales = grouped[dateStr];

            return `
                    <div class="date-header">${escapeHtml(dateFormatted.toUpperCase())}</div>
                    ${daySales.map(order => `
                        <div class="order-section">
                            <div class="order-header">FOLIO: ${escapeHtml(order.folio)}</div>
                            <div class="customer-info">👤 ${escapeHtml(order.customerName || 'Consumidor Final')}</div>
                            
                            ${(order.items || []).map(item => `
                                <div class="item-row">
                                    <span class="item-qty">${Number(item.quantity || 0)}x</span>
                                    <span>${escapeHtml(item.name)}</span>
                                </div>
                                ${item.notes ? `<div class="item-notes">📝 ${escapeHtml(item.notes)}</div>` : ''}
                            `).join('')}

                            ${order.balance && order.balance > 0 ? `
                                <div class="balance-box">SALDO: L ${Number(order.balance).toFixed(2)}</div>
                            ` : ''}
                        </div>
                    `).join('')}
                `;
        }).join('')}

            <div class="hr"></div>
            <div class="center" style="font-size: 9px; margin-top: 10px;">
                <p>Total Pedidos: ${filtered.length}</p>
                <p>Generado: ${new Date().toLocaleString('es-HN')}</p>
            </div>
        </body>
        </html>
        `;

        PrinterService.printHTML(html, "Producción Personalizada");
        setIsPrintModalOpen(false);
    };



    return (
        <div className="space-y-6 pb-10">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div>
                    <h1 className="text-2xl font-extrabold text-gray-800 tracking-tight">Panel de Control</h1>
                    <p className="text-sm text-gray-500">Resumen operativo de hoy, {new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}.</p>
                </div>
            </div>

            {/* ALERTAS CRÍTICAS DE INSUMOS */}
            {stats.lowStockConsumables.length > 0 && (
                <div className="bg-red-50 border-l-4 border-red-500 p-4 rounded-r-xl shadow-sm animate-fade-in flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                    <div className="flex items-start gap-3">
                        <div className="bg-red-100 p-2 rounded-full text-red-600 mt-1">
                            <i className="fas fa-exclamation-triangle"></i>
                        </div>
                        <div>
                            <h3 className="font-bold text-red-800">Alerta de Insumos Críticos</h3>
                            <p className="text-sm text-red-700">
                                Hay <strong>{stats.lowStockConsumables.length}</strong> insumos con stock bajo o agotado.
                                <span className="block text-xs mt-1 font-medium bg-red-100/50 p-1 rounded">
                                    {stats.lowStockConsumables.slice(0, 5).map(c => `${c.name} (${c.stock} ${c.unit})`).join(', ')}
                                    {stats.lowStockConsumables.length > 5 && '...'}
                                </span>
                            </p>
                        </div>
                    </div>
                    <Button size="sm" variant="danger" onClick={() => onNavigate && onNavigate('products', { tab: 'consumables' })}>
                        <i className="fas fa-tools mr-2"></i> Gestionar Insumos
                    </Button>
                </div>
            )}

            {/* PANEL DE NOTIFICACIONES DEL SISTEMA */}
            {notifications.length > 0 && (
                <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
                    <div className="flex items-center justify-between mb-3">
                        <h3 className="font-bold text-gray-800 flex items-center gap-2">
                            <i className="fas fa-bell text-primary"></i>
                            Alertas del Sistema
                            <Badge variant="danger">{notifications.length}</Badge>
                        </h3>
                    </div>
                    <div className="space-y-2">
                        {notifications.slice(0, 5).map(notif => (
                            <div
                                key={notif.id}
                                className={`flex items-center justify-between p-3 rounded-xl border-l-4 ${notif.type === 'danger' ? 'bg-red-50 border-red-500' :
                                    notif.type === 'warning' ? 'bg-amber-50 border-amber-500' :
                                        notif.type === 'info' ? 'bg-blue-50 border-blue-500' :
                                            'bg-green-50 border-green-500'
                                    }`}
                            >
                                <div className="flex items-center gap-3">
                                    <div className={`w-8 h-8 rounded-full flex items-center justify-center ${notif.type === 'danger' ? 'bg-red-100 text-red-600' :
                                        notif.type === 'warning' ? 'bg-amber-100 text-amber-600' :
                                            notif.type === 'info' ? 'bg-blue-100 text-blue-600' :
                                                'bg-green-100 text-green-600'
                                        }`}>
                                        <i className={`fas fa-${notif.icon}`}></i>
                                    </div>
                                    <div>
                                        <p className="font-bold text-sm text-gray-800">{notif.title}</p>
                                        <p className="text-xs text-gray-600">{notif.message}</p>
                                    </div>
                                </div>
                                {notif.action && (
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => onNavigate && onNavigate(notif.action!.page)}
                                    >
                                        {notif.action.label}
                                    </Button>
                                )}
                            </div>
                        ))}
                        {notifications.length > 5 && (
                            <p className="text-xs text-gray-500 text-center mt-2">
                                +{notifications.length - 5} alertas más
                            </p>
                        )}
                    </div>
                </div>
            )}

            {/* PANEL DE SUGERENCIAS DE REORDEN - PROVERBIO PROXIMO AGOTAMIENTO */}
            {reorderSuggestions.length > 0 && (
                <div className="bg-white border-2 border-primary/10 rounded-2xl p-4 shadow-md animate-fade-in">
                    <div className="flex items-center justify-between mb-4">
                        <div className="flex flex-col">
                            <h3 className="font-black text-gray-800 flex items-center gap-2 text-lg">
                                <i className="fas fa-brain text-primary animate-pulse"></i>
                                Proyección de Inventario AI
                                <Badge variant="primary">{reorderSuggestions.length}</Badge>
                            </h3>
                            <p className="text-[10px] text-gray-400 font-medium">Predicciones basadas en ventas de los últimos 30 días</p>
                        </div>
                        <Button size="sm" variant="ghost" onClick={() => onNavigate && onNavigate('products', { filter: 'lowStock' })}>
                            Ver Inventario Completo <i className="fas fa-arrow-right ml-1"></i>
                        </Button>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                            <thead className="bg-gray-50 text-gray-500 font-bold uppercase tracking-widest text-[9px] border-b">
                                <tr>
                                    <th className="px-3 py-2 text-left">Producto</th>
                                    <th className="px-3 py-2 text-center">Venta Diaria</th>
                                    <th className="px-3 py-2 text-center">Stock Actual</th>
                                    <th className="px-3 py-2 text-center">Días Restantes</th>
                                    <th className="px-3 py-2 text-center">Pedido Sugerido</th>
                                    <th className="px-3 py-2 text-center">Urgencia</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y">
                                {reorderSuggestions.slice(0, 5).map(item => (
                                    <tr key={item.productId} className="hover:bg-primary/5 transition-colors">
                                        <td className="px-3 py-3">
                                            <p className="font-black text-gray-800">{item.productName}</p>
                                            <p className="text-gray-400 text-[9px] font-mono">{item.code}</p>
                                        </td>
                                        <td className="px-3 py-3 text-center text-gray-500 font-bold">
                                            {item.avgDailySales} <span className="text-[9px] font-medium">u/día</span>
                                        </td>
                                        <td className={`px-3 py-3 text-center font-black ${item.currentStock <= item.minStock ? 'text-red-500' : 'text-gray-700'}`}>
                                            {item.currentStock}
                                        </td>
                                        <td className="px-3 py-3 text-center">
                                            <div className="flex flex-col items-center">
                                                <span className={`font-black ${item.daysOfStock <= 3 ? 'text-red-600' : item.daysOfStock <= 7 ? 'text-orange-500' : 'text-green-600'}`}>
                                                    {item.daysOfStock === 999 ? '∞' : `aprox. ${item.daysOfStock}d`}
                                                </span>
                                                <div className="w-12 h-1 bg-gray-100 rounded-full mt-1 overflow-hidden">
                                                    <div
                                                        className={`h-full rounded-full ${item.daysOfStock <= 3 ? 'bg-red-500' : item.daysOfStock <= 7 ? 'bg-orange-400' : 'bg-green-500'}`}
                                                        style={{ width: `${Math.min(100, (item.daysOfStock / 15) * 100)}%` }}
                                                    ></div>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-3 py-3 text-center">
                                            <div className="inline-flex items-center gap-1 bg-green-50 text-green-700 px-2 py-1 rounded-lg border border-green-100 font-black">
                                                <i className="fas fa-plus-circle text-[10px]"></i> {item.suggestedQty}
                                            </div>
                                        </td>
                                        <td className="px-3 py-3 text-right">
                                            <Badge variant={item.urgency === 'critical' ? 'danger' : item.urgency === 'low' ? 'warning' : 'info'}>
                                                {item.urgency === 'critical' ? '🔴 AGOTADO' : item.urgency === 'low' ? '🟡 CRÍTICO' : '🔵 PREVENTIVO'}
                                            </Badge>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {reorderSuggestions.length > 5 && (
                        <div className="mt-4 p-2 bg-gray-50 rounded-xl border border-dashed border-gray-200 text-center text-[10px] text-gray-400 font-bold uppercase tracking-widest">
                            Hay {reorderSuggestions.length - 5} predicciones adicionales disponibles
                        </div>
                    )}
                </div>
            )}

            {/* BENTO GRID LAYOUT */}
            <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-4">

                {/* 1. Ventas Hoy (Medium Card) */}
                <div className="bg-gradient-to-br from-indigo-600 to-blue-600 rounded-2xl p-6 text-white shadow-lg relative overflow-hidden group">
                    <div className="absolute right-0 top-0 w-32 h-32 bg-white/10 rounded-full blur-3xl -mr-10 -mt-10 group-hover:bg-white/20 transition-all"></div>
                    <div className="relative z-10">
                        <p className="text-blue-100 font-medium mb-1">Ventas Totales (Hoy)</p>
                        <h2 className="text-3xl font-black mb-2">L {stats.totalSalesToday.toLocaleString('en-US', { minimumFractionDigits: 2 })}</h2>
                        <div className="flex gap-2 text-[10px] font-bold bg-white/10 w-fit px-3 py-1 rounded-full">
                            <i className="fas fa-chart-line"></i> Ingresos del Turno
                        </div>
                    </div>
                </div>

                {/* 1.1 Utilidad Hoy (Medium Card) */}
                <div className="bg-gradient-to-br from-green-600 to-emerald-600 rounded-2xl p-6 text-white shadow-lg relative overflow-hidden group">
                    <div className="absolute right-0 top-0 w-32 h-32 bg-white/10 rounded-full blur-3xl -mr-10 -mt-10 group-hover:bg-white/20 transition-all"></div>
                    <div className="relative z-10">
                        <p className="text-emerald-100 font-medium mb-1 text-xs">Utilidad Neta Real (Hoy)</p>
                        <h2 className="text-3xl font-black mb-2">L {stats.netProfitToday.toLocaleString('en-US', { minimumFractionDigits: 2 })}</h2>
                        <div className="flex gap-2 text-[10px] font-bold bg-white/10 w-fit px-3 py-1 rounded-full uppercase tracking-tighter">
                            <i className="fas fa-money-bill-trend-up"></i> Rentabilidad Neta
                        </div>
                    </div>
                </div>

                {/* 2. Order Status Summary */}
                <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm flex flex-col justify-between cursor-pointer hover:border-primary/30 transition-colors" onClick={() => onNavigate && onNavigate('orders')}>
                    <div className="flex items-center justify-between mb-2">
                        <h3 className="font-bold text-gray-700">Pedidos Activos</h3>
                        <div className="w-8 h-8 bg-orange-100 text-orange-600 rounded-lg flex items-center justify-center"><i className="fas fa-tasks"></i></div>
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                        <div className="flex justify-between items-center text-[10px]">
                            <span className="flex items-center gap-1.5 text-gray-600"><span className="w-1.5 h-1.5 rounded-full bg-yellow-400"></span>Pendiente</span>
                            <span className="font-bold">{stats.pendingOrders}</span>
                        </div>
                        <div className="flex justify-between items-center text-[10px]">
                            <span className="flex items-center gap-1.5 text-gray-600"><span className="w-1.5 h-1.5 rounded-full bg-pink-400"></span>Diseño</span>
                            <span className="font-bold">{stats.designOrders}</span>
                        </div>
                        <div className="flex justify-between items-center text-[10px]">
                            <span className="flex items-center gap-1.5 text-gray-600"><span className="w-1.5 h-1.5 rounded-full bg-purple-400"></span>Impresión</span>
                            <span className="font-bold">{stats.printingOrders}</span>
                        </div>
                        <div className="flex justify-between items-center text-[10px]">
                            <span className="flex items-center gap-1.5 text-gray-600"><span className="w-1.5 h-1.5 rounded-full bg-blue-400"></span>Taller</span>
                            <span className="font-bold">{stats.productionOrders}</span>
                        </div>
                        <div className="flex justify-between items-center text-[10px]">
                            <span className="flex items-center gap-1.5 text-gray-600"><span className="w-1.5 h-1.5 rounded-full bg-green-400"></span>Listos</span>
                            <span className="font-bold">{stats.readyOrders}</span>
                        </div>
                    </div>
                </div>

                {/* 3. Accounts Receivable (Money on the street) */}
                <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm cursor-pointer hover:border-red-300 transition-colors" onClick={() => onNavigate && onNavigate('credits')}>
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="font-bold text-gray-700">Cuentas x Cobrar</h3>
                        <div className="w-8 h-8 bg-red-100 text-red-600 rounded-lg flex items-center justify-center"><i className="fas fa-hand-holding-usd"></i></div>
                    </div>
                    <div>
                        <p className="text-2xl font-black text-gray-800">L {stats.totalReceivable.toLocaleString('en-US', { maximumFractionDigits: 0 })}</p>
                        <p className="text-xs text-gray-400 mt-1">Crédito pendiente de clientes</p>
                        <div className="w-full bg-gray-100 h-1.5 rounded-full mt-3 overflow-hidden">
                            <div className="bg-red-500 h-full rounded-full" style={{ width: '45%' }}></div>
                        </div>
                    </div>
                </div>

                {/* 4. Chart Section */}
                <div className="md:col-span-2 lg:col-span-3 bg-white rounded-2xl p-6 border border-gray-100 shadow-sm h-[320px]">
                    <h3 className="font-bold text-gray-800 mb-4">Tendencia de Ventas (7 Días)</h3>
                    <div className="w-full h-[240px]" style={{ height: 240, minHeight: 240 }}>
                        <ResponsiveContainer width="100%" height="100%">
                            <AreaChart data={salesData}>
                                <defs>
                                    <linearGradient id="colorTotal" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.3} />
                                        <stop offset="95%" stopColor="#4F46E5" stopOpacity={0} />
                                    </linearGradient>
                                </defs>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
                                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#9CA3AF' }} dy={10} />
                                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#9CA3AF' }} />
                                <Tooltip content={<CustomTooltip />} />
                                <Area type="monotone" dataKey="total" stroke="#4F46E5" strokeWidth={3} fillOpacity={1} fill="url(#colorTotal)" />
                            </AreaChart>
                        </ResponsiveContainer>
                    </div>
                </div>

                {/* 5. Inventory & Activity Column */}
                <div className="lg:col-span-1 space-y-4">
                    {/* Inventory Status - Clickable for Low Stock */}
                    <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm transition-all hover:border-orange-300 cursor-pointer" onClick={() => onNavigate && onNavigate('products', { filter: 'lowStock' })}>
                        <h3 className="font-bold text-gray-700 mb-3 text-sm uppercase">Salud de Inventario</h3>
                        <div className="flex items-center gap-4 mb-3">
                            <div className="flex-1">
                                <p className="text-xs text-gray-500">Valor Total (Costo)</p>
                                <p className="font-bold text-gray-800">L {stats.inventoryValue.toLocaleString('en-US', { maximumFractionDigits: 0 })}</p>
                            </div>
                            <div className="flex-1 text-right">
                                <p className="text-xs text-gray-500">Stock Bajo (Productos)</p>
                                <p className={`font-bold ${stats.lowStock > 0 ? 'text-red-500' : 'text-green-500'}`}>{stats.lowStock} items</p>
                            </div>
                        </div>
                    </div>

                    {/* Recent Activity */}
                    <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm flex-1">
                        <h3 className="font-bold text-gray-700 mb-3 text-sm uppercase">Actividad Reciente</h3>
                        <div className="space-y-3">
                            {recentActivity.map((s) => (
                                <div key={s.id} className="flex items-center gap-3">
                                    <div className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-500 text-xs">
                                        <i className="fas fa-shopping-bag"></i>
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <p className="text-xs font-bold text-gray-800 truncate">{customers.find(c => c.id === s.customerId)?.name || 'Cliente'}</p>
                                        <p className="text-[10px] text-gray-400">{new Date(s.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
                                    </div>
                                    <span className="text-xs font-bold text-green-600">+L{s.total.toFixed(0)}</span>
                                </div>
                            ))}
                            {recentActivity.length === 0 && <p className="text-xs text-gray-400 text-center py-2">Sin actividad hoy</p>}
                        </div>
                    </div>
                </div>

                {/* --- CRM INTEL SECTION --- */}
                {crmInsights.length > 0 && (
                    <div className="md:col-span-3 lg:col-span-4 bg-indigo-50 border border-indigo-100 rounded-3xl p-6 shadow-sm">
                        <div className="flex items-center justify-between mb-6">
                            <div className="flex items-center gap-3">
                                <div className="w-12 h-12 bg-indigo-600 text-white rounded-2xl flex items-center justify-center shadow-lg shadow-indigo-200">
                                    <i className="fas fa-magic text-xl"></i>
                                </div>
                                <div>
                                    <h3 className="font-black text-indigo-900 text-xl">Inteligencia CRM: Próximas Ocasiones</h3>
                                    <p className="text-indigo-400 text-xs font-bold uppercase tracking-widest">Oportunidades de Venta Proactiva</p>
                                </div>
                            </div>
                            <Badge variant="info" className="bg-indigo-600 border-none px-4 py-1.5 h-fit">CRM Sugerencias</Badge>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                            {crmInsights.map((insight, idx) => (
                                <div key={idx} className={`bg-white rounded-2xl p-4 border transition-all hover:shadow-md hover:scale-[1.02] cursor-default ${insight.isToday ? 'border-indigo-500 ring-2 ring-indigo-500/10' : 'border-gray-50'}`}>
                                    <div className="flex justify-between items-start mb-3">
                                        <div className={`px-2 py-1 rounded-lg text-[10px] font-black uppercase tracking-tighter ${insight.isToday ? 'bg-indigo-600 text-white' : 'bg-indigo-100 text-indigo-700'}`}>
                                            {insight.isToday ? '¡Hoy!' : `En ${insight.daysLeft} días`}
                                        </div>
                                        <span className="text-xs font-bold text-gray-400">{new Date(insight.date).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}</span>
                                    </div>
                                    <h4 className="font-black text-gray-800 text-sm mb-1 line-clamp-1">{insight.customerName}</h4>
                                    <div className="flex items-center gap-1.5 text-indigo-500 font-bold text-[11px] mb-3">
                                        <i className="fas fa-gift text-[9px]"></i>
                                        {insight.occasion}
                                    </div>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        className="w-full text-[10px] h-8 bg-indigo-50 text-indigo-600 hover:bg-indigo-600 hover:text-white border-none font-black"
                                        onClick={() => {
                                            const message = `Hola ${insight.customerName}! 👋 En Creativos Gift recordamos que se acerca un(a) *${insight.occasion}* especial. ¿Te gustaría ver nuestro catálogo actualizado para este evento? ✨`;
                                            window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank');
                                        }}
                                    >
                                        Ofrecer Promo
                                    </Button>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* SECCIÓN: PRÓXIMAS ENTREGAS & WHATSAPP */}
                <div className="md:col-span-3 lg:col-span-4 grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="lg:col-span-2">
                        <div className="bg-white rounded-2xl p-6 border border-gray-100 shadow-sm h-full">
                            <div className="flex items-center justify-between mb-6">
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center">
                                        <i className="fas fa-calendar-day"></i>
                                    </div>
                                    <h3 className="font-black text-gray-900 text-lg">Próximas Entregas</h3>
                                </div>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    icon="whatsapp"
                                    className="text-green-600 border-green-200 hover:bg-green-50"
                                    onClick={() => {
                                        const tomorrowArr = new Date();
                                        tomorrowArr.setDate(tomorrowArr.getDate() + 1);
                                        const tomorrowStr = getLocalDate(tomorrowArr);

                                        const todayDeliveries = sales.filter(s => {
                                            const dDate = s.deliveryDate || getLocalDate(new Date(s.date));
                                            return dDate === today && s.fulfillmentStatus !== 'delivered' && s.status === 'active';
                                        });
                                        const tomorrowDeliveries = sales.filter(s => {
                                            const dDate = s.deliveryDate || getLocalDate(new Date(s.date));
                                            return dDate === tomorrowStr && s.fulfillmentStatus !== 'delivered' && s.status === 'active';
                                        });

                                        let message = `🍱 *RESUMEN DE PRODUCCIÓN - CREATIVOS GIFT*\n\n`;

                                        const formatSection = (title: string, date: string, items: Sale[]) => {
                                            let sec = `📅 *${title} (${date})*\n`;
                                            sec += `━━━━━━━━━━━━━━━━━━━━\n`;
                                            if (items.length === 0) {
                                                sec += `_Sin pedidos programados_\n\n`;
                                                return sec;
                                            }

                                            // Agrupar por estado para mejor visibilidad
                                            const statuses = {
                                                'ready': { emoji: '✅', label: 'PEDIDOS LISTOS' },
                                                'production': { emoji: '🛠️', label: 'EN TALLER' },
                                                'qc': { emoji: '🔍', label: 'CONTROL CALIDAD' },
                                                'printing': { emoji: '🖨️', label: 'IMPRESIÓN' },
                                                'design': { emoji: '🎨', label: 'DISEÑO' },
                                                'pending': { emoji: '⏳', label: 'PENDIENTES' }
                                            };

                                            Object.entries(statuses).forEach(([status, info]) => {
                                                const filtered = items.filter(s => s.fulfillmentStatus === status);
                                                if (filtered.length > 0) {
                                                    sec += `*${info.emoji} ${info.label}*\n`;
                                                    filtered.forEach(s => {
                                                        sec += `• 🆔 *${s.folio}* | 👤 ${s.customerName || 'C. Final'}\n`;
                                                        // Listamos items principales
                                                        const itemsDesc = (s.items || []).map(i => `${i.quantity}x ${i.name}`).join(', ');
                                                        sec += `  📦 _${itemsDesc.length > 40 ? itemsDesc.substring(0, 40) + '...' : itemsDesc}_\n`;
                                                    });
                                                    sec += `\n`;
                                                }
                                            });
                                            return sec;
                                        };

                                        message += formatSection('ENTREGAS HOY', today, todayDeliveries);
                                        message += `\n`;
                                        message += formatSection('PEDIDOS PARA MAÑANA', tomorrowStr, tomorrowDeliveries);

                                        message += `\n🚀 _Generado automáticamente desde Creativos Gift POS_`;

                                        const encoded = encodeURIComponent(message);
                                        window.open(`https://wa.me/?text=${encoded}`, '_blank');
                                    }}
                                >
                                    Enviar Resumen WhatsApp
                                </Button>
                                <div className="flex gap-2">
                                    <Button
                                        variant="secondary"
                                        size="xs"
                                        icon="print"
                                        className="h-7 text-[10px] text-gray-600"
                                        onClick={() => setIsPrintModalOpen(true)}
                                    >
                                        Imprimir Producción
                                    </Button>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="bg-gray-50 rounded-2xl p-4 border border-gray-100">
                                    <div className="flex items-center gap-2 mb-3">
                                        <span className="w-2 h-2 rounded-full bg-red-500"></span>
                                        <span className="font-bold text-xs text-gray-500 uppercase">Vencen Hoy</span>
                                    </div>
                                    <div className="space-y-2">
                                        {sales.filter(s => {
                                            const dDate = s.deliveryDate || getLocalDate(new Date(s.date));
                                            return dDate === today && s.fulfillmentStatus !== 'delivered' && s.status === 'active';
                                        }).slice(0, 5).map(order => (
                                            <div key={order.id} className="flex justify-between items-center text-sm p-2 bg-white rounded-lg border border-gray-50">
                                                <span className="font-bold">{order.folio}</span>
                                                <span className="text-gray-500 truncate max-w-[100px]">{order.customerName}</span>
                                                <Badge variant={order.fulfillmentStatus === 'ready' ? 'success' : 'warning'}>
                                                    {order.fulfillmentStatus}
                                                </Badge>
                                            </div>
                                        ))}
                                        {sales.filter(s => getLocalDate(new Date(s.date)) === today && s.fulfillmentStatus !== 'delivered' && s.status === 'active').length === 0 && (
                                            <p className="text-xs text-gray-400 italic text-center py-2">Todo al día para hoy</p>
                                        )}
                                    </div>
                                </div>

                                <div className="bg-gray-50 rounded-2xl p-4 border border-gray-100">
                                    <div className="flex items-center gap-2 mb-3">
                                        <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                                        <span className="font-bold text-xs text-gray-500 uppercase">Para Mañana</span>
                                    </div>
                                    <div className="space-y-2">
                                        {sales.filter(s => {
                                            const tom = new Date();
                                            tom.setDate(tom.getDate() + 1);
                                            const dDate = s.deliveryDate || getLocalDate(new Date(s.date));
                                            return dDate === getLocalDate(tom) && s.fulfillmentStatus !== 'delivered' && s.status === 'active';
                                        }).slice(0, 5).map(order => (
                                            <div key={order.id} className="flex justify-between items-center text-sm p-2 bg-white rounded-lg border border-gray-50">
                                                <span className="font-bold">{order.folio}</span>
                                                <span className="text-gray-500 truncate max-w-[100px]">{order.customerName}</span>
                                                <Badge variant="info">
                                                    {order.fulfillmentStatus}
                                                </Badge>
                                            </div>
                                        ))}
                                        {sales.filter(s => {
                                            const tom = new Date();
                                            tom.setDate(tom.getDate() + 1);
                                            const dDate = s.deliveryDate || getLocalDate(new Date(s.date));
                                            return dDate === getLocalDate(tom) && s.fulfillmentStatus !== 'delivered' && s.status === 'active';
                                        }).length === 0 && (
                                                <p className="text-xs text-gray-400 italic text-center py-2">No hay pedidos para mañana</p>
                                            )}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div>
                        <div className="bg-indigo-600 rounded-2xl p-6 text-white h-full shadow-lg shadow-indigo-200">
                            <h3 className="font-black text-lg mb-4 flex items-center gap-2">
                                <i className="fas fa-lightbulb"></i> Tips de Gestión
                            </h3>
                            <div className="space-y-4 text-xs opacity-90">
                                <div className="p-3 bg-white/10 rounded-xl border border-white/10">
                                    <p className="font-bold mb-1">🔥 El tiempo es oro</p>
                                    <p>Revisa tus pedidos "En Producción" cada mañana para evitar retrasos.</p>
                                </div>
                                <div className="p-3 bg-white/10 rounded-xl border border-white/10">
                                    <p className="font-bold mb-1">💬 Fideliza</p>
                                    <p>Usa los estados para informar a tus clientes. Un cliente informado es un cliente feliz.</p>
                                </div>
                                <Button
                                    className="w-full bg-white text-indigo-600 hover:bg-gray-100 font-bold border-none mt-2"
                                    onClick={() => onNavigate && onNavigate('orders')}
                                >
                                    Ver Todos los Pedidos
                                </Button>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="md:col-span-3 lg:col-span-4 bg-white rounded-2xl p-6 border border-gray-100 shadow-sm mt-6">
                    <h3 className="font-bold text-gray-800 mb-4">Top Productos del Mes</h3>
                    <p className="text-gray-500 font-bold text-xs uppercase tracking-widest mb-4">Información de Hoy</p>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                        {topProducts.map((p, idx) => (
                            <div key={idx} className="bg-gray-50 rounded-xl p-3 flex items-center gap-3">
                                <div className="font-black text-2xl text-gray-200">#{idx + 1}</div>
                                <div>
                                    <p className="font-bold text-sm text-gray-700 line-clamp-1" title={p.name}>{p.name}</p>
                                    <p className="text-xs text-primary font-bold">{p.qty} vendidos</p>
                                </div>
                            </div>
                        ))}
                        {topProducts.length === 0 && <p className="text-gray-400 text-sm col-span-full text-center">No hay datos suficientes este mes.</p>}
                    </div>
                </div>

            </div>

            <Modal
                isOpen={isPrintModalOpen}
                onClose={() => setIsPrintModalOpen(false)}
                title="Imprimir Hoja de Producción"
                size="sm"
            >
                <div className="space-y-4">
                    <p className="text-sm text-gray-600 font-bold mb-2">Seleccione el rango de fechas de entrega:</p>

                    <div className="grid grid-cols-2 gap-3">
                        <div className="bg-gray-50 p-3 rounded-xl border border-gray-200">
                            <label className="block text-[10px] font-black text-gray-400 uppercase mb-1">Desde</label>
                            <input
                                type="date"
                                className="w-full bg-transparent font-bold text-gray-800 outline-none"
                                value={printStartDate}
                                onChange={(e) => setPrintStartDate(e.target.value)}
                            />
                        </div>
                        <div className="bg-gray-50 p-3 rounded-xl border border-gray-200">
                            <label className="block text-[10px] font-black text-gray-400 uppercase mb-1">Hasta</label>
                            <input
                                type="date"
                                className="w-full bg-transparent font-bold text-gray-800 outline-none"
                                value={printEndDate}
                                onChange={(e) => setPrintEndDate(e.target.value)}
                            />
                        </div>
                    </div>

                    <div className="flex flex-wrap gap-2 py-2">
                        <Button size="sm" variant="outline" className="text-[10px] h-8" onClick={() => { setPrintStartDate(today); setPrintEndDate(today); }}>
                            Hoy
                        </Button>
                        <Button size="sm" variant="outline" className="text-[10px] h-8" onClick={() => {
                            const tom = new Date(); tom.setDate(tom.getDate() + 1);
                            const d = getLocalDate(tom); setPrintStartDate(d); setPrintEndDate(d);
                        }}>
                            Mañana
                        </Button>
                        <Button size="sm" variant="outline" className="text-[10px] h-8" onClick={() => {
                            setPrintStartDate(today);
                            const week = new Date(); week.setDate(week.getDate() + 6);
                            setPrintEndDate(getLocalDate(week));
                        }}>
                            Próximos 7 Días
                        </Button>
                    </div>

                    <div className="pt-4 flex gap-3">
                        <Button variant="secondary" className="flex-1" onClick={() => setIsPrintModalOpen(false)}>
                            Cancelar
                        </Button>
                        <Button variant="primary" className="flex-1" onClick={() => printProductionRange(printStartDate, printEndDate)}>
                            <i className="fas fa-print mr-2"></i> Imprimir
                        </Button>
                    </div>
                </div>
            </Modal>
        </div>
    );
};
