use crate::money::Cents;
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Prefix stamped onto `originalQuoteId` when a SAR invoice is issued from Camisas 3D.
pub const CGS_SAR_MIRROR_PREFIX: &str = "cgs-order:";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum DocumentKind {
    /// Factura Fiscal autorizada por SAR Honduras (consume correlativo CAI y entra al Libro SAR).
    FacturaSar,
    /// Recibo / Ticket interno sin serie fiscal (`T-XXXXXX`, nunca consume CAI ni entra al Libro SAR).
    ReciboSinSerie,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SarConfig {
    pub cai: String,
    pub billing_range_start: String,
    pub billing_range_end: String,
    /// ISO date `YYYY-MM-DD`.
    pub billing_deadline: String,
    pub current_invoice_number: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SarStatusReport {
    pub is_ready: bool,
    pub is_placeholder_cai: bool,
    pub is_expired: bool,
    pub is_range_exhausted: bool,
    pub remaining_folios: u64,
    pub next_folio_preview: Option<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxLineInput {
    pub description: String,
    pub quantity: u32,
    pub unit_price_cents: Cents,
    pub is_taxable: bool,
    #[serde(default)]
    pub is_exempt: bool,
    #[serde(default)]
    pub is_exonerated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FiscalBreakdown {
    pub document_kind: DocumentKind,
    pub is_fiscal: bool,
    pub exempt_amount: Cents,
    pub exonerated_amount: Cents,
    pub taxable_base_15: Cents,
    pub isv_15: Cents,
    pub discount: Cents,
    pub total: Cents,
    pub legal_footer: String,
}

#[derive(Debug, Error)]
pub enum SarError {
    #[error("Formato de rango SAR inválido: '{0}' (esperado XXX-XXX-XX-XXXXXXXX)")]
    InvalidRangeFormat(String),
    #[error("El CAI configurado es un marcador de prueba o está vacío")]
    PlaceholderCai,
    #[error("La fecha límite de emisión SAR ({0}) está vencida")]
    DeadlineExpired(String),
    #[error("El rango autorizado SAR está agotado")]
    RangeExhausted,
}

/// Parses a Honduras SAR correlative like `000-001-01-00000123` into `(prefix, numeric_sequence)`.
pub fn parse_sar_folio(raw: &str) -> Result<(String, u64), SarError> {
    let trimmed = raw.trim();
    let parts: Vec<&str> = trimmed.split('-').collect();
    if parts.len() != 4 {
        return Err(SarError::InvalidRangeFormat(trimmed.to_string()));
    }
    let seq = parts[3]
        .parse::<u64>()
        .map_err(|_| SarError::InvalidRangeFormat(trimmed.to_string()))?;
    let prefix = format!("{}-{}-{}", parts[0], parts[1], parts[2]);
    Ok((prefix, seq))
}

/// Formats a Honduras SAR correlative with 8-digit zero-padded sequence.
pub fn format_sar_folio(prefix: &str, sequence: u64) -> String {
    format!("{prefix}-{sequence:08}")
}

/// Formats an internal non-fiscal receipt folio (`T-000001`).
pub fn format_non_fiscal_ticket(sequence: u64) -> String {
    format!("T-{sequence:06}")
}

/// Detects placeholder/demo CAI values (`000-000-000-000`, empty, or too short).
pub fn is_placeholder_cai(cai: &str) -> bool {
    let clean = cai.trim();
    if clean.len() < 12 {
        return true;
    }
    clean.chars().all(|c| c == '0' || c == '-')
}

/// Evaluates whether the configured SAR parameters are valid on `today` for issuing official invoices.
pub fn inspect_sar_status(cfg: &SarConfig, today: NaiveDate) -> SarStatusReport {
    let mut warnings = Vec::new();
    let placeholder = is_placeholder_cai(&cfg.cai);
    if placeholder {
        warnings.push("CAI no configurado o con valor de prueba (000-000-000-000).".to_string());
    }

    let is_expired = match NaiveDate::parse_from_str(cfg.billing_deadline.trim(), "%Y-%m-%d") {
        Ok(deadline) => {
            if today > deadline {
                warnings.push(format!(
                    "Fecha límite SAR vencida ({deadline}). Solicita nuevo rango al SAR."
                ));
                true
            } else {
                let days_left = (deadline - today).num_days();
                if days_left <= 15 {
                    warnings.push(format!("El CAI vence en {days_left} días ({deadline})."));
                }
                false
            }
        }
        Err(_) => {
            warnings.push("Fecha límite de emisión SAR inválida o vacía.".to_string());
            true
        }
    };

    let (remaining_folios, next_folio_preview, is_range_exhausted) =
        match (parse_sar_folio(&cfg.billing_range_start), parse_sar_folio(&cfg.billing_range_end)) {
            (Ok((prefix, start_seq)), Ok((_, end_seq))) if end_seq >= start_seq => {
                let next_seq = cfg.current_invoice_number.max(start_seq);
                if next_seq > end_seq {
                    warnings.push("Rango autorizado de facturas SAR agotado.".to_string());
                    (0, None, true)
                } else {
                    let rem = end_seq - next_seq + 1;
                    if rem <= 25 {
                        warnings.push(format!("Quedan solo {rem} facturas en el rango SAR actual."));
                    }
                    (rem, Some(format_sar_folio(&prefix, next_seq)), false)
                }
            }
            _ => {
                warnings.push("Rango inicial/final SAR inválido.".to_string());
                (0, None, true)
            }
        };

    SarStatusReport {
        is_ready: !placeholder && !is_expired && !is_range_exhausted,
        is_placeholder_cai: placeholder,
        is_expired,
        is_range_exhausted,
        remaining_folios,
        next_folio_preview,
        warnings,
    }
}

/// Computes Honduras SAR tax breakdown (prices in Honduras POS are ISV-inclusive: `base = gross / 1.15`).
/// For `ReciboSinSerie`, keeps full total transparent without fiscal tax claim and attaches the legal disclaimer.
pub fn compute_fiscal_breakdown(
    kind: DocumentKind,
    lines: &[TaxLineInput],
    discount: Cents,
) -> FiscalBreakdown {
    let mut gross_taxable = Cents::ZERO;
    let mut exempt = Cents::ZERO;
    let mut exonerated = Cents::ZERO;

    for line in lines {
        let qty = i64::from(line.quantity);
        let line_gross = Cents(line.unit_price_cents.raw().saturating_mul(qty));
        if line.is_exonerated {
            exonerated += line_gross;
        } else if line.is_exempt || !line.is_taxable {
            exempt += line_gross;
        } else {
            gross_taxable += line_gross;
        }
    }

    let gross_total = (gross_taxable + exempt + exonerated - discount).max_zero();

    if kind == DocumentKind::ReciboSinSerie {
        return FiscalBreakdown {
            document_kind: kind,
            is_fiscal: false,
            exempt_amount: gross_total,
            exonerated_amount: Cents::ZERO,
            taxable_base_15: Cents::ZERO,
            isv_15: Cents::ZERO,
            discount,
            total: gross_total,
            legal_footer: "ESTE NO ES UN DOCUMENTO FISCAL".to_string(),
        };
    }

    // Apply discount proportionally against taxable portion first (standard POS behavior in HN)
    let net_taxable_gross = (gross_taxable - discount).max_zero();
    // Exact centavos division: base = round(gross * 100 / 115), isv = gross - base
    let base_cents = ((net_taxable_gross.raw() as i128 * 100 + 57) / 115) as i64;
    let taxable_base_15 = Cents(base_cents);
    let isv_15 = net_taxable_gross - taxable_base_15;

    FiscalBreakdown {
        document_kind: kind,
        is_fiscal: true,
        exempt_amount: exempt,
        exonerated_amount: exonerated,
        taxable_base_15,
        isv_15,
        discount,
        total: gross_total,
        legal_footer: "ORIGINAL: CLIENTE • COPIA: OBLIGADO TRIBUTARIO EMISOR".to_string(),
    }
}
