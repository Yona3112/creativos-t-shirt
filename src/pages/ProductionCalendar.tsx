import React, { useState, useMemo } from 'react';
import { Sale, FulfillmentStatus } from '../types';
import { Card, Button, Badge, Modal } from '../components/UIComponents';
import { useAppState } from '../tshirt/lib/store';
import { folioLabel } from '../tshirt/lib/ids';
import { todayIsoHonduras, toHondurasDateKey } from '../lib/unifiedMetrics';

interface ProductionCalendarProps {
    sales: Sale[];
    onNavigate?: (page: string, params?: any) => void;
}

interface CalendarOrderItem {
    id: string;
    source: 'pos' | 'tshirt';
    folio: string;
    customerName: string;
    dateKey: string;
    statusLabel: string;
    statusColor: string;
    summary: string[];
}

export const ProductionCalendar: React.FC<ProductionCalendarProps> = ({ sales, onNavigate }) => {
    const tshirtState = useAppState();
    const todayKey = todayIsoHonduras();
    const [currentDate, setCurrentDate] = useState(() => {
        const [y, m] = todayKey.split('-').map(Number);
        return new Date(y, (m || 1) - 1, 1);
    });

    const getStatusColor = (status?: FulfillmentStatus) => {
        switch (status) {
            case 'pending': return 'bg-yellow-400';
            case 'design': return 'bg-pink-400';
            case 'printing': return 'bg-purple-500';
            case 'production': return 'bg-blue-500';
            case 'qc': return 'bg-indigo-500';
            case 'ready': return 'bg-green-500';
            default: return 'bg-gray-400';
        }
    };

    // Unificar pedidos activos de Gift POS + Camisas 3D usando fechas de Honduras (UTC-6)
    const activeOrders = useMemo<CalendarOrderItem[]>(() => {
        const posItems: CalendarOrderItem[] = (sales || [])
            .filter(s => s.status === 'active' && s.fulfillmentStatus !== 'delivered' && (s.deliveryDate || s.shippingDetails?.shippingDate))
            .map(s => ({
                id: `pos-${s.id}`,
                source: 'pos',
                folio: s.folio,
                customerName: s.customerName || 'Consumidor Final',
                dateKey: toHondurasDateKey(s.deliveryDate || s.shippingDetails?.shippingDate),
                statusLabel: s.fulfillmentStatus || 'pending',
                statusColor: getStatusColor(s.fulfillmentStatus),
                summary: (s.items || []).slice(0, 2).map(it => `${it.quantity}x ${it.name}`)
            }));

        const tshirtItems: CalendarOrderItem[] = (tshirtState.orders || [])
            .filter(o => !o.deleted && o.status !== 'cancelado' && o.status !== 'borrador' && o.status !== 'entregado')
            .map(o => ({
                id: `cgs-${o.id}`,
                source: 'tshirt',
                folio: folioLabel(o.folio),
                customerName: o.shipTo?.name || 'Cliente Camisas 3D',
                dateKey: toHondurasDateKey(o.createdAt),
                statusLabel: o.status === 'en_produccion' ? 'En Taller' : 'Enviado',
                statusColor: o.status === 'en_produccion' ? 'bg-blue-500' : 'bg-emerald-500',
                summary: (o.items || []).slice(0, 2).map(it => `${it.qty}x ${it.colorName} (${it.size})`)
            }));

        return [...tshirtItems, ...posItems];
    }, [sales, tshirtState.orders]);

    // Calendar logic
    const daysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate();
    const firstDayOfMonth = (year: number, month: number) => new Date(year, month, 1).getDay();

    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();

    const monthNames = [
        "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
        "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
    ];

    const prevMonth = () => setCurrentDate(new Date(year, month - 1, 1));
    const nextMonth = () => setCurrentDate(new Date(year, month + 1, 1));
    const goToToday = () => {
        const [y, m] = todayIsoHonduras().split('-').map(Number);
        setCurrentDate(new Date(y, (m || 1) - 1, 1));
    };

    // Selected Day Modal
    const [selectedDay, setSelectedDay] = useState<number | null>(null);
    const [isModalOpen, setIsModalOpen] = useState(false);

    const getOrdersForDay = (day: number) => {
        const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        return activeOrders.filter(o => o.dateKey === dateStr);
    };

    const renderCalendar = () => {
        const totalDays = daysInMonth(year, month);
        const startDay = firstDayOfMonth(year, month);
        const prevMonthDays = daysInMonth(year, month - 1);
        const cells = [];

        // Previous month empty days
        for (let i = startDay - 1; i >= 0; i--) {
            cells.push(
                <div key={`prev-${i}`} className="h-20 sm:h-28 bg-gray-50/50 border border-gray-100 p-1.5 sm:p-2 opacity-30 select-none">
                    <span className="text-[11px] sm:text-xs font-bold text-gray-400">{prevMonthDays - i}</span>
                </div>
            );
        }

        // Current month days
        for (let day = 1; day <= totalDays; day++) {
            const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const dayOrders = getOrdersForDay(day);
            const isToday = dateStr === todayKey;

            cells.push(
                <div
                    key={day}
                    className={`h-20 sm:h-28 border border-gray-100 p-1.5 sm:p-2 transition-all cursor-pointer hover:bg-gray-50 group flex flex-col ${isToday ? 'bg-primary/5 border-primary/20 ring-1 ring-inset ring-primary/20' : 'bg-white'}`}
                    onClick={() => {
                        if (dayOrders.length > 0) {
                            setSelectedDay(day);
                            setIsModalOpen(true);
                        }
                    }}
                >
                    <div className="flex justify-between items-start mb-1">
                        <span className={`text-xs sm:text-sm font-black w-6 h-6 flex items-center justify-center rounded-lg ${isToday ? 'bg-primary text-white shadow-md shadow-primary/30' : 'text-gray-400 group-hover:text-primary'}`}>
                            {day}
                        </span>
                        {dayOrders.length > 0 && (
                            <span className="text-[9px] sm:text-[10px] font-black bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded-md">
                                {dayOrders.length}
                            </span>
                        )}
                    </div>

                    <div className="flex-1 overflow-hidden space-y-1">
                        {dayOrders.slice(0, 2).map(order => (
                            <div key={order.id} className="flex items-center gap-1 px-1 py-0.5 rounded bg-gray-50 border border-gray-100 truncate">
                                <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${order.statusColor}`}></div>
                                <span className="text-[9px] font-bold text-gray-700 truncate">{order.customerName}</span>
                            </div>
                        ))}
                        {dayOrders.length > 2 && (
                            <div className="text-[9px] font-black text-primary px-0.5">+{dayOrders.length - 2} más</div>
                        )}
                    </div>
                </div>
            );
        }

        // Next month empty days to fill the week
        const remainingCells = (7 - (cells.length % 7)) % 7;
        for (let i = 1; i <= remainingCells; i++) {
            cells.push(
                <div key={`next-${i}`} className="h-20 sm:h-28 bg-gray-50/50 border border-gray-100 p-1.5 sm:p-2 opacity-30 select-none">
                    <span className="text-[11px] sm:text-xs font-bold text-gray-400">{i}</span>
                </div>
            );
        }

        return cells;
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-center gap-3 bg-white p-4 sm:p-5 rounded-2xl shadow-sm border border-gray-100">
                <div className="flex items-center gap-3">
                    <div className="w-11 h-11 bg-primary text-white rounded-2xl flex items-center justify-center shadow-lg shadow-primary/20">
                        <i className="fas fa-calendar-alt text-lg"></i>
                    </div>
                    <div>
                        <h1 className="text-xl sm:text-2xl font-black text-gray-900 tracking-tight">{monthNames[month]} {year}</h1>
                        <p className="text-[11px] text-gray-500 font-bold uppercase tracking-wider">
                            Agenda unificada · {activeOrders.length} pedido(s) activos
                        </p>
                    </div>
                </div>

                <div className="flex items-center gap-2 bg-gray-100 p-1 rounded-2xl">
                    <Button variant="secondary" size="sm" className="bg-white border-none shadow-sm hover:bg-gray-50 h-9 w-9 !p-0" onClick={prevMonth}>
                        <i className="fas fa-chevron-left"></i>
                    </Button>
                    <Button variant="secondary" size="sm" className="bg-white border-none shadow-sm font-black px-4 h-9" onClick={goToToday}>
                        Hoy
                    </Button>
                    <Button variant="secondary" size="sm" className="bg-white border-none shadow-sm hover:bg-gray-50 h-9 w-9 !p-0" onClick={nextMonth}>
                        <i className="fas fa-chevron-right"></i>
                    </Button>
                </div>
            </div>

            <Card className="p-0 overflow-hidden border-none shadow-lg shadow-gray-200/50">
                <div className="grid grid-cols-7 bg-gray-100 border-b border-gray-200">
                    {['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'].map(d => (
                        <div key={d} className="py-2.5 px-1 text-center text-[10px] font-black text-gray-500 uppercase tracking-wider">{d}</div>
                    ))}
                </div>
                <div className="grid grid-cols-7">
                    {renderCalendar()}
                </div>
            </Card>

            <div className="flex flex-wrap gap-3 p-3.5 bg-white rounded-2xl border border-gray-100 shadow-sm">
                <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest mr-1">Estados:</span>
                {[
                    { color: 'bg-yellow-400', label: 'Pendiente' },
                    { color: 'bg-pink-400', label: 'Diseño' },
                    { color: 'bg-purple-500', label: 'Impresión' },
                    { color: 'bg-blue-500', label: 'En Taller / 3D' },
                    { color: 'bg-emerald-500', label: 'Listo / Enviado' }
                ].map(item => (
                    <div key={item.label} className="flex items-center gap-1.5">
                        <div className={`w-2.5 h-2.5 rounded-full ${item.color}`}></div>
                        <span className="text-xs font-bold text-gray-600">{item.label}</span>
                    </div>
                ))}
            </div>

            {/* Modal para ver pedidos del día */}
            <Modal
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title={`Pedidos para el ${selectedDay} de ${monthNames[month]}`}
                size="lg"
            >
                <div className="space-y-3">
                    {selectedDay && getOrdersForDay(selectedDay).map(order => (
                        <button
                            key={order.id}
                            type="button"
                            className="w-full text-left bg-gray-50 p-3.5 rounded-2xl border border-gray-100 flex justify-between items-center gap-3 group hover:border-primary/40 transition-all"
                            onClick={() => {
                                setIsModalOpen(false);
                                onNavigate?.('orders', { tab: order.source, folio: order.folio });
                            }}
                        >
                            <div className="flex items-center gap-3 min-w-0">
                                <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-white shadow shrink-0 ${order.statusColor}`}>
                                    <i className={`fas ${order.source === 'tshirt' ? 'fa-tshirt' : 'fa-box-open'}`}></i>
                                </div>
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-black text-gray-900 text-sm">{order.folio}</span>
                                        <Badge variant="info" className="text-[10px] uppercase">{order.statusLabel}</Badge>
                                        <span className="text-[10px] font-bold text-slate-400">
                                            {order.source === 'tshirt' ? 'Camisas 3D' : 'Gift POS'}
                                        </span>
                                    </div>
                                    <p className="text-xs font-bold text-gray-600 truncate">{order.customerName}</p>
                                    {order.summary.length > 0 && (
                                        <div className="mt-1 flex gap-1 flex-wrap">
                                            {order.summary.map((label, idx) => (
                                                <span key={idx} className="text-[10px] bg-white border px-1.5 py-0.5 rounded text-gray-500 font-semibold">{label}</span>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                            <i className="fas fa-chevron-right text-primary text-xs shrink-0"></i>
                        </button>
                    ))}
                    <div className="pt-3 border-t flex justify-end">
                        <Button onClick={() => setIsModalOpen(false)} variant="secondary">Cerrar</Button>
                    </div>
                </div>
            </Modal>
        </div>
    );
};
