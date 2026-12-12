//! Helper .NET (NotificationHelper.exe --all): equivale a helper-hub.cjs + helper-process.cjs.
//!
//! Un solo proceso para todos los módulos nativos. Cada línea de stdout es un JSON con `source`
//! (su módulo) y se entrega a quien se suscribió a ese módulo con `on`. Las órdenes van por stdin
//! con el módulo delante ("media toggle"). Si el dock se cierra, stdin se cierra y el helper
//! termina solo.
//!
//! No se usa `externalBin` de Tauri: el helper es framework-dependent (necesita su .dll,
//! deps.json y runtimeconfig.json al lado) y la identidad de paquete espera
//! NotificationHelper.exe en la carpeta registrada. Se lanza con std::process, como `spawn` en
//! Electron, y se empaqueta como recurso (tauri.bundle.conf.json).

use serde_json::Value;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const MODULES: [&str; 6] = ["notifications", "media", "window", "apps", "clipboard", "taskbar"];
const MAX_RESTARTS: u32 = 5;
const RESTART_DELAY: Duration = Duration::from_secs(3);
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

type Listener = Box<dyn Fn(&Value) + Send + Sync>;

pub struct Helper {
    exe: Option<PathBuf>,
    listeners: Mutex<HashMap<&'static str, Vec<Listener>>>,
    stdin: Mutex<Option<ChildStdin>>,
    child: Mutex<Option<Child>>,
    stopped: AtomicBool,
    /// Hay un hilo supervisor en marcha
    running: AtomicBool,
    /// restart() pide empezar a contar los reintentos de cero
    reset_restarts: AtomicBool,
}

impl Helper {
    /// `exe` es None si el helper no está compilado: el dock funciona igual, sin sus datos
    pub fn new(exe: Option<PathBuf>) -> Arc<Self> {
        Arc::new(Self {
            exe,
            listeners: Mutex::new(HashMap::new()),
            stdin: Mutex::new(None),
            child: Mutex::new(None),
            stopped: AtomicBool::new(false),
            running: AtomicBool::new(false),
            reset_restarts: AtomicBool::new(false),
        })
    }

    /// Suscribe `listener` a los mensajes de `module`. Hay que suscribirse antes de `start`
    /// para no perder los mensajes iniciales.
    pub fn on(&self, module: &'static str, listener: impl Fn(&Value) + Send + Sync + 'static) {
        if MODULES.contains(&module) {
            self.listeners.lock().unwrap().entry(module).or_default().push(Box::new(listener));
        }
    }

    pub fn available(&self) -> bool {
        self.exe.is_some()
    }

    pub fn start(self: &Arc<Self>) {
        let Some(exe) = self.exe.clone() else { return };
        if self.running.swap(true, Ordering::AcqRel) {
            return;
        }
        // El primer arranque es síncrono, como spawn en Node: así stdin ya existe al volver y las
        // órdenes enviadas justo después no se pierden
        let first = self.launch(&exe);
        let helper = Arc::clone(self);
        std::thread::spawn(move || {
            Arc::clone(&helper).supervise(exe, first);
            helper.running.store(false, Ordering::Release);
        });
    }

    /// Vuelve a lanzar el proceso (p. ej. tras registrar su identidad de paquete)
    pub fn restart(self: &Arc<Self>) {
        if self.stopped.load(Ordering::Acquire) {
            return;
        }
        self.reset_restarts.store(true, Ordering::Release);
        if let Some(child) = self.child.lock().unwrap().as_mut() {
            let _ = child.kill(); // el supervisor lo relanza
        } else if !self.running.load(Ordering::Acquire) {
            self.start(); // el supervisor ya se había rendido
        }
    }

    /// Envía `<module> <command>` por stdin. Cada módulo valida antes su lista blanca de órdenes.
    pub fn send(&self, module: &str, command: &str) {
        if !MODULES.contains(&module) || command.contains(['\r', '\n']) {
            return;
        }
        if std::env::var_os("DOCK_TRACE_HELPER").is_some() {
            println!("[helper:trace] -> {module} {command}");
        }
        if let Some(stdin) = self.stdin.lock().unwrap().as_mut() {
            // Si el helper ya cerró, la escritura falla y se ignora (como el EPIPE en Node)
            let _ = writeln!(stdin, "{module} {command}").and_then(|_| stdin.flush());
        }
    }

    pub fn stop(&self) {
        self.stopped.store(true, Ordering::Release);
        self.stdin.lock().unwrap().take(); // cerrar stdin basta para que termine
        if let Some(mut child) = self.child.lock().unwrap().take() {
            let _ = child.kill();
        }
    }

    fn launch(&self, exe: &PathBuf) -> std::io::Result<ChildStdout> {
        let mut child = Command::new(exe)
            .arg("--all")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()?;

        let stdout = child.stdout.take().expect("stdout con pipe");
        if let Some(stderr) = child.stderr.take() {
            std::thread::spawn(move || forward_stderr(stderr));
        }
        *self.stdin.lock().unwrap() = child.stdin.take();
        *self.child.lock().unwrap() = Some(child);
        Ok(stdout)
    }

    /// Lee los mensajes del helper ya lanzado (`first`) y lo relanza si cae (hasta MAX_RESTARTS
    /// seguidos)
    fn supervise(self: Arc<Self>, exe: PathBuf, first: std::io::Result<ChildStdout>) {
        let mut restarts = 0;
        let mut first = Some(first);
        loop {
            match first.take().unwrap_or_else(|| self.launch(&exe)) {
                Ok(stdout) => {
                    // read_until + from_utf8_lossy: una línea mal codificada no corta la lectura
                    let mut reader = BufReader::new(stdout);
                    let mut buf = Vec::new();
                    while matches!(reader.read_until(b'\n', &mut buf), Ok(n) if n > 0) {
                        self.handle_line(&String::from_utf8_lossy(&buf), &mut restarts);
                        buf.clear();
                    }
                }
                Err(err) => eprintln!("[helper] no se pudo iniciar {}: {err}", exe.display()),
            }

            self.stdin.lock().unwrap().take();
            let code = self.child.lock().unwrap().take().and_then(|mut c| c.wait().ok()).and_then(|s| s.code());

            if self.stopped.load(Ordering::Acquire) {
                break;
            }
            if self.reset_restarts.swap(false, Ordering::AcqRel) {
                restarts = 0;
            }
            // En --all un módulo que falla no cierra el proceso; si cae entero, se reintenta
            if restarts >= MAX_RESTARTS {
                eprintln!("[helper] terminó (código {code:?}) y ya se reintentó {MAX_RESTARTS} veces; no se reintenta más");
                break;
            }
            restarts += 1;
            eprintln!("[helper] terminó (código {code:?}); reintento {restarts}/{MAX_RESTARTS} en {RESTART_DELAY:?}");
            std::thread::sleep(RESTART_DELAY);
            if self.stopped.load(Ordering::Acquire) {
                break;
            }
        }
    }

    fn handle_line(&self, line: &str, restarts: &mut u32) {
        let Ok(msg) = serde_json::from_str::<Value>(line.trim()) else { return };

        if msg["type"] == "status" {
            println!(
                "[helper] {} ({}): {}",
                msg["source"].as_str().unwrap_or("?"),
                msg["status"].as_str().unwrap_or("?"),
                msg["message"].as_str().unwrap_or("")
            );
            if msg["status"] == "ready" {
                *restarts = 0;
            }
        }

        let Some(source) = msg["source"].as_str() else { return };

        // DOCK_TRACE_HELPER=1: módulo y tipo de cada mensaje (nunca su contenido)
        if std::env::var_os("DOCK_TRACE_HELPER").is_some() {
            println!("[helper:trace] {source}/{}", msg["type"].as_str().unwrap_or("?"));
        }

        if let Some(listeners) = self.listeners.lock().unwrap().get(source) {
            for listener in listeners {
                listener(&msg);
            }
        }
    }
}

fn forward_stderr(stderr: impl Read) {
    for line in BufReader::new(stderr).lines().map_while(Result::ok) {
        if !line.trim().is_empty() {
            eprintln!("[helper] {}", line.trim());
        }
    }
}
