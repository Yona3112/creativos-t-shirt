use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StockMovement {
    pub id: String,
    /// Variant key `brandId|colorId|size`.
    pub key: String,
    pub delta: i64,
    pub reason: String,
    pub at: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InventorySummary {
    pub total_positive_units: i64,
    pub negative_backorder_units: i64,
    pub low_stock_variants: Vec<VariantStock>,
    pub negative_variants: Vec<VariantStock>,
    pub balances: BTreeMap<String, i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VariantStock {
    pub key: String,
    pub qty: i64,
}

/// Computes exact Camisas 3D stock reconciling archived `snapshot_balances` (from `cgs_archive`)
/// plus active movements — preserving exact inventory counts even after 1 MiB archival.
pub fn compute_shirt_stock(
    snapshot_balances: Option<&BTreeMap<String, i64>>,
    movements: &[StockMovement],
    low_stock_threshold: i64,
) -> InventorySummary {
    let mut balances: BTreeMap<String, i64> = BTreeMap::new();
    let mut ever_stocked: HashSet<String> = HashSet::new();

    if let Some(snaps) = snapshot_balances {
        for (k, &qty) in snaps {
            if qty != 0 {
                *balances.entry(k.clone()).or_insert(0) += qty;
                if qty > 0 {
                    ever_stocked.insert(k.clone());
                }
            }
        }
    }

    for m in movements {
        *balances.entry(m.key.clone()).or_insert(0) += m.delta;
        if m.delta > 0 && (m.reason == "compra" || m.reason == "ajuste") {
            ever_stocked.insert(m.key.clone());
        }
    }

    let threshold = low_stock_threshold.max(1);
    let mut total_positive_units = 0i64;
    let mut negative_backorder_units = 0i64;
    let mut low_stock_variants = Vec::new();
    let mut negative_variants = Vec::new();

    for (key, &qty) in &balances {
        if qty > 0 {
            total_positive_units += qty;
            if qty <= threshold && ever_stocked.contains(key) {
                low_stock_variants.push(VariantStock {
                    key: key.clone(),
                    qty,
                });
            }
        } else if qty < 0 {
            negative_backorder_units += qty.abs();
            negative_variants.push(VariantStock {
                key: key.clone(),
                qty,
            });
        }
    }

    InventorySummary {
        total_positive_units,
        negative_backorder_units,
        low_stock_variants,
        negative_variants,
        balances,
    }
}
