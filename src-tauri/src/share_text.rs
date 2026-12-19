//! Textos, enlaces y el portapapeles entre el teléfono y la PC.
//!
//! Va con share.rs: mismo servidor, mismo token y el mismo interruptor («Compartir con el
//! teléfono»), y cada parte tiene además su propio ajuste:
//!
//!   POST /share/copy          -> el cuerpo (texto UTF-8) al portapapeles de la PC
//!   POST /share/open          -> abre en el navegador de la PC el primer enlace http(s) del cuerpo
//!   GET  /share/clipboard     -> lo copiado en la PC: { kind: "text", text, truncated } |
//!                                { kind: "image", width, height } | { kind: "private" } | { kind: "empty" }
//!   GET  /share/clipboard.png -> la imagen copiada en la PC
//!
//! Con ?reply=text responden un texto corto (lo que enseña el aviso de HTTP Shortcuts) y
//! /share/clipboard responde el texto copiado tal cual, para copiarlo en el teléfono.
//!
//! Leer el portapapeles viene apagado, y nunca se entrega lo que la app que lo copió pidió no
//! guardar (gestores de contraseñas): son los mismos formatos que mira el helper para el historial.
//! Los avisos dicen qué llegó, no el texto: el historial de avisos se guarda en disco.

use crate::notifications::now_ms;
use crate::remote::{h, respond_empty, respond_json};
use crate::share::{Share, respond_error, respond_text, wants_text};
use image::RgbaImage;
use reqwest::Url;
use serde_json::{Value, json};
use std::io::{Cursor, Read};
use std::time::Duration;
use tiny_http::{Method, Request, Response};

/// Lo más largo que se recibe o se entrega
const MAX_TEXT: usize = 256 * 1024;
const MAX_URL: usize = 32 * 1024;
/// Intentos de leer el portapapeles sin que cambie a medias
const READ_TRIES: usize = 3;

// --- Escritorio --------------------------------------------------------------------------------------

/// Lo copiado en la PC
pub enum Clip {
    Text(String),
    Image(RgbaImage),
    /// Lo copió una app que pidió no guardarlo (gestores de contraseñas)
    Private,
    /// Nada, o algo que no es texto ni imagen (archivos, formatos propios de una app...)
    Empty,
    /// Otra app lo tiene abierto, o cambió mientras se leía
    Busy,
}

/// Lo que toca el escritorio del usuario (en las pruebas se cambia por uno de mentira)
pub trait Desktop: Send + Sync {
    fn copy_text(&self, text: &str) -> Result<(), String>;
    fn open_url(&self, url: &str) -> Result<(), String>;
    fn clipboard(&self) -> Clip;
}

/// El portapapeles y el navegador de verdad
pub struct System;

impl Desktop for System {
    fn copy_text(&self, text: &str) -> Result<(), String> {
        arboard::Clipboard::new().and_then(|mut clipboard| clipboard.set_text(text)).map_err(|err| err.to_string())
    }

    fn open_url(&self, url: &str) -> Result<(), String> {
        tauri_plugin_opener::open_url(url, None::<&str>).map_err(|err| err.to_string())
    }

    fn clipboard(&self) -> Clip {
        for _ in 0..READ_TRIES {
            let before = clipboard_sequence();
            if private_clipboard() {
                return Clip::Private;
            }
            let clip = read_clipboard();
            // Si cambió mientras se leía, lo leído pudo ser de otra copia: se vuelve a mirar
            if !matches!(clip, Clip::Busy) && clipboard_sequence() == before {
                return clip;
            }
            std::thread::sleep(Duration::from_millis(60));
        }
        Clip::Busy
    }
}

fn read_clipboard() -> Clip {
    let Ok(mut clipboard) = arboard::Clipboard::new() else { return Clip::Busy };
    match clipboard.get_text() {
        Ok(text) if !text.trim().is_empty() => return Clip::Text(text),
        Err(arboard::Error::ClipboardOccupied) => return Clip::Busy,
        _ => {}
    }
    match clipboard.get_image() {
        Ok(image) => RgbaImage::from_raw(image.width as u32, image.height as u32, image.bytes.into_owned()).map_or(Clip::Empty, Clip::Image),
        Err(arboard::Error::ClipboardOccupied) => Clip::Busy,
        Err(_) => Clip::Empty,
    }
}

/// Cambia con cada copia (de cualquier app)
#[cfg(windows)]
fn clipboard_sequence() -> u32 {
    unsafe { windows::Win32::System::DataExchange::GetClipboardSequenceNumber() }
}

#[cfg(not(windows))]
fn clipboard_sequence() -> u32 {
    0
}

/// ¿Pidió la app que copió que no se guarde? Lo mismo que Excluded() en helper/ClipboardMode.cs.
/// Si no se puede saber, se trata como privado
#[cfg(windows)]
fn private_clipboard() -> bool {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW};
    use windows::Win32::System::Memory::{GlobalLock, GlobalUnlock};
    use windows::core::w;

    unsafe {
        let exclude = RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing"));
        let ignore = RegisterClipboardFormatW(w!("Clipboard Viewer Ignore"));
        let history = RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory"));
        if IsClipboardFormatAvailable(exclude).is_ok() || IsClipboardFormatAvailable(ignore).is_ok() {
            return true;
        }
        if IsClipboardFormatAvailable(history).is_err() {
            return false;
        }

        // CanIncludeInClipboardHistory: un DWORD; 0 = no incluir
        if OpenClipboard(None).is_err() {
            return true;
        }
        let excluded = match GetClipboardData(history) {
            Ok(handle) => {
                let memory = HGLOBAL(handle.0);
                let ptr = GlobalLock(memory).cast::<u32>();
                if ptr.is_null() {
                    true
                } else {
                    let value = ptr.read_unaligned();
                    let _ = GlobalUnlock(memory);
                    value == 0
                }
            }
            Err(_) => true,
        };
        let _ = CloseClipboard();
        excluded
    }
}

#[cfg(not(windows))]
fn private_clipboard() -> bool {
    false
}

// --- Texto y enlaces ---------------------------------------------------------------------------------

/// Saltos de línea de Windows (el teléfono manda \n; algunas apps de Windows no los entienden solos)
fn windows_newlines(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\n', "\r\n")
}

/// Hasta el último carácter que cabe en `max` bytes
fn clip_text(text: &str, max: usize) -> (&str, bool) {
    if text.len() <= max {
        return (text, false);
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    (&text[..end], true)
}

/// Solo http(s) y con servidor
fn web_url(raw: &str) -> Option<Url> {
    let url = Url::parse(raw).ok()?;
    let valid = matches!(url.scheme(), "http" | "https") && url.host_str().is_some_and(|host| !host.is_empty()) && url.as_str().len() <= MAX_URL;
    valid.then_some(url)
}

/// Quita lo que suele ir pegado detrás de un enlace en un texto ("mira https://x.com/a).")
fn trim_link(link: &str) -> &str {
    let mut link = link;
    loop {
        let Some(last) = link.chars().last() else { return link };
        let unbalanced = last == ')' && link.matches(')').count() > link.matches('(').count();
        if unbalanced || ".,;:!?'\"»”’>]}*".contains(last) {
            link = &link[..link.len() - last.len_utf8()];
        } else {
            return link;
        }
    }
}

/// "youtube.com/watch?v=…": sin esquema, pero con pinta de dirección
fn looks_like_address(text: &str) -> bool {
    let host = text.split(['/', '?', '#']).next().unwrap_or_default();
    let host = host.rsplit_once(':').filter(|(_, port)| port.bytes().all(|b| b.is_ascii_digit())).map_or(host, |(host, _)| host);
    let Some((_, tld)) = host.rsplit_once('.') else { return false };
    tld.len() >= 2
        && tld.chars().all(|c| c.is_alphabetic())
        && host.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '.')
        && !host.starts_with(['.', '-'])
}

/// El primer enlace http(s) del texto; si el texto entero es una dirección sin esquema, con https
pub fn find_link(text: &str) -> Option<Url> {
    let text = text.trim();
    for word in text.split_whitespace() {
        let lower = word.to_ascii_lowercase();
        let Some(start) = [lower.find("https://"), lower.find("http://")].into_iter().flatten().min() else { continue };
        if let Some(url) = web_url(trim_link(&word[start..])) {
            return Some(url);
        }
    }
    let single = trim_link(text);
    (!single.is_empty() && !single.contains(char::is_whitespace) && looks_like_address(single))
        .then(|| web_url(&format!("https://{single}")))
        .flatten()
}

/// Aviso del dock al copiar: qué llegó, no el texto (el historial de avisos se guarda en disco)
fn copied_notification(text: &str) -> Value {
    let trimmed = text.trim();
    let link = (!trimmed.contains(char::is_whitespace)).then(|| web_url(trimmed)).flatten();
    let message = match link.as_ref().and_then(Url::host_str) {
        Some(host) => format!("Enlace de {} · pégalo con Ctrl+V", host.trim_start_matches("www.")),
        None => {
            let count = trimmed.chars().count();
            format!("Texto de {count} {} · pégalo con Ctrl+V", if count == 1 { "carácter" } else { "caracteres" })
        }
    };
    json!({
        "id": uuid::Uuid::new_v4().simple().to_string(),
        "variant": "success",
        "title": "Copiado desde el teléfono",
        "source": "Teléfono",
        "message": message,
        "receivedAt": now_ms(),
        "origin": "network",
    })
}

// --- HTTP ----------------------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Route {
    Copy,
    Open,
    Clipboard,
    ClipboardImage,
}

impl Route {
    pub fn of(method: &Method, path: &str) -> Option<Self> {
        match (method, path) {
            (Method::Post, "/share/copy") => Some(Route::Copy),
            (Method::Post, "/share/open") => Some(Route::Open),
            (Method::Get, "/share/clipboard") => Some(Route::Clipboard),
            (Method::Get, "/share/clipboard.png") => Some(Route::ClipboardImage),
            _ => None,
        }
    }
}

/// Respuesta correcta: una línea con ?reply=text, si no JSON
fn reply(req: Request, line: &str, body: Value) {
    if wants_text(&req) { respond_text(req, 200, line) } else { respond_json(req, 200, body) }
}

/// El cuerpo como texto (UTF-8; lo que no lo sea se cambia por �)
fn read_text(req: &mut Request) -> Result<String, (u16, &'static str)> {
    const TOO_BIG: (u16, &str) = (413, "El texto pasa de 256 KB");
    if req.body_length().is_some_and(|len| len > MAX_TEXT) {
        return Err(TOO_BIG);
    }
    let mut bytes = Vec::new();
    req.as_reader().take(MAX_TEXT as u64 + 1).read_to_end(&mut bytes).map_err(|_| (400, "No llegó el texto completo"))?;
    if bytes.len() > MAX_TEXT {
        return Err(TOO_BIG);
    }
    let text = String::from_utf8_lossy(&bytes);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    if text.trim().is_empty() {
        return Err((400, "No llegó ningún texto"));
    }
    Ok(text.to_owned())
}

/// Atiende una ruta de texto (share.rs ya comprobó el token y el interruptor general, y la pasa en
/// su propio hilo)
pub fn handle(share: &Share, mut req: Request, route: Route) {
    let settings = share.settings();
    let desktop = share.desktop();
    match route {
        Route::Copy | Route::Open => {
            let open = route == Route::Open;
            if open && !settings.open_links {
                return respond_error(req, 403, json!({ "error": "Abrir enlaces está desactivado en la PC", "off": true }));
            }
            if !open && !settings.receive_text {
                return respond_error(req, 403, json!({ "error": "Recibir textos está desactivado en la PC", "off": true }));
            }
            let text = match read_text(&mut req) {
                Ok(text) => text,
                Err((status, error)) => return respond_error(req, status, json!({ "error": error })),
            };

            if open {
                let Some(url) = find_link(&text) else {
                    return respond_error(req, 400, json!({ "error": "No hay ningún enlace en el texto" }));
                };
                if let Err(err) = desktop.open_url(url.as_str()) {
                    eprintln!("[compartir] no se pudo abrir el enlace: {err}");
                    return respond_error(req, 500, json!({ "error": "No se pudo abrir el navegador de la PC" }));
                }
                return reply(req, "✓ Abierto en la PC", json!({ "ok": true, "url": url.as_str() }));
            }

            if let Err(err) = desktop.copy_text(&windows_newlines(&text)) {
                eprintln!("[compartir] no se pudo copiar el texto: {err}");
                return respond_error(req, 503, json!({ "error": "El portapapeles de la PC está ocupado: vuelve a intentarlo" }));
            }
            if settings.notify {
                share.notify(copied_notification(&text));
            }
            reply(req, "✓ Copiado en la PC", json!({ "ok": true }))
        }

        Route::Clipboard => {
            if !settings.read_clipboard {
                return respond_error(req, 403, json!({ "error": "Leer el portapapeles está desactivado en la PC", "off": true }));
            }
            let text = wants_text(&req);
            match desktop.clipboard() {
                Clip::Text(raw) => {
                    let raw = raw.replace("\r\n", "\n");
                    let (clipped, truncated) = clip_text(&raw, MAX_TEXT);
                    if text {
                        respond_text(req, 200, clipped)
                    } else {
                        respond_json(req, 200, json!({ "kind": "text", "text": clipped, "truncated": truncated }))
                    }
                }
                Clip::Image(_) if text => {
                    respond_error(req, 409, json!({ "error": "En la PC hay una imagen copiada: tráela desde la página del dock" }))
                }
                Clip::Image(image) => respond_json(req, 200, json!({ "kind": "image", "width": image.width(), "height": image.height() })),
                Clip::Private if text => respond_error(req, 409, json!({ "error": "Lo copiado en la PC es privado (de un gestor de contraseñas)" })),
                Clip::Private => respond_json(req, 200, json!({ "kind": "private" })),
                Clip::Empty if text => respond_error(req, 404, json!({ "error": "No hay texto copiado en la PC" })),
                Clip::Empty => respond_json(req, 200, json!({ "kind": "empty" })),
                Clip::Busy => respond_error(req, 503, json!({ "error": "El portapapeles de la PC está ocupado: vuelve a intentarlo" })),
            }
        }

        Route::ClipboardImage => {
            if !settings.read_clipboard {
                return respond_empty(req, 403);
            }
            let image = match desktop.clipboard() {
                Clip::Image(image) => image,
                Clip::Busy => return respond_empty(req, 503),
                _ => return respond_empty(req, 404),
            };
            let mut png = Cursor::new(Vec::new());
            let encoder = image::codecs::png::PngEncoder::new_with_quality(&mut png, image::codecs::png::CompressionType::Fast, image::codecs::png::FilterType::Adaptive);
            if image.write_with_encoder(encoder).is_err() {
                return respond_empty(req, 500);
            }
            let res = Response::from_data(png.into_inner())
                .with_header(h("Content-Type", "image/png"))
                .with_header(h("Cache-Control", "no-store"))
                .with_header(h("X-Content-Type-Options", "nosniff"));
            let _ = req.respond(res);
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::Mutex;

    /// Escritorio de mentira: apunta lo copiado y lo abierto, y entrega `clip`
    #[derive(Default)]
    pub struct FakeDesktop {
        pub copied: Mutex<Vec<String>>,
        pub opened: Mutex<Vec<String>>,
        pub clip: Mutex<Option<Clip>>,
    }

    impl Desktop for FakeDesktop {
        fn copy_text(&self, text: &str) -> Result<(), String> {
            self.copied.lock().unwrap().push(text.to_owned());
            Ok(())
        }

        fn open_url(&self, url: &str) -> Result<(), String> {
            self.opened.lock().unwrap().push(url.to_owned());
            Ok(())
        }

        fn clipboard(&self) -> Clip {
            match &*self.clip.lock().unwrap() {
                Some(Clip::Text(text)) => Clip::Text(text.clone()),
                Some(Clip::Image(image)) => Clip::Image(image.clone()),
                Some(Clip::Private) => Clip::Private,
                Some(Clip::Busy) => Clip::Busy,
                Some(Clip::Empty) | None => Clip::Empty,
            }
        }
    }

    /// Para poder mirar lo copiado después de dárselo a Share
    impl Desktop for std::sync::Arc<FakeDesktop> {
        fn copy_text(&self, text: &str) -> Result<(), String> {
            (**self).copy_text(text)
        }

        fn open_url(&self, url: &str) -> Result<(), String> {
            (**self).open_url(url)
        }

        fn clipboard(&self) -> Clip {
            (**self).clipboard()
        }
    }

    fn link(text: &str) -> Option<String> {
        find_link(text).map(String::from)
    }

    #[test]
    fn links() {
        assert_eq!(link("https://example.com").as_deref(), Some("https://example.com/"));
        assert_eq!(link("Mira esto: https://youtu.be/abc?t=10.").as_deref(), Some("https://youtu.be/abc?t=10"));
        assert_eq!(link("«Título de la página»\nhttps://x.com/a/b»").as_deref(), Some("https://x.com/a/b"));
        assert_eq!(link("(ver https://en.wikipedia.org/wiki/Rust_(lenguaje))").as_deref(), Some("https://en.wikipedia.org/wiki/Rust_(lenguaje)"));
        assert_eq!(link("HTTP://EXAMPLE.COM/Ruta").as_deref(), Some("http://example.com/Ruta"));
        assert_eq!(link("texto:https://a.com, otro https://b.com").as_deref(), Some("https://a.com/"));
        assert_eq!(link("youtube.com/watch?v=abc").as_deref(), Some("https://youtube.com/watch?v=abc"));
        assert_eq!(link("192.168.0.5:8080/x"), None, "sin esquema solo nombres de dominio");
        assert_eq!(link("http://192.168.0.5:8080/x").as_deref(), Some("http://192.168.0.5:8080/x"));
        // Nada que abrir
        for text in ["hola mundo", "javascript:alert(1)", "file:///C:/Windows/win.ini", "ftp://x.com", "https://", "una frase.con punto", "v1.2", "correo@x.com", ""] {
            assert_eq!(link(text), None, "{text}");
        }
        // Los espacios y comillas nunca llegan al navegador sin codificar
        assert_eq!(link("https://x.com/a\"b").as_deref(), Some("https://x.com/a%22b"));
    }

    #[test]
    fn texts() {
        assert_eq!(windows_newlines("a\nb\r\nc"), "a\r\nb\r\nc");
        assert_eq!(clip_text("añb", 2), ("a", true));
        assert_eq!(clip_text("añb", 3), ("añ", true));
        assert_eq!(clip_text("añb", 4), ("añb", false));

        let n = copied_notification("  https://www.youtube.com/watch?v=abc ");
        assert_eq!(n["title"], "Copiado desde el teléfono");
        assert_eq!(n["message"], "Enlace de youtube.com · pégalo con Ctrl+V");
        let n = copied_notification("contraseña secreta");
        assert_eq!(n["message"], "Texto de 18 caracteres · pégalo con Ctrl+V");
        assert!(!n.to_string().contains("secreta"), "el aviso no lleva el texto");
        assert_eq!(copied_notification("x")["message"], "Texto de 1 carácter · pégalo con Ctrl+V");
        assert!(n.get("share").is_none());
    }

    #[test]
    fn routes() {
        assert_eq!(Route::of(&Method::Post, "/share/copy"), Some(Route::Copy));
        assert_eq!(Route::of(&Method::Get, "/share/copy"), None);
        assert_eq!(Route::of(&Method::Get, "/share/clipboard.png"), Some(Route::ClipboardImage));
        assert_eq!(Route::of(&Method::Post, "/share/clipboard"), None);
    }

    /// Lee el portapapeles real sin escribirlo ni mostrar su contenido:
    ///   cargo test --lib share_text -- --ignored --nocapture
    #[test]
    #[ignore = "lee el portapapeles del sistema"]
    fn read_system_clipboard() {
        match System.clipboard() {
            Clip::Text(text) => println!("texto de {} caracteres", text.chars().count()),
            Clip::Image(image) => println!("imagen {}x{}", image.width(), image.height()),
            Clip::Private => println!("privado"),
            Clip::Empty => println!("vacío"),
            Clip::Busy => println!("ocupado"),
        }
    }
}
