#![forbid(unsafe_code)]

pub mod caja_unica;
pub mod inventory;
pub mod labels;
pub mod money;
pub mod sar;

#[cfg(test)]
mod tests {
    use super::*;
    use caja_unica::*;
    use chrono::NaiveDate;
    use inventory::*;
    use labels::*;
    use money::Cents;
    use sar::*;
    use std::collections::BTreeMap;

    #[test]
    fn money_exact_centavos_and_formatting() {
        let a = Cents::from_lempiras(1250.5);
        let b = Cents::from_lempiras(0.1) + Cents::from_lempiras(0.2);
        assert_eq!(b, Cents(30)); // No 0.30000000000000004 drift!
        assert_eq!(a.format_hnl(), "L 1,250.50");
        assert_eq!(Cents(-5000).format_hnl(), "-L 50.00");
    }

    #[test]
    fn sar_fiscal_and_non_fiscal_breakdowns() {
        let lines = vec![TaxLineInput {
            description: "Camisa DTF Personalizada".to_string(),
            quantity: 2,
            unit_price_cents: Cents(35000), // L 350.00 c/u = L 700.00
            is_taxable: true,
            is_exempt: false,
            is_exonerated: false,
        }];

        let sar = compute_fiscal_breakdown(DocumentKind::FacturaSar, &lines, Cents::ZERO);
        assert!(sar.is_fiscal);
        assert_eq!(sar.total, Cents(70000));
        assert_eq!(sar.taxable_base_15 + sar.isv_15, Cents(70000));
        assert_eq!(sar.taxable_base_15, Cents(60870));
        assert_eq!(sar.isv_15, Cents(9130));

        let ticket = compute_fiscal_breakdown(DocumentKind::ReciboSinSerie, &lines, Cents::ZERO);
        assert!(!ticket.is_fiscal);
        assert_eq!(ticket.total, Cents(70000));
        assert_eq!(ticket.isv_15, Cents::ZERO);
        assert_eq!(ticket.legal_footer, "ESTE NO ES UN DOCUMENTO FISCAL");
        assert_eq!(format_non_fiscal_ticket(7), "T-000007");
    }

    #[test]
    fn sar_status_detects_placeholder_and_valid_ranges() {
        let demo = SarConfig {
            cai: "000-000-000-000".to_string(),
            billing_range_start: "000-001-01-00000001".to_string(),
            billing_range_end: "000-001-01-00000100".to_string(),
            billing_deadline: "2026-11-24".to_string(),
            current_invoice_number: 1,
        };
        let today = NaiveDate::from_ymd_opt(2026, 12, 24).unwrap();
        let rep = inspect_sar_status(&demo, today);
        assert!(!rep.is_ready);
        assert!(rep.is_placeholder_cai);
        assert!(rep.is_expired);

        let valid = SarConfig {
            cai: "3A5F81-9B12C4-4D67E8-112233-445566-7A".to_string(),
            billing_range_start: "000-001-01-00000001".to_string(),
            billing_range_end: "000-001-01-00000500".to_string(),
            billing_deadline: "2027-06-30".to_string(),
            current_invoice_number: 42,
        };
        let rep2 = inspect_sar_status(&valid, today);
        assert!(rep2.is_ready);
        assert_eq!(rep2.remaining_folios, 459);
        assert_eq!(rep2.next_folio_preview.as_deref(), Some("000-001-01-00000042"));
    }

    #[test]
    fn caja_unica_splits_deposits_liquidations_and_deduplicates_sar_mirrors() {
        let t0 = 1_700_000_000_000i64;
        let t_cut = t0 + 86_400_000;
        let t_pay = t_cut + 3_600_000;

        let pos_sales = vec![
            PosSaleRecord {
                id: "pos-1".to_string(),
                date_ms: t_pay,
                total: Cents(25000), // L 250.00
                status: "active".to_string(),
                payment_method: "Efectivo".to_string(),
                is_order: false,
                deposit: Cents::ZERO,
                payment_details: None,
                balance_payment_date_ms: None,
                balance_paid: Cents::ZERO,
                balance_payment_method: None,
                original_quote_id: None,
            },
            // Mirrored SAR invoice emitted from Camisas 3D: MUST NOT double-count!
            PosSaleRecord {
                id: "pos-sar-mirror".to_string(),
                date_ms: t_pay,
                total: Cents(100000),
                status: "active".to_string(),
                payment_method: "Transferencia".to_string(),
                is_order: false,
                deposit: Cents::ZERO,
                payment_details: None,
                balance_payment_date_ms: None,
                balance_paid: Cents::ZERO,
                balance_payment_method: None,
                original_quote_id: Some("cgs-order:ord-1".to_string()),
            },
        ];

        let shirt_orders = vec![ShirtOrderRecord {
            id: "ord-1".to_string(),
            created_at_ms: t0,
            status: "entregado".to_string(),
            deleted: false,
            total: Cents(100000),   // L 1,000.00
            deposit: Cents(100000), // Fully paid after liquidation
            payment_method: Some("Transferencia".to_string()),
            initial_payment_method: Some("Efectivo".to_string()),
            balance_paid_at_ms: Some(t_pay),
            balance_paid_amount: Cents(60000), // L 600 liquidated after cut
            balance_payment_method: Some("Transferencia".to_string()),
        }];

        // Cut 1: before t_cut -> only initial L 400 cash deposit from Camisas 3D
        let cut1 = compute_caja_unica(
            &pos_sales,
            &shirt_orders,
            PeriodWindow {
                start_ms: t0 - 1000,
                end_ms: Some(t_cut),
            },
            Cents::ZERO,
            Cents::ZERO,
            Cents::ZERO,
        );
        assert_eq!(cut1.tshirt.cash, Cents(40000));
        assert_eq!(cut1.tshirt.transfer, Cents::ZERO);
        assert_eq!(cut1.combined.total_collected, Cents(40000));

        // Cut 2: after t_cut -> L 250 POS cash + L 600 Camisas 3D transfer (SAR mirror excluded!)
        let cut2 = compute_caja_unica(
            &pos_sales,
            &shirt_orders,
            PeriodWindow {
                start_ms: t_cut,
                end_ms: None,
            },
            Cents(50000), // L 500 opening cash
            Cents(10000), // L 100 cash expense
            Cents::ZERO,
        );
        assert_eq!(cut2.excluded_sar_mirrors_count, 1);
        assert_eq!(cut2.pos.cash, Cents(25000));
        assert_eq!(cut2.tshirt.transfer, Cents(60000));
        assert_eq!(cut2.combined.total_collected, Cents(85000));
        assert_eq!(cut2.net_cash_expected, Cents(65000)); // 250 + 500 - 100
    }

    #[test]
    fn inventory_reconciles_archived_snapshots_and_backorders() {
        let mut snaps = BTreeMap::new();
        snaps.insert("b-bc|negro|M".to_string(), 15);

        let moves = vec![
            StockMovement {
                id: "m1".to_string(),
                key: "b-bc|negro|M".to_string(),
                delta: -10,
                reason: "venta".to_string(),
                at: 100,
            },
            StockMovement {
                id: "m2".to_string(),
                key: "b-bc|blanco|L".to_string(),
                delta: -3,
                reason: "venta".to_string(),
                at: 101,
            },
        ];

        let summary = compute_shirt_stock(Some(&snaps), &moves, 10);
        assert_eq!(summary.balances.get("b-bc|negro|M"), Some(&5));
        assert_eq!(summary.total_positive_units, 5);
        assert_eq!(summary.negative_backorder_units, 3);
        assert_eq!(summary.low_stock_variants.len(), 1);
        assert_eq!(summary.negative_variants.len(), 1);
    }

    #[test]
    fn thermal_labels_generate_valid_zpl_and_tspl() {
        let label = ShippingLabel {
            store_name: "Creativos Gift Shop".to_string(),
            store_phone: "9999-0000".to_string(),
            folio_label: "CGS-0123".to_string(),
            date_str: "24/12/2026".to_string(),
            carrier: "Boxful".to_string(),
            tracking_number: "BXF-998877".to_string(),
            recipient_name: "María José Núñez".to_string(),
            recipient_phone: "8877-6655".to_string(),
            recipient_address: "Col. Kennedy, Bloque 4, Tegucigalpa".to_string(),
            total_units: 2,
            total_cents: Cents(70000),
            balance_cents: Cents(35000),
            notes: "Entregar en recepción".to_string(),
        };

        let zpl = build_zpl(&label, 1);
        assert!(zpl.starts_with("^XA") && zpl.contains("^XZ"));
        assert!(zpl.contains("Maria Jose Nunez"));
        assert!(zpl.contains("BXF-998877"));
        assert!(zpl.contains("COBRAR COD: L 350.00"));

        let tspl = build_tspl(&label, PaperSize::Inch4x6, 2);
        assert!(tspl.contains("SIZE 100 mm, 150 mm"));
        assert!(tspl.contains("BARCODE 40,432,\"128\""));
        assert!(tspl.contains("PRINT 2,1"));
    }
}
