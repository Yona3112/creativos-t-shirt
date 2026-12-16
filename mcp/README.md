# Creativos T-Shirt POS · Servidor MCP 2.0 (Local `stdio` + Remoto HTTP con Token)

Este servidor implementa **Model Context Protocol (MCP)** sincronizado al 100% con el inventario por movimientos, pedidos, folios y etiquetas térmicas ZPL/TSPL de **Creativos Gift Shop**.

---

## 🔑 Tu Token de MCP

Para consultar o generar tu token secreto en cualquier momento:

```bash
npm run mcp:token
```

Para rotar/regenerar un nuevo token (invalidando el anterior):

```bash
npm run mcp:rotate-token
```

*(El token se guarda localmente en `mcp/.mcp-token`, ignorado por Git para mantener tu seguridad, o puedes fijarlo mediante la variable de entorno `MCP_TOKEN`).*

---

## 🌐 Opción A: Conectar Agentes Web / Nube (n8n, Make, ChatGPT, GenSpark, Bots WhatsApp)

Inicia el servidor MCP en modo **HTTP + SSE** protegido por tu Token:

```bash
npm run mcp:http
# O especificando puerto y tu propio token desde Ajustes del POS:
PORT=8787 MCP_TOKEN="cgs_mcp_tu_token_aqui" npm run mcp:http
```

* **URL Streamable HTTP (`POST`):** `http://localhost:8787/mcp` (o tu URL pública HTTPS vía Cloud Run / Cloudflare Tunnel / ngrok)
* **URL SSE (`GET` para n8n / Make):** `http://localhost:8787/sse`
* **Autenticación:** Header `Authorization: Bearer <TU_TOKEN_MCP>` (también acepta header `X-MCP-Token` o `?token=<TU_TOKEN_MCP>`)

---

## 💻 Opción B: Conectar Agentes de Escritorio (`stdio` — Claude Desktop, Cursor, Antigravity)

```json
{
  "mcpServers": {
    "creativos-pos": {
      "command": "node",
      "args": ["/ruta/completa/a/creativos-t-shirt/mcp/server.mjs"]
    }
  }
}
```

---

## 🛠️ Herramientas Disponibles para los Agentes

1. **`get_inventory`**: Existencias reales por marca, color, talla y SKU (incluye negativos bajo pedido, prendas ya estampadas y resumen de otros productos).
2. **`list_products`**: Inventario general de **Otros Productos** (gorras, tazas, termos, sudaderas, regalos) separados de las camisetas 3D.
3. **`adjust_product_stock`**: Ajusta existencias de un producto general por ID, SKU o nombre.
4. **`list_designs`**: Catálogo activo de diseños (`D-001`, campaña, ubicación).
5. **`adjust_stock`**: Registra lotes de ingreso (`ING-XXXX`) o ajustes/mermas sincronizados de camisetas lisas.
6. **`list_orders`**: Consulta pedidos con folio (`#00011001`), cliente, saldo por cobrar (COD), transportista y guía.
7. **`create_order`**: Registra ventas nuevas con folio consecutivo y descuento automático en inventario.
8. **`update_order_status`**: Cambia estados (`borrador`, `en_produccion`, `enviado`, `entregado`, `cancelado`) y asigna número de guía.
9. **`generate_shipping_label`**: Genera el código nativo **ZPL II** (Zebra/Munbyn) y **TSPL** (Xprinter/TSC) 4×6" de la guía de envío.
10. **`update_prices`**: Actualiza precios base de camisa lisa, personalizada DTF y envío.
