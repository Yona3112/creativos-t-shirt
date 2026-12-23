# Creativos Gift POS & T-Shirt — Versión Unificada Actualizada (23 Dic 2026)

- **URL en vivo:** https://creativos-t-shirt.web.app
- **Versión Firebase Hosting en vivo:** `sites/creativos-t-shirt/versions/d2e76a9691295c4f`
- **Versión anterior de rollback 1-clic:** `sites/creativos-t-shirt/versions/d0e57f24d170b665`
- **Reglas Firestore:** Intactas (25 Nov 2026, autenticación `isPosStaff()` + 22 colecciones `pos_*` + `cgs_*`).

## Mejoras Incluidas en Vivo
1. **Motor Universal de Impresión (sin bloqueadores de popups):**
   - Arreglados TODOS los botones de impresión en POS (Tickets/Facturas SAR/Contratos/Planes de Pago), Corte de Caja, Cotizaciones Formales, Etiquetas de Código de Barras de Productos, Reportes de Inventario y Pedidos del Día / Taller.
   - Cola secuencial para impresión silenciosa de Tickets (Original Cliente + Copia Emisor) y vista previa en pantalla con botones Imprimir / Pestaña / Cerrar.
   - Descarga directa de PDFs en escritorio (PC/Mac) sin interrupción de `navigator.share`.
2. **Impresora Térmica de Guías de Envío 4×6" (ZPL II / TSPL / Code 128-B):**
   - Configuración completa en **Ajustes → Camisas, Precios y Tienda 3D**: Driver del Sistema (USB/Wi-Fi/AirPrint), WebUSB silencioso, WebSerial, Bluetooth BLE, RawBT Android y puente HTTP local.
   - Botón **🏷️ Guía 4×6"** en cada pedido de Camisas 3D, impresión en lote por filtro, auto-impresión al generar guía Boxful, y botón **Guía 4×6"** en Pedidos de Regalos / Otros Productos POS.
   - Descarga directa `.ZPL` (Zebra) y `.PRN` (Xprinter / Munbyn / Rollo / TSC) desde la vista previa.
3. **Servidor MCP 2.1 Unificado (`mcp/server.mjs`) + Panel en Ajustes:**
   - Autenticación Bearer Token (`--print-token` / `--rotate-token` o desde Ajustes).
   - Autenticación real contra Firestore (`GOOGLE_APPLICATION_CREDENTIALS` o `FIREBASE_STAFF_EMAIL` + `FIREBASE_STAFF_PASSWORD`).
   - 8 herramientas MCP cubriendo **Camisas 3D** (`cgs_sync/app_state`), **Otros Productos / Regalos POS** (`pos_products`, `pos_categories`, `pos_sales`) y generación térmica de guías 4×6" (`ZPL`/`TSPL`).
