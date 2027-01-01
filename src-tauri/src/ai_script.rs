//! El script de la IA local: lo ejecuta el botón de la IA de la barra superior
//! (src/topbar/AiPanel.tsx) o Configuración › IA local, con Python y sin ventana, y enseña lo
//! que pasa mientras tanto.
//!
//! Qué script y qué Python se usan solo se elige con el diálogo de archivos de Windows o con
//! «Crear el de ejemplo» (ai-script.py, que queda en %APPDATA%\My Dock\ia\sugerencia.py): la UI
//! nunca manda una ruta, y el script tiene que ser un .py. Python se busca solo (el lanzador
//! py.exe o un python.exe del PATH; nunca el alias de la Tienda, que abre la Microsoft Store) y
//! se ejecuta el de verdad (`sys.executable`). Uno a la vez, en la carpeta del script, con
//! MYDOCK_MANUAL=1 y MYDOCK_MODO (el modo del botón) y hasta un tiempo máximo. Detener (o el
//! tiempo) cierra también lo que haya abierto (taskkill /T). Lo que escribe se queda en memoria
//! (las últimas líneas) para enseñarlo: nada va a disco.
//!
//! Los avisos que llegan mientras corre (POST /api/notify) los pidió el usuario: ai_api.rs los
//! marca `requested` (salen aunque los filtros de Avisos de IA no los dejarían) y aquí se guardan
//! con la respuesta del dock, para que la barra enseñe lo que contestó la IA.

use crate::paths;
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const FILE: &str = "ai-script.json";
/// El de ejemplo (con las instrucciones de la IA): «Crear el de ejemplo» lo copia a la carpeta
/// de datos, donde se puede cambiar
pub const EXAMPLE: &str = include_str!("ai-script.py");
const EXAMPLE_DIR: &str = "ia";
const EXAMPLE_NAME: &str = "sugerencia.py";
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// Lo que se guarda de lo que escribe: las últimas líneas, y cada una hasta tantas letras
const MAX_LINES: usize = 80;
const MAX_LINE: usize = 400;
/// Una línea sin salto no crece más que esto (se parte)
const MAX_CHUNK: u64 = 16 * 1024;
const MAX_NOTICES: usize = 5;
/// Lo que pide el botón (MYDOCK_MODO): los mismos que entiende el de ejemplo
pub const MODES: [&str; 7] = ["sugerencia", "resumen", "finanzas", "agenda", "paquetes", "equipo", "descanso"];
const DEFAULT_TIMEOUT: u64 = 5;
const MAX_TIMEOUT: u64 = 30;
/// Como mucho, un aviso a las ventanas cada tanto mientras escribe
const EMIT_EVERY: Duration = Duration::from_millis(200);
const PROBE: &str = "import sys;print(sys.executable);print(sys.version.split()[0])";

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

/// Un programa de Windows por su ruta completa (que no lo tome de otra carpeta del PATH)
fn system32(exe: &str) -> PathBuf {
    std::env::var_os("SystemRoot").map_or_else(|| PathBuf::from(r"C:\Windows"), PathBuf::from).join("System32").join(exe)
}

fn is_python_script(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("py") || e.eq_ignore_ascii_case("pyw"))
}

fn name_of(path: &Path) -> String {
    path.file_name().map_or_else(|| path.to_string_lossy().into_owned(), |n| n.to_string_lossy().into_owned())
}

/// Existe (también un alias de ejecución de Windows, que no se deja abrir como archivo)
fn exists(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok()
}

/// Una línea de lo que escribió: sin el salto, sin caracteres de control y no muy larga
fn clean_line(raw: &[u8]) -> String {
    let text = String::from_utf8_lossy(raw);
    let text: String = text.trim_end_matches(['\r', '\n']).chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let text = text.trim_end();
    if text.chars().count() <= MAX_LINE {
        return text.to_owned();
    }
    let mut out: String = text.chars().take(MAX_LINE - 1).collect();
    out.push('…');
    out
}

// --- Configuración -------------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq)]
struct Config {
    script: Option<PathBuf>,
    /// Elegido a mano (None: se busca solo)
    python: Option<PathBuf>,
    timeout_minutes: u64,
    mode: String,
}

impl Default for Config {
    fn default() -> Self {
        Config { script: None, python: None, timeout_minutes: DEFAULT_TIMEOUT, mode: MODES[0].to_owned() }
    }
}

fn parse_config(saved: &Value) -> Config {
    let path = |key: &str| saved[key].as_str().map(str::trim).filter(|s| !s.is_empty()).map(PathBuf::from);
    Config {
        script: path("script").filter(|p| is_python_script(p)),
        python: path("python"),
        timeout_minutes: saved["timeoutMinutes"].as_u64().map_or(DEFAULT_TIMEOUT, |m| m.clamp(1, MAX_TIMEOUT)),
        mode: saved["mode"].as_str().filter(|m| MODES.contains(m)).unwrap_or(MODES[0]).to_owned(),
    }
}

fn load_config(file: &Path) -> Config {
    let saved = std::fs::read_to_string(file).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).unwrap_or(Value::Null);
    parse_config(&saved)
}

fn save_config(file: &Path, config: &Config) {
    let text = serde_json::to_string_pretty(&json!({
        "script": config.script.as_ref().map(|p| p.to_string_lossy()),
        "python": config.python.as_ref().map(|p| p.to_string_lossy()),
        "timeoutMinutes": config.timeout_minutes,
        "mode": config.mode,
    }))
    .unwrap();
    if let Err(err) = paths::write_atomic(file, &text) {
        eprintln!("[script de la IA] no se pudo guardar la configuración: {err}");
    }
}

// --- Python ----------------------------------------------------------------------------------------

#[derive(Clone, Debug)]
struct Python {
    exe: PathBuf,
    version: String,
}

/// Ejecuta `exe args` sin ventana y devuelve lo que escribe; None si falla o tarda más de `limit`
fn capture(exe: &Path, args: &[&str], limit: Duration) -> Option<String> {
    let mut child = Command::new(exe)
        .args(args)
        .env("PYTHONIOENCODING", "utf-8")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .ok()?;
    let deadline = Instant::now() + limit;
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => {
                let mut out = Vec::new();
                child.stdout.take()?.read_to_end(&mut out).ok()?;
                return Some(String::from_utf8_lossy(&out).into_owned());
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(40)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            _ => return None,
        }
    }
}

/// Lo que dice un Python de sí mismo: el ejecutable de verdad (no el lanzador) y su versión
fn parse_probe(out: &str, asked: &Path) -> Option<Python> {
    let mut lines = out.lines().map(str::trim).filter(|l| !l.is_empty());
    let real = PathBuf::from(lines.next()?);
    let version = lines.next()?.to_owned();
    if !version.starts_with("3.") {
        return None;
    }
    Some(Python { exe: if real.is_absolute() && real.is_file() { real } else { asked.to_path_buf() }, version })
}

fn probe(exe: &Path) -> Option<Python> {
    parse_probe(&capture(exe, &["-c", PROBE], Duration::from_secs(20))?, exe)
}

/// «Python313» → 313: para poner la versión más nueva primero (Python39 va antes que Python310)
fn version_key(dir: &Path) -> u32 {
    name_of(dir).chars().filter(char::is_ascii_digit).collect::<String>().parse().unwrap_or(0)
}

/// Dónde buscar Python, en orden: el lanzador (py.exe), los python.exe del PATH (sin el alias de
/// la Tienda, que abre la Microsoft Store si no hay Python) y las carpetas de los instaladores
fn candidates(path_var: Option<&std::ffi::OsStr>, local: Option<&Path>, program_files: Option<&Path>) -> Vec<PathBuf> {
    let dirs: Vec<PathBuf> = path_var.map(|p| std::env::split_paths(p).collect()).unwrap_or_default();
    let store = |p: &Path| p.to_string_lossy().to_ascii_lowercase().contains(r"\microsoft\windowsapps\");
    let mut list: Vec<PathBuf> = dirs.iter().map(|d| d.join("py.exe")).collect();
    list.extend(dirs.iter().map(|d| d.join("python.exe")).filter(|p| !store(p)));
    let installed = |root: PathBuf| {
        let mut found: Vec<PathBuf> = std::fs::read_dir(root)
            .map(|entries| entries.filter_map(Result::ok).map(|e| e.path()).filter(|p| name_of(p).to_ascii_lowercase().starts_with("python3")).collect())
            .unwrap_or_default();
        found.sort_by_key(|dir| std::cmp::Reverse(version_key(dir)));
        found.into_iter().map(|dir| dir.join("python.exe")).collect::<Vec<_>>()
    };
    if let Some(local) = local {
        list.push(local.join("Python").join("bin").join("python.exe"));
        list.extend(installed(local.join("Programs").join("Python")));
    }
    if let Some(program_files) = program_files {
        list.extend(installed(program_files.to_path_buf()));
    }
    let mut seen = std::collections::HashSet::new();
    list.retain(|p| exists(p) && seen.insert(p.to_string_lossy().to_ascii_lowercase()));
    list
}

fn find_python() -> Result<Python, String> {
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let program_files = std::env::var_os("ProgramFiles").map(PathBuf::from);
    let path_var = std::env::var_os("PATH");
    candidates(path_var.as_deref(), local.as_deref(), program_files.as_deref())
        .iter()
        .find_map(|exe| probe(exe))
        .ok_or_else(|| "No encontré Python 3: instálalo desde python.org (o elige su python.exe en Configuración › IA local)".to_owned())
}

// --- El script corriendo ---------------------------------------------------------------------------

#[derive(Default)]
struct Run {
    id: u64,
    running: bool,
    mode: String,
    started_at: i64,
    finished_at: Option<i64>,
    /// "ok", "error", "timeout" o "stopped"
    outcome: Option<&'static str>,
    exit_code: Option<i32>,
    error: Option<String>,
    /// (de stderr, la línea)
    output: VecDeque<(bool, String)>,
    /// Los avisos que mandó, con lo que hizo el dock con ellos
    notices: Vec<Value>,
}

impl Run {
    fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "running": self.running,
            "mode": self.mode,
            "startedAt": self.started_at,
            "finishedAt": self.finished_at,
            "outcome": self.outcome,
            "exitCode": self.exit_code,
            "error": self.error,
            "output": self.output.iter().map(|(error, text)| json!({ "text": text, "error": error })).collect::<Vec<_>>(),
            "notices": self.notices,
        })
    }

    /// Por qué falló, con sus palabras: lo último que escribió en stderr (en Python, la última
    /// línea del error) o, si no, lo último que escribió
    fn last_words(&self) -> Option<String> {
        self.output.iter().rev().find(|(error, _)| *error).or_else(|| self.output.back()).map(|(_, text)| text.clone())
    }
}

enum Ending {
    Exited(Option<i32>),
    Stopped,
    Timeout,
    Failed(String),
}

type OnChange = Box<dyn Fn(Value) + Send + Sync>;

pub struct AiScript {
    file: PathBuf,
    example: PathBuf,
    config: Mutex<Config>,
    /// None: aún no se buscó
    python: Mutex<Option<Result<Python, String>>>,
    /// Que dos ventanas no lo busquen a la vez
    detecting: Mutex<()>,
    run: Mutex<Option<Run>>,
    next_id: AtomicU64,
    stop: AtomicBool,
    /// Compartido con ai_api.rs: mientras corre, los avisos que llegan los pidió el usuario
    requested: Arc<AtomicBool>,
    dirty: AtomicBool,
    last_emit: Mutex<Option<Instant>>,
    on_change: OnChange,
}

impl AiScript {
    pub fn new(app_data: &Path, requested: Arc<AtomicBool>, on_change: impl Fn(Value) + Send + Sync + 'static) -> Arc<Self> {
        let file = paths::data_file(app_data, FILE);
        let example = paths::data_file(app_data, EXAMPLE_DIR).join(EXAMPLE_NAME);
        Arc::new(AiScript {
            config: Mutex::new(load_config(&file)),
            file,
            example,
            python: Mutex::new(None),
            detecting: Mutex::new(()),
            run: Mutex::new(None),
            next_id: AtomicU64::new(1),
            stop: AtomicBool::new(false),
            requested,
            dirty: AtomicBool::new(false),
            last_emit: Mutex::new(None),
            on_change: Box::new(on_change),
        })
    }

    /// { script, python, pythonError, timeoutMinutes, mode, modes, example, run }
    pub fn state(&self) -> Value {
        let config = self.config.lock().unwrap().clone();
        let python = self.python.lock().unwrap().clone();
        let run = self.run.lock().unwrap().as_ref().map(Run::to_json);
        let (python, python_error) = match python {
            Some(Ok(py)) => (json!({ "path": py.exe.to_string_lossy(), "version": py.version, "chosen": config.python.is_some() }), Value::Null),
            Some(Err(err)) => (Value::Null, json!(err)),
            None => (Value::Null, Value::Null),
        };
        json!({
            "script": config.script.as_ref().map(|p| json!({
                "path": p.to_string_lossy(),
                "name": name_of(p),
                "exists": p.is_file(),
                "example": *p == self.example,
            })),
            "python": python,
            "pythonError": python_error,
            "timeoutMinutes": config.timeout_minutes,
            "mode": config.mode,
            "modes": MODES,
            "example": { "path": self.example.to_string_lossy(), "exists": self.example.is_file() },
            "run": run,
        })
    }

    /// El estado, habiendo buscado Python si aún no se sabe (tarda: lo ejecuta)
    pub fn state_detected(&self) -> Value {
        let _ = self.python_ready();
        self.state()
    }

    fn with_error(&self, error: impl Into<String>) -> Value {
        let mut state = self.state();
        state["error"] = json!(error.into());
        state
    }

    /// Un cambio de la configuración: también a las otras ventanas (la barra, Configuración)
    fn publish(&self, state: Value) -> Value {
        (self.on_change)(state.clone());
        state
    }

    fn emit(&self) {
        self.dirty.store(false, Ordering::SeqCst);
        *self.last_emit.lock().unwrap() = Some(Instant::now());
        (self.on_change)(self.state());
    }

    /// Algo cambió: se avisa ya o, si se acaba de avisar, en la próxima vuelta del vigilante
    fn changed(&self) {
        let recent = self.last_emit.lock().unwrap().is_some_and(|at| at.elapsed() < EMIT_EVERY);
        if recent {
            self.dirty.store(true, Ordering::SeqCst);
        } else {
            self.emit();
        }
    }

    fn flush(&self) {
        if self.dirty.load(Ordering::SeqCst) && self.last_emit.lock().unwrap().is_none_or(|at| at.elapsed() >= EMIT_EVERY) {
            self.emit();
        }
    }

    /// El Python con el que correr: el elegido a mano o el que se encontró (una vez)
    fn python_ready(&self) -> Result<Python, String> {
        let _turn = self.detecting.lock().unwrap();
        if let Some(Ok(py)) = &*self.python.lock().unwrap()
            && py.exe.is_file()
        {
            return Ok(py.clone());
        }
        let chosen = self.config.lock().unwrap().python.clone();
        let found = match chosen {
            Some(exe) => probe(&exe).ok_or_else(|| format!("{} no responde como Python 3: elige otro en Configuración › IA local", name_of(&exe))),
            None => find_python(),
        };
        *self.python.lock().unwrap() = Some(found.clone());
        found
    }

    // --- Lo que se cambia desde Configuración --------------------------------------------------

    /// El script elegido en el diálogo (o el de ejemplo recién creado)
    pub fn set_script(&self, path: PathBuf) -> Value {
        if !is_python_script(&path) {
            return self.with_error("Tiene que ser un script de Python (.py o .pyw)");
        }
        {
            let mut config = self.config.lock().unwrap();
            config.script = Some(path);
            save_config(&self.file, &config);
        }
        self.publish(self.state_detected())
    }

    /// El python.exe elegido en el diálogo, o None para buscarlo solo
    pub fn set_python(&self, path: Option<PathBuf>) -> Value {
        if let Some(exe) = &path
            && probe(exe).is_none()
        {
            return self.with_error(format!("{} no responde como Python 3", name_of(exe)));
        }
        {
            let mut config = self.config.lock().unwrap();
            config.python = path;
            save_config(&self.file, &config);
        }
        *self.python.lock().unwrap() = None;
        self.publish(self.state_detected())
    }

    /// { timeoutMinutes?, mode?, python: null (buscarlo solo)?, redetect? }
    pub fn update(&self, patch: &Value) -> Value {
        if patch.get("python").is_some_and(Value::is_null) {
            return self.set_python(None);
        }
        {
            let mut config = self.config.lock().unwrap();
            if let Some(minutes) = patch["timeoutMinutes"].as_u64() {
                config.timeout_minutes = minutes.clamp(1, MAX_TIMEOUT);
            }
            if let Some(mode) = patch["mode"].as_str().filter(|m| MODES.contains(m)) {
                config.mode = mode.to_owned();
            }
            save_config(&self.file, &config);
        }
        if patch["redetect"].as_bool() == Some(true) {
            *self.python.lock().unwrap() = None;
            return self.publish(self.state_detected());
        }
        self.publish(self.state())
    }

    /// Deja el de ejemplo en la carpeta de datos y lo elige. Si ya estaba y lo habías cambiado,
    /// el tuyo queda al lado como sugerencia.py.bak
    pub fn create_example(&self) -> Value {
        let path = self.example.clone();
        if let Ok(existing) = std::fs::read_to_string(&path)
            && existing != EXAMPLE
            && let Err(err) = std::fs::write(path.with_extension("py.bak"), existing)
        {
            return self.with_error(format!("No se pudo guardar una copia del que tenías: {err}"));
        }
        if let Err(err) = paths::write_atomic(&path, EXAMPLE) {
            return self.with_error(format!("No se pudo crear el script: {err}"));
        }
        self.set_script(path)
    }

    /// Para «Mostrar en la carpeta» y «Editar»
    pub fn script_path(&self) -> Option<PathBuf> {
        self.config.lock().unwrap().script.clone().filter(|p| p.is_file())
    }

    // --- Correr y detener -------------------------------------------------------------------------

    /// Lo ejecuta con ese modo (si ya corre, nada). Tarda lo que tarde buscar Python la primera vez
    pub fn run(self: &Arc<Self>, mode: &str) -> Value {
        let mode = MODES.iter().find(|m| **m == mode).copied().unwrap_or(MODES[0]);
        let config = {
            let mut config = self.config.lock().unwrap();
            if config.mode != mode {
                config.mode = mode.to_owned();
                save_config(&self.file, &config);
            }
            config.clone()
        };
        let id = {
            let mut run = self.run.lock().unwrap();
            if run.as_ref().is_some_and(|r| r.running) {
                None
            } else {
                let id = self.next_id.fetch_add(1, Ordering::Relaxed);
                *run = Some(Run { id, running: true, mode: mode.to_owned(), started_at: now_ms(), ..Default::default() });
                Some(id)
            }
        };
        let Some(id) = id else { return self.state() };
        self.stop.store(false, Ordering::SeqCst);
        self.emit();
        if let Err(err) = self.launch(&config, mode, id) {
            self.finish(id, "error", None, Some(err));
        }
        self.state()
    }

    fn launch(self: &Arc<Self>, config: &Config, mode: &str, id: u64) -> Result<(), String> {
        let script = config.script.clone().ok_or("Elige primero tu script en Configuración › IA local")?;
        if !is_python_script(&script) {
            return Err("El script tiene que ser de Python (.py o .pyw)".into());
        }
        if !script.is_file() {
            return Err(format!("No encuentro {}: ¿lo moviste o lo borraste?", name_of(&script)));
        }
        let python = self.python_ready()?;
        let dir = script.parent().map(Path::to_path_buf).unwrap_or_default();
        let mut child = Command::new(&python.exe)
            .arg(&script)
            .current_dir(&dir)
            .env("PYTHONIOENCODING", "utf-8")
            .env("PYTHONUNBUFFERED", "1")
            .env("MYDOCK_MANUAL", "1")
            .env("MYDOCK_MODO", mode)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|err| format!("No se pudo ejecutar Python: {err}"))?;
        self.requested.store(true, Ordering::SeqCst);
        let readers = [child.stdout.take().map(|s| self.reader(id, false, s)), child.stderr.take().map(|s| self.reader(id, true, s))];
        let deadline = Instant::now() + Duration::from_secs(config.timeout_minutes * 60);
        let minutes = config.timeout_minutes;
        let me = Arc::clone(self);
        std::thread::Builder::new()
            .name("ai-script".into())
            .spawn(move || me.watch(id, child, readers, deadline, minutes))
            .map(|_| ())
            .map_err(|err| format!("No se pudo vigilar el script: {err}"))
    }

    fn reader(self: &Arc<Self>, id: u64, error: bool, stream: impl Read + Send + 'static) -> JoinHandle<()> {
        let me = Arc::clone(self);
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stream);
            let mut line = Vec::new();
            loop {
                line.clear();
                match reader.by_ref().take(MAX_CHUNK).read_until(b'\n', &mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => me.push_line(id, error, &line),
                }
            }
        })
    }

    fn push_line(&self, id: u64, error: bool, raw: &[u8]) {
        let text = clean_line(raw);
        if text.trim().is_empty() {
            return;
        }
        {
            let mut run = self.run.lock().unwrap();
            let Some(run) = run.as_mut().filter(|r| r.id == id) else { return };
            run.output.push_back((error, text));
            while run.output.len() > MAX_LINES {
                run.output.pop_front();
            }
        }
        self.changed();
    }

    fn watch(self: Arc<Self>, id: u64, mut child: Child, readers: [Option<JoinHandle<()>>; 2], deadline: Instant, minutes: u64) {
        let ending = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Ending::Exited(status.code()),
                Ok(None) => {}
                Err(err) => break Ending::Failed(err.to_string()),
            }
            if self.stop.load(Ordering::SeqCst) {
                kill_tree(&mut child);
                break Ending::Stopped;
            }
            if Instant::now() >= deadline {
                kill_tree(&mut child);
                break Ending::Timeout;
            }
            self.flush();
            std::thread::sleep(Duration::from_millis(100));
        };
        let _ = child.wait();
        // Lo último que escribió, sin esperar para siempre a algo que haya abierto con su salida
        let until = Instant::now() + Duration::from_millis(1500);
        for reader in readers.into_iter().flatten() {
            while !reader.is_finished() && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(20));
            }
        }
        let last_words = self.run.lock().unwrap().as_ref().filter(|r| r.id == id).and_then(Run::last_words);
        let (outcome, code, error) = match ending {
            Ending::Exited(Some(0)) => ("ok", Some(0), None),
            Ending::Exited(code) => {
                let fallback = code.map_or_else(|| "Se cerró de golpe".to_owned(), |c| format!("Terminó con el código {c}"));
                ("error", code, Some(last_words.unwrap_or(fallback)))
            }
            Ending::Stopped => ("stopped", None, Some("Lo detuviste".to_owned())),
            Ending::Timeout => ("timeout", None, Some(format!("Tardó más de {minutes} min: lo detuve"))),
            Ending::Failed(err) => ("error", None, Some(err)),
        };
        self.finish(id, outcome, code, error);
    }

    fn finish(&self, id: u64, outcome: &'static str, code: Option<i32>, error: Option<String>) {
        {
            let mut run = self.run.lock().unwrap();
            if let Some(run) = run.as_mut().filter(|r| r.id == id) {
                run.running = false;
                run.finished_at = Some(now_ms());
                run.outcome = Some(outcome);
                run.exit_code = code;
                run.error = error;
            }
        }
        self.requested.store(false, Ordering::SeqCst);
        self.emit();
    }

    pub fn stop(&self) -> Value {
        if self.run.lock().unwrap().as_ref().is_some_and(|r| r.running) {
            self.stop.store(true, Ordering::SeqCst);
        }
        self.state()
    }

    /// Al cerrar el dock: que no se quede corriendo solo
    pub fn shutdown(&self) {
        if !self.run.lock().unwrap().as_ref().is_some_and(|r| r.running) {
            return;
        }
        self.stop.store(true, Ordering::SeqCst);
        let until = Instant::now() + Duration::from_millis(800);
        while self.run.lock().unwrap().as_ref().is_some_and(|r| r.running) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(25));
        }
    }

    /// Un aviso que mandó mientras corría, con lo que hizo el dock (ai_api.rs)
    pub fn record(&self, notice: Value) {
        {
            let mut run = self.run.lock().unwrap();
            let Some(run) = run.as_mut().filter(|r| r.running) else { return };
            run.notices.push(notice);
            if run.notices.len() > MAX_NOTICES {
                run.notices.remove(0);
            }
        }
        self.emit();
    }
}

/// El script y lo que haya abierto (con la salida del script, un programa suyo seguiría)
fn kill_tree(child: &mut Child) {
    let _ = Command::new(system32("taskkill.exe"))
        .args(["/PID", &child.id().to_string(), "/T", "/F"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .status();
    let _ = child.kill();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("my-dock-ai-script-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn config_is_checked() {
        let c = parse_config(&json!({ "script": "C:\\ia\\mio.py", "python": " ", "timeoutMinutes": 90, "mode": "resumen" }));
        assert_eq!(c.script, Some(PathBuf::from("C:\\ia\\mio.py")));
        assert_eq!(c.python, None);
        assert_eq!(c.timeout_minutes, MAX_TIMEOUT);
        assert_eq!(c.mode, "resumen");
        // Lo que no es un .py no se ejecuta; un modo desconocido, el de siempre
        let c = parse_config(&json!({ "script": "C:\\ia\\borrar.bat", "timeoutMinutes": 0, "mode": "rm -rf" }));
        assert_eq!(c.script, None);
        assert_eq!(c.timeout_minutes, 1);
        assert_eq!(c.mode, "sugerencia");
        assert_eq!(parse_config(&Value::Null), Config::default());
        assert!(is_python_script(Path::new("a.PYW")) && !is_python_script(Path::new("a.py.exe")));
    }

    #[test]
    fn lines_are_clean_and_short() {
        assert_eq!(clean_line(b"Leyendo el dock\xe2\x80\xa6\r\n"), "Leyendo el dock…");
        assert_eq!(clean_line(b"a\tb\x1b[31m"), "a b [31m");
        // UTF-8 roto: no tira nada
        assert_eq!(clean_line(b"caf\xe9\n"), "caf\u{fffd}");
        let long = clean_line("x".repeat(1000).as_bytes());
        assert_eq!(long.chars().count(), MAX_LINE);
        assert!(long.ends_with('…'));
    }

    #[test]
    fn probe_output() {
        let asked = Path::new(r"C:\no-existe\py.exe");
        // El de verdad no existe aquí: se queda el que se preguntó
        let py = parse_probe("C:\\Python314\\python.exe\r\n3.14.2\r\n", asked).unwrap();
        assert_eq!(py.version, "3.14.2");
        assert_eq!(py.exe, asked);
        assert!(parse_probe("C:\\Python27\\python.exe\n2.7.18\n", asked).is_none());
        assert!(parse_probe("", asked).is_none());
    }

    #[test]
    fn where_python_is_searched() {
        let root = temp_dir("candidates");
        let (path_dir, store, local, program_files) = (root.join("bin"), root.join("Microsoft").join("WindowsApps"), root.join("local"), root.join("pf"));
        for dir in [&path_dir, &store] {
            std::fs::create_dir_all(dir).unwrap();
        }
        std::fs::write(path_dir.join("python.exe"), "").unwrap();
        std::fs::write(store.join("python.exe"), "").unwrap();
        std::fs::write(store.join("py.exe"), "").unwrap();
        for dir in [local.join("Programs").join("Python").join("Python39"), local.join("Programs").join("Python").join("Python313"), program_files.join("Python312")] {
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("python.exe"), "").unwrap();
        }
        let path_var = std::env::join_paths([&store, &path_dir]).unwrap();
        let found = candidates(Some(&path_var), Some(&local), Some(&program_files));
        let expected = [
            store.join("py.exe"),
            path_dir.join("python.exe"),
            local.join("Programs").join("Python").join("Python313").join("python.exe"),
            local.join("Programs").join("Python").join("Python39").join("python.exe"),
            program_files.join("Python312").join("python.exe"),
        ];
        // El python.exe de la Tienda no (puede abrir la Microsoft Store); su py.exe sí
        assert_eq!(found, expected);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn example_is_created_and_chosen() {
        let root = temp_dir("example");
        let script = AiScript::new(&root, Arc::new(AtomicBool::new(false)), |_| {});
        let example = root.join("My Dock").join("ia").join("sugerencia.py");
        // Elegir un .bat no vale
        assert!(script.set_script(root.join("x.bat"))["error"].is_string());
        // La primera vez: se crea (sin copia)
        let first = script.create_example();
        assert_eq!(first["script"]["path"], json!(example.to_string_lossy()));
        assert_eq!(first["script"]["example"], json!(true));
        assert_eq!(std::fs::read_to_string(&example).unwrap(), EXAMPLE);
        assert!(!example.with_extension("py.bak").exists());
        // Con el tuyo cambiado: vuelve el de ejemplo y el tuyo queda al lado
        std::fs::write(&example, "# el mío").unwrap();
        script.create_example();
        assert_eq!(std::fs::read_to_string(example.with_extension("py.bak")).unwrap(), "# el mío");
        assert_eq!(std::fs::read_to_string(&example).unwrap(), EXAMPLE);
        // Y se guardó
        assert_eq!(load_config(&root.join("My Dock").join(FILE)).script, Some(example));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn notices_only_while_running() {
        let root = temp_dir("notices");
        let script = AiScript::new(&root, Arc::new(AtomicBool::new(false)), |_| {});
        script.record(json!({ "title": "Nadie lo pidió" }));
        assert!(script.state()["run"].is_null());
        *script.run.lock().unwrap() = Some(Run { id: 7, running: true, ..Default::default() });
        for n in 0..7 {
            script.record(json!({ "title": format!("Aviso {n}") }));
        }
        let run = &script.state()["run"];
        assert_eq!(run["notices"].as_array().unwrap().len(), MAX_NOTICES);
        assert_eq!(run["notices"][MAX_NOTICES - 1]["title"], "Aviso 6");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    #[ignore = "necesita Python"]
    fn runs_a_script_and_stops_it() {
        let root = temp_dir("run");
        let requested = Arc::new(AtomicBool::new(false));
        let script = AiScript::new(&root, Arc::clone(&requested), |_| {});
        let dir = root.join("scripts");
        std::fs::create_dir_all(&dir).unwrap();
        let wait = |script: &Arc<AiScript>| {
            let until = Instant::now() + Duration::from_secs(30);
            while script.state()["run"]["running"] == json!(true) && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(50));
            }
            script.state()["run"].clone()
        };

        // Escribe, ve el modo y termina bien (en su carpeta, con acentos)
        let ok = dir.join("ok.py");
        std::fs::write(&ok, "import os\nprint('Leyendo el dock…')\nprint(os.environ['MYDOCK_MODO'], os.environ['MYDOCK_MANUAL'], os.path.basename(os.getcwd()))\n").unwrap();
        script.set_script(ok);
        assert!(script.state()["python"]["version"].as_str().is_some_and(|v| v.starts_with("3.")), "{}", script.state());
        script.run("resumen");
        let run = wait(&script);
        assert_eq!(run["outcome"], "ok", "{run}");
        assert_eq!(run["output"][0]["text"], "Leyendo el dock…");
        assert_eq!(run["output"][1]["text"], "resumen 1 scripts");
        assert!(!requested.load(Ordering::SeqCst));

        // Un error: lo último que dijo en stderr
        let bad = dir.join("mal.py");
        std::fs::write(&bad, "raise SystemExit('El dock no responde')\n").unwrap();
        script.set_script(bad);
        script.run("sugerencia");
        let run = wait(&script);
        assert_eq!(run["outcome"], "error");
        assert_eq!(run["exitCode"], 1);
        assert_eq!(run["error"], "El dock no responde");

        // Detenerlo (y a lo que abrió)
        let slow = dir.join("lento.py");
        std::fs::write(&slow, "import subprocess, sys, time\nsubprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])\nprint('esperando', flush=True)\ntime.sleep(60)\n").unwrap();
        script.set_script(slow);
        script.run("sugerencia");
        std::thread::sleep(Duration::from_millis(800));
        assert!(requested.load(Ordering::SeqCst));
        // Mientras corre, otro clic no lo ejecuta otra vez
        let id = script.state()["run"]["id"].clone();
        script.run("sugerencia");
        assert_eq!(script.state()["run"]["id"], id);
        script.stop();
        let run = wait(&script);
        assert_eq!(run["outcome"], "stopped");
        assert!(!requested.load(Ordering::SeqCst));
        let _ = std::fs::remove_dir_all(&root);
    }
}
