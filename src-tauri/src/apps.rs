//! Barra de apps: apps instaladas, iconos, lanzamiento y apps fijadas abiertas.
//! Va sobre el módulo "apps" del helper (ver helper/AppsMode.cs).
//!
//! Las peticiones al helper llevan un id (`req`) y la respuesta vuelve con el mismo id; cada una
//! espera en un oneshot con un tiempo límite. Las apps abiertas llegan solas como "running".
//!
//! Para la barra de tareas propia (taskbar.rs) el helper informa además de todas las ventanas
//! abiertas ("windows"): se reenvían a la UI como "apps:windows" sin la ruta del ejecutable, que
//! solo usa Rust (para fijarla en la barra). El icono de cada app se pide una vez y viaja aparte,
//! una sola vez ("apps:window-icon"): la lista cambia a menudo (el foco, los títulos) y repetir
//! cada icono en base64 en cada ventana y en cada cambio era lo más pesado de la barra.

use crate::helper::Helper;
use crate::open_with::Opener;
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

const LIST_TTL: Duration = Duration::from_secs(10 * 60); // la lista de apps instaladas cambia poco
const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
const PINNED_ICON_SIZE: u32 = 96;
pub const FILE_EXTENSIONS: [&str; 6] = ["exe", "lnk", "url", "appref-ms", "bat", "cmd"];
const MAX_WATCHED: usize = 64;
const MAX_WINDOWS: usize = 80;
const WINDOW_ACTIONS: [&str; 3] = ["activate", "minimize", "close"];
/// Las apps de la Store van dentro de este proceso: su icono sale de su AppUserModelID
const FRAME_HOST: &str = "applicationframehost.exe";

// --- Validación -----------------------------------------------------------------------------------

fn has_forbidden(s: &str, extra: bool) -> bool {
    s.chars().any(|c| (c as u32) < 0x20 || (extra && matches!(c, '"' | '<' | '>' | '|')))
}

/// Un id de AppsFolder es un AppUserModelId o una ruta de la app; nunca lleva saltos ni comillas
pub(crate) fn is_app_id(id: &str) -> bool {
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

/// Texto que llega del helper, recortado y sin caracteres de control
fn clean(text: &str, max: usize) -> String {
    text.chars().filter(|c| !c.is_control()).take(max).collect()
}

/// Ventana abierta según el helper (ya validada)
#[derive(Clone, Debug, PartialEq)]
struct OpenWindow {
    hwnd: String,
    title: String,
    name: String,
    app_id: Option<String>,
    exe: Option<String>,
    pinned: Option<String>,
    active: bool,
    minimized: bool,
    /// Ventanas de la misma app (AppUserModelID o ejecutable) comparten grupo
    group: String,
}

impl OpenWindow {
    fn in_frame_host(&self) -> bool {
        self.exe.as_deref().and_then(|e| Path::new(e).file_name()).is_some_and(|f| f.to_string_lossy().eq_ignore_ascii_case(FRAME_HOST))
    }

    /// De dónde sacar el icono: el ejecutable o, en las apps de la Store, su AppUserModelID
    fn icon_sources(&self) -> Vec<String> {
        let by_id = self.app_id.as_ref().map(|id| format!("shell:AppsFolder\\{id}"));
        let by_exe = self.exe.clone().filter(|_| !self.in_frame_host());
        by_exe.into_iter().chain(by_id).collect()
    }

    /// Qué fijar en la barra para esta ventana
    fn pin_item(&self) -> Option<Value> {
        match (&self.app_id, &self.exe) {
            (Some(id), _) if self.in_frame_host() || self.exe.is_none() => Some(json!({ "kind": "app", "target": id })),
            (_, Some(exe)) => Some(json!({ "kind": "file", "target": exe })),
            _ => None,
        }
    }
}

/// Con qué abrir archivos en una ventana abierta: su app de la Store o su programa
fn opener_for(window: &OpenWindow) -> Option<Opener> {
    match (&window.app_id, &window.exe) {
        (Some(id), _) if window.in_frame_host() || window.exe.is_none() => {
            Some(if id.contains('!') { Opener::Packaged(id.clone()) } else { Opener::DesktopApp(id.clone()) })
        }
        (_, Some(exe)) => Some(Opener::Program(exe.clone())),
        _ => None,
    }
}

/// Apps fijadas vigiladas, por ventana
#[derive(Default)]
struct Watched {
    by_owner: BTreeMap<String, Vec<String>>,
    /// Lo último enviado al helper
    sent: Vec<String>,
}

impl Watched {
    /// Todas sin repetir (como el helper: sin distinguir mayúsculas), en un orden estable
    fn union(&self) -> Vec<String> {
        let mut seen = HashSet::new();
        self.by_owner
            .values()
            .flatten()
            .filter(|t| seen.insert(t.to_lowercase()))
            .take(MAX_WATCHED)
            .cloned()
            .collect()
    }
}

/// Las ventanas del propio dock no se muestran como apps abiertas en su barra: Windows no las
/// enseña en la suya (tao las quita con ITaskbarList), pero el helper no puede saberlo
fn is_own_window(window: &OpenWindow, own_exe: Option<&str>) -> bool {
    own_exe.is_some_and(|own| window.exe.as_deref().is_some_and(|exe| exe.to_lowercase() == own))
}

/// FNV-1a: id corto y estable del grupo (la UI no ve la ruta)
fn group_id(key: &str) -> String {
    let hash = key.to_lowercase().bytes().fold(0x811c_9dc5u32, |h, b| (h ^ u32::from(b)).wrapping_mul(0x0100_0193));
    format!("{hash:08x}")
}

fn sanitize_windows(list: &Value) -> Vec<OpenWindow> {
    let Some(list) = list.as_array() else { return Vec::new() };
    list.iter()
        .take(MAX_WINDOWS)
        .filter_map(|w| {
            let hwnd = w["hwnd"].as_str().filter(|h| !h.is_empty() && h.len() <= 20 && h.bytes().all(|b| b.is_ascii_digit()))?;
            let app_id = w["appId"].as_str().filter(|id| is_app_id(id)).map(str::to_owned);
            let exe = w["exe"].as_str().filter(|e| e.len() <= 1024 && Path::new(e).is_absolute() && !has_forbidden(e, true)).map(str::to_owned);
            let title = clean(w["title"].as_str().unwrap_or_default(), 260);
            let name = clean(w["name"].as_str().unwrap_or_default(), 120);
            let key = app_id.clone().or_else(|| exe.clone()).unwrap_or_else(|| format!("hwnd:{hwnd}"));
            Some(OpenWindow {
                hwnd: hwnd.to_owned(),
                name: if name.is_empty() { title.clone() } else { name },
                title,
                app_id,
                exe,
                pinned: w["pinned"].as_str().filter(|t| is_watch_target(t)).map(str::to_owned),
                active: w["active"].as_bool().unwrap_or(false),
                minimized: w["minimized"].as_bool().unwrap_or(false),
                group: group_id(&key),
            })
        })
        .collect()
}

/// Lo que ve la UI (OpenWindow en src/types/apps.ts): sin rutas
fn windows_json(list: &[OpenWindow]) -> Value {
    Value::Array(
        list.iter()
            .map(|w| {
                json!({
                    "hwnd": w.hwnd,
                    "title": w.title,
                    "name": w.name,
                    "group": w.group,
                    "pinned": w.pinned,
                    "active": w.active,
                    "minimized": w.minimized,
                })
            })
            .collect(),
    )
}

/// Iconos ya conocidos, { grupo: data URL } (los que se están pidiendo o no tienen, no)
fn icons_json(icons: &HashMap<String, Option<String>>) -> Value {
    Value::Object(icons.iter().filter_map(|(group, icon)| Some((group.clone(), Value::String(icon.clone()?)))).collect())
}

#[derive(Default)]
struct Windows {
    /// La barra de tareas pidió la lista (se repite si el helper se reinicia)
    listing: bool,
    list: Vec<OpenWindow>,
    /// Icono de cada grupo (None = se está pidiendo o no tiene)
    icons: HashMap<String, Option<String>>,
}

// --- Módulo ---------------------------------------------------------------------------------------

pub struct Apps {
    helper: Arc<Helper>,
    pending: Mutex<HashMap<String, oneshot::Sender<Value>>>,
    /// Apps instaladas y cuándo se leyeron. Mutex asíncrono: si llegan dos peticiones de la
    /// lista a la vez, la segunda espera a la primera y usa su resultado
    cache: tokio::sync::Mutex<Option<(Instant, Value)>>,
    /// Apps fijadas que vigila cada ventana (el dock y cada barra de tareas). El helper recibe la
    /// unión: que una ventana deje de vigilar (barra oculta, desmontada) no apaga las demás
    watched: Mutex<Watched>,
    /// Ejecutable del dock, en minúsculas: sus ventanas no son apps abiertas de la barra
    own_exe: Option<String>,
    windows: Mutex<Windows>,
    /// Avisa a las ventanas de la app: (evento, datos)
    emit: Box<dyn Fn(&'static str, Value) + Send + Sync>,
}

/// Se suscribe al módulo "apps" del helper; hay que llamarlo antes de `helper.start()`
pub fn start(app: AppHandle, helper: &Arc<Helper>) -> Arc<Apps> {
    start_with(helper, move |event, payload| {
        let _ = app.emit(event, payload);
    })
}

/// Como `start`, pero `emit` decide qué hacer con los avisos (en los tests, sin app)
fn start_with(helper: &Arc<Helper>, emit: impl Fn(&'static str, Value) + Send + Sync + 'static) -> Arc<Apps> {
    let apps = Arc::new(Apps {
        helper: Arc::clone(helper),
        pending: Mutex::default(),
        cache: tokio::sync::Mutex::new(None),
        watched: Mutex::default(),
        own_exe: std::env::current_exe().ok().map(|exe| exe.to_string_lossy().to_lowercase()),
        windows: Mutex::default(),
        emit: Box::new(emit),
    });
    let a = Arc::clone(&apps);
    helper.on("apps", move |msg| a.handle(msg));
    apps
}

impl Apps {
    fn handle(self: &Arc<Self>, msg: &Value) {
        if msg["type"] == "running" {
            (self.emit)("apps:running", sanitize_running(&msg["apps"]));
            return;
        }
        if msg["type"] == "windows" {
            let mut list = sanitize_windows(&msg["windows"]);
            list.retain(|w| !is_own_window(w, self.own_exe.as_deref()));
            self.on_windows(list);
            return;
        }
        // Helper (re)iniciado: vuelve a vigilar las apps fijadas y, si la pedía, la lista de ventanas
        if msg["type"] == "status" && msg["status"] == "ready" {
            let watched = self.watched.lock().unwrap().sent.clone();
            if !watched.is_empty() {
                self.helper.send("apps", &format!("watch {}", json!(watched)));
            }
            if self.windows.lock().unwrap().listing {
                self.helper.send("apps", "windows on");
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

    /// La ventana `owner` vigila estas apps fijadas (vacío = ninguna); el resultado llega como
    /// "apps:running"
    pub fn watch(&self, owner: &str, targets: &[Value]) {
        let targets: Vec<String> = targets
            .iter()
            .filter_map(Value::as_str)
            .filter(|t| is_watch_target(t))
            .take(MAX_WATCHED)
            .map(str::to_owned)
            .collect();
        let mut watched = self.watched.lock().unwrap();
        if targets.is_empty() {
            watched.by_owner.remove(owner);
        } else {
            watched.by_owner.insert(owner.to_string(), targets);
        }
        self.send_watched(&mut watched);
    }

    /// La ventana `owner` se cerró sin avisar: deja de contar lo que vigilaba
    pub fn forget_watch(&self, owner: &str) {
        let mut watched = self.watched.lock().unwrap();
        if watched.by_owner.remove(owner).is_some() {
            self.send_watched(&mut watched);
        }
    }

    /// Envía al helper la unión de lo que vigilan las ventanas, si cambió
    fn send_watched(&self, watched: &mut Watched) {
        let union = watched.union();
        if union == watched.sent {
            return;
        }
        // JSON en una línea: serde_json escapa cualquier salto que pudiera colarse
        self.helper.send("apps", &format!("watch {}", json!(union)));
        watched.sent = union;
    }

    /// Apps instaladas: [{ id, name, icon }]. El puente las ordena por nombre con
    /// localeCompare("es") (Rust no trae esa ordenación sin ICU)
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

    // --- Ventanas abiertas (barra de tareas propia) ---

    /// La barra de tareas empieza o deja de mostrar las ventanas abiertas
    pub fn list_windows(&self, on: bool) {
        let mut windows = self.windows.lock().unwrap();
        windows.listing = on;
        if !on {
            windows.list.clear();
        }
        self.helper.send("apps", if on { "windows on" } else { "windows off" });
    }

    /// La lista actual y los iconos que ya se tienen (al abrir la barra, sin esperar al próximo cambio)
    pub fn windows(&self) -> Value {
        let windows = self.windows.lock().unwrap();
        json!({ "windows": windows_json(&windows.list), "icons": icons_json(&windows.icons) })
    }

    fn on_windows(self: &Arc<Self>, list: Vec<OpenWindow>) {
        let mut windows = self.windows.lock().unwrap();
        // El helper puede repetir la misma lista: no se reenvía
        if windows.list == list {
            return;
        }
        let mut missing = Vec::new();
        for w in &list {
            if !windows.icons.contains_key(&w.group) {
                windows.icons.insert(w.group.clone(), None);
                missing.push((w.group.clone(), w.icon_sources()));
            }
        }
        windows.list = list;
        (self.emit)("apps:windows", windows_json(&windows.list));
        drop(windows);

        // Iconos nuevos: uno por app, y al llegar se reenvía la lista
        for (group, sources) in missing {
            let apps = Arc::clone(self);
            tauri::async_runtime::spawn(async move {
                let mut icon = None;
                for source in sources {
                    if let Some(found) = apps.icon(&source).await.as_str() {
                        icon = Some(found.to_owned());
                        break;
                    }
                }
                let Some(icon) = icon else { return };
                let mut windows = apps.windows.lock().unwrap();
                windows.icons.insert(group.clone(), Some(icon.clone()));
                drop(windows);
                (apps.emit)("apps:window-icon", json!({ "group": group, "icon": icon }));
            });
        }
    }

    fn find_window(&self, hwnd: &str) -> Option<OpenWindow> {
        self.windows.lock().unwrap().list.iter().find(|w| w.hwnd == hwnd).cloned()
    }

    /// activate | minimize | close sobre una ventana de la lista (nunca otra cualquiera)
    pub async fn window_action(&self, action: &str, hwnd: &str) -> Value {
        if !WINDOW_ACTIONS.contains(&action) || self.find_window(hwnd).is_none() {
            return json!({ "ok": false, "result": "invalid" });
        }
        let msg = self.request(&format!("window {{req}} {action} {hwnd}")).await;
        let result = msg["result"].as_str().filter(|_| msg["type"] == "window").unwrap_or("failed");
        json!({ "ok": matches!(result, "focused" | "minimized" | "closed"), "result": result })
    }

    /// Fijar en la barra la app de una ventana: se le pide al dock (es quien guarda las apps fijadas)
    pub async fn pin_window(&self, hwnd: &str) -> bool {
        let Some(window) = self.find_window(hwnd) else { return false };
        let Some(mut item) = window.pin_item() else { return false };
        let target = item["target"].as_str().unwrap_or_default().to_owned();
        let parsing = if item["kind"] == "app" { format!("shell:AppsFolder\\{target}") } else { target };
        item["name"] = json!(window.name);
        item["icon"] = self.icon(&parsing).await;
        (self.emit)("dock:pin", item);
        true
    }

    /// Con qué abrir los archivos soltados sobre un icono de la barra: `{ "group": id }` (una app
    /// abierta sin fijar) o `{ "kind", "target" }` (una fijada)
    pub fn drop_opener(&self, target: &Value) -> Option<Opener> {
        let windows = self.windows.lock().unwrap();
        if let Some(group) = target["group"].as_str() {
            return windows.list.iter().find(|w| w.group == group).and_then(opener_for);
        }
        let item = target["target"].as_str()?;
        match target["kind"].as_str()? {
            "file" => {
                let program = Path::new(item);
                let ext = program.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase);
                (is_launchable_file(program) && matches!(ext.as_deref(), Some("exe" | "lnk"))).then(|| Opener::Program(item.to_owned()))
            }
            "app" if is_app_id(item) => {
                if item.contains('!') {
                    return Some(Opener::Packaged(item.to_owned()));
                }
                // Si está abierta, su programa ya se sabe
                let running = windows.list.iter().find(|w| w.pinned.as_deref() == Some(item)).and_then(|w| w.exe.clone());
                Some(running.map_or_else(|| Opener::DesktopApp(item.to_owned()), Opener::Program))
            }
            _ => None,
        }
    }

    /// Programas o accesos directos soltados en la barra fuera de un icono: se fijan (los fija el
    /// dock, que es quien guarda). Devuelve cuántos
    pub async fn pin_files(&self, files: &[String]) -> usize {
        let mut pinned = 0;
        for file in files.iter().take(MAX_WATCHED) {
            let path = Path::new(file);
            let ext = path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase);
            if !matches!(ext.as_deref(), Some("exe" | "lnk")) {
                continue;
            }
            let item = self.pinned_file(path.to_path_buf()).await;
            if !item.is_null() {
                (self.emit)("dock:pin", item);
                pinned += 1;
            }
        }
        pinned
    }

    /// Lo fijado en la barra de tareas de Windows, listo para fijar en la nuestra: los accesos
    /// directos de su carpeta, por nombre. Las apps de la Store fijadas no dejan acceso directo
    /// ahí (Windows las guarda en el registro) y no salen
    pub async fn windows_pins(&self) -> Value {
        let Some(appdata) = std::env::var_os("APPDATA") else { return json!([]) };
        let folder = PathBuf::from(appdata).join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar");
        let mut links: Vec<PathBuf> = std::fs::read_dir(&folder)
            .map(|dir| dir.filter_map(Result::ok).map(|e| e.path()).filter(|p| is_launchable_file(p)).collect())
            .unwrap_or_default();
        links.sort();
        let mut items = Vec::new();
        for link in links.into_iter().take(MAX_WATCHED) {
            let item = self.pinned_file(link).await;
            if !item.is_null() {
                items.push(item);
            }
        }
        Value::Array(items)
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

    #[test]
    fn open_windows() {
        let list = json!([
            { "hwnd": "1234", "title": "Documento\u{7}.txt - Bloc", "appId": null, "exe": "C:\\Windows\\notepad.exe", "name": "Bloc de notas", "pinned": null, "active": true, "minimized": false },
            { "hwnd": "99", "title": "Calculadora", "appId": "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", "exe": "C:\\Windows\\System32\\ApplicationFrameHost.exe", "name": "Calculadora", "pinned": "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", "active": false, "minimized": true },
            { "hwnd": "12a", "title": "hwnd no numérico" },
            { "hwnd": "5", "title": "Otra libreta", "exe": "c:\\windows\\NOTEPAD.EXE", "name": "" },
        ]);
        let windows = sanitize_windows(&list);
        assert_eq!(windows.len(), 3);
        assert_eq!(windows[0].title, "Documento.txt - Bloc"); // sin caracteres de control
        // Mismo ejecutable (sin distinguir mayúsculas): mismo grupo; sin nombre, el título
        assert_eq!(windows[0].group, windows[2].group);
        assert_eq!(windows[2].name, "Otra libreta");
        // App de la Store: el icono y lo que se fija salen de su AppUserModelID, no del host
        assert_eq!(windows[1].icon_sources(), ["shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"]);
        assert_eq!(windows[1].pin_item().unwrap()["kind"], "app");
        assert_eq!(windows[0].pin_item().unwrap(), json!({ "kind": "file", "target": "C:\\Windows\\notepad.exe" }));
        // La UI no ve rutas ni ids de app; los iconos van aparte, solo los que ya llegaron
        let ui = windows_json(&windows);
        assert!(ui[0].get("exe").is_none() && ui[0].get("appId").is_none() && ui[0].get("iconUrl").is_none());
        assert_eq!(ui[1]["pinned"], "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App");
        let icons = HashMap::from([
            (windows[0].group.clone(), Some("data:image/png;base64,x".to_string())),
            (windows[1].group.clone(), None),
        ]);
        assert_eq!(icons_json(&icons), json!({ windows[0].group.clone(): "data:image/png;base64,x" }));
    }

    #[test]
    fn watched_by_window() {
        let mut watched = Watched::default();
        watched.by_owner.insert("dock".into(), vec!["Brave".into(), "C:\\x\\app.exe".into()]);
        watched.by_owner.insert("taskbar".into(), vec!["brave".into(), "Discord".into()]);
        // Sin repetir (sin distinguir mayúsculas)
        assert_eq!(watched.union(), ["Brave", "C:\\x\\app.exe", "Discord"]);
        // Una ventana que deja de vigilar no se lleva lo de las demás
        watched.by_owner.remove("dock");
        assert_eq!(watched.union(), ["brave", "Discord"]);
    }

    #[test]
    fn own_windows() {
        let list = sanitize_windows(&json!([
            { "hwnd": "1", "title": "My Dock", "exe": "C:\\Dev\\my-dock\\target\\debug\\My-Dock.exe" },
            { "hwnd": "2", "title": "Documento", "exe": "C:\\Windows\\notepad.exe" },
            { "hwnd": "3", "title": "Sin proceso" },
        ]));
        let own = Some("c:\\dev\\my-dock\\target\\debug\\my-dock.exe");
        let shown: Vec<_> = list.iter().filter(|w| !is_own_window(w, own)).map(|w| w.hwnd.as_str()).collect();
        assert_eq!(shown, ["2", "3"]);
        assert!(!is_own_window(&list[0], None));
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
        let windows = Arc::new(Mutex::new(Vec::<Value>::new()));
        let windows_sink = Arc::clone(&windows);
        let apps = start_with(&helper, move |event, payload| match event {
            "apps:running" => sink.lock().unwrap().push(payload),
            "apps:windows" => windows_sink.lock().unwrap().push(payload),
            _ => {}
        });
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
        apps.watch("dock", &[json!("C:\\Windows\\explorer.exe")]);
        std::thread::sleep(Duration::from_secs(3));
        println!("running: {:?}", running.lock().unwrap().last());
        assert!(!running.lock().unwrap().is_empty(), "el helper no informó de las apps abiertas");

        // Ventanas abiertas para la barra de tareas: alguna habrá (esta terminal, el editor...)
        apps.list_windows(true);
        std::thread::sleep(Duration::from_secs(3));
        let last = windows.lock().unwrap().last().cloned().expect("el helper no informó de las ventanas");
        for w in last.as_array().unwrap() {
            println!("ventana: {} | {} | grupo {}", w["name"], w["title"], w["group"]);
            assert!(w.get("exe").is_none(), "la ruta no debe llegar a la UI");
        }
        assert!(!last.as_array().unwrap().is_empty());
        apps.list_windows(false);

        helper.stop();
    }
}
