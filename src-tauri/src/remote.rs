//! Servidor de la red local para el teléfono: avisos, imágenes, textos y portapapeles.
//!
//!   POST http://<ip-de-la-pc>:47200/notify
//!   Headers: Content-Type: application/json
//!            Authorization: Bearer <token>      (no hace falta desde la propia PC)
//!   Body:    { "title": "...", "message": "...", "source": "...", "variant": "success" }
//!
//!   GET  http://<ip-de-la-pc>:47200/?token=<token>   -> página para el teléfono (imágenes, texto y avisos)
//!   /share...                                         -> compartir (share.rs y share_text.rs; token siempre)
//!   /deck...                                          -> botones del teléfono (deck.rs; token siempre)
//!   /hue                                              -> la luz Hue a través de la PC (hue.rs; token siempre)
//!
//! Escucha en todas las interfaces para que el teléfono llegue por la IP de la PC, pero solo
//! acepta IPs de la red local.
//!
//! Configuración › Teléfono lo muestra (Remote::info: dirección, token y si hay regla en el
//! firewall de Windows), cambia el token y crea la regla del firewall (pide permiso de
//! administrador): sin ella, Windows bloquea lo que llega del teléfono.

use crate::notifications::normalize;
use crate::paths;
use crate::deck::{self, Deck};
use crate::hue::{self, Hue};
use crate::share::{self, Share};
use base64::Engine;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::Read;
use std::net::{IpAddr, UdpSocket};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, LazyLock, Mutex, RwLock};
use std::time::{Duration, Instant};
use tiny_http::{Header, Method, Request, Response, Server};

const PORT: u16 = 47200;
/// Regla de entrada del firewall de Windows que crea "Permitir en el firewall"
const FIREWALL_RULE: &str = "My Dock - notificaciones del telefono";
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const MAX_BODY: u64 = 10 * 1024;
// Límite por IP remota: N avisos por ventana de tiempo
const RATE_LIMIT: u32 = 20;
const RATE_WINDOW: Duration = Duration::from_secs(10);

// Página para el teléfono: archivos, textos, enlaces, portapapeles, botones y avisos. Los estilos
// de la botonera (deck-themes.css) los comparte con Configuración: van dentro de la página
static REMOTE_PAGE: LazyLock<String> =
    LazyLock::new(|| include_str!("remote-page.html").replacen("/* deck-themes.css */", include_str!("deck-themes.css"), 1));
/// Qué hacer con un aviso aceptado (en la app: enviarlo a la UI)
type OnNotification = Arc<dyn Fn(Value) + Send + Sync>;

const PAGE_CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'";

// --- Seguridad -----------------------------------------------------------------------------------

/// Rangos privados / de red local (RFC 1918, link-local, ULA) y loopback
fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_private(IpAddr::V4(v4)),
            None => {
                let first = v6.segments()[0];
                v6.is_loopback() || first & 0xffc0 == 0xfe80 || first & 0xfe00 == 0xfc00
            }
        },
    }
}

fn is_loopback(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(v6.is_loopback(), |v4| v4.is_loopback()),
        IpAddr::V4(v4) => v4.is_loopback(),
    }
}

/// HMAC-SHA256 (RFC 2104)
fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    let mut block = [0u8; 64];
    if key.len() > 64 {
        block[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let pad = |byte: u8| block.map(|b| b ^ byte);
    let inner = Sha256::new().chain_update(pad(0x36)).chain_update(message).finalize();
    let outer = Sha256::new().chain_update(pad(0x5c)).chain_update(inner).finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&outer);
    out
}

/// Lo que responde /hello: prueba que esta PC sabe el token sin enseñarlo. Lleva la IP de la PC
/// para que otro equipo no pueda pasarle al teléfono la respuesta de esta (y quedarse los avisos)
fn hello_proof(token: &str, nonce: &str, ip: &str) -> String {
    hmac_sha256(token.as_bytes(), format!("my-dock-hello:{nonce}:{ip}").as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// Comparación en tiempo constante (como crypto.timingSafeEqual)
pub(crate) fn safe_eq(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// 16 bytes aleatorios en base64url, como crypto.randomBytes en Node
pub(crate) fn new_token() -> String {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).expect("generador aleatorio del sistema");
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn save_token(file: &Path, token: &str) {
    let json = serde_json::to_string_pretty(&json!({ "token": token })).unwrap();
    if let Err(err) = paths::write_atomic(file, &json) {
        eprintln!("[notificaciones] no se pudo guardar el token remoto: {err}");
    }
}

/// Token persistente; se genera la primera vez
fn load_token(file: &Path) -> String {
    let saved = std::fs::read_to_string(file)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|v| v["token"].as_str().map(str::to_owned))
        .filter(|t| t.len() >= 16);
    if let Some(token) = saved {
        return token;
    }
    let token = new_token();
    save_token(file, &token);
    token
}

// --- Firewall de Windows ---------------------------------------------------------------------------

/// ¿Existe ya la regla de entrada? None si netsh no responde
fn firewall_rule_exists() -> Option<bool> {
    let status = Command::new("netsh")
        .args(["advfirewall", "firewall", "show", "rule", &format!("name={FIREWALL_RULE}")])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .ok()?;
    // netsh sale con 1 si ninguna regla coincide
    Some(status.success())
}

/// Crea la regla (TCP PORT, redes privadas) con netsh como administrador: Windows muestra su
/// aviso de permisos. Bloquea hasta que netsh termina
fn add_firewall_rule() -> Result<(), String> {
    use windows::Win32::Foundation::{CloseHandle, ERROR_CANCELLED};
    use windows::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject};
    use windows::Win32::UI::Shell::{SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW};
    use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;
    use windows::core::{HSTRING, PCWSTR, w};

    let params = HSTRING::from(format!(
        "advfirewall firewall add rule name=\"{FIREWALL_RULE}\" dir=in action=allow protocol=TCP localport={PORT} profile=private"
    ));
    let file = HSTRING::from("netsh.exe");
    let mut info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(file.as_ptr()),
        lpParameters: PCWSTR(params.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };
    if let Err(err) = unsafe { ShellExecuteExW(&mut info) } {
        return Err(if err.code() == ERROR_CANCELLED.to_hresult() {
            "Cancelaste el permiso de administrador".into()
        } else {
            format!("No se pudo abrir netsh: {}", err.message())
        });
    }
    if info.hProcess.is_invalid() {
        return Err("No se pudo seguir a netsh".into());
    }
    let mut code = 1u32;
    unsafe {
        WaitForSingleObject(info.hProcess, 30_000);
        let _ = GetExitCodeProcess(info.hProcess, &mut code);
        let _ = CloseHandle(info.hProcess);
    }
    if code == 0 { Ok(()) } else { Err(format!("netsh no pudo crear la regla (código {code})")) }
}

pub(crate) fn header<'a>(req: &'a Request, name: &str) -> Option<&'a str> {
    req.headers().iter().find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(name)).map(|h| h.value.as_str())
}

pub(crate) fn query_param<'a>(url: &'a str, name: &str) -> Option<&'a str> {
    // El token es base64url: no necesita decodificación de porcentajes
    url.split_once('?')?.1.split('&').find_map(|pair| pair.strip_prefix(name)?.strip_prefix('='))
}

/// Lee el token de `Authorization: Bearer`, `X-Dock-Token` o `?token=`
pub(crate) fn read_token(req: &Request) -> String {
    if let Some(auth) = header(req, "Authorization") {
        if auth.len() > 7 && auth[..7].eq_ignore_ascii_case("bearer ") {
            return auth[7..].trim().to_owned();
        }
    }
    header(req, "X-Dock-Token").or_else(|| query_param(req.url(), "token")).unwrap_or("").to_owned()
}

#[derive(Default)]
struct RateLimiter(HashMap<IpAddr, (u32, Instant)>);

impl RateLimiter {
    fn allow(&mut self, ip: IpAddr) -> bool {
        let now = Instant::now();
        self.0.retain(|_, (_, reset_at)| *reset_at > now);
        let entry = self.0.entry(ip).or_insert((0, now + RATE_WINDOW));
        entry.0 += 1;
        entry.0 <= RATE_LIMIT
    }
}

// --- Respuestas ------------------------------------------------------------------------------------

pub(crate) fn h(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).unwrap()
}

pub(crate) fn respond_json(req: Request, status: u16, body: Value) {
    let res = Response::from_string(body.to_string()).with_status_code(status).with_header(h("Content-Type", "application/json"));
    let _ = req.respond(res);
}

pub(crate) fn respond_empty(req: Request, status: u16) {
    let _ = req.respond(Response::empty(status));
}

// --- Servidor ------------------------------------------------------------------------------------

/// IPv4 de la PC en la red local (la de la ruta por defecto), para mostrar la URL del teléfono.
/// connect() en UDP no envía nada: solo elige la interfaz.
fn local_address() -> Option<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    (is_private(ip) && !ip.is_loopback()).then_some(ip)
}

/// El servidor en marcha, para Configuración
pub struct Remote {
    file: PathBuf,
    token: RwLock<String>,
    /// None mientras arranca; Err con el motivo si no pudo escuchar (p. ej. el puerto ocupado)
    listening: Mutex<Option<Result<(), String>>>,
}

impl Remote {
    /// { listening, error, port, address, token, firewall } (firewall: true/false, null si no se
    /// pudo comprobar). Lanza netsh: no llamarlo desde el hilo principal
    pub fn info(&self) -> Value {
        let (listening, error) = match &*self.listening.lock().unwrap() {
            Some(Ok(())) => (true, None),
            Some(Err(err)) => (false, Some(err.clone())),
            None => (false, None),
        };
        json!({
            "listening": listening,
            "error": error,
            "port": PORT,
            "address": local_address().map(|ip| ip.to_string()),
            "token": *self.token.read().unwrap(),
            "firewall": firewall_rule_exists(),
        })
    }

    /// Token nuevo: los dispositivos que tenían el anterior dejan de poder enviar
    pub fn regenerate_token(&self) {
        let token = new_token();
        save_token(&self.file, &token);
        *self.token.write().unwrap() = token;
    }

    /// Crea la regla del firewall si no existe (pide permiso de administrador)
    pub fn allow_firewall(&self) -> Result<(), String> {
        if firewall_rule_exists() == Some(true) {
            return Ok(());
        }
        add_firewall_rule()
    }
}

pub fn start(
    app_data: &Path,
    share: Arc<Share>,
    deck: Arc<Deck>,
    hue: Arc<Hue>,
    on_notification: impl Fn(Value) + Send + Sync + 'static,
) -> Arc<Remote> {
    let file = paths::data_file(app_data, "remote-notifications.json");
    let remote = Arc::new(Remote { token: RwLock::new(load_token(&file)), file, listening: Mutex::new(None) });
    let on_notification: OnNotification = Arc::new(on_notification);

    let shared = Arc::clone(&remote);
    std::thread::spawn(move || {
        let server = match Server::http(("0.0.0.0", PORT)) {
            Ok(server) => server,
            Err(err) => {
                eprintln!("[notificaciones] servidor de la red local en el puerto {PORT}: {err}");
                let reason = if err.downcast_ref::<std::io::Error>().is_some_and(|e| e.kind() == std::io::ErrorKind::AddrInUse) {
                    format!("El puerto {PORT} está ocupado: ¿hay otra copia del dock abierta?")
                } else {
                    format!("No se pudo abrir el puerto {PORT}: {err}")
                };
                *shared.listening.lock().unwrap() = Some(Err(reason));
                return;
            }
        };
        *shared.listening.lock().unwrap() = Some(Ok(()));
        println!("[notificaciones] http://127.0.0.1:{PORT}/notify (local, sin token)");
        if let Some(ip) = local_address() {
            println!("[notificaciones] desde el teléfono: http://{ip}:{PORT}/ (el token está en Configuración › Teléfono)");
        }

        serve(&server, &shared.token, &share, &deck, &hue, &on_notification);
    });
    remote
}

fn serve(server: &Server, token: &RwLock<String>, share: &Arc<Share>, deck: &Arc<Deck>, hue: &Arc<Hue>, on_notification: &OnNotification) {
    let mut limiter = RateLimiter::default();
    for req in server.incoming_requests() {
        let token = token.read().unwrap().clone();
        handle(on_notification, share, deck, hue, &token, &mut limiter, req);
    }
}

fn handle(
    on_notification: &OnNotification,
    share: &Arc<Share>,
    deck: &Arc<Deck>,
    hue: &Arc<Hue>,
    token: &str,
    limiter: &mut RateLimiter,
    req: Request,
) {
    let Some(remote) = req.remote_addr().map(|a| a.ip()) else { return };

    // 1) Solo red local
    if !is_private(remote) {
        return respond_empty(req, 403);
    }

    let path = req.url().split('?').next().unwrap_or("/").to_owned();
    let path = path.as_str();

    // 2) Página para el teléfono (el token lo pide la propia página al enviar)
    if *req.method() == Method::Get && path == "/" {
        let res = Response::from_string(REMOTE_PAGE.as_str())
            .with_header(h("Content-Type", "text/html; charset=utf-8"))
            .with_header(h("Cache-Control", "no-store"))
            .with_header(h("Referrer-Policy", "no-referrer"))
            .with_header(h("Content-Security-Policy", PAGE_CSP));
        let _ = req.respond(res);
        return;
    }

    // 2b) El teléfono busca la PC por la red si cambió su IP (la app prueba las de su red): sin
    //     token, pero sin darlo; responde con la prueba de que lo sabe (`hello_proof`)
    if *req.method() == Method::Get && path == "/hello" {
        if !limiter.allow(remote) {
            return respond_empty(req, 429);
        }
        let nonce = query_param(req.url(), "nonce").unwrap_or("");
        if !(16..=64).contains(&nonce.len()) || !nonce.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
            return respond_json(req, 400, json!({ "error": "Falta nonce (16 a 64 letras o números)" }));
        }
        let ip = local_address().map(|ip| ip.to_string()).unwrap_or_default();
        let proof = hello_proof(token, nonce, &ip);
        return respond_json(req, 200, json!({ "app": "my-dock", "ip": ip, "port": PORT, "proof": proof }));
    }

    // 3) Compartir (imágenes, textos, portapapeles): con token siempre, también desde la propia PC
    //    (sin él, una web abierta en la PC podría escribir archivos o el portapapeles con un POST
    //    que no pasa por CORS)
    if path == "/share" || path.starts_with("/share/") {
        if !safe_eq(&read_token(&req), token) {
            return share::respond_error(req, 401, json!({ "error": "Token inválido: vuelve a escanear el código QR del dock" }));
        }
        return share::route(share, req, path, token);
    }

    // 4) Botones del teléfono: también con token siempre (pulsan teclas en la PC)
    if path == "/deck" || path.starts_with("/deck/") {
        if !safe_eq(&read_token(&req), token) {
            return share::respond_error(req, 401, json!({ "error": "Token inválido: vuelve a escanear el código QR del dock" }));
        }
        return deck::route(deck, req, path);
    }

    // 5) La luz Hue: también con token siempre (enciende y apaga la luz de la habitación)
    if path == "/hue" || path.starts_with("/hue/") {
        if !safe_eq(&read_token(&req), token) {
            return share::respond_error(req, 401, json!({ "error": "Token inválido: vuelve a escanear el código QR del dock" }));
        }
        return hue::route(hue, req, path);
    }

    if *req.method() != Method::Post || path != "/notify" {
        return respond_empty(req, 404);
    }

    // 6) Token obligatorio salvo desde la propia PC
    let local = is_loopback(remote);
    if !local && !safe_eq(&read_token(&req), token) {
        return respond_json(req, 401, json!({ "error": "Token inválido" }));
    }

    if !limiter.allow(remote) {
        return respond_json(req, 429, json!({ "error": "Demasiadas notificaciones, espera un momento" }));
    }

    // application/json obliga al navegador a hacer preflight CORS (que no respondemos),
    // así una web cualquiera abierta en la red no puede enviar avisos
    if !header(&req, "Content-Type").is_some_and(|ct| ct.starts_with("application/json")) {
        return respond_json(req, 415, json!({ "error": "Usa Content-Type: application/json" }));
    }

    // El cuerpo se lee en otro hilo: un cliente lento no bloquea a los demás
    let on_notification = Arc::clone(on_notification);
    std::thread::spawn(move || read_and_push(&on_notification, req, local));
}

fn read_and_push(on_notification: &OnNotification, mut req: Request, local: bool) {
    let mut body = Vec::new();
    if req.as_reader().take(MAX_BODY + 1).read_to_end(&mut body).is_err() {
        return respond_json(req, 400, json!({ "error": "No se pudo leer el cuerpo" }));
    }
    if body.len() as u64 > MAX_BODY {
        return respond_json(req, 413, json!({ "error": "Cuerpo demasiado grande" }));
    }
    let Ok(raw) = serde_json::from_slice::<Value>(&body) else {
        return respond_json(req, 400, json!({ "error": "JSON inválido" }));
    };

    let (source, origin) = if local { ("Sistema", "local") } else { ("Red local", "network") };
    let Some(notification) = normalize(&raw, source, origin) else {
        return respond_json(req, 400, json!({ "error": "Falta title o message" }));
    };

    let id = notification["id"].clone();
    on_notification(notification);
    respond_json(req, 202, json!({ "id": id }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_addresses() {
        for ok in ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.5", "169.254.1.1", "::1", "fe80::1", "fd00::1", "::ffff:192.168.1.5"] {
            assert!(is_private(ok.parse().unwrap()), "{ok}");
        }
        for bad in ["8.8.8.8", "172.32.0.1", "172.15.0.1", "100.64.0.1", "2001:db8::1", "::ffff:8.8.8.8"] {
            assert!(!is_private(bad.parse().unwrap()), "{bad}");
        }
        assert!(is_loopback("::ffff:127.0.0.1".parse().unwrap()));
        assert!(!is_loopback("192.168.1.5".parse().unwrap()));
    }

    #[test]
    fn token_helpers() {
        assert!(safe_eq("abc", "abc"));
        assert!(!safe_eq("abc", "abd"));
        assert!(!safe_eq("abc", "abcd"));
        assert_eq!(query_param("/?token=xyz&a=1", "token"), Some("xyz"));
        assert_eq!(query_param("/?a=1&token=xyz", "token"), Some("xyz"));
        assert_eq!(query_param("/?tokens=xyz", "token"), None);
        assert_eq!(query_param("/", "token"), None);
    }

    /// Petición HTTP real contra el servidor; devuelve (código, cabeceras, cuerpo)
    fn exchange(addr: std::net::SocketAddr, raw: &[u8]) -> (u16, String, Vec<u8>) {
        use std::io::Write;
        let mut stream = std::net::TcpStream::connect(addr).unwrap();
        stream.write_all(raw).unwrap();
        let mut response = Vec::new();
        let _ = stream.read_to_end(&mut response);
        let split = response.windows(4).position(|w| w == b"\r\n\r\n").unwrap_or(response.len());
        let head = String::from_utf8_lossy(&response[..split]).into_owned();
        let code = head.split_whitespace().nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
        let mut body = response.get(split + 4..).unwrap_or_default().to_vec();
        // Pasados 32 KB, tiny_http responde en trozos (la página, p. ej.)
        if head.to_ascii_lowercase().contains("transfer-encoding: chunked") {
            body = unchunk(&body);
        }
        (code, head, body)
    }

    /// Junta un cuerpo "Transfer-Encoding: chunked": <tamaño en hex>\r\n<datos>\r\n ... 0\r\n\r\n
    fn unchunk(mut raw: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        while let Some(end) = raw.windows(2).position(|w| w == b"\r\n") {
            let size = usize::from_str_radix(String::from_utf8_lossy(&raw[..end]).trim(), 16).unwrap_or(0);
            if size == 0 {
                break;
            }
            let start = end + 2;
            out.extend_from_slice(&raw[start..start + size]);
            raw = &raw[start + size + 2..];
        }
        out
    }

    fn request(addr: std::net::SocketAddr, raw: &str) -> (u16, String) {
        let (code, _, body) = exchange(addr, raw.as_bytes());
        (code, String::from_utf8_lossy(&body).into_owned())
    }

    fn get(addr: std::net::SocketAddr, path: &str) -> (u16, String) {
        request(addr, &format!("GET {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"))
    }

    fn post(addr: std::net::SocketAddr, content_type: Option<&str>, body: &str) -> (u16, String) {
        let ct = content_type.map(|c| format!("Content-Type: {c}\r\n")).unwrap_or_default();
        let len = body.len();
        request(addr, &format!("POST /notify HTTP/1.1\r\nHost: x\r\n{ct}Content-Length: {len}\r\nConnection: close\r\n\r\n{body}"))
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("my-dock-remote-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Servidor en un puerto libre; devuelve su dirección y lo que llega como aviso
    fn spawn_server(share: Arc<Share>) -> (std::net::SocketAddr, Arc<Mutex<Vec<Value>>>) {
        let dir = crate::deck::tests::temp_dir("remote");
        spawn_server_with(share, Deck::new(&dir, Arc::new(crate::deck::tests::FakePc::default())), no_hue())
    }

    /// La luz sin servicio (apagada): las pruebas que la usan le dan las líneas con feed
    fn no_hue() -> Arc<Hue> {
        Hue::new(Vec::new(), None, PathBuf::from("hue-scenes.json"), |_, _| {})
    }

    fn spawn_server_with(share: Arc<Share>, deck: Arc<Deck>, hue: Arc<Hue>) -> (std::net::SocketAddr, Arc<Mutex<Vec<Value>>>) {
        let server = Arc::new(Server::http("127.0.0.1:0").unwrap());
        let addr = server.server_addr().to_ip().unwrap();
        let received = Arc::new(Mutex::new(Vec::<Value>::new()));
        let sink = Arc::clone(&received);
        let on: OnNotification = Arc::new(move |n| sink.lock().unwrap().push(n));
        std::thread::spawn(move || serve(&server, &RwLock::new(TOKEN.into()), &share, &deck, &hue, &on));
        (addr, received)
    }

    const TOKEN: &str = "token-de-prueba-123";

    #[test]
    fn deck_routes() {
        use crate::deck::tests::{DOT, FakePc, temp_dir};
        let dir = temp_dir("routes");
        let pc = Arc::new(FakePc::default());
        let deck = Deck::new(&dir, Arc::clone(&pc));
        let share = Share::new(&dir, crate::share::tests::folders(&dir), |_| {}, |_| {});
        let (addr, _) = spawn_server_with(share, Arc::clone(&deck), no_hue());
        let auth = format!("Authorization: Bearer {TOKEN}\r\n");
        let call = |method: &str, path: &str, auth: &str| {
            let (code, head, body) = exchange(addr, format!("{method} {path} HTTP/1.1\r\nHost: x\r\n{auth}Content-Length: 0\r\nConnection: close\r\n\r\n").as_bytes());
            (code, head, String::from_utf8_lossy(&body).into_owned())
        };

        // Token siempre, también desde la propia PC; desactivado de entrada
        assert_eq!(call("GET", "/deck", "").0, 401);
        assert_eq!(call("POST", "/deck/press/x", "").0, 401);
        let (code, _, body) = call("GET", "/deck", &auth);
        assert_eq!(code, 403);
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap()["disabled"], true);

        let scene = deck.save_button(&json!({ "label": "Escena", "image": DOT, "action": { "type": "keys", "keys": "ctrl+f13" } })).unwrap();
        let light = deck.save_button(&json!({ "label": "Luz", "icon": "lightbulb", "action": { "type": "dock", "function": "light" } })).unwrap();
        deck.update(&json!({ "enabled": true, "columns": 3 }));

        let (code, _, body) = call("GET", "/deck", &auth);
        assert_eq!(code, 200, "{body}");
        let list: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(list["columns"], 3);
        assert_eq!(list["buttons"].as_array().unwrap().len(), 2);
        assert_eq!(list["buttons"][0]["image"], true);
        assert_eq!(list["buttons"][1]["glyph"][0][0], "path"); // el dibujo del icono
        assert!(!body.contains("F13") && !body.contains("\"type\"") && !body.contains("action"), "el teléfono no ve las acciones: {body}");
        // Sin cambios, 304
        let rev = list["rev"].as_str().unwrap();
        assert_eq!(call("GET", &format!("/deck?rev={rev}"), &auth).0, 304);
        assert_eq!(call("GET", "/deck?rev=1", &auth).0, 200);

        let (code, _, body) = call("POST", &format!("/deck/press/{scene}"), &auth);
        assert_eq!((code, body.as_str()), (200, r#"{"ok":true,"message":"Escena"}"#));
        let (code, _, body) = call("POST", &format!("/deck/press/{light}?reply=text"), &auth);
        assert_eq!((code, body.as_str()), (200, "✓ Luz"));
        assert_eq!(*pc.calls.lock().unwrap(), ["keys Ctrl+F13", "dock Light"]);

        *pc.fail.lock().unwrap() = Some("La luz no está conectada".into());
        let (code, _, body) = call("POST", &format!("/deck/press/{light}?reply=text"), &auth);
        assert_eq!((code, body.as_str()), (500, "✗ La luz no está conectada"));
        let (code, _, body) = call("POST", "/deck/press/no-existe", &auth);
        assert_eq!(code, 404);
        assert!(body.contains("ya no existe"), "{body}");
        assert_eq!(call("GET", &format!("/deck/press/{scene}"), &auth).0, 404); // solo POST

        // El icono, como PNG; un botón sin imagen no tiene
        let (code, head, _) = call("GET", &format!("/deck/icon/{scene}?rev={rev}&token={TOKEN}"), "");
        assert_eq!(code, 200);
        assert!(head.contains("image/png"), "{head}");
        assert_eq!(call("GET", &format!("/deck/icon/{light}"), &auth).0, 404);

        deck.update(&json!({ "enabled": false }));
        assert_eq!(call("POST", &format!("/deck/press/{scene}"), &auth).0, 403);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn hue_routes() {
        let dir = temp_dir("hue");
        let hue = Hue::new(Vec::new(), None, dir.join("hue-scenes.json"), |_, _| {});
        let share = Share::new(&dir, crate::share::tests::folders(&dir), |_| {}, |_| {});
        let deck = Deck::new(&dir, Arc::new(crate::deck::tests::FakePc::default()));
        let (addr, _) = spawn_server_with(share, deck, Arc::clone(&hue));
        let auth = format!("Authorization: Bearer {TOKEN}\r\n");
        let call = |method: &str, path: &str, auth: &str, body: &str| {
            let len = body.len();
            let raw = format!("{method} {path} HTTP/1.1\r\nHost: x\r\n{auth}Content-Type: application/json\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n{body}");
            let (code, _, body) = exchange(addr, raw.as_bytes());
            (code, String::from_utf8_lossy(&body).into_owned())
        };

        // Token siempre, también desde la propia PC
        assert_eq!(call("GET", "/hue", "", "").0, 401);
        assert_eq!(call("POST", "/hue", "", r#"{"cmd":"toggle"}"#).0, 401);

        // Con la píldora desactivada se ve el estado, pero no se puede mandar nada
        let (code, body) = call("GET", "/hue", &auth, "");
        assert_eq!(code, 200, "{body}");
        let view: Value = serde_json::from_str(&body).unwrap();
        assert_eq!((view["status"].as_str(), view["state"].is_null()), (Some("off"), true));
        let rev = view["rev"].as_str().unwrap().to_owned();
        assert_eq!(call("GET", &format!("/hue?rev={rev}"), &auth, "").0, 304);
        let (code, body) = call("POST", "/hue?reply=text", &auth, r#"{"cmd":"toggle"}"#);
        assert_eq!(code, 503);
        assert!(body.starts_with("✗ La luz está desactivada en la PC"), "{body}");

        // Conectada: el estado llega al teléfono y la revisión cambia
        hue.feed(r#"{"type": "status", "status": "connected", "message": ""}"#);
        hue.feed(r#"{"type": "state", "power": true, "brightness": 55, "scene": "sunset"}"#);
        let (code, body) = call("GET", &format!("/hue?rev={rev}"), &auth, "");
        assert_eq!(code, 200);
        let view: Value = serde_json::from_str(&body).unwrap();
        assert_eq!((view["status"].as_str(), view["state"]["scene"].as_str()), (Some("connected"), Some("sunset")));

        // Los comandos pasan por la misma lista blanca que los de la UI
        let written = crate::hue::tests::SharedBuf::default();
        hue.attach(Box::new(written.clone()));
        assert_eq!(call("POST", "/hue", &auth, r#"{"cmd":"brightness","value":40.4,"extra":"x"}"#), (200, r#"{"ok":true}"#.to_owned()));
        assert_eq!(call("POST", "/hue?reply=text", &auth, r#"{"cmd":"scene","key":"sunset"}"#), (200, "✓ Hecho".to_owned()));
        let (code, body) = call("POST", "/hue", &auth, r#"{"cmd":"rm -rf"}"#);
        assert_eq!(code, 400);
        assert!(body.contains("no es válido"), "{body}");
        assert_eq!(call("POST", "/hue", &auth, "no es json").0, 400);
        assert_eq!(call("POST", "/hue", &auth, &format!(r#"{{"cmd":"save_scene","name":"{}"}}"#, "x".repeat(3000))).0, 413);
        assert_eq!(written.text(), "{\"cmd\":\"brightness\",\"value\":40}\n{\"cmd\":\"scene\",\"key\":\"sunset\"}\n");

        // Los errores del servicio, con su número
        hue.feed(r#"{"type": "error", "message": "No se pudo enviar a la luz"}"#);
        let (_, body) = call("GET", "/hue", &auth, "");
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap()["error"], json!({ "id": 1, "message": "No se pudo enviar a la luz" }));

        assert_eq!(call("GET", "/hue/otra", &auth, "").0, 404);
        assert_eq!(call("PUT", "/hue", &auth, "").0, 405);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn http_server() {
        let dir = temp_dir("notify");
        let (addr, received) = spawn_server(Share::new(&dir, crate::share::tests::folders(&dir), |_| {}, |_| {}));

        // Aviso válido desde la propia PC: sin token
        let (code, body) = post(addr, Some("application/json"), r#"{"title":"Hola","message":"Desde el test","variant":"success"}"#);
        assert_eq!(code, 202, "{body}");
        let id = serde_json::from_str::<Value>(&body).unwrap()["id"].as_str().unwrap().to_owned();
        let got = received.lock().unwrap().clone();
        assert_eq!(got.len(), 1);
        assert_eq!(got[0]["id"], id.as_str());
        assert_eq!(got[0]["origin"], "local");
        assert_eq!(got[0]["source"], "Sistema");
        assert_eq!(got[0]["variant"], "success");

        assert_eq!(post(addr, None, r#"{"title":"x"}"#).0, 415);
        assert_eq!(post(addr, Some("text/plain"), r#"{"title":"x"}"#).0, 415);
        assert_eq!(post(addr, Some("application/json"), "no es json").0, 400);
        assert_eq!(post(addr, Some("application/json"), r#"{"title":"  "}"#).0, 400);
        assert_eq!(post(addr, Some("application/json"), &format!(r#"{{"title":"{}"}}"#, "x".repeat(11 * 1024))).0, 413);

        let (code, page) = get(addr, "/");
        assert_eq!(code, 200);
        assert!(page.starts_with("<!doctype html>"));
        // Con los estilos de la botonera dentro
        assert!(page.contains("[data-deck-keys=\"glass\"] .deck-key") && !page.contains("/* deck-themes.css */"));
        assert_eq!(get(addr, "/otra").0, 404);
        assert_eq!(get(addr, "/notify").0, 404);

        // Solo el primer aviso válido llegó a la UI
        assert_eq!(received.lock().unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn upload(addr: std::net::SocketAddr, token: Option<&str>, name: &str, body: &[u8]) -> (u16, String) {
        let auth = token.map(|t| format!("Authorization: Bearer {t}\r\n")).unwrap_or_default();
        let len = body.len();
        let mut raw = format!(
            "POST /share/upload HTTP/1.1\r\nHost: x\r\n{auth}X-File-Name: {name}\r\nContent-Type: image/png\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n"
        )
        .into_bytes();
        raw.extend_from_slice(body);
        let (code, _, body) = exchange(addr, &raw);
        (code, String::from_utf8_lossy(&body).into_owned())
    }

    fn post_form(addr: std::net::SocketAddr, path: &str, boundary: &str, form: &[u8]) -> (u16, String) {
        let len = form.len();
        let mut raw = format!(
            "POST {path} HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer {TOKEN}\r\nContent-Type: multipart/form-data; boundary={boundary}\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n"
        )
        .into_bytes();
        raw.extend_from_slice(form);
        let (code, _, body) = exchange(addr, &raw);
        (code, String::from_utf8_lossy(&body).into_owned())
    }

    fn get_with(addr: std::net::SocketAddr, path: &str, headers: &str) -> (u16, String, Vec<u8>) {
        exchange(addr, format!("GET {path} HTTP/1.1\r\nHost: x\r\n{headers}Connection: close\r\n\r\n").as_bytes())
    }

    #[test]
    fn text_routes() {
        use crate::share_text::{Clip, tests::FakeDesktop};
        let dir = temp_dir("text");
        let desktop = Arc::new(FakeDesktop::default());
        let notified = Arc::new(Mutex::new(Vec::<Value>::new()));
        let sink = Arc::clone(&notified);
        let share = Share::with_desktop(&dir, crate::share::tests::folders(&dir), |_| {}, move |n| sink.lock().unwrap().push(n), Box::new(Arc::clone(&desktop)));
        let (addr, _) = spawn_server(Arc::clone(&share));
        let auth = format!("Authorization: Bearer {TOKEN}\r\n");
        let send = |path: &str, auth: &str, body: &str| {
            let len = body.len();
            request(addr, &format!("POST {path} HTTP/1.1\r\nHost: x\r\n{auth}Content-Type: text/plain; charset=utf-8\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n{body}"))
        };
        let fetch = |path: &str| {
            let (code, head, body) = get_with(addr, path, &auth);
            (code, head, String::from_utf8_lossy(&body).into_owned())
        };
        let set_clip = |clip: Clip| *desktop.clip.lock().unwrap() = Some(clip);

        // Token siempre, también desde la propia PC; y nada sin el interruptor general
        assert_eq!(send("/share/copy", "", "hola").0, 401);
        assert_eq!(get(addr, "/share/clipboard").0, 401);
        assert_eq!(send("/share/copy", &auth, "hola").0, 403);
        share.update(&json!({ "enabled": true }));

        // Copiar: con saltos de línea de Windows; el aviso dice qué llegó, no el texto
        let (code, body) = send("/share/copy?reply=text", &auth, "línea 1\nlínea 2");
        assert_eq!((code, body.as_str()), (200, "✓ Copiado en la PC"));
        assert_eq!(*desktop.copied.lock().unwrap(), ["línea 1\r\nlínea 2"]);
        let notice = notified.lock().unwrap().pop().unwrap();
        assert_eq!(notice["message"], "Texto de 15 caracteres · pégalo con Ctrl+V");
        assert_eq!(send("/share/copy", &auth, "  \n ").0, 400);
        let (code, body) = send("/share/copy?reply=text", &auth, &"x".repeat(256 * 1024 + 1));
        assert_eq!((code, body.as_str()), (413, "✗ El texto pasa de 256 KB"));
        assert_eq!(desktop.copied.lock().unwrap().len(), 1);

        // Abrir: el primer enlace http(s) del texto; nada de otros esquemas
        let (code, body) = send("/share/open?reply=text", &auth, "Mira esto https://example.com/a?b=1.");
        assert_eq!((code, body.as_str()), (200, "✓ Abierto en la PC"));
        let (code, body) = send("/share/open", &auth, "example.org");
        assert_eq!(code, 200);
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap()["url"], "https://example.org/");
        assert_eq!(*desktop.opened.lock().unwrap(), ["https://example.com/a?b=1", "https://example.org/"]);
        let (code, body) = send("/share/open?reply=text", &auth, "javascript:alert(1)");
        assert_eq!((code, body.as_str()), (400, "✗ No hay ningún enlace en el texto"));
        assert_eq!(send("/share/open", &auth, "file:///C:/Windows/win.ini").0, 400);
        assert_eq!(desktop.opened.lock().unwrap().len(), 2);

        // Cada parte con su ajuste
        share.update(&json!({ "receiveText": false, "openLinks": false }));
        let (code, body) = send("/share/copy?reply=text", &auth, "hola");
        assert_eq!((code, body.as_str()), (403, "✗ Recibir textos está desactivado en la PC"));
        assert_eq!(send("/share/open", &auth, "https://example.com").0, 403);
        assert_eq!((desktop.copied.lock().unwrap().len(), desktop.opened.lock().unwrap().len()), (1, 2));

        // Leer el portapapeles: apagado de fábrica
        set_clip(Clip::Text("secreto".into()));
        let (code, _, body) = fetch("/share/clipboard");
        assert_eq!(code, 403);
        assert!(!body.contains("secreto"));
        let (_, _, list) = fetch("/share");
        assert_eq!(serde_json::from_str::<Value>(&list).unwrap()["texts"], json!({ "copy": false, "open": false, "clipboard": false }));
        share.update(&json!({ "readClipboard": true }));

        set_clip(Clip::Text("hola\r\nmundo".into()));
        let (code, _, body) = fetch("/share/clipboard");
        assert_eq!(code, 200);
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap(), json!({ "kind": "text", "text": "hola\nmundo", "truncated": false }));
        let (code, head, body) = fetch("/share/clipboard?reply=text");
        assert_eq!((code, body.as_str()), (200, "hola\nmundo"));
        assert!(head.contains("text/plain"));

        // Lo de un gestor de contraseñas no sale
        set_clip(Clip::Private);
        let (code, _, body) = fetch("/share/clipboard");
        assert_eq!((code, serde_json::from_str::<Value>(&body).unwrap()["kind"].as_str()), (200, Some("private")));
        let (code, _, body) = fetch("/share/clipboard?reply=text");
        assert_eq!((code, body.as_str()), (409, "✗ Lo copiado en la PC es privado (de un gestor de contraseñas)"));
        assert_eq!(fetch("/share/clipboard.png").0, 404);

        set_clip(Clip::Image(image::RgbaImage::from_pixel(10, 5, image::Rgba([1, 2, 3, 255]))));
        let (code, _, body) = fetch("/share/clipboard");
        assert_eq!((code, serde_json::from_str::<Value>(&body).unwrap()), (200, json!({ "kind": "image", "width": 10, "height": 5 })));
        assert_eq!(fetch("/share/clipboard?reply=text").0, 409);
        let (code, head, png) = get_with(addr, "/share/clipboard.png", &auth);
        assert_eq!(code, 200);
        assert!(head.contains("image/png") && head.contains("no-store"));
        let decoded = image::load_from_memory(&png).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (10, 5));

        set_clip(Clip::Empty);
        assert_eq!(fetch("/share/clipboard").2, r#"{"kind":"empty"}"#);
        let (code, _, body) = fetch("/share/clipboard?reply=text");
        assert_eq!((code, body.as_str()), (404, "✗ No hay texto copiado en la PC"));
        set_clip(Clip::Busy);
        assert_eq!(fetch("/share/clipboard").0, 503);
        assert_eq!(fetch("/share/clipboard.png").0, 503);

        share.update(&json!({ "readClipboard": false }));
        assert_eq!(fetch("/share/clipboard.png").0, 403);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn share_routes() {
        let dir = temp_dir("share");
        let folder = dir.join("Recibidas");
        let files = dir.join("Archivos");
        let notified = Arc::new(Mutex::new(Vec::<Value>::new()));
        let sink = Arc::clone(&notified);
        let share = Share::new(&dir, crate::share::tests::folders(&dir), |_| {}, move |n| sink.lock().unwrap().push(n));
        let (addr, _) = spawn_server(Arc::clone(&share));
        let auth = format!("Authorization: Bearer {TOKEN}\r\n");
        let png = {
            let image = image::RgbaImage::from_pixel(64, 32, image::Rgba([10, 120, 200, 255]));
            let mut out = std::io::Cursor::new(Vec::new());
            image.write_to(&mut out, image::ImageFormat::Png).unwrap();
            out.into_inner()
        };

        // Token siempre, también desde la propia PC; y desactivado de fábrica
        assert_eq!(get(addr, "/share").0, 401);
        assert_eq!(upload(addr, None, "a.png", &png).0, 401);
        let (code, _, body) = get_with(addr, "/share", &auth);
        assert_eq!(code, 403);
        assert_eq!(serde_json::from_slice::<Value>(&body).unwrap()["disabled"], true);

        share.update(&json!({ "enabled": true }));
        let (code, _, body) = get_with(addr, "/share", &format!("X-Dock-Token: {TOKEN}\r\n"));
        assert_eq!(code, 200);
        let list = serde_json::from_slice::<Value>(&body).unwrap();
        assert_eq!(list["maxBytes"], 100 * 1024 * 1024);
        assert!(list["items"].as_array().unwrap().is_empty());
        assert!(list["blocked"].as_array().unwrap().contains(&json!("exe")), "la página avisa antes de enviar un programa");

        // Subida: el nombre llega con encodeURIComponent, sin carpetas, y la extensión sale del contenido
        let (code, body) = upload(addr, Some(TOKEN), "..%5C..%5Ccaf%C3%A9%201.jpg", &png);
        assert_eq!(code, 201, "{body}");
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap()["name"], "café 1.png");
        let saved = folder.join("café 1.png");
        assert_eq!(std::fs::read(&saved).unwrap(), png);
        assert_eq!(upload(addr, Some(TOKEN), "a.png", &png).0, 201);
        assert!(folder.join("a.png").exists());
        assert_eq!(upload(addr, Some(TOKEN), "a.png", &png).0, 201);
        assert!(folder.join("a (1).png").exists());

        // Lo que no es una imagen va a la otra carpeta, con su extensión; los programas, no
        let (code, body) = upload(addr, Some(TOKEN), "dibujo.svg", b"<svg onload=alert(1)>");
        assert_eq!(code, 201, "{body}");
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap()["image"], false);
        assert!(files.join("dibujo.svg").exists() && !folder.join("dibujo.svg").exists());
        let (code, body) = upload(addr, Some(TOKEN), "instalar.exe", b"MZ\x90\x00");
        assert_eq!(code, 415, "{body}");
        assert!(serde_json::from_str::<Value>(&body).unwrap()["error"].as_str().unwrap().contains("programas"));
        let names = |dir: &std::path::Path| std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name()).collect::<Vec<_>>();
        assert_eq!(names(&folder).len(), 3, "{:?}", names(&folder));
        assert_eq!(names(&files).len(), 1, "sin restos del programa: {:?}", names(&files));

        // Las cuatro llegaron seguidas: un solo aviso, que muestra la última en su carpeta
        std::thread::sleep(Duration::from_millis(2000));
        let notes = notified.lock().unwrap().clone();
        assert_eq!(notes.len(), 1, "{notes:?}");
        assert_eq!(notes[0]["title"], "4 archivos recibidos");
        assert_eq!(notes[0]["share"]["reveal"], true);
        assert_eq!(share.state()["received"].as_array().unwrap().len(), 4);

        // Descargas: solo lo que la PC ofrece, por id
        share.offer(std::slice::from_ref(&saved));
        let (_, _, body) = get_with(addr, "/share", &auth);
        let id = serde_json::from_slice::<Value>(&body).unwrap()["items"][0]["id"].as_str().unwrap().to_owned();
        let (code, head, body) = get_with(addr, &format!("/share/file/{id}?token={TOKEN}"), "");
        assert_eq!(code, 200);
        assert!(head.contains("image/png"), "{head}");
        assert_eq!(body, png);
        let (code, head, _) = get_with(addr, &format!("/share/file/{id}?download=1&token={TOKEN}"), "");
        assert_eq!(code, 200);
        assert!(head.contains("filename*=UTF-8''caf%C3%A9%201.png"), "{head}");
        assert!(head.contains("Content-Security-Policy: sandbox"), "{head}");
        let (code, head, body) = get_with(addr, &format!("/share/file/{id}?thumb=1"), &auth);
        assert_eq!(code, 200);
        assert!(head.contains("image/jpeg"), "{head}");
        assert!(body.starts_with(&[0xFF, 0xD8, 0xFF]));

        // Otro archivo: siempre como descarga (un SVG o un HTML no se abren con el origen de la página)
        share.offer(&[files.join("dibujo.svg")]);
        let (_, _, body) = get_with(addr, "/share", &auth);
        let item = serde_json::from_slice::<Value>(&body).unwrap()["items"][0].clone();
        assert_eq!((item["name"].as_str(), item["image"].as_bool()), (Some("dibujo.svg"), Some(false)));
        let svg_id = item["id"].as_str().unwrap();
        let (code, head, body) = get_with(addr, &format!("/share/file/{svg_id}"), &auth);
        assert_eq!(code, 200);
        assert!(head.contains("application/octet-stream") && head.contains("attachment;") && head.contains("sandbox"), "{head}");
        assert_eq!(body, b"<svg onload=alert(1)>");
        assert_eq!(get_with(addr, &format!("/share/file/{svg_id}?thumb=1"), &auth).0, 404);
        assert_eq!(get_with(addr, &format!("/share/file/{id}"), "").0, 401);
        assert_eq!(get_with(addr, &format!("/share/file/{}", "0".repeat(32)), &auth).0, 404);
        assert_eq!(get_with(addr, "/share/file/..%5C..%5Cwin.ini", &auth).0, 404);
        assert_eq!(get_with(addr, "/share/otra", &auth).0, 404);

        share.update(&json!({ "allowPrograms": true }));
        let (_, _, body) = get_with(addr, "/share", &auth);
        assert!(serde_json::from_slice::<Value>(&body).unwrap()["blocked"].as_array().unwrap().is_empty());
        share.update(&json!({ "allowPrograms": false }));

        // Varios a la vez como form-data, como HTTP Shortcuts (\r\n antes del primer delimitador)
        let mut form = Vec::new();
        for (name, content) in [("playa.png", png.as_slice()), ("notas.txt", b"hola".as_slice()), ("ñandú.png", png.as_slice())] {
            let head = format!("\r\n--B0und\r\nContent-Disposition: form-data; name=\"files[]\"; filename=\"{name}\"\r\nContent-Type: image/png\r\n\r\n");
            form.extend_from_slice(head.as_bytes());
            form.extend_from_slice(content);
        }
        form.extend_from_slice(b"\r\n--B0und--\r\n");
        let (code, body) = post_form(addr, "/share/upload?reply=text", "B0und", &form);
        assert_eq!(code, 201);
        assert_eq!(body, "✓ 3 archivos enviados a la PC");
        assert_eq!(std::fs::read(folder.join("ñandú.png")).unwrap(), png);
        assert_eq!(std::fs::read(files.join("notas.txt")).unwrap(), b"hola");
        let (code, body) = post_form(addr, "/share/upload", "B0und", &form);
        assert_eq!(code, 201);
        let body: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(body["files"][0]["name"], "playa (1).png");
        assert_eq!(body["files"][1]["name"], "notas (1).txt");
        assert_eq!(body["files"][2]["name"], "ñandú (1).png");
        assert!(body["errors"].as_array().unwrap().is_empty());
        assert_eq!(body["complete"], true);
        let photos_only = b"\r\n--B0und\r\nContent-Disposition: form-data; name=\"files[]\"; filename=\"a.png\"\r\n\r\n";
        let photos_only = [photos_only.as_slice(), &png, b"\r\n--B0und--\r\n"].concat();
        assert_eq!(post_form(addr, "/share/upload?reply=text", "B0und", &photos_only), (201, "✓ 1 imagen enviada a la PC".to_owned()));
        let script = b"\r\n--B0und\r\nContent-Disposition: form-data; name=\"files[]\"; filename=\"x.ps1\"\r\n\r\nRemove-Item\r\n--B0und--\r\n";
        assert_eq!(post_form(addr, "/share/upload?reply=text", "B0und", script), (415, "✗ x.ps1: es un programa (la PC no los acepta)".to_owned()));
        assert_eq!(post_form(addr, "/share/upload?reply=text", "B0und", b"--B0und--").1, "✗ No llegó ningún archivo");
        let (code, _, body) = get_with(addr, "/share?reply=text", "");
        assert_eq!(code, 401);
        assert!(String::from_utf8_lossy(&body).starts_with("✗ Token inválido"));

        // El atajo de Android, con la dirección que usó el teléfono y el token
        let raw = format!("GET /share/http-shortcuts.zip HTTP/1.1\r\nHost: 192.168.0.9:47200\r\n{auth}Connection: close\r\n\r\n");
        let (code, head, zip) = exchange(addr, raw.as_bytes());
        assert_eq!(code, 200);
        assert!(head.contains("application/zip"), "{head}");
        assert!(zip.starts_with(b"PK\x03\x04"));
        let text = String::from_utf8_lossy(&zip);
        assert!(text.contains("http://192.168.0.9:47200/share/upload?reply=text"), "{text}");
        assert!(text.contains(&format!("Bearer {TOKEN}")));
        let raw = format!("GET /share/http-shortcuts.zip HTTP/1.1\r\nHost: evil\"host\r\n{auth}Connection: close\r\n\r\n");
        assert_eq!(exchange(addr, raw.as_bytes()).0, 400);

        // Desactivado: nada
        share.update(&json!({ "enabled": false }));
        assert_eq!(get_with(addr, &format!("/share/file/{id}"), &auth).0, 403);
        assert_eq!(upload(addr, Some(TOKEN), "b.png", &png).0, 403);
        assert!(get_with(addr, "/share?reply=text", &auth).1.contains("text/plain"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rate_limit() {
        let mut limiter = RateLimiter::default();
        let ip: IpAddr = "192.168.1.5".parse().unwrap();
        assert!((0..RATE_LIMIT).all(|_| limiter.allow(ip)));
        assert!(!limiter.allow(ip));
        assert!(limiter.allow("192.168.1.6".parse().unwrap()));
    }

    #[test]
    fn hello_proves_the_token_without_giving_it() {
        // RFC 4231, caso 2
        let mac: String = hmac_sha256(b"Jefe", b"what do ya want for nothing?").iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(mac, "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
        // Clave más larga que el bloque (RFC 4231, caso 6)
        let mac: String = hmac_sha256(&[0xaa; 131], b"Test Using Larger Than Block-Size Key - Hash Key First").iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(mac, "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54");
        let proof = hello_proof("token-de-ejemplo-0000", "nonce-de-prueba-0001", "10.0.0.2");
        assert_eq!(proof.len(), 64);
        assert!(!proof.contains("token"));
        assert_ne!(proof, hello_proof("token-de-ejemplo-0000", "nonce-de-prueba-0001", "10.0.0.3"));
        assert_ne!(proof, hello_proof("otro-token-de-ejemplo", "nonce-de-prueba-0001", "10.0.0.2"));

        // Por HTTP, sin token: la prueba con la IP que dice tener y nada del token
        let dir = temp_dir("hello");
        let (addr, _) = spawn_server(Share::new(&dir, crate::share::tests::folders(&dir), |_| {}, |_| {}));
        let (code, body) = get(addr, "/hello?nonce=abcdefghijklmnop0123");
        assert_eq!(code, 200);
        let reply: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(reply["app"], "my-dock");
        assert_eq!(reply["port"], PORT);
        let ip = reply["ip"].as_str().unwrap();
        assert_eq!(reply["proof"], hello_proof(TOKEN, "abcdefghijklmnop0123", ip));
        assert!(!body.contains(TOKEN));
        assert_eq!(get(addr, "/hello").0, 400);
        assert_eq!(get(addr, "/hello?nonce=corto").0, 400);
        assert_eq!(get(addr, "/hello?nonce=abcdefghijklmnop%3Cscript%3E").0, 400);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
