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
    #[error("Host TCP inválido o no permitido: '{0}'")]
    InvalidHost(String),
    #[error("Cola CUPS inválida: '{0}'")]
    InvalidQueue(String),
    #[error("Ruta de dispositivo no permitida (solo /dev/usb/lp* o /dev/lp*): '{0}'")]
    InvalidDevicePath(String),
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

fn is_allowed_tcp_target(host: &str, port: u16) -> bool {
    if std::env::var("CREATIVOS_ALLOW_ANY_PRINTER_HOST").as_deref() == Ok("1") {
        return !host.is_empty() && !host.contains(char::is_whitespace);
    }
    let port_ok = (9100..=9109).contains(&port) || port == 515 || port == 631;
    if !port_ok {
        return false;
    }
    if host.eq_ignore_ascii_case("localhost") || host.to_ascii_lowercase().ends_with(".local") {
        return !host.contains(char::is_whitespace) && !host.contains('/');
    }
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        return match ip {
            std::net::IpAddr::V4(v4) => v4.is_loopback() || v4.is_private(),
            std::net::IpAddr::V6(v6) => v6.is_loopback(),
        };
    }
    false
}

fn is_valid_cups_queue(queue: &str) -> bool {
    !queue.is_empty()
        && queue.len() <= 64
        && !queue.starts_with('-')
        && queue
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
}

fn is_allowed_device_path(path: &str) -> bool {
    if path.contains("..") || path.contains('\0') {
        return false;
    }
    let suffix = path
        .strip_prefix("/dev/usb/lp")
        .or_else(|| path.strip_prefix("/dev/lp"));
    matches!(suffix, Some(rest) if !rest.is_empty() && rest.len() <= 4 && rest.chars().all(|c| c.is_ascii_digit()))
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
            if !is_allowed_tcp_target(host, *port) {
                return Err(PrintError::InvalidHost(format!("{host}:{port}")));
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
            if !is_valid_cups_queue(&queue) {
                return Err(PrintError::InvalidQueue(queue));
            }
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
            if !is_allowed_device_path(&dev_path) {
                return Err(PrintError::InvalidDevicePath(dev_path));
            }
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
                    path: p_clone.clone(),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_arbitrary_device_paths_and_flag_queues() {
        assert!(is_allowed_device_path("/dev/usb/lp0"));
        assert!(is_allowed_device_path("/dev/lp1"));
        assert!(!is_allowed_device_path("/etc/passwd"));
        assert!(!is_allowed_device_path("/dev/usb/lp0/../sda"));
        assert!(is_valid_cups_queue("Zebra_ZP450"));
        assert!(!is_valid_cups_queue("-o evil"));
        assert!(!is_valid_cups_queue("printer;rm -rf /"));
    }

    #[test]
    fn blocks_ssrf_and_non_printer_ports() {
        assert!(is_allowed_tcp_target("192.168.1.50", 9100));
        assert!(is_allowed_tcp_target("127.0.0.1", 9100));
        assert!(!is_allowed_tcp_target("169.254.169.254", 80));
        assert!(!is_allowed_tcp_target("8.8.8.8", 9100));
        assert!(!is_allowed_tcp_target("192.168.1.50", 22));
    }
}
