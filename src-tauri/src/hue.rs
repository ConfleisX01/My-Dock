//! Luz Philips Hue por Bluetooth.
//!
//! El servicio en Python (hue/hue_service.py, que usa hue/hue_controller.py) habla por líneas
//! JSON: stdout trae el estado ("status", "state", "catalog", "error") y stdin recibe los
//! comandos ya validados aquí (la UI nunca manda texto libre al proceso). Solo corre mientras
//! la píldora está activada en Configuración › Píldoras; la UI la muestra cuando el foco conecta.
//!
//! Al desactivarla (o cerrar el dock) se cierra stdin: el servicio se desconecta del foco y
//! termina solo. Si no lo hace en STOP_KILL, se mata.
//!
//! El foco lo elige la UI (set_address, guardado en los ajustes); sin él, el servicio usa la
//! variable de entorno MY_DOCK_HUE_ADDRESS. scan() lanza el servicio con --scan para buscar los
//! focos cercanos.
//!
//! El teléfono la controla a través de la PC, sin conectarse al foco (route, desde el servidor de
//! remote.rs y con el token):
//!
//!   GET  /hue  -> { status, message, state, catalog, error: { id, message } | null, rev, now }
//!                 (con ?rev=<rev>, 304 si no cambió nada; now: la hora de la PC, en ms)
//!   POST /hue  <- { "cmd": "brightness", "value": 40 }: los mismos comandos que la UI, con la
//!                 misma lista blanca -> { ok: true } o { error } (503 si la luz no está conectada;
//!                 con ?reply=text, una línea)

use crate::remote::{query_param, respond_empty, respond_json};
use crate::share::{respond_error, respond_text, wants_text};
use serde_json::{Map, Value, json};
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tiny_http::{Method, Request};

const RESTART_DELAY: Duration = Duration::from_secs(5);
/// Caídas seguidas antes de conectar: después se deja de reintentar
const MAX_QUICK_CRASHES: u32 = 5;
/// Margen para que se desconecte del foco antes de matarlo
const STOP_KILL: Duration = Duration::from_secs(6);
/// Falta Python o HueBLE: reintentar no sirve
const EXIT_UNAVAILABLE: i32 = 3;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// Segundos buscando focos (scan)
const SCAN_SECONDS: u32 = 10;
/// Un comando del teléfono (el más largo, guardar una escena, ocupa menos de 200 bytes)
const MAX_COMMAND: u64 = 2 * 1024;

type Emit = Box<dyn Fn(&str, &Value) + Send + Sync>;
/// La entrada del servicio (en las pruebas, un búfer)
type Input = Box<dyn Write + Send>;

/// Intérprete a probar y sus argumentos previos ("py" necesita "-3")
pub type Candidate = (OsString, Vec<String>);

/// Intérpretes a probar, en orden. MY_DOCK_PYTHON permite indicar uno concreto
pub fn python_candidates() -> Vec<Candidate> {
    let mut list = Vec::new();
    if let Some(exe) = std::env::var_os("MY_DOCK_PYTHON").filter(|v| !v.is_empty()) {
        list.push((exe, Vec::new()));
    }
    list.push(("python".into(), Vec::new()));
    list.push(("py".into(), vec!["-3".into()]));
    list
}

pub struct Hue {
    candidates: Vec<Candidate>,
    /// None si no se encontró hue_service.py
    script: Option<PathBuf>,
    scenes: PathBuf,
    emit: Emit,
    /// Cuándo arrancó (ms): con él, la revisión del teléfono no se repite al reiniciar el dock
    boot: u64,
    inner: Mutex<Inner>,
}

struct Inner {
    enabled: bool,
    /// Foco elegido en la UI ("AA:BB:CC:DD:EE:FF"); None = el de MY_DOCK_HUE_ADDRESS
    address: Option<String>,
    /// Cambia en cada activación y desactivación: el supervisor de un proceso viejo lo ve y se
    /// retira sin tocar el estado
    run: u64,
    child: Option<Arc<Mutex<Child>>>,
    stdin: Option<Input>,
    quick_crashes: u32,
    status: String,
    message: String,
    state: Value,
    catalog: Value,
    /// Sube con cada cambio de conexión, estado, catálogo o error: el teléfono pregunta con ?rev=
    changes: u64,
    /// El último error del servicio y cuántos van (el teléfono enseña cada uno una vez)
    errors: u64,
    error: Option<String>,
}

impl Hue {
    /// Arranca apagado hasta que la UI llame a set_enabled(true). `emit(evento, payload)` avisa
    /// con hue:status, hue:state, hue:catalog y hue:error
    pub fn new(
        candidates: Vec<Candidate>,
        script: Option<PathBuf>,
        scenes: PathBuf,
        emit: impl Fn(&str, &Value) + Send + Sync + 'static,
    ) -> Arc<Self> {
        Arc::new(Self {
            candidates,
            script,
            scenes,
            emit: Box::new(emit),
            boot: now_ms(),
            inner: Mutex::new(Inner {
                enabled: false,
                address: None,
                run: 0,
                child: None,
                stdin: None,
                quick_crashes: 0,
                status: "off".into(),
                message: String::new(),
                state: Value::Null,
                catalog: Value::Null,
                changes: 0,
                errors: 0,
                error: None,
            }),
        })
    }

    pub fn set_enabled(self: &Arc<Self>, value: bool) {
        let mut inner = self.inner.lock().unwrap();
        if inner.enabled == value {
            return;
        }
        inner.enabled = value;
        inner.run += 1;
        if value {
            inner.quick_crashes = 0;
            if inner.status == "off" || inner.status == "unavailable" {
                self.set_status(&mut inner, "searching", "");
            }
            self.start(&inner);
        } else {
            Self::shutdown(&mut inner, true);
            self.set_status(&mut inner, "off", "");
        }
    }

    /// Cambia el foco (None = el de la variable de entorno). Si el servicio corre, se relanza
    /// con el nuevo. false si la dirección no es válida
    pub fn set_address(self: &Arc<Self>, address: Option<&str>) -> bool {
        let address = match address.map(str::trim).filter(|a| !a.is_empty()) {
            Some(a) if is_mac(a) => Some(a.to_ascii_uppercase()),
            Some(_) => return false,
            None => None,
        };
        let mut inner = self.inner.lock().unwrap();
        if inner.address == address {
            return true;
        }
        inner.address = address;
        if inner.enabled {
            inner.run += 1;
            inner.quick_crashes = 0;
            Self::shutdown(&mut inner, true);
            self.set_status(&mut inner, "searching", "Buscando el foco elegido");
            self.start(&inner);
        }
        true
    }

    fn start(self: &Arc<Self>, inner: &Inner) {
        let run = inner.run;
        let hue = Arc::clone(self);
        std::thread::spawn(move || hue.supervise(run));
    }

    /// Busca los focos Hue cercanos (bloquea unos SCAN_SECONDS). Devuelve
    /// { ok, devices: [{ address, name, rssi }], error? }
    pub fn scan(&self) -> Value {
        let fail = |message: &str| json!({ "ok": false, "devices": [], "error": message });
        let Some(script) = &self.script else { return fail("No se encontró hue_service.py") };

        for (exe, prefix) in &self.candidates {
            let output = Command::new(exe)
                .args(prefix)
                .arg("-u")
                .arg(script)
                .args(["--scan", "--timeout", &SCAN_SECONDS.to_string()])
                .env("PYTHONIOENCODING", "utf-8")
                .env("PYTHONUTF8", "1")
                .stdin(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .output();
            let Ok(output) = output else { continue }; // ese intérprete no existe
            let stderr = String::from_utf8_lossy(&output.stderr);
            if !stderr.trim().is_empty() {
                forward_stderr(stderr.as_bytes());
            }
            return parse_scan(&String::from_utf8_lossy(&output.stdout));
        }
        fail("No se encontró Python (instálalo o define MY_DOCK_PYTHON)")
    }

    /// Valida el comando y lo manda al servicio. false si no es válido o no hay servicio
    pub fn command(&self, raw: &Value) -> bool {
        let Some(command) = sanitize(raw) else { return false };
        Self::write(&mut self.inner.lock().unwrap(), &command)
    }

    /// Para el teléfono (POST /hue): como command, pero dice por qué no llegó (código HTTP y
    /// motivo). Sin el foco conectado no se manda nada: el servicio solo respondería con un error
    pub fn send(&self, raw: &Value) -> Result<(), (u16, String)> {
        let Some(command) = sanitize(raw) else {
            return Err((400, "Ese comando no es válido".into()));
        };
        let mut inner = self.inner.lock().unwrap();
        if inner.status != "connected" {
            return Err((503, not_connected(&inner.status, &inner.message)));
        }
        if Self::write(&mut inner, &command) { Ok(()) } else { Err((503, "El servicio de la luz no responde".into())) }
    }

    /// Una línea al servicio. Si el proceso ya terminó, la escritura falla (como el EPIPE en Node)
    fn write(inner: &mut Inner, line: &str) -> bool {
        let Some(stdin) = inner.stdin.as_mut() else { return false };
        writeln!(stdin, "{line}").and_then(|_| stdin.flush()).is_ok()
    }

    pub fn snapshot(&self) -> Value {
        let inner = self.inner.lock().unwrap();
        json!({ "status": inner.status, "message": inner.message, "state": inner.state, "catalog": inner.catalog })
    }

    /// La revisión de lo que ve el teléfono: cambia con la conexión, el estado, el catálogo, cada
    /// error y al reiniciar el dock
    pub fn rev(&self) -> String {
        Self::rev_of(self.boot, &self.inner.lock().unwrap())
    }

    fn rev_of(boot: u64, inner: &Inner) -> String {
        format!("{boot}-{}", inner.changes)
    }

    /// Para el teléfono (GET /hue): lo de snapshot, el último error del servicio (con su número,
    /// para enseñar cada uno una vez), la revisión y la hora de la PC (así la cuenta atrás del
    /// temporizador no depende del reloj del teléfono)
    pub fn phone(&self) -> Value {
        let inner = self.inner.lock().unwrap();
        json!({
            "status": inner.status,
            "message": inner.message,
            "state": inner.state,
            "catalog": inner.catalog,
            "error": inner.error.as_ref().map(|message| json!({ "id": inner.errors, "message": message })),
            "rev": Self::rev_of(self.boot, &inner),
            "now": now_ms(),
        })
    }

    /// Pruebas del servidor: una línea como si la mandara el servicio
    #[cfg(test)]
    pub(crate) fn feed(&self, line: &str) {
        let run = self.inner.lock().unwrap().run;
        self.handle_line(run, line);
    }

    /// Pruebas del servidor: lo que se le mande al servicio va a `input`
    #[cfg(test)]
    pub(crate) fn attach(&self, input: Input) {
        self.inner.lock().unwrap().stdin = Some(input);
    }

    /// Al cerrar el dock: cierra stdin y deja que el servicio se desconecte y termine solo
    pub fn stop(&self) {
        let mut inner = self.inner.lock().unwrap();
        inner.enabled = false;
        inner.run += 1;
        Self::shutdown(&mut inner, false);
    }

    /// Cierra stdin: el servicio se desconecta del foco y termina; con `kill`, si no lo hace a
    /// tiempo se mata
    fn shutdown(inner: &mut Inner, kill: bool) {
        inner.stdin = None;
        let Some(child) = inner.child.take() else { return };
        if kill {
            std::thread::spawn(move || {
                std::thread::sleep(STOP_KILL);
                let mut child = child.lock().unwrap();
                if matches!(child.try_wait(), Ok(None)) {
                    eprintln!("[dock] hue: el servicio no terminó a tiempo; se cierra a la fuerza");
                    let _ = child.kill();
                }
            });
        }
    }

    fn set_status(&self, inner: &mut Inner, status: &str, message: &str) {
        if inner.status == status && inner.message == message {
            return;
        }
        inner.status = status.into();
        inner.message = message.into();
        if status != "connected" {
            inner.state = Value::Null; // sin conexión no hay estado que mostrar
        }
        inner.changes += 1;
        (self.emit)("hue:status", &json!({ "status": status, "message": message }));
    }

    /// Lanza el servicio y lo relanza si cae, mientras siga siendo la activación `run`
    fn supervise(&self, run: u64) {
        loop {
            let Some((child, stdout)) = self.launch(run) else { return };

            // read_until + from_utf8_lossy: una línea mal codificada no corta la lectura
            let mut reader = BufReader::new(stdout);
            let mut buf = Vec::new();
            while matches!(reader.read_until(b'\n', &mut buf), Ok(n) if n > 0) {
                self.handle_line(run, &String::from_utf8_lossy(&buf));
                buf.clear();
            }
            let code = wait(&child);

            let mut inner = self.inner.lock().unwrap();
            if inner.run != run {
                return; // desactivada mientras corría: set_enabled ya puso el estado
            }
            inner.child = None;
            inner.stdin = None;
            if code == Some(EXIT_UNAVAILABLE) {
                if inner.status != "unavailable" {
                    self.set_status(&mut inner, "unavailable", "Falta HueBLE en Python");
                }
                return;
            }
            eprintln!("[dock] hue: el servicio terminó (código {code:?})");
            self.set_status(&mut inner, "searching", "El servicio de la luz se reinicia");
            inner.quick_crashes += 1;
            if inner.quick_crashes > MAX_QUICK_CRASHES {
                self.set_status(&mut inner, "unavailable", "El servicio de la luz falla al arrancar (ver la consola)");
                return;
            }
            drop(inner);

            std::thread::sleep(RESTART_DELAY);
            if self.inner.lock().unwrap().run != run {
                return;
            }
        }
    }

    /// Prueba los intérpretes en orden; el primero que arranca se queda
    fn launch(&self, run: u64) -> Option<(Arc<Mutex<Child>>, ChildStdout)> {
        let unavailable = |message: &str| {
            let mut inner = self.inner.lock().unwrap();
            if inner.run == run {
                self.set_status(&mut inner, "unavailable", message);
            }
        };
        let Some(script) = &self.script else {
            unavailable("No se encontró hue_service.py");
            return None;
        };
        let address = self.inner.lock().unwrap().address.clone();
        let address_args = address.iter().flat_map(|a| ["--address", a.as_str()]);

        for (exe, prefix) in &self.candidates {
            let spawned = Command::new(exe)
                .args(prefix)
                .arg("-u")
                .arg(script)
                .arg("--scenes")
                .arg(&self.scenes)
                .args(address_args.clone())
                .env("PYTHONIOENCODING", "utf-8")
                .env("PYTHONUTF8", "1")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
            let mut child = match spawned {
                Ok(child) => child,
                // Ese intérprete no existe: se prueba el siguiente
                Err(_) => continue,
            };

            let stdout = child.stdout.take().expect("stdout con pipe");
            if let Some(stderr) = child.stderr.take() {
                std::thread::spawn(move || forward_stderr(stderr));
            }
            let stdin = child.stdin.take();
            let child = Arc::new(Mutex::new(child));

            let mut inner = self.inner.lock().unwrap();
            if inner.run != run {
                // Desactivada mientras arrancaba: sin stdin termina enseguida (aún no conectó)
                drop(stdin);
                return None;
            }
            inner.stdin = stdin.map(|s| Box::new(s) as Input);
            inner.child = Some(Arc::clone(&child));
            return Some((child, stdout));
        }

        unavailable("No se encontró Python (instálalo o define MY_DOCK_PYTHON)");
        None
    }

    fn handle_line(&self, run: u64, line: &str) {
        let Ok(Value::Object(mut msg)) = serde_json::from_str::<Value>(line.trim()) else { return };
        let mut inner = self.inner.lock().unwrap();
        if inner.run != run {
            return; // un proceso que se está cerrando ya no cuenta
        }

        match msg.remove("type").as_ref().and_then(Value::as_str) {
            Some("status") => {
                let Some(status) = msg.get("status").and_then(Value::as_str) else { return };
                let message = msg.get("message").and_then(Value::as_str).unwrap_or("");
                if status == "connected" {
                    inner.quick_crashes = 0;
                }
                if status != "searching" || inner.status != "searching" {
                    let sep = if message.is_empty() { "" } else { ": " };
                    println!("[dock] hue ({status}){sep}{message}");
                }
                self.set_status(&mut inner, status, message);
            }
            Some("state") => {
                inner.state = Value::Object(msg);
                inner.changes += 1;
                (self.emit)("hue:state", &inner.state);
            }
            Some("catalog") => {
                inner.catalog = Value::Object(msg);
                inner.changes += 1;
                (self.emit)("hue:catalog", &inner.catalog);
            }
            Some("error") => {
                if let Some(message) = msg.get("message").and_then(Value::as_str) {
                    inner.errors += 1;
                    inner.error = Some(message.to_owned());
                    inner.changes += 1;
                    (self.emit)("hue:error", &json!(message));
                }
            }
            _ => {}
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// Por qué el teléfono no puede cambiar la luz ahora
fn not_connected(status: &str, message: &str) -> String {
    match status {
        "off" => "La luz está desactivada en la PC: actívala en Configuración › Píldoras".into(),
        "searching" => "La PC todavía está buscando el foco".into(),
        _ if !message.is_empty() => message.into(),
        _ => "La luz no está disponible en la PC".into(),
    }
}

// --- Teléfono (GET y POST /hue; remote.rs ya comprobó el token) -----------------------------------

pub fn route(hue: &Arc<Hue>, req: Request, path: &str) {
    if path != "/hue" {
        return respond_empty(req, 404);
    }
    if *req.method() == Method::Get {
        if query_param(req.url(), "rev") == Some(hue.rev().as_str()) {
            return respond_empty(req, 304);
        }
        return respond_json(req, 200, hue.phone());
    }
    if *req.method() == Method::Post {
        // El cuerpo se lee en otro hilo: un cliente lento no bloquea al servidor
        let hue = Arc::clone(hue);
        std::thread::spawn(move || read_and_send(&hue, req));
        return;
    }
    respond_empty(req, 405)
}

fn read_and_send(hue: &Hue, mut req: Request) {
    let mut body = Vec::new();
    if req.as_reader().take(MAX_COMMAND + 1).read_to_end(&mut body).is_err() {
        return respond_error(req, 400, json!({ "error": "No se pudo leer el comando" }));
    }
    if body.len() as u64 > MAX_COMMAND {
        return respond_error(req, 413, json!({ "error": "El comando es demasiado largo" }));
    }
    let Ok(command) = serde_json::from_slice::<Value>(&body) else {
        return respond_error(req, 400, json!({ "error": "El comando no es JSON" }));
    };
    match hue.send(&command) {
        Ok(()) if wants_text(&req) => respond_text(req, 200, "✓ Hecho"),
        Ok(()) => respond_json(req, 200, json!({ "ok": true })),
        Err((status, error)) => respond_error(req, status, json!({ "error": error })),
    }
}

/// Espera al proceso sin bloquear su Mutex (el plazo de STOP_KILL también lo necesita)
fn wait(child: &Mutex<Child>) -> Option<i32> {
    loop {
        match child.lock().unwrap().try_wait() {
            Ok(Some(status)) => return status.code(),
            Ok(None) => {}
            Err(_) => return None,
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn forward_stderr(stderr: impl Read) {
    for line in BufReader::new(stderr).lines().map_while(Result::ok) {
        if !line.trim().is_empty() {
            eprintln!("[hue] {}", line.trim());
        }
    }
}

/// "AA:BB:CC:DD:EE:FF" (mayúsculas o minúsculas)
pub fn is_mac(s: &str) -> bool {
    let parts: Vec<&str> = s.split(':').collect();
    parts.len() == 6 && parts.iter().all(|p| p.len() == 2 && p.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// Salida de `hue_service.py --scan` -> { ok, devices, error? }. Solo pasan direcciones válidas
fn parse_scan(stdout: &str) -> Value {
    for line in stdout.lines().rev() {
        let Ok(Value::Object(msg)) = serde_json::from_str::<Value>(line.trim()) else { continue };
        match msg.get("type").and_then(Value::as_str) {
            Some("scan") => {
                let devices: Vec<Value> = msg
                    .get("devices")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(|d| {
                        let address = d.get("address")?.as_str().filter(|a| is_mac(a))?.to_ascii_uppercase();
                        let name = d.get("name").and_then(Value::as_str).map(|n| n.chars().take(64).collect::<String>());
                        let rssi = d.get("rssi").and_then(Value::as_i64);
                        Some(json!({ "address": address, "name": name, "rssi": rssi }))
                    })
                    .collect();
                return match msg.get("error").and_then(Value::as_str) {
                    Some(error) => json!({ "ok": false, "devices": devices, "error": error }),
                    None => json!({ "ok": true, "devices": devices }),
                };
            }
            // Falta HueBLE (sale con código 3 tras avisar)
            Some("status") => {
                let message = msg.get("message").and_then(Value::as_str).unwrap_or("El servicio de la luz no está disponible");
                return json!({ "ok": false, "devices": [], "error": message });
            }
            _ => {}
        }
    }
    json!({ "ok": false, "devices": [], "error": "El servicio de la luz no respondió (ver la consola)" })
}

// --- Validación de comandos (lista blanca) ---------------------------------------------------------

/// Número finito acotado a [min, max]
fn num(v: &Value, min: f64, max: f64) -> Option<f64> {
    v.as_f64().filter(|n| n.is_finite()).map(|n| n.clamp(min, max))
}

/// Como JSON.stringify en JS: los enteros sin ".0"
fn number(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 1e15 { json!(n as i64) } else { json!(n) }
}

fn key(v: &Value) -> Option<&str> {
    v.as_str().filter(|s| (1..=48).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'))
}

fn is_hex_color(v: &Value) -> bool {
    v.as_str().is_some_and(|s| s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit()))
}

/// Boolean(v) de JS
fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// Comando de la UI -> línea JSON para el servicio. None si no está en la lista blanca o sus
/// argumentos no son válidos
pub fn sanitize(c: &Value) -> Option<String> {
    let cmd = c.get("cmd")?.as_str()?;
    let speed = || number(num(&c["speed"], 1.0, 10.0).unwrap_or(5.0));
    let mut args = Map::new();
    let mut set = |k: &str, v: Value| {
        args.insert(k.into(), v);
    };

    match cmd {
        "power" => {
            set("on", json!(truthy(&c["on"])));
            if let Some(fade) = num(&c["fade"], 0.0, 60.0) {
                set("fade", number(fade));
            }
        }
        "toggle" | "random" | "stop" | "timer_cancel" | "refresh" => {}
        "brightness" => set("value", number(num(&c["value"], 1.0, 100.0)?.round())),
        "color" if is_hex_color(&c["color"]) => set("color", c["color"].clone()),
        "temperature" => set("kelvin", number(num(&c["kelvin"], 2000.0, 6500.0)?.round())),
        "scene" | "delete_scene" => set("key", json!(key(&c["key"])?)),
        "effect" | "animation" => {
            set("key", json!(key(&c["key"])?));
            set("speed", speed());
        }
        "wake" | "sleep" => set("minutes", number(num(&c["minutes"], 1.0, 120.0)?)),
        "timer" => set("minutes", number(num(&c["minutes"], 1.0, 1440.0)?)),
        "save_scene" => {
            let name = c["name"].as_str()?.trim();
            if name.is_empty() {
                return None;
            }
            set("name", json!(name.chars().take(40).collect::<String>()));
        }
        _ => return None,
    }

    let mut out = Map::new();
    out.insert("cmd".into(), json!(cmd));
    out.extend(args);
    Some(Value::Object(out).to_string())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::mpsc;

    /// Lo que se le escribe al servicio, para leerlo después
    #[derive(Clone, Default)]
    pub(crate) struct SharedBuf(Arc<Mutex<Vec<u8>>>);

    impl SharedBuf {
        pub(crate) fn text(&self) -> String {
            String::from_utf8_lossy(&self.0.lock().unwrap()).into_owned()
        }
    }

    impl Write for SharedBuf {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(buf);
            Ok(buf.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    fn parsed(c: Value) -> Option<Value> {
        sanitize(&c).map(|s| serde_json::from_str(&s).unwrap())
    }

    #[test]
    fn phone_view_and_send() {
        let hue = Hue::new(Vec::new(), None, "s.json".into(), |_, _| {});
        let view = hue.phone();
        assert_eq!((view["status"].as_str(), view["state"].is_null(), view["error"].is_null()), (Some("off"), true, true));
        let rev = hue.rev();
        assert_eq!(view["rev"], rev.as_str());
        assert!(view["now"].as_u64().unwrap() > 1_700_000_000_000);

        // Sin el foco conectado no se manda nada; un comando que no existe, nunca
        let (code, why) = hue.send(&json!({ "cmd": "toggle" })).unwrap_err();
        assert_eq!(code, 503);
        assert!(why.contains("Píldoras"), "{why}");
        assert_eq!(hue.send(&json!({ "cmd": "rm -rf" })).unwrap_err().0, 400);

        hue.feed(r#"{"type": "status", "status": "connected", "message": ""}"#);
        hue.feed(r#"{"type": "state", "power": true, "brightness": 55, "scene": "sunset"}"#);
        assert_ne!(hue.rev(), rev);
        assert_eq!(hue.phone()["state"], json!({ "power": true, "brightness": 55, "scene": "sunset" }));
        assert_eq!(hue.send(&json!({ "cmd": "toggle" })).unwrap_err(), (503, "El servicio de la luz no responde".into()));

        let written = SharedBuf::default();
        hue.attach(Box::new(written.clone()));
        hue.send(&json!({ "cmd": "brightness", "value": 40.4 })).unwrap();
        assert!(hue.command(&json!({ "cmd": "toggle" })));
        assert_eq!(written.text(), "{\"cmd\":\"brightness\",\"value\":40}\n{\"cmd\":\"toggle\"}\n");

        // Los errores, con su número; uno que no es texto no cuenta
        hue.feed(r#"{"type": "error", "message": "La luz no está conectada"}"#);
        hue.feed(r#"{"type": "error", "message": 3}"#);
        hue.feed(r#"{"type": "error", "message": "No se pudo enviar a la luz"}"#);
        assert_eq!(hue.phone()["error"], json!({ "id": 2, "message": "No se pudo enviar a la luz" }));

        // Al perder el foco, el estado se borra y la revisión cambia
        let rev = hue.rev();
        hue.feed(r#"{"type": "status", "status": "searching", "message": "Se perdió la conexión con el foco"}"#);
        assert_ne!(hue.rev(), rev);
        assert!(hue.phone()["state"].is_null());
        assert_eq!(hue.send(&json!({ "cmd": "toggle" })).unwrap_err().1, "La PC todavía está buscando el foco");
        hue.feed(r#"{"type": "status", "status": "unavailable", "message": "Falta HueBLE en Python"}"#);
        assert_eq!(hue.send(&json!({ "cmd": "toggle" })).unwrap_err().1, "Falta HueBLE en Python");
    }

    #[test]
    fn sanitize_whitelist() {
        assert_eq!(parsed(json!({ "cmd": "toggle", "extra": "x" })), Some(json!({ "cmd": "toggle" })));
        assert_eq!(parsed(json!({ "cmd": "power", "on": 1, "fade": 90 })), Some(json!({ "cmd": "power", "on": true, "fade": 60 })));
        assert_eq!(parsed(json!({ "cmd": "power" })), Some(json!({ "cmd": "power", "on": false })));
        assert_eq!(parsed(json!({ "cmd": "brightness", "value": 40.6 })), Some(json!({ "cmd": "brightness", "value": 41 })));
        assert_eq!(parsed(json!({ "cmd": "brightness", "value": 0 })), Some(json!({ "cmd": "brightness", "value": 1 })));
        assert_eq!(parsed(json!({ "cmd": "brightness", "value": "40" })), None);
        assert_eq!(parsed(json!({ "cmd": "color", "color": "#A0b1C2" })), Some(json!({ "cmd": "color", "color": "#A0b1C2" })));
        assert_eq!(parsed(json!({ "cmd": "color", "color": "red" })), None);
        assert_eq!(parsed(json!({ "cmd": "temperature", "kelvin": 9000 })), Some(json!({ "cmd": "temperature", "kelvin": 6500 })));
        assert_eq!(parsed(json!({ "cmd": "scene", "key": "relax-2" })), Some(json!({ "cmd": "scene", "key": "relax-2" })));
        assert_eq!(parsed(json!({ "cmd": "scene", "key": "Relax" })), None);
        assert_eq!(parsed(json!({ "cmd": "effect", "key": "candle" })), Some(json!({ "cmd": "effect", "key": "candle", "speed": 5 })));
        assert_eq!(parsed(json!({ "cmd": "animation", "key": "aurora", "speed": 2.5 })), Some(json!({ "cmd": "animation", "key": "aurora", "speed": 2.5 })));
        assert_eq!(parsed(json!({ "cmd": "timer", "minutes": 5000 })), Some(json!({ "cmd": "timer", "minutes": 1440 })));
        assert_eq!(parsed(json!({ "cmd": "wake" })), None);
        assert_eq!(parsed(json!({ "cmd": "save_scene", "name": "  Noche  " })), Some(json!({ "cmd": "save_scene", "name": "Noche" })));
        assert_eq!(parsed(json!({ "cmd": "save_scene", "name": "   " })), None);
        assert_eq!(parsed(json!({ "cmd": "rm -rf" })), None);
        assert_eq!(parsed(json!("toggle")), None);
        // "cmd" va primero
        assert!(sanitize(&json!({ "cmd": "brightness", "value": 10 })).unwrap().starts_with(r#"{"cmd":"#));
    }

    #[test]
    fn mac_and_scan_output() {
        assert!(is_mac("C4:82:c1:54:1B:08"));
        assert!(!is_mac("C4:82:C1:54:1B"));
        assert!(!is_mac("C4:82:C1:54:1B:0G"));
        assert!(!is_mac("C4-82-C1-54-1B-08"));
        let out = "basura\n{\"type\": \"scan\", \"devices\": [{\"address\": \"c4:82:c1:54:1b:08\", \"name\": null, \"rssi\": -70}, {\"address\": \"x\"}]}\n";
        assert_eq!(
            parse_scan(out),
            json!({ "ok": true, "devices": [{ "address": "C4:82:C1:54:1B:08", "name": null, "rssi": -70 }] })
        );
        assert_eq!(parse_scan(r#"{"type": "scan", "devices": [], "error": "Bluetooth"}"#)["ok"], false);
        assert_eq!(parse_scan(r#"{"type": "status", "status": "unavailable", "message": "Falta HueBLE"}"#)["error"], "Falta HueBLE");
        assert_eq!(parse_scan("")["ok"], false);
    }

    fn collecting() -> (impl Fn(&str, &Value) + Send + Sync + 'static, mpsc::Receiver<(String, Value)>) {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        (move |event: &str, payload: &Value| drop(tx.lock().unwrap().send((event.into(), payload.clone()))), rx)
    }

    fn next_status(rx: &mpsc::Receiver<(String, Value)>) -> Value {
        loop {
            let (event, payload) = rx.recv_timeout(Duration::from_secs(20)).expect("sin evento");
            if event == "hue:status" {
                return payload;
            }
        }
    }

    #[test]
    fn no_python() {
        let (emit, rx) = collecting();
        let hue = Hue::new(vec![("no-existe-este-python".into(), Vec::new())], Some("x.py".into()), "s.json".into(), emit);
        hue.set_enabled(true);
        assert_eq!(next_status(&rx)["status"], "searching");
        let status = next_status(&rx);
        assert_eq!(status["status"], "unavailable");
        assert!(status["message"].as_str().unwrap().contains("Python"));
        hue.set_enabled(false);
        assert_eq!(next_status(&rx)["status"], "off");
    }

    /// Servicio falso en Python: conecta, repite los comandos como estado y termina al cerrar stdin
    #[test]
    #[ignore = "necesita Python"]
    fn fake_service() {
        let dir = std::env::temp_dir().join(format!("my-dock-hue-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("fake.py");
        std::fs::write(
            &script,
            r#"import json, sys
print(json.dumps({"type": "status", "status": "connected", "message": "Foco"}), flush=True)
print(json.dumps({"type": "catalog", "scenes": []}), flush=True)
for line in sys.stdin:
    c = json.loads(line)
    print(json.dumps({"type": "state", "got": c}), flush=True)
"#,
        )
        .unwrap();

        let (emit, rx) = collecting();
        let hue = Hue::new(python_candidates(), Some(script), dir.join("scenes.json"), emit);
        hue.set_enabled(true);
        assert_eq!(next_status(&rx)["status"], "searching");
        assert_eq!(next_status(&rx), json!({ "status": "connected", "message": "Foco" }));

        assert!(hue.command(&json!({ "cmd": "brightness", "value": 33 })));
        let state = loop {
            let (event, payload) = rx.recv_timeout(Duration::from_secs(10)).unwrap();
            if event == "hue:state" {
                break payload;
            }
        };
        assert_eq!(state, json!({ "got": { "cmd": "brightness", "value": 33 } }));
        assert_eq!(hue.snapshot()["catalog"], json!({ "scenes": [] }));
        assert!(!hue.command(&json!({ "cmd": "nope" })));

        hue.set_enabled(false);
        assert_eq!(next_status(&rx)["status"], "off");
        assert_eq!(hue.snapshot()["state"], Value::Null);
        assert!(!hue.command(&json!({ "cmd": "toggle" })));
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Código 3 (no se pudo importar HueBLE): no se reintenta
    #[test]
    #[ignore = "necesita Python"]
    fn missing_huble() {
        let dir = std::env::temp_dir().join(format!("my-dock-hue-test3-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("exit3.py");
        std::fs::write(&script, "import sys\nsys.exit(3)\n").unwrap();

        let (emit, rx) = collecting();
        let hue = Hue::new(python_candidates(), Some(script), dir.join("scenes.json"), emit);
        hue.set_enabled(true);
        assert_eq!(next_status(&rx)["status"], "searching");
        assert_eq!(next_status(&rx), json!({ "status": "unavailable", "message": "Falta HueBLE en Python" }));
        assert!(rx.recv_timeout(RESTART_DELAY + Duration::from_secs(1)).is_err(), "no debe reintentar");
        let _ = std::fs::remove_dir_all(dir);
    }
}
