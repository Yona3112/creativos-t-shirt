# Creativos Gift POS & T-Shirt — Sistema Unificado v2.2 (23 Dic 2026)

- **URL en vivo:** https://creativos-t-shirt.web.app
- **Versión Firebase Hosting en vivo:** `sites/creativos-t-shirt/versions/012b9b09a289451a`
- **Respaldo de reversión 1-clic:** `sites/creativos-t-shirt/versions/d0e57f24d170b665` (original) y `d2e76a9691295c4f` (v2.1)
- **Reglas Firestore:** Intactas (25 Nov 2026, `isPosStaff()` + 22 colecciones `pos_*` + `cgs_*`).

## Qué incluye esta versión v2.2
1. **Caja Única Real (POS + Camisas 3D):**
   - `markOrderPaid` ahora guarda fecha (`balancePaidAt`), monto (`balancePaidAmount`) y método (`balancePaymentMethod`) al liquidar saldos pendientes.
   - Si un pedido se creó ayer (por ejemplo con 50% de anticipo o *Pago Pendiente en Tienda*) y el cliente liquida hoy, el dinero entra exactamente al **Corte de Caja de HOY** y en el método correcto (Efectivo / Transferencia / Tarjeta).
   - **Corte de Caja** muestra el desglose explícito lado a lado (**Gift POS** vs **Camisas 3D**) y excluye facturas SAR espejo para evitar doble conteo.
2. **Facturación SAR Honduras desde Camisas 3D (sin doble conteo):**
   - Botón **🧾 Factura SAR** directo en cada pedido de Camisas 3D (se convierte en **🧾 Reimprimir SAR** + insignia verde `🧾 SAR <folio>` una vez emitida).
   - Permite editar Razón Social, ingresar RTN del cliente, elegir método de pago y ver el desglose **Subtotal Gravado + ISV 15% incluido**.
   - Asigna el correlativo SAR atómicamente vía `pos_counters/sar_invoice` (compatible con administradores y vendedores), valida CAI, rango y fecha límite, registra en **Libro Contable SAR (`SARBooks`)** y **Historial de Ventas**, NO toca el stock de `pos_products`, y **NO duplica ingresos** en Corte de Caja, Dashboard ni Reportes Consolidados.
3. **Motor Universal de Impresión + Impresora Térmica 4×6" (ZPL II / TSPL / WebUSB / RawBT) + MCP 2.1.**
