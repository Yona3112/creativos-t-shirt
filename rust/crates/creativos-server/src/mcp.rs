use crate::firestore::FirestoreClient;
use crate::printer::{PrinterTarget, dispatch_raw_thermal};
use chrono::Utc;
use creativos_core::{
    caja_unica::{PeriodWindow, compute_caja_unica},
    inventory::compute_shirt_stock,
    labels::{PaperSize, ShippingLabel, ThermalLanguage, render_thermal_payload},
    money::Cents,
    sar::{DocumentKind, TaxLineInput, compute_fiscal_breakdown, inspect_sar_status},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Debug, Deserialize)]
pub struct JsonRpcRequest {
    #[allow(dead_code)]
    pub jsonrpc: Option<String>,
    pub id: Option<Value>,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Debug, Serialize)]
pub struct JsonRpcResponse {
    pub jsonrpc: &'static str,
    pub id: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<JsonRpcError>,
}

#[derive(Debug, Serialize)]
pub struct JsonRpcError {
    pub code: i64,
    pub message: String,
}

fn ok_response(id: Value, result: Value) -> JsonRpcResponse {
    JsonRpcResponse {
        jsonrpc: "2.0",
        id,
        result: Some(result),
        error: None,
    }
}

fn err_response(id: Value, code: i64, message: impl Into<String>) -> JsonRpcResponse {
    JsonRpcResponse {
        jsonrpc: "2.0",
        id,
        result: None,
        error: Some(JsonRpcError {
            code,
            message: message.into(),
        }),
    }
}

fn tool_text(value: &Value) -> Value {
    json!({
        "content": [{
            "type": "text",
            "text": serde_json::to_string_pretty(value).unwrap_or_else(|_| value.to_string())
        }],
        "structuredContent": value
    })
}

pub fn list_tools_schema() -> Value {
    json!({
        "tools": [
            {
                "name": "get_unified_summary",
                "description": "Resumen unificado en vivo desde Firebase Firestore: Caja Única (Gift POS + Camisas 3D sin doble conteo SAR), inventario consolidado y estado del CAI SAR Honduras.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "startMs": { "type": "integer", "description": "Timestamp inicio del periodo en ms (0 = histórico completo)." }
                    }
                }
            },
            {
                "name": "list_pos_categories",
                "description": "Lista las categorías activas de Gift POS desde Firestore.",
                "inputSchema": { "type": "object", "properties": {} }
            },
            {
                "name": "list_shirt_orders",
                "description": "Lista pedidos recientes de Camisas 3D desde Firestore (con saldo pendiente y estado).",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "limit": { "type": "integer", "default": 25 },
                        "status": { "type": "string", "description": "Filtro opcional (ej. produccion, enviado, entregado)." }
                    }
                }
            },
            {
                "name": "validate_sar_document",
                "description": "Calcula desglose exacto en centavos para Factura Fiscal SAR (ISV 15%) o Recibo Sin Serie Fiscal (ESTE NO ES UN DOCUMENTO FISCAL) y valida estado del CAI.",
                "inputSchema": {
                    "type": "object",
                    "required": ["documentKind", "lines"],
                    "properties": {
                        "documentKind": { "type": "string", "enum": ["FACTURA_SAR", "RECIBO_SIN_SERIE"] },
                        "discountLempiras": { "type": "number", "default": 0 },
                        "lines": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "required": ["description", "quantity", "unitPriceLempiras"],
                                "properties": {
                                    "description": { "type": "string" },
                                    "quantity": { "type": "integer" },
                                    "unitPriceLempiras": { "type": "number" },
                                    "isTaxable": { "type": "boolean", "default": true }
                                }
                            }
                        }
                    }
                }
            },
            {
                "name": "generate_shipping_label",
                "description": "Genera comandos nativos ZPL II o TSPL para impresora térmica 4x6\" / 4x4\" / 80mm.",
                "inputSchema": {
                    "type": "object",
                    "required": ["label"],
                    "properties": {
                        "language": { "type": "string", "enum": ["zpl", "tspl"], "default": "zpl" },
                        "paper": { "type": "string", "enum": ["4x6", "4x4", "80mm"], "default": "4x6" },
                        "copies": { "type": "integer", "default": 1 },
                        "label": { "type": "object" }
                    }
                }
            },
            {
                "name": "print_thermal_label",
                "description": "Genera y envía directamente una etiqueta térmica 4x6\" por TCP:9100, cola OS (CUPS) o dispositivo USB raw (soporta dry_run).",
                "inputSchema": {
                    "type": "object",
                    "required": ["label", "target"],
                    "properties": {
                        "language": { "type": "string", "enum": ["zpl", "tspl"], "default": "zpl" },
                        "paper": { "type": "string", "enum": ["4x6", "4x4", "80mm"], "default": "4x6" },
                        "copies": { "type": "integer", "default": 1 },
                        "label": { "type": "object" },
                        "target": { "type": "object" }
                    }
                }
            }
        ]
    })
}

pub async fn handle_mcp_request(
    firestore: &FirestoreClient,
    req: JsonRpcRequest,
) -> JsonRpcResponse {
    let id = req.id.unwrap_or(Value::Null);
    match req.method.as_str() {
        "initialize" => ok_response(
            id,
            json!({
                "protocolVersion": "2024-11-05",
                "capabilities": { "tools": {} },
                "serverInfo": {
                    "name": "creativos-rust-mcp",
                    "version": env!("CARGO_PKG_VERSION")
                }
            }),
        ),
        "notifications/initialized" => ok_response(id, json!({})),
        "ping" => ok_response(id, json!({ "status": "pong", "engine": "rust" })),
        "tools/list" => ok_response(id, list_tools_schema()),
        "tools/call" => {
            let name = req
                .params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let args = req
                .params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            match dispatch_tool(firestore, name, args).await {
                Ok(val) => ok_response(id, tool_text(&val)),
                Err(msg) => err_response(id, -32000, msg),
            }
        }
        other => err_response(id, -32601, format!("Método MCP no soportado: {other}")),
    }
}

async fn dispatch_tool(
    firestore: &FirestoreClient,
    name: &str,
    args: Value,
) -> Result<Value, String> {
    match name {
        "get_unified_summary" => {
            let start_ms = args.get("startMs").and_then(Value::as_i64).unwrap_or(0);
            let snap = firestore
                .load_live_snapshot()
                .await
                .map_err(|e| e.to_string())?;
            let caja = compute_caja_unica(
                &snap.pos_sales,
                &snap.shirt_orders,
                PeriodWindow {
                    start_ms,
                    end_ms: None,
                },
                Cents::ZERO,
                Cents::ZERO,
                Cents::ZERO,
            );
            let shirt_stock = compute_shirt_stock(
                Some(&snap.shirt_snapshot_balances),
                &snap.shirt_movements,
                10,
            );
            let today = Utc::now().date_naive();
            let sar_status = snap
                .sar_config
                .as_ref()
                .map(|c| inspect_sar_status(c, today));

            Ok(json!({
                "engine": "rust/creativos-core",
                "projectId": snap.project_id,
                "posProductsCount": snap.pos_products_count,
                "posCategoriesCount": snap.pos_categories.len(),
                "posSalesTotalCount": snap.pos_sales.len(),
                "shirtOrdersTotalCount": snap.shirt_orders.len(),
                "shirtStock": {
                    "totalPositiveUnits": shirt_stock.total_positive_units,
                    "negativeBackorderUnits": shirt_stock.negative_backorder_units,
                    "lowStockVariantsCount": shirt_stock.low_stock_variants.len()
                },
                "cajaUnica": caja,
                "sarStatus": sar_status
            }))
        }
        "list_pos_categories" => {
            let cats = firestore
                .list_collection("pos_categories", 200)
                .await
                .map_err(|e| e.to_string())?;
            Ok(json!({ "count": cats.len(), "categories": cats }))
        }
        "list_shirt_orders" => {
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(25) as usize;
            let status_filter = args.get("status").and_then(Value::as_str);
            let snap = firestore
                .load_live_snapshot()
                .await
                .map_err(|e| e.to_string())?;
            let mut orders: Vec<Value> = snap
                .shirt_raw_orders
                .into_iter()
                .filter(|o| !o.get("deleted").and_then(Value::as_bool).unwrap_or(false))
                .filter(|o| {
                    status_filter
                        .map(|f| o.get("status").and_then(Value::as_str) == Some(f))
                        .unwrap_or(true)
                })
                .collect();
            orders.sort_by(|a, b| {
                let ta = a.get("createdAt").and_then(Value::as_i64).unwrap_or(0);
                let tb = b.get("createdAt").and_then(Value::as_i64).unwrap_or(0);
                tb.cmp(&ta)
            });
            orders.truncate(limit.min(100));
            Ok(json!({ "count": orders.len(), "orders": orders }))
        }
        "validate_sar_document" => {
            let kind: DocumentKind = serde_json::from_value(
                args.get("documentKind")
                    .cloned()
                    .unwrap_or_else(|| json!("RECIBO_SIN_SERIE")),
            )
            .map_err(|e| format!("documentKind inválido: {e}"))?;
            let discount = Cents::from_lempiras(
                args.get("discountLempiras")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0),
            );
            let raw_lines = args
                .get("lines")
                .and_then(Value::as_array)
                .ok_or_else(|| "Se requiere el arreglo 'lines'".to_string())?;
            let mut lines = Vec::with_capacity(raw_lines.len());
            for item in raw_lines {
                lines.push(TaxLineInput {
                    description: item
                        .get("description")
                        .and_then(Value::as_str)
                        .unwrap_or("Artículo")
                        .to_string(),
                    quantity: item.get("quantity").and_then(Value::as_u64).unwrap_or(1) as u32,
                    unit_price_cents: Cents::from_lempiras(
                        item.get("unitPriceLempiras")
                            .and_then(Value::as_f64)
                            .unwrap_or(0.0),
                    ),
                    is_taxable: item
                        .get("isTaxable")
                        .and_then(Value::as_bool)
                        .unwrap_or(true),
                    is_exempt: item
                        .get("isExempt")
                        .and_then(Value::as_bool)
                        .unwrap_or(false),
                    is_exonerated: item
                        .get("isExonerated")
                        .and_then(Value::as_bool)
                        .unwrap_or(false),
                });
            }
            let breakdown = compute_fiscal_breakdown(kind, &lines, discount);
            Ok(json!({
                "breakdown": breakdown,
                "formatted": {
                    "taxableBase15": breakdown.taxable_base_15.format_hnl(),
                    "isv15": breakdown.isv_15.format_hnl(),
                    "exempt": breakdown.exempt_amount.format_hnl(),
                    "total": breakdown.total.format_hnl()
                }
            }))
        }
        "generate_shipping_label" => {
            let lang: ThermalLanguage = serde_json::from_value(
                args.get("language")
                    .cloned()
                    .unwrap_or_else(|| json!("zpl")),
            )
            .map_err(|e| format!("language inválido: {e}"))?;
            let paper: PaperSize = serde_json::from_value(
                args.get("paper").cloned().unwrap_or_else(|| json!("4x6")),
            )
            .map_err(|e| format!("paper inválido: {e}"))?;
            let copies = args.get("copies").and_then(Value::as_u64).unwrap_or(1) as u32;
            let label: ShippingLabel = serde_json::from_value(
                args.get("label")
                    .cloned()
                    .ok_or_else(|| "Falta objeto 'label'".to_string())?,
            )
            .map_err(|e| format!("label inválido: {e}"))?;
            let raw = render_thermal_payload(&label, lang, paper, copies);
            Ok(json!({
                "language": lang,
                "paper": paper,
                "copies": copies,
                "bytes": raw.len(),
                "payload": raw
            }))
        }
        "print_thermal_label" => {
            let lang: ThermalLanguage = serde_json::from_value(
                args.get("language")
                    .cloned()
                    .unwrap_or_else(|| json!("zpl")),
            )
            .map_err(|e| format!("language inválido: {e}"))?;
            let paper: PaperSize = serde_json::from_value(
                args.get("paper").cloned().unwrap_or_else(|| json!("4x6")),
            )
            .map_err(|e| format!("paper inválido: {e}"))?;
            let copies = args.get("copies").and_then(Value::as_u64).unwrap_or(1) as u32;
            let label: ShippingLabel = serde_json::from_value(
                args.get("label")
                    .cloned()
                    .ok_or_else(|| "Falta objeto 'label'".to_string())?,
            )
            .map_err(|e| format!("label inválido: {e}"))?;
            let target: PrinterTarget = serde_json::from_value(
                args.get("target")
                    .cloned()
                    .unwrap_or_else(|| json!({ "transport": "dry_run" })),
            )
            .map_err(|e| format!("target inválido: {e}"))?;

            let raw = render_thermal_payload(&label, lang, paper, copies);
            let dispatch = dispatch_raw_thermal(&target, &raw)
                .await
                .map_err(|e| e.to_string())?;
            Ok(json!({
                "dispatch": dispatch,
                "language": lang,
                "paper": paper,
                "payloadPreview": raw
            }))
        }
        other => Err(format!("Herramienta MCP desconocida: {other}")),
    }
}
