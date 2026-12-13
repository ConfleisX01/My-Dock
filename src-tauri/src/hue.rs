//! Luz Philips Hue por Bluetooth: equivale a electron/hue.cjs.
//!
//! El servicio en Python (hue/hue_service.py, que usa hue/hue_controller.py) habla por líneas
//! JSON: stdout trae el estado ("status", "state", "catalog", "error") y stdin recibe los
//! comandos ya validados aquí (la UI nunca manda texto libre al proceso). Solo corre mientras
//! la píldora está activada en Configuración › Widgets; la UI la muestra cuando el foco conecta.
//!
//! Al desactivarla (o cerrar el dock) se cierra stdin: el servicio se desconecta del foco y
//! termina solo. Si no lo hace en STOP_KILL, se mata.
//!
//! El foco lo elige la UI (set_address, guardado en los ajustes); sin él, el servicio usa la
//! variable de entorno MY_DOCK_HUE_ADDRESS. scan() lanza el servicio con --scan para buscar los
//! focos cercanos.

use serde_json::{Map, Value, json};
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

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

type Emit = Box<dyn Fn(&str, &Value) + Send + Sync>;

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
    stdin: Option<ChildStdin>,
    quick_crashes: u32,
    status: String,
    message: String,
    state: Value,
    catalog: Value,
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
        let mut inner = self.inner.lock().unwrap();
        let Some(stdin) = inner.stdin.as_mut() else { return false };
        // Si el proceso ya terminó, la escritura falla (como el EPIPE en Node)
        writeln!(stdin, "{command}").and_then(|_| stdin.flush()).is_ok()
    }

    pub fn snapshot(&self) -> Value {
        let inner = self.inner.lock().unwrap();
        json!({ "status": inner.status, "message": inner.message, "state": inner.state, "catalog": inner.catalog })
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
            inner.stdin = stdin;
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
                (self.emit)("hue:state", &inner.state);
            }
            Some("catalog") => {
                inner.catalog = Value::Object(msg);
                (self.emit)("hue:catalog", &inner.catalog);
            }
            Some("error") => {
                if let Some(message) = msg.get("message").filter(|m| m.is_string()) {
                    (self.emit)("hue:error", message);
                }
            }
            _ => {}
        }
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

// --- Validación de comandos (la lista blanca de hue.cjs) ------------------------------------------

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
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn parsed(c: Value) -> Option<Value> {
        sanitize(&c).map(|s| serde_json::from_str(&s).unwrap())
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
        // "cmd" va primero, como en hue.cjs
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
