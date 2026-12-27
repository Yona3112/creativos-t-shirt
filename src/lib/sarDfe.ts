/**
 * Módulo de Preparación para Facturación Electrónica SAR Honduras
 * Basado en el Acuerdo No. 739-2026 de la Secretaría de Finanzas
 * (Firmado: 11 nov 2026 · Publicado en La Gaceta No. 37,314: 7 dic 2026 · Vigencia: 6 ene 2027)
 *
 * Reforma al Reglamento del Régimen de Facturación (Acuerdo No. 481-2017):
 * - Art. 11: Moneda expresa "Lempira" o "L"
 * - Art. 35-A: Firma Electrónica Avanzada + CAEE único por documento
 * - Art. 35-B: Representación Gráfica con CAEE, URL de consulta SAR y leyenda obligatoria literal
 * - Art. 39 & 54: Transmisión JSON vía API al SAR en un plazo máximo de 24 horas
 * - Art. 41: Anulación mediante documento electrónico firmado enviado al SAR en <= 24 horas
 * - Art. 54-A: Requisitos obligatorios del contribuyente y del sistema POS
 * - Art. 57, 58 y 61: Convivencia con CAI vigente hasta calendario y protocolos técnicos oficiales del SAR
 */

import type { CompanySettings, Customer, Sale } from '../types';

export const ACUERDO_739_2026_INFO = {
  acuerdo: 'Acuerdo No. 739-2026',
  reformaA: 'Acuerdo No. 481-2017 (Reglamento del Régimen de Facturación)',
  fechaFirma: '2026-11-11',
  publicacionGaceta: 'La Gaceta No. 37,314 (7 de diciembre de 2026)',
  entradaVigencia: '2027-01-06',
  plazoMaximoTransmisionHoras: 24,
  plazoMaximoAnulacionHoras: 24,
  monedaOficial: 'Lempira (L)'
} as const;

/** Texto literal exigido por el Artículo 35-B del Reglamento reformado por Acuerdo 739-2026 */
export const ART_35B_GRAPHIC_LEGEND =
  'Este documento es una representación gráfica del Documento Fiscal Electrónico, emitida únicamente para facilitar la lectura de su contenido pero que no lo sustituye. Para consultar el Documento Fiscal Electrónico se podrá realizar a través del portal de la Administración Tributaria mediante el Localizador Uniforme de Recursos (URL) consignado en esta representación gráfica.';

export type SarBillingMode = 'CAI_VIGENTE' | 'DFE_PRUEBAS' | 'DFE_PRODUCCION';

export type SarDfeStatus =
  | 'NOT_APPLICABLE'
  | 'PENDING_TRANSMISSION'
  | 'TRANSMITTED'
  | 'VALIDATED_SAR'
  | 'CANCELLED_SAR'
  | 'CONTINGENCY_OVERDUE'
  | 'ERROR';

export interface SarDfeConfig {
  mode: SarBillingMode;
  /** Contribuyente ya tramitó su Firma Electrónica Avanzada ante el SAR (Art. 35-A) */
  hasElectronicSignature: boolean;
  /** Serie o referencia del certificado de Firma Electrónica (sin guardar llave privada en navegador) */
  signatureCertSerial: string;
  /** Declaración de aceptación de pagos electrónicos: tarjeta/transferencia/link (Art. 54-A) */
  acceptsElectronicPayments: boolean;
  /** URL base del servicio web del SAR (se completa cuando el SAR publique protocolos Art. 58) */
  sarApiBaseUrl: string;
  /** URL base del portal público del SAR para consulta por CAEE (Art. 35-B) */
  sarConsultBaseUrl: string;
  updatedAt?: number;
}

export const DEFAULT_SAR_DFE_CONFIG: SarDfeConfig = {
  mode: 'CAI_VIGENTE',
  hasElectronicSignature: false,
  signatureCertSerial: '',
  acceptsElectronicPayments: true,
  sarApiBaseUrl: '',
  sarConsultBaseUrl: 'https://oficinavirtual.sar.gob.hn/consulta-dfe'
};

const LS_SAR_DFE_KEY = 'cgs_sar_dfe_config_v1';

export function getSarDfeConfig(cloudFallback?: Partial<SarDfeConfig> | null): SarDfeConfig {
  let local: Partial<SarDfeConfig> | null = null;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(LS_SAR_DFE_KEY);
      if (raw) {
        local = JSON.parse(raw) as Partial<SarDfeConfig>;
      }
    }
  } catch {
    /* ignore */
  }

  const cloudTs = Number(cloudFallback?.updatedAt || 0);
  const localTs = Number(local?.updatedAt || 0);

  if (cloudFallback && (!local || cloudTs >= localTs)) {
    const merged: SarDfeConfig = {
      ...DEFAULT_SAR_DFE_CONFIG,
      ...(local || {}),
      ...cloudFallback
    };
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LS_SAR_DFE_KEY, JSON.stringify(merged));
      }
    } catch {
      /* ignore */
    }
    return merged;
  }

  if (local) {
    return {
      ...DEFAULT_SAR_DFE_CONFIG,
      ...(cloudFallback || {}),
      ...local
    };
  }

  return { ...DEFAULT_SAR_DFE_CONFIG, ...(cloudFallback || {}) };
}

export function saveSarDfeConfig(patch: Partial<SarDfeConfig>): SarDfeConfig {
  const next: SarDfeConfig = {
    ...getSarDfeConfig(),
    ...patch,
    updatedAt: Date.now()
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LS_SAR_DFE_KEY, JSON.stringify(next));
    }
  } catch {
    /* ignore */
  }
  return next;
}

/** Detecta si un código CAEE corresponde a simulación/pruebas locales (no certificado por el SAR) */
export function isSimulatedCaee(caee?: string | null): boolean {
  return Boolean(caee && String(caee).trim().toUpperCase().startsWith('CAEE-SIM'));
}

export interface CaeeWarningBanner {
  level: 'warning' | 'danger';
  title: string;
  detail: string;
}

/**
 * Devuelve una advertencia clara cuando se emite o visualiza un CAEE-SIM
 * o cuando Producción DFE no cuenta con firma avanzada / endpoint oficial SAR.
 */
export function getCaeeWarningBanner(
  caee?: string | null,
  dfeConfig?: SarDfeConfig | null
): CaeeWarningBanner | null {
  const mode = dfeConfig?.mode || 'CAI_VIGENTE';
  if (isSimulatedCaee(caee)) {
    if (mode === 'DFE_PRODUCCION') {
      return {
        level: 'danger',
        title: 'ATENCIÓN: CAEE SIMULADO EN MODO PRODUCCIÓN',
        detail:
          'Este documento lleva un código CAEE-SIM de simulación (no transmitido ni certificado por el SAR). No sustituye un DFE oficial.'
      };
    }
    return {
      level: 'warning',
      title: 'MODO SIMULACIÓN DFE (CAEE-SIM)',
      detail:
        'Pre-protocolo Art. 58 · Código CAEE de prueba sin validez tributaria electrónica hasta certificación oficial del SAR.'
    };
  }
  if (mode === 'DFE_PRODUCCION' && (!dfeConfig?.hasElectronicSignature || !dfeConfig?.sarApiBaseUrl?.trim())) {
    return {
      level: 'danger',
      title: 'DFE PRODUCCIÓN SIN CERTIFICACIÓN COMPLETA',
      detail:
        'Falta registrar Firma Electrónica Avanzada (Art. 35-A) o URL oficial API del SAR (Art. 58). Mientras tanto se emitirán CAEE-SIM de prueba.'
    };
  }
  return null;
}

/** Valida formato estándar RTN Honduras (14 dígitos numéricos, ignorando guiones/espacios) */
export function isValidHondurasRtn(rtn?: string | null): boolean {
  const digits = String(rtn || '').replace(/\D/g, '');
  return digits.length === 14 && !/^0+$/.test(digits);
}

/**
 * Genera un CAEE determinístico de simulación/pruebas mientras el SAR publica
 * el algoritmo definitivo en los protocolos técnicos del Art. 58.
 */
export function generatePreviewCaee(rtn: string, folio: string, issuedIso: string): string {
  const seed = `${rtn.replace(/\D/g, '')}|${folio}|${issuedIso}|ACUERDO-739-2026`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  const hex =
    h1.toString(16).toUpperCase().padStart(8, '0') +
    h2.toString(16).toUpperCase().padStart(8, '0');
  return `CAEE-SIM-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

export function buildSarConsultUrl(caee: string, baseUrl?: string): string {
  const cleanBase = (baseUrl || DEFAULT_SAR_DFE_CONFIG.sarConsultBaseUrl).replace(/\/+$/, '');
  return `${cleanBase}?caee=${encodeURIComponent(caee)}`;
}

export function computeTransmissionDeadlineIso(issuedIso: string): string {
  const baseMs = Date.parse(issuedIso);
  const validMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  return new Date(validMs + ACUERDO_739_2026_INFO.plazoMaximoTransmisionHoras * 3600 * 1000).toISOString();
}

export interface SarDfeDocumentLine {
  linea: number;
  codigo: string;
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  descuento: number;
  esGravado15: boolean;
  subtotalLinea: number;
  isv15Linea: number;
  totalLinea: number;
}

export interface SarDfeDocumentJson {
  normativa: 'ACUERDO-739-2026';
  schemaEstado: 'PRE_PROTOCOLO_ART_58';
  modoEmision: SarBillingMode;
  documento: {
    tipo: 'FACTURA_ELECTRONICA';
    numero: string;
    cai: string;
    caee: string;
    moneda: 'HNL';
    simboloMoneda: 'L';
    etiquetaMoneda: 'Lempira';
    fechaEmisionISO: string;
    limiteTransmisionISO: string;
    urlConsultaSar: string;
    leyendaArt35B: string;
  };
  emisor: {
    rtn: string;
    nombre: string;
    direccion: string;
    telefono: string;
    correo: string;
    aceptaPagosElectronicos: boolean;
  };
  receptor: {
    nombre: string;
    rtn: string;
    correo?: string;
    telefono?: string;
  };
  pago: {
    metodo: string;
    esElectronico: boolean;
  };
  detalle: SarDfeDocumentLine[];
  totales: {
    subtotalExento: number;
    subtotalGravado15: number;
    descuentoTotal: number;
    isv15: number;
    total: number;
    moneda: 'Lempira (L)';
  };
  firmaElectronica: {
    estado: 'PENDIENTE_FIRMA_AVANZADA' | 'LISTO_PARA_FIRMA_SAR';
    certificadoReferencia: string | null;
    algoritmoEsperado: 'FIRMA_ELECTRONICA_AVANZADA_SAR';
  };
}

export interface SarDfeCancellationEventJson {
  normativa: 'ACUERDO-739-2026';
  articulo: 'ART_41_ANULACION_ELECTRONICA';
  eventoId: string;
  documentoOriginal: {
    numero: string;
    caee: string;
    fechaEmisionISO: string;
  };
  emisorRtn: string;
  fechaAnulacionISO: string;
  dentroPlazo24Horas: boolean;
  motivo: string;
  usuarioId: string;
  firmaElectronica: {
    estado: 'PENDIENTE_FIRMA_AVANZADA' | 'LISTO_PARA_FIRMA_SAR';
    certificadoReferencia: string | null;
  };
}

function r2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Construye el payload JSON estructurado de un Documento Fiscal Electrónico (DFE)
 * conforme al Acuerdo 739-2026 (Arts. 11, 35-A, 35-B, 54 y 54-A).
 */
export function buildSarDfeDocumentJson(
  sale: Sale,
  settings: CompanySettings,
  dfeConfig: SarDfeConfig = getSarDfeConfig(),
  customer?: Customer | null
): SarDfeDocumentJson {
  const issuedIso = sale.date && !Number.isNaN(Date.parse(sale.date))
    ? new Date(sale.date).toISOString()
    : new Date().toISOString();
  const folio = sale.folio || sale.invoiceNumber || sale.id;
  const caee = sale.caee || generatePreviewCaee(settings.rtn || '', folio, issuedIso);
  const consultUrl = sale.dfeConsultUrl || buildSarConsultUrl(caee, dfeConfig.sarConsultBaseUrl);

  let subtotalExento = 0;
  let subtotalGravado15 = 0;
  let isv15Total = 0;

  const detalle: SarDfeDocumentLine[] = (sale.items || []).map((item, idx) => {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const unitPrice = r2(item.price || 0);
    const discount = r2(item.discount || 0);
    const gross = r2(Math.max(0, unitPrice * qty - discount));
    const taxable = item.isTaxable !== false;
    const base = taxable ? r2(gross / 1.15) : gross;
    const isv = taxable ? r2(gross - base) : 0;

    if (taxable) {
      subtotalGravado15 = r2(subtotalGravado15 + base);
      isv15Total = r2(isv15Total + isv);
    } else {
      subtotalExento = r2(subtotalExento + base);
    }

    return {
      linea: idx + 1,
      codigo: item.code || item.id || `ITEM-${idx + 1}`,
      descripcion: item.name || 'Producto',
      cantidad: qty,
      precioUnitario: unitPrice,
      descuento: discount,
      esGravado15: taxable,
      subtotalLinea: base,
      isv15Linea: isv,
      totalLinea: gross
    };
  });

  // Fallback si la venta provino de un resumen sin items detallados
  if (detalle.length === 0) {
    const totalVal = r2(sale.total || 0);
    const taxVal = r2(sale.taxAmount || 0);
    subtotalGravado15 = r2(totalVal - taxVal);
    isv15Total = taxVal;
  }

  const isElectronicPayment = /tarjeta|transferencia|mixto|link/i.test(sale.paymentMethod || '');

  return {
    normativa: 'ACUERDO-739-2026',
    schemaEstado: 'PRE_PROTOCOLO_ART_58',
    modoEmision: dfeConfig.mode,
    documento: {
      tipo: 'FACTURA_ELECTRONICA',
      numero: folio,
      cai: sale.cai || settings.cai || '',
      caee,
      moneda: 'HNL',
      simboloMoneda: 'L',
      etiquetaMoneda: 'Lempira',
      fechaEmisionISO: issuedIso,
      limiteTransmisionISO: computeTransmissionDeadlineIso(issuedIso),
      urlConsultaSar: consultUrl,
      leyendaArt35B: ART_35B_GRAPHIC_LEGEND
    },
    emisor: {
      rtn: (settings.rtn || '').trim(),
      nombre: (settings.name || '').trim(),
      direccion: (settings.address || '').trim(),
      telefono: (settings.whatsappNumber || settings.phone || '').trim(),
      correo: (settings.email || '').trim(),
      aceptaPagosElectronicos: Boolean(dfeConfig.acceptsElectronicPayments)
    },
    receptor: {
      nombre: (customer?.name || sale.customerName || 'Consumidor Final').trim(),
      rtn: (customer?.rtn || 'CONSUMIDOR FINAL').trim(),
      ...(customer?.email ? { correo: customer.email.trim() } : {}),
      ...(customer?.phone ? { telefono: customer.phone.trim() } : {})
    },
    pago: {
      metodo: sale.paymentMethod || 'Efectivo',
      esElectronico: isElectronicPayment
    },
    detalle,
    totales: {
      subtotalExento,
      subtotalGravado15,
      descuentoTotal: r2(sale.discount || 0),
      isv15: isv15Total,
      total: r2(sale.total || subtotalExento + subtotalGravado15 + isv15Total),
      moneda: 'Lempira (L)'
    },
    firmaElectronica: {
      estado: dfeConfig.hasElectronicSignature ? 'LISTO_PARA_FIRMA_SAR' : 'PENDIENTE_FIRMA_AVANZADA',
      certificadoReferencia: dfeConfig.signatureCertSerial.trim() || null,
      algoritmoEsperado: 'FIRMA_ELECTRONICA_AVANZADA_SAR'
    }
  };
}

/**
 * Construye el evento de anulación electrónica (Art. 41: plazo máximo <= 24h).
 */
export function buildSarDfeCancellationJson(
  sale: Sale,
  settings: CompanySettings,
  dfeConfig: SarDfeConfig,
  reason: string,
  userId: string,
  nowIso: string = new Date().toISOString()
): SarDfeCancellationEventJson {
  const issuedIso = sale.date && !Number.isNaN(Date.parse(sale.date))
    ? new Date(sale.date).toISOString()
    : nowIso;
  const folio = sale.folio || sale.invoiceNumber || sale.id;
  const caee = sale.caee || generatePreviewCaee(settings.rtn || '', folio, issuedIso);
  const diffHours = (Date.parse(nowIso) - Date.parse(issuedIso)) / (3600 * 1000);

  return {
    normativa: 'ACUERDO-739-2026',
    articulo: 'ART_41_ANULACION_ELECTRONICA',
    eventoId: `ANUL-${folio.replace(/[^A-Za-z0-9]/g, '')}-${Date.parse(nowIso)}`,
    documentoOriginal: {
      numero: folio,
      caee,
      fechaEmisionISO: issuedIso
    },
    emisorRtn: (settings.rtn || '').trim(),
    fechaAnulacionISO: nowIso,
    dentroPlazo24Horas: diffHours >= 0 && diffHours <= ACUERDO_739_2026_INFO.plazoMaximoAnulacionHoras,
    motivo: (reason || 'Anulación solicitada por el emisor').trim(),
    usuarioId: userId || 'admin',
    firmaElectronica: {
      estado: dfeConfig.hasElectronicSignature ? 'LISTO_PARA_FIRMA_SAR' : 'PENDIENTE_FIRMA_AVANZADA',
      certificadoReferencia: dfeConfig.signatureCertSerial.trim() || null
    }
  };
}

export interface Art54ACheckItem {
  id: string;
  category: 'negocio' | 'sistema' | 'sar';
  article: string;
  label: string;
  detail: string;
  status: 'ok' | 'pending_user' | 'pending_sar';
}

export interface Art54AReadinessReport {
  checks: Art54ACheckItem[];
  systemReadyCount: number;
  systemTotalCount: number;
  businessReadyCount: number;
  businessTotalCount: number;
  overallPercent: number;
}

/**
 * Diagnóstico completo de preparación frente al Artículo 54-A del Acuerdo 739-2026.
 */
export function evaluateArt54ACompliance(
  settings: CompanySettings | null,
  dfeConfig: SarDfeConfig
): Art54AReadinessReport {
  const hasRtn = isValidHondurasRtn(settings?.rtn);
  const hasContactData = Boolean(
    settings?.address?.trim() &&
      (settings?.whatsappNumber?.trim() || settings?.phone?.trim()) &&
      settings?.email?.trim()
  );
  const hasActiveCai = Boolean(
    settings?.cai &&
      settings.cai.trim().length >= 12 &&
      !/^[0-]+$/.test(settings.cai.trim()) &&
      settings?.billingDeadline
  );

  const checks: Art54ACheckItem[] = [
    {
      id: 'sys_inventory_link',
      category: 'sistema',
      article: 'Art. 54-A',
      label: 'Facturación integrada al inventario y caja',
      detail: 'Cada factura POS y Camisas 3D descuenta inventario y registra libro contable SAR.',
      status: 'ok'
    },
    {
      id: 'sys_audit_controls',
      category: 'sistema',
      article: 'Art. 54-A',
      label: 'Controles de seguridad, roles y auditoría',
      detail: 'Usuarios por rol (Admin/Vendedor), reglas Firebase RBAC y registro de anulaciones.',
      status: 'ok'
    },
    {
      id: 'sys_cloud_history',
      category: 'sistema',
      article: 'Art. 5, 41 y 54-A',
      label: 'Historial persistente en la nube (conservación 5 años)',
      detail: 'Respaldo continuo en Firebase Firestore + exportación JSON y CSV.',
      status: 'ok'
    },
    {
      id: 'sys_json_art35b',
      category: 'sistema',
      article: 'Arts. 11, 35-B y 41',
      label: 'Generador JSON DFE, anulación ≤24h y representación Art. 35-B',
      detail: 'Estructura JSON, moneda Lempira (L), CAEE, URL de consulta y leyenda Art. 35-B listos.',
      status: 'ok'
    },
    {
      id: 'biz_rtn',
      category: 'negocio',
      article: 'Art. 54-A',
      label: 'RTN de 14 dígitos configurado',
      detail: hasRtn
        ? `RTN válido registrado (${settings?.rtn}).`
        : 'Ingresa tu RTN real de 14 dígitos en Ajustes → Negocio y SAR.',
      status: hasRtn ? 'ok' : 'pending_user'
    },
    {
      id: 'biz_contact',
      category: 'negocio',
      article: 'Art. 54-A',
      label: 'Domicilio fiscal, teléfono y correo al día',
      detail: hasContactData
        ? 'Dirección, teléfono y correo completos (verifícalos también en la Oficina Virtual SAR).'
        : 'Completa dirección, teléfono y correo en Ajustes → Negocio y SAR.',
      status: hasContactData ? 'ok' : 'pending_user'
    },
    {
      id: 'biz_cai_transition',
      category: 'negocio',
      article: 'Art. 61 y 76',
      label: 'CAI vigente para el período de transición',
      detail: hasActiveCai
        ? `CAI activo (vence ${settings?.billingDeadline}). Sigue facturando normal hasta aviso del SAR.`
        : 'Configura tu CAI y fecha límite en Ajustes → Negocio y SAR.',
      status: hasActiveCai ? 'ok' : 'pending_user'
    },
    {
      id: 'biz_electronic_sig',
      category: 'negocio',
      article: 'Art. 35-A',
      label: 'Firma Electrónica Avanzada (certificada por SAR)',
      detail: dfeConfig.hasElectronicSignature
        ? `Marcada como tramitada${dfeConfig.signatureCertSerial ? ` (Ref: ${dfeConfig.signatureCertSerial})` : ''}.`
        : 'Pendiente: tramítala con tu contador ante el SAR cuando anuncien tu grupo.',
      status: dfeConfig.hasElectronicSignature ? 'ok' : 'pending_user'
    },
    {
      id: 'sar_protocols',
      category: 'sar',
      article: 'Arts. 57 y 58',
      label: 'Protocolos JSON, algoritmo CAEE y calendario oficial del SAR',
      detail: dfeConfig.sarApiBaseUrl
        ? `Endpoint configurado (${dfeConfig.sarApiBaseUrl}).`
        : 'En espera de publicación oficial del SAR (el sistema ya tiene el adaptador listo para conectar).',
      status: dfeConfig.sarApiBaseUrl ? 'ok' : 'pending_sar'
    }
  ];

  const systemChecks = checks.filter((c) => c.category === 'sistema');
  const bizChecks = checks.filter((c) => c.category === 'negocio');
  const systemReadyCount = systemChecks.filter((c) => c.status === 'ok').length;
  const businessReadyCount = bizChecks.filter((c) => c.status === 'ok').length;
  const totalReady = checks.filter((c) => c.status === 'ok').length;

  return {
    checks,
    systemReadyCount,
    systemTotalCount: systemChecks.length,
    businessReadyCount,
    businessTotalCount: bizChecks.length,
    overallPercent: Math.round((totalReady / checks.length) * 100)
  };
}

/**
 * Busca una Factura SAR activa en `pos_sales` vinculada a un pedido de Camisas 3D
 * (por ID determinístico, sarSaleId, originalQuoteId, shippingDetails.cgsOrderId o sarFolio).
 */
export function findLinkedActiveSarSale(
  order: { id: string; sarSaleId?: string; sarFolio?: string },
  sales: Sale[]
): Sale | null {
  if (!order?.id || !Array.isArray(sales)) return null;
  const detId = `sale-sar-cgs-${String(order.id).replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const quoteTag = `cgs-order:${order.id}`;

  return (
    sales.find((s) => {
      if (!s || s.status !== 'active' || s.documentType !== 'FACTURA') return false;
      if (s.id === detId) return true;
      if (order.sarSaleId && s.id === order.sarSaleId) return true;
      if (s.originalQuoteId === quoteTag) return true;
      if ((s.shippingDetails as any)?.cgsOrderId === order.id) return true;
      if (order.sarFolio && s.folio === order.sarFolio) return true;
      return false;
    }) || null
  );
}

/** Verifica si una factura SAR aún se encuentra dentro del plazo de 24 horas para anulación electrónica (Art. 41 Acuerdo 739-2026) */
export function isWithinSar24hCancellationWindow(issuedIso?: string | null, nowMs: number = Date.now()): boolean {
  if (!issuedIso) return false;
  const issuedMs = Date.parse(issuedIso);
  if (!Number.isFinite(issuedMs)) return false;
  const elapsedMs = nowMs - issuedMs;
  return elapsedMs >= 0 && elapsedMs <= ACUERDO_739_2026_INFO.plazoMaximoAnulacionHoras * 3600 * 1000;
}

