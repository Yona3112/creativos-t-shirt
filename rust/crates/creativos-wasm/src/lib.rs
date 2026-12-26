use chrono::NaiveDate;
use creativos_core::{
    caja_unica::{PeriodWindow, PosSaleRecord, ShirtOrderRecord, compute_caja_unica},
    labels::{PaperSize, ShippingLabel, ThermalLanguage, render_thermal_payload},
    money::Cents,
    sar::{DocumentKind, SarConfig, TaxLineInput, compute_fiscal_breakdown, inspect_sar_status},
};
use serde::Deserialize;
use serde_json::json;
use std::cell::RefCell;

thread_local! {
    static LAST_OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn store_output(bytes: Vec<u8>) -> i32 {
    LAST_OUTPUT.with(|cell| {
        let mut buf = cell.borrow_mut();
        *buf = bytes;
    });
    0
}

fn store_error(msg: &str) -> i32 {
    let err_json = json!({ "error": msg }).to_string().into_bytes();
    LAST_OUTPUT.with(|cell| {
        let mut buf = cell.borrow_mut();
        *buf = err_json;
    });
    1
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CajaUnicaPayload {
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

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FiscalPayload {
    document_kind: DocumentKind,
    lines: Vec<TaxLineInput>,
    #[serde(default)]
    discount: Cents,
    #[serde(default)]
    sar_config: Option<SarConfig>,
    #[serde(default)]
    today_iso: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LabelPayload {
    label: ShippingLabel,
    #[serde(default = "default_lang")]
    language: ThermalLanguage,
    #[serde(default)]
    paper: PaperSize,
    #[serde(default = "default_copies")]
    copies: u32,
}

fn default_lang() -> ThermalLanguage {
    ThermalLanguage::Zpl
}

fn default_copies() -> u32 {
    1
}

/// Pure Rust JSON entrypoints (used by both WASM C-ABI exports and native unit tests).
pub fn eval_caja_unica_json(input: &str) -> Result<String, String> {
    let req: CajaUnicaPayload =
        serde_json::from_str(input).map_err(|e| format!("JSON caja_unica inválido: {e}"))?;
    let res = compute_caja_unica(
        &req.pos_sales,
        &req.shirt_orders,
        req.window,
        req.opening_cash,
        req.cash_expenses,
        req.cash_refunds,
    );
    serde_json::to_string(&res).map_err(|e| e.to_string())
}

pub fn eval_fiscal_json(input: &str) -> Result<String, String> {
    let req: FiscalPayload =
        serde_json::from_str(input).map_err(|e| format!("JSON fiscal inválido: {e}"))?;
    let breakdown = compute_fiscal_breakdown(req.document_kind, &req.lines, req.discount);
    let sar_status = if let Some(cfg) = req.sar_config.as_ref() {
        let today = req
            .today_iso
            .as_deref()
            .and_then(|s| NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").ok())
            .ok_or_else(|| "todayIso (YYYY-MM-DD) requerido cuando se envía sarConfig".to_string())?;
        Some(inspect_sar_status(cfg, today))
    } else {
        None
    };
    serde_json::to_string(&json!({
        "breakdown": breakdown,
        "sarStatus": sar_status,
        "formatted": {
            "taxableBase15": breakdown.taxable_base_15.format_hnl(),
            "isv15": breakdown.isv_15.format_hnl(),
            "exempt": breakdown.exempt_amount.format_hnl(),
            "total": breakdown.total.format_hnl()
        }
    }))
    .map_err(|e| e.to_string())
}

pub fn eval_thermal_label_json(input: &str) -> Result<String, String> {
    let req: LabelPayload =
        serde_json::from_str(input).map_err(|e| format!("JSON etiqueta inválido: {e}"))?;
    let payload = render_thermal_payload(&req.label, req.language, req.paper, req.copies);
    serde_json::to_string(&json!({
        "language": req.language,
        "paper": req.paper,
        "copies": req.copies,
        "bytes": payload.len(),
        "payload": payload
    }))
    .map_err(|e| e.to_string())
}

// --- Minimal Zero-Dependency WebAssembly C-ABI ---

#[unsafe(no_mangle)]
pub extern "C" fn wasm_alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// `ptr` must have been allocated by `wasm_alloc(len)` and not freed yet.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn wasm_dealloc(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        unsafe {
            let _ = Vec::from_raw_parts(ptr, 0, len);
        }
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn wasm_last_ptr() -> *const u8 {
    LAST_OUTPUT.with(|cell| cell.borrow().as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn wasm_last_len() -> usize {
    LAST_OUTPUT.with(|cell| cell.borrow().len())
}

fn read_input<'a>(ptr: *const u8, len: usize) -> Result<&'a str, String> {
    if ptr.is_null() && len > 0 {
        return Err("Puntero nulo en entrada WASM".to_string());
    }
    let slice = if len == 0 {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(ptr, len) }
    };
    std::str::from_utf8(slice).map_err(|e| format!("UTF-8 inválido: {e}"))
}

#[unsafe(no_mangle)]
pub extern "C" fn wasm_compute_caja_unica(ptr: *const u8, len: usize) -> i32 {
    match read_input(ptr, len).and_then(eval_caja_unica_json) {
        Ok(out) => store_output(out.into_bytes()),
        Err(err) => store_error(&err),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn wasm_compute_fiscal(ptr: *const u8, len: usize) -> i32 {
    match read_input(ptr, len).and_then(eval_fiscal_json) {
        Ok(out) => store_output(out.into_bytes()),
        Err(err) => store_error(&err),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn wasm_render_thermal_label(ptr: *const u8, len: usize) -> i32 {
    match read_input(ptr, len).and_then(eval_thermal_label_json) {
        Ok(out) => store_output(out.into_bytes()),
        Err(err) => store_error(&err),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wasm_json_bridges_work_end_to_end() {
        let fiscal = eval_fiscal_json(
            r#"{
                "documentKind": "RECIBO_SIN_SERIE",
                "lines": [{"description": "Camisa 3D", "quantity": 2, "unitPriceLempiras": 0, "unitPriceCents": 35000, "isTaxable": true}]
            }"#,
        )
        .unwrap();
        assert!(fiscal.contains("ESTE NO ES UN DOCUMENTO FISCAL"));
        assert!(fiscal.contains("L 700.00"));

        let label = eval_thermal_label_json(
            r#"{
                "language": "zpl",
                "paper": "4x6",
                "copies": 1,
                "label": {
                    "storeName": "Creativos Gift Shop",
                    "folioLabel": "CGS-0100",
                    "dateStr": "24/12/2026",
                    "carrier": "Boxful",
                    "trackingNumber": "BXF-5566",
                    "recipientName": "Ana Pérez",
                    "totalUnits": 1,
                    "totalCents": 35000,
                    "balanceCents": 0
                }
            }"#,
        )
        .unwrap();
        assert!(label.contains("^XA"));
        assert!(label.contains("BXF-5566"));
    }

    #[test]
    fn deposito_classifies_as_transfer_not_card_and_sar_requires_today_iso() {
        use creativos_core::caja_unica::{PaymentChannel, classify_payment_method};

        assert_eq!(classify_payment_method(Some("Deposito")), PaymentChannel::Transfer);
        assert_eq!(classify_payment_method(Some("Depósito BAC")), PaymentChannel::Transfer);
        assert_eq!(classify_payment_method(Some("POS BAC")), PaymentChannel::Card);
        assert_eq!(classify_payment_method(Some("Tarjeta Visa")), PaymentChannel::Card);
        assert_eq!(classify_payment_method(Some("Efectivo")), PaymentChannel::Cash);

        let missing_date = eval_fiscal_json(
            r#"{
                "documentKind": "FACTURA_SAR",
                "lines": [],
                "sarConfig": {
                    "cai": "A1B2C3-D4E5F6-112233-445566-778899-01",
                    "billingRangeStart": "000-001-01-00000001",
                    "billingRangeEnd": "000-001-01-00001000",
                    "billingDeadline": "2027-06-30",
                    "currentInvoiceNumber": 10
                }
            }"#,
        );
        assert!(missing_date.is_err());
    }
}
