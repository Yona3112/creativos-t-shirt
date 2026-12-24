use serde::{Deserialize, Serialize};
use std::io::Write;
use std::process::{Command, Stdio};
use thiserror::Error;
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "transport", rename_all = "snake_case")]
pub enum PrinterTarget {
    /// Dry run: validates and returns raw ZPL/TSPL payload without touching hardware.
    DryRun,
    /// Raw TCP socket (standard port 9100 for Zebra, Xprinter, Rollo, Rongta Ethernet/Wi-Fi).
    Tcp { host: String, port: u16 },
    /// Local OS raw spooler queue (`lp -d <queue> -o raw` on Linux/macOS).
    CupsQueue { queue_name: String },
    /// Direct raw USB device file (e.g. `/dev/usb/lp0` on Linux).
    DevicePath { path: String },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintDispatchResult {
    pub dispatched: bool,
    pub transport: String,
    pub bytes_sent: usize,
    pub message: String,
}

#[derive(Debug, Error)]
pub enum PrintError {
    #[error("Host TCP inválido: '{0}'")]
    InvalidHost(String),
    #[error("Error de conexión/escritura TCP hacia {target}: {source}")]
    TcpIo {
        target: String,
        source: std::io::Error,
    },
    #[error("Error ejecutando cola de impresión '{queue}': {detail}")]
    Spooler { queue: String, detail: String },
    #[error("Error escribiendo al dispositivo '{path}': {source}")]
    DeviceIo {
        path: String,
        source: std::io::Error,
    },
}

/// Sends raw ZPL II or TSPL bytes directly to a thermal label printer.
pub async fn dispatch_raw_thermal(
    target: &PrinterTarget,
    payload: &str,
) -> Result<PrintDispatchResult, PrintError> {
    let bytes = payload.as_bytes();
    match target {
        PrinterTarget::DryRun => Ok(PrintDispatchResult {
            dispatched: false,
            transport: "dry_run".to_string(),
            bytes_sent: bytes.len(),
            message: "Simulación exitosa (dry_run). Etiqueta lista para envío térmico.".to_string(),
        }),
        PrinterTarget::Tcp { host, port } => {
            let host = host.trim();
            if host.is_empty() || host.contains(char::is_whitespace) {
                return Err(PrintError::InvalidHost(host.to_string()));
            }
            let addr = format!("{host}:{port}");
            let mut stream = tokio::time::timeout(
                std::time::Duration::from_secs(5),
                TcpStream::connect(&addr),
            )
            .await
            .map_err(|_| PrintError::TcpIo {
                target: addr.clone(),
                source: std::io::Error::new(std::io::ErrorKind::TimedOut, "timeout conectando a impresora"),
            })?
            .map_err(|source| PrintError::TcpIo {
                target: addr.clone(),
                source,
            })?;

            stream
                .write_all(bytes)
                .await
                .map_err(|source| PrintError::TcpIo {
                    target: addr.clone(),
                    source,
                })?;
            stream.flush().await.map_err(|source| PrintError::TcpIo {
                target: addr.clone(),
                source,
            })?;

            Ok(PrintDispatchResult {
                dispatched: true,
                transport: format!("tcp://{addr}"),
                bytes_sent: bytes.len(),
                message: format!("Etiqueta enviada por red a {addr} ({} bytes).", bytes.len()),
            })
        }
        PrinterTarget::CupsQueue { queue_name } => {
            let queue = queue_name.trim().to_string();
            let raw_bytes = bytes.to_vec();
            let q_clone = queue.clone();
            tokio::task::spawn_blocking(move || -> Result<(), PrintError> {
                let mut child = Command::new("lp")
                    .args(["-d", &q_clone, "-o", "raw"])
                    .stdin(Stdio::piped())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .spawn()
                    .map_err(|e| PrintError::Spooler {
                        queue: q_clone.clone(),
                        detail: e.to_string(),
                    })?;
                if let Some(mut stdin) = child.stdin.take() {
                    stdin.write_all(&raw_bytes).map_err(|e| PrintError::Spooler {
                        queue: q_clone.clone(),
                        detail: e.to_string(),
                    })?;
                }
                let output = child.wait_with_output().map_err(|e| PrintError::Spooler {
                    queue: q_clone.clone(),
                    detail: e.to_string(),
                })?;
                if !output.status.success() {
                    return Err(PrintError::Spooler {
                        queue: q_clone,
                        detail: String::from_utf8_lossy(&output.stderr).trim().to_string(),
                    });
                }
                Ok(())
            })
            .await
            .map_err(|e| PrintError::Spooler {
                queue: queue.clone(),
                detail: e.to_string(),
            })??;

            Ok(PrintDispatchResult {
                dispatched: true,
                transport: format!("cups://{queue}"),
                bytes_sent: bytes.len(),
                message: format!("Etiqueta enviada a cola OS '{queue}' ({} bytes).", bytes.len()),
            })
        }
        PrinterTarget::DevicePath { path } => {
            let dev_path = path.trim().to_string();
            let raw_bytes = bytes.to_vec();
            let p_clone = dev_path.clone();
            tokio::task::spawn_blocking(move || -> Result<(), PrintError> {
                let mut file = std::fs::OpenOptions::new()
                    .write(true)
                    .open(&p_clone)
                    .map_err(|source| PrintError::DeviceIo {
                        path: p_clone.clone(),
                        source,
                    })?;
                file.write_all(&raw_bytes)
                    .map_err(|source| PrintError::DeviceIo {
                        path: p_clone.clone(),
                        source,
                    })?;
                file.flush().map_err(|source| PrintError::DeviceIo {
                    path: p_clone,
                    source,
                })?;
                Ok(())
            })
            .await
            .map_err(|e| PrintError::DeviceIo {
                path: dev_path.clone(),
                source: std::io::Error::other(e.to_string()),
            })??;

            Ok(PrintDispatchResult {
                dispatched: true,
                transport: format!("device://{dev_path}"),
                bytes_sent: bytes.len(),
                message: format!("Etiqueta enviada directo a '{dev_path}' ({} bytes).", bytes.len()),
            })
        }
    }
}
