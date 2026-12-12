//! Calendarios suscritos (.ics), como "calendar:fetch" en main.cjs: la descarga va aquí (sin CORS
//! y con límites) y la UI solo recibe el texto. webcal:// es https:// con otro nombre.

use serde_json::{Value, json};
use std::time::Duration;

const MAX_ICS_BYTES: usize = 5 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(15);

fn fail(message: impl Into<String>) -> Value {
    json!({ "ok": false, "message": message.into() })
}

/// webcal(s)://… -> https://…; el resto, tal cual (recortado)
fn normalize(raw: &str) -> String {
    let url = raw.trim();
    let lower = url.to_ascii_lowercase();
    for prefix in ["webcals://", "webcal://"] {
        if lower.starts_with(prefix) {
            return format!("https://{}", &url[prefix.len()..]);
        }
    }
    url.to_string()
}

fn parse(raw: &str) -> Result<reqwest::Url, Value> {
    let url = reqwest::Url::parse(&normalize(raw)).map_err(|_| fail("La dirección no es válida"))?;
    if !matches!(url.scheme(), "https" | "http") {
        return Err(fail("Solo direcciones http(s) o webcal"));
    }
    Ok(url)
}

fn download_error(err: &reqwest::Error) -> Value {
    fail(if err.is_timeout() { "Tardó demasiado en responder" } else { "No se pudo descargar" })
}

/// Descarga el calendario: { ok: true, text } o { ok: false, message }
pub async fn fetch(raw: String) -> Value {
    let url = match parse(&raw) {
        Ok(url) => url,
        Err(error) => return error,
    };
    let Ok(client) = reqwest::Client::builder().timeout(TIMEOUT).build() else {
        return fail("No se pudo descargar");
    };

    let mut response = match client.get(url).send().await {
        Ok(response) => response,
        Err(err) => return download_error(&err),
    };
    if !response.status().is_success() {
        return fail(format!("El servidor respondió {}", response.status().as_u16()));
    }

    // Por trozos: un archivo enorme se corta en cuanto pasa del límite, sin bajarlo entero
    let mut body = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                body.extend_from_slice(&chunk);
                if body.len() > MAX_ICS_BYTES {
                    return fail("El calendario es demasiado grande");
                }
            }
            Ok(None) => break,
            Err(err) => return download_error(&err),
        }
    }

    // Como response.text() de fetch: siempre UTF-8
    let text = String::from_utf8_lossy(&body).into_owned();
    if !text.contains("BEGIN:VCALENDAR") {
        return fail("No es un calendario iCal (.ics)");
    }
    json!({ "ok": true, "text": text })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls() {
        assert_eq!(normalize("  webcal://example.com/a.ics "), "https://example.com/a.ics");
        assert_eq!(normalize("WEBCALS://example.com/a.ics"), "https://example.com/a.ics");
        assert_eq!(normalize("https://example.com/a.ics"), "https://example.com/a.ics");
        assert!(parse("https://example.com/a.ics").is_ok());
        assert!(parse("http://example.com/a.ics").is_ok());
        assert_eq!(parse("no es una url").unwrap_err()["message"], "La dirección no es válida");
        assert_eq!(parse("file:///C:/Windows/win.ini").unwrap_err()["message"], "Solo direcciones http(s) o webcal");
        assert_eq!(parse("ftp://example.com/a.ics").unwrap_err()["message"], "Solo direcciones http(s) o webcal");
    }

    /// Descargas reales (calendario público de festivos):
    ///   cargo test --lib calendar -- --ignored --nocapture
    #[test]
    #[ignore = "descarga de internet"]
    fn real_downloads() {
        let get = |url: &str| tauri::async_runtime::block_on(fetch(url.to_string()));

        let holidays = get("webcal://calendar.google.com/calendar/ical/es.mexican%23holiday%40group.v.calendar.google.com/public/basic.ics");
        assert_eq!(holidays["ok"], true, "{holidays}");
        let text = holidays["text"].as_str().unwrap();
        println!("festivos: {} bytes, {} eventos", text.len(), text.matches("BEGIN:VEVENT").count());

        let page = get("https://www.google.com/");
        assert_eq!(page["message"], "No es un calendario iCal (.ics)", "{page}");

        let missing = get("https://calendar.google.com/calendar/ical/no-existe-mydock%40group.v.calendar.google.com/public/basic.ics");
        assert_eq!(missing["ok"], false);
        println!("inexistente: {}", missing["message"]);
    }
}
