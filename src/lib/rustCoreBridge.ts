/**
 * Puente WebAssembly + HTTP hacia el motor empresarial en Rust (`creativos-core` / `creativos-server`).
 * Permite ejecutar la misma aritmética exacta en centavos (i64), validación SAR Honduras,
 * Caja Única y generador térmico ZPL/TSPL directamente en navegador/iPhone PWA (WASM)
 * y enviar etiquetas sin ventanas al puente nativo `creativos-server` (TCP :9100 / USB / CUPS).
 */

interface WasmExports {
  memory: WebAssembly.Memory;
  wasm_alloc: (len: number) => number;
  wasm_dealloc: (ptr: number, len: number) => void;
  wasm_last_ptr: () => number;
  wasm_last_len: () => number;
  wasm_compute_caja_unica: (ptr: number, len: number) => number;
  wasm_compute_fiscal: (ptr: number, len: number) => number;
  wasm_render_thermal_label: (ptr: number, len: number) => number;
}

export interface RustFiscalResult {
  breakdown: {
    documentKind: 'FACTURA_SAR' | 'RECIBO_SIN_SERIE';
    isFiscal: boolean;
    exemptAmount: number;
    exoneratedAmount: number;
    taxableBase15: number;
    isv15: number;
    discount: number;
    total: number;
    legalFooter: string;
  };
  sarStatus?: {
    isReady: boolean;
    isPlaceholderCai: boolean;
    isExpired: boolean;
    isRangeExhausted: boolean;
    remainingFolios: number;
    nextFolioPreview?: string | null;
    warnings: string[];
  } | null;
  formatted: {
    taxableBase15: string;
    isv15: string;
    exempt: string;
    total: string;
  };
}

let cachedExportsPromise: Promise<WasmExports | null> | null = null;

async function loadWasmExports(wasmUrl = '/creativos_core.wasm'): Promise<WasmExports | null> {
  if (typeof WebAssembly === 'undefined' || typeof fetch === 'undefined') return null;
  if (!cachedExportsPromise) {
    cachedExportsPromise = (async () => {
      try {
        const resp = await fetch(wasmUrl);
        if (!resp.ok) return null;
        const bytes = await resp.arrayBuffer();
        const { instance } = await WebAssembly.instantiate(bytes, {});
        return instance.exports as unknown as WasmExports;
      } catch (err) {
        console.warn('[rust-wasm] Fallback a TypeScript:', err);
        return null;
      }
    })();
  }
  return cachedExportsPromise;
}

async function callWasmJson<T>(
  fnName: 'wasm_compute_caja_unica' | 'wasm_compute_fiscal' | 'wasm_render_thermal_label',
  payload: unknown,
  wasmUrl?: string
): Promise<T | null> {
  const exp = await loadWasmExports(wasmUrl);
  if (!exp) return null;

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const inputBytes = encoder.encode(JSON.stringify(payload));
  const ptr = exp.wasm_alloc(inputBytes.length);

  try {
    new Uint8Array(exp.memory.buffer, ptr, inputBytes.length).set(inputBytes);
    const rc = exp[fnName](ptr, inputBytes.length);
    const outPtr = exp.wasm_last_ptr();
    const outLen = exp.wasm_last_len();
    const outBytes = new Uint8Array(exp.memory.buffer, outPtr, outLen);
    const text = decoder.decode(outBytes);
    const parsed = JSON.parse(text);
    if (rc !== 0) {
      throw new Error(parsed?.error || 'Error interno en creativos-core WASM');
    }
    return parsed as T;
  } finally {
    exp.wasm_dealloc(ptr, inputBytes.length);
  }
}

export async function isRustWasmReady(wasmUrl?: string): Promise<boolean> {
  return Boolean(await loadWasmExports(wasmUrl));
}

export async function computeFiscalWithRust(payload: unknown, wasmUrl?: string): Promise<RustFiscalResult | null> {
  return callWasmJson<RustFiscalResult>('wasm_compute_fiscal', payload, wasmUrl);
}

export async function computeCajaUnicaWithRust<T = any>(payload: unknown, wasmUrl?: string): Promise<T | null> {
  return callWasmJson<T>('wasm_compute_caja_unica', payload, wasmUrl);
}

export async function renderThermalLabelWithRust(
  payload: unknown,
  wasmUrl?: string
): Promise<{ language: string; paper: string; copies: number; bytes: number; payload: string } | null> {
  return callWasmJson('wasm_render_thermal_label', payload, wasmUrl);
}

/**
 * Envía una etiqueta térmica directamente al puente nativo en Rust (`creativos-server` /api/v1/labels/print).
 */
export async function sendLabelToRustPrintBridge(opts: {
  bridgeUrl: string;
  bearerToken?: string;
  language: 'zpl' | 'tspl';
  paper: '4x6' | '4x4' | '80mm';
  copies?: number;
  target:
    | { transport: 'dry_run' }
    | { transport: 'tcp'; host: string; port: number }
    | { transport: 'cups_queue'; queue_name: string }
    | { transport: 'device_path'; path: string };
  label: {
    storeName: string;
    storePhone?: string;
    folioLabel: string;
    dateStr: string;
    carrier: string;
    trackingNumber?: string;
    recipientName: string;
    recipientPhone?: string;
    recipientAddress?: string;
    totalUnits?: number;
    totalCents: number;
    balanceCents: number;
    notes?: string;
  };
}): Promise<{ dispatched: boolean; transport: string; bytesSent: number; message: string }> {
  const endpoint = opts.bridgeUrl.replace(/\/$/, '').endsWith('/api/v1/labels/print')
    ? opts.bridgeUrl
    : `${opts.bridgeUrl.replace(/\/$/, '')}/api/v1/labels/print`;

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.bearerToken?.trim()) {
    headers.Authorization = `Bearer ${opts.bearerToken.trim()}`;
  }

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      language: opts.language,
      paper: opts.paper,
      copies: opts.copies || 1,
      target: opts.target,
      label: opts.label
    })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || `Rust Print Bridge respondió HTTP ${resp.status}`);
  }
  return data.dispatch;
}
