//! API de solo lectura para una IA local (Ollama u otra): todo lo que sabe el dock, en JSON.
//!
//!   GET  http://127.0.0.1:47210/api/health              -> { ok, version }            (sin token)
//!   GET  http://127.0.0.1:47210/api                     -> qué hay y cómo pedirlo
//!   GET  http://127.0.0.1:47210/api/state               -> todo (?pretty=1: con sangría)
//!   GET  http://127.0.0.1:47210/api/state/<sección>     -> una sección: time, weather, packages…
//!   GET  http://127.0.0.1:47210/api/summary             -> un resumen en texto, para el prompt
//!   GET  http://127.0.0.1:47210/api/processes           -> los programas que más trabajan ahora
//!   POST http://127.0.0.1:47210/api/notify              -> un aviso de la IA (una tarjeta)
//!   Headers: Authorization: Bearer <token>   (o X-Dock-Token, o ?token=)
//!
//! Solo escucha en 127.0.0.1: nada de fuera de la PC llega. Comprueba el Host (que una página web
//! no llegue con un nombre suyo que apunte a 127.0.0.1) y no atiende a los navegadores (traen
//! Origin): es para programas de la propia PC. Apagada hasta que se enciende en Configuración ›
//! IA local, que enseña la dirección y el token.
//!
//! El estado lo arma la UI del dock (src/lib/ai-snapshot.ts) con lo que tienen sus stores y lo
//! manda al cambiar (como mucho cada pocos segundos) y cada minuto. Aquí se le añade lo del momento
//! en que se pide: la hora, la batería y los procesos. Sin tokens, contraseñas ni claves: solo lo
//! que el dock enseña, y de cada sección lo que se eligió compartir.
//!
//! Lo único que se puede escribir es un aviso (`/api/notify`): el dock decide si sale (Configuración
//! › Avisos de IA: encendidos, prioridad, horas de silencio, cuántos por hora) y la respuesta lo
//! dice. Sale como las tarjetas del banco y de los paquetes, en el monitor del dock. Los que llegan
//! mientras el dock ejecuta el script de la IA (ai_script.rs: lo pidió el usuario con el botón de
//! la barra superior) van con `requested` y salen sin los filtros; lo que contestó la IA se le
//! pasa al script para que la barra lo enseñe.

use crate::paths;
use crate::processes::Processes;
use crate::remote::{self, header, query_param, respond_json};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, VecDeque};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tiny_http::{Method, Request, Response, Server};

pub const PORT: u16 = 47210;
const FILE: &str = "ai-api.json";
/// El estado que manda la UI (un tope: con la lista de gastos del mes cabe de sobra)
pub const MAX_SNAPSHOT: usize = 768 * 1024;
const MAX_BODY: u64 = 8 * 1024;
/// Lo que espera la respuesta de un aviso a que el dock diga si lo enseñó
const NOTIFY_WAIT: Duration = Duration::from_secs(4);
/// Avisos por minuto, como mucho (los de la hora los cuenta el dock, con su ajuste)
const NOTIFY_PER_MINUTE: usize = 20;
/// Peticiones por cada 10 s, como mucho
const REQUESTS_PER_WINDOW: usize = 120;

/// Categorías de los avisos (la primera palabra es la que se guarda; las demás, lo que se entiende)
const CATEGORIES: [(&str, &[&str]); 8] = [
    ("finanzas", &["finance", "finances", "money", "dinero", "gastos", "banco"]),
    ("paquetes", &["packages", "package", "envios", "envíos", "compras", "pedidos"]),
    ("hogar", &["home", "casa", "luz", "foco", "hue"]),
    ("descanso", &["rest", "break", "pausa", "salud", "health", "bienestar"]),
    ("agenda", &["calendar", "calendario", "tareas", "tasks", "recordatorios", "reminders"]),
    ("clima", &["weather", "tiempo"]),
    ("sistema", &["system", "pc", "equipo", "computadora"]),
    ("otro", &["other", "general", "otros"]),
];
const PRIORITIES: [(&str, &[&str]); 3] = [("baja", &["low"]), ("normal", &["medium", "media"]), ("alta", &["high", "urgent", "urgente"])];
/// Lo que puede abrir el botón de un aviso, en el dock
const PLACES: [(&str, &[&str]); 10] = [
    ("expenses", &["gastos", "finanzas"]),
    ("packages", &["paquetes"]),
    ("hue", &["foco", "luz"]),
    ("calendar", &["calendario", "agenda"]),
    ("timer", &["temporizador", "pomodoro"]),
    ("weather", &["clima"]),
    ("notifications", &["avisos", "notificaciones"]),
    ("productivity", &["tareas", "notas", "productividad"]),
    ("media", &["musica", "música"]),
    ("system", &["sistema"]),
];

fn canonical(list: &[(&'static str, &[&str])], raw: &str) -> Option<&'static str> {
    let wanted = raw.trim().to_lowercase();
    list.iter().find(|(id, aliases)| *id == wanted || aliases.contains(&wanted.as_str())).map(|(id, _)| *id)
}

/// Texto de un campo: sin caracteres de control y, como mucho, `max` caracteres
fn text(value: &Value, max: usize) -> Option<String> {
    let clean: String = value.as_str()?.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let trimmed = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    if trimmed.is_empty() {
        return None;
    }
    let mut out: String = trimmed.chars().take(max).collect();
    if trimmed.chars().count() > max {
        out.pop();
        out.push('…');
    }
    Some(out)
}

/// Un aviso de la IA, comprobado: { title, message, category, priority, model?, confidence?, action? }
pub fn normalize_notification(raw: &Value) -> Result<Value, String> {
    if !raw.is_object() {
        return Err("Se esperaba un objeto JSON".into());
    }
    let title = text(&raw["title"], 90).ok_or("Falta «title»")?;
    let message = text(&raw["message"], 320).ok_or("Falta «message»")?;
    let category = match raw["category"].as_str() {
        Some(c) => canonical(&CATEGORIES, c).ok_or_else(|| format!("Categoría desconocida: {}", c.chars().take(30).collect::<String>()))?,
        None => "otro",
    };
    let priority = match raw["priority"].as_str() {
        Some(p) => canonical(&PRIORITIES, p).ok_or("«priority» es baja, normal o alta")?,
        None => "normal",
    };
    let mut out = json!({ "title": title, "message": message, "category": category, "priority": priority });
    if let Some(model) = text(&raw["model"], 40) {
        out["model"] = json!(model);
    }
    if let Some(c) = raw["confidence"].as_f64() {
        // 0-1 o 0-100
        let c = if c > 1.0 { c / 100.0 } else { c };
        if (0.0..=1.0).contains(&c) {
            out["confidence"] = json!((c * 100.0).round() / 100.0);
        }
    }
    if let Some(ttl) = raw["ttlMinutes"].as_u64() {
        out["ttlMinutes"] = json!(ttl.clamp(1, 24 * 60));
    }
    if raw["action"].is_object() {
        let place = raw["action"]["open"].as_str().and_then(|p| canonical(&PLACES, p)).ok_or("«action.open» no es un sitio del dock")?;
        let label = text(&raw["action"]["label"], 28).unwrap_or_else(|| "Abrir".into());
        out["action"] = json!({ "label": label, "open": place });
    }
    Ok(out)
}

// --- Fechas (sin dependencias: la hora local sale del desfase que manda la UI) -----------------

fn civil_from_days(days: i64) -> (i64, u32, u32) {
    // Howard Hinnant, «chrono-compatible low-level date algorithms»
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// «2026-12-31T10:32:05-06:00»: la hora local de `epoch_ms` con ese desfase (minutos)
pub fn iso_local(epoch_ms: i64, offset_minutes: i64) -> String {
    let local = epoch_ms.div_euclid(1000) + offset_minutes * 60;
    let (days, secs) = (local.div_euclid(86_400), local.rem_euclid(86_400));
    let (y, m, d) = civil_from_days(days);
    let sign = if offset_minutes < 0 { '-' } else { '+' };
    let off = offset_minutes.abs();
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}{sign}{:02}:{:02}", secs / 3600, secs % 3600 / 60, secs % 60, off / 60, off % 60)
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

// --- Seguridad -----------------------------------------------------------------------------------

/// El Host de una petición a la propia PC (con o sin puerto). Otro nombre que apunte a 127.0.0.1
/// (el truco de una página web para llegar aquí) no vale
fn host_ok(host: Option<&str>) -> bool {
    let Some(host) = host else { return false };
    let name = host.rsplit_once(':').filter(|(_, port)| port.parse::<u16>().is_ok()).map_or(host, |(name, _)| name);
    matches!(name.to_ascii_lowercase().as_str(), "127.0.0.1" | "localhost")
}

// --- Configuración -------------------------------------------------------------------------------

#[derive(Clone, Debug)]
struct Config {
    enabled: bool,
    token: String,
}

fn load_config(file: &Path) -> Config {
    let saved = std::fs::read_to_string(file).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok()).unwrap_or(Value::Null);
    let token = saved["token"].as_str().filter(|t| t.len() >= 16).map(str::to_owned);
    let config = Config { enabled: saved["enabled"].as_bool().unwrap_or(false), token: token.clone().unwrap_or_else(remote::new_token) };
    if token.is_none() {
        save_config(file, &config);
    }
    config
}

fn save_config(file: &Path, config: &Config) {
    let text = serde_json::to_string_pretty(&json!({ "enabled": config.enabled, "token": config.token })).unwrap();
    if let Err(err) = paths::write_atomic(file, &text) {
        eprintln!("[ia local] no se pudo guardar la configuración: {err}");
    }
}

// --- La API ----------------------------------------------------------------------------------------

/// Qué hacer con un aviso aceptado: mandarlo al dock (con su número, para la respuesta). Y, con
/// uno que pidió el usuario, lo que hizo el dock con él
type OnNotify = Arc<dyn Fn(Value) + Send + Sync>;

pub struct AiApi {
    file: PathBuf,
    config: RwLock<Config>,
    /// Lo último que mandó la UI y cuándo
    snapshot: RwLock<Option<(Value, i64)>>,
    processes: Arc<Processes>,
    server: Mutex<Option<Arc<Server>>>,
    /// Err con el motivo si no pudo escuchar (el puerto ocupado)
    listening: Mutex<Option<Result<(), String>>>,
    on_notify: OnNotify,
    /// El dock está ejecutando el script de la IA (ai_script.rs): lo que llegue, lo pidió el usuario
    requested: Arc<AtomicBool>,
    on_result: OnNotify,
    /// Los avisos que esperan la respuesta del dock
    pending: Mutex<HashMap<u64, Sender<Value>>>,
    next_id: AtomicU64,
    /// Cuándo llegaron las últimas peticiones y los últimos avisos (para los límites)
    requests: Mutex<VecDeque<Instant>>,
    notices: Mutex<VecDeque<Instant>>,
    served: AtomicU64,
    last_request: Mutex<Option<i64>>,
}

pub fn start(
    app_data: &Path,
    processes: Arc<Processes>,
    requested: Arc<AtomicBool>,
    on_notify: impl Fn(Value) + Send + Sync + 'static,
    on_result: impl Fn(Value) + Send + Sync + 'static,
) -> Arc<AiApi> {
    let file = paths::data_file(app_data, FILE);
    let config = load_config(&file);
    let api = Arc::new(AiApi {
        file,
        config: RwLock::new(config.clone()),
        snapshot: RwLock::new(None),
        processes,
        server: Mutex::new(None),
        listening: Mutex::new(None),
        on_notify: Arc::new(on_notify),
        requested,
        on_result: Arc::new(on_result),
        pending: Mutex::new(HashMap::new()),
        next_id: AtomicU64::new(1),
        requests: Mutex::new(VecDeque::new()),
        notices: Mutex::new(VecDeque::new()),
        served: AtomicU64::new(0),
        last_request: Mutex::new(None),
    });
    if config.enabled {
        api.listen();
    }
    api
}

/// Cuenta una más en la ventana `window`; false si ya van `max`
fn allow(log: &Mutex<VecDeque<Instant>>, window: Duration, max: usize) -> bool {
    let mut log = log.lock().unwrap();
    let now = Instant::now();
    while log.front().is_some_and(|t| now.duration_since(*t) > window) {
        log.pop_front();
    }
    if log.len() >= max {
        return false;
    }
    log.push_back(now);
    true
}

impl AiApi {
    /// Para Configuración: { enabled, listening, error, port, url, token, publishedAt, served, lastRequestAt }
    pub fn info(&self) -> Value {
        let config = self.config.read().unwrap().clone();
        let (listening, error) = match &*self.listening.lock().unwrap() {
            Some(Ok(())) => (true, None),
            Some(Err(err)) => (false, Some(err.clone())),
            None => (false, None),
        };
        json!({
            "enabled": config.enabled,
            "listening": listening && config.enabled,
            "error": error,
            "port": PORT,
            "url": format!("http://127.0.0.1:{PORT}/api"),
            "token": config.token,
            "publishedAt": self.snapshot.read().unwrap().as_ref().map(|(_, at)| *at),
            "served": self.served.load(Ordering::Relaxed),
            "lastRequestAt": *self.last_request.lock().unwrap(),
        })
    }

    pub fn set_enabled(self: &Arc<Self>, enabled: bool) -> Value {
        let config = {
            let mut config = self.config.write().unwrap();
            config.enabled = enabled;
            config.clone()
        };
        save_config(&self.file, &config);
        if enabled {
            self.listen();
        } else {
            self.stop();
        }
        self.info()
    }

    /// Token nuevo: lo que tenía el anterior deja de poder leer
    pub fn regenerate_token(&self) -> Value {
        let config = {
            let mut config = self.config.write().unwrap();
            config.token = remote::new_token();
            config.clone()
        };
        save_config(&self.file, &config);
        self.info()
    }

    /// El estado que arma la UI del dock
    pub fn publish(&self, snapshot: Value) {
        *self.snapshot.write().unwrap() = Some((snapshot, now_ms()));
    }

    /// Lo que responde /api/state: lo de la UI y lo del momento. También lo enseña Configuración
    pub fn state(&self) -> Value {
        let (mut state, published) = self.snapshot.read().unwrap().clone().unwrap_or((json!({}), 0));
        if !state.is_object() {
            state = json!({});
        }
        let now = now_ms();
        let offset = state["time"]["utcOffsetMinutes"].as_i64().unwrap_or(0);
        if !state["meta"].is_object() {
            state["meta"] = json!({});
        }
        state["meta"]["servedAt"] = json!(iso_local(now, offset));
        state["meta"]["version"] = json!(env!("CARGO_PKG_VERSION"));
        state["meta"]["snapshotAgeSeconds"] = if published > 0 { json!((now - published) / 1000) } else { Value::Null };
        if state["time"].is_object() {
            state["time"]["now"] = json!(iso_local(now, offset));
            state["time"]["epochMs"] = json!(now);
        }
        // El equipo, si se comparte: la batería y lo que más trabaja ahora
        if state["meta"]["include"]["system"].as_bool() != Some(false) {
            if !state["system"].is_object() {
                state["system"] = json!({});
            }
            state["system"]["battery"] = crate::taskbar::battery();
            state["system"]["busyPrograms"] = Value::Array(self.processes.top(8, 1.0).iter().map(|b| b.to_json()).collect());
        }
        state
    }

    /// Una respuesta del dock a un aviso (`id`: el que llevaba)
    pub fn notify_result(&self, id: u64, result: Value) {
        if let Some(tx) = self.pending.lock().unwrap().remove(&id) {
            let _ = tx.send(result);
        }
    }

    fn listen(self: &Arc<Self>) {
        if self.server.lock().unwrap().is_some() {
            return;
        }
        let server = match Server::http(("127.0.0.1", PORT)) {
            Ok(server) => Arc::new(server),
            Err(err) => {
                eprintln!("[ia local] no se pudo escuchar en el puerto {PORT}: {err}");
                let busy = err.downcast_ref::<std::io::Error>().is_some_and(|e| e.kind() == std::io::ErrorKind::AddrInUse);
                let reason = if busy { format!("El puerto {PORT} está ocupado: ¿hay otra copia del dock abierta?") } else { format!("No se pudo abrir el puerto {PORT}: {err}") };
                *self.listening.lock().unwrap() = Some(Err(reason));
                return;
            }
        };
        *self.listening.lock().unwrap() = Some(Ok(()));
        *self.server.lock().unwrap() = Some(Arc::clone(&server));
        println!("[ia local] http://127.0.0.1:{PORT}/api (el token está en Configuración › IA local)");
        let api = Arc::clone(self);
        std::thread::Builder::new()
            .name("ai-api".into())
            .spawn(move || {
                for req in server.incoming_requests() {
                    api.handle(req);
                }
            })
            .ok();
    }

    fn stop(&self) {
        if let Some(server) = self.server.lock().unwrap().take() {
            server.unblock();
        }
        *self.listening.lock().unwrap() = None;
    }

    fn handle(self: &Arc<Self>, req: Request) {
        if !host_ok(header(&req, "Host")) || header(&req, "Origin").is_some() {
            return respond_json(req, 403, json!({ "error": "Solo para programas de esta PC" }));
        }
        if !allow(&self.requests, Duration::from_secs(10), REQUESTS_PER_WINDOW) {
            return respond_json(req, 429, json!({ "error": "Demasiadas peticiones" }));
        }
        let url = req.url().to_owned();
        let path = url.split('?').next().unwrap_or("").trim_end_matches('/').to_owned();
        if path == "/api/health" {
            return respond_json(req, 200, json!({ "ok": true, "name": "My Dock", "version": env!("CARGO_PKG_VERSION") }));
        }
        let token = self.config.read().unwrap().token.clone();
        if !remote::safe_eq(&remote::read_token(&req), &token) {
            return respond_json(req, 401, json!({ "error": "Falta el token o no es el de Configuración › IA local" }));
        }
        *self.last_request.lock().unwrap() = Some(now_ms());
        self.served.fetch_add(1, Ordering::Relaxed);
        let pretty = query_param(&url, "pretty").is_some_and(|v| v == "1" || v == "true");
        let json_reply = |req: Request, status: u16, body: Value| {
            if pretty {
                let text = serde_json::to_string_pretty(&body).unwrap_or_default();
                let res = Response::from_string(text).with_status_code(status).with_header(remote::h("Content-Type", "application/json; charset=utf-8"));
                let _ = req.respond(res);
            } else {
                respond_json(req, status, body);
            }
        };

        match (req.method(), path.as_str()) {
            (Method::Get, "/api") => json_reply(req, 200, index()),
            (Method::Get, "/api/state") => json_reply(req, 200, self.state()),
            (Method::Get, p) if p.starts_with("/api/state/") => {
                let name = &p["/api/state/".len()..];
                let state = self.state();
                match state.get(name) {
                    Some(section) => json_reply(req, 200, json!({ name: section })),
                    None => json_reply(req, 404, json!({ "error": "No existe esa sección", "sections": sections(&state) })),
                }
            }
            (Method::Get, "/api/summary") => {
                let state = self.state();
                let now = state["meta"]["servedAt"].as_str().unwrap_or_default();
                let summary = match state["summary"].as_str() {
                    Some(text) => format!("Ahora: {now}\n{text}"),
                    None => "El dock aún no ha mandado su estado.".to_owned(),
                };
                let res = Response::from_string(summary).with_header(remote::h("Content-Type", "text/plain; charset=utf-8"));
                let _ = req.respond(res);
            }
            (Method::Get, "/api/processes") => {
                let list: Vec<Value> = self.processes.top(15, 0.0).iter().map(|b| b.to_json()).collect();
                json_reply(req, 200, json!({ "processes": list, "cpus": std::thread::available_parallelism().map_or(1, |n| n.get()) }))
            }
            (Method::Post, "/api/notify") => self.notify(req),
            (_, "/api/notify") => json_reply(req, 405, json!({ "error": "Usa POST con el aviso en JSON" })),
            (Method::Get, _) => json_reply(req, 404, json!({ "error": "No existe", "see": "/api" })),
            _ => json_reply(req, 405, json!({ "error": "Solo lectura: GET (y POST en /api/notify)" })),
        }
    }

    fn notify(self: &Arc<Self>, mut req: Request) {
        let mut body = Vec::new();
        if req.as_reader().take(MAX_BODY + 1).read_to_end(&mut body).is_err() {
            return respond_json(req, 400, json!({ "error": "No se pudo leer el cuerpo" }));
        }
        if body.len() as u64 > MAX_BODY {
            return respond_json(req, 413, json!({ "error": "Aviso demasiado grande" }));
        }
        let Ok(raw) = serde_json::from_slice::<Value>(&body) else {
            return respond_json(req, 400, json!({ "error": "JSON inválido" }));
        };
        let mut notification = match normalize_notification(&raw) {
            Ok(n) => n,
            Err(err) => return respond_json(req, 400, json!({ "error": err })),
        };
        if !allow(&self.notices, Duration::from_secs(60), NOTIFY_PER_MINUTE) {
            return respond_json(req, 429, json!({ "error": "Demasiados avisos seguidos" }));
        }
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        notification["id"] = json!(format!("ai-{}-{id}", now_ms()));
        notification["request"] = json!(id);
        notification["receivedAt"] = json!(now_ms());
        let requested = self.requested.load(Ordering::SeqCst);
        if requested {
            notification["requested"] = json!(true);
        }
        let (tx, rx) = mpsc::channel();
        self.pending.lock().unwrap().insert(id, tx);
        (self.on_notify)(notification.clone());
        let result = rx.recv_timeout(NOTIFY_WAIT);
        self.pending.lock().unwrap().remove(&id);
        if requested {
            (self.on_result)(answered(&notification, result.as_ref().ok()));
        }
        match result {
            Ok(result) => {
                let mut body = Map::new();
                body.insert("ok".into(), json!(true));
                body.insert("id".into(), notification["id"].clone());
                if let Some(obj) = result.as_object() {
                    for (k, v) in obj {
                        if k == "shown" || k == "reason" {
                            body.insert(k.clone(), v.clone());
                        }
                    }
                }
                respond_json(req, 200, Value::Object(body))
            }
            Err(_) => respond_json(req, 202, json!({ "ok": true, "id": notification["id"], "shown": null, "reason": "El dock no respondió a tiempo" })),
        }
    }
}

/// Lo que contestó la IA y lo que hizo el dock (para la barra: ai_script.rs). Sin respuesta del
/// dock, `shown` es null
fn answered(notification: &Value, result: Option<&Value>) -> Value {
    let mut out = json!({
        "title": notification["title"],
        "message": notification["message"],
        "category": notification["category"],
        "priority": notification["priority"],
        "at": notification["receivedAt"],
        "shown": result.map_or(Value::Null, |r| r["shown"].clone()),
        "reason": result.map_or_else(|| json!("El dock no respondió a tiempo"), |r| r["reason"].clone()),
    });
    for key in ["model", "confidence", "action"] {
        if !notification[key].is_null() {
            out[key] = notification[key].clone();
        }
    }
    out
}

fn sections(state: &Value) -> Vec<String> {
    state.as_object().map(|o| o.keys().filter(|k| *k != "summary").cloned().collect()).unwrap_or_default()
}

/// Lo que hay, para quien llega sin saber nada (también para el modelo)
fn index() -> Value {
    json!({
        "name": "My Dock · API para la IA local",
        "version": env!("CARGO_PKG_VERSION"),
        "auth": "Authorization: Bearer <token> (o la cabecera X-Dock-Token, o ?token=)",
        "endpoints": {
            "GET /api/state": "Todo el estado del dock (?pretty=1 con sangría)",
            "GET /api/state/<sección>": "Una sección (mira meta.sections en /api/state)",
            "GET /api/summary": "Un resumen en texto plano, para el prompt del modelo",
            "GET /api/processes": "Los programas que más CPU usan ahora",
            "POST /api/notify": "Un aviso para el usuario: { title, message, category, priority, model, confidence, action: { label, open } }",
        },
        "notify": {
            "category": CATEGORIES.iter().map(|(id, _)| *id).collect::<Vec<_>>(),
            "priority": PRIORITIES.iter().map(|(id, _)| *id).collect::<Vec<_>>(),
            "action.open": PLACES.iter().map(|(id, _)| *id).collect::<Vec<_>>(),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_dates() {
        // 2026-12-31 16:32:05 UTC
        let ms = 1_798_734_725_000;
        assert_eq!(iso_local(ms, 0), "2026-12-31T16:32:05+00:00");
        assert_eq!(iso_local(ms, -360), "2026-12-31T10:32:05-06:00");
        // Pasada la medianoche con el desfase: ya es el día siguiente (y el año)
        assert_eq!(iso_local(ms, 8 * 60), "2027-01-01T00:32:05+08:00");
        assert_eq!(iso_local(951_782_400_000, 0), "2000-02-29T00:00:00+00:00");
    }

    #[test]
    fn only_requests_to_this_pc() {
        for ok in ["127.0.0.1:47210", "localhost:47210", "LOCALHOST", "127.0.0.1"] {
            assert!(host_ok(Some(ok)), "{ok}");
        }
        for bad in ["evil.example:47210", "127.0.0.1.nip.io:47210", "203.0.113.5:47210", ""] {
            assert!(!host_ok(Some(bad)), "{bad}");
        }
        assert!(!host_ok(None));
    }

    #[test]
    fn notifications_are_checked() {
        let n = normalize_notification(&json!({
            "title": "  Tu presupuesto\nde comida  ",
            "message": "Llevas el 85 %",
            "category": "Finance",
            "priority": "high",
            "model": "llama3.2",
            "confidence": 80,
            "action": { "label": "Ver mis gastos", "open": "gastos" },
        }))
        .unwrap();
        assert_eq!(n["title"], "Tu presupuesto de comida");
        assert_eq!(n["category"], "finanzas");
        assert_eq!(n["priority"], "alta");
        assert_eq!(n["confidence"], 0.8);
        assert_eq!(n["action"], json!({ "label": "Ver mis gastos", "open": "expenses" }));
        // Lo que falta o no se entiende
        assert!(normalize_notification(&json!({ "title": "Hola" })).is_err());
        assert!(normalize_notification(&json!({ "title": "a", "message": "b", "category": "nada" })).is_err());
        assert!(normalize_notification(&json!({ "title": "a", "message": "b", "action": { "open": "c:\\windows" } })).is_err());
        assert!(normalize_notification(&json!("texto")).is_err());
        // Sin categoría ni prioridad: otro, normal; lo largo se corta
        let long = normalize_notification(&json!({ "title": "x".repeat(200), "message": "y" })).unwrap();
        assert_eq!(long["category"], "otro");
        assert_eq!(long["priority"], "normal");
        assert_eq!(long["title"].as_str().unwrap().chars().count(), 90);
    }

    #[test]
    fn what_the_user_asked_for() {
        let n = normalize_notification(&json!({ "title": "Tu día", "message": "Revisión a las 9:00", "category": "agenda", "model": "qwen3.5:9b", "confidence": 0.9 })).unwrap();
        let mut n = n;
        n["receivedAt"] = json!(1_798_734_725_000_i64);
        let shown = answered(&n, Some(&json!({ "shown": true })));
        assert_eq!(shown["shown"], true);
        assert_eq!(shown["model"], "qwen3.5:9b");
        assert_eq!(shown["at"], 1_798_734_725_000_i64);
        assert!(shown.get("action").is_none());
        // Sin respuesta del dock
        let late = answered(&n, None);
        assert!(late["shown"].is_null());
        assert_eq!(late["reason"], "El dock no respondió a tiempo");
    }

    #[test]
    fn rate_limits() {
        let log = Mutex::new(VecDeque::new());
        assert!((0..3).all(|_| allow(&log, Duration::from_secs(60), 3)));
        assert!(!allow(&log, Duration::from_secs(60), 3));
    }
}
