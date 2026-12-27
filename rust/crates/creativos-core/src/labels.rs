use crate::money::Cents;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThermalLanguage {
    Zpl,
    Tspl,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub enum PaperSize {
    #[default]
    #[serde(rename = "4x6")]
    Inch4x6,
    #[serde(rename = "4x4")]
    Inch4x4,
    #[serde(rename = "80mm")]
    Mm80,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShippingLabel {
    pub store_name: String,
    #[serde(default)]
    pub store_phone: String,
    pub folio_label: String,
    pub date_str: String,
    pub carrier: String,
    #[serde(default)]
    pub tracking_number: String,
    pub recipient_name: String,
    #[serde(default)]
    pub recipient_phone: String,
    #[serde(default)]
    pub recipient_address: String,
    #[serde(default = "default_units")]
    pub total_units: u32,
    pub total_cents: Cents,
    pub balance_cents: Cents,
    #[serde(default)]
    pub notes: String,
}

fn default_units() -> u32 {
    1
}

/// Transliterates common Spanish diacritics to safe printable ASCII for thermal printers (Zebra/Xprinter/Rongta).
pub fn to_ascii_clean(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        let mapped = match ch {
            'á' | 'à' | 'ä' | 'â' => 'a',
            'Á' | 'À' | 'Ä' | 'Â' => 'A',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'É' | 'È' | 'Ë' | 'Ê' => 'E',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'Í' | 'Ì' | 'Ï' | 'Î' => 'I',
            'ó' | 'ò' | 'ö' | 'ô' => 'o',
            'Ó' | 'Ò' | 'Ö' | 'Ô' => 'O',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'Ú' | 'Ù' | 'Ü' | 'Û' => 'U',
            'ñ' => 'n',
            'Ñ' => 'N',
            '×' => 'x',
            c if c.is_ascii() && !c.is_ascii_control() => c,
            _ => ' ',
        };
        out.push(mapped);
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Keeps only Code 128-B safe uppercase alphanumeric / dash / underscore characters.
pub fn sanitize_barcode(raw: &str) -> String {
    let clean: String = to_ascii_clean(raw)
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(28)
        .collect();
    if clean.is_empty() {
        "CGS-0001".to_string()
    } else {
        clean.to_ascii_uppercase()
    }
}

fn wrap_ascii(text: &str, max_chars: usize, max_lines: usize) -> Vec<String> {
    let clean = to_ascii_clean(text);
    if clean.is_empty() {
        return vec!["SIN DIRECCION".to_string()];
    }
    let mut lines = Vec::new();
    let mut current = String::new();
    for word in clean.split_whitespace() {
        let candidate_len = if current.is_empty() {
            word.len()
        } else {
            current.len() + 1 + word.len()
        };
        if candidate_len <= max_chars {
            if !current.is_empty() {
                current.push(' ');
            }
            current.push_str(word);
        } else {
            if !current.is_empty() {
                lines.push(current);
                if lines.len() >= max_lines {
                    return lines;
                }
            }
            current = word.chars().take(max_chars).collect();
        }
    }
    if !current.is_empty() && lines.len() < max_lines {
        lines.push(current);
    }
    lines
}

fn esc_zpl(s: &str) -> String {
    to_ascii_clean(s).replace(['^', '~'], " ")
}

fn esc_tspl(s: &str) -> String {
    to_ascii_clean(s).replace('"', "'").replace('\\', " ")
}

/// Generates raw **ZPL II** commands (203 DPI) for Zebra / Rollo / Munbyn / Phomemo 4×6" thermal printers.
pub fn build_zpl(label: &ShippingLabel, copies: u32) -> String {
    let copies = copies.clamp(1, 50);
    let bc = sanitize_barcode(if label.tracking_number.trim().is_empty() {
        &label.folio_label
    } else {
        &label.tracking_number
    });
    let addr = wrap_ascii(&label.recipient_address, 38, 3);
    let mut out = String::with_capacity(1024);
    out.push_str("^XA\r\n");
    out.push_str("^CI28^PW812^LL1218^LH0,0\r\n");
    out.push_str("^FO0,0^GB812,110,110^FS\r\n");
    out.push_str(&format!(
        "^FO24,20^FR^A0N,38,38^FD{}^FS\r\n",
        esc_zpl(&label.store_name).chars().take(26).collect::<String>()
    ));
    out.push_str(&format!(
        "^FO24,66^FR^A0N,26,26^FD{}  {}^FS\r\n",
        esc_zpl(&label.folio_label),
        esc_zpl(&label.date_str)
    ));
    out.push_str("^FO24,132^A0N,24,24^FDENTREGAR A:^FS\r\n");
    out.push_str(&format!(
        "^FO24,164^A0N,42,42^FD{}^FS\r\n",
        esc_zpl(&label.recipient_name).chars().take(26).collect::<String>()
    ));
    out.push_str(&format!(
        "^FO24,218^A0N,30,30^FDTEL: {}^FS\r\n",
        esc_zpl(if label.recipient_phone.trim().is_empty() {
            "N/D"
        } else {
            &label.recipient_phone
        })
    ));
    for (idx, line) in addr.iter().enumerate() {
        let y = 264 + idx * 34;
        out.push_str(&format!("^FO24,{y}^A0N,26,26^FD{}^FS\r\n", esc_zpl(line)));
    }
    out.push_str("^FO20,382^GB772,3,3^FS\r\n");
    out.push_str(&format!(
        "^FO24,400^A0N,28,28^FDTRANSP: {}^FS\r\n",
        esc_zpl(&label.carrier).chars().take(22).collect::<String>()
    ));
    out.push_str(&format!(
        "^FO24,438^A0N,32,32^FDGUIA: {}^FS\r\n",
        bc
    ));
    out.push_str(&format!(
        "^FO56,492^BY3,2,120^BCN,120,Y,N,N^FD{}^FS\r\n",
        bc
    ));
    out.push_str("^FO20,664^GB772,3,3^FS\r\n");
    out.push_str(&format!(
        "^FO24,686^A0N,28,28^FDARTICULOS: {} | TOTAL: {}^FS\r\n",
        label.total_units,
        esc_zpl(&label.total_cents.format_hnl())
    ));
    if label.balance_cents.raw() > 0 {
        out.push_str(&format!(
            "^FO24,734^A0N,44,44^FDCOBRAR COD: {}^FS\r\n",
            esc_zpl(&label.balance_cents.format_hnl())
        ));
    } else {
        out.push_str("^FO24,734^A0N,36,36^FDPAGADO 100% - NO COBRAR^FS\r\n");
    }
    if !label.notes.trim().is_empty() {
        out.push_str(&format!(
            "^FO24,804^A0N,24,24^FDNOTA: {}^FS\r\n",
            esc_zpl(&label.notes).chars().take(48).collect::<String>()
        ));
    }
    out.push_str(&format!("^PQ{copies},0,1,Y\r\n^XZ\r\n"));
    out
}

/// Generates raw **TSPL** commands (203 DPI) for Xprinter / 4Barcode / Rongta / TSC thermal printers.
pub fn build_tspl(label: &ShippingLabel, paper: PaperSize, copies: u32) -> String {
    let copies = copies.max(1);
    let (w_mm, h_mm, wrap_w) = match paper {
        PaperSize::Inch4x6 => (100u32, 150u32, 38usize),
        PaperSize::Inch4x4 => (100, 100, 38),
        PaperSize::Mm80 => (80, 120, 30),
    };
    let bc = sanitize_barcode(if label.tracking_number.trim().is_empty() {
        &label.folio_label
    } else {
        &label.tracking_number
    });
    let addr = wrap_ascii(&label.recipient_address, wrap_w, 3);
    let mut lines = vec![
        format!("SIZE {w_mm} mm, {h_mm} mm"),
        "GAP 3 mm, 0 mm".to_string(),
        "DIRECTION 1".to_string(),
        "CLS".to_string(),
        format!("BAR 0,0,{},96", w_mm * 8),
        format!(
            "TEXT 20,18,\"3\",0,1,1,\"{}\"",
            esc_tspl(&label.store_name).chars().take(24).collect::<String>()
        ),
        format!(
            "TEXT 20,56,\"2\",0,1,1,\"{} {}\"",
            esc_tspl(&label.folio_label),
            esc_tspl(&label.date_str)
        ),
        format!("REVERSE 0,0,{},96", w_mm * 8),
        format!(
            "TEXT 20,146,\"4\",0,1,1,\"{}\"",
            esc_tspl(&label.recipient_name).chars().take(24).collect::<String>()
        ),
        format!(
            "TEXT 20,196,\"3\",0,1,1,\"TEL: {}\"",
            esc_tspl(if label.recipient_phone.trim().is_empty() {
                "N/D"
            } else {
                &label.recipient_phone
            })
        ),
    ];
    for (idx, ln) in addr.iter().enumerate() {
        lines.push(format!(
            "TEXT 20,{},\"2\",0,1,1,\"{}\"",
            236 + idx * 30,
            esc_tspl(ln)
        ));
    }
    lines.push(format!(
        "TEXT 20,356,\"2\",0,1,1,\"TRANSP: {}\"",
        esc_tspl(&label.carrier).chars().take(18).collect::<String>()
    ));
    lines.push(format!("TEXT 20,386,\"3\",0,1,1,\"GUIA: {bc}\""));
    lines.push(format!("BARCODE 40,432,\"128\",104,1,0,2,4,\"{bc}\""));
    lines.push(format!(
        "TEXT 20,602,\"2\",0,1,1,\"ARTICULOS: {} | {}\"",
        label.total_units,
        esc_tspl(&label.total_cents.format_hnl())
    ));
    if label.balance_cents.raw() > 0 {
        lines.push(format!(
            "TEXT 20,660,\"4\",0,1,1,\"COD: {}\"",
            esc_tspl(&label.balance_cents.format_hnl())
        ));
    } else {
        lines.push("TEXT 20,660,\"3\",0,1,1,\"PAGADO 100% - NO COBRAR\"".to_string());
    }
    lines.push(format!("PRINT {copies},1"));
    lines.join("\r\n") + "\r\n"
}

pub fn render_thermal_payload(
    label: &ShippingLabel,
    language: ThermalLanguage,
    paper: PaperSize,
    copies: u32,
) -> String {
    match language {
        ThermalLanguage::Zpl => build_zpl(label, copies),
        ThermalLanguage::Tspl => build_tspl(label, paper, copies),
    }
}
