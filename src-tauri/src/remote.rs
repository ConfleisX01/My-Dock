//! Servidor de notificaciones de la red local: port de startNotificationServer en
//! electron/notifications.cjs.
//!
//!   POST http://<ip-de-la-pc>:47200/notify
//!   Headers: Content-Type: application/json
//!            Authorization: Bearer <token>      (no hace falta desde la propia PC)
//!   Body:    { "title": "...", "message": "...", "source": "...", "variant": "success" }
//!
//!   GET  http://<ip-de-la-pc>:47200/?token=<token>   -> página para enviar avisos desde el teléfono
//!
//! Escucha en todas las interfaces para que el teléfono llegue por la IP de la PC, pero solo
//! acepta IPs de la red local.
//!
//! Configuración › Notificaciones lo muestra (Remote::info: dirección, token y si hay regla en el
//! firewall de Windows), cambia el token y crea la regla del firewall (pide permiso de
//! administrador): sin ella, Windows bloquea lo que llega del teléfono.

use crate::notifications::normalize;
use crate::paths;
use base64::Engine;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::Read;
use std::net::{IpAddr, UdpSocket};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, RwLock};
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

// Mismo HTML que electron/remote-page.cjs (extraído evaluando ese módulo)
const REMOTE_PAGE: &str = include_str!("remote-page.html");
/// Qué hacer con un aviso aceptado (en la app: enviarlo a la UI)
type OnNotification = Arc<dyn Fn(Value) + Send + Sync>;

const PAGE_CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'";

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

/// Comparación en tiempo constante (como crypto.timingSafeEqual)
fn safe_eq(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// 16 bytes aleatorios en base64url, como crypto.randomBytes en Node
fn new_token() -> String {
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

fn header<'a>(req: &'a Request, name: &str) -> Option<&'a str> {
    req.headers().iter().find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(name)).map(|h| h.value.as_str())
}

fn query_param<'a>(url: &'a str, name: &str) -> Option<&'a str> {
    // El token es base64url: no necesita decodificación de porcentajes
    url.split_once('?')?.1.split('&').find_map(|pair| pair.strip_prefix(name)?.strip_prefix('='))
}

/// Lee el token de `Authorization: Bearer`, `X-Dock-Token` o `?token=`
fn read_token(req: &Request) -> String {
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

fn h(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).unwrap()
}

fn respond_json(req: Request, status: u16, body: Value) {
    let res = Response::from_string(body.to_string()).with_status_code(status).with_header(h("Content-Type", "application/json"));
    let _ = req.respond(res);
}

fn respond_empty(req: Request, status: u16) {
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

pub fn start(app_data: &Path, on_notification: impl Fn(Value) + Send + Sync + 'static) -> Arc<Remote> {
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
                    format!("El puerto {PORT} está ocupado: ¿está abierta otra copia del dock (la de Electron)?")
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
            println!("[notificaciones] desde el teléfono: http://{ip}:{PORT}/ (el token está en Configuración › Notificaciones)");
        }

        serve(&server, &shared.token, &on_notification);
    });
    remote
}

fn serve(server: &Server, token: &RwLock<String>, on_notification: &OnNotification) {
    let mut limiter = RateLimiter::default();
    for req in server.incoming_requests() {
        let token = token.read().unwrap().clone();
        handle(on_notification, &token, &mut limiter, req);
    }
}

fn handle(on_notification: &OnNotification, token: &str, limiter: &mut RateLimiter, req: Request) {
    let Some(remote) = req.remote_addr().map(|a| a.ip()) else { return };

    // 1) Solo red local
    if !is_private(remote) {
        return respond_empty(req, 403);
    }

    let path = req.url().split('?').next().unwrap_or("/");

    // 2) Página para el teléfono (el token lo pide la propia página al enviar)
    if *req.method() == Method::Get && path == "/" {
        let res = Response::from_string(REMOTE_PAGE)
            .with_header(h("Content-Type", "text/html; charset=utf-8"))
            .with_header(h("Cache-Control", "no-store"))
            .with_header(h("Referrer-Policy", "no-referrer"))
            .with_header(h("Content-Security-Policy", PAGE_CSP));
        let _ = req.respond(res);
        return;
    }

    if *req.method() != Method::Post || path != "/notify" {
        return respond_empty(req, 404);
    }

    // 3) Token obligatorio salvo desde la propia PC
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

    /// Petición HTTP real contra el servidor; devuelve (código, cuerpo)
    fn request(addr: std::net::SocketAddr, raw: &str) -> (u16, String) {
        use std::io::Write;
        let mut stream = std::net::TcpStream::connect(addr).unwrap();
        stream.write_all(raw.as_bytes()).unwrap();
        let mut response = String::new();
        let _ = stream.read_to_string(&mut response);
        let code = response.split_whitespace().nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
        let body = response.split_once("\r\n\r\n").map(|(_, b)| b.to_owned()).unwrap_or_default();
        (code, body)
    }

    fn get(addr: std::net::SocketAddr, path: &str) -> (u16, String) {
        request(addr, &format!("GET {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"))
    }

    fn post(addr: std::net::SocketAddr, content_type: Option<&str>, body: &str) -> (u16, String) {
        let ct = content_type.map(|c| format!("Content-Type: {c}\r\n")).unwrap_or_default();
        let len = body.len();
        request(addr, &format!("POST /notify HTTP/1.1\r\nHost: x\r\n{ct}Content-Length: {len}\r\nConnection: close\r\n\r\n{body}"))
    }

    #[test]
    fn http_server() {
        let server = Arc::new(Server::http("127.0.0.1:0").unwrap());
        let addr = server.server_addr().to_ip().unwrap();
        let received = Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
        let sink = Arc::clone(&received);
        let on: OnNotification = Arc::new(move |n| sink.lock().unwrap().push(n));
        let s = Arc::clone(&server);
        std::thread::spawn(move || serve(&s, &RwLock::new("token-de-prueba-123".into()), &on));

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
        assert_eq!(get(addr, "/otra").0, 404);
        assert_eq!(get(addr, "/notify").0, 404);

        // Solo el primer aviso válido llegó a la UI
        assert_eq!(received.lock().unwrap().len(), 1);
    }

    #[test]
    fn rate_limit() {
        let mut limiter = RateLimiter::default();
        let ip: IpAddr = "192.168.1.5".parse().unwrap();
        assert!((0..RATE_LIMIT).all(|_| limiter.allow(ip)));
        assert!(!limiter.allow(ip));
        assert!(limiter.allow("192.168.1.6".parse().unwrap()));
    }
}
