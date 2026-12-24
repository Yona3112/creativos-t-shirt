use chrono::{DateTime, Utc};
use creativos_core::{
    caja_unica::{PosPaymentSplit, PosSaleRecord, ShirtOrderRecord},
    inventory::StockMovement,
    money::Cents,
    sar::SarConfig,
};
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::sync::Arc;
use thiserror::Error;
use tokio::sync::RwLock;

#[derive(Debug, Error)]
pub enum FirestoreError {
    #[error("Credenciales Firebase Service Account no configuradas (FIREBASE_SERVICE_ACCOUNT_ / FIREBASE_SERVICE_ACCOUNT_PATH)")]
    MissingCredentials,
    #[error("Error firmando JWT RS256: {0}")]
    Jwt(#[from] jsonwebtoken::errors::Error),
    #[error("Error HTTP con Google/Firestore: {0}")]
    Http(#[from] reqwest::Error),
    #[error("Firestore respondió HTTP {status}: {body}")]
    Api { status: u16, body: String },
}

#[derive(Debug, Clone, Deserialize)]
struct ServiceAccount {
    project_id: String,
    client_email: String,
    private_key: String,
}

#[derive(Debug, Serialize)]
struct JwtClaims<'a> {
    iss: &'a str,
    scope: &'a str,
    aud: &'a str,
    iat: i64,
    exp: i64,
}

#[derive(Debug, Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: i64,
}

#[derive(Debug, Clone)]
struct CachedToken {
    access_token: String,
    expires_at_epoch: i64,
}

#[derive(Clone)]
pub struct FirestoreClient {
    http: Client,
    sa: Option<ServiceAccount>,
    token_cache: Arc<RwLock<Option<CachedToken>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveSnapshot {
    pub project_id: String,
    pub pos_products_count: usize,
    pub pos_categories: Vec<Value>,
    pub pos_sales: Vec<PosSaleRecord>,
    pub shirt_orders: Vec<ShirtOrderRecord>,
    pub shirt_raw_orders: Vec<Value>,
    pub shirt_movements: Vec<StockMovement>,
    pub shirt_snapshot_balances: BTreeMap<String, i64>,
    pub sar_config: Option<SarConfig>,
}

impl FirestoreClient {
    pub fn from_env() -> Self {
        let sa = load_service_account_from_env();
        Self {
            http: Client::builder()
                .timeout(std::time::Duration::from_secs(20))
                .build()
                .unwrap_or_else(|_| Client::new()),
            sa,
            token_cache: Arc::new(RwLock::new(None)),
        }
    }

    pub fn is_configured(&self) -> bool {
        self.sa.is_some()
    }

    pub fn project_id(&self) -> Option<&str> {
        self.sa.as_ref().map(|s| s.project_id.as_str())
    }

    async fn access_token(&self) -> Result<(String, String), FirestoreError> {
        let sa = self.sa.as_ref().ok_or(FirestoreError::MissingCredentials)?;
        let now = Utc::now().timestamp();

        {
            let guard = self.token_cache.read().await;
            if let Some(cached) = guard.as_ref()
                && cached.expires_at_epoch > now + 60
            {
                return Ok((sa.project_id.clone(), cached.access_token.clone()));
            }
        }

        let claims = JwtClaims {
            iss: &sa.client_email,
            scope: "https://www.googleapis.com/auth/datastore",
            aud: "https://oauth2.googleapis.com/token",
            iat: now,
            exp: now + 3600,
        };
        let key = EncodingKey::from_rsa_pem(sa.private_key.as_bytes())?;
        let assertion = encode(&Header::new(Algorithm::RS256), &claims, &key)?;

        let resp = self
            .http
            .post("https://oauth2.googleapis.com/token")
            .form(&[
                ("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"),
                ("assertion", assertion.as_str()),
            ])
            .send()
            .await?;

        let status = resp.status();
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(FirestoreError::Api {
                status: status.as_u16(),
                body,
            });
        }
        let parsed: TokenResponse = resp.json().await?;
        let mut guard = self.token_cache.write().await;
        *guard = Some(CachedToken {
            access_token: parsed.access_token.clone(),
            expires_at_epoch: now + parsed.expires_in,
        });
        Ok((sa.project_id.clone(), parsed.access_token))
    }

    pub async fn get_doc(&self, doc_path: &str) -> Result<Option<Value>, FirestoreError> {
        let (project, token) = self.access_token().await?;
        let url = format!(
            "https://firestore.googleapis.com/v1/projects/{project}/databases/(default)/documents/{doc_path}"
        );
        let resp = self.http.get(&url).bearer_auth(&token).send().await?;
        if resp.status().as_u16() == 404 {
            return Ok(None);
        }
        let status = resp.status();
        if !status.is_success() {
            return Err(FirestoreError::Api {
                status: status.as_u16(),
                body: resp.text().await.unwrap_or_default(),
            });
        }
        let raw: Value = resp.json().await?;
        Ok(Some(decode_firestore_document(&raw)))
    }

    pub async fn list_collection(
        &self,
        collection: &str,
        page_size: usize,
    ) -> Result<Vec<Value>, FirestoreError> {
        let (project, token) = self.access_token().await?;
        let mut docs = Vec::new();
        let mut next_token: Option<String> = None;

        loop {
            let mut url = format!(
                "https://firestore.googleapis.com/v1/projects/{project}/databases/(default)/documents/{collection}?pageSize={page_size}"
            );
            if let Some(pt) = &next_token {
                url.push_str("&pageToken=");
                url.push_str(pt);
            }
            let resp = self.http.get(&url).bearer_auth(&token).send().await?;
            let status = resp.status();
            if !status.is_success() {
                return Err(FirestoreError::Api {
                    status: status.as_u16(),
                    body: resp.text().await.unwrap_or_default(),
                });
            }
            let raw: Value = resp.json().await?;
            if let Some(arr) = raw.get("documents").and_then(Value::as_array) {
                for item in arr {
                    docs.push(decode_firestore_document(item));
                }
            }
            next_token = raw
                .get("nextPageToken")
                .and_then(Value::as_str)
                .map(ToString::to_string);
            if next_token.is_none() || docs.len() >= 1500 {
                break;
            }
        }
        Ok(docs)
    }

    /// Loads a unified live snapshot of Gift POS + Camisas 3D directly from Firestore.
    pub async fn load_live_snapshot(&self) -> Result<LiveSnapshot, FirestoreError> {
        let project_id = self
            .project_id()
            .ok_or(FirestoreError::MissingCredentials)?
            .to_string();

        let (sales_res, products_res, categories_res, settings_res, app_state_res) = tokio::join!(
            self.list_collection("pos_sales", 300),
            self.list_collection("pos_products", 300),
            self.list_collection("pos_categories", 200),
            self.get_doc("pos_settings/main"),
            self.get_doc("cgs_sync/app_state"),
        );

        let raw_sales = sales_res?;
        let raw_products = products_res?;
        let pos_categories = categories_res?;
        let settings_doc = settings_res?;
        let app_state_doc = app_state_res?;

        let pos_sales = raw_sales.iter().map(parse_pos_sale).collect();

        let sar_config = settings_doc.as_ref().map(|d| SarConfig {
            cai: str_field(d, "cai"),
            billing_range_start: str_field(d, "billingRangeStart"),
            billing_range_end: str_field(d, "billingRangeEnd"),
            billing_deadline: str_field(d, "billingDeadline"),
            current_invoice_number: num_field_u64(d, "currentInvoiceNumber").max(1),
        });

        let payload = app_state_doc.as_ref().and_then(|d| d.get("payload"));
        let shirt_raw_orders = payload
            .and_then(|p| p.get("orders"))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let shirt_orders = shirt_raw_orders.iter().map(parse_shirt_order).collect();

        let shirt_movements = payload
            .and_then(|p| p.get("movements"))
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .map(|m| StockMovement {
                        id: str_field(m, "id"),
                        key: str_field(m, "key"),
                        delta: num_field_i64(m, "delta"),
                        reason: str_field(m, "reason"),
                        at: num_field_i64(m, "at"),
                    })
                    .collect()
            })
            .unwrap_or_default();

        let mut shirt_snapshot_balances = BTreeMap::new();
        if let Some(obj) = payload
            .and_then(|p| p.get("snapshotBalances"))
            .and_then(Value::as_object)
        {
            for (k, v) in obj {
                if let Some(n) = v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)) {
                    shirt_snapshot_balances.insert(k.clone(), n);
                }
            }
        }

        Ok(LiveSnapshot {
            project_id,
            pos_products_count: raw_products.len(),
            pos_categories,
            pos_sales,
            shirt_orders,
            shirt_raw_orders,
            shirt_movements,
            shirt_snapshot_balances,
            sar_config,
        })
    }
}

fn load_service_account_from_env() -> Option<ServiceAccount> {
    if let Ok(path) = std::env::var("FIREBASE_SERVICE_ACCOUNT_PATH")
        && let Ok(raw) = std::fs::read_to_string(path.trim())
        && let Ok(sa) = serde_json::from_str::<ServiceAccount>(&raw)
        && !sa.client_email.is_empty()
        && sa.private_key.contains("PRIVATE KEY")
    {
        return Some(sa);
    }
    for var_name in [
        "FIREBASE_SERVICE_ACCOUNT_",
        "FIREBASE_SERVICE_ACCOUNT",
        "GOOGLE_SERVICE_ACCOUNT_JSON",
    ] {
        if let Ok(raw) = std::env::var(var_name)
            && let Ok(sa) = serde_json::from_str::<ServiceAccount>(raw.trim())
            && !sa.client_email.is_empty()
            && sa.private_key.contains("PRIVATE KEY")
        {
            return Some(sa);
        }
    }
    None
}

fn decode_firestore_document(doc: &Value) -> Value {
    let mut map = Map::new();
    if let Some(name) = doc.get("name").and_then(Value::as_str)
        && let Some(id) = name.rsplit('/').next()
    {
        map.insert("_docId".to_string(), Value::String(id.to_string()));
    }
    if let Some(fields) = doc.get("fields").and_then(Value::as_object) {
        for (k, v) in fields {
            map.insert(k.clone(), decode_firestore_value(v));
        }
    }
    Value::Object(map)
}

fn decode_firestore_value(v: &Value) -> Value {
    let Some(obj) = v.as_object() else {
        return Value::Null;
    };
    if let Some(s) = obj.get("stringValue") {
        return s.clone();
    }
    if let Some(b) = obj.get("booleanValue") {
        return b.clone();
    }
    if let Some(i) = obj.get("integerValue") {
        if let Some(n) = i.as_str().and_then(|s| s.parse::<i64>().ok()) {
            return Value::Number(n.into());
        }
        return i.clone();
    }
    if let Some(d) = obj.get("doubleValue") {
        return d.clone();
    }
    if let Some(ts) = obj.get("timestampValue") {
        return ts.clone();
    }
    if obj.contains_key("nullValue") {
        return Value::Null;
    }
    if let Some(arr) = obj.get("arrayValue").and_then(|a| a.get("values")).and_then(Value::as_array) {
        return Value::Array(arr.iter().map(decode_firestore_value).collect());
    }
    if let Some(fields) = obj.get("mapValue").and_then(|m| m.get("fields")).and_then(Value::as_object) {
        let mut out = Map::new();
        for (k, val) in fields {
            out.insert(k.clone(), decode_firestore_value(val));
        }
        return Value::Object(out);
    }
    Value::Null
}

fn str_field(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn opt_str_field(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

fn num_field_f64(v: &Value, key: &str) -> f64 {
    v.get(key)
        .and_then(|x| x.as_f64().or_else(|| x.as_i64().map(|i| i as f64)))
        .unwrap_or(0.0)
}

fn num_field_i64(v: &Value, key: &str) -> i64 {
    v.get(key)
        .and_then(|x| x.as_i64().or_else(|| x.as_f64().map(|f| f.round() as i64)))
        .unwrap_or(0)
}

fn num_field_u64(v: &Value, key: &str) -> u64 {
    num_field_i64(v, key).max(0) as u64
}

fn parse_iso_or_ms(v: Option<&Value>) -> i64 {
    let Some(val) = v else {
        return 0;
    };
    if let Some(n) = val.as_i64() {
        return n;
    }
    if let Some(f) = val.as_f64() {
        return f as i64;
    }
    if let Some(s) = val.as_str()
        && let Ok(dt) = DateTime::parse_from_rfc3339(s)
    {
        return dt.timestamp_millis();
    }
    0
}

fn parse_pos_sale(v: &Value) -> PosSaleRecord {
    let payment_details = v.get("paymentDetails").and_then(Value::as_object).map(|pd| {
        let p = Value::Object(pd.clone());
        PosPaymentSplit {
            cash: Cents::from_lempiras(num_field_f64(&p, "cash")),
            card: Cents::from_lempiras(num_field_f64(&p, "card")),
            transfer: Cents::from_lempiras(num_field_f64(&p, "transfer")),
            credit: Cents::from_lempiras(num_field_f64(&p, "credit")),
        }
    });

    PosSaleRecord {
        id: opt_str_field(v, "id")
            .or_else(|| opt_str_field(v, "_docId"))
            .unwrap_or_default(),
        date_ms: parse_iso_or_ms(v.get("date").or_else(|| v.get("createdAt"))),
        total: Cents::from_lempiras(num_field_f64(v, "total")),
        status: opt_str_field(v, "status").unwrap_or_else(|| "active".to_string()),
        payment_method: opt_str_field(v, "paymentMethod").unwrap_or_else(|| "Efectivo".to_string()),
        is_order: v.get("isOrder").and_then(Value::as_bool).unwrap_or(false),
        deposit: Cents::from_lempiras(num_field_f64(v, "deposit")),
        payment_details,
        balance_payment_date_ms: v
            .get("balancePaymentDate")
            .map(|x| parse_iso_or_ms(Some(x)))
            .filter(|&ms| ms > 0),
        balance_paid: Cents::from_lempiras(num_field_f64(v, "balancePaid")),
        balance_payment_method: opt_str_field(v, "balancePaymentMethod"),
        original_quote_id: opt_str_field(v, "originalQuoteId"),
    }
}

fn parse_shirt_order(v: &Value) -> ShirtOrderRecord {
    ShirtOrderRecord {
        id: str_field(v, "id"),
        created_at_ms: num_field_i64(v, "createdAt"),
        status: str_field(v, "status"),
        deleted: v.get("deleted").and_then(Value::as_bool).unwrap_or(false),
        // Camisas 3D stores amounts directly in centavos (e.g. 35000 = L 350.00)
        total: Cents(num_field_i64(v, "total")),
        deposit: Cents(num_field_i64(v, "deposit")),
        payment_method: opt_str_field(v, "paymentMethod"),
        initial_payment_method: opt_str_field(v, "initialPaymentMethod"),
        balance_paid_at_ms: v
            .get("balancePaidAt")
            .map(|x| parse_iso_or_ms(Some(x)))
            .filter(|&ms| ms > 0),
        balance_paid_amount: Cents(num_field_i64(v, "balancePaidAmount")),
        balance_payment_method: opt_str_field(v, "balancePaymentMethod"),
    }
}
