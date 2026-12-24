# 🦀 Creativos Gift Shop — Arquitectura Empresarial en Rust

Workspace modular en **Rust (Edition 2024, `#![forbid(unsafe_code)]`)** diseñado para complementar la PWA web de iPhone/navegador con un núcleo empresarial de alta velocidad, cero errores de redondeo decimal y control nativo de hardware.

## Estructura Modular del Workspace

```text
rust/
├── Cargo.toml                  # Workspace Cargo
└── crates/
    ├── creativos-core/         # Biblioteca pura de dominio (reusable en servidor, CLI, Tauri y WASM)
    │   └── src/
    │       ├── money.rs        # Aritmética exacta en centavos (i64), formato Lempira (L 1,250.50)
    │       ├── sar.rs          # Motor Fiscal SAR Honduras (CAI, rangos, ISV 15%) + Recibo Sin Serie (T-XXXXXX)
    │       ├── caja_unica.rs   # Caja Única (POS + Camisas 3D, balancePaidAt, anti-doble conteo SAR)
    │       ├── inventory.rs    # Kardex / stock con soporte de archivado snapshotBalances (1 MiB)
    │       └── labels.rs       # Generador térmico 4×6" / 4×4" / 80mm en ZPL II y TSPL con Code 128
    └── creativos-server/       # Binario nativo Axum + Firebase Firestore + Print Bridge + MCP 2.1
        └── src/
            ├── firestore.rs    # Conector REST a Firebase Firestore con OAuth2 RS256 Service Account
            ├── printer.rs      # Puente térmico nativo (TCP :9100, cola CUPS/OS raw, USB raw, dry_run)
            ├── mcp.rs          # Servidor MCP 2.1 JSON-RPC 2.0 (HTTP /mcp y --stdio)
            └── main.rs         # API REST v1 + autenticación Bearer constante + logs tracing
```

## Compilar y Probar

```bash
cd rust
cargo test --workspace
cargo clippy --workspace --all-targets
cargo build --release
```

## Ejecutar el Servidor Nativo (API + Impresora Térmica + MCP)

```bash
export CREATIVOS_MCP_TOKEN="tu-token-seguro"
export FIREBASE_SERVICE_ACCOUNT_PATH="/ruta/a/service-account.json"
./target/release/creativos-server
```

### Modo MCP `stdio` (Claude Desktop / Cursor / Agentes)

```bash
FIREBASE_SERVICE_ACCOUNT_PATH="/ruta/a/service-account.json" \
  ./target/release/creativos-server --stdio
```

## Endpoints Principales (`http://127.0.0.1:8787`)

- `GET  /health` — Estado del servidor y conexión Firestore.
- `GET  /api/v1/summary` — Resumen en vivo unificado (Caja Única, stock Camisas 3D, estado CAI SAR).
- `POST /api/v1/caja-unica` — Cálculo exacto en centavos de corte de caja unificado.
- `POST /api/v1/sar/validate` — Validación SAR Honduras o Recibo Sin Serie Fiscal.
- `POST /api/v1/labels/preview` — Genera comandos ZPL II / TSPL 4×6".
- `POST /api/v1/labels/print` — Envía la etiqueta directo a impresora térmica por red (`tcp`, puerto `9100`), cola del sistema (`cups_queue`) o USB raw (`device_path`).
- `POST /mcp` — Gateway JSON-RPC 2.0 MCP 2.1 protegido con `Authorization: Bearer <token>`.

## Extensibilidad a Futuro

Al estar toda la lógica contable, fiscal y térmica aislada en `creativos-core`:
- Puedes compilar `creativos-core` a **WebAssembly (`wasm32-unknown-unknown`)** para compartir las mismas reglas exactas con el navegador.
- Puedes envolver tu interfaz actual en **Tauri** (app de escritorio Windows/Mac) importando `creativos-core` + `printer.rs` directamente.
- Nuevos módulos (facturación electrónica, webhooks de WhatsApp/Boxful, multi-sucursal) se añaden como nuevos crates dentro de `rust/crates/` sin romper nada existente.
