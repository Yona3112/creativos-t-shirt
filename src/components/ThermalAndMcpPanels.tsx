import React, { useState } from 'react';
import {
  getLabelPrinterConfig,
  saveLabelPrinterConfig,
  detectHardwarePrintSupport,
  pairHardwarePrinter,
  dispatchUnifiedLabels,
  type LabelPrinterConfig,
  type PrinterConnectionMode,
  type LabelPaperSize,
  type PrinterLanguage,
  type UnifiedShippingLabelData
} from '../services/labelPrinter';

interface McpClientSettings {
  token: string;
  serverUrl: string;
  createdAt: number;
}

const LS_MCP_CFG = 'cgs_mcp_config_v1';

function generateBrowserMcpToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return `cgs_mcp_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function getMcpClientSettings(): McpClientSettings {
  try {
    const raw = localStorage.getItem(LS_MCP_CFG);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<McpClientSettings>;
      if (parsed && typeof parsed.token === 'string' && parsed.token.trim().length >= 12) {
        return {
          token: parsed.token.trim(),
          serverUrl: (parsed.serverUrl || 'http://127.0.0.1:8788').trim().replace(/\/+$/, ''),
          createdAt: Number(parsed.createdAt) || Date.now()
        };
      }
    }
  } catch {
    /* ignore */
  }
  const fresh: McpClientSettings = { token: generateBrowserMcpToken(), serverUrl: 'http://127.0.0.1:8788', createdAt: Date.now() };
  try { localStorage.setItem(LS_MCP_CFG, JSON.stringify(fresh)); } catch { /* ignore */ }
  return fresh;
}

async function copyClipboardSafe(text: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch { /* fallback */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
}

export function ThermalAndMcpPanels({
  toast,
  storeSettings
}: {
  toast: (msg: string, kind?: any) => void;
  storeSettings: any;
}) {
  const [printerCfg, setPrinterCfg] = useState<LabelPrinterConfig>(() => getLabelPrinterConfig());
  const [pairing, setPairing] = useState(false);
  const [mcpCfg, setMcpCfg] = useState<McpClientSettings>(() => getMcpClientSettings());
  const [showToken, setShowToken] = useState(false);
  const hwSupport = detectHardwarePrintSupport();

  const updatePrinter = (patch: Partial<LabelPrinterConfig>) => {
    setPrinterCfg((prev) => {
      const next = { ...prev, ...patch };
      saveLabelPrinterConfig(next);
      return next;
    });
  };

  const updateMcp = (patch: Partial<McpClientSettings>) => {
    setMcpCfg((prev) => {
      const next = { ...prev, ...patch };
      try { localStorage.setItem(LS_MCP_CFG, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  const handleTestLabel = () => {
    const sample: UnifiedShippingLabelData = {
      folioLabel: '#00011099',
      rawFolio: '00011099',
      dateStr: new Date().toLocaleDateString('es-HN', { day: '2-digit', month: 'short', year: 'numeric' }),
      storeName: storeSettings?.storeName || 'Creativos Gift Shop',
      storePhone: storeSettings?.storePhone || '+504 9999-9999',
      storeAddressLine: [storeSettings?.storeAddress, storeSettings?.storeCity].filter(Boolean).join(', ') || 'Honduras',
      recipientName: 'Juan Pérez (Etiqueta de Prueba)',
      recipientPhone: '+504 9876-5432',
      recipientAddress: 'Col. Palmira, Tegucigalpa',
      carrier: 'Boxful / Cargo Expreso',
      trackingNumber: 'BX-HN-202699',
      totalUnits: 3,
      workType: 'DTF Completo + Regalos POS',
      itemsSummary: '2x Negra (L) · 1x Blanca (M)',
      notes: 'Etiqueta de calibración 4x6 pulgadas',
      totalFormatted: 'L 1,050.00',
      balanceAmount: 450,
      balanceFormatted: 'L 450.00'
    };
    void dispatchUnifiedLabels([sample], toast);
  };

  const handlePair = async () => {
    setPairing(true);
    try {
      const name = await pairHardwarePrinter(printerCfg.connection);
      setPrinterCfg(getLabelPrinterConfig());
      toast(`🖨️ Impresora vinculada: ${name}`, 'ok');
    } catch (err: any) {
      toast(err?.message || 'No se pudo vincular la impresora', 'error');
    } finally {
      setPairing(false);
    }
  };

  const mcpJsonSnippet = JSON.stringify(
    { mcpServers: { 'creativos-unified-pos': { url: `${mcpCfg.serverUrl.replace(/\/+$/, '')}/mcp`, headers: { Authorization: `Bearer ${mcpCfg.token}` } } } },
    null,
    2
  );
  const mcpCmdSnippet = `CREATIVOS_MCP_TOKEN="${mcpCfg.token}" node mcp/server.mjs --http --port 8788`;

  return (
    <>
      <section className="space-y-3 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold tracking-tight text-slate-900">🖨️ Impresora Térmica de Guías de Envío (4×6&quot; / ZPL / TSPL)</h2>
            <p className="text-xs text-slate-500">Zebra, Xprinter, Munbyn, Rollo, TSC, 4BARCODE y Bluetooth Android (RawBT) para Camisas 3D y POS</p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
            {printerCfg.deviceName || (printerCfg.connection === 'system' ? 'Driver 4×6" Activo' : printerCfg.connection.toUpperCase())}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Modo de Conexión</label>
            <select className="input text-xs" value={printerCfg.connection} onChange={(e) => updatePrinter({ connection: e.target.value as PrinterConnectionMode })}>
              <option value="system">Driver del Sistema / Navegador</option>
              <option value="webusb">USB Directo Silencioso (WebUSB)</option>
              <option value="webserial">Puerto Serie / COM (WebSerial)</option>
              <option value="rawbt">Bluetooth Android (RawBT)</option>
              <option value="bluetooth">Bluetooth Portátil BLE</option>
              <option value="network">Puente HTTP en Red Local</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Tamaño</label>
            <select className="input text-xs" value={printerCfg.paperSize} onChange={(e) => updatePrinter({ paperSize: e.target.value as LabelPaperSize })}>
              <option value="4x6">4×6&quot; (100 × 150 mm)</option>
              <option value="4x4">4×4&quot; (100 × 100 mm)</option>
              <option value="80mm">80 mm Rollo</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Lenguaje RAW</label>
            <select className="input text-xs" value={printerCfg.language} onChange={(e) => updatePrinter({ language: e.target.value as PrinterLanguage })}>
              <option value="tspl">TSPL (Xprinter / Munbyn / Rollo)</option>
              <option value="zpl">ZPL II (Zebra)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Copias</label>
            <input type="number" min={1} max={5} className="input text-xs" value={printerCfg.copies} onChange={(e) => updatePrinter({ copies: Math.max(1, Math.min(5, Math.trunc(Number(e.target.value) || 1))) })} />
          </div>
        </div>

        {printerCfg.connection === 'network' && (
          <div className="grid grid-cols-1 gap-3 rounded-2xl border border-indigo-200/80 bg-indigo-50/50 p-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-indigo-900">🦀 URL Puente Térmico Rust / Red Local</label>
              <input
                className="input font-mono text-xs"
                placeholder="http://127.0.0.1:8787/api/v1/labels/print"
                value={printerCfg.networkUrl || 'http://127.0.0.1:8787/api/v1/labels/print'}
                onChange={(e) => updatePrinter({ networkUrl: e.target.value })}
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={async () => {
                  const base = (printerCfg.networkUrl || 'http://127.0.0.1:8787').replace(/\/api\/v1\/labels\/print\/?$/, '').replace(/\/+$/, '');
                  try {
                    const r = await fetch(`${base}/health`);
                    const j = await r.json();
                    toast(`✅ Rust Bridge conectado (${j.service || 'ok'} · ${j.projectId || 'local'})`, 'ok');
                  } catch {
                    toast('No se detectó creativos-server en esa URL. Ejecútalo en tu PC primero.', 'error');
                  }
                }}
                className="w-full rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                ⚡ Probar Puente Rust
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-slate-50 p-3">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
            <input type="checkbox" checked={printerCfg.autoPrintOnBoxful} onChange={(e) => updatePrinter({ autoPrintOnBoxful: e.target.checked })} />
            Imprimir guía 4×6&quot; automáticamente al generar envío con Boxful
          </label>
          <div className="flex flex-wrap gap-2">
            {(printerCfg.connection === 'webusb' || printerCfg.connection === 'webserial' || printerCfg.connection === 'bluetooth') && (
              <button type="button" disabled={pairing} onClick={() => void handlePair()} className="rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-800">
                🔗 {pairing ? 'Vinculando…' : 'Vincular Impresora'}
              </button>
            )}
            <button type="button" onClick={handleTestLabel} className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white">
              🖨️ Imprimir Guía 4×6&quot; de Prueba
            </button>
          </div>
        </div>
        {!hwSupport.webusb && <p className="text-[11px] text-slate-500">Para WebUSB directo usa Chrome o Edge; el modo Driver del Sistema o Puente Rust funcionan en cualquier navegador.</p>}
      </section>

      <section className="space-y-3 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold tracking-tight text-slate-900">🤖 Conexión MCP 2.1 para Agentes IA (Rust / Node · Bearer)</h2>
            <p className="text-xs text-slate-500">Conecta agentes al inventario unificado (Camisas 3D + Otros Productos POS + Guías 4×6&quot;)</p>
          </div>
          <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200">MCP 2.1 · Rust &amp; Node</span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-600">Token Secreto MCP (Bearer)</label>
            <div className="flex gap-2">
              <input type={showToken ? 'text' : 'password'} readOnly className="input flex-1 font-mono text-xs" value={mcpCfg.token} />
              <button type="button" onClick={() => setShowToken((v) => !v)} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
                {showToken ? '🙈 Ocultar' : '👁️ Mostrar'}
              </button>
              <button type="button" onClick={async () => { await copyClipboardSafe(mcpCfg.token); toast('🔑 Token MCP copiado', 'ok'); }} className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white">
                📋 Copiar Token
              </button>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">URL Servidor MCP HTTP</label>
            <input className="input font-mono text-xs" value={mcpCfg.serverUrl} onChange={(e) => updateMcp({ serverUrl: e.target.value })} />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={async () => { await copyClipboardSafe(mcpJsonSnippet); toast('📋 JSON MCP copiado', 'ok'); }} className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800">
            📋 Copiar JSON para Agente
          </button>
          <button type="button" onClick={async () => { await copyClipboardSafe(`CREATIVOS_MCP_TOKEN="${mcpCfg.token}" ./creativos-server`); toast('🦀 Comando Rust copiado', 'ok'); }} className="rounded-xl border border-orange-200 bg-orange-50 px-3.5 py-2 text-xs font-semibold text-orange-900">
            🦀 Copiar Comando Rust (Recomendado)
          </button>
          <button type="button" onClick={async () => { await copyClipboardSafe(mcpCmdSnippet); toast('💻 Comando Node MCP copiado', 'ok'); }} className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800">
            💻 Copiar Comando Node
          </button>
          <button type="button" onClick={() => { updateMcp({ token: generateBrowserMcpToken(), createdAt: Date.now() }); setShowToken(true); toast('🔄 Nuevo Token MCP generado', 'ok'); }} className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-800">
            🔄 Regenerar Token
          </button>
        </div>
      </section>
    </>
  );
}
