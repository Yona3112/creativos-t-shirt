#![forbid(unsafe_code)]

mod firestore;
mod mcp;
mod printer;

use axum::{
    Json, Router,
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use chrono::Utc;
use creativos_core::{
    caja_unica::{PeriodWindow, PosSaleRecord, ShirtOrderRecord, compute_caja_unica},
    inventory::compute_shirt_stock,
    labels::{PaperSize, ShippingLabel, ThermalLanguage, render_thermal_payload},
    money::Cents,
    sar::{DocumentKind, SarConfig, TaxLineInput, compute_fiscal_breakdown, inspect_sar_status},
};
use firestore::FirestoreClient;
use mcp::{JsonRpcRequest, handle_mcp_request};
use printer::{PrinterTarget, dispatch_raw_thermal};
use serde::Deserialize;
use serde_json::{Value, json};
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tower_http::cors::CorsLayer;
use tracing::{info, warn};

#[derive(Clone)]
struct AppState {
    firestore: FirestoreClient,
    bearer_token: Option<String>,
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn verify_auth(headers: &HeaderMap, expected: Option<&str>) -> Result<(), (StatusCode, Json<Value>)> {
    let Some(secret) = expected else {
        return Ok(());
    };
    let provided = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .map(str::trim)
        .unwrap_or("");

    if constant_time_eq(provided.as_bytes(), secret.as_bytes()) {
        Ok(())
    } else {
        Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Unauthorized: invalid or missing Bearer token" })),
        ))
    }
}

async fn health_handler(State(state): State<Arc<AppState>>) -> Json<Value> {
    Json(json!({
        "status": "ok",
        "service": "creativos-server",
        "engine": "rust",
        "version": env!("CARGO_PKG_VERSION"),
        "firestoreConfigured": state.firestore.is_configured(),
        "projectId": state.firestore.project_id(),
        "authProtected": state.bearer_token.is_some(),
        "timestamp": Utc::now().to_rfc3339()
    }))
}

async fn summary_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    verify_auth(&headers, state.bearer_token.as_deref())?;
    let snap = state.firestore.load_live_snapshot().await.map_err(|e| {
        (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": e.to_string() })),
        )
    })?;
    let caja = compute_caja_unica(
        &snap.pos_sales,
        &snap.shirt_orders,
        PeriodWindow {
            start_ms: 0,
            end_ms: None,
        },
        Cents::ZERO,
        Cents::ZERO,
        Cents::ZERO,
    );
    let stock = compute_shirt_stock(
        Some(&snap.shirt_snapshot_balances),
        &snap.shirt_movements,
        10,
    );
    let sar = snap
        .sar_config
        .as_ref()
        .map(|c| inspect_sar_status(c, Utc::now().date_naive()));

    Ok(Json(json!({
        "engine": "rust/creativos-core",
        "projectId": snap.project_id,
        "posProductsCount": snap.pos_products_count,
        "posCategoriesCount": snap.pos_categories.len(),
        "posSalesCount": snap.pos_sales.len(),
        "shirtOrdersCount": snap.shirt_orders.len(),
        "shirtPositiveUnits": stock.total_positive_units,
        "shirtBackorderUnits": stock.negative_backorder_units,
        "cajaUnica": caja,
        "sarStatus": sar
    })))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CajaUnicaRequest {
    pos_sales: Vec<PosSaleRecord>,
    shirt_orders: Vec<ShirtOrderRecord>,
    #[serde(default)]
    window: PeriodWindow,
    #[serde(default)]
    opening_cash: Cents,
    #[serde(default)]
    cash_expenses: Cents,
    #[serde(default)]
    cash_refunds: Cents,
}

async fn caja_unica_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(req): Json<CajaUnicaRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    verify_auth(&headers, state.bearer_token.as_deref())?;
    let result = compute_caja_unica(
        &req.pos_sales,
        &req.shirt_orders,
        req.window,
        req.opening_cash,
        req.cash_expenses,
        req.cash_refunds,
    );
    Ok(Json(json!(result)))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SarValidateRequest {
    document_kind: DocumentKind,
    lines: Vec<TaxLineInput>,
    #[serde(default)]
    discount: Cents,
    #[serde(default)]
    sar_config: Option<SarConfig>,
}

async fn sar_validate_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(req): Json<SarValidateRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    verify_auth(&headers, state.bearer_token.as_deref())?;
    let breakdown = compute_fiscal_breakdown(req.document_kind, &req.lines, req.discount);
    let sar_status = req
        .sar_config
        .as_ref()
        .map(|c| inspect_sar_status(c, Utc::now().date_naive()));
    Ok(Json(json!({
        "breakdown": breakdown,
        "sarStatus": sar_status
    })))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LabelPrintRequest {
    label: ShippingLabel,
    #[serde(default = "default_lang")]
    language: ThermalLanguage,
    #[serde(default)]
    paper: PaperSize,
    #[serde(default = "default_copies")]
    copies: u32,
    #[serde(default = "default_target")]
    target: PrinterTarget,
}

fn default_lang() -> ThermalLanguage {
    ThermalLanguage::Zpl
}

fn default_copies() -> u32 {
    1
}

fn default_target() -> PrinterTarget {
    PrinterTarget::DryRun
}

async fn label_preview_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(req): Json<LabelPrintRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    verify_auth(&headers, state.bearer_token.as_deref())?;
    let copies = req.copies.clamp(1, 50);
    let raw = render_thermal_payload(&req.label, req.language, req.paper, copies);
    Ok(Json(json!({
        "language": req.language,
        "paper": req.paper,
        "copies": copies,
        "bytes": raw.len(),
        "payload": raw
    })))
}

async fn label_print_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(req): Json<LabelPrintRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    verify_auth(&headers, state.bearer_token.as_deref())?;
    let copies = req.copies.clamp(1, 50);
    let raw = render_thermal_payload(&req.label, req.language, req.paper, copies);
    let dispatch = dispatch_raw_thermal(&req.target, &raw).await.map_err(|e| {
        (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": e.to_string() })),
        )
    })?;
    Ok(Json(json!({
        "dispatch": dispatch,
        "language": req.language,
        "paper": req.paper,
        "bytes": raw.len()
    })))
}

async fn mcp_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(req): Json<JsonRpcRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    verify_auth(&headers, state.bearer_token.as_deref())?;
    let resp = handle_mcp_request(&state.firestore, req).await;
    Ok(Json(json!(resp)))
}

async fn run_stdio_mcp(firestore: FirestoreClient) -> Result<(), Box<dyn std::error::Error>> {
    let stdin = tokio::io::stdin();
    let mut stdout = tokio::io::stdout();
    let mut lines = BufReader::new(stdin).lines();

    while let Some(line) = lines.next_line().await? {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let resp = match serde_json::from_str::<JsonRpcRequest>(trimmed) {
            Ok(req) => handle_mcp_request(&firestore, req).await,
            Err(e) => mcp::JsonRpcResponse {
                jsonrpc: "2.0",
                id: Value::Null,
                result: None,
                error: Some(mcp::JsonRpcError {
                    code: -32700,
                    message: format!("JSON-RPC parse error: {e}"),
                }),
            },
        };
        let encoded = serde_json::to_string(&resp)?;
        stdout.write_all(encoded.as_bytes()).await?;
        stdout.write_all(b"\n").await?;
        stdout.flush().await?;
    }
    Ok(())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let stdio_mode = std::env::args().any(|a| a == "--stdio");

    if !stdio_mode {
        tracing_subscriber::fmt()
            .with_env_filter(
                tracing_subscriber::EnvFilter::try_from_default_env()
                    .unwrap_or_else(|_| "creativos_server=info,tower_http=info".into()),
            )
            .init();
    }

    let firestore = FirestoreClient::from_env();
    if stdio_mode {
        return run_stdio_mcp(firestore).await;
    }

    let host = std::env::var("CREATIVOS_HOST").unwrap_or_else(|_| "127.0.0.1".to_string());
    let port: u16 = std::env::var("CREATIVOS_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8787);
    let addr: SocketAddr = format!("{host}:{port}").parse()?;

    let bearer_token = std::env::var("CREATIVOS_MCP_TOKEN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    if bearer_token.is_none() {
        if !addr.ip().is_loopback() {
            return Err(
                "Seguridad: CREATIVOS_MCP_TOKEN es obligatorio al escuchar fuera de loopback (127.0.0.1 / ::1)."
                    .into(),
            );
        }
        warn!("CREATIVOS_MCP_TOKEN no configurado: escuchando únicamente en loopback local ({addr}).");
    }

    let state = Arc::new(AppState {
        firestore,
        bearer_token,
    });

    let allowed_origins: Vec<axum::http::HeaderValue> = std::env::var("CREATIVOS_ALLOWED_ORIGINS")
        .unwrap_or_else(|_| {
            "https://creativos-t-shirt.web.app,https://creativos-t-shirt.firebaseapp.com,http://localhost:5173,http://127.0.0.1:5173"
                .to_string()
        })
        .split(',')
        .filter_map(|s| s.trim().parse().ok())
        .collect();

    let cors = CorsLayer::new()
        .allow_origin(allowed_origins)
        .allow_methods([axum::http::Method::GET, axum::http::Method::POST, axum::http::Method::OPTIONS])
        .allow_headers([
            axum::http::header::AUTHORIZATION,
            axum::http::header::CONTENT_TYPE,
        ]);

    let app = Router::new()
        .route("/health", get(health_handler))
        .route("/api/v1/summary", get(summary_handler))
        .route("/api/v1/caja-unica", post(caja_unica_handler))
        .route("/api/v1/sar/validate", post(sar_validate_handler))
        .route("/api/v1/labels/preview", post(label_preview_handler))
        .route("/api/v1/labels/print", post(label_print_handler))
        .route("/mcp", post(mcp_handler))
        .layer(cors)
        .with_state(state);

    info!("🦀 Creativos Enterprise Rust Server escuchando en http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
