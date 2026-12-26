use crate::money::Cents;
use crate::sar::CGS_SAR_MIRROR_PREFIX;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PaymentChannel {
    Cash,
    Card,
    Transfer,
    Credit,
}

/// Classifies free-form Spanish payment method labels (`Efectivo`, `Tarjeta`, `Transferencia`, `BAC`, `POS`, etc.).
pub fn classify_payment_method(raw: Option<&str>) -> PaymentChannel {
    let s = raw.unwrap_or("").trim().to_lowercase();
    let has_pos_token = s
        .split(|c: char| !c.is_alphanumeric())
        .any(|token| token == "pos");
    if s.contains("tarj")
        || s.contains("card")
        || has_pos_token
        || s.contains("visa")
        || s.contains("master")
    {
        PaymentChannel::Card
    } else if s.contains("transf")
        || s.contains("dep")
        || s.contains("bac")
        || s.contains("ficohsa")
        || s.contains("atlant")
        || s.contains("banpais")
        || s.contains("occidente")
        || s.contains("tigo")
    {
        PaymentChannel::Transfer
    } else if s.contains("créd") || s.contains("cred") {
        PaymentChannel::Credit
    } else {
        PaymentChannel::Cash
    }
}

/// Returns `true` when a `pos_sales` document is a mirrored SAR invoice issued from Camisas 3D.
/// Mirrored SAR sales MUST stay in `SARBooks` and `SalesHistory`, but MUST be excluded from
/// `CashCut`, `Dashboard`, and unified revenue totals to prevent double-counting.
pub fn is_cgs_sar_mirror_sale(original_quote_id: Option<&str>) -> bool {
    original_quote_id
        .map(|s| s.starts_with(CGS_SAR_MIRROR_PREFIX))
        .unwrap_or(false)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PosPaymentSplit {
    #[serde(default)]
    pub cash: Cents,
    #[serde(default)]
    pub card: Cents,
    #[serde(default)]
    pub transfer: Cents,
    #[serde(default)]
    pub credit: Cents,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PosSaleRecord {
    pub id: String,
    pub date_ms: i64,
    pub total: Cents,
    pub status: String,
    pub payment_method: String,
    #[serde(default)]
    pub is_order: bool,
    #[serde(default)]
    pub deposit: Cents,
    #[serde(default)]
    pub payment_details: Option<PosPaymentSplit>,
    #[serde(default)]
    pub balance_payment_date_ms: Option<i64>,
    #[serde(default)]
    pub balance_paid: Cents,
    #[serde(default)]
    pub balance_payment_method: Option<String>,
    #[serde(default)]
    pub original_quote_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShirtOrderRecord {
    pub id: String,
    pub created_at_ms: i64,
    pub status: String,
    #[serde(default)]
    pub deleted: bool,
    pub total: Cents,
    pub deposit: Cents,
    #[serde(default)]
    pub payment_method: Option<String>,
    #[serde(default)]
    pub initial_payment_method: Option<String>,
    #[serde(default)]
    pub balance_paid_at_ms: Option<i64>,
    #[serde(default)]
    pub balance_paid_amount: Cents,
    #[serde(default)]
    pub balance_payment_method: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelBreakdown {
    pub cash: Cents,
    pub card: Cents,
    pub transfer: Cents,
    pub credit: Cents,
    pub total_collected: Cents,
    pub transactions_count: u64,
}

impl ChannelBreakdown {
    fn add_channel(&mut self, channel: PaymentChannel, amount: Cents) {
        if amount.raw() <= 0 {
            return;
        }
        match channel {
            PaymentChannel::Cash => {
                self.cash += amount;
                self.total_collected += amount;
            }
            PaymentChannel::Card => {
                self.card += amount;
                self.total_collected += amount;
            }
            PaymentChannel::Transfer => {
                self.transfer += amount;
                self.total_collected += amount;
            }
            PaymentChannel::Credit => {
                self.credit += amount;
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CajaUnicaSummary {
    pub pos: ChannelBreakdown,
    pub tshirt: ChannelBreakdown,
    pub combined: ChannelBreakdown,
    pub excluded_sar_mirrors_count: u64,
    pub tshirt_pending_receivable: Cents,
    pub cash_expenses: Cents,
    pub cash_refunds: Cents,
    pub net_cash_expected: Cents,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeriodWindow {
    /// Exclusive lower bound (e.g. timestamp of previous cash cut).
    pub start_ms: i64,
    /// Optional inclusive upper bound.
    pub end_ms: Option<i64>,
}

impl PeriodWindow {
    #[inline]
    pub fn contains(&self, ts_ms: i64) -> bool {
        ts_ms > self.start_ms && self.end_ms.map(|e| ts_ms <= e).unwrap_or(true)
    }
}

/// Computes exact **Caja Única** totals across Gift POS + Camisas 3D for any period window,
/// properly crediting initial deposits at `created_at_ms` and later balance liquidations at `balance_paid_at_ms`,
/// while deduplicating mirrored SAR invoices.
pub fn compute_caja_unica(
    pos_sales: &[PosSaleRecord],
    shirt_orders: &[ShirtOrderRecord],
    window: PeriodWindow,
    opening_cash: Cents,
    cash_expenses: Cents,
    cash_refunds: Cents,
) -> CajaUnicaSummary {
    let mut pos = ChannelBreakdown::default();
    let mut excluded_sar_mirrors_count = 0u64;

    for sale in pos_sales {
        if sale.status.eq_ignore_ascii_case("cancelled") || sale.status.eq_ignore_ascii_case("returned") {
            continue;
        }
        if is_cgs_sar_mirror_sale(sale.original_quote_id.as_deref()) {
            excluded_sar_mirrors_count += 1;
            continue;
        }

        let mut counted = false;
        if window.contains(sale.date_ms) {
            counted = true;
            if sale.payment_method.eq_ignore_ascii_case("Mixto") {
                if let Some(split) = &sale.payment_details {
                    pos.add_channel(PaymentChannel::Cash, split.cash);
                    pos.add_channel(PaymentChannel::Card, split.card);
                    pos.add_channel(PaymentChannel::Transfer, split.transfer);
                    pos.add_channel(PaymentChannel::Credit, split.credit);
                }
            } else {
                let amount = if sale.is_order { sale.deposit } else { sale.total };
                pos.add_channel(classify_payment_method(Some(&sale.payment_method)), amount);
            }
        }

        if let Some(bal_ts) = sale.balance_payment_date_ms
            && window.contains(bal_ts)
            && sale.balance_paid.raw() > 0
        {
            counted = true;
            let ch = classify_payment_method(sale.balance_payment_method.as_deref().or(Some("Efectivo")));
            pos.add_channel(ch, sale.balance_paid);
        }

        if counted {
            pos.transactions_count += 1;
        }
    }

    let mut tshirt = ChannelBreakdown::default();
    let mut tshirt_pending_receivable = Cents::ZERO;

    for order in shirt_orders {
        if order.deleted || order.status == "cancelado" || order.status == "borrador" {
            continue;
        }
        let pending = (order.total - order.deposit).max_zero();
        tshirt_pending_receivable += pending;

        let bal_amt = order.balance_paid_amount.max_zero();
        let initial_amt = if order.balance_paid_at_ms.is_some() && bal_amt.raw() > 0 {
            (order.deposit - bal_amt).max_zero()
        } else {
            order.deposit.max_zero()
        };

        let mut counted = false;
        if window.contains(order.created_at_ms) && initial_amt.raw() > 0 {
            counted = true;
            let m = order
                .initial_payment_method
                .as_deref()
                .or(order.payment_method.as_deref());
            tshirt.add_channel(classify_payment_method(m), initial_amt);
        }

        if let Some(bal_ts) = order.balance_paid_at_ms
            && window.contains(bal_ts)
            && bal_amt.raw() > 0
        {
            counted = true;
            let m = order
                .balance_payment_method
                .as_deref()
                .or(order.payment_method.as_deref());
            tshirt.add_channel(classify_payment_method(m), bal_amt);
        }

        if counted {
            tshirt.transactions_count += 1;
        }
    }

    let combined = ChannelBreakdown {
        cash: pos.cash + tshirt.cash,
        card: pos.card + tshirt.card,
        transfer: pos.transfer + tshirt.transfer,
        credit: pos.credit + tshirt.credit,
        total_collected: pos.total_collected + tshirt.total_collected,
        transactions_count: pos.transactions_count + tshirt.transactions_count,
    };

    let net_cash_expected = combined.cash + opening_cash - cash_expenses - cash_refunds;

    CajaUnicaSummary {
        pos,
        tshirt,
        combined,
        excluded_sar_mirrors_count,
        tshirt_pending_receivable,
        cash_expenses,
        cash_refunds,
        net_cash_expected,
    }
}
