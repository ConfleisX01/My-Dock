//! Barra de apps: apps instaladas, iconos, lanzamiento y apps fijadas abiertas.
//! Port de electron/apps.cjs sobre el módulo "apps" del helper (ver helper/AppsMode.cs).
//!
//! Las peticiones al helper llevan un id (`req`) y la respuesta vuelve con el mismo id; cada una
//! espera en un oneshot con un tiempo límite. Las apps abiertas llegan solas como "running".

use crate::helper::Helper;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

const DOCK: &str = "dock";
const LIST_TTL: Duration = Duration::from_secs(10 * 60); // la lista de apps instaladas cambia poco
const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
const PINNED_ICON_SIZE: u32 = 96;
pub const FILE_EXTENSIONS: [&str; 6] = ["exe", "lnk", "url", "appref-ms", "bat", "cmd"];
const MAX_WATCHED: usize = 64;

// --- Validación -----------------------------------------------------------------------------------

fn has_forbidden(s: &str, extra: bool) -> bool {
    s.chars().any(|c| (c as u32) < 0x20 || (extra && matches!(c, '"' | '<' | '>' | '|')))
}

/// Un id de AppsFolder es un AppUserModelId o una ruta de la app; nunca lleva saltos ni comillas
fn is_app_id(id: &str) -> bool {
    !id.is_empty() && id.encode_utf16().count() <= 512 && !has_forbidden(id, true)
}

/// Target de una app fijada que se puede vigilar: id de AppsFolder o ruta absoluta (sin saltos)
fn is_watch_target(t: &str) -> bool {
    is_app_id(t) || (t.encode_utf16().count() <= 1024 && Path::new(t).is_absolute() && !has_forbidden(t, false))
}

/// Ejecutable o acceso directo que existe (ruta absoluta y extensión permitida)
pub fn is_launchable_file(file: &Path) -> bool {
    file.is_absolute()
        && file
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| FILE_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        && file.exists()
}

/// Qué apps abiertas informa el helper: { target: { windows, active } }
fn sanitize_running(apps: &Value) -> Value {
    let mut out = Map::new();
    let Some(apps) = apps.as_object() else { return Value::Object(out) };
    for (target, info) in apps.iter().take(64) {
        if !is_watch_target(target) || !info.is_object() {
            continue;
        }
        let windows = info["windows"].as_u64().filter(|w| *w > 0).map_or(0, |w| w.min(99));
        if windows > 0 {
            out.insert(target.clone(), json!({ "windows": windows, "active": info["active"].as_bool().unwrap_or(false) }));
        }
    }
    Value::Object(out)
}

// --- Módulo ---------------------------------------------------------------------------------------

pub struct Apps {
    helper: Arc<Helper>,
    pending: Mutex<HashMap<String, oneshot::Sender<Value>>>,
    /// Apps instaladas y cuándo se leyeron. Mutex asíncrono: si llegan dos peticiones de la
    /// lista a la vez, la segunda espera a la primera y usa su resultado
    cache: tokio::sync::Mutex<Option<(Instant, Value)>>,
    /// Apps fijadas que se vigilan (se reenvían si el helper se reinicia)
    watched: Mutex<Vec<String>>,
}

/// Se suscribe al módulo "apps" del helper; hay que llamarlo antes de `helper.start()`
pub fn start(app: AppHandle, helper: &Arc<Helper>) -> Arc<Apps> {
    start_with(helper, move |running| {
        let _ = app.emit_to(DOCK, "apps:running", running);
    })
}

/// Como `start`, pero `on_running` decide qué hacer con las apps abiertas (en los tests, sin app)
fn start_with(helper: &Arc<Helper>, on_running: impl Fn(Value) + Send + Sync + 'static) -> Arc<Apps> {
    let apps = Arc::new(Apps {
        helper: Arc::clone(helper),
        pending: Mutex::default(),
        cache: tokio::sync::Mutex::new(None),
        watched: Mutex::default(),
    });
    let a = Arc::clone(&apps);
    helper.on("apps", move |msg| a.handle(&on_running, msg));
    apps
}

impl Apps {
    fn handle(&self, on_running: &dyn Fn(Value), msg: &Value) {
        if msg["type"] == "running" {
            on_running(sanitize_running(&msg["apps"]));
            return;
        }
        // Helper (re)iniciado: vuelve a vigilar las apps fijadas
        if msg["type"] == "status" && msg["status"] == "ready" {
            let watched = self.watched.lock().unwrap().clone();
            if !watched.is_empty() {
                self.helper.send("apps", &format!("watch {}", json!(watched)));
            }
            return;
        }
        let Some(req) = msg["req"].as_str() else { return };
        if let Some(waiter) = self.pending.lock().unwrap().remove(req) {
            let _ = waiter.send(msg.clone());
        }
    }

    /// Envía `command` con `{req}` sustituido por un id nuevo y espera la respuesta
    async fn request(&self, command: &str) -> Value {
        if !self.helper.available() {
            return json!({ "type": "error", "message": "Helper no disponible" });
        }
        let req = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(req.clone(), tx);
        self.helper.send("apps", &command.replace("{req}", &req));

        match tokio::time::timeout(REQUEST_TIMEOUT, rx).await {
            Ok(Ok(msg)) => msg,
            _ => {
                self.pending.lock().unwrap().remove(&req);
                json!({ "type": "error", "message": "El helper no respondió" })
            }
        }
    }

    async fn icon(&self, parsing_name: &str) -> Value {
        let msg = self.request(&format!("icon {{req}} {PINNED_ICON_SIZE} {parsing_name}")).await;
        if msg["type"] == "icon" && msg["icon"].is_string() { msg["icon"].clone() } else { Value::Null }
    }

    /// Icono de un ejecutable (lanzador de juegos: Epic y GOG). Solo rutas que da el propio
    /// dock, nunca la UI
    pub async fn file_icon(&self, path: &str) -> Value {
        if path.contains(['\r', '\n']) {
            return Value::Null;
        }
        self.icon(path).await
    }

    /// Vigila qué apps fijadas están abiertas; el resultado llega como "apps:running"
    pub fn watch(&self, targets: &[Value]) {
        let watched: Vec<String> = targets
            .iter()
            .filter_map(Value::as_str)
            .filter(|t| is_watch_target(t))
            .take(MAX_WATCHED)
            .map(str::to_owned)
            .collect();
        // JSON en una línea: serde_json escapa cualquier salto que pudiera colarse
        self.helper.send("apps", &format!("watch {}", json!(watched)));
        *self.watched.lock().unwrap() = watched;
    }

    /// Apps instaladas: [{ id, name, icon }]. El puente las ordena por nombre con
    /// localeCompare("es"), como Electron (Rust no trae esa ordenación sin ICU)
    pub async fn list(&self, refresh: bool) -> Value {
        let mut cache = self.cache.lock().await;
        if !refresh {
            if let Some((at, apps)) = cache.as_ref() {
                if at.elapsed() < LIST_TTL {
                    return json!({ "ok": true, "apps": apps });
                }
            }
        }

        let msg = self.request("list {req}").await;
        let Some(list) = msg["apps"].as_array().filter(|_| msg["type"] == "list") else {
            let message = msg["message"].as_str().unwrap_or("No se pudo leer la lista de apps");
            return json!({ "ok": false, "apps": [], "message": message });
        };
        let apps: Vec<Value> = list
            .iter()
            .filter(|a| a["id"].as_str().is_some_and(is_app_id) && a["name"].is_string())
            .cloned()
            .collect();
        let apps = Value::Array(apps);
        *cache = Some((Instant::now(), apps.clone()));
        json!({ "ok": true, "apps": apps })
    }

    /// Icono grande de una app instalada, para fijarla en la barra
    pub async fn app_icon(&self, id: &str) -> Value {
        if !is_app_id(id) {
            return Value::Null;
        }
        self.icon(&format!("shell:AppsFolder\\{id}")).await
    }

    /// Un archivo elegido en el diálogo, listo para fijar
    pub async fn pinned_file(&self, file: PathBuf) -> Value {
        if !is_launchable_file(&file) {
            return Value::Null;
        }
        let target = file.to_string_lossy().into_owned();
        let name = file.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let icon = self.icon(&target).await;
        json!({ "kind": "file", "target": target, "name": name, "icon": icon })
    }

    /// Clic en la barra: como la barra de tareas de Windows. Si ya está abierta, el helper la trae
    /// al frente (o la minimiza / pasa a su siguiente ventana); si no, se lanza.
    pub async fn activate(&self, item: &Value) -> Value {
        if let Some(target) = item["target"].as_str().filter(|t| self.helper.available() && is_watch_target(t)) {
            let msg = self.request(&format!("focus {{req}} {target}")).await;
            if let Some(result @ ("focused" | "minimized" | "cycled")) = msg["result"].as_str().filter(|_| msg["type"] == "focus") {
                return json!({ "ok": true, "action": result });
            }
            // "not-running", "failed" (Windows no dejó cambiar el foco) o error: se lanza
        }
        let mut result = launch(item);
        result["action"] = json!("launched");
        result
    }
}

/// Lanza una app fijada. Solo ids de AppsFolder o archivos ejecutables existentes
pub fn launch(item: &Value) -> Value {
    let target = item["target"].as_str().unwrap_or("");
    match item["kind"].as_str() {
        Some("app") if is_app_id(target) => {
            let _ = Command::new("explorer.exe").arg(format!("shell:AppsFolder\\{target}")).spawn();
            json!({ "ok": true })
        }
        // Como shell.openPath: ShellExecute con el programa predeterminado
        Some("file") if is_launchable_file(Path::new(target)) => match tauri_plugin_opener::open_path(target, None::<&str>) {
            Ok(()) => json!({ "ok": true }),
            Err(err) => json!({ "ok": false, "message": err.to_string() }),
        },
        _ => json!({ "ok": false, "message": "No se encontró la aplicación" }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_and_targets() {
        assert!(is_app_id("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"));
        assert!(is_app_id("{6D809377-6AF0-444B-8957-A3773F02200E}\\Notepad++\\notepad++.exe"));
        for bad in ["", "a\"b", "a<b", "a|b", "a\nb", &"x".repeat(513)] {
            assert!(!is_app_id(bad), "{bad}");
        }
        assert!(is_watch_target("C:\\Program Files\\App\\app.exe"));
        assert!(is_watch_target(&format!("C:\\{}", "x".repeat(600))));
        assert!(!is_watch_target(&"x".repeat(600)));
        assert!(!is_watch_target("C:\\a\nb"));
    }

    #[test]
    fn launchable_files() {
        let exe = std::env::current_exe().unwrap(); // existe y es .exe
        assert!(is_launchable_file(&exe));
        assert!(!is_launchable_file(Path::new("app.exe"))); // relativa
        assert!(!is_launchable_file(&exe.with_extension("dll")));
        assert!(!is_launchable_file(&exe.with_file_name("no-existe.exe")));
    }

    #[test]
    fn running() {
        let r = sanitize_running(&json!({
            "Microsoft.App!App": { "windows": 2, "active": true },
            "C:\\x\\app.exe": { "windows": 500 },
            "cerrada": { "windows": 0 },
            "rara": { "windows": 1.5 },
            "a\nb": { "windows": 1 },
            "sin-info": 3
        }));
        assert_eq!(r, json!({
            "Microsoft.App!App": { "windows": 2, "active": true },
            "C:\\x\\app.exe": { "windows": 99, "active": false }
        }));
        assert_eq!(sanitize_running(&json!("no")), json!({}));
    }

    /// De punta a punta con el helper real (helper\bin, compilado con helper/build.ps1):
    ///   cargo test --lib -- --ignored --nocapture
    #[test]
    #[ignore = "necesita helper\\bin\\NotificationHelper.exe"]
    fn with_real_helper() {
        let exe = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("helper").join("bin").join("NotificationHelper.exe");
        assert!(exe.exists(), "compila el helper con helper/build.ps1");

        let helper = Helper::new(Some(exe));
        let running = Arc::new(Mutex::new(Vec::<Value>::new()));
        let sink = Arc::clone(&running);
        let apps = start_with(&helper, move |r| sink.lock().unwrap().push(r));
        helper.start();

        tauri::async_runtime::block_on(async {
            // Lista de apps instaladas (petición con req y respuesta)
            let list = apps.list(false).await;
            assert_eq!(list["ok"], true, "{list}");
            let installed = list["apps"].as_array().unwrap();
            println!("apps instaladas: {}", installed.len());
            assert!(!installed.is_empty());
            assert!(installed.iter().all(|a| a["id"].is_string() && a["name"].is_string()));

            // Segunda petición: sale de la caché, igual
            assert_eq!(apps.list(false).await, list);

            // Icono grande de la primera app
            let id = installed[0]["id"].as_str().unwrap();
            let icon = apps.app_icon(id).await;
            println!("icono de {:?}: {} bytes", installed[0]["name"], icon.as_str().map_or(0, str::len));
            assert!(icon.is_null() || icon.as_str().unwrap().starts_with("data:image/"));

            // Ids no válidos no llegan al helper
            assert!(apps.app_icon("a\nb").await.is_null());
        });

        // Al vigilar, el helper responde con las que están abiertas. El Explorador no cuenta (es
        // el shell), así que llega vacío: aquí se comprueba el canal, el filtrado lo cubre `running`
        apps.watch(&[json!("C:\\Windows\\explorer.exe")]);
        std::thread::sleep(Duration::from_secs(3));
        println!("running: {:?}", running.lock().unwrap().last());
        assert!(!running.lock().unwrap().is_empty(), "el helper no informó de las apps abiertas");

        helper.stop();
    }
}
