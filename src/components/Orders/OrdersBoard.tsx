import React, { useMemo, useState } from 'react';
import { Sale, Category, Customer, FulfillmentStatus } from '../../types';
import { OrderCard } from './OrderCard';

interface OrdersBoardProps {
    orders: Sale[];
    categories: Category[];
    customers: Customer[];
    onEditOrder: (order: Sale) => void;
    onPrintOrder: (order: Sale) => void;
    onUpdateStatus: (order: Sale, nextStatus: FulfillmentStatus) => void;
    processingOrderIds: string[];
}

export const OrdersBoard: React.FC<OrdersBoardProps> = ({
    orders,
    categories,
    customers,
    onEditOrder,
    onPrintOrder,
    onUpdateStatus,
    processingOrderIds
}) => {
    const [mobileStatus, setMobileStatus] = useState<'all' | FulfillmentStatus>('all');

    const columns: { id: FulfillmentStatus; label: string; shortLabel: string; dot: string; icon: string }[] = [
        { id: 'pending', label: 'Pendientes', shortLabel: 'Pendiente', dot: 'bg-amber-400', icon: 'clock' },
        { id: 'design', label: 'Diseño', shortLabel: 'Diseño', dot: 'bg-pink-400', icon: 'palette' },
        { id: 'printing', label: 'Impresión/Corte', shortLabel: 'Impresión', dot: 'bg-cyan-400', icon: 'print' },
        { id: 'qc', label: 'Control Calidad', shortLabel: 'QC', dot: 'bg-orange-400', icon: 'check-double' },
        { id: 'production', label: 'Ensamble', shortLabel: 'Ensamble', dot: 'bg-blue-500', icon: 'tools' },
        { id: 'ready', label: 'Listos / Empaquetado', shortLabel: 'Listos', dot: 'bg-emerald-500', icon: 'box-open' },
        { id: 'shipped', label: 'En Ruta / Enviado', shortLabel: 'Enviados', dot: 'bg-purple-500', icon: 'shipping-fast' },
        { id: 'delivered', label: 'Entregados', shortLabel: 'Entregados', dot: 'bg-slate-400', icon: 'check-circle' },
    ];

    const countsByStatus = useMemo(() => {
        const counts: Record<string, number> = { all: orders.length };
        columns.forEach(c => { counts[c.id] = 0; });
        orders.forEach(o => {
            const st = o.fulfillmentStatus || 'pending';
            counts[st] = (counts[st] || 0) + 1;
        });
        return counts;
    }, [orders]);

    const mobileOrders = useMemo(() => {
        return orders
            .filter(o => mobileStatus === 'all' ? true : (o.fulfillmentStatus || 'pending') === mobileStatus)
            .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    }, [orders, mobileStatus]);

    return (
        <>
            {/* Vista Móvil Moderna (< lg): Pills por estado + lista limpia sin scroll horizontal */}
            <div className="lg:hidden flex flex-col gap-3">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1">
                    <button
                        type="button"
                        onClick={() => setMobileStatus('all')}
                        className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-bold transition-all ${
                            mobileStatus === 'all'
                                ? 'bg-slate-900 text-white shadow-sm'
                                : 'bg-white text-slate-600 ring-1 ring-slate-900/[0.08]'
                        }`}
                    >
                        <span>Todos</span>
                        <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                            mobileStatus === 'all' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                        }`}>
                            {countsByStatus.all || 0}
                        </span>
                    </button>
                    {columns.map(col => {
                        const count = countsByStatus[col.id] || 0;
                        const active = mobileStatus === col.id;
                        return (
                            <button
                                key={col.id}
                                type="button"
                                onClick={() => setMobileStatus(col.id)}
                                className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-bold transition-all ${
                                    active
                                        ? 'bg-slate-900 text-white shadow-sm'
                                        : 'bg-white text-slate-600 ring-1 ring-slate-900/[0.08]'
                                }`}
                            >
                                <span className={`w-2 h-2 rounded-full ${col.dot}`}></span>
                                <span>{col.shortLabel}</span>
                                <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                                    active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                                }`}>
                                    {count}
                                </span>
                            </button>
                        );
                    })}
                </div>

                {mobileOrders.length === 0 ? (
                    <div className="rounded-[22px] bg-white/90 ring-1 ring-slate-900/[0.06] p-8 text-center text-slate-400">
                        <i className="fas fa-inbox text-2xl mb-2 opacity-60"></i>
                        <p className="text-sm font-bold text-slate-600">Sin pedidos en esta etapa</p>
                        <p className="text-xs mt-0.5">Prueba cambiando el filtro o fecha</p>
                    </div>
                ) : (
                    <div className="space-y-3">
                        {mobileOrders.map(order => (
                            <OrderCard
                                key={order.id}
                                order={order}
                                categories={categories}
                                customers={customers}
                                onEdit={onEditOrder}
                                onPrint={onPrintOrder}
                                onUpdateStatus={onUpdateStatus}
                                isProcessing={processingOrderIds.includes(order.id)}
                            />
                        ))}
                    </div>
                )}
            </div>

            {/* Vista Escritorio (lg+): Tablero Kanban completo */}
            <div className="hidden lg:flex flex-1 overflow-x-auto overflow-y-hidden">
                <div className="flex gap-4 h-full min-w-[1200px] p-1">
                    {columns.map(col => {
                        const colOrders = orders
                            .filter(o => (o.fulfillmentStatus || 'pending') === col.id)
                            .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

                        return (
                            <div key={col.id} className="flex-1 flex flex-col min-w-[280px] h-full bg-slate-50/60 rounded-2xl border border-slate-200/70">
                                {/* Header */}
                                <div className="p-3 rounded-t-2xl border-b border-slate-100 flex justify-between items-center shadow-sm mb-2 shrink-0 bg-white">
                                    <div className="font-black text-slate-700 flex items-center gap-2 text-xs uppercase tracking-wider">
                                        <div className={`w-2 h-2 rounded-full ${col.dot}`}></div>
                                        <i className={`fas fa-${col.icon} opacity-50`}></i>
                                        {col.label}
                                    </div>
                                    <span className="bg-slate-100 text-slate-600 px-2 py-0.5 rounded-lg text-[10px] font-black">{colOrders.length}</span>
                                </div>

                                {/* Scrollable Area */}
                                <div className="flex-1 overflow-y-auto space-y-2.5 p-2 pb-10 scrollbar-thin hover:scrollbar-thumb-gray-300">
                                    {colOrders.length === 0 ? (
                                        <div className="h-24 flex flex-col items-center justify-center border-2 border-dashed border-slate-200 rounded-2xl opacity-40">
                                            <i className={`fas fa-${col.icon} text-lg mb-1`}></i>
                                            <span className="text-[10px] font-bold uppercase tracking-widest">Vacío</span>
                                        </div>
                                    ) : (
                                        colOrders.map(order => (
                                            <OrderCard
                                                key={order.id}
                                                order={order}
                                                categories={categories}
                                                customers={customers}
                                                onEdit={onEditOrder}
                                                onPrint={onPrintOrder}
                                                onUpdateStatus={onUpdateStatus}
                                                isProcessing={processingOrderIds.includes(order.id)}
                                            />
                                        ))
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </>
    );
};

